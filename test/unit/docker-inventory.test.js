"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const updater = require("../../services/systemUpdates");
const permissions = require("../../services/permissionEngine");
const service = require("../../services/dockerInventory");

test("host agent has fixed read-only command with 100-item pagination; >30 containers are visible", () => {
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
});

test("read permission required, including socket watch", async () => {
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

test("UI uses text-only rendering, shared socket and lifecycle cleanup; D1 has no write actions", () => {
  const fs = require("node:fs");
  const frontend = fs.readFileSync(path.join(__dirname, "../../public/js/admin-docker.js"), "utf8");
  assert.match(frontend, /textContent\s*=/);
  assert.doesNotMatch(frontend, /\.innerHTML\s*=/);
  assert.match(frontend, /App\.infiniteTable/);
  assert.match(frontend, /system:docker-inventory-watch/);
  assert.match(frontend, /socket\?\.off\("system:docker-inventory"/);
  assert.doesNotMatch(frontend, /docker\s+(?:start|stop|restart|build|rm)|method:\s*"(?:POST|PATCH|DELETE)"/);
  const router = fs.readFileSync(path.join(__dirname, "../../routers/dockerInventory.js"), "utf8");
  assert.match(router, /router\.use\(auth, admin\)/);
  assert.match(router, /router\.get\("\/inventory"/);
});
