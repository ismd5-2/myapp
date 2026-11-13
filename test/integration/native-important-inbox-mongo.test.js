"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  Notification = require("../../models/Notification"),
  service = require("../../services/notification");
test(
  "important native inbox pagination, unread counts and mark-read remain scoped to the authenticated owner",
  { skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "disposable replica required" },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_native_important_inbox" });
    try {
      await mongoose.connection.dropDatabase();
      await Notification.init();
      const owner = new mongoose.Types.ObjectId(),
        other = new mongoose.Types.ObjectId();
      await Notification.insertMany([
        ...Array.from({ length: 23 }, (_, n) => ({
          user: owner,
          category: n % 2 ? "system" : "security",
          titleKey: "fixture.title",
          messageKey: "fixture.message",
          title: "Important " + n,
          readAt: n < 2 ? new Date() : null
        })),
        {
          user: owner,
          category: "messages",
          titleKey: "fixture.title",
          messageKey: "fixture.message",
          title: "Ordinary message"
        },
        {
          user: owner,
          category: "security",
          visible: false,
          titleKey: "fixture.title",
          messageKey: "fixture.message",
          title: "Invisible"
        },
        {
          user: other,
          category: "security",
          titleKey: "fixture.title",
          messageKey: "fixture.message",
          title: "Other private notice"
        }
      ]);
      const first = await service.inbox(owner, "en", { important: "1" });
      assert.equal(first.items.length, 20);
      assert.equal(first.unread, 21);
      assert.ok(first.nextCursor);
      assert.ok(first.items.every(row => ["security", "system"].includes(row.category)));
      const second = await service.inbox(owner, "en", { important: "1", cursor: first.nextCursor });
      assert.equal(second.items.length, 3);
      assert.equal(second.nextCursor, null);
      assert.equal(new Set([...first.items, ...second.items].map(row => String(row.id))).size, 23);
      assert.doesNotMatch(JSON.stringify(first), /Other private|Ordinary|Invisible/);
      const id = first.items.find(row => !row.read).id;
      assert.equal(await service.markRead(other, id), null);
      await service.markRead(owner, id);
      assert.equal((await service.inbox(owner, "en", { important: "1" })).unread, 20);
      await assert.rejects(service.inbox(owner, "en", { important: "true" }), { statusCode: 400 });
      await assert.rejects(service.inbox(owner, "en", { important: "1", category: "messages" }), { statusCode: 400 });
    } finally {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
