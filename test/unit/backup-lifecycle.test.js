"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const r2 = require("../../services/backupR2Trash");
const library = require("../../services/backupLibrary");
const selection = require("../../services/backupSelection");
const control = require("../../services/backupControl");
const catalog = require("../../services/backupCatalog");
const maintenance = require("../../services/backupMaintenance");
const store = { provider: "cloudflare-r2", prefix: "prod/", bucket: "fixture" };
const id = n => new Date(Date.UTC(2025, 0, 1, 0, 0, n)).toISOString().replace(/[:.]/g, "-");
async function temp(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "library-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
for (const count of [100, 1000, 1001, 10000])
  test("R2 paged markers stay bounded at " + count, async () => {
    let heads = 0,
      lists = 0;
    const client = {
      async send(command) {
        const input = command.input;
        if (command.constructor.name === "HeadObjectCommand") {
          heads++;
          return {
            ETag: '"m"',
            Metadata: { state: "quarantined", bytes: "121", identity: "0".repeat(64), deletion: "a".repeat(36) },
            LastModified: new Date(0)
          };
        }
        lists++;
        const start = Number(input.ContinuationToken || 0),
          end = Math.min(count, start + input.MaxKeys);
        return {
          Contents: Array.from({ length: end - start }, (_, i) => ({ Key: r2.marker(store, id(start + i)) })),
          NextContinuationToken: end < count ? String(end) : undefined
        };
      }
    };
    const first = await r2.page(client, store, 10);
    assert.equal(first.items.length, 10);
    assert.equal(first.items[0].bytes, 121);
    assert.equal(heads, 10);
    assert.equal(lists, 1);
    await assert.rejects(r2.page(client, { ...store, prefix: "other/" }, 10, first.nextCursor), { statusCode: 400 });
    const second = await r2.page(client, store, 10, first.nextCursor);
    assert.equal(second.items[0].id, id(10));
    assert.equal(heads, 20);
    const all = await r2.entries(client, store, AbortSignal.timeout(30000));
    assert.equal(new Set(all.map(x => x.id)).size, count);
    assert.equal(lists, 2 + Math.ceil(count / 1000));
  });
test("streaming through tombstones yields a continuation even on an empty result", async () => {
  let lists = 0;
  const client = {
    async send(cmd) {
      return cmd.input.Key
        ? {
            ETag: '"m"',
            Metadata: { state: "purged", identity: "1".repeat(64), deletion: "b".repeat(36) },
            LastModified: new Date(0)
          }
        : { Contents: [{ Key: r2.marker(store, id(lists)) }], NextContinuationToken: String(++lists) };
    }
  };
  const result = await r2.page(client, store, 1);
  assert.deepEqual(result.items, []);
  assert.ok(result.nextCursor);
  assert.equal(lists, 4);
});
test("size cache is outside the archive, avoids repeated scans, invalidates on directory replacement", async t => {
  const root = await temp(t);
  t.mock.method(control, "root", () => path.join(root, ".control"));
  const dir = path.join(root, id(0));
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, "payload"), "123");
  const list = t.mock.method(fs, "readdir");
  assert.equal(await catalog.size(dir, id(0)), null);
  assert.equal(await catalog.size(dir, id(0), { measure: true }), 3);
  for (let i = 0; i < 30; i++) assert.equal(await catalog.size(dir, id(0), { measure: true }), 3);
  assert.equal(list.mock.callCount(), 1);
  await fs.rename(dir, dir + "-old");
  await fs.mkdir(dir);
  assert.equal(await catalog.size(dir, id(0)), null);
});
test("library searches use the website day of the backup ID across local and R2 storage", t => {
  const previous = globalThis.configs;
  t.after(() => {
    globalThis.configs = previous;
  });
  globalThis.configs = { site_time_zone: "America/Los_Angeles" };
  const query = { since: "2026-03-08", until: "2026-03-08" };
  const matches = library.filters(query);
  const item = { id: "2026-03-09T06-59-59-999Z-100000", tags: [] };
  assert.equal(matches(item), true);
  assert.equal(matches({ ...item, at: "2026-03-11T00:00:00Z" }), true);
  assert.equal(matches({ ...item, id: "2026-03-08T08-00-00.000Z" }), true);
  assert.equal(matches({ ...item, id: "2026-03-08T07-59-59-999Z" }), false);
  assert.equal(matches({ ...item, id: "2026-03-09T07-00-00-000Z" }), false);
  assert.equal(library.filters({ until: query.until })({ ...item, id: "unknown" }), false);
  globalThis.configs = { site_time_zone: "UTC" };
  assert.equal(library.filters(query)(item), false);
});
test("calendar keeps latest distinct UTC weeks, months, days and unparseable dates", () => {
  const items = ["2026-02-01T00", "2026-02-01T12", "2026-01-28T00", "2026-01-22T00", "2025-12-10T00", "bad"].map(
    id => ({ id })
  );
  const keep = library.keepSet(items, { daily: 1, weekly: 2, monthly: 2 });
  assert.deepEqual([...keep].sort(), ["2026-01-22T00", "2026-01-28T00", "2026-02-01T12", "bad"]);
  assert.throws(() => library.normalize("local", { daily: 0, weekly: 1, monthly: 1, enabled: true }));
  const item = { id: id(0), tags: ["safe"], bytes: 55, pinned: true };
  assert.equal(library.filters({ min: "33", max: "77", q: "SAFE", status: "pinned" })(item), true);
  assert.equal(library.filters({ min: "56" })(item), false);
  assert.deepEqual([79, 80, 90, 95, 98].map(maintenance.threshold), [0, 80, 90, 95, 95]);
  assert.equal(
    maintenance.forecast([
      { at: 0, free: 100 },
      { at: 86400000, free: 80 }
    ]),
    4
  );
  assert.equal(
    maintenance.forecast([
      { at: 0, free: 80 },
      { at: 86400000, free: 100 }
    ]),
    null
  );
});
test("metadata, contents, bulk and calendar operations enforce independent permissions", async () => {
  const req = {
    body: { action: "restore", kind: "local" },
    user: { role: "user", permissions: { admin: ["backups.read"] } }
  };
  for (const fn of [library.annotate, library.bulk, library.retention, selection.preview])
    await assert.rejects(fn(req), { statusCode: 403 });
});
test("partial selections cannot fall through to full restore or overwrite reserved state", () => {
  for (const value of [
    ["collection", "systemtasks"],
    ["collection", "coremigrations"],
    ["file", "public/uploads/../secret"],
    ["file", "public/uploads"],
    ["folder", "/tmp/x"],
    ["file", "public/uploads/a\\b"],
    ["file", "public/uploads/.", "code"],
    ["collection", "authsessions"],
    ["folder", "locales/runtime/.managed-test"]
  ]) {
    assert.throws(() => control.selection("partial", value));
  }
  const selected = control.explicitSelection({ scope: "partial", components: ["collection", "orders"] });
  assert.equal(selected.database, true);
  assert.equal(selected.files, false);
  assert.equal(selected.code, false);
  assert.throws(() => control.explicitSelection({ scope: "custom", components: ["collection", "orders"] }));
});
test("selective file and folder replacement and rollback preserve siblings and refuse symlinks", async t => {
  const root = await temp(t),
    stage = await temp(t);
  for (const dir of [root, stage]) {
    await fs.mkdir(path.join(dir, "public/uploads/folder"), { recursive: true });
    await fs.writeFile(path.join(dir, "public/uploads/folder/a"), dir);
    await fs.writeFile(path.join(dir, "public/uploads/b"), dir);
  }
  const apply = (kind, target, rollback = false) =>
    selection.replace({
      root,
      stage,
      selection: { kind, target: "public/uploads/" + target },
      rollback,
      assert: () => {},
      beforeWrite: () => {},
      copy: (src, dst) => fs.cp(src, dst, { recursive: true })
    });
  await apply("file", "folder/a");
  const read = name => fs.readFile(path.join(root, "public/uploads", name), "utf8");
  assert.equal(await read("folder/a"), stage);
  assert.equal(await read("b"), root);
  await fs.writeFile(path.join(root, "public/uploads/folder/extra"), "old");
  await apply("folder", "folder");
  await assert.rejects(read("folder/extra"), { code: "ENOENT" });
  await fs.unlink(path.join(stage, "public/uploads/folder/a"));
  await apply("file", "folder/a", true);
  await assert.rejects(read("folder/a"), { code: "ENOENT" });
  await fs.symlink(stage, path.join(root, "public/uploads/linked"));
  await assert.rejects(apply("file", "linked/b"), { statusCode: 400 });
  assert.equal(await read("b"), root);
});
test("slow purge reports partial progress on the actor channel after the response and never replays", async t => {
  const batch = require("../../services/backupTrashBatch");
  const events = [],
    tasks = require("../../services/systemTasks");
  t.mock.method(tasks, "start", async () => ({
    id: "one",
    assertLease() {},
    update: async x => events.push(x.completed),
    success: async (_, data, outcome) => events.push(outcome)
  }));
  const done = new Promise(resolve =>
    t.mock.method(require("../../services/realtime"), "emitLocalUser", (...args) => resolve(args))
  );
  let calls = 0;
  const accepted = await batch.submit({ body: { background: true } }, { actor: "alice", total: 2 }, async report => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 400));
    const items = [
      { id: id(0), status: "purged" },
      { id: id(1), status: "blocked" }
    ];
    await report(items.slice(0, 1));
    await report(items);
    return { items };
  });
  assert.equal(accepted.taskId, "one");
  assert.deepEqual((await done).slice(0, 2), ["alice", "backup:batch"]);
  assert.equal(calls, 1);
  assert.deepEqual(events, [1, 2, "partial_success"]);
});

test("partial recovery cannot separate balances, payments, commissions, or entitlements", () => {
  for (const name of [
    "wallets",
    "wallettransactions",
    "walletdeposits",
    "commerceorders",
    "commerceentitlements",
    "affiliatecommissions",
    "affiliateaccounts",
    "useraddons"
  ]) {
    assert.throws(() => selection.validate(["collection", name]), { statusCode: 400 });
    assert.throws(() => control.selection("partial", ["collection", name]), { statusCode: 400 });
  }
});
