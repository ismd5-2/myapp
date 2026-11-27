"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

test("controlled recovery plans only pre-execution infrastructure failures with durable budget", () => {
  const r = spawnSync("python3", ["-B", path.join(__dirname, "../../scripts/ci-controlled-recovery.test.py")], {
    encoding: "utf8",
    timeout: 20000
  });
  assert.equal(r.error, undefined);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /Ran 9 tests/);
  assert.match(r.stderr, /OK/);
});
