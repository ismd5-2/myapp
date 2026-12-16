const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Order = require("../../models/CommerceOrder");
const Product = require("../../models/CommerceProduct");
const CoreJob = require("../../models/CoreJob");
const Notification = require("../../models/Notification");
const commerce = require("../../services/commerce");
const queue = require("../../services/jobQueue");
const notifications = require("../../services/notification");

const uri = process.env.API2_TEST_MONGO_URI || "";
const isolated = uri === "mongodb://127.0.0.1:27017/app_ci_api2_20261031";

test(
  "API2 Mongo: stable order cursor, owner and status filters, no duplicate IDs",
  {
    timeout: 30000,
    skip: !isolated && "requires isolated VPS2 app_ci_api2_20261031 database"
  },
  async () => {
    const actor = new mongoose.Types.ObjectId();
    const other = new mongoose.Types.ObjectId();
    const run = "api2_" + require("node:crypto").randomUUID().replaceAll("-", "");
    const ids = [];
    const productIds = [];
    const jobIds = [];
    const noticeIds = [];
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    try {
      assert.equal(mongoose.connection.db.databaseName, "app_ci_api2_20261031");
      const rows = Array.from({ length: 26 }, (_, i) => ({
        user: actor,
        reference: run + "_" + i,
        total: 100,
        status: i % 2 ? "refunded" : "fulfilled",
        items: [{ name: "Example", delivery: "private" }],
        payment: new mongoose.Types.ObjectId(),
        idempotencyKey: run + "_" + i,
        fingerprint: "test" + i
      }));
      rows.push({ ...rows[0], user: other, reference: run + "_other", idempotencyKey: run + "_other" });
      const inserted = await Order.insertMany(rows);
      ids.push(...inserted.map(item => item._id));
      const req = { user: { _id: actor } };
      const seen = [];
      let cursor;
      do {
        const page = await commerce.orders(req, { limit: "10", ...(cursor ? { cursor } : {}) });
        seen.push(...page.items.map(o => o.id));
        cursor = page.nextCursor;
      } while (cursor);
      assert.equal(seen.length, 26);
      assert.equal(new Set(seen).size, 26);
      const old = await commerce.orders(req);
      assert.deepEqual(Object.keys(old), ["items", "next"]);
      assert.equal(old.items.length, 20);
      const filtered = await commerce.orders(req, { limit: "10", status: "refunded" });
      assert.ok(filtered.items.every(item => item.status === "refunded"));
      const asc = await commerce.orders(req, { limit: "10", sort: "oldest" });
      assert.equal(asc.items.length, 10);
      assert.equal((await commerce.orders({ user: { _id: other } }, { limit: "10" })).items.length, 1);

      const products = await Product.insertMany(
        Array.from({ length: 24 }, (_, i) => ({
          sku: run + "_" + i,
          name: "Test " + i,
          description: "",
          kind: i % 2 ? "digital" : "service",
          price: 100 + i,
          active: true,
          delivery: "private"
        }))
      );
      productIds.push(...products.map(p => p._id));
      const admin = { user: { _id: actor }, query: { limit: "10", kind: "service" } };
      const p1 = await commerce.catalog(admin, true);
      assert.equal(p1.items.length, 10);
      const p2 = await commerce.catalog({ ...admin, query: { ...admin.query, cursor: p1.nextCursor } }, true);
      assert.equal(p2.items.length, 2);
      assert.equal(new Set([...p1.items, ...p2.items].map(p => p.id)).size, 12);

      const jobs = await CoreJob.insertMany(
        Array.from({ length: 26 }, () => ({
          name: run,
          status: "completed",
          payload: { test: true }
        }))
      );
      jobIds.push(...jobs.map(j => j._id));
      const j1 = await queue.list({ mode: "cursor", limit: "10", name: run });
      assert.equal(j1.items.length, 10);
      const j2 = await queue.list({ mode: "cursor", limit: "10", name: run, cursor: j1.nextCursor });
      assert.equal(j2.items.length, 10);
      assert.ok(j1.items.every(j => j.payload === undefined && j.runToken === undefined));

      const notices = await Notification.insertMany(
        Array.from({ length: 26 }, (_, i) => ({
          user: actor,
          type: "info",
          category: i % 2 ? "account" : "security",
          titleKey: "notifications.system_title",
          messageKey: "notifications.system_message",
          title: "Test",
          message: "Test message",
          visible: true
        }))
      );
      noticeIds.push(...notices.map(n => n._id));
      const n1 = await notifications.inbox(actor, "vi", { limit: "5", category: "account" });
      assert.equal(n1.items.length, 5);
      const n2 = await notifications.inbox(actor, "vi", {
        limit: "5",
        category: "account",
        cursor: n1.nextCursor
      });
      assert.equal(n2.items.length, 5);
      assert.equal(new Set([...n1.items, ...n2.items].map(n => String(n.id))).size, 10);
      assert.equal((await notifications.inbox(other, "vi")).items.length, 0);

      // Literal matches beyond the first page, with the same visibility rules as the inbox.
      const target = notices[1]._id;
      await Notification.updateOne({ _id: target }, { $set: { message: "Cập nhật (v1.2)+" } });
      const extra = await Notification.insertMany(
        [
          { visible: false },
          { taskScope: "backup" },
          { journalScope: "credential_change" },
          { data: { approvalId: String(new mongoose.Types.ObjectId()) } },
          { title: "", message: "", titleKey: "notifications.task_update_success" }
        ].map(fields => ({
          user: actor,
          category: "account",
          title: "Test",
          message: "Cập nhật (v1.2)+",
          titleKey: "notifications.system_title",
          messageKey: "notifications.system_message",
          ...fields
        }))
      );
      noticeIds.push(...extra.map(item => item._id));
      const filter = { q: "  CẬP NHẬT (v1.2)+ ", category: "account", unread: "1" };
      const filteredInbox = await notifications.inbox(actor, "vi", filter);
      assert.deepEqual(
        filteredInbox.items.map(item => item.id),
        [target]
      );
      assert.equal(filteredInbox.unread, 28);
      assert.equal((await notifications.inbox(other, "vi", filter)).items.length, 0);
      assert.equal((await notifications.inbox(actor, "vi", { q: "Triển khai thành công" })).items.length, 1);
      assert.equal((await notifications.inbox(actor, "vi", { q: ".*" })).items.length, 0);
      assert.equal(await notifications.markRead(other, target, null, false), null);
      await notifications.markRead(actor, target);
      assert.equal((await notifications.inbox(actor, "vi", filter)).items.length, 0);
      await notifications.markRead(actor, target, null, false);
      assert.equal((await notifications.inbox(actor, "vi", filter)).items.length, 1);
    } finally {
      // Delete only the fixture documents created during this run.
      if (ids.length) await Order.deleteMany({ _id: { $in: ids } });
      if (productIds.length) await Product.deleteMany({ _id: { $in: productIds } });
      if (jobIds.length) await CoreJob.deleteMany({ _id: { $in: jobIds } });
      if (noticeIds.length) await Notification.deleteMany({ _id: { $in: noticeIds } });
      await mongoose.disconnect();
    }
  }
);
