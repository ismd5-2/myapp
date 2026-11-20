"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const svc = require("../../services/dockerObserve");
const updater = require("../../services/systemUpdates");
const perms = require("../../services/permissionEngine");
const ID = "a".repeat(64);
const { phpAvailable, skipMessage } = require("../helpers/php");

test("D2 fixed commands never allow shell, cross-host values or arbitrary flags", () => {
  assert(updater.allowed("docker-detail " + ID));
  assert(updater.allowed("docker-logs " + ID + " 100 0"));
  for (const unsafe of [
    "docker-detail a",
    "docker-detail " + ID + ";ls",
    "docker-logs " + ID + " 999 0",
    "docker-logs " + ID + " 100 -1",
    "docker-logs " + ID + " --since 0",
    "docker restart " + ID
  ])
    assert.equal(updater.allowed(unsafe), false);
  assert.throws(
    () => svc.target(ID + " x"),
    error => error.statusCode === 400
  );
  assert.throws(
    () => svc.tail("100; sh"),
    error => error.statusCode === 400
  );
  assert(perms.grants().includes("docker.logs"));
});

test(
  "D2 PHP fixture parses docker stats metrics in correct units and source",
  { skip: !phpAvailable && skipMessage },
  () => {
    const fixture = path.join(__dirname, "../fixtures/docker-observe-fixture.php");
    const detail = JSON.parse(execFileSync("php", [fixture], { encoding: "utf8" }));
    assert.equal(detail.containerId, ID);
    assert.equal(detail.cpuPercent, 2.5);
    assert.equal(detail.memoryBytes, 10485760);
    assert.equal(detail.memoryLimitBytes, 1073741824);
    assert.equal(detail.restartCount, 3);
    assert.equal(detail.imageId, "sha256:" + "b".repeat(64));
    assert.equal(detail.metricsSource, "docker stats --no-stream");
    assert.match(detail.collectedAt, /^\d{4}-/);
    assert.doesNotMatch(JSON.stringify(detail), /Env|Mounts|password/);
  }
);

test("D2 raw logs escape ANSI/control and redact known credentials, without HTML interpretation", () => {
  const raw =
    "\u001b[31mERROR\u001b[0m password=shh Bearer aaaaBBBB1234 cookie:private <script>alert(1)</script>\u0000";
  const value = svc.safe(raw);
  assert.doesNotMatch(value, /\u001b|\u0000|shh|aaaaBBBB1234|private/);
  assert.match(value, /\[REDACTED\]/);
  assert.match(value, /<script>/); // remains plain text, never interpreted as HTML
  const entries = svc.entries(["2026-10-15T01:01:01.123456789Z " + raw]);
  assert.equal(entries[0].timestamp, "2026-10-15T01:01:01.123456789Z");
  assert.match(entries[0].text, /<script>/);
  assert.throws(() => svc.entries(Array(501).fill("x")));
});

test("D2 log cursor deduplicates inclusive same-second polling and preserves repeated identical entries", () => {
  const watch = { second: 0, counts: new Map() };
  const stamp = "2026-10-15T01:01:01.100Z";
  const rows = {
    status: "online",
    truncated: false,
    lines: [
      { timestamp: stamp, text: "a" },
      { timestamp: stamp, text: "a" }
    ]
  };
  assert.equal(svc.consume(watch, rows).lines.length, 2);
  assert.equal(svc.consume(watch, rows).lines.length, 0);
  assert.equal(
    svc.consume(watch, { ...rows, lines: [...rows.lines, { timestamp: stamp, text: "a" }] }).lines.length,
    1
  );
  assert.equal(
    svc.consume(watch, { ...rows, lines: [{ timestamp: "2026-10-15T01:01:02.100Z", text: "next" }] }).lines.length,
    1
  );
});

test("Docker D2 API privileges enforced for details and logs including download", async () => {
  const forbidden = { user: { role: "user", permissions: { admin: ["docker.read", "docker.logs"] } } };
  await assert.rejects(svc.detail(forbidden, ID), e => e.statusCode === 403);
  await assert.rejects(svc.logs(forbidden, ID, 50), e => e.statusCode === 403);
  const user = { role: "admin" };
  await assert.rejects(svc.detail({ user }, "b"), e => e.statusCode === 400);
  await assert.rejects(svc.logs({ user }, ID, "999"), e => e.statusCode === 400);
  assert.equal(typeof svc.download, "function");
});

test("D2 frontend uses shared socket, cleanup, bounded textContent and no write verbs", () => {
  const ui = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin-docker-detail.js"), "utf8");
  const server = fs.readFileSync(path.join(__dirname, "../../services/realtime.js"), "utf8");
  const host = fs.readFileSync(path.join(__dirname, "../../scripts/docker-observe.php"), "utf8");
  assert.match(ui, /\.textContent\s*=/);
  assert.doesNotMatch(ui, /innerHTML|setInterval|docker\s+(?:restart|stop|start|build)/);
  assert.match(ui, /socket\?\.off\("system:docker-log"/);
  assert.match(ui, /system:docker-log-watch/);
  assert.match(server, /canAdmin\("docker\.logs"\)/);
  assert.match(host, /\['timeout', '9', 'docker', 'logs'/);
  assert.match(host, /strlen\(\$out\) > 96000/);
  assert.doesNotMatch(host, /'docker', '(?:restart|stop|start|rm|build)'/);
});

test(
  "D2 log host reads bounded timestamped stdout/stderr through fake Docker, not production",
  { skip: !phpAvailable && skipMessage },
  () => {
    const fs = require("node:fs");
    const os = require("node:os");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quangit-d2-docker-"));
    const bin = path.join(dir, "docker");
    try {
      fs.writeFileSync(
        bin,
        [
          "#!/bin/sh",
          'if [ "$1" != "logs" ]; then exit 3; fi',
          'printf "2026-10-15T00:00:00.123Z password=example\\n"',
          'printf "2026-10-15T00:00:01.123Z <script>blocked</script>\\n" >&2',
          ""
        ].join("\n"),
        { mode: 0o755 }
      );
      const fixture = path.join(__dirname, "../fixtures/docker-observe-logs-fixture.php");
      const raw = execFileSync("php", [fixture], {
        encoding: "utf8",
        env: { ...process.env, PATH: dir + ":" + process.env.PATH }
      });
      const result = JSON.parse(raw);
      assert.equal(result.status, "online");
      assert.equal(result.containerId, ID);
      assert.equal(result.lines.length, 2);
      assert.equal(result.truncated, false);
      const displayed = svc.entries(result.lines);
      assert(displayed.some(line => line.text.includes("[REDACTED]")));
      assert(displayed.some(line => line.text.includes("<script>")));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
