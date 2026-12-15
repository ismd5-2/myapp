"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const updater = require("../../services/systemUpdates");
const permissions = require("../../services/permissionEngine");
const service = require("../../services/dockerInventory");
const { phpAvailable, skipMessage } = require("../helpers/php");

test(
  "host agent has fixed read-only command with 100-item pagination; >30 containers are visible",
  { skip: !phpAvailable && skipMessage },
  () => {
    const fixture = path.join(__dirname, "../fixtures/docker-inventory-fixture.php");
    const run = offset => JSON.parse(execFileSync("php", [fixture, String(offset)], { encoding: "utf8" }));
    const first = run(0);
    const next = run(100);
    assert.equal(first.status, "online");
    assert.equal(first.total, 135);
    assert.equal(first.containers.length, 100);
    assert.equal(first.nextOffset, 100);
    assert.equal(next.containers.length, 35);
    assert.equal(next.nextOffset, null);
    assert.equal(first.containers[0].health, "healthy");
    assert.equal(first.containers[1].health, "unknown");
    assert.equal(first.containers[1].state, "exited");
    assert.equal(first.containers[1].exitCode, 0);
    assert.equal(first.containers[1].group, "one-shot");
    assert.equal(first.containers[2].group, "test");
    assert.equal(first.containers[0].project, "quangitpro");
    assert.equal(first.containers[0].service, "app");
    assert.equal(first.containers[0].uptimeSeconds >= 3500, true);
    assert.doesNotMatch(JSON.stringify(first), /SECRET_NOT_FOR_UI|Env|Mounts|private/);
    for (const command of ["docker-inventory 0", "docker-inventory 100"]) assert(updater.allowed(command));
    for (const command of [
      "docker-inventory -1",
      "docker-inventory 0; docker rm -f app",
      "docker restart app",
      "docker-inventory"
    ]) {
      assert.equal(updater.allowed(command), false);
    }
  }
);

test("read permission required, including socket watch", { skip: !phpAvailable && skipMessage }, async () => {
  await assert.rejects(service.list({ user: { role: "user" } }), error => error.statusCode === 403);
  await assert.rejects(
    service.subscribe({
      connected: true,
      data: { role: "user", userId: "1", expiresAt: Date.now() + 60000, user: { role: "user" } }
    }),
    error => error.statusCode === 403
  );
  assert(permissions.grants().includes("docker.read"));
});

test("inventory joins all host pages; connection loss must clear snapshot", async t => {
  let online = true;
  t.mock.method(updater, "available", async () => online);
  t.mock.method(updater, "run", async command => {
    const offset = Number(command.split(" ")[1]);
    return {
      status: "online",
      host: "fixture-host",
      collectedAt: "2026-10-15T00:00:00Z",
      offset,
      total: 135,
      containers: Array.from({ length: offset === 0 ? 100 : 35 }, (_, i) => ({
        containerId: String(offset + i),
        name: "container-" + (offset + i),
        state: "running",
        health: "unknown"
      })),
      nextOffset: offset === 0 ? 100 : null
    };
  });
  const result = await service.list({ user: { role: "admin" } });
  assert.equal(result.containers.length, 135);
  assert.equal(result.hasMore, false);
  online = false;
  const lost = await service.list({ user: { role: "admin" } });
  assert.equal(lost.status, "offline");
  assert.equal(lost.containers.length, 0);
  assert.equal(lost.collectedAt, null);
  service.close();
});

test(
  "UI uses text-only rendering, shared socket and lifecycle cleanup; D1 has no write actions",
  { skip: !phpAvailable && skipMessage },
  () => {
    const fs = require("node:fs");
    const frontend = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin-docker.js"), "utf8");
    assert.match(frontend, /textContent\s*=/);
    assert.doesNotMatch(frontend, /\.innerHTML\s*=/);
    assert.match(frontend, /App\.ui\.dataTable/);
    assert.doesNotMatch(frontend, /App\.infiniteTable/);
    assert.match(frontend, /"summary"/);
    assert.match(frontend, /system:docker-inventory-watch/);
    assert.match(frontend, /socket\?\.off\("system:docker-inventory"/);
    assert.doesNotMatch(frontend, /docker\s+(?:start|stop|restart|build|rm)|method:\s*"(?:POST|PATCH|DELETE)"/);
    const router = fs.readFileSync(path.join(__dirname, "../../routers/dockerInventory.js"), "utf8");
    assert.match(router, /router\.use\(auth, admin\)/);
    assert.match(router, /router\.get\("\/inventory"/);
  }
);

test("UI3 Docker inventory cursor pagination and summary-only socket keep legacy snapshots", async t => {
  t.mock.method(updater, "available", async () => true);
  t.mock.method(updater, "run", async command => {
    assert.equal(command, "docker-inventory 0");
    return {
      status: "online",
      host: "fixture",
      collectedAt: "2026-10-23T00:00:00Z",
      offset: 0,
      total: 27,
      nextOffset: null,
      containers: Array.from({ length: 27 }, (_, i) => ({
        containerId: String(i + 1).padStart(24, "0"),
        name: "ui3-container-" + i,
        project: i < 20 ? "project-a" : "project-b",
        service: "worker",
        image: "test",
        state: i % 2 ? "exited" : "running"
      }))
    };
  });
  const user = { role: "admin" };
  const legacy = await service.list({ user });
  assert.equal(legacy.containers.length, 27);
  assert.equal(legacy.items, undefined);
  const ids = [];
  let cursor;
  do {
    const page = await service.list({ user, query: { limit: "10", ...(cursor ? { cursor } : {}) } });
    assert.ok(page.items.length <= 10);
    assert.equal(page.containers, undefined);
    assert.equal(page.filteredTotal, 27);
    assert.deepEqual(page.projects, ["project-a", "project-b"]);
    ids.push(...page.items.map(item => item.containerId));
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(ids.length, 27);
  assert.equal(new Set(ids).size, 27);
  const filtered = await service.list({ user, query: { limit: "10", state: "running", project: "project-b" } });
  assert.equal(filtered.filteredTotal, 4);
  assert.ok(filtered.items.every(item => item.state === "running" && item.project === "project-b"));
  await assert.rejects(
    () => service.list({ user, query: { limit: "101" } }),
    error => error.statusCode === 400
  );
  const sent = [];
  const socket = {
    connected: true,
    data: { role: "admin", userId: "ui3", expiresAt: Date.now() + 60000, user },
    emit: (name, data) => sent.push({ name, data })
  };
  const summary = await service.subscribe(socket, true);
  assert.equal(summary.containers, undefined);
  assert.equal(summary.total, 27);
  assert.deepEqual(summary.projects, ["project-a", "project-b"]);
  service.unsubscribe(socket);
  service.close();
});

test("live counts match filters, including one-off exits, and one sample serves ten sessions", async t => {
  const user = { role: "admin" };
  const id = i => String(i).padStart(64, "0");
  const containers = [
    { state: "exited", group: "one-shot", exitCode: 0 },
    { state: "exited", group: "one-shot", exitCode: 1 },
    { state: "exited", exitCode: 0 },
    { state: "running", health: "unhealthy" },
    { state: "running", health: "unknown" },
    { state: "restarting" },
    { state: "created" }
  ].map((item, i) => ({ ...item, containerId: id(i), project: i < 3 ? "a" : "b", name: "task-" + i }));
  t.mock.method(updater, "available", async () => true);
  const run = t.mock.method(updater, "run", async () => ({
    status: "online",
    host: "demo",
    collectedAt: "2026-12-14T17:00:00Z",
    containers,
    total: containers.length,
    offset: 0,
    nextOffset: null
  }));
  const samples = await Promise.all(Array.from({ length: 10 }, () => service.list({ user })));
  assert.equal(run.mock.callCount(), 1);
  const sample = samples[0];
  const summary = service.summarize(sample);
  assert.deepEqual(summary.counts, { all: 7, running: 2, exited: 3, attention: 4 });
  assert.equal(summary.containers, undefined);
  for (const [state, count] of Object.entries(summary.counts)) {
    const page = await service.page({ state, page: "1", limit: "10" });
    assert.equal(page.items.length, count);
    assert.equal(page.snapshotId, summary.snapshotId);
  }
  const filtered = await service.page({ state: "attention", project: "a", q: "task", track: id(4) + "," + id(9) });
  assert.deepEqual(
    filtered.items.map(row => row.name),
    ["task-1", "task-2"]
  );
  assert.deepEqual(filtered.present, [id(4)]);
  assert.equal(run.mock.callCount(), 1);
  await assert.rejects(service.page({ track: "invalid" }), { statusCode: 400 });
  await assert.rejects(service.page({ state: "unknown-filter" }), { statusCode: 400 });
  assert.ok((await service.snapshot(true)).snapshotId > sample.snapshotId);
  assert.equal(service.summarize(service.offline("unavailable")).counts, null);
  service.close();
});
