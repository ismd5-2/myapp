"use strict";

// Separate processes prove the persistent dispatch hold and a cold activation.
// Only a loopback test database and a dedicated temporary application are allowed.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const https = require("node:https");
const mongoose = require("mongoose");
const root = process.env.DR_FIXTURE_ROOT;
const action = process.argv[2];
const stage = action === "source" ? "source" : "target";
assert.equal(process.env.NODE_ENV, "test");
assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:37109/app_ci_dr_" + stage);
assert.equal(process.cwd(), path.join(root, stage));
assert.equal(process.env.BACKUP_ROOT, path.join(root, stage + "-backups"));
const backup = require("../../services/backup");
const config = require("../../services/config");
const queue = require("../../services/jobQueue");
const tasks = require("../../services/tasks");
const review = require("../../services/tasks/restoreReview");
const dispatch = require("../../services/recoveryDispatch");
const secret = require("../../services/secretCrypto");
const offsite = require("../../services/backupOffsite");
const User = require("../../models/User");
const Job = require("../../models/CoreJob");
const email = require("../../services/emailOutbox");
const hook = require("../../services/webhooks");
const delay = require("node:timers/promises").setTimeout;
const sample = "isolated-payment";
const password = "service-drill-password-fixture";
const file = path.join(process.cwd(), "addon-data", "fixture", "document.bin");
const report = (key, data) => process.stdout.write(key + " " + JSON.stringify(data) + "\n");

async function create(db) {
  await db.dropDatabase();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "restored addon content");
  await User.create({
    name: "Drill",
    email: "drill@example.invalid",
    role: "admin",
    passwordHash: await require("bcrypt").hash(password, 8),
    settings: { loginAlerts: false }
  });
  await db.collection("configs").insertMany([
    { key: "setup_completed", value: true, type: "boolean" },
    { key: "analytics_enabled", value: false, type: "boolean" },
    { key: "smtp_password", value: secret.encrypt("restored-credential"), type: "string" }
  ]);
  await config.load();
  await db.collection("systemtasks").insertOne({ kind: "backup", title: "previous host only", status: "success" });
  await db.collection("payments").createIndex({ receipt: 1 }, { unique: true });
  await db.collection("payments").insertOne({ receipt: sample, amount: 107 });
  await Job.create({ name: "core.echo", payload: { message: "safe-drill" }, dedupeKey: "probe" });
  await db
    .collection("emailoutboxes")
    .insertOne({ status: "pending", payload: secret.encrypt("synthetic"), attempts: 0, to: "fixture@example.invalid" });
  await db.collection("webhookdeliveries").insertOne({ status: "queued", jobId: null, attempts: 0 });
  const point = await backup.create({ reason: "service-drill", pruneAfter: false });
  const archive = await backup.archive(point.id);
  try {
    await offsite.encrypt(archive.path, process.env.R2_ENCRYPTED_FIXTURE);
    report("DR_POINT", {
      id: point.id,
      digest: await backup.checksumFile(path.join(backup.BACKUP_ROOT, point.id, "recovery.json"))
    });
  } finally {
    await archive.cleanup();
  }
  await db.dropDatabase();
}
async function login(check) {
  const cert = await fs.readFile(path.join(root, "ca.pem"));
  const server = https.createServer(
    { cert, key: await fs.readFile(path.join(root, "tls.pem")) },
    require("../../app")()
  );
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = "https://127.0.0.1:" + server.address().port;
    process.env.APP_URL = url;
    const jar = {};
    const request = (route, body) =>
      new Promise((resolve, reject) => {
        const req = https.request(
          url + route,
          {
            method: body ? "POST" : "GET",
            ca: cert,
            headers: {
              cookie: Object.entries(jar)
                .map(([k, v]) => k + "=" + v)
                .join("; "),
              origin: url,
              "x-csrf-token": jar.csrf_token || "",
              "content-type": "application/json",
              "user-agent": "isolated-service-check"
            }
          },
          res => {
            assert.ok(res.socket.authorized);
            for (const item of res.headers["set-cookie"] || []) {
              const pair = item.split(";")[0],
                i = pair.indexOf("=");
              if (pair.startsWith("auth_token=")) assert.match(item, /HttpOnly/i);
              jar[pair.slice(0, i)] = pair.slice(i + 1);
            }
            let data = "";
            res.on("data", c => (data += c));
            res.on("end", () =>
              resolve({
                status: res.statusCode,
                body: res.headers["content-type"]?.includes("json") ? JSON.parse(data) : {}
              })
            );
          }
        );
        req.on("error", reject);
        req.end(body ? JSON.stringify(body) : undefined);
      });
    const ready = await request("/api/system/ready");
    assert.equal(ready.status, 200);
    assert.equal(ready.body.release.releaseSha, process.env.RELEASE_SHA);
    await request("/auth/login?admin=1");
    await request("/api/auth/login/methods");
    const login = await request("/api/auth/login", { identifier: "drill@example.invalid", password });
    assert.equal(login.status, 200, "restored password login");
    assert.ok(jar.auth_token, "a new protected session is required");
    assert.equal((await request("/api/auth/me")).status, 200);
    const access = await request("/api/auth/admin-access/password", { currentPassword: password });
    assert.equal(access.status, 200, "restored administrator access");
    assert.equal((await request("/api/admin/backups/overview")).status, 200);
    if (check) await check(request);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}
async function exercise(db) {
  await config.load();
  const actor = await User.findOne({ email: "drill@example.invalid" }).lean();
  assert.equal(config.get("maintenance"), true);
  assert.equal(await dispatch.held(), true);
  assert.equal(
    await db.collection("systemtasks").countDocuments({ title: "previous host only" }),
    0,
    "old Task Center history must stay on the original host"
  );
  await assert.rejects(config.set("maintenance", false, "boolean"), e => e.status === 409 || e.statusCode === 409);
  await assert.rejects(config.setMany([{ key: "maintenance", value: false, type: "boolean" }]));
  await assert.rejects(config.remove("maintenance"));
  const marker = await review.notice();
  assert.equal((await dispatch.summary(marker, actor)).canRelease, false);
  assert.equal((await db.collection("payments").findOne({ receipt: sample })).amount, 107);
  assert.ok((await db.collection("payments").indexes()).some(i => i.unique && i.key.receipt));
  assert.equal(await fs.readFile(file, "utf8"), "restored addon content");
  assert.equal(
    secret.decrypt((await db.collection("configs").findOne({ key: "smtp_password" })).value),
    "restored-credential"
  );
  await queue.init();
  await email.tick();
  await hook.recover();
  await tasks.init({ runOnStart: true, intervalMs: 60000 });
  const probe = () => Job.findOne({ dedupeKey: "probe" }).lean();
  assert.equal((await probe()).attempts, 0);
  assert.ok(await db.collection("emailoutboxes").findOne({ status: "pending", attempts: 0 }));
  assert.ok(await db.collection("webhookdeliveries").findOne({ status: "queued", jobId: null }));
  await login(async request => {
    const base = "/api/admin/system/tasks/";
    const status = async () => {
      const res = await request(base + "summary");
      assert.equal(res.status, 200);
      return res.body.data;
    };
    let pending = await status();
    assert.equal(pending.restoreReviewRequired, true);
    assert.equal(pending.recoveryDispatch.canRelease, false);
    for (let tries = 0; tries < 40 && !pending.restoreReview?.canAcknowledge; tries++) {
      await delay(250);
      pending = await status();
    }
    assert.equal(pending.restoreReview?.canAcknowledge, true);
    assert.equal(pending.restoreReview.boundary, marker.lastAttemptAt.toISOString());
    const ack = await request(base + "restore-review", { boundary: pending.restoreReview.boundary, reviewed: true });
    assert.equal(ack.status, 200);
    assert.equal(ack.body.data.acknowledged, true);
    assert.equal(await dispatch.held(), true);
    const state = (await status()).recoveryDispatch;
    assert.equal(state.canRelease, true);
    assert.ok(state.counts.mail >= 1 && state.counts.hooks >= 1);
    const body = { boundary: state.boundary, counts: state.counts, confirmed: true, reviewedExternal: false };
    const resume = () => request(base + "restore-resume", body);
    assert.equal((await resume()).status, 400);
    body.reviewedExternal = true;
    // The external fixture already acknowledged these two side effects.
    // Cancel both while still isolated, then require an updated backlog.
    await db.collection("emailoutboxes").updateMany({ status: "pending" }, { $set: { status: "cancelled" } });
    await db.collection("webhookdeliveries").updateMany({ status: "queued" }, { $set: { status: "cancelled" } });
    assert.equal((await resume()).status, 409);
    body.counts = (await status()).recoveryDispatch.counts;
    const released = await resume();
    assert.equal(released.status, 200);
    assert.equal(released.body.data.released, true);
    assert.equal((await resume()).status, 409);
    assert.equal((await status()).recoveryDispatch, null);
  });
  assert.equal(await dispatch.held(), false);
  assert.equal(config.get("maintenance"), true);
  for (let tries = 0; tries < 80 && (await probe()).status !== "completed"; tries++) await delay(100);
  const done = await probe();
  assert.equal(done.attempts, 1);
  assert.equal(done.result?.message, "safe-drill");
  assert.equal(await db.collection("payments").countDocuments({ receipt: sample }), 1);
  await config.set("maintenance", false, "boolean");
  assert.equal(config.get("maintenance"), false);
  await login();
  report("DR_CHECKS", {
    environment: "lab",
    source: "fixture",
    image: null,
    releaseSha: process.env.RELEASE_SHA,
    acceptedAt: new Date().toISOString(),
    approver: "isolated-lab",
    checks: {
      https: true,
      login: true,
      sample: true,
      files: true,
      credentials: true,
      worker: true,
      queueReview: true,
      isolation: true,
      freshTarget: true
    }
  });
}
async function accept() {
  await config.load();
  const user = await User.findOne({ email: "drill@example.invalid" }).lean();
  const dr = require("../../services/disasterRecovery");
  const req = {
    user,
    body: JSON.parse(await fs.readFile(path.join(root, "acceptance.json"), "utf8")),
    ip: "127.0.0.1",
    get: () => ""
  };
  await dr.drill({ source: "offsite", backupId: req.body.proof.backupId, actor: user._id, request: req });
  assert.equal((await dr.status()).operations.acceptance, null);
  await login(async request => {
    const endpoint = "/api/admin/backups/disaster-recovery/acceptance";
    const signed = await request(endpoint, req.body);
    assert.equal(signed.status, 200);
    assert.equal(signed.body.data.backupId, req.body.proof.backupId);
    assert.equal((await request(endpoint, req.body)).status, 409);
    const observed = await request("/api/admin/backups/disaster-recovery/status");
    assert.equal(observed.status, 200);
    assert.equal(observed.body.data.operations.serviceRto.state, "lab");
  });
  const status = await dr.status();
  assert.equal(status.escrow.externallyVerified, false);
  assert.equal(status.operations.serviceRto.state, "lab");
  assert.ok(status.operations.blockers.includes("lab_evidence_only"));
  assert.equal(status.offsite.state, "verified");
  assert.equal(status.operations.state, "blocked");
  report("DR_ACCEPTED", status.operations.acceptance);
}

(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI, { autoCreate: false, autoIndex: false });
    const db = mongoose.connection.db;
    if (action === "source") await create(db);
    else if (action === "exercise") await exercise(db);
    else if (action === "accept") await accept();
    else throw Error("unknown_action");
  } finally {
    queue.stop();
    await tasks.stop();
    await require("../../services/realtimeCluster").stop();
    await require("../../services/cache").stop();
    await mongoose.disconnect();
  }
})().catch(error => {
  console.error(
    error.name,
    error.message.slice(0, 140),
    error.stack
      .split("\n")
      .filter(line => line.includes(" at "))
      .slice(0, 4)
      .join("\n")
  );
  process.exitCode = 1;
});
