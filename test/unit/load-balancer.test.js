const test = require("node:test");
const assert = require("node:assert/strict");
const lb = require("../../services/loadBalancer");
const updater = require("../../services/systemUpdates");
const permissions = require("../../services/permissionEngine");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
test("node inventory rejects ambiguous identities and unbounded/invalid settings", () => {
  const node = { id: "app-a", name: "App A", address: "10.0.0.2", instanceId: "instance-a", slot: "a" };
  assert.equal(lb.validate({ revision: 0, nodes: [node] }).nodes[0].address, "10.0.0.2");
  for (const nodes of [
    [node, node],
    [node, { ...node, id: "app-b" }],
    [{ ...node, address: "http://169.254.169.254" }],
    [{ ...node, name: "a\ncommand" }],
    Array(33).fill(node)
  ])
    assert.throws(() => lb.validate({ revision: 0, nodes }), { statusCode: 400 });
  assert.throws(() => lb.validate({ revision: "0", nodes: [] }), { statusCode: 400 });
});
test("control commands contain only fixed operations and encoded typed data", () => {
  const revision = "a".repeat(64);
  const command = lb.command({ action: "disable", primary: "b", revision, path: "/etc/passwd", image: "bad" });
  assert.equal(updater.allowed(command), true);
  assert.deepEqual(JSON.parse(Buffer.from(command.split(" ")[1], "base64url")), {
    action: "disable",
    revision,
    primary: "b"
  });
  assert.equal(updater.allowed("lb-status"), true);
  for (const action of ["stop", "start", "deploy", "rm -rf /"])
    assert.throws(() => lb.command({ action, revision }), { statusCode: 400 });
  assert.throws(() => lb.command({ action: "drain", node: "c", revision }), { statusCode: 400 });
  assert.throws(() => lb.command({ action: "enable", revision: "old" }), { statusCode: 400 });
  assert.equal(updater.allowed("lb-control abc;whoami"), false);
});
test("freshness and permission boundaries do not turn heartbeat into routing readiness", () => {
  const now = Date.now();
  const items = lb.observed(
    [
      { _id: "a", measuredAt: new Date(now), summary: {} },
      { _id: "b", measuredAt: new Date(now - 150001), summary: {} },
      { _id: "c", measuredAt: new Date(now + 10), summary: {} }
    ],
    now
  );
  assert.deepEqual(
    items.map(x => x.state),
    ["active", "stale", "stale"]
  );
  assert.equal(items[0].release, null);
  for (const [method, grant] of [
    ["GET", "loadbalancer.read"],
    ["PUT", "loadbalancer.write"],
    ["POST", "loadbalancer.write"]
  ])
    assert.equal(permissions.forRequest({ method, originalUrl: "/api/admin/core/load-balancer/actions" }), grant);
  assert.equal(
    permissions.can({ role: "user", permissions: { admin: ["system.write"] } }, "loadbalancer.write"),
    false
  );
});
const php = spawnSync("php", ["-v"]);
test(
  "host panel validates typed actions, acknowledges only prepared controllers and pins mode routing",
  { skip: php.error?.code === "ENOENT" && "PHP unavailable" },
  () => {
    const result = spawnSync("php", [path.resolve(__dirname, "../helpers/load-balancer-panel.php")], {
      encoding: "utf8"
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PASS/);
  }
);
