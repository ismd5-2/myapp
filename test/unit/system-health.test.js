const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const health = require("../../services/systemHealth");
const email = require("../../services/email");
const disasterRecovery = require("../../services/disasterRecovery");
const backup = require("../../services/backup");
const catalog = require("../../services/backupCatalog");
const config = require("../../services/config");

test("disk health uses 70/80/90 used-space alert boundaries", () => {
  assert.equal(health.diskStatus(100, 31), "up");
  assert.equal(health.diskLevel(100, 31), "normal");
  assert.equal(health.diskStatus(100, 30), "warning");
  assert.equal(health.diskLevel(100, 30), "notice");
  assert.equal(health.diskLevel(100, 20), "warning");
  assert.equal(health.diskStatus(100, 10), "down");
  assert.equal(health.diskLevel(100, 10), "critical");
  assert.equal(health.diskStatus(0, 0), "unknown");
  assert.equal(health.diskStatus(100, -1), "unknown");
});
test("CPU and RAM resource helpers use explicit utilization boundaries", () => {
  assert.equal(health.resourceLevel(69.9), "normal");
  assert.equal(health.resourceLevel(70), "notice");
  assert.equal(health.resourceLevel(85), "warning");
  assert.equal(health.resourceLevel(95), "critical");
  assert.equal(health.resourceLevel(-1), "unknown");
  assert.equal(health.cpuUsagePercent({ idle: 700, total: 1000 }, { idle: 750, total: 1200 }), 75);
  assert.equal(health.cpuUsagePercent({ idle: 100, total: 100 }, { idle: 100, total: 100 }), null);

  const mem = health.parseMeminfo(
    "MemTotal:        2048000 kB\nMemAvailable:    1024000 kB\nSwapTotal:       1024000 kB\nSwapFree:         256000 kB\n"
  );
  assert.equal(mem.MemTotal, 2048000 * 1024);
  assert.equal(mem.MemAvailable, 1024000 * 1024);
  assert.equal(mem.SwapTotal, 1024000 * 1024);
  assert.equal(mem.SwapFree, 256000 * 1024);
});

test("overview and forced health refresh only read the latest metadata, never backup contents", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "health-summary-"));
  const previous = backup.BACKUP_ROOT;
  backup.BACKUP_ROOT = root;
  t.after(async () => {
    health.stop();
    backup.BACKUP_ROOT = previous;
    await fs.rm(root, { recursive: true, force: true });
  });
  const old = "2026-12-19T12-00-00-000Z-000001";
  const id = "2026-12-21T12-00-00-000Z-000002";
  const now = new Date().toISOString();
  const drill = {
    checkedAt: now,
    status: "success",
    success: true,
    evidenceVersion: 2,
    scope: "isolated-data-files-credentials",
    recoveryReady: true,
    error: "private diagnostic"
  };
  const get = config.get;
  t.mock.method(config, "get", (key, fallback) => (key === "dr_last_drill" ? drill : get(key, fallback)));
  for (const name of [id, old, ".control", ".capture-private", "invalid"]) await fs.mkdir(path.join(root, name));
  const file = path.join(root, id, "backup.json");
  const manifest = path.join(root, id, "recovery.json");
  const heartbeat = path.join(root, ".control", "host.json");
  await fs.writeFile(file, JSON.stringify({ id, createdAt: now }));
  await fs.writeFile(manifest, JSON.stringify({ backupId: id }));
  await fs.writeFile(heartbeat, JSON.stringify({ at: now }));
  const forbidden = [
    t.mock.method(disasterRecovery, "status", async () => assert.fail("deep DR status")),
    ...["list", "page", "inspect", "inspectDirectory", "checksumFile"].map(name =>
      t.mock.method(backup, name, async () => assert.fail(name))
    )
  ];
  const reads = t.mock.method(fs, "readFile");
  health.stop();
  const overview = require("../../services/adminOperations").definitions.health;
  const [first, concurrent] = await Promise.all([overview.read(), health.refresh()]);
  assert.equal(first, concurrent);
  assert.equal(first.recovery.backupCount, 2);
  assert.equal(first.recovery.lastBackupAt, now);
  assert.equal(first.recovery.lastDrillAt, now);
  assert.equal(first.recovery.drillFresh, true);
  assert.equal(first.recovery.status, "up");
  assert.ok(!JSON.stringify(first.recovery).includes("private diagnostic"));
  assert.equal(reads.mock.calls.filter(c => c.arguments[0] === file).length, 1);
  assert.equal(reads.mock.calls.filter(c => c.arguments[0] === manifest).length, 1);
  drill.scope = "incomplete";
  assert.equal((await health.refresh()).recovery.drillFresh, false);
  drill.scope = "isolated-data-files-credentials";
  drill.status = "failed";
  const failed = (await health.refresh()).recovery;
  assert.equal(failed.lastDrillAt, now);
  assert.equal(failed.drillFresh, false);
  assert.equal(failed.status, "stale");
  drill.status = "success";
  const future = new Date(Date.now() + 3600000).toISOString();
  for (const at of ["invalid", future, new Date(Date.now() - 25 * 3600000).toISOString()]) {
    drill.checkedAt = at;
    assert.equal((await health.refresh()).recovery.drillFresh, false);
  }
  drill.checkedAt = now;
  for (const createdAt of [undefined, future, new Date(Date.now() - 169 * 3600000).toISOString()]) {
    await fs.writeFile(file, JSON.stringify({ id, createdAt }));
    assert.equal((await health.refresh()).recovery.status, "stale");
  }
  await fs.writeFile(file, JSON.stringify({ id, createdAt: now }));
  await fs.writeFile(heartbeat, JSON.stringify({ at: new Date(Date.now() - 180000).toISOString() }));
  const stale = (await health.refresh()).recovery;
  assert.equal(stale.coordinator, "stale");
  assert.equal(stale.status, "stale");
  await fs.writeFile(heartbeat, "{");
  assert.equal((await health.refresh()).recovery.status, "down");
  for (const mock of forbidden) assert.equal(mock.mock.callCount(), 0);
  for (const {
    arguments: [name]
  } of reads.mock.calls) {
    if (String(name).startsWith(root)) assert.ok([file, manifest, heartbeat].includes(name), name);
  }
});

test("missing backup root stays empty on read-only health checks", async t => {
  t.after(() => health.stop());
  t.mock.method(catalog, "entries", async () => {
    throw Object.assign(new Error("missing"), { code: "ENOENT" });
  });
  const { recovery } = await health.refresh();
  assert.equal(recovery.backupCount, 0);
  assert.equal(recovery.lastBackupAt, null);
  assert.notEqual(recovery.status, "up");
});

test("SMTP checks are explicit, shared, redact credentials and reset after settings change", async t => {
  t.mock.method(catalog, "entries", async () => {
    throw new Error("Recovery catalog offline");
  });
  const settings = {
    host: "smtp.example.invalid",
    port: 587,
    from: "test@example.invalid",
    username: "private-user",
    password: "private-password",
    secure: false
  };
  t.mock.method(email, "smtpSettings", () => ({ ...settings }));
  const started = Promise.withResolvers();
  const verification = Promise.withResolvers();
  const verify = t.mock.method(email, "verify", () => {
    started.resolve();
    return verification.promise;
  });
  try {
    let data = await health.snapshot({ force: true });
    assert.equal(data.recovery.reason, "recovery_check_failed");
    assert.equal(data.smtp.status, "unchecked");
    assert.equal(verify.mock.callCount(), 0);
    const first = health.checkSmtp();
    await started.promise;
    const second = health.checkSmtp();
    verification.resolve(true);
    const results = await Promise.all([first, second]);
    assert.equal(verify.mock.callCount(), 1);
    for (const result of results) {
      assert.equal(result.smtp.status, "up");
      assert.doesNotMatch(JSON.stringify(result), /private-user|private-password|smtp.example.invalid|fingerprint/);
    }
    settings.password = "changed";
    data = await health.snapshot({ force: true });
    assert.equal(data.smtp.status, "unchecked");
    health.stop();
    t.mock.method(email, "verify", async () => {
      throw Object.assign(new Error("private-password"), { code: "EAUTH" });
    });
    data = await health.checkSmtp();
    assert.equal(data.smtp.status, "down");
    assert.equal(data.smtp.reason, "authentication_failed");
    assert.doesNotMatch(JSON.stringify(data), /private-password/);
  } finally {
    health.stop();
  }
});
test("health subscription refuses non-admin viewers", async () => {
  await assert.rejects(health.subscribe({ data: { role: "user", userId: "test" } }), { statusCode: 403 });
});
