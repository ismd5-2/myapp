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

test("Full CI runs only on explicit dispatch, never schedule, PR, push or deploy", () => {
  const full = read(".github/workflows/full-ci.yml");
  const triggers = full.split("on:\n")[1].split("permissions:")[0];
  assert.match(triggers, /workflow_dispatch:/);
  assert.doesNotMatch(triggers, /schedule:|pull_request:|push:|workflow_run:|cron:/);
  assert.ok(full.includes("if: github.event_name == 'workflow_dispatch'"));
  assert.ok(full.includes("ref: ${{ inputs.sha || github.sha }}"));
  assert.ok(full.includes("if: always() && inputs.production"));
  for (const file of [
    ".github/workflows/deploy.yml",
    ".github/workflows/ci.yml",
    ".github/workflows/auto-merge.yml",
    "deploy.sh"
  ]) {
    assert.doesNotMatch(read(file), /gh workflow run full-ci|verify-release-evidence\.php dispatch/);
  }
});
test("owner-requested Full CI gate verifies the tested SHA, not dispatch branch SHA", () => {
  const merge = read(".github/workflows/auto-merge.yml");
  assert.match(merge, /full-ci-required/);
  assert.ok(merge.includes("event=workflow_dispatch"));
  assert.ok(merge.includes('--arg sha "$HEAD_SHA"'));
  assert.ok(merge.includes('("Full CI " + $sha)'));
  assert.ok(!merge.includes("Ensure sensitive-change label"));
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
  assert.ok(full.includes("cancel-in-progress: true"));
  const credential = read(".github/workflows/credentials-browser.yml");
  assert.ok(credential.includes("github.event.pull_request.draft == false"));
  assert.ok(credential.includes("!contains(github.event.pull_request.labels.*.name, 'full-ci-required')"));
  assert.ok(full.includes("node scripts/ci-live-reporter.js checks"));
  const runner = read("scripts/ci-live-reporter.js");
  for (const command of ["npm run release:check", "npm run test:integration", "npm run test:passkey-browser"])
    assert.ok(runner.includes(command), command);
  assert.ok(read("package.json").includes("node --test --test-concurrency=1 test/browser/*.test.js"));
  for (const file of ["credentials", "login-methods", "object-storage", "database-health"]) {
    assert.ok(fs.existsSync(path.join(root, `test/browser/${file}.test.js`)));
  }
  assert.ok(read("scripts/ci-fast.js").includes('add("test/unit/ci-auto-merge.test.js")'));
});

test("Android changes wait for exact-head native APK and transport success before auto merge", () => {
  const merge = read(".github/workflows/auto-merge.yml");
  assert.match(merge, /- Android Agent/);
  assert.ok(merge.includes("android-agent.yml/runs?event=pull_request&head_sha=$HEAD_SHA"));
  for (const name of ["Android Agent APK", "Android Agent transport"]) assert.ok(merge.includes(name));
  assert.ok(merge.includes("length == 2"));
  assert.ok(merge.indexOf("ANDROID_RUNS=") < merge.indexOf("gh pr merge"));
  assert.ok(merge.includes('select(.status == "completed" and .conclusion == "success")'));
});

test("Android auto-merge path gate covers every Agent transport entrypoint", () => {
  const merge = read(".github/workflows/auto-merge.yml");
  const line = merge.split("\n").find(line => line.includes("grep -Eq '^(android/agent/"));
  const expression = line.slice(line.indexOf("grep -Eq '") + 10, line.lastIndexOf("'"));
  const pattern = new RegExp(expression);
  for (const file of [
    "android/agent/app/build.gradle.kts",
    "services/androidDevices.js",
    "services/androidNotifications.js",
    "services/realtime.js",
    "models/AndroidCommand.js",
    "routers/androidDevices.js",
    "public/js/admin/android.js",
    "test/acceptance/android-agent.test.js",
    "test/unit/android-protocol.test.js",
    ".github/workflows/android-agent.yml"
  ])
    assert.ok(pattern.test(file), file);
  for (const file of ["services/users.js", "models/User.js", "docs/README.md"])
    assert.equal(pattern.test(file), false, file);
});
