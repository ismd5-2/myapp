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
          .map(([Key, obj]) => ({ Key, Size: obj.ContentLength, ETag: obj.ETag, LastModified: obj.LastModified }))
      };
    if (name === "PutObjectCommand") {
      if ((IfNoneMatch === "*" && objects.has(Key)) || (IfMatch && objects.get(Key)?.ETag !== IfMatch))
        throw Object.assign(new Error("fixture CAS"), { $metadata: { httpStatusCode: 412 } });
      if (!Key.includes(".qit-trash/")) {
        assert.ok(IfMatch, "payload overwrite must be conditional");
        assert.equal(Buffer.byteLength(Body), 0);
        assert.ok(Metadata["qit-purge"]);
      }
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

test("R2 purge enforces grace, scope, deletion UUID, verified guard and immutable object identity", async () => {
  const s3 = fixture();
  const key = current.prefix + older + ".qit.enc";
  const item = await r2.archive(s3, current, older);
  const marker = r2.marker(current, older);
  const guard = async () => {};
  const purge = (deletion = item.deletion, scope = item.scope, check = guard) =>
    r2.purge(s3, current, older, deletion, scope, check);
  await assert.rejects(() => purge(), { statusCode: 409 });
  s3.objects.get(marker).LastModified = new Date(Date.now() - 31 * 86400000);
  await assert.rejects(() => purge(item.deletion, "wrong"), { statusCode: 409 });
  await assert.rejects(() => purge("00000000-0000-0000-0000-000000000000"), { statusCode: 409 });
  await assert.rejects(
    () =>
      purge(item.deletion, item.scope, async () => {
        throw Error("verification missing");
      }),
    /verification missing/
  );
  const original = s3.objects.get(key);
  s3.objects.set(key, { ...original, ETag: '"changed"' });
  await assert.rejects(() => purge(), { statusCode: 409 });
  s3.objects.set(key, original);
  assert.equal((await r2.entries(s3, current))[0].purgeAllowed, true);
  await purge();
  assert.equal(s3.objects.get(key).ContentLength, 0);
  assert.equal(s3.objects.get(marker).Metadata.state, "purged");
  assert.deepEqual(await r2.entries(s3, current), []);
  assert.deepEqual(await r2.ids(s3, current), new Set([older]));
  await assert.rejects(() => r2.assertActive(s3, current, older), { statusCode: 409 });
  await assert.rejects(() => r2.recover(s3, current, older, item.deletion, item.scope), { statusCode: 409 });
  await assert.rejects(() => r2.archive(s3, current, older), { statusCode: 409 });
  assert.ok(s3.objects.has(current.prefix + newer + ".qit.enc"));
  assert.equal(
    s3.requests.some(row => row.name === "DeleteObjectCommand"),
    false
  );
});
test("R2 pending purge reconciles ambiguous write and refuses a concurrent replacement", async () => {
  const s3 = fixture();
  const key = current.prefix + older + ".qit.enc";
  const item = await r2.archive(s3, current, older);
  const marker = r2.marker(current, older);
  s3.objects.get(marker).LastModified = new Date(Date.now() - 31 * 86400000);
  const send = s3.send;
  const purge = () => r2.purge(s3, current, older, item.deletion, item.scope, async () => {});
  s3.send = async command => {
    if (command.constructor.name === "PutObjectCommand" && command.input.Key === key) {
      const old = s3.objects.get(key);
      s3.objects.set(key, { ...old, ETag: '"concurrent"' });
      try {
        return await send(command);
      } finally {
        s3.objects.set(key, old);
      }
    }
    return send(command);
  };
  await assert.rejects(purge, /fixture CAS/);
  assert.equal((await r2.entries(s3, current))[0].purgePending, true);
  assert.equal(s3.objects.get(key).ContentLength, 16);
  await assert.rejects(() => r2.recover(s3, current, older, item.deletion, item.scope), { statusCode: 409 });
  s3.send = async command => {
    const result = await send(command);
    if (command.constructor.name === "PutObjectCommand" && command.input.Key === key) throw Error("lost response");
    return result;
  };
  await assert.rejects(purge, /lost response/);
  assert.equal(s3.objects.get(key).ContentLength, 0);
  assert.equal(s3.objects.get(marker).Metadata.state, "purging");
  s3.send = send;
  await purge();
  assert.equal(s3.objects.get(marker).Metadata.state, "purged");
  assert.equal(
    s3.requests.some(row => row.name === "DeleteObjectCommand"),
    false
  );
});
test("R2 service purge blocks unbound verification and protects a newer verified object", async t => {
  const s3 = fixture();
  const config = require("../../services/config");
  const previous = globalThis.configs;
  globalThis.configs = {
    backup_s3_endpoint: current.endpoint,
    backup_s3_region: "auto",
    backup_s3_bucket: current.bucket,
    backup_s3_prefix: current.prefix,
    backup_s3_access_key: "fixture",
    backup_s3_secret_key: "fixture"
  };
  t.after(() => {
    globalThis.configs = previous;
  });
  t.mock.method(S3Client.prototype, "send", s3.send);
  t.mock.method(S3Client.prototype, "destroy", () => {});
  t.mock.method(config, "load", async () => globalThis.configs);
  t.mock.method(require("../../services/operationLock"), "run", async (name, fn) => fn({ assert() {} }));
  t.mock.method(require("../../services/backupControl"), "protectedBackup", async () => false);
  const audits = [];
  t.mock.method(require("../../services/audit"), "record", async (req, details, options) => {
    audits.push({ details, options });
  });
  const item = await r2.archive(s3, current, older);
  s3.objects.get(r2.marker(current, older)).LastModified = new Date(Date.now() - 31 * 86400000);
  const req = {
    user: { role: "admin" },
    body: { deletion: item.deletion, scope: item.scope, confirm: "PURGE " + older + " " + item.deletion }
  };
  const run = () => offsite.trashPurge(req, older);
  globalThis.configs.backup_offsite_enabled = true;
  globalThis.configs.backup_offsite_last_verification = {
    scope: "isolated-data-files-credentials",
    checkedAt: "2043-01-04T00:00:00Z",
    evidenceVersion: 2,
    recoveryDigest: "f".repeat(64),
    id: newer,
    source: "offsite",
    success: true,
    recoveryReady: true
  };
  await assert.rejects(run, { statusCode: 409 });
  globalThis.configs.backup_offsite_last_verification.remoteEvidence = { scope: item.scope, identity: "wrong" };
  await assert.rejects(run, { statusCode: 409 });
  globalThis.configs.backup_offsite_last_verification.remoteEvidence.identity = await r2.headIdentity(
    s3,
    current,
    newer
  );
  await run();
  assert.equal(audits[0].options.strict, true);
  assert.equal(s3.objects.get(current.prefix + newer + ".qit.enc").ContentLength, 16);
  assert.equal(s3.objects.get(current.prefix + older + ".qit.enc").ContentLength, 0);
  assert.deepEqual(
    (await offsite.list()).map(row => row.id),
    [newer, verified]
  );
});

test("R2 scheduled retention requires pinned scope, fresh verification and strict audit", async t => {
  const s3 = fixture(),
    config = require("../../services/config");
  const prior = globalThis.configs;
  globalThis.configs = {
    backup_s3_endpoint: current.endpoint,
    backup_s3_region: "auto",
    backup_s3_bucket: current.bucket,
    backup_s3_prefix: current.prefix,
    backup_s3_access_key: "fixture",
    backup_s3_secret_key: "fixture"
  };
  const keys = ["BACKUP_TRASH_R2_MODE", "BACKUP_TRASH_R2_DAYS", "BACKUP_TRASH_R2_SCOPE"];
  const env = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  t.after(() => {
    globalThis.configs = prior;
    for (const key of keys) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
  });
  t.mock.method(S3Client.prototype, "send", s3.send);
  t.mock.method(S3Client.prototype, "destroy", () => {});
  t.mock.method(config, "load", async () => globalThis.configs);
  t.mock.method(require("../../services/operationLock"), "run", async (name, fn) => fn({ assert() {} }));
  t.mock.method(require("../../services/backupControl"), "protectedBackup", async () => false);
  let auditReady = false;
  const audits = [];
  t.mock.method(require("../../services/audit"), "record", async (req, details, options) => {
    if (options?.strict && !auditReady) throw Error("audit unavailable");
    audits.push({ req, details, options });
  });
  const item = await r2.archive(s3, current, older);
  s3.objects.get(r2.marker(current, older)).LastModified = new Date(Date.now() - 31 * 86400000);
  const policy = require("../../services/backupTrashRetention");
  process.env.BACKUP_TRASH_R2_MODE = "auto";
  process.env.BACKUP_TRASH_R2_DAYS = "30";
  process.env.BACKUP_TRASH_R2_SCOPE = "b".repeat(64);
  const run = () => policy.evaluate("r2", { execute: true });
  assert.equal((await run()).reason, "scope_mismatch");
  process.env.BACKUP_TRASH_R2_SCOPE = item.scope;
  assert.equal((await run()).blocked, 1);
  globalThis.configs.backup_offsite_enabled = true;
  globalThis.configs.backup_offsite_last_verification = {
    scope: "isolated-data-files-credentials",
    checkedAt: "2043-01-04T00:00:00Z",
    evidenceVersion: 2,
    recoveryDigest: "f".repeat(64),
    id: newer,
    source: "offsite",
    success: true,
    recoveryReady: true,
    remoteEvidence: { scope: item.scope, identity: await r2.headIdentity(s3, current, newer) }
  };
  assert.equal((await run()).failed, 1);
  assert.equal(s3.objects.get(current.prefix + older + ".qit.enc").ContentLength, 16);
  auditReady = true;
  assert.equal((await run()).deleted, 1);
  assert.equal(audits[0].req, null);
  assert.equal(audits[0].options.strict, true);
  assert.equal(audits[0].details.metadata.automatic, true);
  assert.equal(s3.objects.get(current.prefix + newer + ".qit.enc").ContentLength, 16);
});

test("R2 marker inventory fails closed if provider truncates without continuation or repeats a token", async () => {
  for (const response of [{ IsTruncated: true }, { IsTruncated: true, NextContinuationToken: "repeated" }]) {
    const s3 = { send: async () => ({ Contents: [], ...response }) };
    await assert.rejects(() => r2.ids(s3, current), { statusCode: 503 });
  }
});

test("R2 archive and restore refresh settings, protect recovery and require audit admission", async t => {
  const remote = fixture();
  const previous = globalThis.configs;
  globalThis.configs = {
    backup_s3_endpoint: current.endpoint,
    backup_s3_bucket: current.bucket,
    backup_s3_prefix: current.prefix,
    backup_s3_access_key: "fixture",
    backup_s3_secret_key: "fixture"
  };
  t.after(() => {
    globalThis.configs = previous;
  });
  t.mock.method(S3Client.prototype, "send", remote.send);
  t.mock.method(S3Client.prototype, "destroy", () => {});
  const config = require("../../services/config");
  let loads = 0,
    protectedJob = true,
    auditReady = false;
  t.mock.method(config, "load", async () => {
    loads++;
  });
  t.mock.method(require("../../services/operationLock"), "run", async (kind, work) => work({ assert() {} }));
  t.mock.method(require("../../services/backupControl"), "protectedBackup", async () => protectedJob);
  const events = [];
  t.mock.method(require("../../services/audit"), "record", async (req, details, options) => {
    if (options?.strict && !auditReady) throw Object.assign(Error("audit unavailable"), { statusCode: 503 });
    events.push({ action: details.action, strict: !!options?.strict });
  });
  const req = { user: { role: "admin" }, body: { scope: r2.scope(current) } };
  await assert.rejects(() => offsite.trashChange(req, older), { statusCode: 409 });
  protectedJob = false;
  await assert.rejects(() => offsite.trashChange(req, older), { statusCode: 503 });
  assert.deepEqual(await r2.entries(remote, current), []);
  auditReady = true;
  const row = await offsite.trashChange(req, older);
  req.body.deletion = row.deletion;
  auditReady = false;
  await assert.rejects(() => offsite.trashChange(req, older, true), { statusCode: 503 });
  assert.equal((await r2.entries(remote, current)).length, 1);
  auditReady = true;
  await offsite.trashChange(req, older, true);
  assert.deepEqual(await r2.entries(remote, current), []);
  assert.equal(loads, 5);
  assert.deepEqual(
    events.filter(x => x.strict).map(x => x.action),
    ["backup.r2_trash_archive_requested", "backup.r2_trash_restore_requested"]
  );
});

test("R2 batch checks one verified replacement without a bucket listing and still binds each deletion", async t => {
  const s3 = fixture();
  const previous = globalThis.configs;
  const items = [await r2.archive(s3, current, older), await r2.archive(s3, current, verified)];
  const proof = {
    scope: "isolated-data-files-credentials",
    checkedAt: "2043-01-04T00:00:00Z",
    evidenceVersion: 2,
    recoveryDigest: "f".repeat(64),
    id: newer,
    source: "offsite",
    success: true,
    recoveryReady: true,
    remoteEvidence: { scope: r2.scope(current), identity: await r2.headIdentity(s3, current, newer) }
  };
  globalThis.configs = {
    backup_s3_endpoint: current.endpoint,
    backup_s3_bucket: current.bucket,
    backup_s3_prefix: current.prefix,
    backup_s3_access_key: "fixture",
    backup_s3_secret_key: "fixture",
    backup_offsite_enabled: true,
    backup_offsite_last_verification: proof
  };
  t.after(() => {
    globalThis.configs = previous;
  });
  t.mock.method(S3Client.prototype, "send", s3.send);
  const destroy = t.mock.method(S3Client.prototype, "destroy", () => {});
  const load = t.mock.method(require("../../services/config"), "load", async () => globalThis.configs);
  const lock = t.mock.method(require("../../services/operationLock"), "run", (_name, fn) => fn({ assert() {} }));
  const jobs = t.mock.method(require("../../services/backupControl"), "protectedBackupIds", async () => new Set());
  const audit = t.mock.method(require("../../services/audit"), "record", async () => {});
  const run = (selected = items, user = { role: "admin" }) =>
    offsite.trashPurgeBatch({
      user,
      body: { items: selected, confirm: "PURGE " + selected.map(row => row.id + " " + row.deletion).join(" ") }
    });
  await assert.rejects(run(items, { role: "user" }), { statusCode: 403 });
  await assert.rejects(run([items[0], items[0]]), { statusCode: 400 });
  await assert.rejects(run([items[0], { ...items[1], scope: "0".repeat(64) }]), { statusCode: 400 });
  assert.equal(lock.mock.callCount(), 0);
  assert.ok((await run()).items.every(row => row.status === "blocked"));
  for (const { id } of items)
    s3.objects.get(r2.marker(current, id)).LastModified = new Date(Date.now() - 31 * 86400000);
  assert.ok(
    (await run(items.map(item => ({ ...item, deletion: "0".repeat(36) })))).items.every(row => row.status === "blocked")
  );
  assert.equal(audit.mock.callCount(), 0);
  s3.requests.length = 0;
  for (const method of [load, lock, jobs, destroy]) method.mock.resetCalls();
  assert.deepEqual(
    (await run()).items.map(row => row.status),
    ["purged", "purged"]
  );
  assert.deepEqual(
    [load, lock, jobs, destroy].map(method => method.mock.callCount()),
    [1, 1, 1, 1]
  );
  assert.equal(s3.requests.filter(req => req.name === "ListObjectsV2Command").length, 0);
  assert.equal(s3.requests.filter(req => req.key === current.prefix + newer + ".qit.enc").length, 1);
  assert.equal(audit.mock.calls.filter(call => call.arguments[2]?.strict).length, 2);
  for (const { id } of items) assert.equal(s3.objects.get(r2.marker(current, id)).Metadata.state, "purged");
  assert.equal(s3.objects.get(current.prefix + newer + ".qit.enc").ContentLength, 16);
});
