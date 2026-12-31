"use strict";
const assert = require("node:assert/strict");
const { Client } = require("../../models/Mcp");
const Outbox = require("../../models/EmailOutbox");
const alerts = require("../../services/systemAlerts");
const health = require("../../services/zaloBot/inboxHealth");
const logger = require("../../services/logger");
const access = require("../../services/mcp/policy");

module.exports = async function verifyHealth(t, channel, clientId, endpoint, headers) {
  const watch = channel + "WatchUntil";
  const where = { _id: clientId };
  const load = () =>
    Client.findById(clientId)
      .select(["generation", "grant.refreshUntil", "inboxIncident", "inboxHeartbeat", watch])
      .lean();
  const now = Date.now();
  const past = new Date(now - 310000);
  await Client.updateOne(where, {
    $set: { [watch]: { all: past }, [channel + "StatusRequests"]: [] },
    $unset: { inboxIncident: 1 }
  });
  const settings = { system_alert_enabled: true, system_alert_recipient: "admin@example.invalid" };
  const config = require("../../services/config");
  const get = config.get;
  t.mock.method(config, "get", (k, fallback) => settings[k] ?? get(k, fallback));
  t.mock.method(require("../../services/email"), "smtpSettings", () => ({ host: "smtp.example.invalid" }));
  t.mock.method(require("../../services/incidentWorkspace"), "alertMuted", async () => false);
  t.mock.method(logger, "error", () => {});
  await Outbox.init();

  const sample = await load();
  await Promise.all([health.observe(sample, channel, now, past), health.observe(sample, channel, now, past)]);
  const active = await load();
  assert.equal(active.inboxIncident.level, "critical");
  assert.equal(active.inboxIncident.sent, true);
  assert.equal(active.inboxIncident.pending, undefined);
  const episode = active.inboxIncident.episode;
  const messages = () =>
    Outbox.find({ requestKey: { $regex: "^inbox:" + episode } })
      .sort({ _id: 1 })
      .lean();
  assert.equal((await messages()).length, 1);
  await health.observe(active, channel, now, past);
  assert.equal((await messages()).length, 1);

  const probe = h => fetch(endpoint + "/" + channel + "/inbox/status?kind=all", { headers: h });
  const marker = { "X-MCP-Processing": "1" };
  assert.equal((await probe(marker)).status, 401);
  assert.equal((await probe(headers)).status, 200);
  assert.equal((await load()).inboxHeartbeat, undefined);
  assert.equal((await probe({ ...headers, ...marker })).status, 200);
  const fresh = await load();
  assert.ok(fresh.inboxHeartbeat instanceof Date);
  await health.observe(active, channel, now, null);
  assert.equal((await messages()).length, 1);
  await Promise.all([health.observe(fresh, channel, now, null), health.observe(fresh, channel, now, null)]);
  assert.deepEqual(
    (await messages()).map(m => m.kind),
    ["critical", "inbox_recovered"]
  );
  assert.equal((await load()).inboxIncident, undefined);

  // Simulate a crash after the outbox write and before clearing the pending transition.
  const queue = alerts.notifyInbox;
  const failure = t.mock.method(alerts, "notifyInbox", async (...args) => {
    await queue(...args);
    throw Error("interrupted");
  });
  try {
    await assert.rejects(health.observe(await load(), channel, now, past), /interrupted/);
  } finally {
    failure.mock.restore();
  }
  const interrupted = await load();
  assert.ok(interrupted.inboxIncident.pending);
  await health.observe(interrupted, channel, now, past);
  assert.equal(
    await Outbox.countDocuments({ requestKey: "inbox:" + interrupted.inboxIncident.episode + ":critical" }),
    1
  );
  await health.observe(await load(), channel, now, null);
  await access.disconnect(where);
  const revoked = await load();
  assert.equal(revoked.inboxIncident.reason, "oauth_revoked");
  assert.equal(revoked.inboxIncident.sent, true);
};
