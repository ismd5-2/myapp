"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { S3Client } = require("@aws-sdk/client-s3");
const s3 = require("../../services/storageS3");
const trash = require("../../services/studioAssetS3Trash");
const settings = {
  driver: "s3",
  endpoint: "https://" + "a".repeat(32) + ".r2.cloudflarestorage.com",
  region: "auto",
  bucket: "fixture-media",
  prefix: "fixture/",
  accessKey: "fixture",
  secretKey: "fixture"
};
const name = "11111111-1111-4111-8111-111111111111-fixture.png";
const active = settings.prefix + "site/studio/" + name;
const bytes = Buffer.from("fixture media bytes");
const old = () => new Date(Date.now() - 31 * 86400000);
function fixture(t) {
  const objects = new Map(),
    calls = [];
  let hook = () => {},
    after = () => {};
  function put(key, body, metadata = {}) {
    const value = {
      body: Buffer.from(body),
      ETag: '"' + crypto.createHash("md5").update(body).digest("hex") + '"',
      Metadata: metadata,
      LastModified: old(),
      ContentLength: body.length
    };
    objects.set(key, value);
    return value;
  }
  put(active, bytes);
  t.mock.method(S3Client.prototype, "destroy", () => {});
  t.mock.method(S3Client.prototype, "send", async command => {
    const kind = command.constructor.name,
      input = command.input;
    const { Key, IfMatch, IfNoneMatch, Prefix } = input;
    calls.push({ kind, input });
    hook(kind, input);
    const current = objects.get(Key);
    const error = code => Object.assign(new Error("fixture " + code), { $metadata: { httpStatusCode: code } });
    let result;
    if (kind === "ListObjectsV2Command")
      result = {
        Contents: [...objects]
          .filter(([k]) => k.startsWith(Prefix))
          .map(([Key, row]) => ({ Key, Size: row.ContentLength, ETag: row.ETag, LastModified: row.LastModified }))
      };
    else if (kind === "HeadObjectCommand" || kind === "GetObjectCommand") {
      if (!current) throw error(404);
      if (IfMatch && IfMatch !== current.ETag) throw error(412);
      result = { ...current, ...(kind === "GetObjectCommand" ? { Body: Readable.from([current.body]) } : {}) };
    } else if (kind === "PutObjectCommand") {
      assert.ok(IfMatch || IfNoneMatch === "*", "all trash writes must use CAS");
      if ((IfMatch && IfMatch !== current?.ETag) || (IfNoneMatch === "*" && current)) throw error(412);
      result = put(Key, input.Body, input.Metadata);
    } else assert.fail("unexpected " + kind);
    after(kind, input);
    return result;
  });
  return {
    objects,
    calls,
    put,
    store: trash.createStore(settings),
    hook: fn => {
      hook = fn;
    },
    after: fn => {
      after = fn;
    },
    record: id => settings.prefix + ".studio-trash/" + id + ".json",
    payload: id => settings.prefix + ".studio-trash/" + id + ".bin"
  };
}
const verify = async () => {};
test("provider gate only admits AWS S3 and Cloudflare R2; hidden key traversal rejected", async () => {
  assert.equal(trash.supported(settings), true);
  assert.equal(trash.supported({ ...settings, endpoint: "" }), true);
  assert.equal(trash.supported({ ...settings, endpoint: "https://s3.ap-southeast-1.amazonaws.com" }), true);
  assert.equal(trash.supported({ ...settings, endpoint: "https://unknown.example" }), false);
  assert.throws(() => trash.createStore({ ...settings, endpoint: "https://unknown.example" }), { statusCode: 409 });
  await assert.rejects(() => s3.studioHead("../fixture", settings), { statusCode: 400 });
});
test("S3 media archive preserves verified payload, hides original and restores only the same tombstone", async t => {
  const f = fixture(t);
  await assert.rejects(
    () =>
      f.store.archive(name, async () => {
        throw Error("referenced");
      }),
    /referenced/
  );
  assert.deepEqual(f.objects.get(active).body, bytes);
  const row = await f.store.archive(name, verify);
  assert.equal(row.state, "quarantined");
  assert.deepEqual(f.objects.get(f.payload(row.id)).body, bytes);
  assert.equal(s3.studioTombstone(f.objects.get(active)), true);
  const scan = await s3.scan("site/studio/", 1000, settings);
  assert.deepEqual(scan.files, []);
  assert.deepEqual(scan.tombstones, ["site/studio/" + name]);
  await assert.rejects(() => trash.assertNoQuarantine(settings), { statusCode: 409 });
  const tomb = f.objects.get(active);
  f.put(active, Buffer.from("different"));
  await assert.rejects(() => f.store.recover(row.id), { statusCode: 409 });
  f.objects.set(active, tomb);
  const restored = await f.store.recover(row.id);
  assert.equal(restored.state, "restored");
  assert.deepEqual(f.objects.get(active).body, bytes);
  assert.equal(f.objects.get(f.payload(row.id)).ContentLength, 0);
  assert.deepEqual(await f.store.list(), []);
  await trash.assertNoQuarantine(settings);
});
test("S3 purge requires grace and current references, retains marker, never overwrites changed payload", async t => {
  const f = fixture(t);
  const row = await f.store.archive(name, verify);
  await assert.rejects(() => f.store.purge(row.id, verify), { statusCode: 409 });
  f.put(f.record(row.id), Buffer.from(JSON.stringify({ ...row, deletedAt: old().toISOString() })));
  await assert.rejects(
    () =>
      f.store.purge(row.id, async () => {
        throw Error("reference");
      }),
    /reference/
  );
  const original = f.objects.get(f.payload(row.id));
  f.put(f.payload(row.id), Buffer.from("changed"));
  await assert.rejects(() => f.store.purge(row.id, verify), { statusCode: 409 });
  f.objects.set(f.payload(row.id), original);
  await f.store.purge(row.id, verify);
  assert.equal(f.objects.get(f.payload(row.id)).ContentLength, 0);
  assert.equal(s3.studioTombstone(f.objects.get(active)), true);
  assert.deepEqual(await f.store.list(), []);
  await assert.rejects(() => f.store.recover(row.id), { statusCode: 409 });
  assert.equal(
    f.calls.some(c => c.kind === "DeleteObjectCommand"),
    false
  );
});
test("interrupted admission and ambiguous source overwrite remain recoverable; CAS refuses concurrent source replacement", async t => {
  const f = fixture(t);
  f.hook((kind, input) => {
    if (kind === "PutObjectCommand" && input.Key === active) f.put(active, Buffer.from("concurrent"));
  });
  await assert.rejects(() => f.store.archive(name, verify), { statusCode: 409 });
  assert.equal(f.objects.get(active).body.toString(), "concurrent");
  const pending = (await f.store.list())[0];
  assert.equal(pending.state, "archiving");
  await assert.rejects(() => f.store.recover(pending.id), { statusCode: 409 });
  f.hook(() => {});
  f.put(active, bytes);
  await f.store.recover(pending.id);
  assert.deepEqual(await f.store.list(), []);
  f.after((kind, input) => {
    if (kind === "PutObjectCommand" && input.Key === active) throw Error("lost response");
  });
  await assert.rejects(() => f.store.archive(name, verify), { statusCode: 503 });
  const moved = (await f.store.list())[0];
  assert.equal(moved.state, "archiving");
  assert.equal(s3.studioTombstone(f.objects.get(active)), true);
  f.after(() => {});
  await f.store.recover(moved.id);
  assert.deepEqual(f.objects.get(active).body, bytes);
});
test("interrupted purge retries only the verified retirement; restore stays blocked", async t => {
  const f = fixture(t);
  const row = await f.store.archive(name, verify);
  f.put(f.record(row.id), Buffer.from(JSON.stringify({ ...row, deletedAt: old().toISOString() })));
  f.after((kind, input) => {
    if (kind === "PutObjectCommand" && input.Key === f.payload(row.id)) throw Error("lost response");
  });
  await assert.rejects(() => f.store.purge(row.id, verify), { statusCode: 503 });
  assert.equal((await f.store.list())[0].purgePending, true);
  await assert.rejects(() => f.store.recover(row.id), { statusCode: 409 });
  f.after(() => {});
  await f.store.purge(row.id, verify);
  assert.deepEqual(await f.store.list(), []);
});

test("public media route denies tombstones and private prefix, even with a local fallback", async t => {
  const f = fixture(t);
  const row = await f.store.archive(name, verify);
  const fs = require("node:fs/promises"),
    os = require("node:os"),
    path = require("node:path");
  const storage = require("../../services/storage");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-studio-public-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "site", "studio"), { recursive: true });
  await fs.writeFile(path.join(root, "site", "studio", name), "local fixture must not leak");
  t.mock.method(storage, "driver", () => "s3");
  t.mock.method(storage, "localRoot", () => root);
  t.mock.method(storage, "assertTopology", () => {});
  t.mock.method(s3, "open", (ns, file, options) => originalOpen(ns, file, options, settings));
  function originalOpen(ns, file, options, settings) {
    const value = f.objects.get(settings.prefix + ns + "/" + file);
    if (!value) return null;
    return { ...value, ...(options.head ? {} : { Body: Readable.from([value.body]) }) };
  }
  const app = require("express")();
  app.use("/uploads", require("../../routers/storageMedia"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port + "/uploads/";
  for (const method of ["GET", "HEAD"]) {
    const response = await fetch(base + "site/studio/" + name, { method });
    assert.equal(response.status, 404);
    assert.equal(await response.text(), "");
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal((await fetch(base + ".studio-trash/" + row.id + ".bin")).status, 400);
  const oldRoot = storage.ROOT;
  storage.ROOT = root;
  try {
    assert.deepEqual(await require("../../services/storageMediaIO").inventory(settings), []);
  } finally {
    storage.ROOT = oldRoot;
  }
});

test("S3/R2 scheduled media retention pins destination, checks references and does not retry interrupted purge", async t => {
  const f = fixture(t);
  const retention = require("../../services/studioAssetRetention");
  const media = require("../../services/studioAssetTrash");
  const storage = require("../../services/storage");
  const fs = require("node:fs/promises"),
    os = require("node:os"),
    path = require("node:path");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-media-auto-r2-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const keys = ["MEDIA_TRASH_MODE", "MEDIA_TRASH_DAYS", "MEDIA_TRASH_SCOPE", "CLUSTER_EXPECTED_NODES"];
  const prior = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  t.after(() => {
    for (const key of keys) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  });
  Object.assign(process.env, {
    MEDIA_TRASH_MODE: "auto",
    MEDIA_TRASH_DAYS: "30",
    MEDIA_TRASH_SCOPE: "b".repeat(64),
    CLUSTER_EXPECTED_NODES: "1"
  });
  t.mock.method(storage, "filePath", () => path.join(root, name));
  t.mock.method(storage, "assertTopology", () => {});
  t.mock.method(s3, "settings", () => ({ ...settings, version: "fixture" }));
  t.mock.method(require("../../services/config"), "load", async () => {});
  t.mock.method(require("../../services/storageLifecycle"), "assertNoTransition", async () => {});
  t.mock.method(require("../../services/operationLock"), "run", async (kind, work, options) => {
    assert.equal(options.key, "storage");
    return work({ assert() {} });
  });
  let referenced = true,
    auditReady = false;
  t.mock.method(
    require("../../services/repairTools"),
    "referencedMedia",
    async () => new Set(referenced ? [storage.url("site/studio", name)] : [])
  );
  for (const model of ["DocumentTemplate", "ErrorPage", "CommerceProduct"]) {
    t.mock.method(require("../../models/" + model), "find", () => ({
      select: () => ({ lean: () => ({ cursor: async function* () {} }) })
    }));
  }
  const audits = [];
  t.mock.method(require("../../services/audit"), "record", async (req, details, options) => {
    if (options?.strict && !auditReady) throw new Error("audit unavailable");
    audits.push({ req, details, options });
  });
  const archived = await f.store.archive(name, verify);
  f.put(f.record(archived.id), Buffer.from(JSON.stringify({ ...archived, deletedAt: old().toISOString() })));
  assert.equal((await retention.run()).reason, "scope_mismatch");
  process.env.MEDIA_TRASH_SCOPE = retention.scope(settings);
  assert.equal((await retention.run()).blocked, 1);
  referenced = false;
  assert.equal((await retention.run()).failed, 1);
  assert.deepEqual(f.objects.get(f.payload(archived.id)).body, bytes);
  auditReady = true;
  f.after((kind, input) => {
    if (kind === "PutObjectCommand" && input.Key === f.payload(archived.id)) throw Error("lost response");
  });
  assert.equal((await retention.run()).failed, 1);
  const pending = (await f.store.list())[0];
  assert.equal(pending.state, "purging");
  await assert.rejects(() => media.retentionPurge(pending, () => {}), { statusCode: 409 });
  f.after(() => {});
  const next = await retention.run();
  assert.equal(next.pendingManual, 1);
  assert.equal(next.deleted, 0);
  assert.equal(next.ageEligible, 0);
  await f.store.purge(archived.id, verify); // explicit recovery of the interrupted operation
  assert.deepEqual(await f.store.list(), []);
  assert.equal(audits[0].req, null);
  assert.equal(audits[0].options.strict, true);
  assert.equal(audits[0].details.metadata.automatic, true);
});
