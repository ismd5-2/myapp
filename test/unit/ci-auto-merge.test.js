const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("auto merge dispatches main CI so GITHUB_TOKEN merges still deploy", () => {
  const ci = read(".github/workflows/ci.yml");
  const merge = read(".github/workflows/auto-merge.yml");

  assert.match(ci, /workflow_dispatch:/);
  assert.match(ci, /github\.event_name != 'pull_request'/);
  assert.match(merge, /actions: write/);
  assert.match(merge, /gh pr merge/);
  assert.match(merge, /gh workflow run ci\.yml --repo "\$REPO" --ref main/);
});

test("CI infrastructure changes remain excluded from automatic merge", () => {
  const merge = read(".github/workflows/auto-merge.yml");
  assert.match(merge, /\.github\/workflows\//);
  assert.match(merge, /automatic merge is intentionally skipped/);
});

test("deploy accepts main CI from push or workflow dispatch while excluding pull requests", () => {
  const deploy = read(".github/workflows/deploy.yml");
  assert.match(deploy, /github\.event\.workflow_run\.event != 'pull_request'/);
  assert.match(deploy, /github\.event\.workflow_run\.head_branch == 'main'/);
  assert.match(deploy, /QUANGIT_CI_VERIFIED_SHA/);
});

test("routine deployment defers Full CI to weekly, manual or labeled PR runs", () => {
  const deploy = read(".github/workflows/deploy.yml");
  const full = read(".github/workflows/full-ci.yml");
  assert.doesNotMatch(deploy, /gh workflow run full-ci/);
  assert.doesNotMatch(full, /workflow_run:/);
  assert.match(full, /cron: "15 21 \* \* 0"/);
  assert.match(full, /workflow_dispatch:/);
  assert.match(full, /full-ci-required/);
  assert.match(full, /github\.event\.pull_request\.head\.sha \|\| inputs\.sha \|\| github\.sha/);
  assert.match(full, /if: always\(\) && github\.event_name != 'pull_request'/);
});
test("major change merge requires actual current-head Full CI", () => {
  const merge = read(".github/workflows/auto-merge.yml");
  assert.match(merge, /full-ci-required/);
  assert.match(merge, /head_sha=\$HEAD_SHA/);
  assert.match(merge, /Run full checks.*success/);
  assert.match(merge, /--match-head-commit "\$HEAD_SHA"/);
});

test("CI efficiency preserves mandatory release gates", () => {
  const merge = read(".github/workflows/auto-merge.yml");
  assert.ok(
    merge.includes(
      "if: github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'pull_request'"
    )
  );
  const full = read(".github/workflows/full-ci.yml");
  assert.ok(full.includes("(github.event.action != 'labeled' || github.event.label.name == 'full-ci-required')"));
  assert.ok(full.includes("github.event.label.name != 'full-ci-required' && github.run_id"));
  assert.ok(full.includes("cancel-in-progress: true"));
  assert.ok(full.includes("'Ignored label' || 'Full CI'"));
  assert.ok(merge.includes('select(.display_title == ("Full CI " + .head_sha))'));
  const credential = read(".github/workflows/credentials-browser.yml");
  assert.ok(credential.includes("github.event.pull_request.draft == false"));
  assert.ok(credential.includes("!contains(github.event.pull_request.labels.*.name, 'full-ci-required')"));
  assert.ok(full.includes("npm run test:passkey-browser"));
  assert.ok(read("package.json").includes("node --test --test-concurrency=1 test/browser/*.test.js"));
  for (const file of ["credentials", "login-methods", "object-storage", "database-health"]) {
    assert.ok(fs.existsSync(path.join(root, `test/browser/${file}.test.js`)));
  }
  assert.ok(read("scripts/ci-fast.js").includes('add("test/unit/ci-auto-merge.test.js")'));
});
