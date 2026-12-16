"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const sync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { execFileSync } = require("node:child_process");
const fixture = sync.mkdtempSync(path.join(os.tmpdir(), "recovery-http-"));
process.env.BACKUP_ROOT = path.join(fixture, "backups");
test.after(() => fs.rm(fixture, { recursive: true, force: true }));
const mongoose = require("mongoose");
const createApp = require("../../app");
const services = require("../../services");
const backup = require("../../services/backup");
const control = require("../../services/backupControl");
const resolver = require("../../services/backupSourceResolver");
const githubSource = require("../../services/backupGitHubSource");
const transfer = require("../../services/backupTransfer");
const uploadJobs = require("../../services/backupUploadJobs");
const User = require("../../models/User");
const Config = require("../../models/Config");
const AuditLog = require("../../models/AuditLog");
const { httpClient } = require("../helpers/core-client");

function tarEntry(name, value = "", type = "0") {
  const body = Buffer.from(value),
    header = Buffer.alloc(512);
  header.write(name, 0, 100);
  header.write("0000644\0", 100);
  header.write(body.length.toString(8).padStart(11, "0") + "\0", 124);
  header.fill(32, 148, 156);
  header.write(type, 156);
  header.write(
    [...header]
      .reduce((sum, byte) => sum + byte, 0)
      .toString(8)
      .padStart(6, "0") + "\0 ",
    148
  );
  return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}

// No coordinator is installed or started. The only recovery request written by
// this test remains in a private temporary directory and is removed below.
test(
  "source preparation and bound recovery previews use the real HTTP permission and write-drain gates",
  { skip: !process.env.UI3_BACKUP_MONGO_URI && "requires disposable MongoDB", timeout: 240000 },
  async t => {
    assert.equal(process.env.UI3_BACKUP_MONGO_URI, "mongodb://127.0.0.1:37109/app_ci");
    assert.match(process.env.RELEASE_SHA || "", /^[a-f0-9]{40}$/);
    await fs.mkdir(backup.BACKUP_ROOT, { recursive: true });
    const source = path.join(fixture, "source");
    await fs.mkdir(source);
    await fs.writeFile(
      path.join(source, "package.json"),
      JSON.stringify({ version: require("../../package.json").version })
    );
    await fs.writeFile(path.join(source, "safe.js"), "// inert source fixture\n");
    const installed = path.join(fixture, "installed");
    await fs.cp(source, installed, { recursive: true });
    const archives = {};
    const wrapper = "repo-" + process.env.RELEASE_SHA;
    archives.github = path.join(fixture, "github.tar.gz");
    await fs.writeFile(
      archives.github,
      zlib.gzipSync(
        Buffer.concat([
          tarEntry("pax_global_header", "52 comment=" + process.env.RELEASE_SHA + "\n", "g"),
          tarEntry(wrapper + "/", "", "5"),
          tarEntry(wrapper + "/package.json", await fs.readFile(path.join(source, "package.json"))),
          tarEntry(wrapper + "/safe.js", await fs.readFile(path.join(source, "safe.js"))),
          tarEntry(wrapper + "/public/custom/example.js", "ignored runtime template"),
          Buffer.alloc(1024)
        ])
      )
    );
    const normalize = githubSource.normalize;
    t.mock.method(githubSource, "normalize", options => normalize({ ...options, sourceRoot: installed }));
    for (const [name, files] of [
      ["valid", "."],
      ["wrapper", "source"]
    ]) {
      const file = path.join(fixture, name + ".tar.gz");
      execFileSync("tar", ["-czf", file, "-C", name === "valid" ? source : fixture, files]);
      archives[name] = file;
    }
    await fs.writeFile(path.join(source, "package.json"), JSON.stringify({ version: "0.0.0-lab" }));
    archives.different = path.join(fixture, "different.tar.gz");
    execFileSync("tar", ["-czf", archives.different, "-C", source, "."]);
    let selected = "github",
      resolves = 0,
      backupId,
      jobId,
      server;
    t.mock.method(resolver, "resolve", async ({ reference, stagingRoot, expectedSha256, assert: fence }) => {
      resolves++;
      assert.equal(reference, "fixture/repo@main");
      assert.equal(stagingRoot, backup.BACKUP_ROOT);
      assert.equal(typeof fence, "function");
      fence();
      const digest = crypto
        .createHash("sha256")
        .update(await fs.readFile(archives[selected]))
        .digest("hex");
      if (expectedSha256 && expectedSha256 !== digest) throw new Error("source_checksum_mismatch");
      const stage = path.join(stagingRoot, ".source-" + crypto.randomUUID());
      await fs.mkdir(stage);
      const archive = path.join(stage, "source.tar.gz");
      await fs.copyFile(archives[selected], archive);
      fence();
      return { archive, reference: "fixture/repo", ref: "main", sha256: digest };
    });
    await mongoose.connect(process.env.UI3_BACKUP_MONGO_URI, { dbName: "app_ci_recovery_preview_http" });
    try {
      await mongoose.connection.dropDatabase();
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false },
        { key: "single_login_session", type: "boolean", value: false }
      ]);
      await services.config.load();
      const actors = {};
      for (const [name, grants] of [
        ["writer", ["backups.write"]],
        ["creator", ["backups.create"]],
        ["restorer", ["backups.restore"]],
        ["reader", ["backups.read"]]
      ]) {
        const user = await User.create({
          name,
          username: "recovery_http_" + name,
          email: name + "@example.invalid",
          role: "user",
          passwordHash: "unused",
          permissions: { admin: grants },
          settings: { loginAlerts: false }
        });
        const session = await services.auth.createSession(user, {
          get: () => "recovery HTTP fixture",
          ip: "127.0.0.1"
        });
        actors[name] = { user, token: session.token };
      }
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      for (const actor of Object.values(actors)) actor.client = await httpClient(base, actor.token);
      const body = { sourceReference: "fixture/repo@main", scope: "database" };
      for (const name of ["creator", "restorer", "reader"]) {
        for (const action of ["source-resolve", "source-deploy"])
          assert.equal((await actors[name].client.request("/api/admin/backups/" + action, "POST", body)).status, 403);
        assert.equal(
          (
            await actors[name].client.request("/api/admin/backups/source-uploads", "POST", {
              bytes: 1,
              sha256: "a".repeat(64)
            })
          ).status,
          403
        );
      }
      assert.equal(resolves, 0, "denied users never initiate a fetch or a backup");
      const noCsrf = await fetch(base + "/api/admin/backups/source-resolve", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "auth_token=" + actors.writer.token + "; csrf_token=one"
        },
        body: JSON.stringify(body)
      });
      assert.equal(noCsrf.status, 403);
      assert.equal(resolves, 0);
      const resolved = await actors.writer.client.request("/api/admin/backups/source-resolve", "POST", body);
      assert.equal(resolved.status, 200, JSON.stringify(resolved.payload));
      assert.equal(resolved.payload.data.reference, "fixture/repo");
      selected = "wrapper";
      const unsupported = await actors.writer.client.request("/api/admin/backups/source-deploy", "POST", body);
      assert.equal(unsupported.status, 409, JSON.stringify(unsupported.payload));
      assert.equal((await backup.list()).length, 0, "unsupported source is rejected before creating a backup");
      selected = "github";
      const changed = await actors.writer.client.request("/api/admin/backups/source-deploy", "POST", {
        ...body,
        expectedSha256: "f".repeat(64)
      });
      assert.equal(changed.status, 409, JSON.stringify(changed.payload));
      assert.equal((await backup.list()).length, 0);
      const prepared = await actors.writer.client.request("/api/admin/backups/source-deploy", "POST", {
        ...body,
        expectedSha256: resolved.payload.data.sha256
      });
      assert.equal(prepared.status, 201, JSON.stringify(prepared.payload));
      assert.equal(prepared.payload.data.source.releaseSha, process.env.RELEASE_SHA);
      assert.equal(prepared.payload.data.source.sha256, resolved.payload.data.sha256);
      assert.match(prepared.payload.data.source.normalizedSha256, /^[a-f0-9]{64}$/);
      assert.equal(prepared.payload.data.state, "prepared");
      assert.equal(prepared.payload.data.next, "verify_and_preview");
      assert.equal(prepared.payload.data.scope, "database");
      backupId = prepared.payload.data.backupId;
      assert.equal((await backup.inspect(backupId)).restorable, true);
      assert.equal(await control.verification(backupId), null);
      assert.deepEqual(await control.jobs(), [], "preparation cannot approve or enqueue recovery");
      assert.equal(
        (await fs.readdir(backup.BACKUP_ROOT)).some(name => name.startsWith(".source-")),
        false
      );
      // Exercise the actual HTTP queue, worker, Mongo lease and write drain.
      // A different version must fail before another backup is created.
      uploadJobs.start();
      for (const name of ["valid", "different"]) {
        const bytes = await fs.readFile(archives[name]);
        const created = await actors.writer.client.request("/api/admin/backups/source-uploads", "POST", {
          bytes: bytes.length,
          sha256: crypto.createHash("sha256").update(bytes).digest("hex")
        });
        assert.equal(created.status, 201, JSON.stringify(created.payload));
        const upload = created.payload.data;
        try {
          const endpoint = "/api/admin/backups/uploads/" + upload.id;
          assert.equal(
            (
              await actors.writer.client.request(endpoint, "PUT", {
                offset: 0,
                data: bytes.toString("base64")
              })
            ).status,
            200
          );
          const queuedUpload = await actors.writer.client.request(endpoint + "/finish", "POST", {});
          assert.equal(queuedUpload.status, 202, JSON.stringify(queuedUpload.payload));
          let state;
          for (let attempt = 0; attempt < 240; attempt++) {
            const status = await actors.writer.client.request(endpoint);
            assert.equal(status.status, 200);
            state = status.payload.data.import;
            if (["imported", "failed"].includes(state?.state)) break;
            await new Promise(resolve => setTimeout(resolve, 250));
          }
          await uploadJobs.tick();
          if (name === "valid") {
            assert.equal(state?.state, "imported", JSON.stringify(state));
            const imported = state.result;
            assert.equal(imported.sourceUpload, true);
            assert.equal(imported.requiresVerification, true);
            assert.equal(await control.verification(imported.id), null);
            assert.equal((await backup.inspect(imported.id)).restorable, true);
            assert.equal(await backup.remove(imported.id), true);
          } else {
            assert.equal(state?.state, "failed", JSON.stringify(state));
            assert.equal(state.errorKey, "admin.backup_source_archive_unsupported");
            assert.deepEqual(
              (await backup.list()).map(item => item.id),
              [backupId]
            );
          }
        } finally {
          await transfer.remove(upload.id, actors.writer.user._id).catch(() => {});
        }
      }
      await uploadJobs.stop();
      const selection = { scope: "custom", components: ["database", "runtime-files"] };
      const endpoint = "/api/admin/backups/" + backupId;
      assert.equal((await actors.reader.client.request(endpoint + "/prepare", "POST", selection)).status, 403);
      for (const action of ["diff", "plan", "prepare"]) {
        assert.equal((await actors.restorer.client.request(endpoint + "/" + action, "POST", {})).status, 400);
      }
      assert.equal((await actors.reader.client.request(endpoint + "/diff", "POST", selection)).status, 403);
      const prepare = await actors.restorer.client.request(endpoint + "/prepare", "POST", selection);
      assert.equal(prepare.status, 202, JSON.stringify(prepare.payload));
      const taskId = prepare.payload.data.id;
      const prepareStatus = endpoint + "/prepare/" + taskId + "?preview=true";
      assert.equal((await actors.reader.client.request(prepareStatus)).status, 403);
      assert.equal((await actors.writer.client.request(prepareStatus)).status, 404);
      let recoveryPreparation;
      for (let attempt = 0; attempt < 120; attempt++) {
        const response = await actors.restorer.client.request(prepareStatus);
        assert.equal(response.status, 200, JSON.stringify(response.payload));
        recoveryPreparation = response.payload.data;
        if (recoveryPreparation.isTerminal) break;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      assert.equal(recoveryPreparation?.status, "success", JSON.stringify(recoveryPreparation));
      assert.ok(recoveryPreparation.events.some(event => event.stage === "backup_verifying"));
      assert.ok((await control.verification(backupId))?.result?.success);
      assert.deepEqual(await control.jobs(), [], "verification cannot enqueue recovery");
      const shortPlan = recoveryPreparation.plan;
      assert.equal(shortPlan.confirmation, "YES");
      const diff = await actors.restorer.client.request(endpoint + "/diff", "POST", selection);
      assert.equal(diff.status, 200);
      assert.equal(diff.payload.data.impact.database, true);
      assert.equal(diff.payload.data.impact.sessionsRevoked, true);
      assert.equal(diff.payload.data.impact.code, false);
      assert.equal(diff.payload.data.target, diff.payload.data.current);
      assert.ok(diff.payload.data.impact.backupData.collections > 0);
      assert.ok(diff.payload.data.impact.runtime.length > 0);
      assert.equal(diff.payload.data.previewToken, undefined);
      assert.equal(diff.payload.data.digest, undefined);
      assert.equal(
        diff.payload.data.impact.runtime.some(item => item.sha256),
        false
      );
      assert.equal(
        (await actors.restorer.client.request(prepareStatus)).payload.data.plan.requestKey,
        shortPlan.requestKey,
        "reading the same finished preparation identifies the same approval"
      );
      assert.equal((await actors.reader.client.request(endpoint + "/plan", "POST", selection)).status, 403);
      const preview = await actors.restorer.client.request(endpoint + "/plan", "POST", selection);
      assert.equal(preview.status, 200, JSON.stringify(preview.payload));
      const plan = preview.payload.data;
      assert.equal(plan.allowed, true, JSON.stringify(plan.blockers));
      assert.deepEqual(plan.components, selection.components);
      assert.equal(plan.databaseRestorePolicy, "preserve-live-task-center-v1");
      assert.equal(plan.capacity.hostCapacity, "unverified");
      assert.match(plan.requestKey, /^[a-f0-9]{32}$/);
      const recovery = {
        ...selection,
        confirmation: shortPlan.confirmation,
        digest: shortPlan.digest,
        currentSha: shortPlan.current.releaseSha,
        previewToken: shortPlan.previewToken,
        requestKey: shortPlan.requestKey,
        expiresAt: shortPlan.expiresAt
      };
      const altered = await actors.restorer.client.request(endpoint + "/recover", "POST", {
        ...recovery,
        components: ["database"]
      });
      assert.equal(altered.status, 409, "a token cannot authorize a different selection");
      assert.equal(
        (await actors.restorer.client.request(endpoint + "/recover", "POST", { ...recovery, confirmation: "NO" }))
          .status,
        409
      );
      assert.equal(
        (await actors.writer.client.request(endpoint + "/recover", "POST", recovery)).status,
        409,
        "a signed preview is bound to the authenticated operator"
      );
      assert.deepEqual(await control.jobs(), []);
      await control.atomic(path.join(control.root(), "host.json"), {
        at: new Date().toISOString(),
        dispatchPolicy: require("../../services/recoveryDispatch").policy
      });
      const long = {
        ...recovery,
        confirmation: plan.confirmation,
        requestKey: plan.requestKey,
        previewToken: plan.previewToken,
        expiresAt: plan.expiresAt
      };
      assert.equal((await actors.writer.client.request(endpoint + "/recover", "POST", long)).status, 409);
      assert.equal(
        (await actors.restorer.client.request(endpoint + "/recover", "POST", { ...long, expiresAt: Date.now() - 1 }))
          .status,
        409
      );
      const queued = await actors.restorer.client.request(endpoint + "/recover", "POST", recovery);
      assert.equal(queued.status, 202, JSON.stringify(queued.payload));
      jobId = queued.payload.data.id;
      assert.equal(queued.payload.data.status, "queued");
      const request = await control.readRequest(jobId);
      assert.deepEqual(request.components, selection.components);
      assert.equal(request.databaseRestorePolicy, plan.databaseRestorePolicy);
      assert.equal(request.actor, String(actors.restorer.user._id));
      assert.equal(request.previewToken, undefined);
      assert.equal(await backup.remove(backupId), false, "a queued recovery protects its backup");
      const replay = await actors.restorer.client.request(endpoint + "/recover", "POST", recovery);
      assert.equal(replay.status, 202);
      assert.deepEqual(replay.payload.data, { id: jobId, status: "queued" });
      const oldClient = { ...recovery, requestKey: undefined };
      assert.equal((await actors.restorer.client.request(endpoint + "/recover", "POST", oldClient)).status, 409);
      const mismatched = { ...recovery, components: ["database"] };
      assert.equal((await actors.restorer.client.request(endpoint + "/recover", "POST", mismatched)).status, 409);
      const job = (await control.jobs())[0];
      await control.atomic(path.join(control.root(), "jobs", jobId + ".json"), { ...job, status: "success" });
      const completedReplay = await actors.restorer.client.request(endpoint + "/recover", "POST", recovery);
      assert.deepEqual(completedReplay.payload.data, { id: jobId, status: "success" });
      assert.equal((await control.jobs()).length, 1);
      const audit = await AuditLog.findOne({
        action: "backup.recovery_requested.result",
        target: backupId,
        "metadata.jobId": jobId,
        "metadata.status": "success"
      }).lean();
      assert.equal(String(audit.actor), String(actors.restorer.user._id));
      const admission = await AuditLog.findById(audit.metadata.admissionId).lean();
      assert.equal(admission.requestId, audit.requestId);
    } finally {
      await uploadJobs.stop();
      if (jobId) {
        await fs.rm(path.join(control.root(), "jobs", jobId + ".json"), { force: true });
        await fs.rm(path.join(control.root(), "requests", jobId + ".json"), { force: true });
      }
      if (backupId) await backup.remove(backupId).catch(() => {});
      if (server) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await require("../../services/cache").stop();
    }
  }
);
