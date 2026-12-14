"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { runTests } = require("../../scripts/ci-lab-policy.cjs");

function pythonSelftest(file, args = ["selftest"], timeout = 30000) {
  const result = spawnSync("python3", ["-B", path.join(__dirname, "../../scripts", file), ...args], {
    encoding: "utf8",
    timeout
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Ran \d+ tests/);
  assert.match(result.stderr, /OK/);
  return result.stderr;
}

test("LDR staging manifest rejects unsafe or mismatched data", () => {
  assert.match(pythonSelftest("ci-lab-dr.py"), /Ran 12 tests/);
});

test("LDR archive offline contract verifies exact content and rejects unsafe ZIP", () => {
  const output = pythonSelftest("ci-lab-archive.py");
  assert.match(output, /Ran 13 tests/);
  // The optional age roundtrip is not proof of real offsite or fresh-host recovery.
  if (process.env.LDR_REQUIRE_AGE === "true") assert.doesNotMatch(output, /skipped/);
});

test("LDR role planning and recovery catalog never authorize readiness or retention deletion", () => {
  assert.deepEqual(runTests(), { passed: 28, status: "policy-selftest-pass" });
});

test("LDR toolchain materialization rejects unsafe archives and validates idempotent installation", () => {
  assert.match(pythonSelftest("ci-lab-toolchain.test.py", []), /Ran 9 tests/);
});

test("LDR offline guest probe enforces signed image, isolated boot and disposable disk cleanup", () => {
  assert.match(pythonSelftest("ci-lab-guest-probe.test.py", []), /Ran 17 tests/);
});

test("LDR UI package and browser archive validation is bounded and safe", () => {
  assert.match(pythonSelftest("ci-lab-ui-inputs.test.py", []), /Ran 4 tests/);
});

test("LDR native fixture uses verified binaries and isolated child listeners", () => {
  assert.match(pythonSelftest("ci-lab-native-fixture.test.py", []), /Ran 6 tests/);
});

test("LDR guest Docker package verification and offline local daemon safeguards", () => {
  assert.match(pythonSelftest("ci-lab-guest-docker.test.py", []), /Ran 5 tests/);
});

test("LDR upstream fetch verifies pinned metadata, freshness and exact packages", () => {
  assert.match(pythonSelftest("ci-lab-upstream.test.py", []), /Ran 5 tests/);
});

test("LDR closure simulation uses a separate explicit APT status snapshot", () => {
  assert.match(pythonSelftest("ci-lab-closure.test.py", []), /Ran 3 tests/);
});

test("LDR signed-image status export validates nonce and snapshot bytes", () => {
  assert.match(pythonSelftest("ci-lab-base-status.test.py", []), /Ran 4 tests/);
});

test("LDR archive reacquisition pins origins and fails closed on digest mismatch", () => {
  assert.match(pythonSelftest("ci-lab-archive-fetch.test.py", []), /Ran 4 tests/);
});

test("LDR minimal dependency bundle binds review, package bytes and solver output", () => {
  assert.match(pythonSelftest("ci-lab-dependency-bundle.test.py", [], 90000), /Ran 5 tests/);
});

test("LDR patch review rejects stale approvals, wrong inputs and incoherent package families", () => {
  assert.match(pythonSelftest("ci-lab-patch-review.test.py", []), /Ran 6 tests/);
});
