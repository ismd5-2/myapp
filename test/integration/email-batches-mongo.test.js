"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto"),
  mongoose = require("mongoose");
const uri = process.env.EMAIL_BATCHES_TEST_MONGO_URI;
if (uri && !/\/email_batches_test(?:\?|$)/.test(uri)) throw Error("dedicated_email_batches_database_required");
const enabled = Boolean(uri),
  skip = !enabled;
process.env.TOTP_ENCRYPTION_KEY ||= "a".repeat(64);
process.env.CACHE_DRIVER = "memory";
process.env.REALTIME_DRIVER = "memory";
const Outbox = require("../../models/EmailOutbox"),
  Log = require("../../models/EmailLog"),
  User = require("../../models/User");
const batches = require("../../services/emailBatches"),
  outbox = require("../../services/emailOutbox"),
  email = require("../../services/email"),
  nodemailer = require("nodemailer");
const originalSettings = email.smtpSettings,
  originalTransport = nodemailer.createTransport;
let sent = [],
  failing = new Set(),
  restoreConfig;
test.before(async () => {
  if (!enabled) return;
  await mongoose.connect(uri);
  await Promise.all([Outbox.init(), Log.init(), User.init()]);
  email.smtpSettings = () => ({
    host: "fixture.invalid",
    from: "fixture@example.invalid",
    fromEmail: "fixture@example.invalid"
  });
  nodemailer.createTransport = () => ({
    async sendMail(message) {
      if (failing.has(message.to))
        throw Object.assign(Error("Fixture delivery refused"), {
          code: "EENVELOPE",
          responseCode: 550,
          response: "550 Fixture rejection"
        });
      sent.push(message);
      return { messageId: message.messageId, accepted: [message.to], rejected: [], response: "250 Fixture accepted" };
    }
  });
  // email.send reads its own settings implementation; configure only the synthetic SMTP fixture.
  const config = require("../../services/config"),
    old = config.get;
  config.get = (key, fallback) =>
    ({ smtp_host: "fixture.invalid", smtp_from_email: "fixture@example.invalid", smtp_from_name: "Fixture" })[key] ??
    old(key, fallback);
  restoreConfig = () => {
    config.get = old;
  };
});
test.beforeEach(async () => {
  if (enabled) {
    await Promise.all([
      Outbox.deleteMany({}),
      Log.deleteMany({}),
      User.deleteMany({}),
      require("../../models/EmailBatchContent").deleteMany({})
    ]);
    sent = [];
    failing.clear();
  }
});
test.after(async () => {
  if (enabled) {
    await outbox.stop();
    restoreConfig?.();
    email.smtpSettings = originalSettings;
    nodemailer.createTransport = originalTransport;
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
const users = async count =>
  User.insertMany(
    Array.from({ length: count }, (_, i) => ({
      name: "Fixture " + i,
      email: "fixture-" + i + "@example.invalid",
      passwordHash: "unused",
      createdAt: new Date(Date.now() - 10000)
    }))
  );
const create = async input => {
  const p = await batches.preview(input);
  return batches.create(
    { ...input, expectedTotal: p.total, requestKey: crypto.randomUUID() },
    new mongoose.Types.ObjectId()
  );
};
test(
  "selected users create one visible durable parent, encrypted shared content, isolated per-recipient deliveries and safe idempotency",
  { skip },
  async () => {
    const recipients = await users(3),
      actor = new mongoose.Types.ObjectId();
    const input = {
      mode: "selected",
      userIds: recipients.map(u => String(u._id)),
      subject: "Fixture subject",
      html: "<p>Shared fixture body</p>",
      expectedTotal: 3,
      requestKey: crypto.randomUUID()
    };
    const [a, b] = await Promise.all([batches.create(input, actor), batches.create(input, actor)]);
    assert.equal(String(a._id), String(b._id));
    assert.ok(!a.payload);
    await assert.rejects(
      () => batches.create({ ...input, subject: "Changed" }, actor),
      e => e.status === 409 || e.statusCode === 409
    );
    await Promise.all([batches.prepare(), batches.prepare()]);
    assert.equal(await Outbox.countDocuments({ batchParent: null }), 1);
    assert.equal(await Outbox.countDocuments({ batchParent: a._id }), 3);
    assert.equal(
      await Outbox.exists({
        $or: [
          { status: "pending", nextAttemptAt: { $lte: new Date() } },
          { status: "running", leaseUntil: { $lt: new Date() } }
        ]
      }),
      null,
      "legacy workers must ignore every batch record"
    );
    const parent = await Outbox.findById(a._id).select("+payload").lean();
    assert.ok(!parent.payload.includes("Shared fixture body"));
    const child = await Outbox.findOne({ batchParent: a._id }).select("+payload").lean();
    assert.ok(!child.payload.includes("Shared fixture body"));
    assert.ok(!child.payload.includes(child.to));
    const page = await batches.listRecipients(a._id);
    assert.equal(page.items.length, 3);
    await outbox.tick();
    assert.equal(sent.length, 3, JSON.stringify(await Outbox.find({}).select("kind status lastError batch").lean()));
    assert.ok(sent.every(item => typeof item.to === "string" && !item.to.includes(",")));
    assert.equal(new Set(sent.map(item => item.to)).size, 3);
    const info = await outbox.details(page.items[0]._id);
    assert.equal(info.status, "sent");
    assert.match(info.delivery.html, /Shared fixture body/);
    assert.equal((await batches.summaries([await Outbox.findById(a._id).lean()]))[0].batch.counts.sent, 3);
    assert.equal(await require("../../models/EmailBatchContent").countDocuments({ _id: a._id }), 1);
    const stored = await Log.findOne({ batchId: a._id }).lean();
    assert.equal(stored.html, "");
    assert.equal(stored.text, "");
    await batches.remove(a._id);
    assert.match((await require("../../services/emailContent").resolve(stored)).html, /Shared fixture body/);
    await require("../../models/EmailBatchContent").updateOne({ _id: a._id }, { $set: { createdAt: new Date(0) } });
    assert.equal(
      await require("../../services/emailContent").cleanup(new Date()),
      0,
      "retain body while delivery history exists"
    );
    await Log.deleteMany({ batchId: a._id });
    assert.equal(await require("../../services/emailContent").cleanup(new Date()), 1);
  }
);
test(
  "all-user fanout resumes from a durable cursor without including later accounts or duplicating children",
  { skip },
  async () => {
    await users(105);
    const parent = await create({ mode: "all", subject: "All fixture", html: "<p>Hello</p>" });
    await batches.prepare();
    assert.equal(await Outbox.countDocuments({ batchParent: parent._id }), 100);
    await User.create({ name: "Late fixture", email: "late@example.invalid", passwordHash: "unused" });
    await batches.prepare();
    await batches.prepare();
    const record = await Outbox.findById(parent._id).lean();
    assert.equal(record.batch.prepared, true);
    assert.equal(await Outbox.countDocuments({ batchParent: parent._id }), 105);
    assert.equal(await Outbox.countDocuments({ batchParent: parent._id, to: "late@example.invalid" }), 0);
    let cursor,
      ids = [];
    do {
      const page = await batches.listRecipients(parent._id, { cursor });
      ids.push(...page.items.map(i => String(i._id)));
      cursor = page.nextCursor;
    } while (cursor);
    assert.equal(ids.length, 105);
    assert.equal(new Set(ids).size, 105);
  }
);
test(
  "five failed attempts remain inspectable and retry only requeues failures, preserving sent messages",
  { skip },
  async () => {
    const recipients = await users(3);
    failing.add(recipients[1].email);
    const parent = await create({
      mode: "selected",
      userIds: recipients.map(u => String(u._id)),
      subject: "Retry fixture",
      html: "<p>Inspect delivery</p>"
    });
    for (let i = 0; i < 5; i++) {
      await outbox.tick();
      await Outbox.updateMany(
        { batchParent: parent._id, status: "batch_pending" },
        { $set: { nextAttemptAt: new Date(0) } }
      );
    }
    let summary = (await batches.summaries([await Outbox.findById(parent._id).lean()]))[0];
    assert.equal(summary.batch.counts.sent, 2);
    assert.equal(summary.batch.counts.failed, 1);
    const failed = await Outbox.findOne({ batchParent: parent._id, status: "batch_failed" }).lean();
    const info = await outbox.details(failed._id);
    assert.match(info.lastError, /550|EENVELOPE/);
    assert.equal(info.delivery.status, "failed");
    assert.match(info.message.html, /Inspect delivery/);
    failing.clear();
    await batches.act(parent._id, "retry");
    await outbox.tick();
    summary = (await batches.summaries([await Outbox.findById(parent._id).lean()]))[0];
    assert.equal(summary.status, "sent");
    assert.equal(summary.batch.counts.sent, 3);
    assert.equal(sent.length, 3);
    assert.equal(sent.filter(m => m.to === recipients[0].email).length, 1);
    assert.equal(sent.filter(m => m.to === recipients[2].email).length, 1);
    assert.equal(await Log.countDocuments({ outboxId: failed._id }), 6);
  }
);
test(
  "normal transactional messages take priority and cancelling a batch prevents queued SMTP sends",
  { skip },
  async () => {
    const recipients = await users(3);
    const parent = await create({ mode: "all", subject: "Cancel fixture", html: "<p>Hello</p>" });
    await batches.prepare();
    await outbox.enqueue({ to: "priority@example.invalid", subject: "Priority", html: "<p>Transactional</p>" });
    await outbox.tick();
    assert.equal(sent[0].to, "priority@example.invalid");
    const next = await create({ mode: "all", subject: "Cancelled", html: "<p>Do not send</p>" });
    await batches.prepare();
    await batches.act(next._id, "cancel");
    const before = sent.length;
    await outbox.tick();
    assert.equal(sent.length, before);
    assert.equal((await batches.summaries([await Outbox.findById(next._id).lean()]))[0].status, "cancelled");
    await batches.remove(next._id);
    assert.equal(await Outbox.countDocuments({ batchParent: next._id }), 0);
  }
);
test("preview count changes require confirmation and expired parents cannot be retried", { skip }, async () => {
  await users(1);
  const input = {
    mode: "all",
    subject: "Count fixture",
    html: "<p>Hello</p>",
    expectedTotal: 2,
    requestKey: crypto.randomUUID()
  };
  await assert.rejects(
    () => batches.create(input, new mongoose.Types.ObjectId()),
    e => e.status === 409 || e.statusCode === 409
  );
  const parent = await create({ ...input, expectedTotal: 1 });
  await Outbox.updateOne({ _id: parent._id }, { $set: { expiresAt: new Date(0) } });
  await assert.rejects(
    () => batches.act(parent._id, "retry"),
    e => e.status === 409 || e.statusCode === 409
  );
});

test("recovery counts only active batches and remaining recipients", { skip }, async () => {
  const { backlog } = require("../../services/recoveryDispatch");
  const recipients = await users(3);
  const parent = await create({
    mode: "selected",
    userIds: recipients.map(u => String(u._id)),
    subject: "Review",
    html: "<p>Test</p>"
  });
  async function counts() {
    const { mail, mailBatches, mailRecipients } = await backlog();
    return [mail, mailBatches, mailRecipients];
  }
  assert.deepEqual(await counts(), [0, 1, 3]);
  await Outbox.collection.insertOne({
    batchParent: parent._id,
    status: "batch_pending",
    recipientUser: recipients[0]._id
  });
  await Outbox.updateOne({ _id: parent._id }, { $set: { status: "batch_preparing" } });
  assert.deepEqual(await counts(), [1, 1, 2]);
  await Outbox.updateOne({ _id: parent._id }, { $set: { "batch.cancelled": true } });
  assert.deepEqual(await counts(), [1, 0, 0]);
  await Outbox.updateOne({ _id: parent._id }, { $set: { "batch.cancelled": false, expiresAt: new Date(0) } });
  assert.deepEqual(await counts(), [1, 0, 0]);
});
