"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");

const repoRoot = path.resolve(__dirname, "../..");

test("standalone signed release evidence (real ephemeral Ed25519 signatures; no deployment)", () => {
  const result = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_release_candidate.py"],
    { cwd: repoRoot, encoding: "utf8", timeout: 110000 }
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Ran 21 tests/);
  assert.match(result.stderr, /OK/);
});
