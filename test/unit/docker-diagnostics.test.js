"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const diagnostics = require("../../services/dockerDiagnostics");
const permissions = require("../../services/permissionEngine");
const observe = require("../../services/dockerObserve");
const updater = require("../../services/systemUpdates");

const center = 1800000000;
const id = "a".repeat(64);
const range = diagnostics.windowFor(String(center), center + 800);
const signal = (action, delta, exitCode = null) => ({ action, at: (center + delta) * 1000, exitCode });
const error = "2026/12/15 01:23:45 [error] 345#100: *19 ";
const proxy = lines =>
  diagnostics.proxySignals(
    {
      records: lines.map((_, i) => ({ at: center + i, format: "error" })),
      lines
    },
    "proxy",
    range
  );

test("Five-second 503 and an Nginx limit do not create a Docker failure or expose client data", () => {
  const access = diagnostics.proxySignals(
    {
      records: Array.from({ length: 10 }, (_, i) => ({
        at: center + Math.floor(i / 2),
        status: 503,
        ip: "192.0.2.15"
      })),
      lines: Array(10).fill("GET /private?token=redacted")
    },
    "access",
    range
  );
  const evidence = diagnostics.timeline(
    {
      docker: diagnostics.dockerSignals({ now: center + 800, events: [signal("health_status: healthy", -1)] }, range),
      access,
      proxy: proxy([error + 'limiting requests, excess: 1.50 by zone "example", client: 192.0.2.15'])
    },
    range
  );
  const group = evidence.items.find(x => x.kind === "http_503");
  assert.equal(group.count, 10);
  assert.equal(group.lastAt - group.at, 4);
  assert.deepEqual(
    evidence.items.map(x => x.kind),
    ["healthy", "http_503", "rate_limit"]
  );
  assert.equal(evidence.coverage.worker, "missing");
  assert.doesNotMatch(JSON.stringify(evidence), /private|token|192\.0|rootCause|example/);
});

test("Docker exit 137 is distinct from an explicit OOM, normal jobs and manual restarts", () => {
  const events = [signal("stop", 0), signal("die", 0, 137), signal("die", 34, 0), signal("start", 35)];
  const input = { now: center + 500, events };
  const output = diagnostics.dockerSignals(input, range);
  assert.equal(
    output.rows.some(x => x.kind === "oom"),
    false
  );
  assert.equal(output.rows.find(x => x.kind === "die").exitCode, 137);
  assert.equal(
    output.rows.some(x => x.kind === "restart_cluster"),
    false
  );
  events.push(signal("oom", 210), signal("restart", 0), signal("restart", 120), signal("restart", 300));
  const counts = diagnostics.dockerSignals(input, range).rows;
  assert.equal(counts.filter(x => x.kind === "oom").length, 1);
  assert.equal(counts.filter(x => x.kind === "restart_cluster").length, 1);
});

test("Untrusted request text cannot impersonate a rate limit or upstream failure", () => {
  const log = proxy([
    error + 'invalid request, client: 192.0.2.2, request: "GET /limiting requests, excess: 1.2 by zone x"',
    error + "upstream timed out (110: Connection timed out) while reading response header from upstream",
    error + "connect() failed (111: Connection refused) while connecting to upstream",
    error + "limiting requests, no evidence"
  ]);
  assert.deepEqual(
    log.rows.map(x => x.kind),
    ["upstream", "upstream"]
  );
  assert.equal(diagnostics.proxySignals({ lines: [], records: [{}] }, "proxy", range), null);
  assert.equal(diagnostics.proxySignals({ lines: [], records: [], hasOlder: true }, "proxy", range).state, "partial");
});

test("Diagnostic windows respect clock bounds, partial coverage and separate recurrences", () => {
  assert.equal(diagnostics.windowFor(String(center), center).pending, true);
  for (const value of [String(center + 1), String(center - 604800), [String(center)], "1.8e9"]) {
    assert.throws(
      () => diagnostics.windowFor(value, center),
      e => e.statusCode === 400
    );
  }
  const data = diagnostics.dockerSignals(
    {
      now: center + 400,
      eventsStale: true,
      events: [signal("oom", -299), signal("oom", 3), signal("oom", 301)]
    },
    range
  );
  const view = diagnostics.timeline({ docker: data }, range);
  assert.equal(view.coverage.docker, "partial");
  assert.equal(view.items.length, 2);
  assert.equal(
    view.items.every(x => x.count === 1),
    true
  );
});

test("Diagnostics require Admin, full ID and the primary instance allowlist", async () => {
  const admin = { role: "admin" };
  const at = String(Math.floor(Date.now() / 1000));
  const denied = { user: { role: "user" }, query: { at } };
  await assert.rejects(diagnostics.inspect(denied, id), e => e.statusCode === 403);
  await assert.rejects(diagnostics.inspect({ user: admin, query: { at } }, id.slice(0, 10)), e => e.statusCode === 400);
  for (const instance of ["other", ["system"], "system --logs"]) {
    await assert.rejects(diagnostics.inspect({ user: admin, query: { at, instance } }, id), e => e.statusCode === 400);
  }
});

test("Missing agent or log rights do not trigger Docker operations, synthetic failures or log access", async t => {
  t.mock.method(permissions, "can", (_user, key) => ["docker.read", "incidents.read"].includes(key));
  const read = t.mock.method(observe, "history", async () => {
    throw new Error("unavailable");
  });
  const run = t.mock.method(updater, "run", async () => {
    throw new Error("unexpected host access");
  });
  const result = await diagnostics.inspect(
    { user: { role: "admin" }, query: { at: String(Math.floor(Date.now() / 1000)) } },
    id
  );
  assert.equal(result.host, "primary");
  assert.equal(result.items.length, 0);
  assert.equal(result.coverage.docker, "missing");
  assert.equal(result.coverage.proxy, "missing");
  assert.equal(read.mock.calls.length, 1);
  assert.equal(run.mock.calls.length, 0);
});

const watch = require("../../services/dockerIncidents");
const watchedHost = "host-1";
const fingerprint = require("../../services/incidents").fingerprint;
const container = {
  containerId: id,
  project: "stack",
  service: "app",
  group: "external",
  state: "running",
  health: "healthy",
  failingStreak: 0
};
function reading({
  targets = [container],
  events = [],
  host = watchedHost,
  manual = [],
  state = {},
  catalog = {}
} = {}) {
  const snapshot = {
    status: "online",
    collectedAt: new Date(center * 1000).toISOString(),
    host,
    containers: targets,
    total: targets.length,
    hasMore: false,
    ...catalog
  };
  const signals = { host, now: center, eventAt: center - 15, events, gap: false, limited: false, ...state };
  return watch.frame(host, snapshot, signals, new Set(manual), center);
}
const event = (action, time = 1, exit = null) => [(center - time) * 1000, id, action, exit, "stack", "app"];
const issues = spec => [...reading(spec).issues.values()];

test("Ten OOM records share one incident for a service and distinguish hosts, projects and replacement IDs", () => {
  const events = Array.from({ length: 10 }, (_, i) => event("oom", i * 2));
  const first = issues({ events: [...events, event("die", 2, 137)] });
  assert.equal(first.length, 1);
  assert.equal(first[0].docker.count, 10);
  assert.equal(first[0].message, "docker_watch.oom");
  assert.equal(first[0].alert, true);
  assert.notEqual(fingerprint(first[0]), fingerprint(issues({ host: "host-2", events })[0]));
  const key = "b".repeat(64);
  assert.equal(issues({ targets: [{ ...container, containerId: key }], events }).length, 0);
  const replacement = issues({
    targets: [{ ...container, containerId: key }],
    events: [[center * 1000, key, "oom", null, "stack", "app"]]
  });
  assert.equal(fingerprint(replacement[0]), fingerprint(first[0]));
  const another = issues({
    targets: [{ ...container, project: "other" }],
    events: [[center * 1000, id, "oom", null, "other", "app"]]
  });
  assert.notEqual(fingerprint(another[0]), fingerprint(first[0]));
  assert.equal(issues({ events: [event("die", 2, 137)] })[0].message, "docker_watch.exit");
});

test("A missing agent generates only a host incident, gaps cannot close service incidents", () => {
  for (const catalog of [
    { status: "offline" },
    { host: "wrong-host" },
    { collectedAt: null },
    { collectedAt: new Date((center - 100) * 1000).toISOString() }
  ]) {
    const state = reading({ catalog, events: [event("oom")] });
    assert.equal(state.issues.size, 1);
    assert.equal([...state.issues.values()][0].message, "docker_watch.agent");
    assert.equal(state.healthy.size, 0);
  }
  for (const state of [
    { gap: true },
    { limited: true },
    { eventAt: center - 120 },
    { host: "changed" },
    { now: center + 360 }
  ]) {
    const result = reading({ state, events: [event("oom")] });
    assert(!result.healthy.has("docker/stack/app/oom"));
    assert([...result.issues.values()].every(v => v.message === "docker_watch.agent"));
  }
  assert.equal(issues({ events: [event("oom")], catalog: { hasMore: true } }).length, 0);
  assert.equal(issues({ events: [event("oom")], targets: [{ ...container, group: "one-shot" }] }).length, 0);
  assert.equal(issues({ events: [event("oom")], targets: [{ ...container, group: "test" }] }).length, 0);
});

test("Docker incidents exclude maintenance, acknowledged stops and dashboard operations", () => {
  const history = [{ finishedAt: new Date((center - 240) * 1000).toISOString() }];
  assert.equal(watch.maintenance({ history }, center), true);
  assert.equal(watch.maintenance({ history: [], state: { status: "running" } }, center), true);
  assert.equal(watch.maintenance(null, center), true);
  assert.equal(watch.maintenance({ history: [] }, center), false);
  const events = [event("restart", 4), event("restart", 8), event("restart", 15)];
  assert.equal(issues({ events: [...events, event("stop")] }).length, 0);
  assert.equal(issues({ events, manual: [id] }).length, 0);
  assert.equal(issues({ events })[0].message, "docker_watch.restarts");
  const crashes = [20, 40, 60].flatMap(s => [event("die", s + 1, 1), event("start", s)]);
  assert(issues({ events: crashes }).some(x => x.message === "docker_watch.restarts"));
  assert.equal(issues({ events: [event("die", 50, 0)] }).length, 0);
});

test("Docker incidents notify only on change, respect human status and open a fresh episode after recovery", () => {
  const unhealthy = n => reading({ targets: [{ ...container, health: "unhealthy", failingStreak: n }] });
  const plan = (view, rows = []) => watch.transitions(watchedHost, view, rows, fingerprint);
  assert.equal(plan(unhealthy(1)).length, 0);
  const first = plan(unhealthy(2));
  assert.equal(first[0].type, "capture");
  const row = {
    _id: 1,
    status: "open",
    severity: "warning",
    fingerprint: fingerprint(first[0].value),
    lastSeenAt: new Date((center - 60) * 1000)
  };
  assert.equal(plan(unhealthy(3), [row]).length, 0);
  assert.equal(plan(unhealthy(5), [row])[0].value.alert, true);
  assert.equal(plan(unhealthy(6), [{ ...row, severity: "critical" }]).length, 0);
  assert.equal(plan(unhealthy(2), [{ ...row, severity: "critical" }])[0].value.alert, false);
  assert.equal(plan(reading(), [row])[0].type, "resolve");
  const second = { ...container, containerId: "b".repeat(64), health: "starting" };
  assert.equal(plan(reading({ targets: [container, second] }), [row]).length, 0);
  for (const item of [
    { ...row, status: "ignored" },
    { ...row, status: "investigating" },
    { ...row, _trash: {} }
  ]) {
    assert.equal(plan(reading(), [item]).length, 0);
    assert.equal(plan(unhealthy(5), [item]).length, 0);
  }
  const resolved = { ...row, status: "resolved", resolvedAt: new Date((center - 10) * 1000) };
  assert.equal(plan(unhealthy(2), [resolved])[0].type, "capture");
  resolved.resolvedAt = new Date((center + 1) * 1000);
  assert.equal(plan(unhealthy(2), [resolved]).length, 0);
});

test("Docker signal batch has a fixed command and disabled or invalid host does no work", async () => {
  assert(updater.allowed("docker-signals"));
  for (const command of ["docker-signals extra", "docker-signals host-1", "docker-signals; id"])
    assert(!updater.allowed(command));
  await watch.tick("", () => true);
  await watch.tick("invalid host", () => true);
  await watch.tick(watchedHost, () => false);
});

test("A monitor write cannot undo an admin decision or retry a concurrent insert", async t => {
  const incidents = require("../../services/incidents");
  const Incident = require("../../models/Incident");
  const [payload] = issues({ events: [event("oom")] });
  const observed = {
    _id: new Incident.base.Types.ObjectId(),
    status: "open",
    fingerprint: fingerprint(payload),
    lastSeenAt: new Date()
  };
  const update = t.mock.method(Incident, "findOneAndUpdate", async (filter, patch, options) => {
    assert.equal(filter.fingerprint, observed.fingerprint);
    assert(!patch.$unset);
    if (options.upsert) {
      assert(filter._id);
      throw Object.assign(Error("concurrent"), { code: 11000 });
    }
    assert.equal(String(filter._id), String(observed._id));
    assert.equal(filter.lastSeenAt, observed.lastSeenAt);
    assert.deepEqual(filter._trash, { $exists: false });
    assert.equal(filter.status, "open");
    return null;
  });
  assert.equal(await incidents.capture(payload, { observed }), null);
  assert.equal(await incidents.capture(payload, { observed: null }), null);
  assert.equal(await incidents.capture(payload, { observed: { ...observed, status: "ignored" } }), null);
  assert.equal(update.mock.calls.length, 2);
});

test("Two workers sharing a Docker minute see one inventory read and one capture, and revocation stops the next read", async t => {
  const Lock = require("../../models/OperationLock");
  const Slot = require("../../models/OperationsAlertSlot");
  const incidents = require("../../services/incidents");
  const Inventory = require("../../services/dockerInventory");
  const query = value => ({
    select() {
      return this;
    },
    limit() {
      return this;
    },
    lean() {
      return this;
    },
    maxTimeMS: async () => value
  });
  let owner,
    saved = false;
  t.mock.method(Lock, "findOneAndUpdate", async (filter, update) => {
    assert.equal(filter._id, "docker-watch:host-1");
    if (owner) throw Object.assign(Error("busy"), { code: 11000 });
    owner = update.$set.owner;
  });
  t.mock.method(Lock, "deleteOne", async filter => {
    assert.equal(filter.owner, owner);
    owner = null;
  });
  t.mock.method(Slot, "exists", () => query(saved));
  t.mock.method(Slot, "create", async slot => {
    assert.match(slot._id, /^docker-watch:host-1:\d+$/);
    saved = true;
  });
  t.mock.method(require("../../models/Incident"), "find", () => query([]));
  t.mock.method(require("../../models/DockerOperation"), "find", () => query([]));
  const inventory = t.mock.method(Inventory, "snapshot", async () => ({
    status: "online",
    host: watchedHost,
    containers: [container],
    total: 1,
    hasMore: false,
    collectedAt: new Date().toISOString()
  }));
  const run = t.mock.method(updater, "run", async cmd => {
    if (cmd === "history") return { history: [] };
    assert.equal(cmd, "docker-signals");
    const now = Math.floor(Date.now() / 1000);
    return {
      host: watchedHost,
      now,
      eventAt: now - 15,
      events: [[(now - 20) * 1000, id, "oom", null, "stack", "app"]],
      gap: false,
      limited: false
    };
  });
  const capture = t.mock.method(incidents, "capture", async (record, options) => {
    assert.equal(record.message, "docker_watch.oom");
    assert.equal(options.observed, null);
  });
  const results = await Promise.allSettled([watch.tick(watchedHost, () => true), watch.tick(watchedHost, () => true)]);
  assert.equal(results.filter(x => x.status === "fulfilled").length, 1);
  assert.equal(results.find(x => x.status === "rejected").reason.code, "operation_lock_busy");
  assert(saved);
  await watch.tick(watchedHost, () => true);
  assert.equal(inventory.mock.calls.length, 1);
  assert.equal(capture.mock.calls.length, 1);
  assert.equal(owner, null);
  saved = false;
  let active = true;
  inventory.mock.mockImplementationOnce(async () => {
    active = false;
    return { status: "online", host: watchedHost };
  });
  await watch.tick(watchedHost, () => active);
  assert.equal(run.mock.calls.length, 2);
  assert.equal(capture.mock.calls.length, 1);
  assert(!saved);
});
test("Incident summary only displays the Compose path and localized reason", () => {
  const { incidentSummary } = require("../../services/incidentSummary");
  const t = key => ({ "docker_watch.oom": "OOM" })[key];
  assert.equal(incidentSummary("docker_watch.oom", { path: "docker/alpha/api" }, t), "OOM · alpha/api");
  assert.equal(
    incidentSummary("docker_watch.oom", { path: "docker/alpha/api?token=secret", lines: ["private"] }, t),
    "OOM"
  );
  assert.equal(incidentSummary("docker_watch.oom", { path: "/private?token=secret" }, t).includes("secret"), false);
});
test("Stale measurements, missing events and intended stops never prove recovery", () => {
  const stale = reading({ state: { now: center - 50, eventAt: center - 120 } });
  assert.equal(stale.healthy.size, 0);
  assert.equal(stale.issues.size, 1);
  assert.equal(reading({ state: { gap: true } }).healthy.size, 0);
  assert.equal(reading({ catalog: { hasMore: true } }).healthy.size, 0);
  assert.equal(
    issues({
      targets: [{ ...container, state: "exited", health: "unhealthy", failingStreak: 8 }],
      events: [event("stop")]
    }).length,
    0
  );
});
