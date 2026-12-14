"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { run } = require("node:test");
const { spec } = require("node:test/reporters");
const { pipeline } = require("node:stream/promises");
const { selection, cases } = require("../services/ciSelection");

async function execute(plan) {
  const root = path.resolve(__dirname, "..");
  const paths = plan.files.map(file => {
    const filename = path.resolve(root, file);
    if (fs.realpathSync(filename) !== filename || !fs.statSync(filename).isFile()) throw Error("Invalid test path");
    return filename;
  });
  const item = plan.caseId && cases(fs.readFileSync(paths[0], "utf8")).find(e => e.id === plan.caseId);
  if (plan.caseId && !item) throw Error("The selected test case no longer exists at this commit");
  const name = item?.name;
  const pattern = name && new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$");
  const files = new Set(paths);
  const suite = run({ files: paths, concurrency: 1, ...(pattern ? { testNamePatterns: [pattern] } : {}) });
  let failed = 0,
    passed = 0;
  suite.on("test:fail", () => failed++);
  suite.on("test:pass", row => {
    if (row.skip || row.todo || !row.file || !row.line || (name && row.name !== name)) return;
    files.delete(path.resolve(row.file));
    passed++;
  });
  await pipeline(suite, new spec(), process.stdout, { end: false });
  if (failed || !passed || files.size) throw Error("Selected tests failed, skipped or did not run");
  console.log("Verified selected tests:", passed);
}
if (require.main === module) {
  const {
    CI_SELECTED_FILES,
    CI_SELECTED_CASE = "",
    TARGET_SHA,
    GITHUB_SHA,
    GITHUB_REF,
    GITHUB_EVENT_NAME
  } = process.env;
  if (
    GITHUB_EVENT_NAME !== "workflow_dispatch" ||
    GITHUB_REF !== "refs/heads/main" ||
    !/^[0-9a-f]{40}$/.test(TARGET_SHA || "") ||
    TARGET_SHA !== GITHUB_SHA ||
    process.env.CI !== "true"
  )
    throw Error("Expected a manual run on the exact main commit");
  const plan = selection(JSON.parse(CI_SELECTED_FILES), CI_SELECTED_CASE);
  execute(plan).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { execute };
