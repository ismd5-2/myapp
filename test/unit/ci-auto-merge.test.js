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
