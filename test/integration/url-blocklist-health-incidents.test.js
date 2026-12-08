const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Incident = require("../../models/Incident");
const incidents = require("../../services/incidents");
const { tick } = require("../../services/urlBlocklistHealthIncidents");

const uri = process.env.URL_BLOCKLIST_TEST_MONGO || "";
const healthy = { status: "up", verified: 12, reason: "", counter: "redis" };
const degraded = { ...healthy, status: "warning", reason: "redis_unavailable", counter: "local" };

test("Blocklist incidents open once and recover only with fresh evidence", { skip: !uri }, async t => {
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/url_blocklist_test$/);
  await mongoose.connect(uri, { dbName: "url_blocklist_health_incident_test" });
  await mongoose.connection.dropDatabase();
  t.after(async () => {
    try {
      await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  await Incident.init();
  const rows = () => Incident.find({ module: "url-blocklist" }).sort("code").lean();
  const observe = async (health, times) => {
    for (let i = 0; i < times; i++) await tick(() => health);
  };
  delete process.env.URL_BLOCKLIST_V2_HEALTH_INCIDENTS;
  await observe(degraded, 5);
  assert.deepEqual(await rows(), []);
  process.env.URL_BLOCKLIST_V2_HEALTH_INCIDENTS = "true";
  t.after(() => delete process.env.URL_BLOCKLIST_V2_HEALTH_INCIDENTS);
  await observe(degraded, 2);
  await observe({ status: "unknown" }, 1);
  await observe(degraded, 2);
  assert.deepEqual(await rows(), []);
  await observe(degraded, 10);
  const [counter, policy] = await rows();
  assert.equal(counter.code, "url_blocklist.counter");
  assert.equal(policy.code, "url_blocklist.policy");
  assert.deepEqual(
    (await rows()).map(row => [row.status, row.count]),
    [
      ["open", 1],
      ["open", 1]
    ]
  );
  assert.equal(policy.sample.health.reason, "redis_unavailable");
  await observe({ ...healthy, counter: "unmeasured" }, 4);
  assert.deepEqual(
    (await rows()).map(row => row.status),
    ["open", "resolved"]
  );
  await observe(degraded, 4);
  assert.equal((await rows())[1].episode, 2);
  await incidents.setStatus(policy._id, "investigating");
  await observe(healthy, 4);
  const recovered = await rows();
  assert.deepEqual(
    recovered.map(row => row.status),
    ["resolved", "investigating"]
  );
  assert.equal(recovered[0].count, 1);
});
