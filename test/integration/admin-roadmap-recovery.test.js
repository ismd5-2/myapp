"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFile, execFileSync } = require("node:child_process");
const run = require("node:util").promisify(execFile);
const mongoose = require("mongoose");

const origin = "http://127.0.0.1:37339";
const source = "mongodb://127.0.0.1:37317/app_ci_roadmap_recovery_source";
const target = "mongodb://127.0.0.1:37318/app_ci_roadmap_recovery_target";
const root = path.join(__dirname, "../..");

async function waitFor(check, seconds = 45) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const value = await check().catch(() => null);
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  throw new Error("recovery fixture did not become ready");
}

test(
  "recovery rehearsal boots backed-up source and runtime on fresh MongoDB and processes a restored job",
  {
    skip: process.env.ADMIN_ROADMAP_RECOVERY_LAB !== "1",
    timeout: 300000
  },
  async () => {
    assert.equal(process.env.MONGO_URI, source);
    assert.equal(process.env.APP_URL, origin);
    assert.match(process.env.BACKUP_ROOT || "", /^\/tmp\/qit-admin-full-recovery\.[A-Za-z0-9]+$/);
    const targetRoot = await fs.mkdtemp(path.join(os.tmpdir(), "qit-admin-recovered-"));
    const fixtureName = "roadmap-recovery-" + crypto.randomBytes(6).toString("hex") + ".txt";
    const relAsset = path.join("public", "uploads", "site", fixtureName);
    const asset = path.join(root, relAsset);
    const secret = crypto.randomBytes(20).toString("base64url");
    let child,
      tail = "";
    try {
      console.log("RECOVERY source initialization");
      await mongoose.connect(source);
      // Importing the service registry registers Mongoose models, which
      // auto-create collections as soon as their connection is open.
      assert.equal((await mongoose.connection.db.listCollections().toArray()).length, 0);
      const services = require("../../services");
      await require("../../models/Config").insertMany([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "site_url", value: origin, type: "string" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        {
          key: "smtp_password",
          value: require("../../services/secretCrypto").encrypt("isolated recovery probe"),
          type: "string"
        }
      ]);
      const passwordHash = await require("bcrypt").hash(secret, 8);
      const user = await require("../../models/User").create({
        name: "Recovery fixture",
        username: "isolated_recovery_user",
        email: "isolated-recovery@example.invalid",
        role: "admin",
        passwordHash,
        settings: { loginAlerts: false }
      });
      const job = await require("../../models/CoreJob").create({
        name: "core.echo",
        payload: { message: "restored-worker-probe" },
        createdBy: user._id,
        dedupeKey: "roadmap-recovery"
      });
      await services.migrations.init({ waitMs: 20000 });
      services.migrations.stop();
      await services.config.load();
      await fs.mkdir(path.dirname(asset), { recursive: true });
      await fs.writeFile(asset, "ismd5-restored-runtime-fixture\n");
      console.log("RECOVERY snapshot creation");
      const backup = await services.backup.create({ pruneAfter: false, reason: "admin-roadmap-isolated-rehearsal" });
      const point = await services.backup.inspect(backup.id);
      assert.equal(point.recoveryReady, true);
      const backupFolder = path.join(services.backup.BACKUP_ROOT, backup.id);
      console.log("RECOVERY database verification");
      const verified = await require("../../services/backupVerification").verify(backup.id);
      assert.equal(verified.success, true);
      assert.equal(verified.credentials.status, "verified");
      const started = Date.now();
      await mongoose.disconnect();
      console.log("RECOVERY restore into new database");
      const activate = [
        'const assert = require("node:assert/strict")',
        'const mongoose = require("mongoose")',
        "const backupId = process.argv[1]",
        "async function main() {",
        '  assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:37318/app_ci_roadmap_recovery_target")',
        '  assert.equal(process.env.ADMIN_ROADMAP_RECOVERY_LAB,"1")',
        "  await mongoose.connect(process.env.MONGO_URI)",
        "  assert.equal((await mongoose.connection.db.listCollections().toArray()).length,0)",
        '  const services = require("./services")',
        "  await services.config.load()",
        '  await services.backup.restore(backupId, require("./services/backupFormat").confirmationFor(backupId))',
        '  console.log("target credentials")',
        '  const config=await require("./models/Config").findOne({key:"smtp_password"}).lean()',
        '  assert.equal(require("./services/secretCrypto").decrypt(config.value),"isolated recovery probe")',
        '  const review = require("./services/tasks/restoreReview")',
        '  const dispatch = require("./services/recoveryDispatch")',
        '  const tasks = require("./services/tasks")',
        '  const user = await require("./models/User").findOne({username:"isolated_recovery_user"}).lean()',
        '  const req = {user,ip:"127.0.0.1",get:()=>""}',
        "  assert.equal(await dispatch.held(),true)",
        '  await assert.rejects(services.config.set("maintenance",false,"boolean"),{i18nKey:"recovery_center.dispatch_held"})',
        "  await tasks.init({runOnStart:true})",
        "  const marker=await review.notice()",
        "  req.body={boundary:marker.lastAttemptAt.toISOString(), reviewed:true}",
        "  await review.acknowledge(req)",
        "  assert.equal(await dispatch.held(),true)",
        "  const state=await dispatch.summary(await review.notice(),user)",
        "  assert.equal(state.canRelease,true)",
        "  assert.deepEqual(state.counts,{jobs:1,mail:0,hooks:0,cron:0})",
        '  const probe=await require("./models/CoreJob").findOne({dedupeKey:"roadmap-recovery"}).lean()',
        '  assert.equal(probe.name,"core.echo")',
        "  assert.equal(probe.attempts,0)",
        "  req.body={boundary:state.boundary,counts:state.counts,confirmed:true,reviewedExternal:true}",
        "  await dispatch.resume(req)",
        "  assert.equal(await dispatch.held(),false)",
        "  await tasks.stop()",
        '  await services.config.set("maintenance",false,"boolean","Activate restored laboratory only")',
        "  await mongoose.disconnect()",
        "}",
        "main().then(()=>process.exit(0),error=>{ console.error(error.message); process.exit(1) })"
      ].join("\n");
      await run(process.execPath, ["-e", activate, backup.id], {
        cwd: root,
        env: { ...process.env, MONGO_URI: target },
        timeout: 80000,
        maxBuffer: 256 * 1024
      });
      for (const name of ["source.tar.gz", "files.tar.gz"])
        execFileSync("tar", ["-xzf", path.join(backupFolder, name), "-C", targetRoot], { timeout: 25000 });
      await fs.symlink(await fs.realpath(path.join(root, "node_modules")), path.join(targetRoot, "node_modules"));
      assert.equal(await fs.readFile(path.join(targetRoot, relAsset), "utf8"), "ismd5-restored-runtime-fixture\n");
      console.log("RECOVERY start restored service");
      child = spawn(process.execPath, ["server.js"], {
        cwd: targetRoot,
        env: {
          ...process.env,
          HOST: "127.0.0.1",
          PORT: "37339",
          NODE_ENV: "test",
          CACHE_DRIVER: "redis",
          REALTIME_DRIVER: "redis",
          REDIS_URL: "redis://127.0.0.1:37338",
          MONGO_URI: target
        },
        stdio: ["ignore", "pipe", "pipe"]
      });
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", chunk => {
          tail = (tail + chunk).slice(-11000);
        });
      const ready = await waitFor(async () => {
        const response = await fetch(origin + "/api/system/ready");
        const result = await response.json();
        return response.status === 200 && result.ready === true ? result : null;
      }, 135);
      console.log("RECOVERY app ready");
      assert.equal(ready.release.releaseSha, process.env.RELEASE_SHA);
      assert.equal((await fetch(origin + "/")).status, 200);
      const csrf = await fetch(origin + "/api/system/csrf-token");
      const token = (await csrf.json()).data.csrfToken;
      const cookies = csrf.headers
        .getSetCookie()
        .map(value => value.split(";")[0])
        .join("; ");
      const login = await fetch(origin + "/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": token,
          Cookie: cookies,
          Origin: origin
        },
        body: JSON.stringify({ identifier: user.username, password: secret })
      });
      assert.equal(login.status, 200);
      assert(login.headers.getSetCookie().some(value => value.startsWith("auth_token=") && value.includes("HttpOnly")));
      await mongoose.connect(target);
      const result = await waitFor(async () => {
        const row = await require("../../models/CoreJob").findById(job._id).lean();
        return row?.status === "completed" ? row.result : null;
      }, 20);
      assert.deepEqual(result, { message: "restored-worker-probe" });
      console.log(
        "RESTORE_EVIDENCE " +
          JSON.stringify({
            scope: "isolated-restored-source-db-runtime-login-worker",
            backupId: backup.id,
            release: ready.release.releaseSha,
            elapsedMs: Date.now() - started,
            verifiedCollections: verified.collections,
            verifiedDocuments: verified.documents,
            appReady: true,
            login: true,
            worker: true
          })
      );
    } catch (error) {
      if (error.stdout) console.error(error.stdout);
      if (error.stderr) console.error(error.stderr);
      if (tail) console.error(tail);
      throw error;
    } finally {
      if (child && child.exitCode === null) {
        child.kill("SIGTERM");
        await Promise.race([
          new Promise(resolve => child.once("exit", resolve)),
          new Promise(resolve => setTimeout(resolve, 3000))
        ]);
        if (child.exitCode === null) child.kill("SIGKILL");
      }
      await mongoose.disconnect();
      await fs.rm(asset, { force: true });
      await fs.rm(targetRoot, { force: true, recursive: true });
    }
  }
);
