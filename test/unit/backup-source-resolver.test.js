"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const resolver = require("../../services/backupSourceResolver");
const policy = require("../../services/backupUploadPolicy");
const transfer = require("../../services/backupTransfer");
const AppError = require("../../services/appError");

async function fixture(t, { free = 8 * 1024 * 1024, maximum = 0, reserveCheck = async () => {} } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "source-resolver-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  t.mock.method(policy, "available", async () => free);
  t.mock.method(policy, "policy", () => ({ maxUploadBytes: maximum }));
  t.mock.method(policy, "requireSpace", reserveCheck);
  t.mock.method(transfer, "reservedBytes", async () => 0);
  return root;
}

test("source resolution streams bounded bytes, hashes them and uses only allowed HTTPS hosts", async t => {
  let requests = 0,
    checks = 0;
  const root = await fixture(t, {
    reserveCheck: async (_root, required) => {
      checks++;
      assert.ok(required >= 8 * 1024 * 1024);
    }
  });
  const payload = Buffer.alloc(1600, 65);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests++;
    assert.equal(url.href, "https://codeload.github.com/owner/repo/tar.gz/main");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers["user-agent"], "backup-source-resolver");
    assert.ok(options.signal);
    return new Response(payload, { status: 200, headers: { "content-length": String(payload.length) } });
  });
  const value = await resolver.resolve({ reference: "owner/repo@main", stagingRoot: root });
  assert.equal(value.reference, "owner/repo");
  assert.equal(value.ref, "main");
  assert.equal(value.sha256, crypto.createHash("sha256").update(payload).digest("hex"));
  assert.deepEqual(await fs.readFile(value.archive), payload);
  assert.equal(requests, 1);
  assert.ok(checks > 0);
});

test("source resolution rejects oversized streams and unsafe redirects and cleans staging", async t => {
  const root = await fixture(t, { free: 1400 });
  t.mock.method(globalThis, "fetch", async () => new Response(Buffer.alloc(1600), { status: 200 }));
  await assert.rejects(
    resolver.resolve({ reference: "owner/repo", stagingRoot: root }),
    error => error.i18nKey === "admin.backup_capacity"
  );
  assert.deepEqual(await fs.readdir(root), []);
  globalThis.fetch.mock.mockImplementation(
    async () => new Response(null, { status: 302, headers: { location: "https://127.0.0.1/secrets" } })
  );
  await assert.rejects(
    resolver.resolve({ reference: "owner/repo", stagingRoot: root }),
    /source_fetch_redirect_invalid/
  );
  assert.deepEqual(await fs.readdir(root), []);
});

test("an allowed GitHub redirect still enforces the expected checksum", async t => {
  const root = await fixture(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async url => {
    calls++;
    if (calls === 1) return new Response(null, { status: 302, headers: { location: "https://github.com/owner/repo" } });
    assert.equal(url.hostname, "github.com");
    return new Response(Buffer.alloc(1600, 1), { status: 200 });
  });
  await assert.rejects(
    resolver.resolve({ reference: "owner/repo", stagingRoot: root, expectedSha256: "0".repeat(64) }),
    /source_checksum_mismatch/
  );
  assert.equal(calls, 2);
  assert.deepEqual(await fs.readdir(root), []);
});

test("source resolution stops on live reserve or configured upload limit and cleans staging", async t => {
  const root = await fixture(t, {
    maximum: 2000,
    reserveCheck: async () => {
      throw new AppError(409, "admin.backup_capacity");
    }
  });
  t.mock.method(globalThis, "fetch", async () => new Response(Buffer.alloc(1500), { status: 200 }));
  await assert.rejects(
    resolver.resolve({ reference: "owner/repo", stagingRoot: root }),
    error => error.i18nKey === "admin.backup_capacity"
  );
  assert.deepEqual(await fs.readdir(root), []);
  globalThis.fetch.mock.mockImplementation(
    async () => new Response(Buffer.alloc(1), { status: 200, headers: { "content-length": "2001" } })
  );
  await assert.rejects(
    resolver.resolve({ reference: "owner/repo", stagingRoot: root }),
    error => error.i18nKey === "admin.backup_capacity"
  );
  assert.deepEqual(await fs.readdir(root), []);
});

test("the reference lease scavenges only owned UUID stages and preserves links and unrelated files", async t => {
  const root = await fixture(t);
  const lock = require("../../services/operationLock");
  const stale = path.join(root, ".source-" + crypto.randomUUID());
  const unrelated = path.join(root, ".source-not-owned");
  const link = path.join(root, ".source-" + crypto.randomUUID());
  await fs.mkdir(stale);
  await fs.writeFile(path.join(stale, "partial"), "partial");
  await fs.mkdir(unrelated);
  await fs.symlink(unrelated, link);
  let held = false;
  t.mock.method(lock, "run", async (kind, work, options) => {
    assert.equal(kind, "source-reference");
    assert.equal(options.key, "backup-source-reference");
    held = true;
    try {
      return await work({ assert: () => assert.equal(held, true) });
    } finally {
      held = false;
    }
  });
  const value = await resolver.withReferenceLease(root, async lease => {
    lease.assert();
    await assert.rejects(fs.stat(stale), { code: "ENOENT" });
    assert.equal((await fs.stat(unrelated)).isDirectory(), true);
    assert.equal((await fs.lstat(link)).isSymbolicLink(), true);
    return "complete";
  });
  assert.equal(value, "complete");
  assert.equal(held, false);
});

test("a lost reference lease aborts a download and removes its stage", async t => {
  let lost = false;
  const root = await fixture(t, {
    reserveCheck: async () => {
      lost = true;
    }
  });
  t.mock.method(globalThis, "fetch", async () => new Response(Buffer.alloc(1600, 65), { status: 200 }));
  await assert.rejects(
    resolver.resolve({
      reference: "owner/repo@main",
      stagingRoot: root,
      assert: () => {
        if (lost) throw new Error("source_lease_lost");
      }
    }),
    /source_lease_lost/
  );
  assert.deepEqual(await fs.readdir(root), []);
});
