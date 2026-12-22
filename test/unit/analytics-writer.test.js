const test = require("node:test");
const assert = require("node:assert/strict");
const writer = require("../../services/analyticsWriter");

test("analytics writes have bounded concurrency and queue length", async t => {
  let release;
  const gate = new Promise(resolve => {
    release = resolve;
  });
  let started = 0;
  for (let i = 0; i < 500; i++) {
    assert.equal(
      writer.enqueue(async () => {
        started++;
        await gate;
      }),
      true
    );
  }
  assert.deepEqual(writer.stats(), { active: 6, pending: 494 });
  assert.equal(
    writer.enqueue(async () => {}),
    false
  );
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(started, 6);
  release();
  await t.waitFor(() => assert.deepEqual(writer.stats(), { active: 0, pending: 0 }), { interval: 10, timeout: 1000 });
  assert.equal(started, 500);
});
