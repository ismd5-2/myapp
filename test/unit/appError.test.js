const test = require("node:test");
const assert = require("node:assert/strict");
const AppError = require("../../services/appError");

test("AppError preserves HTTP/i18n metadata and cause", () => {
  const cause = new Error("db");
  const error = new AppError(409, "config.duplicate", { key: "site_name" }, { cause, expose: false });
  assert.equal(error.statusCode, 409);
  assert.equal(error.i18nKey, "config.duplicate");
  assert.deepEqual(error.vars, { key: "site_name" });
  assert.equal(error.cause, cause);
  assert.equal(error.expose, false);
});
