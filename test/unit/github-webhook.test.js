"use strict";
require("../helpers/repository-env");

const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const test = require("node:test");
const config = require("../../services/config");
const delivery = require("../../models/GithubWebhookDelivery");
const webhook = require("../../services/githubWebhook");

test("GitHub webhook authenticates the original bytes and records a delivery only once", async t => {
  const key = "github-webhook-fixture";
  const id = "1d6f577c-7d4e-4a22-b49a-5fa602292b03";
  const rawBody = Buffer.from('{ "repository": { "id": 78102345 }, "action": "opened", "issue": { "number": 7 } }');
  const mac = raw => "sha256=" + createHmac("sha256", key).update(raw).digest("hex");
  const request = (raw, event, deliveryId = id, signature = mac(raw)) => ({
    rawBody: raw,
    body: JSON.parse(raw.toString("utf8")),
    get: name => ({ "x-github-delivery": deliveryId, "x-github-event": event, "x-hub-signature-256": signature })[name]
  });
  const saved = new Map();
  const get = t.mock.method(config, "get", setting => (setting === webhook.secretSetting ? key : ""));
  t.mock.method(delivery, "create", async data => {
    if (saved.has(data._id)) throw Object.assign(new Error("duplicate"), { code: 11000 });
    saved.set(data._id, data);
  });

  assert.deepEqual(await webhook.receive(request(rawBody, "issues", id, "sha256=wrong")), { status: 401 });
  const compact = Buffer.from(JSON.stringify(JSON.parse(rawBody.toString("utf8"))));
  assert.deepEqual(await webhook.receive(request(compact, "issues", id, mac(rawBody))), { status: 401 });
  assert.deepEqual(await webhook.receive(request(rawBody, "issues", "bad-id")), { status: 400 });
  assert.deepEqual(await webhook.receive(request(Buffer.from('{"repository":{"id":1}}'), "issues")), { status: 403 });
  assert.deepEqual(await webhook.receive(request(rawBody, "star")), { status: 202, ignored: true });
  assert.equal(saved.size, 0);

  assert.deepEqual(await webhook.receive(request(rawBody, "issues")), { status: 202, duplicate: false });
  assert.deepEqual(await webhook.receive(request(rawBody, "issues", id.toUpperCase())), {
    status: 202,
    duplicate: true
  });
  const record = saved.get(id);
  assert.deepEqual(Object.keys(record).sort(), [
    "_id",
    "action",
    "event",
    "expiresAt",
    "number",
    "receivedAt",
    "repositoryId"
  ]);
  assert.deepEqual([record.event, record.action, record.number], ["issues", "opened", 7]);
  assert.equal(record.expiresAt.getTime() - record.receivedAt.getTime(), 14 * 24 * 60 * 60 * 1000);

  get.mock.mockImplementation(() => "");
  assert.deepEqual(await webhook.receive(request(rawBody, "issues")), { status: 404 });
});
