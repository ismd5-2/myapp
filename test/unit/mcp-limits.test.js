"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const limits = require("../../services/mcp/limits");
const catalog = require("../../services/mcp/catalog");
const ref = "a".repeat(16),
  other = "b".repeat(16);
const user = { role: "admin", _id: "owner" };
const bundle = {
  owner: user._id,
  tool: "bundle",
  durationHours: 8,
  tools: ["docker_list", "docker_health"],
  targetRef: ref
};
test("A bounded bundle cannot query other families, owners or expired grants", async () => {
  assert(limits.live(bundle));
  for (const change of [
    { tools: ["docker_health", "vps_list"] },
    { boundary: "production" },
    { validUntil: new Date(0) },
    { targetRef: "bad" }
  ])
    assert(!limits.live({ ...bundle, ...change }));
  assert.equal(await catalog.read(user, { ...bundle, tool: "docker_list", owner: "other" }, {}), null);
  assert.equal(await catalog.authorized(user, { ...bundle, validUntil: new Date(0) }), false);
});
test("Bounded lists, counts and DNS all apply the same target before returning anything", async () => {
  const docker_list = {
    read: async () => ({
      items: [
        { ref, state: "running", stale: false },
        { ref: other, state: "dead", stale: false }
      ],
      limited: true
    })
  };
  const rows = await limits.restricted({ docker_list }, user, { ...bundle, tool: "docker_list" }, {}, Date.now());
  assert.deepEqual(rows, { items: [{ ref, state: "running", stale: false }], limited: false });
  const counts = await limits.restricted({ docker_list }, user, { ...bundle, tool: "docker_health" }, {}, Date.now());
  assert.deepEqual(counts, { total: 1, stale: 0, active: 1, failed: 0, limited: false, staleNodes: 0 });
  const source = {
    cloudflare_zones: docker_list,
    dns_list: { read: async () => assert.fail("must not contact provider") }
  };
  assert.equal(
    await limits.restricted(source, user, { ...bundle, tool: "dns_list" }, { zoneRef: other }, Date.now()),
    null
  );
});
