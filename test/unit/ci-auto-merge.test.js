const test = require("node:test");
const { isSourceExcluded } = require("../helpers/release-scope");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { parse } = require("yaml");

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

test("same-repository drafts run targeted Fast CI without publishing merge evidence", () => {
  const { jobs } = parse(read(".github/workflows/ci.yml"));
  const fast = jobs.fast;
  assert.match(fast.name, /github\.event\.pull_request\.draft && 'Draft Fast checks' \|\| 'Fast checks'/);
  assert.match(fast.if, /needs\.native-contract\.result == 'success'/);
  assert.match(
    fast.if.replace(/\s+/g, " "),
    /github\.event\.pull_request\.draft && github\.event\.pull_request\.head\.repo\.id == github\.repository_id && needs\.native-contract\.result == 'skipped'/
  );
  assert.match(fast.steps.find(step => step.name === "Run targeted PR checks").if, /pull_request\.draft \|\|/);
  for (const name of ["Standard or Full mode additional unit checks", "Verify required exact-head feature suites"]) {
    assert.match(fast.steps.find(step => step.name === name).if, /!github\.event\.pull_request\.draft/);
  }
  assert.match(jobs["native-contract"].if, /github\.event\.pull_request\.draft == false/);
  assert.match(jobs["feature-admission"].if, /!github\.event\.pull_request\.draft/);
  assert.match(jobs["release-routing"].if, /github\.event_name != 'pull_request'/);
  assert.match(read(".github/workflows/auto-merge.yml"), /"\$DRAFT" != "false"/);
});

test("all PRs require a successful exact-head system Lab gate", () => {
  const merge = read(".github/workflows/auto-merge.yml");
  const lab = read(".github/workflows/quangpro-lab-ci.yml");
  assert.ok(merge.includes("ISMD5 lab CI (quangpro)"));
  assert.ok(merge.includes("LAB_RUNS="));
  assert.ok(merge.includes('("Lab CI " + $sha)'));
  assert.ok(merge.includes("Quangpro system validation"));
  assert.ok(merge.indexOf("LAB_RUNS=") < merge.indexOf("gh pr merge"));
  assert.doesNotMatch(merge, /automatic merge is intentionally skipped/);
  assert.match(lab, /pull_request:/);
  assert.match(lab, /github.event.pull_request.head.sha/);
  assert.match(lab, /github.event.pull_request.head.repo.full_name == github.repository/);
  assert.match(lab, /github.event.pull_request.user.id == github.repository_owner_id/);
  assert.match(lab, /github.event.pull_request.author_association == 'MEMBER'/);
  assert.match(lab, /persist-credentials: false/);
  assert.match(lab, /runs-on: ubuntu-24\.04/);
  assert.match(lab, /RUNNER_ENVIRONMENT" = github-hosted/);
  assert.doesNotMatch(lab, /runs-on:.*self-hosted|\/opt\/ismd5-ci|\/home\/ismd5-runner/);
  assert.match(lab, /docker run -d --name required-lab-mongo/);
  assert.match(lab, /db\.hello\(\)\.isWritablePrimary/);
  assert.match(lab, /command -v google-chrome \|\| command -v chromium/);
});

test("Lab unit diagnostics cannot mask test or log capture failures", t => {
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

test("deploy requires main CI and verified full Lab evidence, never a pull-request deployment", () => {
  const deploy = read(".github/workflows/deploy.yml");
  const triggers = deploy.split("on:\n")[1].split("permissions:")[0];
  assert.match(triggers, /workflow_dispatch:/);
  assert.doesNotMatch(triggers, /workflow_run:/);
  assert.match(deploy, /ISMD5_CI_VERIFIED_SHA/);
  assert.match(deploy, /needs: release-gate/);
  assert.match(deploy, /ci-production-gate/);
  const queue = read(".github/workflows/quangpro-lab-ci.yml").split("  queue-production:")[1];
  const release = read(".github/workflows/ci.yml").split("  release-routing:")[1];
  assert.match(release, /needs: \[native-contract, fast, assistant-contract\]/);
  assert.match(release, /needs\.fast\.result == 'success'/);
  assert.match(release, /needs\.assistant-contract\.result == 'success'/);
  assert.match(release, /github\.event_name != 'pull_request'/);
  assert.match(release, /ci-pr-lab-evidence\.cjs/);
  assert.match(release, /if printf '%s' "\$evidence" \| jq -e '\.reusable == true'/);
  assert.match(release, /gh workflow run deploy\.yml/);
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
  assert.match(gate, /Verifying full system Lab evidence for exact main SHA/);
  assert.match(gate, /ci-pr-lab-evidence\.cjs/);
  assert.match(gate, /Reused full PR lab run/);
  assert.match(gate, /event=workflow_dispatch/);
  assert.match(read(".github/workflows/ci.yml"), /gh workflow run quangpro-lab-ci\.yml/);
  assert.match(read(".github/workflows/ci.yml"), /-f suite=release -f sha="\$GITHUB_SHA" -f auto_deploy=true/);
  assert.match(read(".github/workflows/quangpro-lab-ci.yml"), /inputs\.sha == github\.sha/);
  assert.match(gate, /passed full post-merge system Lab run/);
  assert.match(deploy, /no_app_changes\)/);
  assert.match(deploy, /verified runtime baseline/);
});

test("main release routing dispatches deploy only for reusable proof and Lab otherwise", t => {
  const os = require("node:os");
  const { spawnSync } = require("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-release-routing-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = read(".github/workflows/ci.yml");
  const step = source.indexOf("      - name: Reuse verified PR lab or dispatch release verification");
  const start = source.indexOf("          set -Eeuo pipefail", step);
  const end = source.indexOf("\n      # Stage-1 portable", start);
  assert.ok(step >= 0 && start > step && end > start);
  const script = source
    .slice(start, end)
    .split("\n")
    .map(line => (line.startsWith("          ") ? line.slice(10) : line))
    .join("\n");
  const dispatched = path.join(dir, "dispatches");
  const summary = path.join(dir, "summary");
  fs.writeFileSync(
    path.join(dir, "node"),
    '#!/bin/sh\n[ "$MOCK_EVIDENCE_ERROR" != true ] || exit 42\nprintf "%s" "$MOCK_EVIDENCE"\n',
    { mode: 0o755 }
  );
  fs.writeFileSync(
    path.join(dir, "gh"),
    '#!/bin/sh\nif [ "$1" = api ]; then printf "%s\\n" "$MOCK_MAIN_SHA"; else printf "%s\\n" "$*" >> "$MOCK_DISPATCHES"; fi\n',
    { mode: 0o755 }
  );
  const sha = "a".repeat(40);
  const proof = {
    reusable: true,
    reason: "identical_tree",
    prNumber: 7,
    prHead: "b".repeat(40),
    tree: "c".repeat(40),
    runId: 43,
    runAttempt: 2
  };
  const run = (evidence, overrides = {}) => {
    fs.writeFileSync(dispatched, "");
    fs.writeFileSync(summary, "");
    const result = spawnSync("bash", ["-c", script], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: dir + path.delimiter + process.env.PATH,
        GITHUB_SHA: sha,
        GITHUB_REPOSITORY: "sample-team/widget",
        GITHUB_STEP_SUMMARY: summary,
        MOCK_EVIDENCE: evidence,
        MOCK_MAIN_SHA: sha,
        MOCK_DISPATCHES: dispatched,
        ...overrides
      }
    });
    return { ...result, dispatched: fs.readFileSync(dispatched, "utf8"), summary: fs.readFileSync(summary, "utf8") };
  };
  const delegated = run(JSON.stringify(proof), { RELEASE_OWNER: "admin" });
  assert.equal(delegated.status, 0, delegated.stderr);
  assert.equal(delegated.dispatched, "");
  const reused = run(JSON.stringify(proof));
  assert.equal(reused.status, 0, reused.stderr);
  assert.equal(
    reused.dispatched.trim(),
    `workflow run deploy.yml --repo sample-team/widget --ref main -f sha=${sha} -f source=auto`
  );
  assert.match(reused.summary, /actions\/runs\/43\/attempts\/2/);
  assert.match(reused.summary, /Tested PR commit/);
  const fallback = run(JSON.stringify({ reusable: false, reason: "source_tree_changed" }));
  assert.equal(fallback.status, 0, fallback.stderr);
  assert.equal(
    fallback.dispatched.trim(),
    `workflow run quangpro-lab-ci.yml --repo sample-team/widget --ref main -f suite=release -f sha=${sha} -f auto_deploy=true`
  );
  assert.match(fallback.summary, /source_tree_changed/);
  for (const evidence of ["{", "null", '{"reusable":"true"}']) {
    const denied = run(evidence);
    assert.notEqual(denied.status, 0, evidence);
    assert.equal(denied.dispatched, "");
  }
  const unavailable = run(JSON.stringify(proof), { MOCK_EVIDENCE_ERROR: "true" });
  assert.notEqual(unavailable.status, 0);
  assert.equal(unavailable.dispatched, "");
  const stale = run(JSON.stringify(proof), { MOCK_MAIN_SHA: "f".repeat(40) });
  assert.equal(stale.status, 0, stale.stderr);
  assert.equal(stale.dispatched, "");
});

test("full PR lab fails when mandatory database-transfer integration or browser tests are missing", t => {
  const os = require("node:os");
  const { spawnSync } = require("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-required-tests-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = read(".github/workflows/quangpro-lab-ci.yml");
  for (const name of ["Database-transfer unit and MongoDB integration", "Database-transfer real Chromium regression"]) {
    const step = source.indexOf("      - name: " + name);
    const start = source.indexOf("          set -euo pipefail", step);
    const nextStep = source.indexOf("\n      - name:", start);
    const end = nextStep < 0 ? source.indexOf("\n  queue-production:", start) : nextStep;
    assert.ok(step >= 0 && start > step && end > start);
    const script = source
      .slice(start, end)
      .replace(/\$\{\{ inputs\.suite \}\}/g, "")
      .split("\n")
      .map(line => (line.startsWith("          ") ? line.slice(10) : line))
      .join("\n");
    const result = spawnSync("bash", ["-c", script], { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 1, name + result.stderr);
    assert.match(result.stderr, /Missing required database-transfer/);
  }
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
  assert.ok(full.includes("if: inputs.production"));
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
  assert.ok(merge.includes("repos/$REPO/collaborators/$author/permission"));
  assert.ok(merge.includes("github.event.repository.id == github.repository_id"));
  assert.doesNotMatch(merge, /github\.repository_id\s*==\s*['"]?\d+|\.user\.login == "[^"]+"/);
  const full = read(".github/workflows/full-ci.yml");
  assert.ok(full.includes("cancel-in-progress: true"));
  const credential = read(".github/workflows/credentials-browser.yml");
  assert.ok(credential.includes("github.event.pull_request.draft == false"));
  assert.ok(credential.includes("!contains(github.event.pull_request.labels.*.name, 'full-ci-required')"));
  assert.ok(full.includes('node scripts/ci-live-reporter.js "$phase"'));
  const runner = read("scripts/ci-live-reporter.js");
  for (const command of ["npm run release:check", "npm run test:integration", "npm run test:passkey-browser"])
    assert.ok(runner.includes(command), command);
  assert.ok(read("package.json").includes("node scripts/ci-test-files.js browser --test-concurrency=1"));
  for (const file of ["credentials", "login-methods", "object-storage", "database-health"]) {
    assert.ok(fs.existsSync(path.join(root, `test/browser/${file}.test.js`)));
  }
  assert.ok(read("scripts/ci-fast.js").includes('add("test/unit/ci-auto-merge.test.js")'));
});

test("Android suites do not block repository merges", () => {
  const merge = read(".github/workflows/auto-merge.yml");
  assert.doesNotMatch(merge, /android-agent\.yml|ANDROID_RUNS|ANDROID_JOBS/);
  const gate = require("../../scripts/ci-required-suites.cjs");
  const suites = gate.selected(["android/agent/Main.kt", "android/native/build.gradle.kts", "locales/vi.json"]);
  assert.deepEqual(suites.find(suite => suite.workflow === "android-agent.yml").jobs, ["Android Agent APK"]);
  assert.ok(suites.every(suite => suite.workflow !== "android-automation.yml"));
  assert.ok(gate.selected(["services/realtime.js"]).every(suite => suite.workflow !== "android-agent.yml"));
});

test("auto merge requires a complete paginated file catalog", () => {
  const { spawnSync } = require("node:child_process");
  const workflow = read(".github/workflows/auto-merge.yml");
  assert.doesNotMatch(workflow, /gh pr diff/);
  const scope = workflow.slice(
    workflow.indexOf("          EXPECTED_FILES="),
    workflow.indexOf("          # Run only the trusted")
  );
  assert.match(scope, /\/files\?per_page=100/);
  const run = (pages, expected) =>
    spawnSync(
      "bash",
      [
        "-c",
        `set -euo pipefail
          gh() {
            [ "$1 $2 $3" = "api --paginate repos/owner/widget/pulls/478/files?per_page=100" ]
            cat
          }
          ${scope}`
      ],
      {
        encoding: "utf8",
        input: pages.map(page => JSON.stringify(page)).join("\n"),
        env: {
          ...process.env,
          REPO: "owner/widget",
          PR_NUMBER: "478",
          PR_REMOTE: JSON.stringify({ changed_files: expected })
        }
      }
    );
  const first = [{ filename: "docs/README.md" }];
  const second = [{ filename: "docs/moved.md", previous_filename: "android/agent/build.gradle" }];
  const complete = run([first, second], 2);
  assert.equal(complete.status, 0, complete.stderr);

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
    '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$MERGE_TEST_LOG"\ncase "$1 $2" in\n  \'pr view\') printf \'%s\\n\' "$PR_STUB_JSON";;\n  \'api repos/example/test/pulls/123\') printf \'%s\\n\' \'{"user":{"login":"example","type":"User"},"head":{"repo":{"id":78102345,"full_name":"example/test"},"sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"base":{"ref":"main","repo":{"id":78102345}},"labels":[]}\';;\n  \'api repos/example/test/collaborators/example/permission\') printf \'%s\\n\' \'{"permission":"write"}\';;\n  \'api \'*) printf \'%s\\n\' \'{"workflow_runs":[]}\';;\n  *) exit 95;;\nesac\n',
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
        REPO: "example/test",
        GITHUB_REPOSITORY_ID: "78102345"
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
  assert.match(merge, /- ISMD5 lab CI \(quangpro\)/);
  assert.match(merge, /- Backup recovery HTTP and browser lab/);
  assert.match(merge, /- Backup recovery image lab/);
  assert.match(ci, /timeout-minutes: 60/);
  assert.match(guard, /for attempt in \{1\.\.52\}/);
  assert.match(guard, /sleep 60/);
});
