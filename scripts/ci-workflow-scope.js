#!/usr/bin/env node
// Skip expensive browser suites only for known unrelated translation changes.
// Unknown files, locale changes, workflow formats and Git errors fail open.
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

function patterns(text) {
  const match = text.match(/\n    paths:\s*\n((?:      - [^\n]+\n)+)/);
  if (!match) throw Error("unsupported workflow paths");
  return match[1]
    .trim()
    .split("\n")
    .map(line => line.trim().replace(/^-\s*["']?|["']$/g, ""));
}
function matches(pattern, file, strict = false) {
  // Cost checks remain conservative; admission must mirror GitHub path segments.
  let escaped = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "*" && pattern[i + 1] === "*") {
      i++;
      if (pattern[i + 1] === "/") {
        escaped += "(?:.*/)?";
        i++;
      } else escaped += ".*";
    } else if (char === "*") escaped += strict ? "[^/]*" : ".*";
    else if (char === "?") escaped += strict ? "[^/]" : ".";
    else escaped += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${escaped}$`).test(file);
}
function keys(value, prefix = "", result = {}) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, entry] of Object.entries(value)) keys(entry, prefix ? `${prefix}.${key}` : key, result);
  } else result[prefix] = JSON.stringify(value);
  return result;
}
function unrelatedLocale(oldText, newText, workflow) {
  const before = keys(JSON.parse(oldText));
  const after = keys(JSON.parse(newText));
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    key => before[key] !== after[key]
  );
  return changed.every(
    key =>
      key.startsWith("frontend.admin_updates.") ||
      key === "admin_ai.invalid_brief" ||
      (workflow === ".github/workflows/nginx-manager.yml" &&
        /^(?:incidents_v2\.|core_help\.incidents\.|log_format\.(?:request_rejected|sensitive_path_probe|task_reconcile_failed|slow_api)$)/.test(
          key
        ))
  );
}
function shouldRun(paths, changed, read, workflow) {
  const matched = changed.filter(file => paths.some(pattern => matches(pattern, file)));
  if (!matched.length) return true;
  return matched.some(file => {
    if (!/^locales\/[^/]+\.json$/.test(file)) return true;
    try {
      return !unrelatedLocale(read("base", file), read("head", file), workflow);
    } catch {
      return true;
    }
  });
}
if (require.main === module) {
  let run = true;
  try {
    const [workflow, base, head] = process.argv.slice(2);
    if (
      !/^\.github\/workflows\/[a-z0-9-]+\.yml$/.test(workflow) ||
      !/^[0-9a-f]{40}$/.test(base) ||
      !/^[0-9a-f]{40}$/.test(head)
    )
      throw Error("invalid arguments");
    const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    const files = git("diff", "--name-only", "--no-renames", "-z", base, head).split("\0").filter(Boolean);
    const paths = patterns(fs.readFileSync(workflow, "utf8"));
    run = shouldRun(paths, files, (side, file) => git("show", `${side === "base" ? base : head}:${file}`), workflow);
  } catch (error) {
    console.error(`Scope check could not decide; running checks: ${error.message}`);
  }
  console.log(`run=${run}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
}
module.exports = { patterns, matches, unrelatedLocale, shouldRun };
