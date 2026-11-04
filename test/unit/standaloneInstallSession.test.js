"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");

test("first-install session and HTTPS preserve ownership and fail before public exposure", () => {
  const result = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_install_session.py"],
    {
      cwd: path.resolve(__dirname, "../.."),
      encoding: "utf8",
      timeout: 60000
    }
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /OK/);
});

test("dedicated installer runtime never publishes or uses production credentials", () => {
  const workflow = fs.readFileSync(
    path.resolve(__dirname, "../../.github/workflows/standalone-install-acceptance.yml"),
    "utf8"
  );
  assert.match(workflow, /branches:\n      - 'feat\/standalone-complete-install'/);
  assert.match(workflow, /push: false/);
  assert.match(workflow, /load: true/);
  assert.match(workflow, /ci_first_admin_acceptance\.py/);
  assert.doesNotMatch(workflow, /secrets\.|packages:\s*write|attestations:\s*write|docker\/login-action|ssh-action/);
});
