const test = require("node:test");
const assert = require("node:assert/strict");
const emergency = require("../../services/defenseEmergency");
const registration = require("../../services/registrationPolicy");
test("public registration reopens at expiry and persistent closure still applies", t => {
  const config = {};
  t.mock.method(require("../../services/config"), "get", (k, fallback) => config[k] ?? fallback);
  config.defense_emergency_registration = { until: Date.now() + 60000, revision: 1 };
  assert.equal(registration.enabled(), false);
  assert.equal(emergency.state("file-upload").active, false);
  config.defense_emergency_registration.until = Date.now() - 1;
  assert.equal(registration.enabled(), true);
  config.registration_enabled = false;
  assert.equal(registration.enabled(), false);
});
test("deploy comparison omits empty, overlapping and missing windows", () => {
  const at = new Date("2026-01-01T12:00:00Z");
  const history = [-10000, 5000, 10000, 20000].map((ms, i) => ({
    at: new Date(+at + ms),
    requests: i + 1,
    errorRate: i * 10
  }));
  const [result] = emergency.comparison(history, [{ at }]);
  assert.equal(result.before, 0);
  assert.equal(result.after, (20 * 3 + 30 * 4) / 7);
  assert.equal(emergency.comparison([], [{ at }])[0].before, null);
});
