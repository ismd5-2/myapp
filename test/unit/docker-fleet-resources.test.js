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
