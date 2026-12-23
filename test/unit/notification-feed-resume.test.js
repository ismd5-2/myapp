"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const feed = require("../../services/notifyVn");
const notification = require("../../services/notification");
const Notification = require("../../models/Notification");

const user = { _id: "owner" };
const id = n => n.toString(16).padStart(24, "0");
const time = Date.now() - 3600000;
const start = time + ":" + id(0);

function inbox(t, count, at = time) {
  const rows = Array.from({ length: count }, (_, i) => ({
    _id: id(i + 1),
    createdAt: new Date(at),
    title: "Title",
    message: "Text"
  }));
  t.mock.method(notification, "visibleTo", owner => ({ user: owner, visible: { $ne: false } }));
  t.mock.method(notification, "serialize", row => row);
  const calls = [];
  t.mock.method(Notification, "find", filter => {
    calls.push(filter);
    let data = rows.filter(row => row.createdAt >= filter.createdAt.$gte && row.createdAt <= filter.createdAt.$lte);
    if (filter.$and) {
      const [later, tie] = filter.$and[0].$or;
      data = data.filter(
        r => r.createdAt > later.createdAt.$gt || (+r.createdAt === +tie.createdAt && r._id > tie._id.$gt)
      );
    }
    return {
      select() {
        return this;
      },
      sort(order) {
        data.sort((a, b) => order.createdAt * (a.createdAt - b.createdAt) || order._id * a._id.localeCompare(b._id));
        return this;
      },
      limit(n) {
        data = data.slice(0, n);
        return this;
      },
      lean: async () => data
    };
  });
  return { rows, calls };
}

test("reject malformed resume positions before opening SSE", () => {
  for (const value of ["", "0:" + id(0), "recent:1", "1:bad", "1:" + id(1) + "x", "1".repeat(100)]) {
    assert.throws(() => feed.resumeHeader({ get: () => value }), { statusCode: 400 });
  }
  for (const value of [undefined, "init", "recent", start]) {
    assert.equal(feed.resumeHeader({ get: () => value }), value);
  }
});

test("first pairing skips history, previous clients keep the old window", async t => {
  const { rows } = inbox(t, 24, Date.now() - 10000);
  rows[0].createdAt = new Date(time);
  const first = await feed.snapshot(user, "vi", "init");
  assert.deepEqual(first.items, []);
  assert.deepEqual((await feed.snapshot(user, "vi", first.cursor)).items, []);
  const legacy = await feed.snapshot(user, "vi");
  assert.equal(legacy.items.length, 20);
  assert.equal(legacy.cursor, undefined);
  const migration = await feed.snapshot(user, "vi", "recent");
  assert.deepEqual(migration.items, legacy.items);
  assert.equal(migration.cursor, +rows[23].createdAt + ":" + id(24));
});

test("resume after partial delivery, deleted anchor and >200 tied IDs without gaps", async t => {
  const { rows, calls } = inbox(t, 245);
  rows[244].createdAt = new Date(time + 1);
  rows[244]._id = id(0);
  const first = await feed.snapshot(user, "vi", start);
  assert.equal(first.items.length, 20);
  const received = first.items.slice(0, 7).map(item => item.id);
  const expected = rows.map(row => row._id);
  rows.splice(6, 1);
  let cursor = time + ":" + received.at(-1);
  for (let i = 0; i < 15; i++) {
    const page = await feed.snapshot(user, "vi", cursor);
    received.push(...page.items.map(item => item.id));
    cursor = page.cursor;
    if (!page.more) break;
  }
  assert.deepEqual(received, expected);
  const empty = await feed.snapshot(user, "vi", cursor);
  assert.equal(empty.cursor, cursor);
  assert.deepEqual(empty.items, []);
  for (const filter of calls) {
    assert.equal(filter.user, user._id);
    assert.deepEqual(filter.visible, { $ne: false });
    assert.deepEqual(filter["data.approvalId"], { $exists: false });
    assert.equal(filter.source, "system");
    assert.equal(filter.$or[0].type, "notifyvn");
  }
});

test("a filtered page advances to the next eligible message", async t => {
  const { rows } = inbox(t, 21);
  for (const row of rows.slice(0, 20)) row.message = "OTP";
  const first = await feed.snapshot(user, "vi", start);
  assert.equal(first.more, true);
  assert.deepEqual(first.items, []);
  assert.equal(first.cursor, time + ":" + id(20));
  const next = await feed.snapshot(user, "vi", first.cursor);
  assert.deepEqual(
    next.items.map(item => item.id),
    [id(21)]
  );
  assert.equal(next.more, false);
});

test("SSE drains pages and rechecks authorization before every write", { timeout: 5000 }, async t => {
  inbox(t, 61);
  t.mock.method(require("../../services/nodeLifecycle"), "isDraining", () => false);
  t.mock.method(require("../../services/realtime"), "userChannel", () => "test-channel");
  let checks = 0;
  t.mock.method(require("../../services/auth"), "authenticateApiKey", async () =>
    ++checks === 4 ? null : { id: "key", user, scopes: ["notifyvn.read"] }
  );
  const frames = [];
  const req = { user, apiKeyId: "key", get: name => (name === "Last-Event-ID" ? start : "key") };
  const res = new EventEmitter();
  t.after(() => res.emit("close"));
  await new Promise(resolve => {
    res.set = res.flushHeaders = () => {};
    res.end = resolve;
    res.write = frame => {
      frames.push(frame);
      return true;
    };
    feed.events(req, res);
  });
  assert.equal(checks, 4);
  assert.equal(frames.length, 3);
  frames.forEach((frame, i) => {
    const [header, data] = frame.split("\n");
    const body = JSON.parse(data.slice(6));
    assert.equal(header, "id: " + body.cursor);
    assert.equal(body.cursor, time + ":" + id((i + 1) * 20));
    assert.equal(body.items.length, 20);
  });
});

test("FCM snapshot shares the SSE position and isolates the device test message", async t => {
  inbox(t, 22);
  const fcm = require("../../services/notifyVnFcm");
  const { Config } = require("../../models/NotifyVnFcm");
  const ApiKey = require("../../models/ApiKey");
  t.mock.method(Config, "findOne", () => ({ lean: async () => ({ appId: "app", projectId: "project" }) }));
  t.mock.method(ApiKey, "findOne", () => ({
    select: () => ({ lean: async () => ({ fcm: { testId: id(999), testAt: new Date() } }) })
  }));
  t.mock.method(require("../../services/i18n"), "translate", () => "Test");
  const headers = { "X-NotifyVN-Binding": "a".repeat(36), "X-API-Key": "key", "Last-Event-ID": start };
  const req = { user, apiKeyId: "key", get: name => headers[name] };
  const first = await fcm.snapshot(req);
  assert.equal(first.more, true);
  assert.equal(first.cursor, time + ":" + id(20));
  assert.equal(first.items[20].test, true);
  headers["Last-Event-ID"] = first.cursor;
  const next = await fcm.snapshot(req);
  assert.equal(next.more, false);
  assert.equal(next.cursor, time + ":" + id(22));
  assert.deepEqual(
    next.items.map(item => item.id),
    [id(21), id(22), id(999)]
  );
});
