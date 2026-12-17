const test = require("node:test");
const assert = require("node:assert/strict");
const health = require("../../services/systemHealth");
const email = require("../../services/email");
const disasterRecovery = require("../../services/disasterRecovery");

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

test("SMTP checks are explicit, shared, redact credentials and reset after settings change", async t => {
  // Simulate the offline recovery service without waiting for MongoDB on every snapshot.
  t.mock.method(disasterRecovery, "status", async () => {
    throw new Error("Recovery database offline");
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
