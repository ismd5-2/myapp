"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { generateKeyPairSync, sign, createHash } = require("node:crypto");
const pub = require("../../scripts/ci-lab-observer-publish.cjs");
const r2 = require("../../scripts/ci-lab-r2.cjs");
const ldr = require("../../services/labDisasterRecovery");
const now = Date.parse("2026-11-27T12:00:00.000Z");
const at = new Date(now - 1000).toISOString();
function fixture() {
  const observer = generateKeyPairSync("ed25519"),
    restore = generateKeyPairSync("ed25519");
  const restorePublicKey = restore.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const input = { schema: 1, repositoryId: 78102345, observedAt: at, labStatus: "offline", backups: [], tasks: [] };
  return { input, key: observer.privateKey, restorePublicKey, restore, now };
}
test("offline report remains visible; empty catalog never authorizes readiness", async () => {
  const f = fixture(),
    r = await pub.buildReport(f);
  assert.equal(r.health.labStatus, "offline");
  assert.equal(r.health.status, "warning");
  assert.equal(r.health.verifiedRecordCount, 0);
  assert.equal(r.health.readinessAuthorized, false);
  assert.equal(ldr.verifyReport(r.raw, r.publicKey, now).labStatus, "offline");
});
test("stale observation cannot be renewed as online", async () => {
  const f = fixture();
  f.input.observedAt = new Date(now - 360000).toISOString();
  f.input.labStatus = "online";
  assert.equal((await pub.buildReport(f)).health.labStatus, "unknown");
});
test("reject caller-supplied success, arbitrary fields and same signing key", async () => {
  const f = fixture();
  f.input.tasks = [{ status: "success", result: "independent-drill-verified" }];
  await assert.rejects(pub.buildReport(f), /unverified_task/);
  f.input.tasks = [];
  f.input.points = [];
  await assert.rejects(pub.buildReport(f), /input_invalid/);
  delete f.input.points;
  await assert.rejects(pub.buildReport({ ...f, key: f.restore.privateKey }), /independent_keys/);
});
function staged(f) {
  const cipher = Buffer.from("age-encryption.org/v1\nsynthetic only");
  const id = {
    backupId: "mock-backup",
    sourceSha: "a".repeat(40),
    sha256: createHash("sha256").update(cipher).digest("hex")
  };
  const p = {
    schema: 1,
    type: "lab-dr-restore-verification",
    repositoryId: 78102345,
    bucket: r2.BUCKET,
    backupId: id.backupId,
    sourceSha: id.sourceSha,
    cipherSha256: id.sha256,
    bytes: cipher.length,
    createdUtc: at,
    uploadVerifiedUtc: at,
    restoreVerifiedUtc: at,
    manifestVerified: true,
    fixtureVerified: true,
    fromOffsite: true,
    independentHost: true
  };
  const payload = Buffer.from(JSON.stringify(p));
  const signed = Buffer.from(
    JSON.stringify({
      schema: 1,
      payload: payload.toString("base64"),
      signature: sign(null, payload, f.restore.privateKey).toString("base64")
    })
  );
  const data = new Map([
    ["backup.age", cipher],
    ["receipt.json", Buffer.from(JSON.stringify(r2.receipt(id, cipher)))],
    ["complete.json", signed]
  ]);
  f.input.backups = [id];
  f.input.labStatus = "online";
  f.reader = {
    async get(k, limit) {
      const b = data.get(k.split("/").at(-1));
      if (!b || b.length > limit) throw Error("missing");
      return b;
    }
  };
  return data;
}
test("readback of ciphertext and signed complete marker creates attested catalog only", async () => {
  const f = fixture();
  staged(f);
  const r = await pub.buildReport(f);
  assert.equal(r.health.verifiedRecordCount, 1);
  assert.equal(r.health.status, "up");
  assert.equal(r.health.readinessAuthorized, false);
});
test("missing marker or corrupt remote ciphertext blocks publication", async () => {
  const f = fixture(),
    data = staged(f);
  data.delete("complete.json");
  await assert.rejects(pub.buildReport(f));
  staged(f).set("backup.age", Buffer.from("tampered"));
  await assert.rejects(pub.buildReport(f), /cipher_invalid/);
});
test("catalog deadline aborts an unresponsive read before any report is signed", async () => {
  const f = fixture();
  staged(f);
  let signal,
    reads = 0;
  f.reader.get = async (_key, _limit, observedSignal) => {
    signal = observedSignal;
    reads++;
    return new Promise(() => {});
  };
  await assert.rejects(pub.buildReport({ ...f, catalogDeadlineMs: 25 }), /ldr_catalog_timeout/);
  assert.equal(signal.aborted, true);
  assert.equal(reads, 1);
});
test("atomic report replacement, replay and symlink rejection", async t => {
  const f = fixture(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ldr-pub-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = await pub.buildReport(f);
  pub.publishAtomic(dir, first.raw, first.publicKey, now);
  const file = path.join(dir, "report.json");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.throws(() => pub.publishAtomic(dir, first.raw, first.publicKey, now), /not_newer/);
  const second = await pub.buildReport({ ...f, now: now + 1000 });
  pub.publishAtomic(dir, second.raw, second.publicKey, now + 1000);
  assert.deepEqual(fs.readFileSync(file), second.raw);
  fs.unlinkSync(file);
  fs.symlinkSync("/dev/null", file);
  assert.throws(() => pub.publishAtomic(dir, second.raw, second.publicKey, now + 1000));
  assert.equal(fs.lstatSync(file).isSymbolicLink(), true);
});

test("CLI publishes empty offline catalog with no R2 credential file", async t => {
  const f = fixture(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ldr-cli-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, "out");
  fs.mkdirSync(out, { mode: 0o700 });
  const input = path.join(dir, "input.json"),
    key = path.join(dir, "key.pem"),
    restore = path.join(dir, "restore.pub");
  fs.writeFileSync(input, JSON.stringify({ ...f.input, observedAt: new Date().toISOString() }), { mode: 0o600 });
  fs.writeFileSync(key, f.key.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  fs.writeFileSync(restore, f.restorePublicKey, { mode: 0o600 });
  const result = await pub.main([input, key, restore, "-", out, "--apply"]);
  assert.equal(result.publication, "report-published");
  assert.equal(result.labStatus, "offline");
  assert.equal(result.status, "warning");
  assert.equal(result.readinessAuthorized, false);
});
