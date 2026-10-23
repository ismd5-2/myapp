const { viewSource } = require("../helpers/view-source");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");

const root = path.resolve(__dirname, "../..");
const read = file => viewSource(file);
const activity = require("../../services/userActivity");

test("personal activity metadata keeps only bounded non-secret account context", () => {
  const safe = activity.safeMetadata({
    loginAlerts: true,
    loginApproval: false,
    approvalId: "a".repeat(500),
    targetUserAgent: "u".repeat(1500),
    password: "never-store-me",
    secret: "never-store-me",
    nested: { token: "never" }
  });
  assert.equal(safe.loginAlerts, true);
  assert.equal(safe.loginApproval, false);
  assert.equal(safe.approvalId.length, 200);
  assert.equal(safe.targetUserAgent.length, 1000);
  assert.equal("password" in safe, false);
  assert.equal("secret" in safe, false);
  assert.equal("nested" in safe, false);
});

test("personal activity model has bounded types, per-user indexes and configurable retention", () => {
  const model = read("models/UserActivity.js");
  const service = read("services/userActivity.js");
  for (const type of [
    "password_changed",
    "security_settings_changed",
    "two_factor_enabled",
    "two_factor_disabled",
    "login_approved",
    "login_rejected",
    "session_revoked"
  ])
    assert.match(model, new RegExp('"' + type + '"'));
  assert.match(model, /userActivitySchema\.index\(\{ user: 1, _id: -1 \}\)/);
  assert.match(model, /userActivitySchema\.index\(\{ createdAt: 1 \}\)/);
  assert.doesNotMatch(model, /expireAfterSeconds/);
  assert.match(service, /retention"\)\.days\("userActivity"\)/);
});

test("auth routes record the agreed personal security events and expose paginated history", () => {
  const router = read("routers/auth.js");
  assert.match(router, /router\.get\("\/activity"/);
  for (const type of [
    "password_changed",
    "security_settings_changed",
    "two_factor_enabled",
    "two_factor_disabled",
    "login_approved",
    "login_rejected",
    "session_revoked"
  ])
    assert.match(router, new RegExp('"' + type + '"'));
  assert.match(router, /userActivity\.list/);
});

test("activity tab uses initial HTTP load plus Socket.IO updates without periodic polling", async () => {
  const content = read("views/themes/default/account/content.ejs");
  const fragment = read("views/themes/default/account/activity.ejs");
  const fragments = read("services/fragments.js");
  assert.match(content, /data-account-tab="activity"/);
  assert.match(fragments, /registerSection\("settings", "activity"/);
  assert.match(fragment, /\/api\/auth\/activity\?limit=/);
  assert.match(fragment, /App\.ui\.remoteTable\(/);
  assert.match(fragment, /mode: "cursor"/);
  assert.match(fragment, /limit: 25/);
  assert.match(fragment, /pager\?\.destroy\(\)/);
  assert.doesNotMatch(fragment, /data-activity-more-wrap/);
  assert.match(fragment, /socket\?\.on\("account:activity"/);
  assert.match(fragment, /socket\?\.on\("connect"/);
  assert.doesNotMatch(fragment, /setInterval|setTimeout\([^)]*load/);
  const html = await ejs.renderFile(path.join(root, "views/themes/default/account/activity.ejs"), {
    t: key => key
  });
  assert.match(html, /data-account-activity/);
});
