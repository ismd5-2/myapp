"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const { transition, occurrence, quiet } = require("../../services/mcp/signals");
const now = Date.now(),
  config = { hold: 10, recovery: true, quietFrom: 0, quietUntil: 0, cooldown: 30, started: now - 60000 };
const sample = (n, bad = true) => ({ at: now + n * 60000, value: bad ? 99 : 5, bad, source: "mock" });
test("Ten continuous minutes require eleven unique one-minute samples", () => {
  let s;
  for (let i = 0; i <= 10; i++) {
    const r = transition(config, s, sample(i), sample(i).at);
    assert.equal(r.event, i === 10 ? "alert" : undefined);
    s = r.state;
  }
  assert.equal(transition(config, s, sample(9), sample(10).at).status, "duplicate");
  assert.equal(transition(config, s, sample(11), sample(11).at).event, undefined);
  assert.equal(transition(config, s, sample(12, false), sample(12).at).event, "recovered");
  assert.equal(transition(config, s, null, sample(12).at).event, undefined);
});
test("Missed data, a new host and stale observations cannot fill the threshold window", () => {
  const first = transition(config, null, sample(0), now).state;
  assert.equal(transition(config, first, sample(10), sample(10).at).state.samples, 1);
  assert.equal(transition(config, first, { ...sample(1), source: "other" }, sample(1).at).state.samples, 1);
  assert.equal(transition(config, first, sample(0), now + 120000).status, "missing");
  const overnight = { ...config, quietFrom: 22, quietUntil: 6 };
  assert(quiet(overnight, Date.UTC(2026, 0, 1, 17)));
  assert(!quiet(overnight, Date.UTC(2026, 0, 1, 5)));
  const { state, event } = occurrence(config, {}, sample(0), now);
  assert.equal(event, "alert");
  assert.equal(occurrence(config, state, sample(0), now).status, "duplicate");
});
