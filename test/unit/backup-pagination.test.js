"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fixtureRoot = fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "cleanup-backup-page-"));
process.env.BACKUP_ROOT = fixtureRoot;
test.after(() => fs.rmSync(fixtureRoot, { recursive: true, force: true }));
const validation = require("../../services/validation");
const AppError = require("../../services/appError");
const tablePresentation = require("../../services/tablePresentation");
const source = fs.readFileSync(require("node:path").join(__dirname, "../../routers/adminBackups.js"), "utf8");
const start = source.indexOf('router.get("/backups",');
const end = source.indexOf('router.get("/backups/:id/download",', start);
assert.ok(start > 0 && end > start);
test("Backup inventory preserves legacy arrays, bounds pages and rejects malformed cursors", async () => {
  let handler;
  const calls = [];
  new Function("router", "services", "validation", "AppError", "tablePresentation", source.slice(start, end))(
    {
      get(_path, fn) {
        handler = fn;
      }
    },
    {
      backup: {
        list: async () => ["legacy"],
        page: async query => {
          calls.push(query);
          return { items: [], nextCursor: null };
        }
      }
    },
    validation,
    AppError,
    tablePresentation
  );
  const request = async query => {
    let data;
    await handler(
      { query },
      {
        apiSuccess(value) {
          data = value;
        }
      }
    );
    return data;
  };
  assert.deepEqual(await request({}), ["legacy"]);
  assert.deepEqual(await request({ limit: "10" }), { items: [], nextCursor: null });
  assert.deepEqual(calls.at(-1), { limit: 10, cursor: undefined, offset: null, pattern: null });
  await request({ page: "30", limit: "50", q: "2026." });
  assert.deepEqual(calls.at(-1), { limit: 50, cursor: undefined, offset: 1450, pattern: /2026\./i });
  await assert.rejects(() => request({ page: "2", cursor: "2026-10-25T00-00-00-000Z" }), { statusCode: 400 });
  await request({ limit: "100000" });
  assert.equal(calls.at(-1).limit, 10);
  await request({ limit: "1", cursor: "2026-10-25T00-00-00-000Z" });
  assert.equal(calls.at(-1).limit, 1);
  for (const cursor of ["../../etc/passwd", "broken", { $lt: "" }, ["2026-10-25"]])
    await assert.rejects(() => request({ cursor }), { statusCode: 400 });
});

test("Filesystem cursor stays stable after a newer backup and handles missing metadata/empty pages", async () => {
  const io = require("node:fs/promises");
  const path = require("node:path");
  const backup = require("../../services/backup");
  const ids = Array.from(
    { length: 23 },
    (_, i) => "2043-01-" + String(i + 1).padStart(2, "0") + "T00-00-00-000Z"
  ).reverse();
  const newer = "2043-02-01T00-00-00-000Z";
  try {
    for (const id of ids) {
      await io.mkdir(path.join(backup.BACKUP_ROOT, id), { recursive: true });
      if (id !== ids[0])
        await io.writeFile(path.join(backup.BACKUP_ROOT, id, "backup.json"), JSON.stringify({ id, reason: "fixture" }));
    }
    const catalog = require("../../services/backupCatalog");
    const size = catalog.size;
    let checked = false;
    try {
      catalog.size = async (dir, id, options) => {
        checked = options?.readOnly === true;
        return size(dir, id, options);
      };
      const observation = await backup.page({ limit: 1, offset: 0, readOnly: true });
      assert.equal(observation.items[0].id, ids[0]);
      assert.equal(checked, true);
    } finally {
      catalog.size = size;
    }
    const first = await backup.page({ limit: 10 });
    assert.deepEqual(
      first.items.map(item => item.id),
      ids.slice(0, 10)
    );
    assert.equal(first.items[0].id, ids[0], "directory ID survives missing metadata");
    await io.mkdir(path.join(backup.BACKUP_ROOT, newer), { recursive: true });
    const second = await backup.page({ limit: 10, cursor: first.nextCursor });
    assert.deepEqual(
      second.items.map(item => item.id),
      ids.slice(10, 20)
    );
    const third = await backup.page({ limit: 10, cursor: second.nextCursor });
    assert.deepEqual(
      third.items.filter(item => item.id.startsWith("2043-")).map(item => item.id),
      ids.slice(20)
    );
    const empty = await backup.page({ limit: 10, cursor: "0000-00-00T00-00-00-000Z" });
    assert.deepEqual(empty, { items: [], nextCursor: null });
  } finally {
    for (const id of [...ids, newer]) await io.rm(path.join(backup.BACKUP_ROOT, id), { recursive: true, force: true });
  }
});
