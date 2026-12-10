"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const deployed = fs.readFileSync(path.join(root, "deploy.sh"), "utf8");
const workflow = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-source-lock-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const lock = path.join(dir, "deploy.lock"),
    marker = path.join(dir, "mode.json");
  const script = path.join(dir, "source.sh");
  const matched = deployed.match(/exec 9>"\$LOCK_FILE"\n[\s\S]*?\nOLD_COMMIT=/);
  assert.ok(matched, "Must reuse actual source deploy lock and marker policy");
  const segment = matched[0]
    .replace(/\nOLD_COMMIT=$/, "")
    .replace(
      'GHCR_MODE_MARKER="/www/server/app-update/ghcr-production-mode.json"',
      'GHCR_MODE_MARKER="' + marker + '"'
    );
  assert.ok(segment.includes('GHCR_MODE_MARKER="' + marker + '"'));
  fs.writeFileSync(
    script,
    [
      "#!/usr/bin/env bash",
      "set -Eeuo pipefail",
      'LOCK_FILE="' + lock + '"',
      segment,
      "echo SOURCE_RELEASE_ALLOWED"
    ].join("\n"),
    { mode: 0o700 }
  );
  return {
    dir,
    lock,
    marker,
    run() {
      return spawnSync("bash", [script], { encoding: "utf8" });
    }
  };
}
test("direct source entrypoint checks marker after exclusive lock, before any mutations", () => {
  assert.equal(spawnSync("bash", ["-n", path.join(root, "deploy.sh")]).status, 0);
  const a = deployed.indexOf('exec 9>"$LOCK_FILE"');
  const b = deployed.indexOf("flock -n 9");
  const c = deployed.indexOf('if [ -e "$GHCR_MODE_MARKER" ] || [ -L "$GHCR_MODE_MARKER" ]');
  const d = deployed.indexOf('OLD_COMMIT="$(git rev-parse HEAD)"');
  const e = deployed.indexOf('git fetch origin "$BRANCH"');
  const f = deployed.indexOf('docker compose build "$SERVICE"');
  assert.ok(a >= 0 && b > a && c > b && d > c && e > c && f > c);
});
test("source path passes with missing marker and fails closed on any present marker", t => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  for (const content of ["{}", '{"mode":"ghcr"}', '{"activation_complete":false}']) {
    fs.writeFileSync(f.marker, content);
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, /SOURCE_RELEASE_ALLOWED/);
  }
  fs.rmSync(f.marker);
  fs.symlinkSync(path.join(f.dir, "missing.json"), f.marker);
  assert.notEqual(f.run().status, 0, "dangling symlink must block source");
});
test("GHCR transaction holding same lock serializes and permanently blocks old path", async t => {
  const f = fixture(t);
  const script = [
    "set -Eeuo pipefail",
    'exec 8>"$1"',
    "flock -x 8",
    "echo HOLDER_READY",
    "sleep 0.7",
    'printf \'{"mode":"ghcr"}\\n\' > "$2"',
    "sleep 0.2"
  ].join("\n");
  const holder = spawn("bash", ["-c", script, "actuator", f.lock, f.marker], {
    stdio: ["ignore", "pipe", "pipe"]
  });
  t.after(() => {
    if (holder.exitCode === null) holder.kill();
  });
  await new Promise((resolve, reject) => {
    holder.once("error", reject);
    holder.stdout.once("data", x => (x.toString().includes("HOLDER_READY") ? resolve() : reject(new Error("no lock"))));
  });
  const during = f.run();
  assert.notEqual(during.status, 0);
  assert.match(during.stdout + during.stderr, /Another deployment is running/);
  await new Promise(resolve => holder.once("exit", resolve));
  const after = f.run();
  assert.notEqual(after.status, 0);
  assert.match(after.stdout + after.stderr, /GHCR mode marker exists or is invalid/);
  assert.doesNotMatch(after.stdout, /SOURCE_RELEASE_ALLOWED/);
});
test("legacy updater delegates to the same locked deploy.sh entrypoint", () => {
  const update = fs.readFileSync(path.join(root, "scripts/update-agent.php"), "utf8");
  assert.match(update, /function runDeploy\(string \$target, string \$logFile, array \$rollback = \[\]\)/);
  assert.match(update, /RUNTIME_DIR \. '\/deploy\.sh'/);
  assert.match(update, /--rollback-from/);
  assert.match(deployed, /GHCR_MODE_MARKER="\/www\/server\/app-update\/ghcr-production-mode\.json"/);
});
test("GitHub outer guard remains, no production GHCR activation added", () => {
  assert.match(workflow, /bash "\$MODE_GUARD" --source/);
  assert.match(workflow, /git show "\$QUANGIT_CI_VERIFIED_SHA:scripts\/ci\/ghcr-production-mode-guard\.sh"/);
  assert.match(workflow, /"\$DEPLOY_SCRIPT" --target "\$QUANGIT_CI_VERIFIED_SHA"/);
  assert.doesNotMatch(deployed, /GHCR_ACTIVATE_NOW|--ghcr-activate|ghcr-pull-verified\.sh/);
});
