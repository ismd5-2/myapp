const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

test("release summaries use the exact Git range, bound notes and fall back without borrowing old notes", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "update-notes-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  const commit = (subject, notes, version = "1.81.1") => {
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version }));
    fs.writeFileSync(path.join(dir, "CHANGELOG.md"), notes);
    fs.writeFileSync(path.join(dir, "revision.txt"), subject);
    git("add", ".");
    git("commit", "-qm", subject);
    return git("rev-parse", "HEAD");
  };
  const baseline = commit("Old", "## Old\n\n- Old feature\n");
  const next = commit(
    "Fix UI",
    "## New\n\n- Sửa bố cục di động\n- <img src=x onerror=alert(1)>\n\n## Old\n\n- Old feature\n",
    "1.82.0"
  );
  const helper = path.resolve(__dirname, "../../scripts/update-notes.php");
  const fixture = path.join(dir, "summary.php");
  fs.writeFileSync(
    fixture,
    `<?php
require $argv[1];
$git = static function (array $args): string {
    $lines = []; $code = 0;
    exec('git ' . implode(' ', array_map('escapeshellarg', $args)) . ' 2>/dev/null', $lines, $code);
    if ($code !== 0) throw new RuntimeException('git_failed');
    return trim(implode("\\n", $lines));
};
echo json_encode(updateChangeSummary($argv[2], $argv[3], $git), JSON_UNESCAPED_UNICODE);
`
  );
  const summary = (from, to) =>
    JSON.parse(execFileSync("php", [fixture, helper, from, to], { cwd: dir, encoding: "utf8" }));
  const notes = summary(baseline, next);
  assert.equal(notes.source, "changelog");
  assert.deepEqual(notes.items, ["Sửa bố cục di động", "<img src=x onerror=alert(1)>"]);
  assert.equal(notes.fromVersion, "1.81.1");
  assert.equal(notes.toVersion, "1.82.0");
  assert.equal(notes.commitCount, 1);
  assert.equal(summary(next, next).source, "none");
  assert.equal(summary(next, baseline).source, "unavailable");
  assert.equal(summary("HEAD;id", next).source, "unavailable");
  assert.equal(summary("f".repeat(40), next).source, "unavailable");
  const fallback = commit("Fix without release notes", fs.readFileSync(path.join(dir, "CHANGELOG.md"), "utf8"));
  assert.deepEqual(summary(next, fallback).items, ["Fix without release notes"]);
  assert.equal(summary(next, fallback).source, "commits");
  const many = commit("Many", Array.from({ length: 14 }, (_, i) => "- " + i + " " + "á".repeat(650)).join("\n"));
  const bounded = summary(fallback, many);
  assert.equal(bounded.truncated, true);
  assert.equal(bounded.items.length, 12);
  assert.equal([...bounded.items[0]].length, 601);
  assert.equal(bounded.items[0].endsWith("…"), true);
});
