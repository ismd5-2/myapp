const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const SystemTask = require("../../models/SystemTask");
const { httpClient } = require("../helpers/core-client");
const transfer = require("../../services/backupTransfer");
const backup = require("../../services/backup");
const uploadJobs = require("../../services/backupUploadJobs");
test(
  "backup upload HTTP enforces granular permissions, owner, CSRF and validates completion",
  {
    skip: !process.env.UI3_BACKUP_MONGO_URI && "requires disposable MongoDB",
    timeout: 120000
  },
  async () => {
    assert.match(process.env.UI3_BACKUP_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37109\/app_ci$/);
    await mongoose.connect(process.env.UI3_BACKUP_MONGO_URI, { dbName: "app_ci_sl_upload_http" });
    let server, upload, stoppedUpload;
    const users = [];
    try {
      await mongoose.connection.dropDatabase();
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false },
        { key: "single_login_session", type: "boolean", value: false }
      ]);
      await services.config.load();
      for (const [name, grants] of [
        ["owner", ["backups.read", "backups.upload"]],
        ["other", ["backups.read", "backups.upload"]],
        ["reader", ["backups.read"]],
        ["stopper", ["backups.read", "backups.upload", "backups.write", "tasks.read", "tasks.actions"]],
        ["other_stopper", ["backups.read", "backups.upload", "backups.write", "tasks.read", "tasks.actions"]]
      ]) {
        const user = await User.create({
          name,
          username: "sl_" + name,
          email: name + "@example.invalid",
          role: "user",
          passwordHash: "unused",
          permissions: { admin: grants },
          settings: { loginAlerts: false }
        });
        users.push(user);
      }
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const clients = [];
      const tokens = [];
      for (const user of users) {
        const session = await services.auth.createSession(user, {
          get: () => "backup upload fixture",
          ip: "127.0.0.1"
        });
        clients.push(await httpClient(base, session.token));
        tokens.push(session.token);
      }
      const data = Buffer.from("not a backup");
      const body = { bytes: data.length, sha256: crypto.createHash("sha256").update(data).digest("hex") };
      assert.equal((await clients[2].request("/api/admin/backups/uploads", "POST", body)).status, 403);
      const created = await clients[0].request("/api/admin/backups/uploads", "POST", body);
      assert.equal(created.status, 201, JSON.stringify(created.payload));
      upload = created.payload.data;
      assert.equal((await clients[1].request("/api/admin/backups/uploads/" + upload.id)).status, 403);
      const chunk = await clients[0].request("/api/admin/backups/uploads/" + upload.id, "PUT", {
        offset: 0,
        data: data.subarray(0, 4).toString("base64")
      });
      assert.equal(chunk.status, 200);
      assert.equal(chunk.payload.data.offset, 4);
      const uploadUrl = "/api/admin/backups/uploads/" + upload.id;
      const resumedClient = await httpClient(base, tokens[0]);
      const resume = await resumedClient.request(uploadUrl);
      assert.equal(resume.payload.data.offset, 4);
      const rejected = await resumedClient.request(uploadUrl, "PUT", { offset: 0, data: data.toString("base64") });
      assert.equal(rejected.status, 409);
      const tail = await resumedClient.request(uploadUrl, "PUT", {
        offset: resume.payload.data.offset,
        data: data.subarray(4).toString("base64")
      });
      assert.equal(tail.status, 200);
      assert.equal(tail.payload.data.offset, data.length);
      const before = (await backup.list()).map(item => item.id);
      uploadJobs.start();
      const result = await clients[0].request("/api/admin/backups/uploads/" + upload.id + "/finish", "POST", {});
      assert.equal(result.status, 202, "completion queues a background import rather than validating synchronously");
      let state;
      for (let attempt = 0; attempt < 120; attempt++) {
        const status = await clients[0].request("/api/admin/backups/uploads/" + upload.id);
        assert.equal(status.status, 200);
        state = status.payload.data.import;
        if (["failed", "imported"].includes(state?.state)) break;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      assert.equal(state?.state, "failed", "the real worker must reject the invalid archive");
      assert.equal(state.errorKey, "admin.backup_invalid_upload");
      assert.deepEqual(
        (await backup.list()).map(item => item.id),
        before,
        "invalid input never enters inventory"
      );
      assert.equal(
        (
          await clients[0].request("/api/admin/backups/" + "2033-01-01T00-00-00-000Z" + "/recover", "POST", {
            scope: "full"
          })
        ).status,
        403,
        "upload permission does not grant recovery"
      );
      const [, , , stopper, otherStopper] = clients;
      const pending = await stopper.request("/api/admin/backups/uploads", "POST", body);
      assert.equal(pending.status, 201);
      stoppedUpload = pending.payload.data;
      const task = await SystemTask.findOne({ sourceNamespace: "backup-upload", sourceId: stoppedUpload.id });
      assert.ok(task);
      const taskUrl = "/api/admin/system/tasks/" + task.id;
      const detail = await stopper.request(taskUrl);
      assert.equal(detail.status, 200);
      assert.equal(detail.payload.data.task.actor, undefined);
      assert.equal(detail.payload.data.task.capabilities.cancel, true);
      const stop = taskUrl + "/actions/cancel";
      assert.equal((await otherStopper.request(stop, "POST")).status, 404);
      const stopped = await stopper.request(stop, "POST");
      assert.equal(stopped.status, 202, JSON.stringify(stopped.payload));
      assert.equal((await stopper.request(taskUrl)).payload.data.task.status, "cancelled");
      const response = await fetch(base + "/api/admin/backups/uploads", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "auth_token=" + tokens[0] + "; csrf_token=one" },
        body: JSON.stringify(body)
      });
      assert.equal(response.status, 403, "cookie upload requires CSRF proof");
    } finally {
      await uploadJobs.stop();
      if (upload) await transfer.remove(upload.id, users[0]._id).catch(() => {});
      if (stoppedUpload) await transfer.remove(stoppedUpload.id, users[3]._id).catch(() => {});
      if (server) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await require("../../services/cache").stop();
    }
  }
);
