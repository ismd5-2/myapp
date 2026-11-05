"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");

const repoRoot = path.resolve(__dirname, "../..");

test("standalone Docker OS provisioning fixture acceptance (no host mutations)", () => {
  const out = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_os_provision.py"],
    { cwd: repoRoot, encoding: "utf8", timeout: 110000 }
  );
  assert.equal(out.status, 0, `${out.stdout}\n${out.stderr}`);
  assert.match(out.stderr, /Ran 19 tests/);
  assert.match(out.stderr, /OK/);
});
