const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

test("AWS source release preserves data-plane scope and fails closed across interrupted rollout", () => {
  const result = spawnSync("python3", [path.join(__dirname, "aws-source-release.test.py")], {
    encoding: "utf8",
    timeout: 30000
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stderr, /Ran 18 tests/);
  assert.match(result.stderr, /OK/);
});
