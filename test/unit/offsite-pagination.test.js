"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { S3Client } = require("@aws-sdk/client-s3");
const offsite = require("../../services/backupOffsite");
test("Offsite native pages bind provider token to destination and destroy clients on error/abort", async t => {
  const previous = globalThis.configs;
  globalThis.configs = {
    backup_s3_bucket: "fixture",
    backup_s3_prefix: "ui3/",
    backup_s3_access_key: "fixture",
    backup_s3_secret_key: "fixture"
  };
  t.after(() => {
    globalThis.configs = previous;
  });
  const calls = [];
  let destroyed = 0,
    fail = false;
  t.mock.method(S3Client.prototype, "destroy", () => {
    destroyed++;
  });
  t.mock.method(S3Client.prototype, "send", async (command, options) => {
    calls.push(command.input);
    if (fail || options.abortSignal.aborted) throw new Error("fixture aborted");
    return {
      Contents: [
        { Key: "ui3/2026-10-25T00-00-00-000Z.qit.enc", Size: 17, LastModified: new Date() },
        { Key: "ui3/2026-10-25T00-00-00-001Z" },
        { Key: "other/2026-10-25T00-00-00-002Z.qit.enc" },
        { Key: "ui3/../../secret.qit.enc" }
      ],
      NextContinuationToken: command.input.ContinuationToken ? undefined : "opaque+/token="
    };
  });
  const first = await offsite.page({ limit: 10 });
  assert.equal(first.items.length, 1);
  assert.equal(calls[0].MaxKeys, 10);
  assert.equal(calls[0].Bucket, "fixture");
  const second = await offsite.page({ limit: 10, cursor: first.nextCursor });
  assert.equal(calls[1].ContinuationToken, "opaque+/token=");
  assert.equal(second.nextCursor, null);
  assert.equal(destroyed, 2);
  await assert.rejects(() => offsite.page({ q: "2026-10-25", cursor: first.nextCursor }), { statusCode: 400 });
  for (const cursor of ["!!", Buffer.from(JSON.stringify({ scope: "wrong", token: "x" })).toString("base64url")])
    await assert.rejects(() => offsite.page({ cursor }), { statusCode: 400 });
  globalThis.configs.backup_s3_prefix = "changed/";
  await assert.rejects(() => offsite.page({ cursor: first.nextCursor }), { statusCode: 400 });
  const signal = AbortSignal.abort();
  await assert.rejects(() => offsite.page({ signal }), /fixture aborted/);
  assert.equal(destroyed, 3);
  fail = true;
  await assert.rejects(() => offsite.page(), /fixture aborted/);
  assert.equal(destroyed, 4);
});
test("Offsite inventory and overview verify a single object in the current destination", async t => {
  const previous = globalThis.configs;
  globalThis.configs = {
    backup_offsite_enabled: true,
    backup_s3_bucket: "fixture",
    backup_s3_prefix: "ui3/",
    backup_s3_access_key: "fixture",
    backup_s3_secret_key: "fixture"
  };
  t.after(() => {
    globalThis.configs = previous;
  });
  const id = "2026-10-25T00-00-00-000Z";
  const lastModified = new Date("2026-10-25T00:01:00Z");
  const checkedAt = "2026-10-25T00:02:00Z";
  const storage = require("../../services/backupR2Trash");
  const item = { Key: "ui3/" + id + ".qit.enc", Size: 117, ETag: '"verified"', LastModified: lastModified };
  const proof = {
    id,
    source: "offsite",
    success: true,
    recoveryReady: true,
    evidenceVersion: 2,
    scope: "isolated-data-files-credentials",
    checkedAt,
    recoveryDigest: "f".repeat(64),
    remoteEvidence: {
      scope: storage.scope(offsite.settings()),
      identity: storage.identity({ ETag: item.ETag, ContentLength: item.Size })
    }
  };
  globalThis.configs.backup_offsite_last_verification = proof;
  const commands = [];
  t.mock.method(S3Client.prototype, "send", async command => {
    commands.push(command.constructor.name);
    if (command.constructor.name === "ListObjectsV2Command") return { Contents: [item] };
    assert.equal(command.input.Key, item.Key);
    return { ETag: item.ETag, ContentLength: item.Size, LastModified: item.LastModified };
  });
  assert.deepEqual(await offsite.currentVerification(), { id, checkedAt });
  assert.deepEqual(commands, ["HeadObjectCommand"]);
  assert.equal((await offsite.page()).items[0].verifiedAt, checkedAt);
  item.ETag = '"changed"';
  assert.equal((await offsite.page()).items[0].verifiedAt, undefined);
  assert.equal(await offsite.currentVerification(), null);
  item.ETag = '"verified"';
  item.LastModified = new Date("2026-10-25T00:03:00Z");
  assert.equal(await offsite.currentVerification(), null);
  const count = commands.length;
  globalThis.configs.backup_s3_bucket = "other";
  assert.equal(await offsite.currentVerification(), null);
  assert.equal(count, commands.length);
});
test("Legacy offsite list and retention still use all provider pages and newest-first ordering", async t => {
  const previous = globalThis.configs;
  globalThis.configs = {
    backup_s3_bucket: "fixture",
    backup_s3_prefix: "ui3/",
    backup_s3_access_key: "fixture",
    backup_s3_secret_key: "fixture"
  };
  t.after(() => {
    globalThis.configs = previous;
  });
  globalThis.configs.backup_offsite_enabled = true;
  const removed = [];
  let modified = new Date("2026-10-22");
  t.mock.method(S3Client.prototype, "send", async command => {
    if (command.constructor.name === "DeleteObjectCommand") {
      removed.push(command.input.Key);
      return {};
    }
    if (command.constructor.name === "HeadObjectCommand")
      return { ContentLength: 17, ETag: '"fixture"', LastModified: modified };
    const number = command.input.ContinuationToken ? 2 : 1;
    return {
      Contents: [
        {
          Key: "ui3/2026-10-2" + number + "T00-00-00-000Z.qit.enc",
          LastModified: new Date("2026-10-2" + number),
          Size: 17,
          ETag: '"fixture"'
        }
      ],
      NextContinuationToken: number === 1 ? "next" : undefined
    };
  });
  assert.deepEqual(
    (await offsite.list()).map(item => item.id),
    ["2026-10-22T00-00-00-000Z", "2026-10-21T00-00-00-000Z"]
  );
  assert.deepEqual((await offsite.pruneUnlocked(1)).removed, [], "no eligible replacement");
  const remote = require("../../services/backupR2Trash");
  globalThis.configs.backup_offsite_last_verification = {
    success: true,
    source: "offsite",
    recoveryReady: true,
    scope: "isolated-data-files-credentials",
    id: "2026-10-22T00-00-00-000Z",
    checkedAt: "2026-10-23T00:00:00Z",
    evidenceVersion: 2,
    recoveryDigest: "a".repeat(64),
    remoteEvidence: {
      scope: remote.scope(offsite.settings()),
      identity: remote.identity({ ContentLength: 17, ETag: '"fixture"' })
    }
  };
  modified = new Date("2026-10-24");
  assert.deepEqual((await offsite.pruneUnlocked(1)).removed, [], "a later upload invalidates the old verification");
  modified = new Date("2026-10-22");
  assert.deepEqual((await offsite.pruneUnlocked(1)).removed, ["2026-10-21T00-00-00-000Z"]);
  assert.deepEqual(removed, ["ui3/2026-10-21T00-00-00-000Z.qit.enc"]);
});
test("Offsite encrypted archive roundtrip authenticates bytes and rejects tampering", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ui3-offsite34-"));
  const oldKey = process.env.BACKUP_ENCRYPTION_KEY;
  process.env.BACKUP_ENCRYPTION_KEY = "1".repeat(64);
  try {
    const input = path.join(dir, "input"),
      encrypted = path.join(dir, "encrypted"),
      output = path.join(dir, "output");
    await fs.writeFile(input, "UI3 offsite fixture");
    await offsite.encrypt(input, encrypted);
    await offsite.decrypt(encrypted, output);
    assert.equal(await fs.readFile(output, "utf8"), "UI3 offsite fixture");
    const bytes = await fs.readFile(encrypted);
    bytes[bytes.length - 1] ^= 1;
    await fs.writeFile(encrypted, bytes);
    await assert.rejects(() => offsite.decrypt(encrypted, output));
  } finally {
    if (oldKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
    else process.env.BACKUP_ENCRYPTION_KEY = oldKey;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("Filtered-empty provider pages advance within one read budget and repeated tokens fail", async t => {
  const previous = globalThis.configs;
  globalThis.configs = {
    backup_s3_bucket: "fixture",
    backup_s3_prefix: "ui3/",
    backup_s3_access_key: "fixture",
    backup_s3_secret_key: "fixture"
  };
  t.after(() => {
    globalThis.configs = previous;
  });
  const signals = [],
    tokens = [];
  let repeat = false;
  t.mock.method(S3Client.prototype, "send", async (command, options) => {
    signals.push(options.abortSignal);
    tokens.push(command.input.ContinuationToken);
    if (!command.input.ContinuationToken || repeat)
      return { Contents: [{ Key: "ui3/not-a-backup" }], NextContinuationToken: "next" };
    return { Contents: [{ Key: "ui3/2026-10-25T00-00-00-000Z.qit.enc" }] };
  });
  assert.equal((await offsite.page()).items.length, 1);
  assert.deepEqual(tokens, [undefined, "next"]);
  assert.equal(signals[0], signals[1], "one 30s budget covers skipped pages");
  repeat = true;
  await assert.rejects(() => offsite.page(), /Invalid remote continuation token/);
});
