"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const updater = require("../../services/systemUpdates");
const AppError = require("../../services/appError");

const id = "a".repeat(64);
const operation = "docker-operation-preview " + id + " restart";
const build = "docker-build-preview d4-sandbox worker build";

test("D3 policy absence is a localized 409 rejection, not an internal 500", () => {
  const error = updater.hostFailure(operation, "operation_policy_not_configured");
  assert(error instanceof AppError);
  assert.equal(error.statusCode, 409);
  assert.equal(error.i18nKey, "docker_operate.policy_not_configured");
  assert.doesNotMatch(error.message, /\.json|\/www\//);
});
test("D3 allowlist/critical/one-shot denies, invalid state rejects without retry", () => {
  for (const reason of ["operation_not_allowlisted", "one_shot_blocked"]) {
    const error = updater.hostFailure(operation, reason);
    assert.equal(error.statusCode, 403);
    assert.equal(error.i18nKey, "docker_operate.not_allowlisted");
  }
  assert.equal(updater.hostFailure(operation, "critical_target_blocked").i18nKey, "docker_operate.approval_required");
  const error = updater.hostFailure(operation, "invalid_target_state");
  assert.equal(error.statusCode, 409);
  assert.equal(error.i18nKey, "docker_operate.invalid_state");
});
test("D4 missing build policy uses the same fail-closed, localized rejection", () => {
  const error = updater.hostFailure(build, "build_policy_not_configured");
  assert.equal(error.statusCode, 409);
  assert.equal(error.i18nKey, "docker_build.policy_not_configured");
  for (const reason of ["service_not_allowlisted", "critical_build_blocked", "use_existing_release_pipeline"]) {
    assert.equal(updater.hostFailure(build, reason).statusCode, 403);
  }
});
test("Unknown SSH/host failures remain 5xx; generic updater commands cannot inherit policy mapping", () => {
  for (const command of [operation, build, "status"]) {
    const error = updater.hostFailure(command, "ssh_network_disconnect");
    assert.equal(error.code, "UPDATE_AGENT_FAILED");
    assert.equal(error.statusCode, undefined);
  }
  const error = updater.hostFailure("status", "operation_policy_not_configured");
  assert.equal(error.statusCode, undefined);
});
test("vi/en policy messages exist; Docker UI retains the rejection instead of generic unavailable toast", () => {
  for (const lang of ["vi", "en"]) {
    const locales = require("../../locales/" + lang + ".json");
    for (const key of ["policy_not_configured", "not_allowlisted", "invalid_state"])
      assert.equal(typeof locales.docker_operate[key], "string");
    for (const key of ["policy_not_configured", "not_allowlisted"])
      assert.equal(typeof locales.docker_build[key], "string");
  }
  for (const file of ["admin-docker-operations.js", "admin-docker-build.js"]) {
    const ui = fs.readFileSync(path.join(__dirname, "../../admin-assets/js", file), "utf8");
    assert.match(ui, /\[403, 409\]\.includes\(error\?\.status\)/);
    assert.match(ui, /textContent = message/);
    assert.match(ui, /App\.toast\(message, true\)/);
    assert.doesNotMatch(ui, /innerHTML\s*=/);
  }
});
