const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const net = require("node:net");
const mongoose = require("mongoose");
const sharp = require("sharp");
const User = require("../../models/User");
const Ticket = require("../../models/SupportTicket");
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
      assert.equal((await guest.request("/support/licenses")).status, 404);
      assert.equal((await owner.request("/support/licenses")).status, 404);
      assert.doesNotMatch(overview.payload, /href="\/support\/licenses"/);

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
      const knowledge = staffPath + "/knowledge";
      await call(mod, knowledge + "/guide", "GET", undefined, 403);
      await call(owner, knowledge + "/faq", "POST", {}, 403);
      const existing = await call(admin, knowledge + "/guide/attach-a-screenshot", "GET");
      assert.equal(existing.revision, 0);
      const updated = {
        ...existing,
        vi: { ...existing.vi, html: "<h2>Cách xử lý ảnh</h2><p><strong>Nội dung mới</strong></p>" }
      };
      const editedGuide = await call(admin, knowledge + "/guide/attach-a-screenshot", "PUT", updated);
      await call(admin, knowledge + "/guide/attach-a-screenshot", "PUT", updated, 409);
      assert.match(
        (await guest.request("/support/guides?q=cach%20xu%20ly%20anh")).payload,
        /href="\/support\/guides\/attach-a-screenshot"/
      );
      assert.match(
        (await guest.request("/support/guides/attach-a-screenshot")).payload,
        /<strong>Nội dung mới<\/strong>/
      );
      const faq = await call(
        admin,
        knowledge + "/faq",
        "POST",
        {
          slug: "screenshot-faq",
          topic: "tickets",
          guide: "attach-a-screenshot",
          en: {
            title: "Screenshot FAQ",
            html: '<p><em>Readable answer</em><script>discarded</script><a href="javascript:bad">bad link</a></p>'
          }
        },
        201
      );
      const published = (await guest.request("/support/faq")).payload;
      assert.match(published, /<em>Readable answer<\/em>/);
      assert.doesNotMatch(published, /javascript:bad|discarded/);
      await call(mod, knowledge + "/faq/screenshot-faq", "DELETE", { revision: faq.revision }, 403);
      await call(admin, knowledge + "/guide/attach-a-screenshot", "DELETE", { revision: editedGuide.revision });
      assert.equal((await guest.request("/support/guides/attach-a-screenshot")).status, 404);
      const afterGuideDeletion = (await guest.request("/support/faq")).payload;
      assert.doesNotMatch(afterGuideDeletion, /href="\/support\/guides\/attach-a-screenshot"/);
      await call(admin, knowledge + "/faq/screenshot-faq", "DELETE", { revision: faq.revision });
      assert.doesNotMatch((await guest.request("/support/faq")).payload, /Screenshot FAQ/);
      assert.equal(await AuditLog.countDocuments({ action: /^support\.knowledge\./ }), 4);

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
      const ownPage = await search(owner, userPath, { page: "1", limit: "10", search: "screenshot" });
      assert.equal(ownPage.total, 1);
      assert.deepEqual(
        ownPage.items.map(item => item.id),
        [ticket.id]
      );
      assert.deepEqual(await search(outsider, userPath, { page: "1", limit: "10" }), { items: [], total: 0 });
      assert.equal((await search(mod, staffPath, { page: "1", limit: "10" })).total, 1);
      await call(otherMod, staffPath + "/table-presentation", "GET", undefined, 403);
      for (const [client, path] of [
        [owner, userPath],
        [mod, staffPath]
      ]) {
        const preferences = await call(client, path + "/table-presentation", "GET");
        assert.ok(["page", "scroll"].includes(preferences.mode));
        assert.ok(preferences.sizes.includes(preferences.pageSize));
        assert.equal(preferences.tables, undefined);
      }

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
      const response = {
        html: '<p><strong>Public reply</strong><span style="color: red">!</span></p>',
        requestKey: responseKey
      };
      await call(mod, staffTicket + "/replies", "POST", response, 201);
      await call(mod, staffTicket + "/replies", "POST", response, 201);
      const publicMessages = (await call(owner, ownerTicket, "GET")).messages;
      assert.equal(publicMessages.length, 2);
      assert.equal(publicMessages[1].html, "<p><strong>Public reply</strong>!</p>");
      assert.equal(publicMessages[1].text, "Public reply!");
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
        const { text, html } = JSON.parse(require("../../services/secretCrypto").decrypt(message.payload));
        if (kind === "support_verify") {
          assert.match(html, /Xác minh email để nhận hỗ trợ/);
          assert.match(text, /30 phút/);
        } else {
          assert.match(html, /Mã yêu cầu/);
          assert.match(text, /Danh mục: Tài khoản/);
          assert.match(text, /7 ngày/);
          assert.doesNotMatch(text, /Unable to sign in|Check the session/);
        }
        return text.match(/#token=([\w-]{43})/)[1];
      };
      const token = await getMailToken("support_verify");
      await call(guest, guestPath + "/session", "GET", undefined, 401);
      await call(guest, guestPath + "/exchange", "POST", { token });
      await call(guest, guestPath + "/exchange", "POST", { token }, 401);
      const guestUpload = await raw(guest, guestPath + "/attachments", "POST", "image/png", png);
      assert.equal(guestUpload.status, 201);
      const initialImage = (await guestUpload.json()).data;
      const continuedUpload = await call(
        guest,
        guestPath + "/attachments/chunks",
        "POST",
        { mime: "image/png", size: bigPng.length, name: "guest.png" },
        201
      );
      const guestChunk = offset =>
        raw(
          guest,
          guestPath + "/attachments/chunks/" + continuedUpload.id,
          "PATCH",
          "application/octet-stream",
          bigPng.subarray(offset, offset + partSize),
          { "x-support-upload-offset": String(offset) }
        );
      assert.equal((await guestChunk(0)).status, 200);
      const guestTicket = await call(
        guest,
        guestPath + "/tickets",
        "POST",
        {
          subject: "Unable to sign in",
          html: "<p>Account <strong>problem</strong></p>",
          category: "account",
          attachments: [initialImage.id]
        },
        201
      );
      assert.equal((await call(guest, guestPath + "/tickets/" + guestTicket.id, "GET")).id, guestTicket.id);
      const guestDetails = guestPath + "/tickets/" + guestTicket.id;
      const guestImageUrl = guestDetails + "/attachments/" + initialImage.id;
      assert.equal((await raw(guest, guestImageUrl, "GET")).status, 200);
      assert.equal((await raw(await httpClient(base), guestImageUrl, "GET")).status, 401);
      assert.equal((await guestChunk(partSize)).status, 200, "guest upload must survive first ticket creation");
      await call(
        guest,
        guestDetails + "/replies",
        "POST",
        { text: "The larger image", attachments: [continuedUpload.id] },
        201
      );
      assert.equal((await raw(guest, guestDetails + "/attachments/" + continuedUpload.id, "GET")).status, 200);
      const richReply = '<h2>Check the session</h2><p><span style="color:red;position:fixed">Result</span></p>';
      await call(admin, staffPath + "/tickets/" + guestTicket.id + "/replies", "POST", { html: richReply }, 201);
      const last = (await call(guest, guestDetails, "GET")).messages.at(-1);
      assert.equal(last.html, '<h2>Check the session</h2><p><span style="color:red">Result</span></p>');
      assert.equal(last.text, "Check the session\nResult");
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
