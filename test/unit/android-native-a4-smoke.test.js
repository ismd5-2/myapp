const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("A4 smoke distinguishes system/app failure, rejects false positives and restores state", () => {
  const result = spawnSync("python3", ["-B", path.join(__dirname, "android-native-a4-smoke.test.py")], {
    encoding: "utf8",
    timeout: 30000
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /Ran 10 tests/);
});
