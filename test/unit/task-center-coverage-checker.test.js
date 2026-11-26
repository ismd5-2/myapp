"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const checker = require("../../scripts/task-coverage-check");

test("changed-entry heuristic sees committed, staged and untracked task schedulers but ignores cataloged/central files", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "task-coverage-fixture-"));
  const put = (file, text) => {
    const absolute = path.join(cwd, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, text);
  };
  const git = args => execFileSync("git", args, { cwd, stdio: "ignore" });
  try {
    put("services/tracked.js", "module.exports = () => null;\n");
    git(["init", "--quiet"]);
    git(["add", "services/tracked.js"]);
    git([
      "-c",
      "user.name=Task Center Test",
      "-c",
      "user.email=task-center@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "baseline"
    ]);

    put("services/tracked.js", "setTimeout(() => {}, 10);\n");
    put("services/staged.js", "jobQueue.enqueue('reconcile');\n");
    git(["add", "services/staged.js"]);
    put("services/new.js", "systemTasks.start('backup');\n");
    put("services/cataloged.js", "setInterval(() => {}, 1000);\n");
    put("routers/admin.js", "setTimeout(() => {}, 10);\n");
    put("services/plain.js", "module.exports = true;\n");
    put("docs/notes.md", "setInterval(() => {}, 10);\n");

    const files = checker.changedFiles({ cwd, base: "" });
    assert.deepEqual(
      new Set(files),
      new Set([
        "services/tracked.js",
        "services/staged.js",
        "services/new.js",
        "services/cataloged.js",
        "routers/admin.js",
        "services/plain.js",
        "docs/notes.md"
      ])
    );
    const gaps = checker.changedEntryGaps(files, {
      cwd,
      resolvedPaths: ["services/cataloged.js"]
    });
    assert.deepEqual(gaps.sort(), ["services/new.js", "services/staged.js", "services/tracked.js"]);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("coverage report remains explicit that path and heuristic checks are not runtime evidence", () => {
  const output = checker.report({ includeChanged: false });
  assert.equal(output.valid, true);
  assert.equal(output.total, 110);
  assert.equal(output.runtimeVerified, false);
  assert.equal(output.auditCompleteness, "partial-static-only");
  assert.equal(output.staticChangedEntryGaps, null);
});
