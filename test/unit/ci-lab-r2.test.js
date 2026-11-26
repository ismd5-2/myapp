"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const r2 = require("../../scripts/ci-lab-r2.cjs");
function fixture() {
  const cipher = Buffer.from("age-encryption.org/v1\nsynthetic mock only");
  const id = { sourceSha: "a".repeat(40), backupId: "trial", sha256: createHash("sha256").update(cipher).digest("hex") };
  const localReceipt = Buffer.from(JSON.stringify(r2.receipt(id, cipher)));
  const objects = new Map();
  let writes = 0;
  const writer = { async putNew(k, b) {
    writes++;
    if (objects.has(k)) throw Object.assign(Error("exists"), { code: "ldr_object_exists" });
    objects.set(k, Buffer.from(b));
  } };
  const reader = { async get(k, limit) {
    const b = objects.get(k);
    if (!b || b.length > limit) throw Error("missing or oversized");
    return Buffer.from(b);
  } };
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
  await assert.rejects(r2.stageUpload({...f, id:{...f.id, sourceSha:"b".repeat(40)}}), /receipt/);
  await assert.rejects(r2.stageUpload({...f, cipher:Buffer.from("plain text")}), /cipher/);
  await assert.rejects(r2.stageUpload({...f, id:{...f.id, backupId:"../wrong"}}), /identity/);
  assert.equal(f.writes(), 0);
});
test("download must match independently supplied cipher hash", async () => {
  const f = fixture();
  await r2.stageUpload(f);
  await assert.rejects(r2.fetchStaged({...f, id:{...f.id, sha256:"b".repeat(64)}}), /cipher/);
});
test("ambiguous failure never reports complete", async () => {
  const f = fixture();
  await assert.rejects(r2.stageUpload({...f, writer:{async putNew(){throw Error("timeout");}}}), /unconfirmed/);
});
test("real client rejects unapproved storage and shared credentials before loading SDK", () => {
  assert.throws(()=>r2.buildR2({bucket:"production",approved:true}), /scope/);
  assert.throws(()=>r2.buildPair({purpose:"upload",accessKeyId:"same",secretAccessKey:"same"},
    {purpose:"restore",accessKeyId:"same",secretAccessKey:"same"}), /separate/);
});
