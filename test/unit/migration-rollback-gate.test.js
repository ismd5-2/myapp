const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { evaluate } = require("../../services/migrationCompatibility");
const source = fs.readFileSync(path.resolve(__dirname, "../../deploy.sh"), "utf8");
const start = source.indexOf("rollback() {");
const end = source.indexOf("\n}\n\necho", start) + 2;
const rollback = source.slice(start, end);
function run(status) {
  return spawnSync(
    "bash",
    [
      "-c",
      `set -Eeuo pipefail
    OLD_COMMIT=old; SERVICE=app; RELEASE_SHA=new
    git(){ case "$1" in ls-tree) printf 'migrations/20261008_001_fixture.js\\n';; show) printf 'fixture';; reset) echo 'ACTION: reset';; esac; }
    docker(){ case "$2" in stop) echo 'ACTION: stop';; run) echo 'ACTION: check'; return ${status};; up) echo "ACTION: start $RELEASE_SHA";; esac; }
    normalize_source_permissions(){ :; }; verify_source_permissions(){ :; }
    ensure_storage(){ :; }; ensure_mongodb(){ :; }; ensure_redis(){ :; }
    ${rollback}
    rollback`
    ],
    { encoding: "utf8" }
  );
}
test("deploy rollback stops new workers and refuses old-source startup when schema gate fails", () => {
  const result = run(1);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /ACTION: stop/);
  assert.match(result.stdout, /ACTION: check/);
  assert.doesNotMatch(result.stdout, /ACTION: reset|ACTION: start/);
});
test("compatible rollback checks before reset/build and pins the previous release SHA", () => {
  const result = run(0);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.indexOf("ACTION: check") < result.stdout.indexOf("ACTION: reset"));
  assert.match(result.stdout, /ACTION: start old/);
});
test("compatibility rejects failed, unknown and drifted history while returning pending migrations", () => {
  const files = [{ id: "one", checksum: "a" }];
  assert.equal(
    evaluate(files, [{ migrationId: "one", checksum: "a", status: "failed" }]).reason,
    "migration_recovery_required"
  );
  assert.equal(
    evaluate(files, [{ migrationId: "future", checksum: "a", status: "applied" }]).reason,
    "migration_schema_newer_than_source"
  );
  assert.equal(
    evaluate(files, [{ migrationId: "one", checksum: "b", status: "applied" }]).reason,
    "migration_checksum_drift"
  );
  assert.equal(evaluate(files, []).pending.length, 1);
  assert.equal(evaluate(files, [{ migrationId: "one", checksum: "a", status: "applied" }]).reason, "");
});
