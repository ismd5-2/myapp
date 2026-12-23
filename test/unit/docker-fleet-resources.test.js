const test = require("node:test");
const assert = require("node:assert/strict");
const fleetView = require("../../services/dockerFleetView");
const resources = require("../../services/dockerResources");
const updater = require("../../services/systemUpdates");
const grants = require("../../services/permissionEngine");
const id = "a".repeat(64),
  image = "sha256:" + id;
const node = {
  _id: "c".repeat(24),
  machineId: "verified",
  revision: 3,
  label: "Fleet A",
  observed: { routing: { ready: true, checkedAt: new Date() } }
};
const info = {
  nodeId: node._id,
  machineId: node.machineId,
  dockerView: { state: "available", data: { items: [[id, "worker-1", "running"]], limited: false } }
};
const data = () => ({
  host: "test",
  at: new Date().toISOString(),
  limited: false,
  images: [[image, "demo", "latest", "10MB"]],
  volumes: [["db", "local"]],
  networks: [["bridge", "bridge", "local"]],
  usage: [
    ["old", "exited", image, null, null, ["db"], ["bridge"], "no", 0, 0],
    ["app", "running", image, "example", "web", [], [], "on-failure", 3, 2]
  ]
});
test("Fleet denies missing independent grants before reading", async t => {
  for (const grant of ["docker.read", "loadbalancer.read"]) {
    const mock = t.mock.method(grants, "can", (_, key) => key === grant);
    await assert.rejects(fleetView.list({ user: {} }), e => e.statusCode === 403);
    mock.mock.restore();
  }
  await assert.rejects(resources.read({ user: { role: "user" } }), e => e.statusCode === 403);
});
test("Fleet rejects an old agent, mismatched identities and malformed snapshots", () => {
  for (const raw of [{}, { ...info, nodeId: "bad" }, { ...info, machineId: "bad" }, { ...info, dockerView: null }])
    assert.equal(fleetView.parsePeer(raw, node), null);
  for (const rows of [
    [[id, "worker", "broken"]],
    [
      [id, "ok", "running"],
      [id, "ok", "running"]
    ],
    Array(101).fill([id, "app", "running"])
  ])
    assert.equal(
      fleetView.parsePeer({ ...info, dockerView: { state: "available", data: { items: rows, limited: false } } }, node),
      null
    );
});
test("Fleet delimits Docker snapshots by machine, revision and age without publishing credentials", () => {
  const now = Date.now(),
    dockerView = fleetView.parsePeer(info, node, now),
    sample = { ...node, dockerView, connectionEncrypted: "private" };
  const view = fleetView.view(sample, now);
  assert.equal(view.stale, false);
  assert.equal(view.items.length, 1);
  assert.equal(view.items[0].id, id.slice(0, 12));
  assert(!JSON.stringify(view).includes("private"));
  assert.equal(fleetView.view(sample, now + 300000).stale, true);
  assert.equal(fleetView.view(sample, now + 300000).ready, null);
  for (const delta of [{ revision: 4 }, { machineId: "changed" }])
    assert.deepEqual(fleetView.view({ ...sample, ...delta }, now).items, []);
});
test("Resource map includes stopped containers and tolerates absent Compose labels", () => {
  const d = resources.normalize(data());
  assert.deepEqual(d.images[0].usedBy, ["old", "app"]);
  assert.deepEqual(d.volumes[0].usedBy, ["old"]);
  assert.deepEqual(d.networks[0].usedBy, ["old"]);
  assert.equal(d.compose.length, 1);
  assert.equal(d.compose[0].project, "example");
  assert.equal(d.available, null);
  assert.equal(d.compose[0].policy, "on-failure");
  assert.equal(d.compose[0].retries, 3);
  assert.equal(d.compose[0].restarts, 2);
});
test("Resource map rejects stale, malformed and oversized input; no arbitrary agent arguments", () => {
  assert(updater.allowed("docker-resources"));
  for (const c of ["docker-resources --all", "docker-resources; id", "docker-resources peer"])
    assert(!updater.allowed(c));
  for (const delta of [
    { at: "1970-01-01" },
    { images: Array(101).fill([]) },
    { usage: [["malformed"]] },
    { networks: [["a", "b", "c\n"]] }
  ])
    assert.throws(
      () => resources.normalize({ ...data(), ...delta }),
      e => e.statusCode === 503
    );
});
test("Concurrent resource readers share one request, without reusing a finished snapshot", async t => {
  t.mock.method(grants, "can", () => true);
  const run = t.mock.method(updater, "run", async c => {
    assert.equal(c, "docker-resources");
    return data();
  });
  const req = { user: { role: "admin" } };
  await Promise.all([resources.read(req), resources.read(req)]);
  assert.equal(run.mock.callCount(), 1);
  await resources.read(req);
  assert.equal(run.mock.callCount(), 2);
});
test("Prune preview and apply: protect rollback, labels and stopped containers; reject drift and invalid pointers", () => {
  const { execFileSync } = require("node:child_process");
  const source = require("node:fs")
    .readFileSync("scripts/backup-recovery-image-prune.sh", "utf8")
    .split("<<'PY'\n")[1]
    .split("\nPY\n")[0];
  execFileSync(
    "python3",
    [
      "-I",
      "-c",
      source.split('if __name__ == "__main__":')[0] +
        "\n" +
        `
import tempfile
from unittest.mock import Mock
with tempfile.TemporaryDirectory() as tmp:
    STATE=Path(tmp)
    keys=['sha256:'+c*64 for c in 'abcdef']
    pointer=STATE/'state.json'
    pointer.write_text(json.dumps(dict(image=keys[0],old_images=dict(app=keys[1]))))
    removed=[]
    def fake(*v):
        if v[0]=='ps': return ['1'*64]
        if v[0]=='inspect':return [keys[2]]
        if v[:2]==('image','ls'):
            return [keys[3]] if v[-1].startswith('label=') else keys
        if v[:2]==('image','inspect'):
            return [('["retained"]' if v[-1]==keys[4] else '[]')+'|[]|2020-01-01T00:00:00Z|'+v[-1]]
        assert v[:3]==('image','rm','--no-prune')
        removed.append(v[-1])
        return []
    docker=fake
    run(False)
    assert removed==[]
    run(True)
    assert removed==[keys[5]]
    original=protected
    protected=Mock(side_effect=[original(),set(keys)])
    try: run(True)
    except ValueError: pass
    else: raise AssertionError('drift accepted')
    assert len(removed)==1
    protected=original
    pointer.write_text('{}')
    try: run(True)
    except KeyError: pass
    else: raise AssertionError('missing release evidence accepted')
`
    ],
    { env: { ...process.env }, input: "", timeout: 8000 }
  );
});
test("Maintenance windows are host-specific, UTC and bounded; malformed values never silence incidents", () => {
  const { windowFor } = require("../../services/dockerMaintenance"),
    row = { host: "primary", start: "2026-12-16T00:00:00Z", end: "2026-12-16T02:00:00Z" },
    now = Date.parse(row.start);
  assert.equal(windowFor("primary", [row], now - 1).active, false);
  assert.equal(windowFor("primary", [row], now).active, true);
  assert.equal(windowFor("primary", [row], Date.parse(row.end)), null);
  assert.equal(windowFor("peer", [row], now), null);
  for (const value of [
    null,
    {},
    Array(33).fill(row),
    [{ ...row, end: "2026-12-18T01:00:00Z" }],
    [{ ...row, start: "2026-12-15T25:00:00Z" }],
    [{ ...row, end: row.start }]
  ])
    assert.equal(windowFor("primary", value, now), null);
});

test("Reject arbitrary restart policies and invalid retry counters", () => {
  for (const v of [
    ["custom", 0, 0],
    ["always", -1, 0],
    ["no", 0, "0"]
  ]) {
    const d = data();
    d.usage[1].splice(7, 3, ...v);
    assert.throws(
      () => resources.normalize(d),
      e => e.statusCode === 503
    );
  }
});
test("Recovery override is optional and limited to the standalone crawler", () => {
  const fs = require("node:fs");
  const policy = JSON.parse(fs.readFileSync("deploy/compose.crawler-retry.yml", "utf8"));
  assert.deepEqual(policy, { services: { chromium: { restart: "on-failure:3" } } });
  for (const name of ["docker-compose.yml", "deploy/compose.website-crawler-aws.yml"])
    assert(!fs.readFileSync(name, "utf8").includes("compose.crawler-retry"));
});

test("Fleet inventory requests a bounded, read-only Docker ps including exited containers", () => {
  const script = require("node:fs").readFileSync("scripts/vps-node-agent.php", "utf8");
  assert.ok(
    script.includes(
      'vfExec(["docker", "ps", "-a", "--no-trunc", "--last", "101", "--format", "{{.ID}}|{{.Names}}|{{.State}}"], 6, "", 65536)'
    )
  );
});

test("System map checks both grants and the rollout before reading any sources", async t => {
  const sources = require("../../services/systemMapSources");
  const { snapshot } = require("../../services/systemMap");
  const eligible = t.mock.method(sources, "eligible", async () => false);
  const registry = t.mock.method(sources, "fleet", async () => []);
  const viewer = (...admin) => ({ user: { role: "user", permissions: { admin } } });
  for (const permission of ["system.read", "loadbalancer.read"]) {
    await assert.rejects(snapshot(viewer(permission)), error => error.statusCode === 403);
  }
  assert.equal(eligible.mock.callCount(), 0);
  assert.deepEqual(await snapshot(viewer("system.read", "loadbalancer.read")), { enabled: false });
  assert.equal(registry.mock.callCount(), 0);
});

test("System map omits restricted readers, service names, links and counts at source", async t => {
  const readers = require("../../services/systemMapSources");
  const { snapshot } = require("../../services/systemMap");
  t.mock.method(readers, "eligible", async () => true);
  const methods = ["workers", "docker", "redis", "cloudflare"].map(k => t.mock.method(readers, k, () => null));
  const fleet = t.mock.method(readers, "fleet", async () => []);
  t.mock.method(readers, "application", () => ({ ready: true, timestamp: new Date(), checks: { mongodb: "up" } }));
  const result = await snapshot({
    user: { role: "user", permissions: { admin: ["system.read", "loadbalancer.read"] } }
  });
  assert.equal(fleet.mock.calls[0].arguments[0], false);
  assert.ok(methods.every(m => m.mock.callCount() === 0));
  assert.ok(result.enabled);
  assert.deepEqual(result.services, []);
  assert.doesNotMatch(JSON.stringify(result), /redis|mongodb|cloudflare|worker|docker|container|detached/i);
});

test("System map fails independently, bounds fan-out and keeps unknown workers separate", async t => {
  const readers = require("../../services/systemMapSources");
  const { snapshot } = require("../../services/systemMap");
  const now = new Date();
  const peers = Array.from({ length: 65 }, (_, i) => ({
    _id: i.toString(16).padStart(24, "0"),
    label: "test-" + i,
    revision: 1,
    machineId: "m" + i,
    observed: { routing: { checkedAt: i === 1 ? new Date(+now + 60000) : now, ready: true } },
    dockerView: {
      machineId: "m" + i,
      revision: 1,
      collectedAt: now,
      items: Array.from({ length: 40 }, (_, j) => ({ id: "d".repeat(64), name: "c" + j, state: "running" }))
    }
  }));
  peers[2].dockerView.revision = 0;
  peers[3].dockerView.machineId = "retired";
  peers[4].dockerView.collectedAt = new Date(+now - 301000);
  t.mock.method(readers, "eligible", async () => true);
  t.mock.method(readers, "fleet", async () => peers);
  t.mock.method(readers, "docker", async () => {
    throw Error("private-detail");
  });
  t.mock.method(readers, "cloudflare", async () => {
    throw Error("private-detail");
  });
  t.mock.method(readers, "application", () => ({ ready: true, timestamp: now, checks: { mongodb: "up" } }));
  t.mock.method(readers, "redis", () => ({ configured: true, connected: false, lastError: "private-detail" }));
  t.mock.method(readers, "workers", async () => ({
    total: 3,
    items: [
      { id: "abc12345", nodeId: peers[0]._id, kind: "core", state: "busy", lastSeenAt: now },
      {
        id: "abc23456",
        nodeId: "test-0",
        host: "test-0",
        kind: "fleet",
        state: "idle",
        lastSeenAt: new Date(+now - 31000)
      },
      { id: "abc34567", nodeId: "primary:alpha", host: "alpha", kind: "core", state: "idle", lastSeenAt: now }
    ]
  }));
  const result = await snapshot({ user: { role: "admin" } });
  assert.equal(result.hosts.length, 65);
  assert.equal(result.hosts.flatMap(h => h.containers || []).length, 160);
  assert.ok(result.notes.includes("limited") && result.notes.includes("cloudflare") && result.notes.includes("docker"));
  assert.equal(result.hosts[1].state, "ready");
  assert.equal(result.hosts[2].state, "unknown");
  assert.equal(result.hosts[2].containers[0].state, "unknown");
  for (const i of [3, 4]) assert.equal(result.hosts[i].docker, "missing");
  assert.equal(result.hosts[5].containers[0].state, "unknown");
  assert.equal(result.hosts[0].workers[0].state, "idle");
  assert.equal(result.hosts[1].workers[0].state, "busy");
  assert.equal(result.detached[0].state, "unknown");
  assert.deepEqual(
    result.services.map(s => s.state),
    ["connected", "attention"]
  );
  assert.doesNotMatch(JSON.stringify(result), /private-detail|retired/);
});

test("System map strings resolve in the admin dictionaries", () => {
  const vi = require("../../locales/system-map/vi.json").messages;
  const en = require("../../locales/system-map/en.json").messages;
  const i18n = require("../../services/i18n");
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  for (const [lang, messages] of Object.entries({ vi, en }))
    for (const [key, value] of Object.entries(messages)) {
      assert.ok(value.trim());
      assert.equal(i18n.translate(lang, "vps." + key), value);
    }
});
