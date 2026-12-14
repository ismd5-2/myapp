"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

test("Admission VM lifecycle offline fixtures validate registration and cleanup fences", () => {
  const result = spawnSync("python3", ["-B", path.join(__dirname, "../../scripts/ci-admission-lifecycle.test.py")], {
    encoding: "utf8",
    timeout: 20000
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Ran \d+ tests/);
  assert.match(result.stderr, /OK/);
});
