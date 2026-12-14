"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
test("host credential transfer validates owner/CI, retains rollback bytes and uses only pinned SSH stdin", () => {
  const result = spawnSync("python3", [path.join(__dirname, "github-credential.test.py")], {
    encoding: "utf8",
    timeout: 30000,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stderr, /Ran [1-9][0-9]* tests/);
  assert.match(result.stderr, /OK/);
});
