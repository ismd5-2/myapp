const test = require("node:test");
const assert = require("node:assert/strict");
const signals = require("../../services/defenseIncidents");
const Event = require("../../models/SecurityDefenseEvent");
test("alerts require an observed privilege transition or a privileged scope", () => {
  const user = { action: "user.update", target: "fixture", after: { role: "admin" } };
  assert.equal(signals.auditSignal(user), null);
  assert.equal(signals.auditSignal({ ...user, before: { role: "admin" } }), null);
  assert.deepEqual(signals.auditSignal({ ...user, before: { role: "user" } }), ["admin.granted", "user", "fixture"]);
  assert.equal(signals.auditSignal({ action: "api_key.create", metadata: { scopes: ["profile.read"] } }), null);
});
test("incident preview derives the key from the event; execution rejects mismatched key", async t => {
  const id = "abababababababababababab";
  t.mock.method(Event, "findById", () => ({ lean: async () => ({ _id: id, metadata: { kind: "key", target: id } }) }));
  const req = { user: { role: "admin" }, params: { id } };
  assert.equal((await signals.action(req, false)).target, id);
  await assert.rejects(signals.action({ ...req, body: { action: "revoke", target: "different" } }, true), {
    statusCode: 409
  });
  await assert.rejects(signals.action({ ...req, user: { role: "user" } }, false), { statusCode: 403 });
});
