require("../helpers/repository-env");
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const repo = path.resolve(__dirname, "../..");
const helper = path.join(repo, "scripts/release-scope.php");
const php = spawnSync("php", ["--version"]).status === 0;

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "release-scope-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  const write = (name, text = name) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  git("init", "-q", "-b", "main");
  git("config", "advice.detachedHead", "false");
  git("config", "user.name", "Release Scope Fixture");
  git("config", "user.email", "release-scope@example.invalid");
  const commit = message => {
    git("add", "-A");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  for (const name of ["Dockerfile", ".dockerignore"]) write(name, fs.readFileSync(path.join(repo, name)));
  write("app.js", "baseline");
  const base = commit("baseline");
  const analyze = (target, baseline = base, id = 78102345, directory = root) =>
    JSON.parse(execFileSync("php", [helper, "analyze", directory, baseline, target, String(id)], { encoding: "utf8" }));
  return { analyze, base, commit, git, root, write };
}

test(
  "verified baseline scope distinguishes identical trees, no-op and pending runtime across commits",
  { skip: !php },
  t => {
    const { analyze, base, commit, write } = fixture(t);
    assert.equal(analyze(base).state, "UP_TO_DATE");
    write("docs/TEST_PLAN.md");
    write("test/unit/fixture.test.js");
    const docs = commit("docs and tests only");
    const skipped = analyze(docs);
    assert.equal(skipped.state, "NO_APP_CHANGES");
    assert.equal(skipped.baselineSha, base);
    assert.equal(skipped.targetSha, docs);
    assert.equal(skipped.ahead, 1);
    assert.deepEqual(skipped.counts, { DOCS_ONLY: 1, TEST_ONLY: 1 });
    assert.match(skipped.analysisHash, /^[0-9a-f]{64}$/);
    write("public/app.js");
    write("examples/addons/demo/runtime.js");
    write("migrations/20261128_001_fixture.js");
    write("package-lock.json");
    write("config/runtime.js");
    const runtime = commit("release inputs");
    const required = analyze(runtime);
    assert.equal(required.state, "UPDATE_AVAILABLE");
    assert.equal(required.baselineSha, base);
    assert.equal(required.runtimeFileCount, 5);
    assert.equal(required.ahead, 2);
    assert.deepEqual(required.requiredActions, ["release", "migration_preflight", "backup"]);
  }
);

test(
  "release scope fences divergence, missing and shallow history and mismatched repository identity",
  { skip: !php },
  t => {
    const { analyze, base, commit, git, root, write } = fixture(t);
    write("app.js", "other");
    const next = commit("runtime");
    git("switch", "-q", "--detach", base);
    write("docs/review.md");
    const diverged = commit("different ancestry");
    const blocked = analyze(next, diverged);
    assert.equal(blocked.state, "BLOCKED");
    assert.equal(blocked.reason, "diverged_history");
    assert.equal(blocked.behind, 1);
    assert.equal(blocked.ahead, 1);
    assert.equal(analyze(next, "a".repeat(40)).state, "UNKNOWN");
    assert.equal(analyze(next, base, 1).state, "UNKNOWN");

    const shallow = path.join(root, "shallow");
    execFileSync("git", ["clone", "-q", "--depth=2", "file://" + root, shallow]);
    assert.equal(analyze(next, base, 78102345, shallow).state, "UNKNOWN");
    assert.equal(analyze(next, base, 78102345, shallow).complete, false);
  }
);

test("staged AWS scope checks the installed source before replacing host helpers", { skip: !php }, t => {
  const { root, base, commit, write } = fixture(t);
  write("app.js", "release");
  const target = commit("runtime");
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "aws-scope-"));
  t.after(() => fs.rmSync(stage, { recursive: true, force: true }));
  const script = path.join(stage, "release-scope.php");
  const installed = path.join(stage, "host", "verify-release-evidence.php");
  fs.mkdirSync(path.dirname(installed));
  fs.writeFileSync(
    script,
    fs.readFileSync(helper, "utf8").replace("/www/server/app-update/verify-release-evidence.php", installed)
  );
  const analyze = id =>
    JSON.parse(execFileSync("php", [script, "analyze", root, base, target, String(id)], { encoding: "utf8" }));
  // A release checkout cannot choose the trusted identity for its own deployment.
  write("scripts/verify-release-evidence.php", '<?php throw new Exception("untrusted checkout");');
  assert.equal(analyze(78102345).reason, "invalid_release_identity");
  fs.writeFileSync(installed, '<?php function releaseEvidenceSource() { return ["repositoryId" => 864201]; }');
  fs.chmodSync(installed, 0o600);
  assert.equal(analyze(78102345).reason, "invalid_release_identity");
  assert.equal(analyze(864201).state, "UPDATE_AVAILABLE");
  fs.chmodSync(installed, 0o666);
  assert.equal(analyze(864201).reason, "invalid_release_identity");
  fs.unlinkSync(installed);
  fs.symlinkSync(path.join(root, "scripts/verify-release-evidence.php"), installed);
  assert.equal(analyze(864201).reason, "invalid_release_identity");
});

test("scope file search and direct paging preserve the verification hash and full counts", { skip: !php }, t => {
  const { analyze, base, commit, root, write } = fixture(t);
  for (let i = 1; i <= 35; i++) write("docs/readme-" + String(i).padStart(2, "0") + ".md");
  write("app.js", "changed");
  const target = commit("scope table");
  const full = analyze(target);
  const selected = JSON.parse(
    execFileSync(
      "php",
      [
        "-r",
        'require $argv[1]; echo json_encode(releaseScopeAnalyze($argv[2], $argv[3], $argv[4], 78102345, 20, ["limit" => 10, "q" => "README"]));',
        helper,
        root,
        base,
        target
      ],
      { encoding: "utf8" }
    )
  );
  assert.equal(selected.complete, true);
  assert.equal(selected.analysisHash, full.analysisHash);
  assert.equal(selected.state, full.state);
  assert.deepEqual(selected.counts, full.counts);
  assert.equal(selected.matched, 35);
  assert.equal(selected.files.length, 10);
  assert.equal(selected.files[0].path, "docs/readme-21.md");
});

test("release scope handles reverts, old rename paths, mode changes and untrusted Git entries", { skip: !php }, t => {
  const { analyze, base, commit, git, root, write } = fixture(t);
  write("app.js", "edited");
  const edit = commit("runtime change");
  git("revert", "--no-edit", edit);
  const reverted = analyze(git("rev-parse", "HEAD"));
  assert.equal(reverted.state, "NO_APP_CHANGES");
  assert.equal(reverted.fileCount, 0);
  assert.equal(reverted.ahead, 2);

  git("mv", "app.js", "app-renamed.js");
  fs.chmodSync(path.join(root, "app-renamed.js"), 0o755);
  const renamed = commit("rename and chmod");
  assert.deepEqual(
    analyze(renamed).files.map(file => [file.path, file.change]),
    [
      ["app-renamed.js", "A"],
      ["app.js", "D"]
    ]
  );
  fs.chmodSync(path.join(root, "app-renamed.js"), 0o644);
  const modeChanged = commit("mode-only");
  assert.equal(analyze(modeChanged, renamed).files[0].scope, "APP_RUNTIME");

  write("docs/line\n<script>.md");
  fs.symlinkSync("../app-renamed.js", path.join(root, "docs/link.md"));
  git("add", "-A");
  git("update-index", "--add", "--cacheinfo", "160000," + base + ",docs/embedded");
  git("commit", "-qm", "unsafe entries");
  const invalid = analyze(git("rev-parse", "HEAD"));
  assert.equal(invalid.state, "BLOCKED");
  assert.equal(invalid.counts.UNKNOWN, 3);
  assert.ok(invalid.files.every(file => !file.path.includes("\n")));
});

test("reviewed Operations CI revisions are no-op and production contracts are release inputs", { skip: !php }, t => {
  const { analyze, commit, write } = fixture(t);
  const historic = execFileSync(
    "php",
    [
      "-r",
      'require $argv[1]; echo releaseScopePath(".github/workflows/operations-ci.yml", "100644", "100644", ...RELEASE_SCOPE_OPERATIONS_CI);',
      helper
    ],
    { encoding: "utf8" }
  );
  assert.equal(historic, "CI_ONLY");
  write(".github/workflows/operations-ci.yml");
  write(".github/workflows/deploy.yml");
  write("docs/CI_POLICY.md");
  const infra = analyze(commit("unreviewed workflow and shipped runbook"));
  assert.equal(infra.state, "UPDATE_AVAILABLE");
  assert.deepEqual(infra.counts, { INFRA_DEPLOY: 2, APP_RUNTIME: 1 });
  write("docker-compose.yml");
  const data = analyze(commit("compose migration"));
  assert.equal(data.state, "BLOCKED");
  assert.deepEqual(data.requiredActions, ["review_data_plane"]);
});

test("versioned deployment evidence is bound to the run and verifies delayed Fleet convergence", { skip: !php }, () => {
  const baseline = "1".repeat(40);
  const target = "2".repeat(40);
  const policy = "3".repeat(64);
  const run = {
    repository: "sample-org/widget",
    runId: 42,
    attempt: 1,
    sha: target,
    status: "completed",
    conclusion: "success"
  };
  const at = "2026-11-28T01:00:30Z";
  const event = {
    version: 1,
    repositoryId: 78102345,
    repository: run.repository,
    runId: run.runId,
    attempt: 1,
    sha: target,
    targetSha: target,
    baselineSha: baseline,
    analysisHash: policy,
    policyVersion: policy,
    environment: "production",
    phase: "no_app_changes",
    deploymentPerformed: false,
    observedAt: at,
    runtime: { state: "VERIFIED", deployedSha: baseline, image: "sha256:" + policy }
  };
  const project = (runValue = run, eventValue = event, release = {}) =>
    JSON.parse(
      execFileSync(
        "php",
        [
          "-r",
          "require $argv[1]; echo json_encode(productionRunResult(...json_decode($argv[2], true)));",
          path.join(repo, "scripts/production-updates.php"),
          JSON.stringify([runValue, eventValue, release])
        ],
        { encoding: "utf8" }
      )
    );
  assert.equal(project().outcome, "no_app_changes");
  assert.equal(project(run, { sha: target, phase: "deployed" }).outcome, "success_unverified");
  assert.equal(project(run, { ...event, observedAt: "invalid" }).outcome, undefined);
  assert.equal(project(run, { ...event, phase: "up_to_date" }).outcome, undefined);
  assert.equal(project(run, { ...event, runtime: { ...event.runtime, image: "unknown" } }).outcome, undefined);
  assert.equal(project(run, { ...event, attempt: 2 }).outcome, undefined);
  assert.equal(project(run, { ...event, repository: "old-owner/widget" }).outcome, undefined);
  assert.equal(project(run, { ...event, runtime: { ...event.runtime, state: "DRIFT" } }).outcome, undefined);
  const pending = { ...event, phase: "post_verification_pending", deploymentPerformed: true };
  const runtime = { ...event.runtime, deployedSha: target, verifiedAt: "2026-11-28T01:00:45Z" };
  assert.equal(project(run, pending).outcome, "post_verification_pending");
  assert.equal(project(run, pending, { repository: run.repository, runtime }).outcome, "deployed");
  const partial = {
    ...pending,
    phase: "deployed",
    runtime,
    recoveryCoordinator: { state: "failed", reason: "recovery_coordinator_lock_timeout" }
  };
  const failure = { ...run, conclusion: "failure" };
  assert.equal(project(failure, partial).outcome, "recovery_coordinator_pending");
  assert.equal(project(failure, partial).host.runtime.deployedSha, target);
  assert.equal(project(failure, { ...partial, attempt: 2 }).outcome, undefined);
  assert.equal(
    project(run, pending, { repository: run.repository, runtime: { ...runtime, verifiedAt: undefined } }).outcome,
    "post_verification_pending"
  );
  assert.equal(project({ ...run, conclusion: "cancelled" }, pending).outcome, null);
  assert.equal(
    project(run, pending, { repository: run.repository, runtime: { ...runtime, verifiedAt: "2026-11-28T00:00:00Z" } })
      .outcome,
    "post_verification_pending"
  );
});

test("oversized Git diffs fail closed and a policy change changes the evidence hash", { skip: !php }, t => {
  const { analyze, base, commit, root, write } = fixture(t);
  write("docs/review.md");
  const target = commit("docs");
  const initial = analyze(target);
  const adjusted = path.join(root, "another-policy.php");
  fs.copyFileSync(
    path.join(path.dirname(helper), "verify-release-evidence.php"),
    path.join(root, "verify-release-evidence.php")
  );
  fs.writeFileSync(adjusted, fs.readFileSync(helper, "utf8") + "\n// Revised review policy\n");
  const next = JSON.parse(
    execFileSync("php", [adjusted, "analyze", root, base, target, "78102345"], { encoding: "utf8" })
  );
  assert.notEqual(initial.policyVersion, next.policyVersion);
  assert.notEqual(initial.analysisHash, next.analysisHash);
  for (let number = 0; number < 5001; number++) write("test/scope-limit/" + number + ".txt");
  const oversized = analyze(commit("too many tree entries"));
  assert.equal(oversized.state, "UNKNOWN");
  assert.equal(oversized.complete, false);
  assert.equal(oversized.counts, null);
});

test(
  "runtime health and active Fleet evidence reject drift without changing the observed primary SHA",
  { skip: !php },
  t => {
    const { base, root } = fixture(t);
    const fleet = path.join(root, "vps-primary-agent.php");
    fs.writeFileSync(
      fleet,
      `<?php
function vpRuntime() {
  return ['app' => vpApp(), 'release' => ['sha' => getenv('FIXTURE_SHA'), 'image' => 'sha256:' . str_repeat('a', 64)],
    'environment' => []];
}
function vpProfile() { return ['ingressActive' => true, 'proxyStarted' => true]; }
function vpApp() { return ['Id' => 'primary-id', 'State' => ['Health' => ['Status' => 'healthy']]]; }
function vpProbes($profile) {
  $sha = getenv('FIXTURE_SHA');
  return ['primary' => ['sha' => $sha, 'ready' => true],
    'peer' => ['sha' => getenv('FIXTURE_SCENARIO') === 'mixed' ? str_repeat('b', 40) : $sha,
      'ready' => getenv('FIXTURE_SCENARIO') !== 'offline']];
}
`
    );
    const verify = scenario =>
      JSON.parse(
        execFileSync(
          "php",
          ["-r", "require $argv[1]; echo json_encode(releaseScopeRuntime($argv[2], $argv[3]));", helper, base, root],
          { encoding: "utf8", env: { ...process.env, FIXTURE_SHA: base, FIXTURE_SCENARIO: scenario } }
        )
      );
    assert.equal(verify("healthy").state, "VERIFIED");
    for (const scenario of ["offline", "mixed"]) {
      const evidence = verify(scenario);
      assert.equal(evidence.state, "DRIFT");
      assert.equal(evidence.reason, "fleet_runtime_drift");
      assert.equal(evidence.deployedSha, base);
      assert.equal(evidence.verifiedAt, null);
    }
  }
);

test(
  "independent GHCR workflow changes require separate verification without rebuilding AWS source",
  { skip: !php },
  t => {
    const { analyze, commit, write } = fixture(t);
    write(".github/workflows/portable-build-ghcr.yml");
    write("scripts/ci/ghcr-production-mode-guard.sh");
    const independent = analyze(commit("separate GHCR workflow"));
    assert.equal(independent.state, "NO_APP_CHANGES");
    assert.equal(independent.runtimeFileCount, 0);
    assert.deepEqual(independent.counts, { INDEPENDENT_PIPELINE: 2 });
    assert.deepEqual(independent.requiredActions, ["independent_pipeline"]);
    write("app.js", "runtime backlog");
    const mixed = analyze(commit("runtime"));
    assert.equal(mixed.state, "UPDATE_AVAILABLE");
    assert.deepEqual(mixed.requiredActions, ["release", "independent_pipeline"]);
  }
);

test("the managed Messenger bridge and its Python lock always require a release", { skip: !php }, t => {
  const { analyze, base, commit, write } = fixture(t);
  write("integrations/facebook/managed.py");
  write("integrations/facebook/requirements.lock");
  write("docs/FACEBOOK_MESSENGER.md");
  const target = commit("bridge and docs");
  const result = analyze(target, base);
  assert.equal(result.state, "UPDATE_AVAILABLE");
  assert.deepEqual(result.counts, { APP_RUNTIME: 2, DOCS_ONLY: 1 });
  write("Dockerfile", fs.readFileSync(path.join(repo, "Dockerfile"), "utf8") + "\nCOPY docs/ /app/docs/\n");
  const changed = commit("change image inputs");
  assert.equal(analyze(changed, target).counts.INFRA_DEPLOY, 1);
  write("docs/FACEBOOK_MESSENGER.md", "changed");
  assert.equal(analyze(commit("changed shipped docs"), changed).state, "UPDATE_AVAILABLE");
});

test("the audited Docker contract keeps shipped docs and changed exclusions in release scope", { skip: !php }, t => {
  const { analyze, commit, write } = fixture(t);
  write("DEPLOYMENT.md", "shipped assistant runbook");
  const deployment = commit("shipped runbook");
  const deploymentDocs = analyze(deployment);
  assert.equal(deploymentDocs.state, "UPDATE_AVAILABLE");
  assert.equal(deploymentDocs.counts.APP_RUNTIME, 1);

  const shipped = fs.readFileSync(path.join(repo, ".dockerignore"), "utf8").match(/^!docs\/[^/\n]+\.md$/gm);
  assert.ok(shipped.includes("!docs/DOCKER_ADMIN_OPERATIONS.md"));
  assert.ok(shipped.includes("!docs/RECOVERY_CENTER.md"));
  for (const file of shipped) write(file.slice(1));
  const runbooks = analyze(commit("all shipped runbooks"), deployment);
  assert.equal(runbooks.state, "UPDATE_AVAILABLE");
  assert.equal(runbooks.counts.APP_RUNTIME, shipped.length);

  write(".dockerignore", "node_modules\n");
  const notAudited = commit("new Docker context");
  write("docs/fixture.md");
  write("test/fixture.js");
  const after = analyze(commit("files after the Docker context changed"), notAudited);
  assert.equal(after.state, "UPDATE_AVAILABLE");
  assert.equal(after.counts.APP_RUNTIME, 2);
});

test("release file pages retain the same decision and full counts", { skip: !php }, t => {
  const { analyze, base, commit, root, write } = fixture(t);
  for (let i = 0; i < 85; i++) write("docs/page-" + String(i).padStart(2, "0") + ".md");
  const target = commit("paginated change");
  const first = analyze(target);
  const last = JSON.parse(
    execFileSync("php", [helper, "analyze", root, base, target, "78102345", "80"], { encoding: "utf8" })
  );
  assert.equal(first.files.length, 40);
  assert.equal(last.files.length, 5);
  assert.equal(last.files[0].path, "docs/page-80.md");
  assert.equal(last.analysisHash, first.analysisHash);
  assert.deepEqual(last.counts, first.counts);
  assert.equal(last.fileCount, 85);
});
