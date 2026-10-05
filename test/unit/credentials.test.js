const test = require("node:test");
const assert = require("node:assert/strict");
const providers = require("../../services/credentialProviders");
const config = require("../../services/config");
const permissions = require("../../services/permissionEngine");
const audit = require("../../services/auditSanitizer");
const logger = require("../../services/logger");

test("credential encryption retains legacy reads, avoids double encryption and fails closed with missing/wrong master", () => {
  const old = process.env.TOTP_ENCRYPTION_KEY;
  try {
    process.env.TOTP_ENCRYPTION_KEY = "a".repeat(64);
    const payload = providers.encode("synthetic-credential-fixture");
    assert.match(payload, /^v1\./);
    assert.equal(providers.decode(payload), "synthetic-credential-fixture");
    assert.equal(providers.encode(payload), payload);
    assert.equal(providers.decode("legacy-fixture"), "legacy-fixture");
    assert.equal(providers.encode(""), "");
    process.env.TOTP_ENCRYPTION_KEY = "b".repeat(64);
    assert.throws(
      () => providers.decode(payload),
      error => error.i18nKey === "credentials.unavailable"
    );
    delete process.env.TOTP_ENCRYPTION_KEY;
    assert.equal(providers.encryptionReady(), false);
    assert.throws(
      () => providers.encode("fixture"),
      error => error.i18nKey === "credentials.unavailable"
    );
    assert.throws(
      () => providers.decode("v1.invalid.fixture.fixture"),
      error => error.i18nKey === "credentials.unavailable"
    );
  } finally {
    if (old === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
    else process.env.TOTP_ENCRYPTION_KEY = old;
  }
});
test("credential permissions are independent and backup access keys are masked in config/audit/logs", () => {
  const reader = { role: "user", permissions: { admin: ["secrets.read"] } };
  const writer = { role: "user", permissions: { admin: ["secrets.write"] } };
  assert.equal(permissions.can(reader, "secrets.write"), false);
  assert.equal(permissions.can(writer, "secrets.read"), true);
  for (const [method, grant] of [
    ["GET", "secrets.read"],
    ["PATCH", "secrets.write"],
    ["POST", "secrets.write"]
  ])
    assert.equal(permissions.forRequest({ originalUrl: "/api/admin/core/credentials/key/validate", method }), grant);
  assert.equal(config.isSensitiveKey("backup_s3_access_key"), true);
  assert.equal(config.maskConfig({ key: "backup_s3_access_key", value: "access-fixture" }).value, "");
  assert.equal(audit.sanitize({ key: "backup_s3_access_key", value: "access-fixture" }).value, "[REDACTED]");
  assert.equal(audit.sanitize({ accessKey: "access-fixture" }).accessKey, "[REDACTED]");
  assert.equal(logger.clean({ accessKey: "access-fixture" }).accessKey, "[redacted]");
});
