const test = require("node:test");
const { isSourceExcluded } = require("../helpers/release-scope");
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

test("all PRs require a successful exact-head VPS3 lab gate", () => {
  const merge = read(".github/workflows/auto-merge.yml");
  const lab = read(".github/workflows/quangpro-lab-ci.yml");
  assert.ok(merge.includes("QuangIT lab CI (quangpro)"));
  assert.ok(merge.includes("LAB_RUNS="));
  assert.ok(merge.includes('("Lab CI " + $sha)'));
  assert.ok(merge.includes("Quangpro system validation"));
  assert.ok(merge.indexOf("LAB_RUNS=") < merge.indexOf("gh pr merge"));
  assert.doesNotMatch(merge, /automatic merge is intentionally skipped/);
  assert.match(lab, /pull_request:/);
  assert.match(lab, /github.event.pull_request.head.sha/);
  assert.match(lab, /github.event.pull_request.head.repo.full_name == github.repository/);
  assert.match(lab, /github.event.pull_request.user.login == github.repository_owner/);
  assert.match(lab, /persist-credentials: false/);
});

test("VPS3 unit diagnostics cannot mask test or log capture failures", t => {
  const os = require("node:os");
  const { spawnSync } = require("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-unit-diagnostics-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const workflow = read(".github/workflows/quangpro-lab-ci.yml");
  const start = workflow.indexOf("          # Shared backup/migration fixtures");
  const end = workflow.indexOf("\n      - name: Verify dedicated disposable MongoDB replica set", start);
  assert.ok(start >= 0 && end > start);
  const script =
    "set -euo pipefail\n" +
    workflow
      .slice(start, end)
      .split("\n")
      .map(line => (line.startsWith("          ") ? line.slice(10) : line))
      .join("\n");
  fs.writeFileSync(
    path.join(dir, "node"),
    `#!/bin/sh
case "$CI_TAP_CASE" in
  pass) printf '%s\\n' 'ok 1 - passed'; exit 0 ;;
  fail) printf '%s\\n' 'not ok 1 - failed 50%' '  ---' '  error: example' '  ...'; exit 23 ;;
  crash) printf '%s\\n' 'unit process crashed'; exit 42 ;;
  *) exit 99 ;;
esac
`,
    { mode: 0o755 }
  );
  const run = (mode, runnerTemp = dir) =>
    spawnSync("bash", ["-c", script], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH, RUNNER_TEMP: runnerTemp, CI_TAP_CASE: mode }
    });
  const pass = run("pass");
  assert.equal(pass.status, 0, pass.stderr);
  assert.doesNotMatch(pass.stdout, /::error/);
  const fail = run("fail");
  assert.equal(fail.status, 23, fail.stderr);
  assert.match(fail.stdout, /::error title=Quangpro unit checks failed::not ok 1 - failed 50%25%0A  ---/);
  const crash = run("crash");
  assert.equal(crash.status, 42, crash.stderr);
  assert.match(crash.stdout, /::error title=Quangpro unit checks failed::unit process crashed/);
  const capture = run("pass", path.join(dir, "missing"));
  assert.notEqual(capture.status, 0);
  assert.match(capture.stdout, /::error title=Quangpro unit log capture failed/);
});

test("deploy requires main CI and exact-main VPS3 attestation, never a pull-request event", () => {
  const deploy = read(".github/workflows/deploy.yml");
  const triggers = deploy.split("on:\n")[1].split("permissions:")[0];
  assert.match(triggers, /workflow_dispatch:/);
  assert.doesNotMatch(triggers, /workflow_run:/);
  assert.match(deploy, /QUANGIT_CI_VERIFIED_SHA/);
  assert.match(deploy, /needs: release-gate/);
  assert.match(deploy, /ci-production-gate/);
  const queue = read(".github/workflows/quangpro-lab-ci.yml").split("  queue-production:")[1];
  assert.doesNotMatch(read(".github/workflows/ci.yml"), /gh workflow run deploy\.yml/);
  assert.match(queue, /needs: lab/);
  assert.match(queue, /github\.event_name == 'workflow_dispatch'/);
  assert.match(queue, /github\.actor == 'github-actions\[bot\]'/);
  assert.match(queue, /inputs\.auto_deploy && inputs\.suite == 'release' && inputs\.sha == github\.sha/);
  assert.match(queue, /gh workflow run deploy\.yml/);
  assert.match(queue, /-f sha="\$TARGET_SHA" -f source=auto/);
  const gate = read("scripts/ci-production-gate.sh");
  assert.match(gate, /quangpro-lab-ci.yml/);
  assert.match(gate, /Exact main SHA has no successful CI run/);
  assert.match(gate, /CI_POLL_ATTEMPTS/);
  assert.match(gate, /Waiting for mandatory full post-merge VPS3 lab/);
  assert.match(gate, /event=workflow_dispatch/);
  assert.match(read(".github/workflows/ci.yml"), /gh workflow run quangpro-lab-ci\.yml/);
  assert.match(read(".github/workflows/ci.yml"), /-f suite=release -f sha="\$GITHUB_SHA" -f auto_deploy=true/);
  assert.match(read(".github/workflows/quangpro-lab-ci.yml"), /inputs\.sha == github\.sha/);
  assert.match(gate, /passed full post-merge VPS3 lab run/);
  assert.match(deploy, /no_app_changes\)/);
  assert.match(deploy, /verified runtime baseline/);
});

test("production deployment path classifier skips only CI/docs/test changes", () => {
  const workflow = read(".github/workflows/deploy.yml");

  for (const file of ["docs/DATABASE_TRANSFER.md", "test/unit/ci-auto-merge.test.js"]) {
    assert.equal(isSourceExcluded(file), true, file + " should not rebuild production");
  }
  for (const file of [
    ".github/workflows/ci.yml",
    ".github/workflows/deploy.yml",
    "scripts/ci-production-gate.sh",
    "CHANGELOG.md",
    "DEPLOYMENT.md",
    "README.md",
    "app.js",
    "services/databaseTransfer.js",
    "scripts/vps-primary-agent.php",
    "package-lock.json",
    "docs-application/app.js"
  ]) {
    assert.equal(isSourceExcluded(file), false, file + " must remain production-relevant");
  }
});

test("Full CI runs only on explicit dispatch, never schedule, PR, push or deploy", () => {
  const full = read(".github/workflows/full-ci.yml");
  const triggers = full.split("on:\n")[1].split("permissions:")[0];
  assert.match(triggers, /workflow_dispatch:/);
  assert.doesNotMatch(triggers, /schedule:|pull_request:|push:|workflow_run:|cron:/);
  assert.ok(full.includes("if: github.event_name == 'workflow_dispatch'"));
  assert.ok(full.includes("ref: ${{ inputs.sha || github.sha }}"));
  assert.ok(full.includes("if: always() && inputs.production"));
  for (const file of [".github/workflows/auto-merge.yml", "deploy.sh"]) {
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
  assert.match(
    merge,
    /github\.event\.workflow_run\.conclusion == 'success'\s+&& github\.event\.workflow_run\.event == 'pull_request'/
  );
  assert.ok(merge.includes("github.event.workflow_run.pull_requests[0].number != null"));
  assert.ok(merge.includes("github.event.workflow_run.pull_requests[1].number == null"));
  assert.ok(merge.includes(".user.login == $owner"));
  assert.ok(merge.includes("github.repository_id == '1414460988'"));
  // Owner allowlist is dynamic (transfer-agnostic); no hardcoded slugs.
  for (const owner of ["issha-1", "ismd5", "isbase64", "issha2", "isrsa"]) {
    assert.ok(!merge.includes('.user.login == "' + owner + '"'), owner + " must not be hardcoded");
  }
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
  assert.match(merge, /- CI/);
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
    "admin-assets/js/admin/android.js",
    "test/acceptance/android-agent.test.js",
    "test/unit/android-protocol.test.js",
    ".github/workflows/android-agent.yml"
  ])
    assert.ok(pattern.test(file), file);
  for (const file of ["services/users.js", "models/User.js", "docs/README.md"])
    assert.equal(pattern.test(file), false, file);
});

test("auto merge scopes Android checks from the complete paginated file catalog", () => {
  const { spawnSync } = require("node:child_process");
  const workflow = read(".github/workflows/auto-merge.yml");
  assert.doesNotMatch(workflow, /gh pr diff/);
  const scope = workflow.slice(
    workflow.indexOf("          EXPECTED_FILES="),
    workflow.indexOf("          # Android source")
  );
  assert.match(scope, /\/files\?per_page=100/);
  const run = (pages, expected) =>
    spawnSync(
      "bash",
      [
        "-c",
        `set -euo pipefail
          gh() {
            [ "$1 $2 $3" = "api --paginate repos/owner/myapp/pulls/478/files?per_page=100" ]
            cat
          }
          ${scope}
          printf '%s\\n' "$CHANGED_FILES"`
      ],
      {
        encoding: "utf8",
        input: pages.map(page => JSON.stringify(page)).join("\n"),
        env: {
          ...process.env,
          REPO: "owner/myapp",
          PR_NUMBER: "478",
          PR_REMOTE: JSON.stringify({ changed_files: expected })
        }
      }
    );
  const first = [{ filename: "docs/README.md" }];
  const second = [{ filename: "docs/moved.md", previous_filename: "android/agent/build.gradle" }];
  const complete = run([first, second], 2);
  assert.equal(complete.status, 0, complete.stderr);
  assert.equal(complete.stdout, "docs/README.md\ndocs/moved.md\nandroid/agent/build.gradle\n");

  for (const [pages, expected] of [
    [[first], 2],
    [[first, first], 2],
    [[[{ filename: "docs/new\nline.md" }]], 1],
    [[first], 3000]
  ])
    assert.notEqual(run(pages, expected).status, 0);
});

test("editor publication branches are never merged by the general Fast CI workflow", () => {
  const os = require("node:os");
  const { spawnSync } = require("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "editor-auto-merge-"));
  const executable = path.join(dir, "gh"),
    log = path.join(dir, "calls");
  const script = read(".github/workflows/auto-merge.yml")
    .split("        run: |\n")[1]
    .split("\n")
    .map(line => (line.startsWith("          ") ? line.slice(10) : line))
    .join("\n");
  fs.writeFileSync(
    executable,
    '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$MERGE_TEST_LOG"\ncase "$1 $2" in\n  \'pr view\') printf \'%s\\n\' "$PR_STUB_JSON";;\n  \'api repos/example/test/pulls/123\') printf \'%s\\n\' \'{"user":{"login":"example"},"head":{"repo":{"full_name":"example/test"},"sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"base":{"ref":"main"},"labels":[]}\';;\n  \'api \'*) printf \'%s\\n\' \'{"workflow_runs":[]}\';;\n  *) exit 95;;\nesac\n',
    { mode: 0o755 }
  );
  const run = branch => {
    fs.writeFileSync(log, "");
    const pr = {
      state: "OPEN",
      isDraft: false,
      baseRefName: "main",
      headRefName: branch,
      headRefOid: "a".repeat(40),
      labels: []
    };
    const result = spawnSync("bash", ["-c", script], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: dir + path.delimiter + process.env.PATH,
        MERGE_TEST_LOG: log,
        PR_STUB_JSON: JSON.stringify(pr),
        PR_NUMBER: "123",
        REPO: "example/test"
      }
    });
    assert.equal(result.status, 0, result.stderr);
    return { output: result.stdout, calls: fs.readFileSync(log, "utf8") };
  };
  try {
    const editor = run("editor/" + "b".repeat(24));
    assert.match(editor.output, /managed by its dedicated release worker/);
    assert.doesNotMatch(editor.calls, /api |pr merge/);
    const normal = run("feature/editor-improvements");
    assert.match(normal.output, /has not passed Fast CI/);
    assert.match(normal.calls, /api /);
    assert.doesNotMatch(normal.calls, /pr merge/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("PR Fast success fences feature suites even under the legacy default-branch merger", () => {
  const ci = read(".github/workflows/ci.yml");
  const start = ci.indexOf("- name: Verify required exact-head feature suites");
  const end = ci.indexOf("- name: Verify merged commit quickly", start);
  assert.ok(start > ci.indexOf("- name: Run targeted PR checks") && end > start);
  const guard = ci.slice(start, end);
  assert.match(guard, /if: github.event_name == 'pull_request'/);
  assert.match(guard, /GH_TOKEN: \$\{\{ github.token \}\}/);
  assert.match(guard, /PR_NUMBER: \$\{\{ github.event.pull_request.number \}\}/);
  assert.match(guard, /if node scripts\/ci-required-suites\.cjs; then exit 0; else result=\$\?; fi/);
  assert.match(guard, /CI_FAIL_FAST: "true"/);
  assert.match(guard, /if \[\[ "\$result" == "3" \]\]/);
  assert.match(guard, /exit 1/);
  assert.doesNotMatch(guard, /continue-on-error|\|\| true/);
  const manifest = JSON.parse(read("ops/ci-required-suites.json"));
  assert.ok(
    manifest.suites.every(suite => !["ci.yml", "quangpro-lab-ci.yml"].includes(suite.workflow)),
    "admission must not wait on its own CI or lab result"
  );
  const merge = read(".github/workflows/auto-merge.yml");
  assert.match(merge, /- CI/);
  assert.match(merge, /- QuangIT lab CI \(quangpro\)/);
  assert.match(merge, /- Backup recovery HTTP and browser lab/);
  assert.match(merge, /- Backup recovery image lab/);
  assert.match(ci, /timeout-minutes: 60/);
  assert.match(guard, /for attempt in \{1\.\.52\}/);
  assert.match(guard, /sleep 60/);
});
