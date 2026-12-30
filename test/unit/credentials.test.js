const test = require("node:test");
const assert = require("node:assert/strict");
const providers = require("../../services/credentialProviders");
const config = require("../../services/config");
const permissions = require("../../services/permissionEngine");
const audit = require("../../services/auditSanitizer");
const logger = require("../../services/logger");
const credentials = require("../../services/credentials");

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

test("credential inventory counts all rows before combining filters and paging without exposing values", async t => {
  const req = { user: { role: "user", permissions: { admin: ["secrets.write"] } } };
  const stored = [
    { key: "smtp_password", value: "private-fixture" },
    { key: "storage_active_target", value: { accessKey: "v1.mock.first", secretKey: "v1.mock.second" } }
  ];
  const checks = [];
  const query = data => ({
    select() {
      return this;
    },
    lean: async () => data
  });
  t.mock.method(require("../../models/Config"), "find", () => query(stored));
  t.mock.method(require("../../models/CredentialCheck"), "find", () => query(checks));
  t.mock.method(require("../../models/PushConfig"), "findById", () => query(null));
  t.mock.method(require("../../models/WebhookEndpoint"), "aggregate", async () => []);
  t.mock.method(providers, "encryptionReady", () => true);

  const { summary, items } = await credentials.list(req, { limit: 100 });
  const i18n = require("../../services/i18n");
  for (const lang of ["vi", "en"]) {
    for (const item of items) {
      assert.ok(i18n.has(lang, "frontend.credentials.modules." + item.module));
      assert.ok(i18n.has(lang, "frontend.credentials.labels." + item.id.replaceAll(".", "_")));
    }
  }
  const localized = await credentials.list({ ...req, t: i18n.translator("vi") }, { search: "mat khau" });
  assert.deepEqual(
    localized.items.map(item => item.id),
    ["smtp_password"]
  );
  assert.equal(summary.total, items.length);
  assert.equal(summary.configured + summary.missing, summary.total);
  assert.equal(summary.legacy, 1);
  assert.equal(summary.needsCheck, items.filter(item => item.configured && item.validationMode !== "managed").length);
  assert.ok(items.every(item => item.canValidate === (item.configured && item.validationMode !== "managed")));
  assert.doesNotMatch(JSON.stringify(items), /private-fixture|v1\.mock/);
  for (const scope of ["configured", "missing", "legacy", "needsCheck"]) {
    const result = await credentials.list(req, { scope, limit: 1 });
    assert.equal(result.total, summary[scope]);
    assert.deepEqual(result.summary, summary);
  }
  const filters = { scope: "needsCheck", storage: "encrypted", validation: "unverified", provider: "Object Storage" };
  const page = await credentials.list(req, { ...filters, page: 2, limit: 1 });
  assert.equal(page.total, 2);
  assert.deepEqual(
    page.items.map(item => item.id),
    ["storage_s3_secret_key"]
  );
  assert.equal(page.items[0].editable, false);
  assert.equal(page.items[0].canValidate, true);
  const match = await credentials.list(req, { ...filters, search: " S3_SECRET_KEY " });
  assert.deepEqual(match.items, page.items);
  assert.equal((await credentials.list(req, { search: "private-fixture" })).total, 0);
  assert.equal((await credentials.list(req, { ...filters, scope: "missing" })).total, 0);

  checks.push({ _id: match.items[0].id, fingerprint: match.items[0].version, status: "valid" });
  const checked = await credentials.list(req, { validation: "valid" });
  assert.equal(checked.total, 1);
  assert.equal(checked.summary.needsCheck, summary.needsCheck - 1);
  checks[0].status = "invalid";
  assert.equal((await credentials.list(req, { scope: "needsCheck", validation: "invalid" })).total, 1);
  checks[0].fingerprint = "outdated";
  assert.equal((await credentials.list(req, { scope: "needsCheck", validation: "stale" })).total, 1);
});

test("credential filter validation requires read permission and rejects unknown or repeated filters", async () => {
  const req = { user: { role: "user", permissions: { admin: ["secrets.read"] } } };
  for (const query of [{ scope: "constructor" }, { storage: "all" }, { validation: "bad" }, { scope: ["legacy"] }]) {
    await assert.rejects(credentials.list(req, query), { statusCode: 400 });
  }
  await assert.rejects(credentials.list({ user: { role: "user" } }, { scope: "unknown" }), { statusCode: 403 });
});
