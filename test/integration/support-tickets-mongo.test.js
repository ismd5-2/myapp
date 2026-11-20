const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const net = require("node:net");
const mongoose = require("mongoose");
const sharp = require("sharp");
const User = require("../../models/User");
const Ticket = require("../../models/SupportTicket");
const Entitlement = require("../../models/CommerceEntitlement");
const Attachment = require("../../models/SupportAttachment");
const Notification = require("../../models/Notification");
const Outbox = require("../../models/EmailOutbox");
const AuditLog = require("../../models/AuditLog");
const services = require("../../services");
const delivery = require("../../services/support/delivery");
const outbox = require("../../services/emailOutbox");
const createApp = require("../../app");
const { deviceFetch, httpClient } = require("../helpers/core-client");
const uri = process.env.SUPPORT_TEST_MONGO_URI || process.env.MONGO_URI || "";
const userPath = "/api/support";
const staffPath = "/api/admin/support";
const guestPath = "/api/support/guest";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function smtpFixture() {
  const captured = [];
  let temporaryFailure = true;
  const server = net.createServer(socket => {
    socket.setEncoding("utf8");
    socket.write("220 test.local ESMTP\r\n");
    let recipient = "";
    let data = null;
    let buffer = "";
    socket.on("data", chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf("\r\n")) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data !== null) {
          if (line === ".") {
            if (temporaryFailure) {
              temporaryFailure = false;
              socket.write("450 retry later\r\n");
            } else {
              captured.push({ recipient, content: data.join("\n") });
              socket.write("250 queued\r\n");
            }
            data = null;
          } else {
            data.push(line);
          }
          continue;
        }
        if (/^(EHLO|HELO) /i.test(line)) socket.write("250 test.local\r\n");
        else if (/^MAIL FROM:/i.test(line)) socket.write("250 sender ok\r\n");
        else if (/^RCPT TO:/i.test(line)) {
          recipient = line.match(/<([^>]+)>/)?.[1];
          socket.write("250 recipient ok\r\n");
        } else if (line === "DATA") {
          data = [];
          socket.write("354 send message\r\n");
        } else if (line === "QUIT") socket.end("221 goodbye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  });
  return { server, captured };
}

test(
  "support ticket HTTP, access, routing, SMTP, attachments and lifecycle run together",
  {
    timeout: 90000,
    skip:
      !/^mongodb:\/\/127\.0\.0\.1:(?:27017|27173)\//.test(uri) && "requires a disposable loopback MongoDB replica set"
  },
  async () => {
    const dbName = "app_ci_support_" + new mongoose.Types.ObjectId();
    await mongoose.connect(uri, { dbName });
    const previous = globalThis.configs;
    const smtp = smtpFixture();
    const smtpPort = await listen(smtp.server);
    const server = require("node:http").createServer(createApp());
    const base = "http://127.0.0.1:" + (await listen(server));
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false,
      site_url: base,
      smtp_host: "127.0.0.1",
      smtp_port: smtpPort,
      smtp_secure: false,
      smtp_from_email: "support@example.invalid"
    });
    try {
      await delivery.start();
      await Promise.all([Outbox.init(), Notification.init()]);
      const account = async (name, role, grants = []) => {
        const user = await User.create({
          name,
          email: name.toLowerCase() + "@example.invalid",
          role,
          permissions: { admin: grants, login: true },
          settings: {
            loginAlerts: false,
            ...(role === "moderator" ? { notificationPreferences: { system: { inApp: false } } } : {})
          },
          emailVerification: { verified: true },
          passwordHash: "unused-support-fixture"
        });
        const session = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "support fixture" });
        return { user, ...(await httpClient(base, session.token)) };
      };
      const owner = await account("Owner", "user");
      const outsider = await account("Outsider", "user");
      const admin = await account("Admin", "admin");
      const mod = await account("Moderator", "moderator", ["support.write"]);
      const otherMod = await account("Othermoderator", "moderator");
      const guest = await httpClient(base);
      const overview = await guest.request("/support");
      assert.equal(overview.status, 200);
      assert.match(overview.payload, /data-help-center="overview"/);
      assert.match(overview.payload, /href="\/support\/contact"/);
      const guides = await guest.request("/support/guides?q=quen%20mat%20khau");
      assert.equal(guides.status, 200);
      assert.match(guides.payload, /href="\/support\/guides\/recover-account-access"/);
      assert.doesNotMatch(guides.payload, /href="\/support\/guides\/find-product-access"/);
      const tutorial = await guest.request("/support/guides/attach-a-screenshot");
      assert.equal(tutorial.status, 200);
      assert.match(tutorial.payload, /data-help-center="article"/);
      assert.equal((await guest.request("/support/guides/invalid-guide")).status, 404);
      assert.match((await guest.request("/support/faq?topic=account")).payload, /<details class="help-question"/);
      assert.match((await guest.request("/support/contact")).payload, /href="\/support\/access"/);
      assert.equal((await guest.request("/support/tickets")).status, 302);
      assert.equal((await guest.request("/support/licenses")).status, 302);

      const grant = (user, sku, extra = {}) => ({
        user: user._id,
        sku,
        order: new mongoose.Types.ObjectId(),
        product: new mongoose.Types.ObjectId(),
        kind: "download",
        units: 1,
        ...extra
      });
      await Entitlement.insertMany([
        ...Array.from({ length: 13 }, (_, index) => grant(owner.user, "entitlement-owned-" + index)),
        grant(owner.user, "entitlement-expired", { expiresAt: new Date(0) }),
        grant(owner.user, "entitlement-revoked", { status: "revoked" }),
        grant(outsider.user, "entitlement-other-user")
      ]);
      const licenses = await owner.request("/support/licenses");
      assert.equal(licenses.status, 200);
      assert.match(licenses.payload, /entitlement-owned-12/);
      assert.doesNotMatch(licenses.payload, /entitlement-owned-0<\/h2>|entitlement-(expired|revoked|other-user)/);
      const next = licenses.payload.match(/href="(\/support\/licenses\?cursor=[a-f0-9]{24})"/)?.[1];
      assert.ok(next);
      assert.match((await owner.request(next)).payload, /entitlement-owned-0/);
      assert.doesNotMatch((await outsider.request("/support/licenses")).payload, /entitlement-owned-/);

      const call = async (client, path, method, data, expected = 200) => {
        const result = await client.request(path, method, data);
        assert.equal(result.status, expected, JSON.stringify(result.payload));
        return result.payload.data;
      };
      const raw = (client, path, method, type, bytes, headers = {}) =>
        deviceFetch(base + path, {
          method,
          headers: {
            "content-type": type,
            "x-csrf-token": client.jar.csrf_token,
            cookie: Object.entries(client.jar)
              .map(([name, value]) => name + "=" + value)
              .join("; "),
            ...headers
          },
          body: bytes
        });
      const png = await sharp({ create: { width: 5, height: 5, channels: 3, background: "red" } })
        .png()
        .toBuffer();
      assert.equal((await raw(owner, userPath + "/attachments", "POST", "image/jpeg", png)).status, 400);
      const uploaded = await raw(owner, userPath + "/attachments", "POST", "image/png", png);
      assert.equal(uploaded.status, 201, await uploaded.clone().text());
      const attachment = (await uploaded.json()).data;
      const requestKey = crypto.randomUUID();
      const input = {
        subject: "Screenshot is private",
        category: "technical",
        text: "Please help",
        attachments: [attachment.id],
        requestKey
      };
      const ticket = await call(owner, userPath + "/tickets", "POST", input, 201);
      assert.equal(ticket.id, (await call(owner, userPath + "/tickets", "POST", input, 201)).id);
      const ownCounts = await call(owner, userPath + "/counts", "GET");
      assert.deepEqual(ownCounts, { all: 1, new: 1, working: 0, waiting: 0, resolved: 0, closed: 0 });
      assert.equal((await call(outsider, userPath + "/counts", "GET")).all, 0);
      assert.equal((await call(mod, staffPath + "/counts", "GET")).all, 1);
      await call(otherMod, staffPath + "/counts", "GET", undefined, 403);
      const search = (client, path, params) => call(client, path + "/tickets?" + new URLSearchParams(params), "GET");
      assert.deepEqual(
        (await search(owner, userPath, { search: "SCREENSHOT", category: "technical" })).items.map(item => item.id),
        [ticket.id]
      );
      assert.deepEqual(
        (await search(owner, userPath, { search: "#" + ticket.code })).items.map(item => item.id),
        [ticket.id]
      );
      assert.equal((await search(owner, userPath, { search: ".*" })).items.length, 0);
      assert.equal((await search(owner, userPath, { search: "screenshot", status: "closed" })).items.length, 0);
      assert.equal((await search(outsider, userPath, { search: "#" + ticket.code })).items.length, 0);

      const legacy = await raw(guest, "/support?ticket=" + ticket.code, "GET", "text/html", undefined, {});
      assert.equal(new URL(legacy.url).pathname, "/auth/login");
      assert.equal(new URL(legacy.url).searchParams.get("redirect"), "/support/tickets/" + ticket.id);
      const ticketPage = await owner.request("/support/tickets/" + ticket.id);
      assert.equal(ticketPage.status, 200);
      assert.match(ticketPage.payload, new RegExp('data-support-ticket="' + ticket.id + '"'));
      assert.match((await owner.request("/support/tickets/new")).payload, /data-support-start="new"/);
      const ownerTicket = userPath + "/tickets/" + ticket.id;
      const staffTicket = staffPath + "/tickets/" + ticket.id;
      await call(outsider, ownerTicket, "GET", undefined, 404);
      await call(otherMod, staffTicket, "GET", undefined, 403);
      await call(mod, staffPath + "/settings", "GET", undefined, 403);
      assert.equal((await raw(outsider, ownerTicket + "/attachments/" + attachment.id, "GET")).status, 404);
      const image = await raw(owner, ownerTicket + "/attachments/" + attachment.id, "GET");
      assert.equal(image.headers.get("cache-control"), "no-store");
      assert.equal(image.headers.get("content-type"), "image/png");
      assert.equal((await sharp(Buffer.from(await image.arrayBuffer())).metadata()).width, 5);

      await delivery.tick();
      assert.deepEqual(
        (await Outbox.find({ kind: { $in: ["support_staff", "support_requester"] } }).distinct("to")).sort(),
        [admin.user.email, mod.user.email, owner.user.email].sort()
      );
      assert.equal(
        await Notification.countDocuments({
          user: { $in: [admin.user._id, mod.user._id] },
          messageKey: "support.event_created",
          visible: true
        }),
        2
      );
      await outbox.tick();
      const pending = await Outbox.findOne({ kind: /^support_/, status: "pending", attempts: 1 });
      assert.ok(pending, "SMTP 450 schedules a retry");
      await Outbox.updateOne({ _id: pending._id }, { $set: { nextAttemptAt: new Date(0) } });
      await outbox.tick();
      assert.deepEqual(
        smtp.captured.map(item => item.recipient).sort(),
        [admin.user.email, mod.user.email, owner.user.email].sort()
      );
      assert.ok(smtp.captured.every(item => !item.content.includes(input.subject)));

      const { settings } = await call(admin, staffPath + "/settings", "GET");
      const edited = {
        ...settings,
        inApp: { mode: "selected", users: [String(admin.user._id)] },
        email: { mode: "selected", users: [String(mod.user._id)] },
        escalation: { mode: "selected", users: [String(admin.user._id)] },
        categories: settings.categories.map(item =>
          item.id === "technical" ? { ...item, assignees: [String(mod.user._id)] } : item
        ),
        templates: [{ label: "Quick test", text: "We are looking at this.", language: "en" }]
      };
      await call(admin, staffPath + "/settings", "PUT", edited);
      assert.equal((await call(mod, staffPath + "/metadata", "GET")).templates.length, 1);

      const rawPixels = crypto.randomBytes(600 * 600 * 3);
      const bigPng = await sharp(rawPixels, { raw: { width: 600, height: 600, channels: 3 } })
        .png()
        .toBuffer();
      const stage = await call(
        mod,
        staffPath + "/attachments/chunks",
        "POST",
        { mime: "image/png", size: bigPng.length, name: "staff.png" },
        201
      );
      const partSize = 768 * 1024;
      const forbiddenChunk = await raw(
        outsider,
        userPath + "/attachments/chunks/" + stage.id,
        "PATCH",
        "application/octet-stream",
        bigPng.subarray(0, partSize),
        { "x-support-upload-offset": "0" }
      );
      assert.equal(forbiddenChunk.status, 400);
      for (let offset = 0; offset < bigPng.length; offset += partSize) {
        const part = await raw(
          mod,
          staffPath + "/attachments/chunks/" + stage.id,
          "PATCH",
          "application/octet-stream",
          bigPng.subarray(offset, offset + partSize),
          { "x-support-upload-offset": String(offset) }
        );
        assert.equal(part.status, 200, await part.text());
      }
      await call(
        mod,
        staffTicket + "/replies",
        "POST",
        { text: "Private note", note: true, attachments: [stage.id], mentions: [String(admin.user._id)] },
        201
      );
      assert.equal((await call(owner, ownerTicket, "GET")).messages.length, 1);
      assert.equal((await raw(owner, ownerTicket + "/attachments/" + stage.id, "GET")).status, 404);
      assert.equal((await raw(mod, staffTicket + "/attachments/" + stage.id, "GET")).status, 200);
      assert.equal((await Ticket.findById(ticket.id)).firstReplyAt, undefined);

      const responseKey = crypto.randomUUID();
      const response = { text: "Public reply", requestKey: responseKey };
      await call(mod, staffTicket + "/replies", "POST", response, 201);
      await call(mod, staffTicket + "/replies", "POST", response, 201);
      assert.equal((await call(owner, ownerTicket, "GET")).messages.length, 2);
      await call(mod, staffTicket, "PATCH", { status: "waiting" });
      await call(owner, ownerTicket + "/replies", "POST", { text: "It still fails" }, 201);
      assert.equal((await call(owner, ownerTicket, "GET")).status, "working");
      await call(mod, staffTicket, "PATCH", { status: "resolved" });
      await call(owner, ownerTicket + "/reopen", "POST", {});
      await call(mod, staffTicket, "PATCH", { status: "resolved" });
      await call(owner, ownerTicket + "/rate", "POST", { rating: 5 });
      await call(owner, ownerTicket + "/rate", "POST", { rating: 1 }, 409);
      await Ticket.updateOne({ _id: ticket.id }, { $set: { autoCloseAt: new Date(0) } });
      const other = await call(
        owner,
        userPath + "/tickets",
        "POST",
        { ...input, requestKey: crypto.randomUUID(), attachments: [] },
        201
      );
      assert.equal(other.assignee, String(mod.user._id));
      const reminderAt = new Date(0);
      await Ticket.updateOne({ _id: other.id }, { $set: { remindAt: reminderAt } });
      for (let index = 0; index < 8; index++) await delivery.tick();
      assert.equal(await Outbox.countDocuments({ kind: "support_requester", to: owner.user.email }), 5);
      assert.equal(await Notification.countDocuments({ user: mod.user._id, messageKey: "support.event_reminder" }), 1);
      assert.equal(
        await Notification.countDocuments({ user: admin.user._id, messageKey: "support.event_note_mention" }),
        1
      );
      assert.equal(
        await Notification.countDocuments({ user: owner.user._id, messageKey: "support.event_note_mention" }),
        0
      );
      assert.equal(await Notification.countDocuments({ user: mod.user._id, messageKey: "support.event_created" }), 1);
      assert.equal(await Notification.countDocuments({ user: admin.user._id, messageKey: "support.event_created" }), 2);
      await Ticket.updateOne({ _id: other.id }, { $set: { replyDueAt: new Date(0) } });
      await delivery.tick();
      assert.equal(
        await Notification.countDocuments({ user: admin.user._id, messageKey: "support.event_escalated" }),
        1
      );
      assert.equal((await call(owner, ownerTicket, "GET")).status, "closed");
      const report = await call(mod, staffPath + "/reports", "GET");
      assert.equal(report.answered, 1);
      assert.equal(report.resolved, 1);
      assert.equal(report.satisfaction, 5);
      assert.ok(report.firstReplyMs >= 0 && report.resolutionMs >= report.firstReplyMs);

      const duplicate = await call(
        owner,
        userPath + "/tickets",
        "POST",
        { ...input, requestKey: crypto.randomUUID(), attachments: [] },
        201
      );
      const foreign = await call(
        outsider,
        userPath + "/tickets",
        "POST",
        { ...input, requestKey: crypto.randomUUID(), attachments: [] },
        201
      );
      await call(mod, staffPath + "/tickets/" + duplicate.id + "/merge", "POST", { into: foreign.id }, 409);
      await call(mod, staffPath + "/tickets/" + duplicate.id + "/merge", "POST", { into: other.id }, 200);
      assert.equal((await call(owner, userPath + "/tickets/" + duplicate.id, "GET")).mergedInto, other.id);
      assert.ok(await AuditLog.countDocuments({ resource: "support", action: "support.merge" }));

      const guestEmail = "guest@example.invalid";
      await call(guest, guestPath + "/links", "POST", { email: guestEmail }, 202);
      const getMailToken = async kind => {
        const message = await Outbox.findOne({ to: guestEmail, kind }).sort({ _id: -1 }).select("+payload");
        const text = JSON.parse(require("../../services/secretCrypto").decrypt(message.payload)).text;
        return text.match(/#token=([\w-]{43})/)[1];
      };
      const token = await getMailToken("support_verify");
      await call(guest, guestPath + "/session", "GET", undefined, 401);
      await call(guest, guestPath + "/exchange", "POST", { token });
      await call(guest, guestPath + "/exchange", "POST", { token }, 401);
      const guestTicket = await call(
        guest,
        guestPath + "/tickets",
        "POST",
        { subject: "Unable to sign in", text: "Account problem", category: "account" },
        201
      );
      assert.equal((await call(guest, guestPath + "/tickets/" + guestTicket.id, "GET")).id, guestTicket.id);
      await call(guest, guestPath + "/tickets/" + ticket.id, "GET", undefined, 404);
      await delivery.tick();
      const follow = await getMailToken("support_guest");
      await call(guest, guestPath + "/signout", "POST", {});
      await call(guest, guestPath + "/tickets/" + guestTicket.id, "GET", undefined, 401);
      assert.equal((await call(guest, guestPath + "/exchange", "POST", { token: follow })).ticket, guestTicket.id);
      await call(
        guest,
        guestPath + "/tickets/" + guestTicket.id + "/replies",
        "POST",
        { text: "Here is more information" },
        201
      );
      assert.equal(await Attachment.countDocuments({ ticket: ticket.id }), 2);
    } finally {
      await delivery.stop();
      globalThis.configs = previous;
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await new Promise(resolve => smtp.server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
