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
