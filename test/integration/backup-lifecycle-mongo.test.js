"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const mongoose = require("mongoose");

test(
  "Incremental capture, isolated verification and portable expansion preserve each point and reject damage",
  {
    skip: !process.env.UI3_BACKUP_MONGO_URI && "requires disposable MongoDB",
    timeout: 300000
  },
  async t => {
    const uri = process.env.UI3_BACKUP_MONGO_URI;
    assert.equal(uri, "mongodb://127.0.0.1:37109/app_ci");
    const root = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "backup-points-"));
    process.env.BACKUP_ROOT = root;
    const api = require("../../services/backup");
    const inc = require("../../services/backupIncremental");
    const library = require("../../services/backupLibrary");
    const selection = require("../../services/backupSelection");
    const control = require("../../services/backupControl");
    const live = path.resolve("public/uploads", crypto.randomUUID());
    const relative = path.relative(process.cwd(), live);
    t.after(async () => {
      await mongoose.disconnect();
      await fs.rm(live, { recursive: true, force: true });
      await fs.rm(root, { recursive: true, force: true });
    });
    await mongoose.connect(uri, { dbName: "app_ci_library_" + crypto.randomBytes(4).toString("hex") });
    const db = mongoose.connection.db;
    try {
      const users = db.collection("sample");
      await users.createIndex({ code: 1 }, { unique: true });
      await users.insertOne({ code: 1 });
      await fs.mkdir(live, { recursive: true });
      for (const key of ["keep", "remove", "change"]) await fs.writeFile(path.join(live, key), key);
      const capture = () => api.create({ incremental: true, pruneAfter: false });
      // Simulate another process committing between two collection reads.
      // The isolated verifier must see the complete state from before that commit.
      const user = new mongoose.Types.ObjectId();
      const wallets = db.collection("wallets"),
        ledger = db.collection("wallettransactions");
      await wallets.insertOne({ user, balance: 100, revision: 1 });
      await ledger.insertOne({ user, balanceAfter: 100, sequence: 1 });
      const proto = Object.getPrototypeOf(wallets);
      const indexes = proto.indexes;
      let reads = 0;
      const hook = t.mock.method(proto, "indexes", async function (...args) {
        if (
          this.dbName === db.databaseName &&
          ["wallets", "wallettransactions"].includes(this.collectionName) &&
          ++reads === 2
        ) {
          await mongoose.connection.transaction(async session => {
            await wallets.updateOne({ user }, { $set: { balance: 125, revision: 2 } }, { session });
            await ledger.insertOne({ user, balanceAfter: 125, sequence: 2 }, { session });
          });
        }
        return indexes.apply(this, args);
      });
      const first = await capture();
      hook.mock.restore();
      assert.equal(reads, 2);
      assert.equal(first.full, true);
      await fs.writeFile(path.join(live, "change"), "new-value");
      await fs.unlink(path.join(live, "remove"));
      await users.insertOne({ code: 2 });
      const second = await capture();
      assert.equal(second.full, false);
      assert.ok(second.saved >= 4);
      const file = (id, name) => path.join(inc.point(id), "runtime", relative, name);
      assert.equal((await fs.stat(file(first.id, "keep"))).ino, (await fs.stat(file(second.id, "keep"))).ino);
      assert.notEqual((await fs.stat(path.join(live, "keep"))).ino, (await fs.stat(file(first.id, "keep"))).ino);
      assert.equal(await fs.readFile(file(first.id, "change"), "utf8"), "change");
      assert.equal(await fs.readFile(file(second.id, "change"), "utf8"), "new-value");
      await assert.rejects(fs.stat(file(second.id, "remove")), { code: "ENOENT" });
      for (const { id } of [first, second]) {
        await inc.verify(id, () => {});
        await api.expandPoint(id, () => {});
        const point = await api.inspect(id);
        assert.equal(point.recoveryReady, true);
        assert.equal(point.collections.find(x => x.name === "sample").documents, id === first.id ? 1 : 2);
        assert.equal(point.collections.find(x => x.name === "wallettransactions").documents, id === first.id ? 1 : 2);
        const check = await require("../../services/backupVerification").verify(id);
        assert.equal(check.success, true);
        assert.equal(await control.canReplaceArchivedBackup(id), true);
      }
      const req = {
        user: { role: "admin", _id: new mongoose.Types.ObjectId() },
        body: { id: second.id, other: first.id, q: relative }
      };
      const diff = await selection.preview(req);
      assert.equal(diff.items.find(row => row.target.endsWith("/change")).change, "changed");
      assert.equal(diff.items.find(row => row.target.endsWith("/remove")).change, "removed");
      const indexed = await library.page({ ...req, query: { kind: "local", status: "verified" } });
      assert.equal(indexed.items.length, 2);
      assert.ok(indexed.items.every(row => row.bytes > 0));
      const rules = { enabled: true, daily: 1, weekly: 0, monthly: 0 };
      const calendar = { kind: "local", store: "local", rules };
      const preview = () => library.retention({ ...req, body: { ...calendar, preview: true } });
      const apply = plan =>
        library.retention({ ...req, body: { ...calendar, token: plan.token, expiresAt: plan.expiresAt } });
      const before = await preview();
      assert.deepEqual(before.ids, [first.id]);
      await library.annotate({
        ...req,
        body: { kind: "local", store: "local", id: first.id, pinned: true, name: "keep", note: "test", tags: ["safe"] }
      });
      assert.equal((await library.pins("local")).has(first.id), true);
      assert.equal(await api.remove(first.id), false);
      await assert.rejects(apply(before), { statusCode: 409 });
      const after = await preview();
      assert.deepEqual(after.ids, []);
      await apply(after);
      assert.deepEqual((await api.pruneDetails(1)).removed, []);
      const unpin = { kind: "local", store: "local", id: first.id, pinned: false, name: "", note: "", tags: [] };
      await library.annotate({ ...req, body: unpin });
      const result = await api.pruneDetails(1);
      assert.deepEqual(result.removed, [first.id]);
      const trash = require("../../services/backupTrash");
      const archived = await trash.list(req, {});
      assert.equal(archived.items[0].id, first.id);
      const recovery = await library.bulk({
        ...req,
        body: { action: "restore", kind: "local", store: "local", items: archived.items }
      });
      assert.equal(recovery.items[0].ok, true);
      assert.equal((await api.inspect(first.id)).recoveryReady, true);
      await fs.rm(inc.point(first.id), { recursive: true, force: true });
      await inc.verify(second.id, () => {});
      await fs.writeFile(file(second.id, "keep"), "corrupted");
      await assert.rejects(
        inc.verify(second.id, () => {}),
        { statusCode: 409 }
      );
      await fs.writeFile(path.join(inc.point(second.id), "point.json"), "broken");
      assert.ok((await inc.list())[0].damaged);
      const replacement = await capture();
      assert.equal(replacement.full, true);
      assert.equal((await inc.list()).find(item => item.id === second.id).damaged, true);
    } finally {
      await mongoose.connection.dropDatabase();
    }
  }
);
