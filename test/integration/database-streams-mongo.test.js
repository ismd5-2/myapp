"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { randomUUID } = require("node:crypto");
const { gzipSync } = require("node:zlib");
const { ObjectId, Long, Decimal128, EJSON, serialize, Double } = require("bson");
const { setup, jobOptions, drain, crashAfterFirst } = require("../helpers/database-jobs");
const TransferPart = require("../../models/DatabaseTransferPart");
const Job = require("../../models/DatabaseJob");
const Audit = require("../../models/AuditLog");
const stream = require("../../services/databaseStreams");
const jobs = require("../../services/databaseJobs");
const parts = require("../../services/databaseTransferParts");
const { hash } = require("../../services/databaseStreamCodecs");
const role = ["database.read", "database.import", "database.export", "database.query.read"];
async function upload(user, scope, file, format, gzip = false) {
  const requestId = randomUUID();
  const body = { ...scope, format, gzip, bytes: file.length, requestId };
  const { upload, partBytes, parts } = await stream.open(user, body);
  const packet = seq => ({
    upload,
    seq,
    base64: file.subarray(seq * partBytes, (seq + 1) * partBytes).toString("base64")
  });
  for (let i = 0; i < parts; i++) await stream.upload(user, packet(i));
  const receipt = await stream.upload(user, packet(0));
  assert.equal(receipt.digest, hash(file.subarray(0, partBytes)));
  const replay = await stream.open(user, body);
  assert.equal(replay.received.length, parts);
  assert.equal(replay.upload, upload);
  return { ...scope, upload, op: "import", requestId };
}
function applyRequest(scan, target) {
  return { id: scan.id, digest: scan.digest, confirm: target.database + "." + target.collection };
}
async function collect(source) {
  const chunks = [];
  for await (const bytes of source) chunks.push(bytes);
  return Buffer.concat(chunks);
}
test(
  "DB10 checks a gzip file against the target validator and unique indexes, rejects races and replays the same receipt",
  jobOptions,
  async t => {
    const { account, scope, col, db } = await setup(t, "streams", [TransferPart]);
    const user = await account("stream_user", role);
    const other = await account("stream_other", role);
    await db.db.createCollection(scope.collection, {
      validator: { $jsonSchema: { bsonType: "object", required: ["name"], properties: { name: { minLength: 2 } } } }
    });
    await col.createIndex({ name: 1 }, { unique: true });
    await col.insertOne({ _id: 1000, name: "taken" });
    const file = gzipSync(
      Buffer.from(
        [
          '{"_id":1,"name":"first","token":"private"}',
          '{"_id":1,"name":"duplicate id"}',
          '{"_id":2,"name":"first"}',
          '{"_id":3,"name":"taken"}',
          '{"_id":4,"name":"x"}',
          '{"_id":1000,"name":"another label"}',
          "not an object",
          '{"_id":6,"name":"late"}'
        ].join("\n")
      )
    );
    const body = await upload(user, scope, file, "jsonl", true);
    await assert.rejects(stream.start(other, body), { statusCode: 404 });
    await assert.rejects(
      stream.upload(user, { upload: body.upload, seq: 0, base64: Buffer.alloc(file.length).toString("base64") }),
      { statusCode: 409 }
    );
    const scan = await stream.start(user, body);
    assert.equal((await stream.start(user, body)).id, scan.id);
    await assert.rejects(stream.start(user, { ...body, mapping: [] }), { statusCode: 409 });
    const done = await drain(scan, "partial");
    assert.equal(done.total, 8);
    assert.equal(done.applied, 2);
    assert.deepEqual(done.checkpoint.errors, { duplicate_id: 2, unique: 2, validator: 1, json: 1 });
    assert.equal(done.checkpoint.sha256, hash(file));
    const plan = await jobs.detail(user, scan);
    assert.doesNotMatch(JSON.stringify(plan), /private/);
    assert.equal(plan.canApply, true);
    assert.equal(await col.countDocuments(), 1);
    const run = applyRequest(scan, scope);
    await assert.rejects(stream.apply(user, { ...run, confirm: "wrong" }), { statusCode: 400 });
    await assert.rejects(stream.apply(other, run), { statusCode: 403 });
    await col.insertOne({ _id: 10, name: "late" });
    const write = await stream.apply(user, run);
    assert.equal((await stream.apply(user, run)).id, write.id);
    const applied = await drain(write, "partial");
    assert.equal(applied.applied, 1);
    assert.equal(applied.skipped, 7);
    assert.equal((await col.findOne({ _id: 1 })).token, "private");
    assert.equal((await stream.apply(user, run)).id, write.id);
    assert.equal(await col.countDocuments(), 3);
    const report = (await collect(stream.report(applied))).toString();
    assert.match(report, /1,applied,/);
    assert.match(report, /8,rejected,unique/);
    assert.doesNotMatch(report, /private|taken/);
    assert.equal(await Job.countDocuments(), 2);
    assert.doesNotMatch(JSON.stringify(await Audit.find().lean()), /private|taken/);
  }
);
test(
  "DB10 query exports, BSON projection and cross-database inserts preserve types and the source",
  jobOptions,
  async t => {
    const { account, scope, col, db } = await setup(t, "copy", [TransferPart]);
    const user = await account("copy_user", role);
    const target = { database: "db3_ci_jobs_copy_peer", collection: "snapshot" };
    const peer = db.getClient().db(target.database);
    await peer.dropDatabase();
    await peer.createCollection(target.collection);
    const sample = {
      _id: new ObjectId(),
      at: new Date("2026-01-01T01:02:03Z"),
      count: Long.fromString("9007199254740999"),
      small: Long.fromNumber(1),
      amount: Decimal128.fromString("7.050"),
      dbl: new Double(1),
      tag: "allowed",
      secret: "must-not-leak"
    };
    const query = {
      conditions: [{ field: "tag", op: "eq", type: "string", value: "allowed" }],
      sort: [{ field: "at", direction: -1 }]
    };
    try {
      await col.insertMany([sample, { _id: new ObjectId(), tag: "omit" }]);
      const raw = { promoteValues: false };
      const exportJob = await stream.start(user, {
        ...scope,
        query,
        op: "export",
        requestId: randomUUID(),
        format: "json"
      });
      const exported = await drain(exportJob, "completed");
      assert.equal(exported.total, 1);
      const file = exported.checkpoint.file;
      const data = await collect(parts.bytes(user._id, file.bucket, "output", file.digests));
      assert.equal(hash(data), file.sha256);
      const json = EJSON.parse(data.toString(), { relaxed: false })[0];
      assert.deepEqual(serialize(json), serialize({ ...sample, secret: "[REDACTED]" }));
      const copy = await stream.start(user, {
        ...scope,
        query: { ...query, fields: ["at", "count", "small", "amount", "dbl", "tag"] },
        op: "copy",
        target,
        requestId: randomUUID()
      });
      const done = await drain(copy, "completed");
      const run = await stream.apply(user, applyRequest(copy, target));
      const written = await drain(run, "completed");
      assert.equal(written.checkpoint.content, done.checkpoint.content);
      const found = await peer.collection(target.collection).findOne({}, raw);
      const expected = { ...sample };
      delete expected.secret;
      assert.deepEqual(serialize(found), serialize(expected));
      assert.equal(await col.countDocuments(), 2);
      assert.deepEqual(serialize(await col.findOne({ _id: sample._id }, raw)), serialize(sample));
    } finally {
      await peer.dropDatabase();
    }
  }
);

test(
  "DB10 50,000 JSONL rows larger than 16 MiB resume both scan and apply after a process exit",
  { ...jobOptions, timeout: 360000 },
  async t => {
    const { account, scope, col, db } = await setup(t, "bulk", [TransferPart]);
    const user = await account("bulk_writer", role);
    await db.db.createCollection(scope.collection, {
      validator: { $jsonSchema: { required: ["qty"], properties: { qty: { bsonType: "int" } } } }
    });
    await col.createIndex({ key: 1 }, { unique: true });
    const sample = i => ({ _id: i, qty: i, key: "batch-" + i, label: "x".repeat(360) });
    const count = 50000,
      invalid = new Map([
        [5000, "validator"],
        [10000, "duplicate_id"],
        [20000, "unique"],
        [32000, "json"]
      ]);
    const file = Buffer.from(
      Array.from({ length: count }, (_, i) => {
        if (i === 32000) return "{bad}";
        const row = sample(i);
        if (i === 5000) row.qty = "invalid";
        if (i === 10000) row._id = 10;
        if (i === 20000) row.key = "batch-7";
        return JSON.stringify(row);
      }).join("\n")
    );
    assert.ok(file.length > 16 * 1024 * 1024);
    t.diagnostic("File bytes " + file.length);
    const body = await upload(user, scope, file, "jsonl");
    const scan = await stream.start(user, body);
    const first = await crashAfterFirst(scan);
    assert.equal(first.processed, stream.LIMIT);
    assert.equal((await stream.start(user, body)).id, scan.id);
    const checked = await drain(scan, "partial", 160000);
    assert.equal(checked.total, count);
    assert.equal(checked.skipped, invalid.size);
    assert.equal(checked.checkpoint.sha256, hash(file));
    assert.equal(await col.countDocuments(), 0);
    const command = applyRequest(scan, scope);
    const job = await stream.apply(user, command);
    const interrupted = await crashAfterFirst(job);
    assert.equal(await col.countDocuments(), stream.LIMIT);
    const pending = (await collect(stream.report(interrupted))).toString().trim().split("\r\n").slice(1);
    assert.equal(pending.length, count);
    assert.equal(pending.filter(line => line.includes(",waiting,")).length, count - stream.LIMIT - invalid.size);
    assert.equal((await stream.apply(user, command)).id, job.id);
    const done = await drain(job, "partial", 160000);
    assert.equal((await stream.apply(user, command)).id, job.id);
    assert.equal(done.applied, count - invalid.size);
    assert.equal(done.skipped, invalid.size);
    assert.equal(done.checkpoint.content, checked.checkpoint.content);
    assert.equal(await col.countDocuments(), count - invalid.size);
    const report = (await collect(stream.report(done))).toString().trim().split("\r\n").slice(1);
    assert.equal(report.length, count);
    for (let i = 0; i < count; i++) {
      const [n, state, error, digest] = report[i].split(",");
      assert.equal(Number(n), i + 1);
      assert.equal(state, invalid.has(i) ? "rejected" : "applied");
      assert.equal(error, invalid.get(i) || "");
      if (!error) assert.equal(digest, hash(serialize(sample(i))));
    }
    let i = 0;
    for await (const record of col.find().sort({ _id: 1 })) {
      while (invalid.has(i)) i++;
      assert.deepEqual(record, sample(i++));
    }
    assert.equal(i, count);
    assert.equal(
      await Audit.countDocuments({ action: "database.job_checkpoint", "metadata.jobId": job.id }),
      count / stream.LIMIT
    );
    t.diagnostic(
      "Applied " + done.applied + " · rejected " + done.skipped + " · verified chunks " + done.checkpoint.parts
    );
  }
);

test(
  "DB10 isolates corrupt gzip errors, honours pause/cancel at batch boundaries and detects changed targets",
  jobOptions,
  async t => {
    const { account, scope, col, db } = await setup(t, "stops", [TransferPart]);
    const user = await account("control_writer", role);
    await db.db.createCollection(scope.collection);
    const corrupt = await upload(user, scope, gzipSync('[{"a":1}]').subarray(0, 13), "json", true);
    const failure = await drain(await stream.start(user, corrupt), "failed");
    assert.equal(failure.error, "input");
    assert.equal(await col.countDocuments(), 0);
    const file = Buffer.from(JSON.stringify(Array.from({ length: 1200 }, (_, i) => ({ _id: i, label: "r" + i }))));
    const body = await upload(user, scope, file, "json");
    const scan = await stream.start(user, body);
    await drain(scan, "completed");
    await col.createIndex({ label: 1 }, { unique: true });
    await assert.rejects(stream.apply(user, applyRequest(scan, scope)), { statusCode: 409 });
    const approved = await stream.start(user, { ...body, requestId: randomUUID() });
    await drain(approved, "completed");
    const write = await stream.apply(user, applyRequest(approved, scope));
    const tasks = require("../../services/systemTasks");
    const start = tasks.start;
    const mock = t.mock.method(tasks, "start", async options => {
      const handle = await start(options);
      const update = handle.update;
      handle.update = async (progress, ...args) => {
        await update(progress, ...args);
        if (progress.stage === "running")
          await jobs.command(user, write, progress.completed === 500 ? "pause" : "cancel");
      };
      return handle;
    });
    let checkpoint = await drain(write, "paused");
    assert.equal(checkpoint.processed, 500);
    assert.equal(await col.countDocuments(), 500);
    const paused = await require("../../models/SystemTask").findById(checkpoint.taskId).lean();
    assert.equal(paused.metadata.remaining, 700);
    await jobs.command(user, write, "resume");
    checkpoint = await drain(write, "cancelled");
    assert.equal(checkpoint.applied, 1000);
    assert.equal(await col.countDocuments(), 1000);
    const cancelled = await require("../../models/SystemTask").findById(checkpoint.taskId).lean();
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled.metadata.remaining, 200);
    await assert.rejects(jobs.command(user, write, "resume"), { statusCode: 409 });
    const lines = (await collect(stream.report(checkpoint))).toString().trim().split("\r\n");
    assert.equal(lines.filter(line => line.includes(",waiting,")).length, 200);
    mock.mock.restore();
  }
);
