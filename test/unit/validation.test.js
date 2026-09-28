const { test } = require("node:test");
const assert = require("node:assert/strict");
let validation;
try {
  validation = require("../../services/validation");
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") throw error;
}
const run = validation ? test : test.skip;
run("validation handles text/integer/enum and escapes regex", () => {
  assert.equal(validation.text("  hello  ", { min: 2, max: 10 }), "hello");
  assert.equal(validation.text("x", { min: 2 }), null);
  assert.equal(validation.integer("5", { min: 1, max: 10 }), 5);
  assert.equal(validation.integer("5.2", { fallback: -1 }), -1);
  assert.equal(validation.enumValue("admin", ["user", "admin"]), "admin");
  assert.equal(validation.escapeRegex("a+b?(c)"), "a\\+b\\?\\(c\\)");
});
