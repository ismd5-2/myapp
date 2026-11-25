"use strict";
// Deliberately never reads application/production credentials. Only synthetic
// fixture objects in a fresh prefix of an explicitly named acceptance bucket.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
const media = require("../services/studioAssetS3Trash");
const io = require("../services/storageS3");
const r2 = require("../services/backupR2Trash");

function settings(env) {
  const bucket = env.TRASH_ACCEPTANCE_BUCKET || "";
  if (!/^qit-trash-acceptance-[a-z0-9-]{1,35}$/.test(bucket) || env.TRASH_ACCEPTANCE_CONFIRM !== bucket)
    throw new Error("Dedicated qit-trash-acceptance-* bucket and matching TRASH_ACCEPTANCE_CONFIRM required");
  const endpoint = env.TRASH_ACCEPTANCE_ENDPOINT || "";
  const isR2 = /^https:\/\/[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com\/?$/.test(endpoint);
  const target = {
    driver: "s3",
    provider: isR2 ? "cloudflare-r2" : "s3",
    endpoint,
    region: isR2 ? "auto" : env.TRASH_ACCEPTANCE_REGION || "",
    bucket,
    prefix: "acceptance/" + crypto.randomUUID() + "/",
    accessKey: env.TRASH_ACCEPTANCE_ACCESS_KEY || "",
    secretKey: env.TRASH_ACCEPTANCE_SECRET_KEY || ""
  };
  // Explicit endpoint: don't let a configured SDK endpoint override select a destination.
  if (!endpoint || !target.region || !target.accessKey || !target.secretKey || !media.supported(target))
    throw new Error("Explicit supported endpoint, region and isolated bucket credentials required");
  return io.validate(target);
}
async function run(target) {
  const client = new S3Client({
    region: target.region,
    endpoint: target.endpoint,
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 1,
    credentials: { accessKeyId: target.accessKey, secretAccessKey: target.secretKey }
  });
  const send = (Command, relative, input = {}) =>
    client.send(
      new Command({
        Bucket: target.bucket,
        Key: target.prefix + relative,
        ...input
      }),
      { abortSignal: AbortSignal.timeout(30000) }
    );
  const put = (relative, Body, condition) => send(PutObjectCommand, relative, { Body, ...condition });
  const head = relative => send(HeadObjectCommand, relative);
  const read = async relative =>
    Buffer.from(await (await send(GetObjectCommand, relative)).Body.transformToByteArray());
  const data = Buffer.from("QuangIT synthetic acceptance fixture " + crypto.randomUUID());
  const old = new Date(Date.now() - 31 * 86400000).toISOString();
  const rejected = error => [409, 412].includes(error?.$metadata?.httpStatusCode);
  try {
    console.log("Dedicated acceptance bucket: " + target.bucket + ", synthetic prefix: " + target.prefix);
    // Prove the provider enforces conditional requests before touching a fixture payload.
    await put("conditional-probe", data, { IfNoneMatch: "*" });
    await assert.rejects(() => put("conditional-probe", Buffer.alloc(0), { IfNoneMatch: "*" }), rejected);
    await assert.rejects(() => put("conditional-probe", Buffer.alloc(0), { IfMatch: '"not-the-etag"' }), rejected);
    assert.deepEqual(await read("conditional-probe"), data);
    const probe = await head("conditional-probe");
    await put("conditional-probe", Buffer.alloc(0), { IfMatch: probe.ETag });
    assert.equal((await head("conditional-probe")).ContentLength, 0);
    console.log("PASS conditional-write provider contract");

    const name = crypto.randomUUID() + "-acceptance.png";
    const active = "site/studio/" + name;
    await put(active, data, { IfNoneMatch: "*" });
    const store = media.createStore(target);
    let row = await store.archive(name, async () => {});
    assert.equal(io.studioTombstone(await head(active)), true);
    await store.recover(row.id);
    assert.deepEqual(await read(active), data);
    row = await store.archive(name, async () => {});
    await assert.rejects(() => store.purge(row.id, async () => {}), { statusCode: 409 });
    // Age ONLY the record created by this test, preserving the exact CAS identity.
    const record = ".studio-trash/" + row.id + ".json";
    const info = await io.studioHead(record, target);
    await io.studioWrite(record, target, Buffer.from(JSON.stringify({ ...row, deletedAt: old })), {}, info.ETag);
    await store.purge(row.id, async () => {});
    assert.equal((await head(".studio-trash/" + row.id + ".bin")).ContentLength, 0);
    assert.deepEqual(await store.list(), []);
    console.log("PASS real provider Studio archive/restore/purge");

    if (target.provider === "cloudflare-r2") {
      const id = "2043-01-01T00-00-00-000Z",
        relative = id + ".qit.enc";
      await put(relative, data, { IfNoneMatch: "*" });
      let item = await r2.archive(client, target, id);
      assert.equal((await r2.ids(client, target)).has(id), true);
      await r2.recover(client, target, id, item.deletion, item.scope);
      assert.deepEqual(await read(relative), data);
      item = await r2.archive(client, target, id);
      await assert.rejects(() => r2.purge(client, target, id, item.deletion, item.scope, async () => {}), {
        statusCode: 409
      });
      const marker = ".qit-trash/" + id + ".json";
      const prior = await head(marker);
      const metadata = { ...prior.Metadata, deletedat: old };
      await put(marker, Buffer.from(JSON.stringify({ id, ...metadata })), { IfMatch: prior.ETag, Metadata: metadata });
      await r2.purge(client, target, id, item.deletion, item.scope, async () => {});
      assert.equal((await head(relative)).ContentLength, 0);
      assert.equal((await r2.ids(client, target)).has(id), true);
      assert.deepEqual(await r2.entries(client, target), []);
      console.log("PASS real R2 backup marker/restore/purge fixture");
    }
    console.log("PASS provider acceptance; synthetic objects/tombstones retained in the printed unique prefix");
  } finally {
    client.destroy();
  }
}
if (require.main === module) {
  Promise.resolve()
    .then(() => settings(process.env))
    .then(run)
    .catch(error => {
      // Avoid printing SDK request context, credentials, or signed URLs.
      console.error(
        "BLOCKED/FAILED provider acceptance: " +
          (error.i18nKey || error.name || "Error") +
          (error.$metadata?.httpStatusCode ? " HTTP " + error.$metadata.httpStatusCode : "")
      );
      process.exitCode = 1;
    });
}
module.exports = { settings };
