"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

test("controlled recovery planner and mock executor fence pre-execution infrastructure failures", () => {
  const r = spawnSync("python3", ["-B", path.join(__dirname, "../../scripts/ci-controlled-recovery.test.py")], {
    encoding: "utf8",
    timeout: 20000
  });
  assert.equal(r.error, undefined);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /Ran 12 tests/);
  assert.match(r.stderr, /OK/);
});
