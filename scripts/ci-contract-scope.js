"use strict";

const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { selected } = require("./ci-required-suites.cjs");

// Admission still verifies the Kotlin step on historical runs that used the native job.
const docs = /^(?:docs\/[^\n]+\.md|(?:README|CHANGELOG|DEPLOYMENT)\.md)$/;
const style = /^(?:public\/css\/|admin-assets\/css\/)[^\n]+\.css$/;
const webPresentation = /^(?:public\/js\/|admin-assets\/js\/)[^\n]+\.js$|^views\/[^\n]+\.ejs$/;
const nativeOnly = /^android\/(?:native|agent|notifyvn)\//;
// PRs changing only these independent pipelines do not touch Assistant code or fixtures.
const independentWorkflow =
  /^\.github\/workflows\/(?:android-agent|android-automation|android-twa|native-android|backup-rebuild-lab|backup-recovery-acceptance|deploy|nginx-manager)\.yml$/;
const extendedLabs = new Set(["backup-recovery-acceptance.yml", "backup-rebuild-lab.yml"]);
function select(files, event = "pull_request") {
  if (event !== "pull_request" || !Array.isArray(files) || !files.length) return { native: true, assistant: true };
  const native = files.some(file => !(docs.test(file) || style.test(file) || webPresentation.test(file)));
  // Assistant browser tests exercise admin assets, templates, shared web JS and locales.
  const assistant = files.some(file => !(docs.test(file) || nativeOnly.test(file) || independentWorkflow.test(file)));
  return { native, assistant };
}

function requiresHostedAdmission(files, event = "pull_request") {
  if (event !== "pull_request" || !Array.isArray(files) || !files.length) return true;
  // These labs can use most or all of the 25-minute isolated job budget.
  return selected(files).some(suite => extendedLabs.has(suite.workflow));
}

if (require.main === module) {
  let result = { ...select(), hosted_admission: true };
  try {
    const [event, base, head] = process.argv.slice(2);
    if (event === "pull_request") {
      if (!/^[a-f0-9]{40}$/.test(base) || !/^[a-f0-9]{40}$/.test(head)) throw Error("invalid PR SHAs");
      const files = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", base + "..." + head], {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024
      })
        .split("\0")
        .filter(Boolean);
      result = { ...select(files, event), hosted_admission: requiresHostedAdmission(files, event) };
    }
  } catch (error) {
    console.error("Contract scope uncertain; using conservative defaults: " + error.message);
  }
  const output =
    Object.entries(result)
      .map(([key, value]) => key + "=" + value)
      .join("\n") + "\n";
  process.stdout.write(output);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, output);
}
module.exports = { select, requiresHostedAdmission };
