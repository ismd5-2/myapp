const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const create = require("../../examples/addons/ai-voice-studio/jobs");
function fixture() {
  const routes = {};
  const store = [];
  const emissions = [];
  const model = {
    async create(value) {
      const row = { ...value, _id: "a".repeat(24) };
      store.push(row);
      return row;
    },
    findOne(filter) {
      return {
        lean: async () =>
          store.find(
            row =>
              String(row._id) === filter._id &&
              String(row.owner) === String(filter.owner) &&
              (!filter.expiresAt || row.expiresAt > filter.expiresAt.$gt)
          ) || null
      };
    },
    findOneAndUpdate(filter, update) {
      return {
        lean: async () => {
          const row = store.find(row => row._id === filter._id);
          if (row && filter.$or && row.revision >= filter.$or[0].revision.$lt) return null;
          if (row) Object.assign(row, update.$set);
          return row;
        }
      };
    }
  };
  const calls = [];
  const provider = {
    id: "b".repeat(32),
    revision: 0,
    status: "queued",
    completedChunks: 0,
    totalChunks: 2,
    progress: 0,
    expiresAt: Date.now() / 1000 + 86400
  };
  const lifecycle = create(
    { mongoose, model: () => model, services: { realtime: { emitLocalUser: (...args) => emissions.push(args) } } },
    { get: (name, fn) => (routes["GET " + name] = fn), post: (name, fn) => (routes["POST " + name] = fn) },
    async (path, options) => {
      calls.push([path, options]);
      return { json: async () => provider };
    },
    (res, code, message) => res.status(code).json({ status: "failed", message })
  );
  const response = () => ({
    code: 200,
    status(n) {
      this.code = n;
      return this;
    },
    json(value) {
      this.body = value;
      return this;
    }
  });
  return { routes, calls, emissions, store, response, provider, lifecycle };
}
test("long jobs return immediately and emit only to their owner", async () => {
  const f = fixture(),
    res = f.response();
  await f.routes["POST /jobs"]({ user: { _id: "c".repeat(24) }, body: { input: "xin chào ".repeat(4000) } }, res);
  assert.equal(res.code, 202);
  assert.equal(f.store[0].owner, "c".repeat(24));
  assert.equal(f.emissions[0][0], "c".repeat(24));
  assert.equal(res.body.data.providerId, undefined);
  assert.equal(res.body.data.input, undefined);
});
test("another owner cannot inspect, cancel, resume or download a job", async () => {
  const f = fixture();
  await f.routes["POST /jobs"]({ user: { _id: "c".repeat(24) }, body: { input: "Xin chào" } }, f.response());
  for (const route of ["GET /jobs/:id", "POST /jobs/:id/cancel", "POST /jobs/:id/resume", "GET /jobs/:id/audio"]) {
    const res = f.response();
    await f.routes[route]({ user: { _id: "d".repeat(24) }, params: { id: "a".repeat(24) } }, res);
    assert.equal(res.code, 404);
  }
  assert.equal(f.calls.length, 1);
});
test("empty, oversized and invalid inputs never reach the provider", async () => {
  const f = fixture();
  for (const body of [
    { input: "" },
    { input: "x".repeat(200001) },
    { input: "hello", speed: 0 },
    { input: "hello", response_format: "exe" }
  ]) {
    const res = f.response();
    await f.routes["POST /jobs"]({ user: { _id: "c".repeat(24) }, body }, res);
    assert.equal(res.code, 400);
  }
  assert.equal(f.calls.length, 0);
});

test("late provider responses cannot revert a newer job state", async () => {
  const f = fixture();
  await f.routes["POST /jobs"]({ user: { _id: "c".repeat(24) }, body: { input: "Xin chào" } }, f.response());
  f.store[0].revision = 10;
  f.store[0].status = "completed";
  f.provider.revision = 2;
  f.provider.status = "running";
  const res = f.response();
  await f.routes["GET /jobs/:id"]({ user: { _id: "c".repeat(24) }, params: { id: "a".repeat(24) } }, res);
  assert.equal(res.body.data.status, "completed");
  assert.equal(res.body.data.revision, 10);
});

test("core addon observer stop does not cancel durable provider jobs", async () => {
  const f = fixture();
  await f.routes["POST /jobs"]({ user: { _id: "c".repeat(24) }, body: { input: "Xin chào" } }, f.response());
  await f.lifecycle.stop();
  assert.equal(f.calls.length, 1);
  assert.equal(f.store[0].status, "queued");
});
