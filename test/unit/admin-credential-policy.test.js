"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const recentAuth = require("../../middleware/recentAuth");
const permissions = require("../../services/permissionEngine");

test("step-up requires a credential within the last five minutes, independent of device trust", async () => {
  const now = Date.now();
  assert.equal(recentAuth.isRecent({ createdAt: new Date(now) }, now), false);
  for (const field of ["credentialVerifiedAt", "reauthenticatedAt"]) {
    for (const [age, expected] of [
      [-1, false],
      [0, true],
      [299999, true],
      [300000, false]
    ]) {
      assert.equal(recentAuth.isRecent({ [field]: new Date(now - age) }, now), expected);
    }
  }
  assert.equal(recentAuth.isRecent({ reauthenticatedAt: "invalid" }, now), false);
  const error = await new Promise(resolve => recentAuth({ adminAccessVerified: true }, {}, resolve));
  assert.equal(error.i18nKey, "auth.reauthentication_required");
});

test("all Admin actions share the verified device policy and a fixed five-minute window", async () => {
  const { fresh, optional, satisfiesAdminReauth, requireAction } = require("../../middleware/adminAction");
  const call = (middleware, req) => new Promise(resolve => middleware(req, {}, resolve));
  const optedOut = {
    authSessionId: "session",
    adminAccessVerified: true,
    adminActionContext: { device: "device", reauthRequired: false, at: null }
  };
  assert.equal(optional(optedOut), true);
  assert.equal(fresh(optedOut), false);
  assert.equal(await call(requireAction, optedOut), undefined);
  assert.equal(await call(recentAuth, { ...optedOut, originalUrl: "/api/admin/table-presentation" }), undefined);
  for (const req of [
    { ...optedOut, authSessionId: null },
    { ...optedOut, adminAccessVerified: false },
    { ...optedOut, adminActionContext: { reauthRequired: false } },
    { ...optedOut, adminActionContext: { device: "device" } },
    { ...optedOut, adminActionContext: { device: "device", reauthRequired: true } }
  ]) {
    assert.equal(optional(req), false);
    assert.equal((await call(requireAction, req)).i18nKey, "auth.reauthentication_required");
  }
  const at = new Date("2026-01-01T00:00:00Z");
  const enabled = { ...optedOut, adminActionContext: { device: "device", at, reauthRequired: true } };
  for (const [age, expected] of [
    [-1, false],
    [0, true],
    [299999, true],
    [300000, false],
    [300001, false]
  ]) {
    assert.equal(satisfiesAdminReauth(enabled, at.getTime() + age), expected);
    assert.equal(satisfiesAdminReauth(optedOut, at.getTime() + age), true);
  }
  assert.equal(satisfiesAdminReauth({ ...enabled, authSessionId: null }, at.getTime()), false);
  assert.equal(satisfiesAdminReauth({ ...enabled, adminAccessVerified: false }, at.getTime()), false);
  assert.equal(satisfiesAdminReauth({ ...enabled, adminActionContext: { device: "device", at: "invalid" } }), false);
});

test("backup contents require a distinct download grant, including HEAD and the permission explanation", () => {
  for (const method of ["GET", "HEAD"]) {
    assert.equal(permissions.forRequest({ method, path: "/api/admin/backups/example/download/" }), "backups.download");
  }
  for (const grant of ["backups.read", "backups.write", "backups.download"]) {
    const user = { permissions: { admin: [grant] } };
    const allowed = grant === "backups.download";
    assert.equal(permissions.can(user, "backups.download"), allowed);
    assert.equal(
      permissions.explain(user).some(item => item.grant === "backups.download"),
      allowed
    );
  }
  assert.equal(permissions.can({ role: "admin" }, "backups.download"), true);
});

test("verify-email renders only issued token shapes and encodes angle brackets in script data", () => {
  const template = fs
    .readFileSync(path.resolve(__dirname, "../../views/themes/default/emails/verify.ejs"), "utf8")
    .replace(/<%-include[\s\S]*?%>/g, "");
  const render = token =>
    ejs.render(template, {
      token,
      user: null,
      verificationSent: false,
      cspNonce: "test",
      i18n: { language: "en" },
      t: key => (key === "auth.email_verified" ? "Verified <ok>" : key),
      systemData: { dynamicConfig: { site_theme: "theme <test>" } }
    });
  const valid = "a1".repeat(32);
  const html = render(valid);
  assert.ok(html.includes('token: "' + valid + '"'));
  assert.ok(html.includes("Verified \\u003cok>"));
  assert.ok(html.includes("theme \\u003ctest>"));
  for (const token of ["", "b".repeat(63), valid + "0", "z".repeat(64), "invalid <value>", [valid], null]) {
    const invalid = render(token);
    assert.ok(invalid.includes("pages.invalid_verification_link"));
    assert.ok(!invalid.includes("/verification/confirm"));
    assert.ok(!invalid.includes("invalid <value>"));
  }
});
