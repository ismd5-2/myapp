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
  assert.match(source, /hostVerifier: key => fingerprint\(key\) === config\.expectedFingerprint/);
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

test("update manager uses Socket.IO for progress and does not expose Docker socket", () => {
  const realtime = read("services/realtime.js");
  const frontend = read("public/js/admin-updates.js");
  const compose = read("docker-compose.yml");
  new vm.Script(frontend);
  assert.match(realtime, /system:updates-watch/);
  assert.match(frontend, /socket\?\.on\("system:updates"/);
  assert.match(frontend, /socket\.emit\("system:updates-watch"/);
  assert.doesNotMatch(frontend, /setInterval|setTimeout\([^)]*request/);
  assert.match(compose, /system_update_key:ro/);
  assert.doesNotMatch(compose, /docker\.sock/);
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
