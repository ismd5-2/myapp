"use strict";
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { matches } = require("./ci-workflow-scope");
const registry = require("../ops/ci-consolidated-suites.json");

function select(group, files, event = "pull_request") {
  if (!Object.hasOwn(registry, group)) throw Error("Unknown CI group");
  const plumbing = new Set([
    ".github/workflows/" + group + "-ci.yml",
    "ops/ci-consolidated-suites.json",
    ...(group === "ui" ? ["scripts/ci-ui-tests.js"] : []),
    "scripts/ci-consolidated-scope.js",
    "test/unit/ci-consolidated-scope.test.js"
  ]);
  const all =
    event !== "pull_request" || !Array.isArray(files) || !files.length || files.some(file => plumbing.has(file));
  return Object.fromEntries(
    registry[group].map(s => [s.id, all || files.some(file => s.paths.some(pattern => matches(pattern, file, true)))])
  );
}
if (require.main === module) {
  const [group, event, base, head] = process.argv.slice(2);
  let selected;
  try {
    if (event !== "pull_request" || !/^[a-f0-9]{40}$/.test(base) || !/^[a-f0-9]{40}$/.test(head))
      throw Error("Uncertain or manual scope");
    const files = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", base + "..." + head], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024
    })
      .split("\0")
      .filter(Boolean);
    selected = select(group, files, event);
  } catch (error) {
    console.error("Running all group checks: " + error.message);
    selected = select(group, []);
  }
  const output =
    Object.entries({ ...selected, any: Object.values(selected).some(Boolean) })
      .map(([key, value]) => key + "=" + value)
      .join("\n") + "\n";
  process.stdout.write(output);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, output);
}
module.exports = { select };
