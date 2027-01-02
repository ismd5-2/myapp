require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { createRequire } = require("node:module");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("rollback worker requires the selected checkout and runtime to agree before recording success", t => {
  if (spawnSync("php", ["--version"]).error) return t.skip("PHP is required for the update-agent fixture");
  const worker = read("scripts/update-agent.php").split("function runWorker(")[1].split("\nif (($argv[1]")[0];
  const original = "a".repeat(40);
  const target = "b".repeat(40);
  for (const mode of ["verified", "mismatch"]) {
    const fixture = `<?php
const STATE_DIR = '/unused-fixture';
const STATE_FILE = STATE_DIR . '/current.json';
$checkout = $runtime = '${original}';
$states = $history = $events = [];
function readJson(string $file): array {
    return ['id' => 'test-12345678', 'status' => 'queued', 'action' => 'rollback', 'target' => '${target}'];
}
function awsUpdateHost(): bool { return false; }
function git(array $args): string { return $GLOBALS['checkout']; }
function updateRuntimeSha(): string { $GLOBALS['events'][] = 'runtime'; return $GLOBALS['runtime']; }
function makeBackup(): string { $GLOBALS['events'][] = 'backup'; return 'test-backup'; }
function runDeploy(string $target, string $log): void {
    $GLOBALS['events'][] = 'deploy';
    $GLOBALS['checkout'] = $target;
    if ('${mode}' === 'verified') $GLOBALS['runtime'] = $target;
}
function writeState($id, $action, $target, $from, $backup, $state): void {
    $GLOBALS['states'][] = $state + ['target' => $target, 'from' => $from, 'backup' => $backup];
}
function appendHistory(array $item): void { $GLOBALS['history'][] = $item; }
register_shutdown_function(function () { echo json_encode(['states' => $GLOBALS['states'], 'history' => $GLOBALS['history'], 'events' => $GLOBALS['events']]); });
function runWorker(${worker}
runWorker(['fixture', '--worker', 'test-12345678', 'rollback', '${target}']);`;
    const result = spawnSync("php", [], { input: fixture, encoding: "utf8" });
    assert.equal(result.status, mode === "verified" ? 0 : 1, result.stderr);
    const data = JSON.parse(result.stdout);
    const last = data.history[0];
    assert.deepEqual(data.events, ["runtime", "backup", "deploy", "runtime"]);
    assert.equal(last.fromCommit, original);
    assert.equal(last.target, target);
    assert.equal(last.toCommit, target);
    assert.equal(last.backupId, "test-backup");
    assert.equal(last.status, mode === "verified" ? "success" : "failed");
    assert.equal(data.states.at(-1).status, last.status);
    if (mode === "verified") assert.equal(last.runtimeSha, target);
    else assert.equal(last.message, "rollback_runtime_mismatch");
  }
});

test("system updater exposes only a strict forced-command SSH surface", () => {
  const service = require("../../services/systemUpdates");
  assert.equal(service.allowed("check"), true);
  assert.equal(service.allowed("status"), true);
  assert.equal(service.allowed("history"), true);
  assert.equal(service.allowed("update-email-status"), true);
  assert.equal(service.allowed("update-email-status origin"), false);
  assert.equal(service.allowed("update-notes " + "a".repeat(40) + " " + "b".repeat(40)), true);
  assert.equal(service.allowed("update-notes HEAD main"), false);
  assert.equal(service.allowed("update-notes " + "a".repeat(40) + " " + "b".repeat(40) + ";id"), false);
  assert.equal(service.allowed("deploy"), true);
  assert.equal(service.allowed("production-status"), true);
  assert.equal(service.allowed("production-setup-status"), true);
  assert.equal(service.allowed("production-deploy " + "a".repeat(40)), true);
  assert.equal(service.allowed("production-setup stage previous-user/widget " + "a".repeat(32)), true);
  const verifiedStage = "production-setup stage previous-user/widget " + "a".repeat(32) + " " + "b".repeat(24);
  assert.equal(service.allowed(verifiedStage + " 12"), true);
  assert.equal(service.allowed(verifiedStage + " 0"), false);
  assert.equal(service.allowed(verifiedStage.replace(" stage ", " retry ") + " 12"), false);
  const restore = "production-setup restore earlier-org/widget " + "a".repeat(32);
  assert.equal(service.allowed(restore + " 0"), true);
  assert.equal(service.allowed(restore + " 123"), true);
  assert.equal(service.allowed(restore), false);
  assert.equal(service.allowed(restore + " 123;id"), false);
  assert.equal(service.allowed("production-setup activate previous-user/widget ISMD5_PROD_AAAAAAAAAAAAAAAA_"), true);
  assert.equal(
    service.allowed("production-setup activate sample-team/widget ISMD5_PROD_PUBLIC_AAAAAAAAAAAAAAAA_"),
    true
  );
  assert.equal(
    service.allowed("production-setup retry previous-user/widget ISMD5_PROD_AAAAAAAAAAAAAAAA_ " + "a".repeat(32)),
    true
  );
  assert.equal(service.allowed("production-setup cancel previous-user/widget ISMD5_PROD_AAAAAAAAAAAAAAAA_"), true);
  assert.equal(service.allowed("production-setup activate previous-user/widget"), false);
  assert.equal(service.allowed("production-setup stage previous-user/widget;id"), false);
  assert.equal(service.allowed("rollback " + "a".repeat(40)), true);
  assert.equal(service.allowed("rollback-check " + "a".repeat(40)), true);
  assert.equal(service.allowed("rollback-check HEAD"), false);
  for (const value of [
    "bash",
    "deploy; id",
    "rollback HEAD",
    "rollback " + "a".repeat(39),
    "rollback " + "a".repeat(40) + " && id"
  ])
    assert.equal(service.allowed(value), false, value);

  const source = read("services/systemUpdates.js");
  assert.match(source, /fingerprintRejected = fingerprint\(key\) !== config\.expectedFingerprint/);
  assert.match(source, /UPDATE_SSH_PRIVATE_KEY/);
  assert.doesNotMatch(source, /docker\.sock|child_process/);
});

test("host updater validates commands and rollback targets against recent origin/main history", () => {
  const agent = read("scripts/update-agent.php");
  assert.match(agent, /\^rollback \(\[0-9a-f\]\{40\}\)\$\/i/);
  assert.match(agent, /merge-base --is-ancestor/);
  assert.match(agent, /logRange\('origin\/main', 100\)/);
  assert.match(agent, /command_not_allowed/);
  assert.match(agent, /\/www\/server\/app-update/);
  assert.match(agent, /SSH_ORIGINAL_COMMAND/);
});

test("host updater creates a data backup before rollback and preserves runtime across source rollback", () => {
  const agent = read("scripts/update-agent.php");
  assert.match(agent, /pre-version-rollback/);
  assert.ok(agent.indexOf("$backupId = makeBackup();") < agent.indexOf("runDeploy($target, $logFile, $rollback);"));
  const aws = read("scripts/ci/aws-source-release.py");
  assert.match(
    aws,
    /journal = runtime\.prepare_journal\(image, sha\)[\s\S]+?runtime\.verify_rollback_migrations\(\)[\s\S]+?runtime\.mark\(journal, "transitioning"\)/
  );
  assert.match(agent, /RUNTIME_DIR \. '\/deploy\.sh'/);
  assert.match(agent, /if \(\$action === 'deploy'\) \{\s*syncRuntime\(\);/);
  assert.match(agent, /APP_DIR \. '\/scripts\/update-agent\.php'/);
});

test("update manager uses incremental Socket.IO patches and does not expose Docker socket", () => {
  const realtime = read("services/realtime.js");
  const service = read("services/systemUpdates.js");
  const frontend = read("admin-assets/js/admin-updates.js");
  const configuration = read("admin-assets/js/admin-github-configuration.js");
  const compose = read("docker-compose.yml");
  new vm.Script(frontend);
  assert.match(realtime, /system:updates-watch/);
  assert.match(frontend, /socket\?\.on\("system:updates:meta"/);
  assert.match(frontend, /socket\?\.on\("system:updates:state"/);
  assert.match(frontend, /socket\?\.on\("system:updates:log"/);
  assert.match(frontend, /socket\?\.on\("system:updates:history"/);
  assert.match(frontend, /socket\.emit\("system:updates-watch"/);
  assert.doesNotMatch(frontend, /socket\?\.on\("system:updates"/);
  assert.doesNotMatch(service, /emit\("system:updates",/);
  assert.doesNotMatch(frontend, /setInterval/);
  assert.match(configuration, /if \(!setupInProgress\(\) \|\| setupRead\) return/);
  assert.match(configuration, /App\.request\(configPath, \{ signal: controller.signal \}\)/);
  assert.match(compose, /system_update_key:ro/);
  assert.doesNotMatch(compose, /docker\.sock/);
});

function deploymentFixture() {
  const window = {};
  vm.runInNewContext(read("admin-assets/js/admin-release-progress.js"), { window });
  const now = Date.parse("2026-12-20T12:00:00Z");
  const at = new Date(now).toISOString();
  const source = { repository: "sample-team/widget", repositoryId: 727 };
  const baselineSha = "a".repeat(40);
  const targetSha = "b".repeat(40);
  const release = {
    ...source,
    generation: "c".repeat(64),
    state: "UPDATE_AVAILABLE",
    remoteSha: targetSha,
    evaluatedSha: targetSha,
    remoteObservedAt: at,
    runtime: { state: "VERIFIED", deployedSha: baselineSha, verifiedAt: at },
    analysis: { complete: true, baselineSha, targetSha, analysisHash: "d".repeat(64) }
  };
  const data = {
    available: true,
    release,
    current: { sha: baselineSha },
    latest: { sha: targetSha },
    ci: { verified: true, sha: targetSha },
    safety: { checkedAt: at, blocker: null }
  };
  const production = { ...source, generation: "e".repeat(64), historyObservedAt: now / 1000, runs: [] };
  const check = (time = now) => window.AdminReleaseProgress.productionReadiness(data, production, time);
  return { now, data, release, production, check };
}

test("production approval expires when the oldest required observation exceeds 90 seconds", () => {
  const { now, production, check } = deploymentFixture();
  production.historyObservedAt -= 15;
  const { approval, expiresAt } = check();
  assert.ok(approval);
  assert.equal(expiresAt, now + 75001);
  assert.equal(check(expiresAt - 1).approval, approval);
  assert.equal(check(expiresAt).historyOk, false);
  assert.equal(check(expiresAt).approval, null);
  assert.equal(check(now + 90001).scope, "UNKNOWN");
  assert.equal(check(now - 5001).approval, null);
});

test("production requires matching source, runtime, analysis, CI and unlocked recovery", () => {
  const { data, release, production, check } = deploymentFixture();
  for (const [field, target, key, value] of [
    ["runtimeOk", data.current, "sha", data.latest.sha],
    ["targetOk", data.latest, "sha", data.current.sha],
    ["targetOk", release.analysis, "baselineSha", data.latest.sha],
    ["targetOk", release.analysis, "targetSha", data.current.sha],
    ["targetOk", release, "evaluatedSha", data.current.sha],
    ["ciOk", data.ci, "sha", data.current.sha],
    ["ciOk", data.ci, "verified", false],
    ["sourceOk", production, "repositoryId", 728],
    ["sourceOk", production, "repository", "sample-team/other"],
    ["historyOk", production, "error", { reason: "github_rate_limited" }],
    ["historyOk", production, "transportError", { reason: "host_timeout" }],
    ["safetyOk", data, "safety", null],
    ["safetyOk", data.safety, "blocker", "backup_busy"],
    ["safetyOk", data.safety, "checkedAt", "2026-12-20T11:58:29Z"],
    ["busy", data, "state", { status: "running" }],
    ["busy", production, "runs", [{ status: "in_progress" }]],
    ["busy", production, "runs", [{ status: "requested_unconfirmed" }]]
  ]) {
    const original = target[key];
    target[key] = value;
    const result = check();
    assert.equal(result[field], field === "busy", key);
    assert.equal(result.approval, null, key);
    target[key] = original;
  }
});

test("production approval survives an observation refresh but changes with either profile or the analysis", () => {
  const { now, release, data, production, check } = deploymentFixture();
  const { approval } = check();
  assert.ok(approval);
  const at = new Date(now + 1000).toISOString();
  release.runtime.verifiedAt = release.remoteObservedAt = data.safety.checkedAt = at;
  production.historyObservedAt++;
  assert.equal(check(now + 1000).approval, approval);
  for (const [target, key] of [
    [release, "generation"],
    [production, "generation"],
    [release.analysis, "analysisHash"]
  ]) {
    const original = target[key];
    target[key] = "f".repeat(64);
    const changed = check(now + 1000).approval;
    assert.ok(changed);
    assert.notEqual(changed, approval, key);
    target[key] = original;
  }
});

test("update delta helpers append only new log/history content", () => {
  const service = require("../../services/systemUpdates");

  assert.deepEqual(service.logPatch("", "a\nb"), { mode: "replace", text: "a\nb" });
  assert.equal(service.logPatch("a\nb", "a\nb"), null);
  assert.deepEqual(service.logPatch("a\nb", "a\nb\nc"), { mode: "append", text: "\nc" });
  assert.deepEqual(service.logPatch("a\nb\nc", "b\nc\nd"), { mode: "append", text: "\nd" });
  assert.deepEqual(service.logPatch("a\nb", "x\ny"), { mode: "replace", text: "x\ny" });

  assert.deepEqual(
    service.newHistory(
      [{ id: "old" }],
      [
        { id: "new", status: "success" },
        { id: "old", status: "success" }
      ]
    ),
    [{ id: "new", status: "success" }]
  );

  const meta = service.metaPayload({
    available: true,
    current: { sha: "a" },
    latest: { sha: "b" },
    changeSummary: { baselineSha: "a", targetSha: "b", items: ["Changed"] },
    state: { id: "job", log: "secret deploy log" },
    history: [{ id: "history" }]
  });
  assert.deepEqual(meta.changeSummary.items, ["Changed"]);
  assert.equal(meta.state, undefined);
  assert.equal(meta.history, undefined);
  assert.doesNotMatch(JSON.stringify(meta), /secret deploy log/);
});

test("idle update page only polls GitHub and stops polling after the last watcher", () => {
  const source = read("services/systemUpdates.js");
  assert.match(source, /if \(\["queued", "running"\]\.includes\(data\?\.state\?\.status\)\) startTimer\(\)/);
  assert.match(source, /else stopTimer\(\)/);
  assert.doesNotMatch(source, /watchers\.add\(socket\);\s*startTimer\(\);/);
  assert.match(source, /productionTimer = setInterval/);
  assert.match(source, /!watchers.size\) \{\s*stopTimer\(\);\s*clearInterval\(productionTimer\)/);
});

test("frontend patches progress/log and keeps a sorted bounded history", () => {
  const frontend = read("admin-assets/js/admin-updates.js");
  assert.match(frontend, /progressLog\.update\(String\(patch\.text \|\| ""\), patch\.mode === "append"\)/);
  assert.match(frontend, /historyList\.replaceChildren\(\.\.\.retained\.map\(makeHistoryRow\)\)/);
  assert.match(frontend, /\.slice\(0, 30\)/);
  assert.match(frontend, /versionsPager = App\.ui\.snapshotTable\(/);
  assert.match(frontend, /versionsPager\?\.destroy\(\)/);
  assert.doesNotMatch(frontend, /progressBody\.replaceChildren/);
  assert.doesNotMatch(frontend, /render\(data\)/);
});

test("admin update API requires explicit deploy and rollback confirmations", () => {
  const router = read("routers/adminUpdates.js");
  for (const route of [
    "/system/updates",
    "/system/updates/check",
    "/system/updates/deploy",
    "/system/updates/rollback"
  ])
    assert.ok(router.includes(route), route);
  assert.match(router, /req\.body\?\.confirm !== "DEPLOY"/);
  assert.match(router, /req\.body\?\.confirm !== "ROLLBACK"/);
  assert.match(router, /\^\[0-9a-f\]\{40\}\$\/i/);
});

test("connection workflow verifies repository scope and exact main before the SSH jobs", async t => {
  const workflow = read(".github/workflows/production-connection-check.yml");
  const validation = workflow.match(/\n        run: \|\n([\s\S]+?)\n  verify:/)?.[1];
  assert.ok(validation, "workflow validation step is required");
  assert.match(workflow, /\npermissions:\n  contents: read\n\njobs:/);
  assert.match(workflow, /\n  verify:\n    needs: validate/);
  assert.match(
    workflow,
    /\n  verify-isolated:\n    needs: validate[\s\S]+?environment: .*'quangit-production-public' \|\| 'ismd5-production-public' \}\}\n/
  );
  const fakeGh = `
    gh() {
      [[ "$1" == api && "$3" == --jq && "$#" == 4 ]] || return 2
      case "$2" in
        repos/example/approved-source) jq -r "$4" <<< "$MOCK_REPO" ;;
        repos/example/approved-source/branches/main) jq -r "$4" <<< "$MOCK_BRANCH" ;;
        repos/example/approved-source/git/ref/heads/main) jq -r "$4" <<< "$MOCK_REF" ;;
        *) return 2 ;;
      esac
    }
  `;
  const sha = "a".repeat(40);
  const repository = "example/approved-source";
  const scopedId = "76543210";
  const legacyId = "78102345";
  for (const privateRepo of [true, false]) {
    const scopedRepo = { id: Number(scopedId), full_name: repository, private: privateRepo };
    const branch = { name: "main", protected: true, commit: { sha } };
    const env = {
      PATH: process.env.PATH,
      GITHUB_EVENT_NAME: "workflow_dispatch",
      GITHUB_REF: "refs/heads/main",
      GITHUB_REPOSITORY_ID: scopedId,
      GITHUB_REPOSITORY: repository,
      APPROVED_REPOSITORY_ID: scopedId,
      REQUESTED_REPOSITORY_ID: scopedId,
      PRIVATE_REPOSITORY: String(privateRepo),
      CANDIDATE: "ISMD5_PROD_" + (privateRepo ? "" : "PUBLIC_") + "A".repeat(16) + "_",
      GITHUB_SHA: sha,
      TARGET_SHA: sha,
      OPERATION_ID: "b".repeat(32),
      CREDENTIAL_DIGEST: "c".repeat(64),
      MOCK_REPO: JSON.stringify(scopedRepo),
      MOCK_BRANCH: JSON.stringify(branch),
      MOCK_REF: JSON.stringify({ object: { sha } })
    };
    const legacy = {
      APPROVED_REPOSITORY_ID: "",
      REQUESTED_REPOSITORY_ID: "",
      GITHUB_REPOSITORY_ID: legacyId,
      MOCK_REPO: JSON.stringify({ ...scopedRepo, id: Number(legacyId) })
    };
    const cases = [
      ["approved exact main", {}, true],
      ["legacy exact main", legacy, true],
      ["GitHub identity without a manual pin", { APPROVED_REPOSITORY_ID: "", REQUESTED_REPOSITORY_ID: "" }, true],
      ["App selection without a manual pin", { APPROVED_REPOSITORY_ID: "" }, true],
      [
        "wrong App selection without a manual pin",
        { APPROVED_REPOSITORY_ID: "", REQUESTED_REPOSITORY_ID: legacyId },
        false
      ],
      ["missing requested ID", { REQUESTED_REPOSITORY_ID: "" }, false],
      ["wrong requested ID", { REQUESTED_REPOSITORY_ID: legacyId }, false],
      ["copied scope", { APPROVED_REPOSITORY_ID: legacyId }, false],
      ["wrong API ID", { MOCK_REPO: legacy.MOCK_REPO }, false],
      ["wrong API name", { MOCK_REPO: JSON.stringify({ ...scopedRepo, full_name: "example/other" }) }, false],
      ["visibility changed", { MOCK_REPO: JSON.stringify({ ...scopedRepo, private: !privateRepo }) }, false],
      ["unprotected main", { MOCK_BRANCH: JSON.stringify({ ...branch, protected: false }) }, false],
      ["main advanced", { MOCK_BRANCH: JSON.stringify({ ...branch, commit: { sha: "d".repeat(40) } }) }, false],
      ["workflow SHA differs", { GITHUB_SHA: "d".repeat(40) }, false],
      ["feature branch", { GITHUB_REF: "refs/heads/test" }, false],
      ["wrong event", { GITHUB_EVENT_NAME: "push" }, false],
      ["no operation digest", { CREDENTIAL_DIGEST: "" }, false]
    ];
    for (const [name, overrides, expected] of cases) {
      await t.test((privateRepo ? "Private" : "Public") + " · " + name, () => {
        const result = spawnSync("bash", ["-c", fakeGh + validation], {
          env: { ...env, ...overrides },
          encoding: "utf8",
          timeout: 3000
        });
        assert.ifError(result.error);
        assert.equal(result.status === 0, expected, result.stderr);
      });
    }
  }
});

test("production updates correlate requests, verify the candidate, and accept current GitHub installation tokens", t => {
  const { spawnSync } = require("node:child_process");
  if (spawnSync("php", ["-v"]).status !== 0) return t.skip("PHP CLI is unavailable");
  const result = spawnSync("php", ["test/fixtures/production-updates.php"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /production update assertions passed/);
});

test("Production CI observer binds public and private evidence to the applied App context", t => {
  if (spawnSync("php", ["-v"]).status !== 0) return t.skip("PHP CLI is unavailable");
  const result = spawnSync("php", ["test/fixtures/production-ci-observer.php"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /production CI observer public\/private assertions passed/);

  const denied = spawnSync("php", ["scripts/production-ci-observer.php"], {
    cwd: root,
    env: { ...process.env, SSH_ORIGINAL_COMMAND: "deploy" },
    encoding: "utf8"
  });
  assert.equal(denied.status, 2, denied.stderr);
  assert.equal(JSON.parse(denied.stdout).error.reason, "observer_command_denied");
});

test("production setup errors retain the failing detail without returning raw host diagnostics", () => {
  const service = require("../../services/systemUpdates");
  const err = service.hostFailure("production-setup stage previous-user/widget", "private token", {
    step: "write_server_ssh_key",
    reason: "github_permission_denied",
    httpStatus: 403
  });
  assert.equal(err.statusCode, 403);
  assert.equal(err.i18nKey, "update_management.action_error");
  assert.deepEqual(err.vars, {
    step: "update_management.steps.write_server_ssh_key",
    reason: "update_management.reasons.github_permission_denied",
    http: " (HTTP 403)"
  });
  assert.doesNotMatch(JSON.stringify(err), /private token/);
});

test("production status keeps candidate checks when deployment history returns a repository redirect", () => {
  const { hostResponseFailed } = require("../../services/systemUpdates");
  const snapshot = {
    repository: "old-owner/widget",
    runs: [],
    error: { step: "read_deploy", reason: "github_unreachable", httpStatus: 301 },
    setup: {
      repository: "new-owner/widget",
      status: "checking",
      check: { status: "completed", conclusion: "success" }
    }
  };
  assert.equal(hostResponseFailed("production-status", snapshot, 0), false);
  assert.equal(snapshot.setup.check.conclusion, "success");
  assert.equal(hostResponseFailed("production-status", snapshot, 1), true);
  assert.equal(hostResponseFailed("production-status", { ...snapshot, failure: snapshot.error }, 0), true);
  assert.equal(hostResponseFailed("production-status", { ...snapshot, setup: undefined }, 0), true);
  assert.equal(hostResponseFailed("production-status", { error: "fatal" }, 0), true);
  assert.equal(hostResponseFailed("production-setup activate new-owner/widget", snapshot, 0), true);
  assert.equal(hostResponseFailed("production-status", { repository: "new-owner/widget" }, 0), false);
});

const oldRepository = "old-owner/widget";
const canonical = "new-owner/widget";
const candidateId = "ISMD5_PROD_AAAAAAAAAAAAAAAA_";
const knownPinStep = "verify / Verify candidate production SSH key with host pin";

function setupFixture(revision = 1, status = "verified_waiting_activation") {
  return {
    version: 2,
    revision,
    observedAt: Date.now(),
    identity: { status: "repository_moved", configuredName: oldRepository, canonicalName: canonical },
    setup: {
      status,
      repository: canonical,
      candidateId,
      appConfigured: true,
      requestedAt: 1000,
      expiresAt: 4600,
      canActivate: true,
      optionalSecret: "private-fixture-value",
      check: {
        repository: canonical,
        verified: true,
        runId: 23,
        attempt: 2,
        status: "completed",
        conclusion: "success",
        url: "https://untrusted.invalid/",
        steps: [
          { name: knownPinStep, status: "completed", conclusion: "success", log: "private-fixture-value" },
          { name: "private-fixture-value", conclusion: "success" }
        ]
      }
    }
  };
}

function loadWithSsh(replies) {
  const realRequire = createRequire(path.join(root, "services", "systemUpdates.js"));
  const hostKey = Buffer.from("fixture-host-key");
  const pin = "SHA256:" + crypto.createHash("sha256").update(hostKey).digest("base64").replace(/=+$/, "");
  const commands = [];
  const inputs = [];
  class Client extends EventEmitter {
    connect(options) {
      assert.equal(options.hostVerifier(hostKey), true);
      queueMicrotask(() => this.emit("ready"));
    }
    end() {}
    exec(command, callback) {
      commands.push(command);
      const stream = new EventEmitter();
      stream.end = input => inputs.push(input);
      stream.stderr = new EventEmitter();
      callback(null, stream);
      const reply = replies.shift();
      assert.ok(reply, "missing mock response for " + command);
      void Promise.resolve(typeof reply === "function" ? reply(command) : reply).then(({ body, code = 0, stderr }) => {
        if (stderr) stream.stderr.emit("data", stderr);
        stream.emit("data", typeof body === "string" ? body : JSON.stringify(body));
        stream.emit("close", code);
      });
    }
  }
  const mod = { exports: {} };
  vm.runInNewContext(read("services/systemUpdates.js"), {
    module: mod,
    require: id =>
      id === "ssh2"
        ? { Client }
        : id === "node:fs/promises"
          ? { stat: async () => ({ isFile: () => true, size: 64 }), readFile: async () => "fixture-key" }
          : realRequire(id),
    process: { env: { UPDATE_SSH_FINGERPRINT: pin } },
    Buffer,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  });
  return { service: mod.exports, commands, inputs };
}

test("a slow update check keeps a production run observed while checking recovery locks", async t => {
  const first = command => ({ body: command === "check" ? { checkedAt: "first" } : { runs: [] } });
  const { service, commands } = loadWithSsh([
    first,
    first,
    { body: { runs: [{ runId: 422, status: "in_progress" }] } }
  ]);
  t.mock.method(require("../../services/tasks/liveChecks"), "startUpdateCheck", async () => null);
  t.mock.method(require("../../services/releaseAssessment"), "safety", async () => {
    await service.readProduction(true);
    return { blocker: null };
  });
  const result = await service.check();
  assert.equal(commands.filter(command => command === "production-status").length, 2);
  assert.equal(result.checkedAt, "first");
  assert.equal(result.production.runs[0]?.runId, 422);
  assert.equal(result.production.runs[0].status, "in_progress");
});

test("SSH transport carries bounded GitHub App payloads only for write commands", async () => {
  const { service, commands, inputs } = loadWithSsh(Array.from({ length: 4 }, () => ({ body: { revision: 1 } })));
  const input = JSON.stringify({ revision: 0, operationId: "a".repeat(32), privateKeyPem: "fixture-key" });
  for (const action of ["save", "test", "apply", "restore"])
    assert.equal((await service.run("production-app " + action, input)).revision, 1);
  assert.equal(commands.length, 4);
  assert.deepEqual(inputs, Array(4).fill(input));
  for (const command of ["production-app status", "production-profiles cleanup", "production-status"])
    await assert.rejects(service.run(command, input), error => error.statusCode === 400);
  await assert.rejects(service.run("production-app save", "x".repeat(24577)), error => error.statusCode === 400);
  assert.equal(commands.length, 4);
});

test("real SSH wrapper preserves a partial history error while setup reads and redacts independently", async () => {
  const history = {
    version: 2,
    repository: oldRepository,
    runs: [],
    error: { step: "read_deploy", reason: "repository_moved", httpStatus: 301 }
  };
  const resolved = setupFixture();
  resolved.setup.canDirectSetup = false;
  const { service, commands } = loadWithSsh([{ body: history }, { body: resolved }]);
  const [receivedHistory, setup, sharedSetup] = await Promise.all([
    service.run("production-status"),
    service.readSetup(),
    service.readSetup()
  ]);
  assert.equal(receivedHistory.error.httpStatus, 301);
  assert.strictEqual(setup, sharedSetup);
  assert.equal(setup.setup.canDirectSetup, false);
  assert.equal(setup.setup.canActivate, true);
  assert.equal(setup.setup.check.url, "https://github.com/" + canonical + "/actions/runs/23");
  assert.equal(setup.setup.check.steps.length, 1);
  assert.equal(setup.setup.check.steps[0].name, knownPinStep);
  assert.doesNotMatch(JSON.stringify(setup), /private-fixture-value|untrusted/);
  assert.equal(commands.filter(command => command === "production-setup-status").length, 1);
  assert.strictEqual(await service.readSetup(), setup);
});

test("setup read preserves a retained profile and the host-confirmed activation receipt", async () => {
  const fixture = {
    ...setupFixture(5),
    identity: { status: "current", configuredName: canonical, canonicalName: canonical }
  };
  const previous = { repository: canonical, revision: 4, expiresAt: 9000 };
  Object.assign(fixture.setup, {
    sha: "e".repeat(40),
    runId: 23,
    attempt: 2,
    check: null,
    restorableProfile: { ...previous, secret: "not-public" },
    restore: true,
    activationPending: true,
    activationReason: "activation_reconcile_required"
  });
  const { service } = loadWithSsh([{ body: fixture }]);
  const { setup } = await service.readSetup();
  assert.equal(setup.status, "verified_waiting_activation");
  assert.equal(setup.canActivate, true);
  assert.equal(setup.restore, true);
  assert.deepEqual({ ...setup.restorableProfile }, previous);
  assert.equal(setup.runId, 23);
  assert.equal(setup.attempt, 2);

  const invalid = {
    ...fixture,
    setup: { ...fixture.setup, attempt: null, restorableProfile: { ...previous, repository: oldRepository } }
  };
  const { service: rejected } = loadWithSsh([{ body: invalid }]);
  const observation = (await rejected.readSetup()).setup;
  assert.equal(observation.canActivate, false);
  assert.equal(observation.status, "running");
  assert.equal(observation.restorableProfile, null);
});

test("SSH transport rejects nonzero exits, invalid envelopes and errors on mutations", async () => {
  const failure = { step: "activate_candidate", reason: "github_permission_denied", httpStatus: 403 };
  const { service } = loadWithSsh([
    { body: setupFixture() },
    { body: { ...setupFixture(), failure }, code: 1, stderr: "raw-ssh-fixture-error" },
    { body: '{ "malformed":' },
    { body: { version: 2, setup: { status: "verified_waiting_activation" } } },
    { body: { ...setupFixture(), error: "private-fixture-value", failure } },
    { body: { ...setupFixture(), error: "partial-error" } }
  ]);
  await service.readSetup();
  const blocked = await service.readSetup(true);
  assert.equal(blocked.setup.canActivate, false);
  assert.equal(blocked.transportError.reason, "update_management.reasons.github_permission_denied");
  assert.doesNotMatch(JSON.stringify(blocked), /raw-ssh-fixture-error/);
  for (const _ of [1, 2]) await assert.rejects(service.run("production-setup-status"), /invalid_update_agent_response/);
  const command = "production-setup activate " + canonical + " " + candidateId;
  await assert.rejects(service.run(command), error => error.statusCode === 403);
  await assert.rejects(service.run(command), error => error.statusCode === 503);
});

test("a slow setup read cannot overwrite the response of a newer candidate operation", async () => {
  let release, entered;
  const started = new Promise(resolve => (entered = resolve));
  const old = new Promise(resolve => (release = resolve));
  const active = setupFixture(3, "active");
  active.identity = { status: "current", canonicalName: canonical, configuredName: canonical };
  const { service, commands } = loadWithSsh([
    () => {
      entered();
      return old;
    },
    { body: active },
    { body: { version: 2, repository: canonical, runs: [] } },
    { body: active }
  ]);
  const pending = service.readSetup();
  await started;
  await service.productionAction("production-setup activate " + canonical + " " + candidateId);
  release({ body: setupFixture(2) });
  const result = await pending;
  assert.equal(result.revision, 3);
  assert.equal(result.setup.status, "active");
  assert.equal((await service.readSetup()).revision, 3);
  assert.equal(commands.filter(command => command.startsWith("production-setup activate")).length, 1);
});

test("setup API requires recent authentication, both write grants and a bounded read rate", async t => {
  const services = require("../../services");
  const router = require("../../routers/admin");
  const permissions = require("../../services/adminPermissions");
  const readPath = "/system/updates/github/config";
  const writePath = "/system/updates/setup";
  const route = path => router.stack.find(layer => layer.route?.path === path).route.stack;
  const response = () => ({
    locals: {},
    headers: {},
    set(name, value) {
      this.headers[name] = value;
    },
    apiSuccess(value, code) {
      this.value = value;
      this.code = code;
    }
  });
  const call = async (stack, request, result) => {
    for (const { handle } of stack) {
      let nextCalled = false;
      let error;
      await handle(request, result, failure => {
        error = failure;
        nextCalled = true;
      });
      if (error) throw error;
      if (!nextCalled) break;
    }
  };

  let commands = 0;
  const actor = "a".repeat(24);
  const stageRequest = "b".repeat(32);
  t.mock.method(permissions, "can", (user, grant) => user.grants.includes(grant));
  t.mock.method(services.audit, "record", async () => true);
  t.mock.method(services.systemUpdates, "productionAction", async command => {
    commands++;
    if (command.startsWith("production-setup activate ")) {
      assert.equal(command, "production-setup activate " + canonical + " " + candidateId);
      return setupFixture(2, "active");
    }
    if (command.startsWith("production-setup restore ")) {
      assert.equal(command, "production-setup restore fixture-lab/retained " + stageRequest + " 8 " + actor + " 5");
      return setupFixture(4, "dispatch_pending");
    }
    assert.equal(command, "production-setup stage " + canonical + " " + stageRequest + " " + actor + " 5");
    return setupFixture(3, "dispatch_pending");
  });
  t.mock.method(services.systemUpdates, "readSetup", async () => ({ version: 2, setup: null }));
  t.mock.method(require("../../services/adminDeviceTrust"), "authorize", async () => true);

  const gate = require("../../middleware/admin");
  const reader = { grants: ["updates.read"] };
  const denied = { grants: ["system.read"] };
  const readRequest = { method: "GET", originalUrl: "/api/admin" + readPath, ip: "192.0.2.18", user: reader };
  const deniedResponse = {
    apiError(status) {
      this.code = status;
    }
  };
  await gate({ ...readRequest, user: denied }, deniedResponse, () => assert.fail("read permission bypass"));
  assert.equal(deniedResponse.code, 403);
  await gate(readRequest, response(), error => assert.ifError(error));
  const get = route(readPath);
  for (let request = 0; request < 12; request++) {
    const result = response();
    await call(get, readRequest, result);
    assert.equal(result.headers["Cache-Control"], "no-store");
    assert.deepEqual(result.value, { version: 2, setup: null });
  }
  const rateLimited = response();
  await assert.rejects(call(get, readRequest, rateLimited), error => error.statusCode === 429);
  assert.ok(Number(rateLimited.headers["Retry-After"]) > 0);

  const post = route(writePath);
  const body = { action: "activate", repository: canonical, candidateId, confirm: "PRODUCTION_SETUP" };
  const authSessionId = "d".repeat(24);
  t.mock.method(require("../../models/AuthSession"), "findOne", filter => {
    assert.equal(filter.user, actor);
    assert.equal(filter.revokedAt, null);
    return {
      select: () => ({
        lean: async () => (filter._id === authSessionId ? { reauthenticatedAt: new Date() } : { createdAt: new Date() })
      })
    };
  });
  const writeRequest = { body, ip: "192.0.2.21", adminAccessVerified: true, authSessionId };
  for (const grants of [["updates.write"], ["secrets.write"]]) {
    await assert.rejects(
      call(post, { ...writeRequest, user: { _id: actor, grants } }, response()),
      error => error.statusCode === 403 && error.i18nKey === "errors.forbidden"
    );
  }
  const user = { _id: actor, grants: ["updates.write", "secrets.write"] };
  await assert.rejects(
    call(post, { ...writeRequest, authSessionId: "e".repeat(24), user }, response()),
    error => error.statusCode === 403 && error.i18nKey === "auth.reauthentication_required"
  );
  await assert.rejects(
    call(post, { ...writeRequest, authSessionId: null, adminAccessVerified: false, user }, response()),
    error => error.i18nKey === "auth.reauthentication_required"
  );
  await assert.rejects(
    call(post, { ...writeRequest, user, body: { ...body, candidateId: "changed" } }, response()),
    error => error.statusCode === 400
  );
  assert.equal(commands, 0);
  const result = response();
  await call(post, { ...writeRequest, user }, result);
  assert.equal(result.value.setup.status, "active");
  assert.equal(commands, 1);
  const verifiedIp = "192.0.2.22";
  const verifiedBody = { ...body, action: "stage", requestId: stageRequest, sourceRevision: 5, actor: "c".repeat(24) };
  await assert.rejects(
    call(post, { ...writeRequest, ip: verifiedIp, user, body: { ...verifiedBody, action: "replace" } }, response()),
    error => error.statusCode === 400
  );
  await assert.rejects(
    call(post, { ...writeRequest, ip: verifiedIp, user, body: { ...verifiedBody, sourceRevision: "5" } }, response()),
    error => error.statusCode === 400
  );
  const staged = response();
  await call(post, { ...writeRequest, ip: verifiedIp, user, body: verifiedBody }, staged);
  assert.equal(staged.value.setup.status, "dispatch_pending");
  assert.equal(staged.code, 202);
  const restoring = response();
  const restoreBody = { ...verifiedBody, action: "restore", restoreRevision: 8, repository: "fixture-lab/retained" };
  await call(post, { ...writeRequest, ip: verifiedIp, user, body: restoreBody }, restoring);
  assert.equal(restoring.value.setup.status, "dispatch_pending");
  assert.equal(restoring.code, 202);
  assert.equal(commands, 3);
});

test("GitHub App configuration validates writes and strips credential values from read state", () => {
  const service = require("../../services/githubAppConfig");
  const body = { action: "save", revision: 0, operationId: "a".repeat(32), appId: "123", installationId: "456" };
  assert.equal(service.validate(body).privateKeyPem, "");
  for (const change of [
    { appId: "x" },
    { revision: -1 },
    { operationId: "bad" },
    { privateKeyPem: "a".repeat(16385) },
    { owner: "injected" }
  ])
    assert.throws(
      () => service.validate({ ...body, ...change }),
      error => error.statusCode === 400
    );
  const state = service.publicState({
    revision: 3,
    configured: true,
    hasKey: true,
    active: { appId: "123", privateKeyPem: "fixture_secret", token: "fixture_token" },
    draft: { installationId: "456", privateKeyPem: "draft_secret" },
    previous: { privateKeyPem: "old_secret" }
  });
  assert.doesNotMatch(JSON.stringify(state), /fixture_secret|fixture_token|draft_secret|old_secret/);
  const host = require("../../services/systemUpdates");
  for (const command of [
    "production-app status",
    "production-app save",
    "production-app test",
    "production-app apply",
    "production-app restore",
    "production-profiles preview",
    "production-profiles cleanup",
    "production-setup restore lab/retained " + "b".repeat(32) + " 8 " + "a".repeat(24) + " 5",
    "production-source read " + "a".repeat(24),
    "production-source verify-current " + "a".repeat(24) + " " + "b".repeat(32),
    "production-source prepare-transition " + "a".repeat(24) + " 1 " + "b".repeat(32),
    "production-source check-destination " + "a".repeat(24) + " 1 " + "b".repeat(32),
    "production-source check-actions " + "a".repeat(24) + " 1 " + "b".repeat(32),
    "production-source discard " + "a".repeat(24) + " 0 " + "c".repeat(32),
    "production-source save " + "a".repeat(24) + " 0 " + "c".repeat(32) + " draft 456 " + "f".repeat(64),
    "production-repositories active " + "a".repeat(24) + " 1",
    "production-repositories draft " + "a".repeat(24) + " 1 987654321"
  ])
    assert.equal(host.allowed(command), true);
  for (const command of [
    "production-app read /etc/passwd",
    "production-app save;id",
    "production-profiles cleanup all",
    "production-setup restore lab/retained " + "b".repeat(32) + " 8 " + "a".repeat(24) + " 0",
    "production-source activate " + "a".repeat(24) + " 0 " + "c".repeat(32),
    "production-source verify-current " + "a".repeat(24) + " " + "b".repeat(32) + " extra",
    "production-source prepare-transition " + "a".repeat(24) + " 0 " + "b".repeat(32),
    "production-source check-destination " + "a".repeat(24) + " 0 " + "b".repeat(32),
    "production-source check-actions " + "a".repeat(24) + " 0 " + "b".repeat(32),
    "production-source check-actions " + "a".repeat(24) + " 1 " + "b".repeat(32) + " 908",
    "production-source save " + "a".repeat(24) + " 0 " + "c".repeat(32) + " active 456",
    "production-source discard " + "a".repeat(24) + " 0 " + "c".repeat(32) + " active 456 " + "f".repeat(64),
    "production-repositories legacy " + "a".repeat(24) + " 1",
    "production-repositories draft " + "a".repeat(24) + " 1 123;id"
  ])
    assert.equal(host.allowed(command), false);
});

test("GitHub App vault uses atomic revisions and protected profile cleanup survives partial failure", t => {
  const { spawnSync } = require("node:child_process");
  if (spawnSync("php", ["-v"]).status !== 0) return t.skip("PHP CLI is unavailable");
  const result = spawnSync("php", ["test/fixtures/production-app-profiles.php"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.ok(JSON.parse(result.stdout).assertions >= 30);
});

test("a Public destination accepts only its approved repository, SHA, runner scope and Actions operation", t => {
  if (spawnSync("php", ["-v"]).status !== 0) return t.skip("PHP CLI is unavailable");
  const result = spawnSync("php", ["test/fixtures/production-app-profiles.php", "--public-destination"], {
    cwd: root,
    encoding: "utf8",
    timeout: 15000
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
  assert.ok(JSON.parse(result.stdout).assertions >= 30);
});

test("approved Public and Private sources are fenced at activation, restore and the host Deploy gate", t => {
  if (spawnSync("php", ["-v"]).status !== 0) return t.skip("PHP CLI is unavailable");
  const result = spawnSync("php", ["test/fixtures/production-scoped-release.php"], {
    cwd: root,
    encoding: "utf8",
    timeout: 15000
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
  assert.ok(JSON.parse(result.stdout).assertions >= 80);
});
