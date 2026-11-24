"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const r2 = require("../../services/backupR2Trash");
const offsite = require("../../services/backupOffsite");
const { S3Client } = require("@aws-sdk/client-s3");
const current = {
  provider: "cloudflare-r2",
  endpoint: "https://" + "a".repeat(32) + ".r2.cloudflarestorage.com",
  region: "auto",
  bucket: "fixture",
  prefix: "fixture/"
};
const newer = "2043-01-03T00-00-00-000Z";
const older = "2043-01-01T00-00-00-000Z";
const verified = "2043-01-02T00-00-00-000Z";
function fixture() {
  const objects = new Map(
    [newer, older, verified].map((id, index) => [
      current.prefix + id + ".qit.enc",
      { ETag: '"source-' + index + '"', ContentLength: 16, LastModified: new Date(id.slice(0, 10)), Metadata: {} }
    ])
  );
  let version = 0;
  const requests = [];
  async function send(command) {
    const { Key, Prefix, IfMatch, IfNoneMatch, Metadata, Body } = command.input;
    const name = command.constructor.name;
    requests.push({ name, key: Key });
    if (name === "HeadObjectCommand") {
      if (!objects.has(Key))
        throw Object.assign(new Error("fixture not found"), { $metadata: { httpStatusCode: 404 } });
      return objects.get(Key);
    }
    if (name === "ListObjectsV2Command")
      return {
        Contents: [...objects]
          .filter(([key]) => key.startsWith(Prefix))
          .map(([Key, obj]) => ({ Key, Size: obj.ContentLength, LastModified: obj.LastModified }))
      };
    if (name === "PutObjectCommand") {
      if ((IfNoneMatch === "*" && objects.has(Key)) || (IfMatch && objects.get(Key)?.ETag !== IfMatch))
        throw Object.assign(new Error("fixture CAS"), { $metadata: { httpStatusCode: 412 } });
      assert.match(Key, /\.qit-trash\//);
      objects.set(Key, {
        ETag: '"marker-' + ++version + '"',
        ContentLength: Buffer.byteLength(Body),
        Metadata,
        LastModified: new Date()
      });
      return {};
    }
    if (name === "DeleteObjectCommand") {
      objects.delete(Key);
      return {};
    }
    throw new Error("unexpected " + name);
  }
  return { objects, requests, send };
}
test("R2 marker CAS preserves encrypted archive and rejects changed bytes, stale handles and scopes", async () => {
  const s3 = fixture();
  const key = current.prefix + older + ".qit.enc";
  const prior = { ...s3.objects.get(key) };
  const item = await r2.archive(s3, current, older);
  assert.deepEqual(await r2.ids(s3, current), new Set([older]));
  await assert.rejects(() => r2.assertActive(s3, current, older), { statusCode: 409 });
  await assert.rejects(() => r2.archive(s3, current, older), { statusCode: 409 });
  await assert.rejects(() => r2.recover(s3, { ...current, bucket: "different" }, older, item.deletion, item.scope), {
    statusCode: 409
  });
  s3.objects.set(key, { ...prior, ETag: '"changed"' });
  await assert.rejects(() => r2.recover(s3, current, older, item.deletion, item.scope), { statusCode: 409 });
  s3.objects.set(key, prior);
  await r2.recover(s3, current, older, item.deletion, item.scope);
  assert.deepEqual(await r2.ids(s3, current), new Set());
  const second = await r2.archive(s3, current, older);
  await assert.rejects(() => r2.recover(s3, current, older, item.deletion, item.scope), { statusCode: 409 });
  await r2.recover(s3, current, older, second.deletion, second.scope);
  assert.deepEqual(s3.objects.get(key), prior);
  assert.equal(
    s3.requests.some(row => row.name === "DeleteObjectCommand"),
    false
  );
});
test("R2 inventory and automatic pruning exclude quarantined and retain verified objects", async t => {
  const previous = globalThis.configs;
  globalThis.configs = {
    backup_s3_endpoint: current.endpoint,
    backup_s3_region: "auto",
    backup_s3_bucket: current.bucket,
    backup_s3_prefix: current.prefix,
    backup_s3_access_key: "fixture",
    backup_s3_secret_key: "fixture",
    backup_offsite_last_verification: { id: verified, success: true }
  };
  t.after(() => {
    globalThis.configs = previous;
  });
  const s3 = fixture();
  t.mock.method(S3Client.prototype, "send", s3.send);
  t.mock.method(S3Client.prototype, "destroy", () => {});
  await r2.archive(s3, current, older);
  assert.deepEqual(
    (await offsite.list()).map(row => row.id),
    [newer, verified]
  );
  assert.deepEqual((await offsite.page()).items.map(row => row.id).sort(), [verified, newer]);
  assert.deepEqual((await offsite.pruneUnlocked(1)).removed, []);
  assert.equal(
    s3.requests.some(row => row.name === "DeleteObjectCommand"),
    false
  );
  assert.ok(s3.objects.has(current.prefix + older + ".qit.enc"));
});
