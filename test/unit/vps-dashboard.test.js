"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  cp = require("node:child_process");
process.env.TOTP_ENCRYPTION_KEY =
  process.env.TOTP_ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const bridge = require("../../services/adminHostBridge"),
  capacity = require("../../services/adminCapacity");
const Host = require("../../models/AdminOperationHost"),
  Node = require("../../models/VpsNode");
const ssh = require("../../services/vpsSsh"),
  cipher = require("../../services/secretCrypto");
const history = require("../../services/adminOperationHistory"),
  ops = require("../../services/adminOperations");
function query(value) {
  const q = { then: (yes, no) => Promise.resolve(value).then(yes, no) };
  for (const method of ["select", "sort", "limit", "lean", "maxTimeMS"]) q[method] = () => q;
  return q;
}
const id = "b".repeat(24),
  fingerprint = "SHA256:" + "a".repeat(43);
const { phpAvailable, skipMessage } = require("../helpers/php");
test("Overview discovers managed VPS metadata without duplicating the manual host inventory", async t => {
  const manual = {
    _id: "a".repeat(24),
    slot: 1,
    label: "Manual",
    address: "192.0.2.1",
    port: 22,
    fingerprint,
    environment: "test"
  };
  t.mock.method(Host, "find", () => query([manual]));
  t.mock.method(require("../../services/systemUpdates"), "available", async () => false);
  t.mock.method(Node, "find", filter => {
    assert.deepEqual(filter, { activeRegistration: true });
    return query([
      {
        _id: id,
        label: "<VPS 3>",
        environment: "production",
        role: "app",
        address: "192.0.2.3",
        port: 22,
        fingerprint
      },
      { _id: "c".repeat(24), label: "Same physical host", environment: "test", role: "app", ...manual }
    ]);
  });
  assert.equal((await bridge.list()).length, 2);
  const hosts = await bridge.list({ includeFleet: true });
  assert.equal(hosts.length, 3);
  assert.equal(hosts[2].id, id);
  assert.equal(hosts[2].label, "<VPS 3>");
  assert.equal(hosts[2].slot, null);
  assert.equal(hosts[2].source, "vps");
  assert.equal(JSON.stringify(hosts).includes("keyEncrypted"), false);
});
test("managed telemetry reuses only its pinned managed key, verifies identity, and denies mutations", async t => {
  t.mock.method(Host, "findOne", () => query(null));
  t.mock.method(Node, "findOne", filter => {
    assert.equal(filter.activeRegistration, true);
    return query({
      _id: id,
      machineId: "physical-id",
      connectionEncrypted: cipher.encrypt(
        JSON.stringify({
          bootstrap: { password: "never-forward-bootstrap" },
          managed: { address: "192.0.2.3", port: 22, fingerprint, privateKey: "managed-test-key", username: "root" }
        })
      )
    });
  });
  let response = { fleetNodeId: id, identity: "physical-id" },
    calls = 0;
  t.mock.method(ssh, "call", async (connection, action, input) => {
    calls++;
    assert.equal(connection.privateKey, "managed-test-key");
    assert.equal(connection.fingerprint, fingerprint);
    assert.equal(JSON.stringify(connection).includes("never-forward-bootstrap"), false);
    assert.equal(action, "snapshot");
    assert.deepEqual(input, {});
    return response;
  });
  assert.deepEqual(await bridge.run(id, "snapshot", { heavy: true, operation: "ignored" }), response);
  await assert.rejects(bridge.run(id, "cleanup-execute", {}));
  assert.equal(calls, 1);
  response = { ...response, identity: "replacement-host" };
  await assert.rejects(bridge.run(id, "snapshot"));
  response = { identity: "physical-id", fleetNodeId: "c".repeat(24) };
  await assert.rejects(bridge.run(id, "snapshot"));
});
test("virtual VPS samples never read or overwrite fixed manual history slots", async t => {
  capacity.stop();
  t.after(() => capacity.stop());
  t.mock.method(history, "page", async () => assert.fail("virtual VPS must not read primary history"));
  t.mock.method(history, "write", async () => assert.fail("virtual VPS must not overwrite primary history"));
  let tick = 0;
  t.mock.method(bridge, "run", async () => ({
    identity: "physical-id",
    bootId: "boot",
    measuredAt: new Date().toISOString(),
    cpu: { counters: tick++ ? ["cpu", 20, 0, 20, 160] : ["cpu", 10, 0, 10, 80] },
    mounts: [{ state: "available", data: { availableBytes: 1024 } }],
    memory: { MemAvailableBytes: 2048 }
  }));
  const host = { id, slot: null };
  await capacity.collectHost(host);
  const sample = await capacity.collectHost(host);
  assert.equal(sample.data.cpuPercent, 20);
  assert.equal(sample.state, "available");
});
test("Dashboard catalog survives node filtering, respects grants, and refreshes registry changes", async t => {
  ops.stop();
  t.after(() => ops.stop());
  let reads = 0,
    label = "VPS 3";
  for (const [name, definition] of Object.entries(ops.definitions))
    t.mock.method(definition, "read", async () => {
      if (name !== "hosts") return {};
      reads++;
      return {
        items: [
          {
            host: { id: "primary", label: "VPS1", environment: "production", slot: 0 },
            state: "unavailable",
            data: null
          },
          {
            host: { id, label, environment: "production", slot: null },
            state: "available",
            data: { cpuPercent: 25, identity: "physical-id", bootId: "boot", memory: { MemAvailableBytes: 4096 } }
          },
          { host: { id: "test", label: "Test", environment: "test" }, state: "unavailable", data: null }
        ]
      };
    });
  await ops.sample();
  const value = ops.snapshot({ role: "admin" }, { node: id, environment: "production" });
  assert.deepEqual(
    value.hosts.map(host => host.id),
    ["primary", id]
  );
  assert.deepEqual(
    value.sections.hosts.data.items.map(item => item.host.id),
    [id]
  );
  assert.equal(value.kpis.cpu.value, 25);
  assert.deepEqual(ops.snapshot({ role: "user", permissions: { admin: ["cache.read"] } }).hosts, []);
  await ops.sample();
  assert.equal(reads, 1);
  label = "Renamed";
  ops.invalidateHosts();
  await ops.sample();
  assert.equal(ops.snapshot({ role: "admin" }, { environment: "production" }).hosts[1].label, "Renamed");
});
test(
  "fleet snapshot reads real host counters without consuming the mutation fence or running attribution scans",
  { skip: !phpAvailable && skipMessage },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vps-dashboard-protocol-"));
    try {
      const config = path.join(dir, "config.json"),
        root = path.join(dir, id),
        marker = path.join(dir, "du-called");
      fs.mkdirSync(root);
      fs.writeFileSync(config, JSON.stringify({ nodeId: id }));
      const fence = path.join(root, "fence.json"),
        original = JSON.stringify({ operation: "a".repeat(24), fence: 500 });
      fs.writeFileSync(fence, original);
      fs.writeFileSync(path.join(dir, "docker"), '#!/bin/sh\n[ "$1" = ps ] && exit 0\nexit 1\n', { mode: 0o755 });
      fs.writeFileSync(
        path.join(dir, "du"),
        "#!/usr/bin/env node\nrequire('fs').writeFileSync(" + JSON.stringify(marker) + ",'called');\n",
        { mode: 0o755 }
      );
      const quote = x => x.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
      const header =
        "define('VF_NODE_CONFIG_FILE','" +
        quote(config) +
        "');define('VF_NODE_STATE_ROOT','" +
        quote(dir) +
        "');require '" +
        quote(path.resolve(__dirname, "../../scripts/vps-node-agent.php")) +
        "';vnMain();";
      const result = JSON.parse(
        cp.execFileSync("php", ["-r", header], {
          encoding: "utf8",
          input: JSON.stringify({ heavy: true }),
          env: {
            ...process.env,
            PATH: dir + path.delimiter + process.env.PATH,
            SSH_ORIGINAL_COMMAND: "quangit-fleet snapshot"
          }
        })
      );
      assert.equal(result.state, "available");
      assert.equal(result.fleetNodeId, id);
      assert.ok(result.identity);
      assert.ok(result.memory.MemAvailableBytes > 0);
      assert.equal(result.mounts[0].state, "available");
      assert.equal(fs.readFileSync(fence, "utf8"), original);
      assert.equal(fs.existsSync(marker), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test("overlapping collector ticks keep at most two SSH reads across a slow fleet pass", async t => {
  capacity.stop();
  t.after(() => capacity.stop());
  const hosts = Array.from({ length: 6 }, (_, i) => ({ id: "vps-" + i, enabled: true, slot: null }));
  t.mock.method(bridge, "list", async () => hosts);
  let active = 0,
    maximum = 0,
    calls = 0,
    unlock,
    reached;
  const blocked = new Promise(resolve => {
    unlock = resolve;
  });
  const middle = new Promise(resolve => {
    reached = resolve;
  });
  t.mock.method(bridge, "run", async host => {
    active++;
    calls++;
    maximum = Math.max(maximum, active);
    if (host === "vps-2" || host === "vps-3") {
      if (calls === 4) reached();
      await blocked;
    }
    await new Promise(resolve => setTimeout(resolve, 2));
    active--;
    return { identity: host, bootId: "boot", measuredAt: new Date().toISOString(), mounts: [] };
  });
  const first = capacity.collect();
  await middle;
  const second = capacity.collect();
  await new Promise(resolve => setImmediate(resolve));
  unlock();
  await Promise.all([first, second]);
  assert.equal(calls, 6);
  assert.equal(maximum, 2);
});
test("managed app peers do not start another automatic fleet SSH collector", async t => {
  capacity.stop();
  t.after(() => capacity.stop());
  const oldId = process.env.VPS_NODE_ID,
    oldPrimary = process.env.VPS_FLEET_PRIMARY;
  t.after(() => {
    if (oldId === undefined) delete process.env.VPS_NODE_ID;
    else process.env.VPS_NODE_ID = oldId;
    if (oldPrimary === undefined) delete process.env.VPS_FLEET_PRIMARY;
    else process.env.VPS_FLEET_PRIMARY = oldPrimary;
  });
  process.env.VPS_NODE_ID = id;
  process.env.VPS_FLEET_PRIMARY = "false";
  let calls = 0;
  t.mock.method(bridge, "list", async () => {
    calls++;
    return [];
  });
  capacity.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 0);
});
