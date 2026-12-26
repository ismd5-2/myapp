const test = require("node:test");
const assert = require("node:assert/strict");
const ids = require("../../services/apiIdempotency");
const queue = require("../../services/jobQueue");
const AppError = require("../../services/appError");
const CoreJob = require("../../models/CoreJob");

test("API3 header/body key compatibility, collisions and input guards", () => {
  const key = "sameRequest_20261031";
  const req = value => ({ body: value, get: name => (name === "Idempotency-Key" ? key : undefined) });
  assert.deepEqual(ids.requestBody(req({ revision: 1 })), { revision: 1, idempotencyKey: key });
  const body = { idempotencyKey: key, revision: 2 };
  assert.deepEqual(ids.requestBody(req(body)), body);
  assert.equal(ids.requestBody({ body, get: () => undefined }), body);
  assert.throws(() => ids.requestBody(req({ idempotencyKey: "other_key_20261031" })), { statusCode: 409 });
  for (const bad of ["short", "<injection>", "abc\n1234567890123456", "a".repeat(101), ""]) {
    assert.throws(() => ids.requestBody({ body: {}, get: () => bad }), { statusCode: 400 });
  }
  const a = ids.scopedKey("core.echo", "actor1", key);
  assert.equal(a, ids.scopedKey("core.echo", "actor1", key));
  assert.notEqual(a, ids.scopedKey("core.echo", "actor2", key));
  assert.equal(a.includes(key), false, "raw Idempotency-Key must never be persisted");
});

test("API3 canonical fingerprint ignores JSON object property order", () => {
  assert.equal(
    ids.fingerprint({ name: "abc", payload: { one: 1, two: [1, 2] } }),
    ids.fingerprint({ payload: { two: [1, 2], one: 1 }, name: "abc" })
  );
  assert.notEqual(ids.fingerprint({ a: 1 }), ids.fingerprint({ a: 2 }));
  assert.notEqual(ids.fingerprint([1, 2]), ids.fingerprint([2, 1]));
  const reused = { x: true };
  assert.equal(typeof ids.fingerprint([reused, reused]), "string");
  const circular = {};
  circular.self = circular;
  assert.throws(() => ids.fingerprint(circular), { statusCode: 400 });
});

test("API3 queue verifies dedupe identity on replay and concurrent duplicate-key race", async () => {
  const original = { findOneAndUpdate: CoreJob.findOneAndUpdate, findOne: CoreJob.findOne };
  const record = {
    _id: "000000000000000000000123",
    name: "core.echo",
    payload: { message: "Same" },
    createdBy: "000000000000000000000001",
    status: "queued",
    toObject() {
      return { _id: this._id, name: this.name, payload: this.payload, status: this.status };
    }
  };
  queue.register("core.echo", async () => null);
  const ops = [];
  try {
    CoreJob.findOneAndUpdate = async (filter, update) => {
      ops.push({ filter, update });
      return record;
    };
    CoreJob.findOne = async () => record;
    const base = { dedupeKey: "api3:core:stable", createdBy: record.createdBy };
    const same = await queue.enqueue("core.echo", { message: "Same" }, base);
    assert.equal(same._id, record._id);
    assert.equal(ops[0].update.$setOnInsert.name, "core.echo");
    assert.deepEqual(ops[0].filter, { dedupeKey: base.dedupeKey });
    await assert.rejects(() => queue.enqueue("core.echo", { message: "Different" }, base), { statusCode: 409 });
    await assert.rejects(
      () => queue.enqueue("core.echo", { message: "Same" }, { ...base, createdBy: "000000000000000000000002" }),
      { statusCode: 409 }
    );
    for (const bad of ["", "bad\nkey", "a".repeat(241), { $ne: "abc" }])
      await assert.rejects(() => queue.enqueue("core.echo", {}, { dedupeKey: bad }), { statusCode: 400 });
    CoreJob.findOneAndUpdate = async () => {
      const e = new Error("duplicate key");
      e.code = 11000;
      throw e;
    };
    assert.equal((await queue.enqueue("core.echo", { message: "Same" }, base))._id, record._id);
  } finally {
    CoreJob.findOneAndUpdate = original.findOneAndUpdate;
    CoreJob.findOne = original.findOne;
  }
});

test("API3 job retries clear stale leases and status detail redacts payload and dedupe key", async () => {
  const old = { update: CoreJob.findOneAndUpdate, byId: CoreJob.findById };
  const oid = "000000000000000000000123";
  try {
    CoreJob.findOneAndUpdate = (_filter, update, options) => {
      assert.equal(options.updatePipeline, true);
      const [stage] = update;
      assert.equal(stage.$set.leaseUntil, null);
      assert.equal(stage.$set.runToken, "");
      assert.deepEqual(stage.$set.runAt.$cond, [
        { $eq: ["$name", "website.notify"] },
        { $max: ["$$NOW", "$runAt"] },
        "$$NOW"
      ]);
      return Promise.resolve({
        _id: oid,
        toObject() {
          return { id: oid };
        }
      });
    };
    assert.deepEqual(await queue.retry(oid), { id: oid });
    CoreJob.findById = id => {
      assert.equal(id, oid);
      return {
        select(projection) {
          assert.equal(projection, "-payload -runToken -dedupeKey");
          return {
            async lean() {
              return { _id: oid, status: "completed", result: { ok: true } };
            }
          };
        }
      };
    };
    const result = await queue.detail(oid);
    assert.equal(result.status, "completed");
    await assert.rejects(() => queue.detail("invalid"), { statusCode: 400 });
  } finally {
    CoreJob.findOneAndUpdate = old.update;
    CoreJob.findById = old.byId;
  }
});
