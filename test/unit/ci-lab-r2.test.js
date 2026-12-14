"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const r2 = require("../../scripts/ci-lab-r2.cjs");
function fixture() {
  const cipher = Buffer.from("age-encryption.org/v1\nsynthetic mock only");
  const id = {
    sourceSha: "a".repeat(40),
    backupId: "trial",
    sha256: createHash("sha256").update(cipher).digest("hex")
  };
  const localReceipt = Buffer.from(JSON.stringify(r2.receipt(id, cipher)));
  const objects = new Map();
  let writes = 0;
  const writer = {
    async putNew(k, b) {
      writes++;
      if (objects.has(k)) throw Object.assign(Error("exists"), { code: "ldr_object_exists" });
      objects.set(k, Buffer.from(b));
    }
  };
  const reader = {
    async get(k, limit) {
      const b = objects.get(k);
      if (!b || b.length > limit) throw Error("missing or oversized");
      return Buffer.from(b);
    }
  };
  return { cipher, id, localReceipt, objects, writer, reader, writes: () => writes };
}
test("lab upload verifies readback and deliberately omits complete marker", async () => {
  const f = fixture();
  const result = await r2.stageUpload(f);
  assert.equal(result.completeMarker, false);
  assert.equal(result.status, "uploaded-readback-only");
  assert.equal(f.objects.size, 2);
  assert.equal((await r2.fetchStaged(f)).status, "downloaded-not-restored");
  assert.deepEqual((await r2.fetchStaged(f)).cipher, f.cipher);
});
test("same bytes retry is safe; conflicting bytes are not overwritten", async () => {
  const f = fixture();
  await r2.stageUpload(f);
  await r2.stageUpload(f);
  const key = r2.identity(f.id) + "backup.age";
  const different = Buffer.alloc(f.cipher.length, 1);
  f.objects.set(key, different);
  await assert.rejects(r2.stageUpload(f), /mismatch/);
  assert.deepEqual(f.objects.get(key), different);
});
test("wrong source, receipt or ciphertext fails before upload", async () => {
  const f = fixture();
  await assert.rejects(r2.stageUpload({ ...f, id: { ...f.id, sourceSha: "b".repeat(40) } }), /receipt/);
  await assert.rejects(r2.stageUpload({ ...f, cipher: Buffer.from("plain text") }), /cipher/);
  await assert.rejects(r2.stageUpload({ ...f, id: { ...f.id, backupId: "../wrong" } }), /identity/);
  assert.equal(f.writes(), 0);
});
test("download must match independently supplied cipher hash", async () => {
  const f = fixture();
  await r2.stageUpload(f);
  await assert.rejects(r2.fetchStaged({ ...f, id: { ...f.id, sha256: "b".repeat(64) } }), /cipher/);
});
test("ambiguous failure never reports complete", async () => {
  const f = fixture();
  await assert.rejects(
    r2.stageUpload({
      ...f,
      writer: {
        async putNew() {
          throw Error("timeout");
        }
      }
    }),
    /unconfirmed/
  );
});
test("real client rejects unapproved storage and shared credentials before loading SDK", () => {
  assert.throws(() => r2.buildR2({ bucket: "production", approved: true }), /scope/);
  assert.throws(
    () =>
      r2.buildPair(
        { purpose: "upload", accessKeyId: "same", secretAccessKey: "same" },
        { purpose: "restore", accessKeyId: "same", secretAccessKey: "same" }
      ),
    /separate/
  );
});

const { generateKeyPairSync, sign } = require("node:crypto");
function proofFixture(f, change = {}) {
  const pair = generateKeyPairSync("ed25519");
  const now = Date.parse("2026-11-27T12:00:00.000Z");
  const at = new Date(now - 1000).toISOString();
  const payload = Buffer.from(
    JSON.stringify({
      schema: 1,
      type: "lab-dr-restore-verification",
      repositoryId: 78102345,
      bucket: r2.BUCKET,
      backupId: f.id.backupId,
      sourceSha: f.id.sourceSha,
      cipherSha256: f.id.sha256,
      bytes: f.cipher.length,
      createdUtc: at,
      uploadVerifiedUtc: at,
      restoreVerifiedUtc: at,
      manifestVerified: true,
      fixtureVerified: true,
      fromOffsite: true,
      independentHost: true,
      ...change
    })
  );
  return {
    now,
    publicKey: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    signedProof: Buffer.from(
      JSON.stringify({
        schema: 1,
        payload: payload.toString("base64"),
        signature: sign(null, payload, pair.privateKey).toString("base64")
      })
    )
  };
}
test("complete marker requires independent signed restore proof and readback", async () => {
  const f = fixture();
  const p = proofFixture(f);
  await r2.stageUpload(f);
  await assert.rejects(r2.fetchComplete({ ...f, ...p }));
  const result = await r2.publishComplete({ ...f, ...p });
  assert.equal(result.completeMarker, true);
  assert.equal(result.readinessAuthorized, false);
  assert.equal(f.objects.size, 3);
  const downloaded = await r2.fetchComplete({ ...f, ...p });
  assert.equal(downloaded.status, "downloaded-attested-marker-not-restored-here");
  assert.deepEqual(downloaded.point, result.point);
  assert.equal(
    require("../../scripts/ci-lab-policy.cjs").catalogPlan([downloaded.point], p.now).verifiedRecordCount,
    1
  );
});
test("wrong proof identity, wrong trust anchor or non-independent restore never publishes marker", async () => {
  const f = fixture();
  await r2.stageUpload(f);
  await assert.rejects(
    r2.publishComplete({ ...f, ...proofFixture(f, { sourceSha: "b".repeat(40) }) }),
    /proof_invalid/
  );
  await assert.rejects(r2.publishComplete({ ...f, ...proofFixture(f, { independentHost: false }) }), /proof_invalid/);
  const p = proofFixture(f);
  const other = proofFixture(f);
  await assert.rejects(r2.publishComplete({ ...f, ...p, publicKey: other.publicKey }), /signature/);
  assert.equal(f.objects.size, 2);
});
test("stale signed proof cannot create new complete marker", async () => {
  const f = fixture();
  await r2.stageUpload(f);
  const p = proofFixture(f);
  await assert.rejects(r2.publishComplete({ ...f, ...p, now: p.now + 2 * 86400000 }), /time_invalid/);
  assert.equal(f.objects.size, 2);
});
