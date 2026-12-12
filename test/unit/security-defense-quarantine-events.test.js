"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBuffer, writeBatch } = require("../../services/quarantineEvents");

const hit = revision => ({
  ip: "203.0.113.5",
  quarantine: { id: "episode", revision, reason: "fixture", mode: "local" },
  requestId: "request",
  endpointGroup: "web",
  host: "fixture"
});

test("the buffer combines repeat hits and preserves stable batch versions across retries", async () => {
  const writes = [];
  let now = 1;
  const buffer = createBuffer({
    clock: () => now++,
    async write(rows) {
      writes.push(rows);
      if (writes.length === 1) throw new Error("unknown write result");
    }
  });
  for (let i = 0; i < 1000; i++) buffer.hit(hit(1));
  assert.equal(writes.length, 0);
  await assert.rejects(buffer.flush(), /unknown/);
  buffer.hit(hit(2));
  await buffer.flush();
  await buffer.flush();
  assert.deepEqual(writes[1], writes[0]);
  const [[first], , [other]] = writes;
  assert.equal(first.count, 1000);
  assert.equal(first.first, 1);
  assert.equal(first.last, 1000);
  assert.equal(other.count, 1);
  assert.notEqual(other.group, first.group);
  assert.ok(other.sequence > first.sequence);
  assert.deepEqual(buffer.status(), { dropped: 0, pending: 0 });
});

test("buffer capacity bounds distinct groups while an existing group continues counting", async () => {
  const writes = [];
  const buffer = createBuffer({ maxGroups: 1, write: async rows => writes.push(rows) });
  buffer.hit(hit(1));
  buffer.hit(hit(2));
  buffer.hit(hit(1));
  await buffer.flush();
  assert.equal(writes[0][0].count, 2);
  assert.equal(buffer.status().dropped, 1);
});

test("database projection uses one unique group and a producer watermark for replay", async () => {
  let operations;
  const buffer = createBuffer({
    write: rows => writeBatch({ bulkWrite: async value => (operations = value) }, rows)
  });
  buffer.hit({ ...hit(1), requestId: "$field" });
  await buffer.flush();
  const [{ updateOne }] = operations;
  assert.deepEqual(updateOne.filter, { group: "quarantine.request:episode:1" });
  assert.equal(updateOne.upsert, true);
  const { occurrences, requestId } = updateOne.update[0].$set;
  assert.deepEqual(requestId.$cond[1], { $literal: "$field" });
  assert.equal(occurrences.$add[1].$cond[1], 1);
  assert.match(occurrences.$add[1].$cond[0].$lt[0].$ifNull[0], /^\$quarantineBatches\.p[a-f0-9]{32}$/);
});
