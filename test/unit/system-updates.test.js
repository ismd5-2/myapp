const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("system updater exposes only a strict forced-command SSH surface", () => {
  const service = require("../../services/systemUpdates");
  assert.equal(service.allowed("check"), true);
  assert.equal(service.allowed("status"), true);
  assert.equal(service.allowed("history"), true);
  assert.equal(service.allowed("deploy"), true);
  assert.equal(service.allowed("production-status"), true);
  assert.equal(service.allowed("production-deploy " + "a".repeat(40)), true);
  assert.equal(service.allowed("production-setup stage issha4/myapp"), true);
  assert.equal(service.allowed("production-setup activate issha4/myapp"), true);
  assert.equal(service.allowed("production-setup stage issha4/myapp;id"), false);
  assert.equal(service.allowed("rollback " + "a".repeat(40)), true);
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
  assert.ok(agent.indexOf("$backupId = makeBackup();") < agent.indexOf("runDeploy($target, $logFile);"));
  assert.match(agent, /RUNTIME_DIR \. '\/deploy\.sh'/);
  assert.match(agent, /if \(\$action === 'deploy'\) \{\s*syncRuntime\(\);/);
  assert.match(agent, /APP_DIR \. '\/scripts\/update-agent\.php'/);
});

test("update manager uses incremental Socket.IO patches and does not expose Docker socket", () => {
  const realtime = read("services/realtime.js");
  const service = read("services/systemUpdates.js");
  const frontend = read("admin-assets/js/admin-updates.js");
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
  assert.doesNotMatch(frontend, /setInterval|setTimeout\([^)]*request/);
  assert.match(compose, /system_update_key:ro/);
  assert.doesNotMatch(compose, /docker\.sock/);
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
    state: { id: "job", log: "secret deploy log" },
    history: [{ id: "history" }]
  });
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
  assert.match(frontend, /progressLog\.textContent \+= String\(patch\.text/);
  assert.match(frontend, /historyList\.replaceChildren\(\.\.\.retained\.map\(makeHistoryRow\)\)/);
  assert.match(frontend, /\.slice\(0, 30\)/);
  assert.match(frontend, /versionsRows\.replaceChildren\(\)/);
  assert.doesNotMatch(frontend, /progressBody\.replaceChildren/);
  assert.doesNotMatch(frontend, /render\(data\)/);
});

test("admin update API requires explicit deploy and rollback confirmations", () => {
  const router = read("routers/admin.js");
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

test("production updates correlate requests, verify the candidate, and accept current GitHub installation tokens", t => {
  const { spawnSync } = require("node:child_process");
  if (spawnSync("php", ["-v"]).status !== 0) return t.skip("PHP CLI is unavailable");
  const result = spawnSync("php", ["test/fixtures/production-updates.php"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /production update assertions passed/);
});

test("production setup errors retain the failing detail without returning raw host diagnostics", () => {
  const service = require("../../services/systemUpdates");
  const err = service.hostFailure("production-setup stage issha4/myapp", "private token", {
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
    repository: "old-owner/myapp",
    runs: [],
    error: { step: "read_deploy", reason: "github_unreachable", httpStatus: 301 },
    setup: {
      repository: "new-owner/myapp",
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
  assert.equal(hostResponseFailed("production-setup activate new-owner/myapp", snapshot, 0), true);
  assert.equal(hostResponseFailed("production-status", { repository: "new-owner/myapp" }, 0), false);
});
