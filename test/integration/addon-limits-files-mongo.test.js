const { deviceFetch } = require("../helpers/core-client");
("use strict");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  http = require("node:http"),
  mongoose = require("mongoose");
const uri = process.env.ADDON_LIMITS_MONGO_URI || process.env.MONGO_URI || "";
test(
  "addon limit policies and 160 MiB streamed owner uploads preserve access, quotas, retry and legacy downloads",
  { skip: !uri && "requires disposable Mongo", timeout: 180000 },
  async t => {
    assert.match(
      uri,
      /^mongodb:\/\/127\.0\.0\.1:(?:37439|27017)\/app_ci(?:_limits_files|_ui5_media)?(?:\?directConnection=true)?$/
    );
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "addon-limits-")),
      previous = process.env.ADDON_ROOT;
    process.env.ADDON_ROOT = directory;
    await mongoose.connect(uri, { dbName: "app_ci_limits_files" });
    await mongoose.connection.dropDatabase();
    const services = require("../../services"),
      Config = require("../../models/Config"),
      User = require("../../models/User"),
      Policy = require("../../models/AddonLimitPolicy"),
      limits = require("../../services/addons/limits"),
      manager = require("../../services/addons/manager"),
      native = require("../../services/addons/native"),
      example = require("../../services/addons/example"),
      pkg = require("../../services/addons/package"),
      governance = require("../../services/addons/governance");
    let server;
    try {
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false },
        { key: "single_login_session", type: "boolean", value: false }
      ]);
      await services.config.load();
      await limits.refresh();
      const admin = await User.create({
        username: "limits_admin",
        email: "limits-admin@example.invalid",
        name: "Limits Admin",
        passwordHash: require("bcrypt").hashSync("limits-admin-fixture-password", 8),
        role: "admin",
        settings: { loginAlerts: false }
      });
      const user = await User.create({
        username: "limits_user",
        email: "limits-user@example.invalid",
        name: "Limits User",
        passwordHash: "unused",
        role: "user",
        settings: { loginAlerts: false }
      });
      const session = async actor =>
        services.auth.createSession(actor, { get: () => "isolated limits fixture", ip: "127.0.0.1" });
      const adminSession = await session(admin),
        userSession = await session(user);
      const tokens = { admin: adminSession.token, user: userSession.token };
      const archive = await example("file-manager"),
        parsed = await pkg.inspect(archive);
      await manager.install(
        {
          archive: archive.toString("base64"),
          digest: parsed.digest,
          capabilityApproval: governance.capabilityDiff(null, parsed.manifest).fingerprint
        },
        admin._id
      );
      await manager.enabled("file-manager", true);
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const call = async (url, { role = "admin", method = "GET", body, headers = {}, ...options } = {}) => {
        const response = await deviceFetch(base + url, {
          method,
          headers: {
            authorization: "Bearer " + tokens[role],
            ...(body === undefined ? {} : { "content-type": "application/json" }),
            ...headers
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          ...options
        });
        const data = await response.json();
        return { status: response.status, data: data.data, envelope: data };
      };
      const raw = async (role, name, size, key = crypto.randomUUID(), declared = true) => {
        const block = Buffer.alloc(512 * 1024, 0x6a);
        async function* bytes() {
          for (let left = size; left > 0; left -= block.length) yield block.subarray(0, Math.min(left, block.length));
        }
        const response = await fetch(base + "/api/addons/file-manager/files/upload", {
          method: "POST",
          duplex: "half",
          headers: {
            authorization: "Bearer " + tokens[role],
            "content-type": "application/octet-stream",
            "x-file-name": encodeURIComponent(name),
            "x-upload-id": key,
            ...(declared ? { "content-length": String(size) } : {})
          },
          body: bytes()
        });
        const data = await response.json();
        return { status: response.status, data: data.data, envelope: data };
      };
      const consume = async (response, expectedBytes) => {
        assert.equal(response.status, 200);
        assert.match(response.headers.get("content-disposition"), /attachment/);
        assert.match(response.headers.get("content-security-policy"), /sandbox/);
        const hash = crypto.createHash("sha256");
        let count = 0;
        for await (const chunk of response.body) {
          hash.update(chunk);
          count += chunk.length;
        }
        assert.equal(count, expectedBytes);
        return hash.digest("hex");
      };
      const partKey = crypto.randomUUID();
      const partSize = 8 * 1024 ** 2;
      const total = partSize * 2 + 19;
      const sendPart = async (offset, role = "admin", key = partKey, name = "resume.bin") => {
        const response = await fetch(base + "/api/addons/file-manager/files/upload", {
          method: "POST",
          headers: {
            authorization: "Bearer " + tokens[role],
            "content-type": "application/octet-stream",
            "x-upload-id": key,
            "x-upload-size": String(total),
            "x-upload-offset": String(offset),
            "x-part-name": name
          },
          body: Buffer.alloc(Math.min(partSize, total - offset), offset / partSize + 1)
        });
        return { status: response.status, body: await response.json() };
      };
      assert.equal((await sendPart(0, "user")).status, 413);
      assert.equal((await sendPart(partSize)).status, 410);
      const first = await sendPart(0);
      assert.equal(first.status, 202, JSON.stringify(first.body));
      assert.equal(first.body.data.offset, partSize);
      assert.equal((await sendPart(0)).body.data.offset, partSize);
      assert.equal((await sendPart(partSize * 2)).status, 409);
      assert.equal((await sendPart(partSize, "admin", partKey, "other.bin")).status, 409);
      assert.equal((await call("/api/addons/file-manager/files?q=resume.bin")).data.total, 0);
      assert.equal((await sendPart(partSize)).status, 202);
      const final = await sendPart(partSize * 2);
      assert.equal(final.status, 201, JSON.stringify(final.body));
      assert.equal((await sendPart(partSize * 2)).body.data._id, final.body.data._id);
      const path = "/api/addons/file-manager/files/" + final.body.data._id;
      const digest = crypto
        .createHash("sha256")
        .update(Buffer.alloc(partSize, 1))
        .update(Buffer.alloc(partSize, 2))
        .update(Buffer.alloc(19, 3))
        .digest("hex");
      assert.equal(
        await consume(
          await fetch(base + path + "/download", { headers: { authorization: "Bearer " + tokens.admin } }),
          total
        ),
        digest
      );
      assert.equal((await call(path, { method: "DELETE" })).status, 200);
      const size = 160 * 1024 * 1024,
        uploaded = await raw("admin", "large-160MiB.bin", size);
      assert.equal(uploaded.status, 201, JSON.stringify(uploaded.envelope));
      assert.equal(uploaded.data.bytes, size);
      assert.equal(uploaded.data.blob, undefined);
      assert.equal(uploaded.data.data, undefined);
      const expected = crypto.createHash("sha256"),
        block = Buffer.alloc(512 * 1024, 0x6a);
      for (let n = 0; n < 320; n++) expected.update(block);
      assert.equal(
        await consume(
          await fetch(base + "/api/addons/file-manager/files/" + uploaded.data._id + "/download", {
            headers: { authorization: "Bearer " + tokens.admin }
          }),
          size
        ),
        expected.digest("hex")
      );
      assert.equal(
        (await call("/api/addons/file-manager/files/" + uploaded.data._id + "/download", { role: "user" })).status,
        404
      );
      assert.equal((await raw("user", "too-big.bin", 11 * 1024 * 1024)).status, 413);
      assert.equal(
        (await raw("user", "chunked-too-big.bin", 11 * 1024 * 1024, crypto.randomUUID(), false)).status,
        413
      );
      const initial = await call("/api/admin/addons/limit-policies/file-manager");
      assert.equal(initial.status, 200);
      assert.equal(initial.data.effective.admin.fileMaxBytes, 0);
      assert.equal(
        (
          await call("/api/admin/addons/limit-policies/file-manager", {
            role: "user",
            method: "PUT",
            body: { revision: 0, standard: {}, admin: {} }
          })
        ).status,
        403
      );
      const policy = {
        revision: 0,
        standard: { fileMaxBytes: 4096, fileMaxItems: 1, storageMaxBytes: 8192 },
        admin: { fileMaxBytes: 2048 }
      };
      assert.equal(
        (await call("/api/admin/addons/limit-policies/file-manager", { method: "PUT", body: policy })).status,
        200
      );
      assert.equal((await raw("admin", "admin-policy.bin", 3000)).status, 413);
      assert.equal((await raw("user", "user-policy.bin", 4097)).status, 413);
      const key = crypto.randomUUID(),
        small = await raw("user", "allowed.bin", 2048, key);
      assert.equal(small.status, 201);
      const replay = await raw("user", "allowed.bin", 2048, key);
      assert.equal(replay.status, 201);
      assert.equal(replay.data._id, small.data._id);
      assert.equal((await raw("user", "extra.bin", 1)).status, 409);
      const own = await call("/api/addons/file-manager/files?limit=10", { role: "user" });
      assert.equal(own.data.total, 1);
      assert.equal(own.data.quota.maxFile, 4096);
      assert.equal(own.data.items[0].blob, undefined);
      const pair = await Promise.all(
        [1, 2].map(n =>
          call("/api/admin/addons/limit-policies/file-manager", {
            method: "PUT",
            body: { ...policy, revision: 1, standard: { ...policy.standard, fileMaxItems: n + 1 } }
          })
        )
      );
      assert.deepEqual(pair.map(x => x.status).sort(), [200, 409]);
      const csrf = "b".repeat(64);
      const denied = await fetch(base + "/api/admin/addons/limit-policies/file-manager", {
        method: "PUT",
        headers: { Cookie: "auth_token=" + tokens.admin + "; csrf_token=" + csrf, "content-type": "application/json" },
        body: JSON.stringify({ ...policy, revision: 2 })
      });
      assert.equal(denied.status, 403);
      await denied.text();
      const global = await call("/api/admin/addons/limit-policies/*", {
        method: "PUT",
        body: { revision: 0, standard: { futureQuota: 987654321 }, admin: { futureQuota: 0 } }
      });
      assert.equal(global.status, 200);
      const future = await call("/api/admin/addons/limit-policies/future-addon", {
        method: "PUT",
        body: { revision: 0, standard: { futureQuota: 1234567890123 }, admin: {} }
      });
      assert.equal(future.status, 200);
      await limits.refresh();
      assert.equal(governance.budget({ id: "future-addon" }, { role: "user" }).futureQuota, 1234567890123);
      assert.equal(governance.budget({ id: "another-future-addon" }, { role: "user" }).futureQuota, 987654321);
      assert.equal(await Policy.countDocuments(), 3);
      const installOfficial = async id => {
        const bytes = await example(id),
          inspected = await pkg.inspect(bytes);
        await manager.install(
          {
            archive: bytes.toString("base64"),
            digest: inspected.digest,
            capabilityApproval: governance.capabilityDiff(null, inspected.manifest).fingerprint
          },
          admin._id
        );
        await manager.enabled(id, true);
      };
      const futureArchive = version => {
        const zip = new (require("yazl").ZipFile)(),
          chunks = [];
        const ready = new Promise((resolve, reject) => {
          zip.outputStream.on("data", chunk => chunks.push(chunk));
          zip.outputStream.on("error", reject);
          zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
        });
        zip.addBuffer(
          Buffer.from(
            JSON.stringify({
              apiVersion: 1,
              id: "future-addon",
              version,
              name: "Future SDK fixture",
              core: ">=1.64.0 <2.0.0",
              entry: "server.js",
              ui: "ui.js",
              access: "user",
              permissions: [],
              settings: [],
              limits: [{ key: "futureQuota", unit: "count", default: 10 }]
            })
          ),
          "addon.json"
        );
        zip.addBuffer(
          Buffer.from(
            'exports.handle = async (request, api) => ({ quota: api.limits.get("futureQuota", 10), role: request.user.role });'
          ),
          "server.js"
        );
        zip.addBuffer(Buffer.from(""), "ui.js");
        zip.end();
        return ready;
      };
      for (const version of ["1.0.0", "1.0.1"]) {
        const bytes = await futureArchive(version),
          inspected = await pkg.inspect(bytes);
        await governance.approve(inspected, admin._id, { label: "isolated future SDK fixture" });
        await manager.install({ archive: bytes.toString("base64"), digest: inspected.digest }, admin._id);
        await manager.enabled("future-addon", true);
        const standard = await call("/api/addons/future-addon/run", { role: "user", method: "POST", body: {} }),
          administrator = await call("/api/addons/future-addon/run", { method: "POST", body: {} });
        assert.equal(standard.status, 200);
        assert.equal(standard.data.quota, 1234567890123);
        assert.equal(standard.data.role, "user");
        assert.equal(administrator.data.quota, 0);
      }
      await require("../../services/adminDeviceTrust").revokeAll(admin._id);
      assert.equal(
        (
          await call("/api/admin/addons/limit-policies/future-addon", {
            method: "PUT",
            body: { revision: 1, standard: {}, admin: {} }
          })
        ).status,
        403
      );
      assert.equal((await Policy.findById("future-addon").lean()).revision, 1);
      const verified = await call("/api/auth/admin-access/password", {
        method: "POST",
        body: { currentPassword: "limits-admin-fixture-password" }
      });
      assert.equal(verified.status, 200, "Admin explicitly verifies this device after revocation");
      await installOfficial("personal-notes");
      assert.equal(
        (
          await call("/api/admin/addons/limit-policies/personal-notes", {
            method: "PUT",
            body: { revision: 0, standard: { notes: 3 }, admin: { noteBodyChars: 999999 } }
          })
        ).status,
        200
      );
      const notes = [];
      for (let n = 0; n < 3; n++) {
        const result = await call("/api/addons/personal-notes/run", {
          role: "user",
          method: "POST",
          body: { action: "save", title: "Private note " + n, text: "fixture", images: [] }
        });
        assert.equal(result.status, 200);
        assert.ok(result.data.id, JSON.stringify(result.envelope));
        notes.push(result.data);
      }
      assert.equal(
        (
          await call("/api/admin/addons/limit-policies/personal-notes", {
            method: "PUT",
            body: { revision: 1, standard: { notes: 1 }, admin: { noteBodyChars: 999999 } }
          })
        ).status,
        200
      );
      const listedNotes = await call("/api/addons/personal-notes/run", {
        role: "user",
        method: "POST",
        body: { action: "list" }
      });
      assert.equal(listedNotes.data.notes.length, 3);
      const blockedNote = await call("/api/addons/personal-notes/run", {
        role: "user",
        method: "POST",
        body: { action: "save", title: "Blocked new note", text: "fixture", images: [] }
      });
      assert.equal(blockedNote.data.error, "NOTE_LIMIT");
      const shareNote = await call("/api/addons/personal-notes/run", {
        role: "user",
        method: "POST",
        body: {
          action: "share",
          id: notes[0].id,
          slug: "limits-protected-note",
          allowEdit: true,
          sharePasswordMode: "set",
          sharePassword: "fixture-share-password"
        }
      });
      assert.equal(shareNote.status, 200);
      assert.equal(shareNote.data.error, undefined);
      const protectedHtml = await fetch(base + "/share/notes/limits-protected-note").then(response => response.text());
      assert.ok(!protectedHtml.includes("Private note 0"));
      const unlocked = await call("/share/notes/limits-protected-note/unlock", {
        method: "POST",
        body: { password: "fixture-share-password" }
      });
      assert.equal(unlocked.status, 200);
      assert.equal(unlocked.data.limits.noteBodyChars, 10000);
      assert.equal(unlocked.data.data.text, "fixture");
      const noteEdit = await call("/share/notes/limits-protected-note/edit", {
        method: "POST",
        body: {
          password: "fixture-share-password",
          title: "Edited note",
          html: '<p><strong>Formatted</strong><img src="/image" alt="External image"><br>Second line</p>'
        }
      });
      assert.equal(noteEdit.status, 200);
      assert.equal(noteEdit.data.data.html, "<p><strong>Formatted</strong><br />Second line</p>");
      assert.equal(noteEdit.data.data.text, "Formatted\nSecond line");
      const reopened = await call("/api/addons/personal-notes/run", {
        role: "user",
        method: "POST",
        body: { action: "get", id: notes[0].id }
      });
      assert.equal(reopened.data.html, noteEdit.data.data.html);

      await installOfficial("quick-share");
      const clipboard = await call("/api/addons/quick-share/share-clipboard/items", {
        role: "user",
        method: "POST",
        body: { slug: "limits-rich-clipboard", html: "<p><em>Clipboard</em></p>" }
      });
      assert.equal(clipboard.status, 201);
      const clipboardPage = await fetch(base + "/share/clipboard/limits-rich-clipboard").then(response =>
        response.text()
      );
      assert.match(clipboardPage, /data-addon="share-clipboard"/);
      const sharedClipboard = await call("/share/clipboard/limits-rich-clipboard/unlock", {
        method: "POST",
        body: {}
      });
      assert.equal(sharedClipboard.status, 200);
      assert.equal(sharedClipboard.data.data.html, "<p><em>Clipboard</em></p>");
      assert.equal(sharedClipboard.data.data.text, "Clipboard");
      const upload = await fetch(base + "/api/addons/quick-share/temporary-file-share/upload", {
        method: "POST",
        headers: {
          authorization: "Bearer " + tokens.user,
          "content-type": "application/octet-stream",
          "x-file-name": "fixture.unlisted-extension"
        },
        body: "file fixture"
      });
      assert.equal(upload.status, 201);
      const sharedUpload = (await upload.json()).data;
      assert.equal(sharedUpload.maxDownloads, 10);
      const sharedFile = await call("/api/addons/quick-share/temporary-file-share/items/" + sharedUpload.id, {
        role: "user",
        method: "PATCH",
        body: { slug: "limits-arbitrary-extension", isPublic: true }
      });
      assert.equal(sharedFile.status, 200);
      const fileUrl = base + "/share/temp-file/limits-arbitrary-extension";
      const filePage = await fetch(fileUrl);
      assert.equal(filePage.status, 200);
      const csrfCookie = filePage.headers
        .getSetCookie()
        .find(cookie => cookie.startsWith("csrf_token="))
        .split(";")[0];
      await filePage.body.cancel();
      const sharedDownload = await fetch(fileUrl + "/download", {
        method: "POST",
        headers: { cookie: csrfCookie, "x-csrf-token": csrfCookie.slice("csrf_token=".length) }
      });
      assert.equal(sharedDownload.status, 200);
      assert.equal(sharedDownload.headers.get("content-type"), "application/octet-stream");
      assert.match(sharedDownload.headers.get("content-disposition"), /^attachment;.*fixture\.unlisted-extension/);
      assert.equal(await sharedDownload.text(), "file fixture");
      assert.equal(
        (
          await call("/api/admin/addons/limit-policies/quick-share", {
            method: "PUT",
            body: { revision: 0, standard: { shareItems: 3 }, admin: {} }
          })
        ).status,
        200
      );
      for (let n = 0; n < 3; n++)
        assert.equal(
          (
            await call("/api/addons/quick-share/pastebin/items", {
              role: "user",
              method: "POST",
              body: { title: "Existing paste " + n, text: "fixture", isPublic: false }
            })
          ).status,
          201
        );
      assert.equal(
        (
          await call("/api/admin/addons/limit-policies/quick-share", {
            method: "PUT",
            body: { revision: 1, standard: { shareItems: 1 }, admin: {} }
          })
        ).status,
        200
      );
      const pasted = await call("/api/addons/quick-share/pastebin/items?limit=10&page=1", { role: "user" });
      assert.equal(pasted.data.total, 3);
      assert.equal(pasted.data.items.length, 3);
      assert.equal(
        (
          await call("/api/addons/quick-share/pastebin/items", {
            role: "user",
            method: "POST",
            body: { title: "Blocked", text: "fixture", isPublic: false }
          })
        ).status,
        409
      );

      const fileModel = mongoose.model("file-manager:ManagedFile");
      const legacy = await fileModel.create({
        owner: admin._id,
        name: "legacy.txt",
        bytes: 6,
        data: Buffer.from("legacy")
      });
      const legacyDownload = await fetch(base + "/api/addons/file-manager/files/" + legacy._id + "/download", {
        headers: { authorization: "Bearer " + tokens.admin }
      });
      assert.equal(legacyDownload.status, 200);
      assert.equal(await legacyDownload.text(), "legacy");
      // Cover both a normal mid-stream abort and a disconnect while the
      // server is waiting for the upload record, before it can attach listeners.
      const Upload = mongoose.model("file-manager:ManagedUpload");
      for (const early of [false, true]) {
        const cancelledName = early ? "early.bin" : "cancelled.bin";
        const key = crypto.randomUUID();
        const created = Promise.withResolvers(),
          releaseUpload = Promise.withResolvers(),
          disconnected = Promise.withResolvers();
        const create = Upload.create;
        const spy = t.mock.method(Upload, "create", async function (...args) {
          const row = await create.apply(this, args);
          created.resolve();
          if (early) await releaseUpload.promise;
          return row;
        });
        server.once("request", (_req, response) => response.once("close", disconnected.resolve));
        const request = http.request(base + "/api/addons/file-manager/files/upload", {
          method: "POST",
          headers: {
            authorization: "Bearer " + tokens.admin,
            "content-type": "application/octet-stream",
            "x-file-name": cancelledName,
            "x-upload-id": key,
            "content-length": "2000"
          }
        });
        request.on("error", () => {});
        try {
          request.write(Buffer.alloc(1000));
          await created.promise;
          request.destroy();
          await disconnected.promise;
        } finally {
          releaseUpload.resolve();
          request.destroy();
          spy.mock.restore();
        }
        await t.waitFor(
          async () => {
            assert.equal(await Upload.countDocuments(), 0);
            assert.ok(!(await manager.hasActivity("file-manager")));
          },
          { interval: 25, timeout: 5000 }
        );
        assert.equal(await fileModel.countDocuments({ name: cancelledName }), 0);
      }
      const chunks = mongoose.connection.db.collection("managedfileblobs.chunks"),
        blobs = mongoose.connection.db.collection("managedfileblobs.files");
      assert.equal(await blobs.countDocuments(), 2);
      assert.equal(
        await chunks.countDocuments({
          files_id: { $nin: (await blobs.find().project({ _id: 1 }).toArray()).map(x => x._id) }
        }),
        0
      );
      assert.ok(await require("../../models/AuditLog").exists({ action: "addon.limits.saved" }));
      // A client can leave while authentication/loading is awaiting the database.
      // Its close event then predates the native response listeners, including for unlimited Admin requests.
      const runtime = await native.load(await manager.get("file-manager"));
      const originalGet = manager.get;
      let enter, release, observe, responseClosed;
      const entered = new Promise(resolve => (enter = resolve)),
        gate = new Promise(resolve => (release = resolve)),
        tracked = new Promise(resolve => (observe = resolve)),
        closed = new Promise(resolve => (responseClosed = resolve));
      manager.get = async (...args) => {
        enter();
        await gate;
        return originalGet(...args);
      };
      const originalAdd = runtime.requests.add;
      runtime.requests.add = function (item) {
        const result = originalAdd.call(this, item);
        observe();
        return result;
      };
      server.once("request", (_request, response) => response.once("close", responseClosed));
      const abandoned = http.get(base + "/api/addons/file-manager/files", {
        headers: { authorization: "Bearer " + tokens.admin }
      });
      abandoned.on("error", () => {});
      try {
        await entered;
        abandoned.destroy();
        await closed;
        release();
        await tracked;
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(runtime.requests.size, 0, "already-closed responses must not retain a native request lease");
      } finally {
        manager.get = originalGet;
        delete runtime.requests.add;
        release();
        abandoned.destroy();
      }
      console.log(
        "Verified 160 MiB upload/download hash, legacy bytes, owner isolation, ordinary/admin quotas, chunked overflow, retry, CAS, CSRF and abort cleanup"
      );
    } finally {
      await native.stop();
      if (server) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      }
      require("../../services/cache").clearAll();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(directory, { recursive: true, force: true });
      if (previous === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previous;
    }
  }
);
