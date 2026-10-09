const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const php = spawnSync("php", ["-v"]);
test(
  "LB-A controller rejects unsafe topology/artifacts and renders routing guards",
  {
    skip: php.error?.code === "ENOENT" && "PHP CLI unavailable in this environment"
  },
  () => {
    const result = spawnSync("php", [path.join(__dirname, "../helpers/lb-a-controller.php")], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PASS:/);
  }
);
