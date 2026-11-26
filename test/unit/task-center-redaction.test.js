const test = require("node:test");
const assert = require("node:assert/strict");
const redaction = require("../../services/tasks/redaction");

test("task metadata redacts secret-like keys and unsafe values before persistence", () => {
  const safe = redaction.sanitizeMetadata({
    backupId: "bk-1",
    accessToken: "ghp_SYNTHETIC_SECRET",
    count: 3,
    summary: "Authorization: Bearer SYNTHETIC_SECRET",
    details: "Authorization=OPAQUE_SYNTHETIC_SECRET",
    nested: { password: "secret", ok: true },
    constructor: "prototype-pollution",
    "unsafe key": "drop"
  });
  assert.deepEqual(safe, {
    backupId: "bk-1",
    count: 3,
    summary: "Authorization: Bearer [REDACTED]",
    details: "Authorization=[REDACTED]"
  });
  assert.equal(JSON.stringify(safe).includes("SYNTHETIC_SECRET"), false);
});

test("serializer is allowlisted and never exposes lease fencing tokens", () => {
  const serialized = redaction.serializeTask({
    _id: "task-id",
    kind: "backup",
    title: "Create backup",
    status: "running",
    progress: 80,
    progressMode: "indeterminate",
    runToken: "SYNTHETIC_RUN_TOKEN",
    leaseUntil: new Date(),
    workerId: "worker-1",
    metadata: { password: "SYNTHETIC_PASSWORD", backupId: "bk-1" },
    requestBody: { data: "private" },
    actor: { _id: "u1", name: "Admin", email: "admin@example.test" }
  });
  const json = JSON.stringify(serialized);
  assert.equal(serialized.progress, null);
  assert.equal(serialized.progressMode, "indeterminate");
  assert.equal(json.includes("SYNTHETIC_RUN_TOKEN"), false);
  assert.equal(json.includes("SYNTHETIC_PASSWORD"), false);
  assert.equal(json.includes("requestBody"), false);
  assert.equal(json.includes("workerId"), false);
});

test("text removes ANSI/control data, redacts credential formats and bounds output", () => {
  assert.equal(redaction.safeText("ok\u001b[31m RED\u001b[0m\u0007"), "ok RED");
  assert.equal(redaction.safeText("API key=SYNTHETIC_API_KEY"), "API key=[REDACTED]");
  const structured = redaction.sanitizeValue({ "access key": "SYNTHETIC_ACCESS_KEY" });
  assert.equal(structured["access key"], "[REDACTED]");
  const privateKey =
    "-----BEGIN OPENSSH PRIVATE KEY-----\nSYNTHETIC_PRIVATE_KEY_MATERIAL\n-----END OPENSSH PRIVATE KEY-----";
  const token = "ghp_SYNTHETICTOKEN1234567890ABCDEF";
  const safe = redaction.safeText(privateKey + " " + token);
  assert.equal(safe.includes("SYNTHETIC_PRIVATE_KEY_MATERIAL"), false);
  assert.equal(safe.includes(token), false);
  assert.ok(redaction.safeText("x".repeat(2000)).length < 1300);
});
