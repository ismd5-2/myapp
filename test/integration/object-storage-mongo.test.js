const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const temp = path.join(os.tmpdir(), "object-storage-" + process.pid);
process.env.STORAGE_ROOT = temp;
const createApp = require("../../app");
const services = require("../../services");
const s3 = require("../../services/storageS3");
const User = require("../../models/User");
const Config = require("../../models/Config");
const { httpClient } = require("../helpers/core-client");
const fixture = require("../helpers/storage-s3-server");
test(
  "Object Storage uses signed S3 transport, encrypted settings, leases, verified copy, stable URLs and grants",
  { timeout: 60000, skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(process.env.MONGO_URI || "") },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_object_storage" });
    await mongoose.connection.dropDatabase();
    const remote = await fixture.start();
    const app = createApp().listen(0, "127.0.0.1");
    try {
      await User.init();
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false }
      ]);
      await services.config.load();
      const owner = await User.create({
        name: "Storage owner",
        email: "storage@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const reader = await User.create({
        name: "Storage reader",
        email: "reader@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["storage.read"] },
        settings: { loginAlerts: false }
      });
      if (!app.listening) await new Promise(resolve => app.once("listening", resolve));
      const base = "http://127.0.0.1:" + app.address().port;
      const client = await httpClient(
        base,
        (await services.auth.createSession(owner, { ip: "127.0.0.1", get: () => "test" })).token
      );
      const ro = await httpClient(
        base,
        (await services.auth.createSession(reader, { ip: "127.0.0.1", get: () => "test" })).token
      );
      const root = "/api/admin/core/storage";
      assert.equal((await ro.request(root + "/settings")).status, 200);
      assert.equal((await ro.request(root + "/settings", "PUT", {})).status, 403);
      assert.equal((await ro.request(root + "/test", "POST", {})).status, 403);
      assert.equal((await ro.request(root + "/copy", "POST", {})).status, 403);
      let settings = (await client.request(root + "/settings")).payload.data;
      let updated = await client.request(root + "/settings", "PUT", {
        ...settings,
        endpoint: remote.endpoint,
        bucket: "media-test",
        prefix: "media/",
        accessKey: "storage-access-fixture",
        secretKey: "storage-secret-fixture"
      });
      assert.equal(updated.status, 200);
      settings = updated.payload.data;
      assert.equal(settings.secretKey, "");
      assert.equal(settings.secretKeyConfigured, true);
      assert.match((await Config.findOne({ key: "storage_s3_secret_key" }).lean()).value, /^v1\./);
      assert.equal((await client.request(root + "/settings", "PUT", { ...settings, version: "stale" })).status, 409);
      assert.equal(
        (await client.request(root + "/settings", "PUT", { ...settings, endpoint: "http://external.invalid" })).status,
        400
      );
      assert.equal((await client.request(root + "/test", "POST", {})).status, 200);
      assert.equal(remote.objects.size, 0);
      const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from("copy fixture")]);
      await services.storage.save("site", png, { name: "logo.png" });
      await services.storage.save("avatars", Buffer.from("avatar-fixture"), { name: "one.bin" });
      const preview = (await client.request(root + "/copy-preview")).payload.data;
      assert.equal(preview.files, 2);
      assert.equal(preview.retainsLocal, true);
      const queued = await client.request(root + "/copy", "POST", { version: preview.version });
      assert.equal(queued.status, 202);
      assert.equal(queued.payload.data.name, "storage.copy");
      const copied = await services.storageManagement.copy({ actor: String(owner._id), version: preview.version });
      assert.equal(copied.copied, 2);
      assert.deepEqual(await fs.readFile(path.join(temp, "site/logo.png")), png);
      assert.equal(
        (await services.storageManagement.copy({ actor: String(owner._id), version: preview.version })).identical,
        2
      );
      remote.objects.set("media/site/logo.png", { body: Buffer.from("conflict"), etag: '"conflict"' });
      await assert.rejects(
        services.storageManagement.copy({ actor: String(owner._id), version: preview.version }),
        e => e.statusCode === 409
      );
      assert.deepEqual(await fs.readFile(path.join(temp, "site/logo.png")), png);
      remote.objects.delete("media/site/logo.png");
      await services.storageManagement.copy({ actor: String(owner._id), version: preview.version });
      remote.setFailure(403);
      let denied = await client.request(root + "/settings", "PUT", { ...settings, driver: "s3" });
      assert.equal(denied.status, 409);
      assert.equal(services.storage.driver(), "local");
      assert.ok(!JSON.stringify(denied.payload).includes("provider-secret-fixture"));
      remote.setFailure(0);
      const lifecycle = require("../../services/storageLifecycle");
      const req = { user: owner, ip: "127.0.0.1", get: () => "storage-test" };
      const plan = await lifecycle.prepare(req, {
        kind: "migration",
        version: settings.version,
        target: { driver: "s3" }
      });
      const verified = await lifecycle.execute({ id: plan.id, actor: String(owner._id) });
      await lifecycle.transition(req, plan.id, { confirmation: plan.id, manifestHash: verified.manifestHash });
      settings = s3.settings();
      assert.equal(
        (await client.request(root + "/settings", "PUT", { ...settings, bucket: "other-bucket" })).status,
        409
      );
      assert.equal((await client.request(root + "/settings", "PUT", { ...settings, driver: "local" })).status, 409);
      const newFile = await services.storage.save("site", Buffer.from("remote-body"), { name: "remote.bin" });
      assert.equal(newFile.driver, "s3");
      assert.equal(newFile.url, "/uploads/site/remote.bin");
      await assert.rejects(
        services.storage.save("site", Buffer.from("conflict"), { name: "remote.bin" }),
        e => e.statusCode === 409
      );
      assert.equal((await s3.scan("", 1)).truncated, true);
      assert.equal((await s3.scan()).files.length, 3);
      await assert.rejects(
        services.storageManagement.copy({ actor: String(reader._id), version: settings.version }),
        e => e.statusCode === 403
      );
      await assert.rejects(
        services.storageManagement.copy({ actor: String(owner._id), version: "stale" }),
        e => e.statusCode === 409
      );
      let response = await fetch(base + newFile.url);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), "remote-body");
      const etag = response.headers.get("etag");
      response = await fetch(base + newFile.url, { headers: { "if-none-match": etag } });
      assert.equal(response.status, 304);
      response = await fetch(base + newFile.url, { headers: { range: "bytes=1-3" } });
      assert.equal(response.status, 206);
      assert.equal(await response.text(), "emo");
      response = await fetch(base + newFile.url, { method: "HEAD" });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-length"), "11");
      await Config.create({ key: "pwa_icon_192", value: "/uploads/site/logo.png" });
      await services.config.load();
      await fs.rm(path.join(temp, "site/logo.png"));
      response = await fetch(base + "/pwa/icon-192.png");
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
      await fs.mkdir(path.join(temp, "site"), { recursive: true });
      await fs.writeFile(path.join(temp, "site/legacy.png"), png);
      response = await fetch(base + "/uploads/site/legacy.png");
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
      assert.ok((await services.storage.list("site")).some(f => f.name === "remote.bin"));
      assert.equal((await services.storage.stats()).driver, "s3");
      await require("../../services/operationLock").run(
        "storage-copy",
        async () => {
          await assert.rejects(
            services.storage.save("site", Buffer.from("blocked"), { name: "blocked.bin" }),
            e => e.statusCode === 409
          );
          await assert.rejects(services.storage.remove(newFile.url), e => e.statusCode === 409);
        },
        { key: "storage" }
      );
      await fs.writeFile(path.join(temp, "site/remote.bin"), Buffer.from("local duplicate"));
      await services.storage.remove(newFile.url);
      await assert.rejects(fs.access(path.join(temp, "site/remote.bin")), e => e.code === "ENOENT");
      assert.equal((await fetch(base + newFile.url)).status, 404);
      remote.setFailure(403);
      response = await fetch(base + "/uploads/site/legacy.png");
      assert.equal(response.status, 503);
      remote.setFailure(0);
      assert.ok(remote.signed > 15);
    } finally {
      await new Promise(resolve => app.close(resolve));
      await remote.close();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(temp, { recursive: true, force: true });
    }
  }
);
