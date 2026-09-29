const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const deployPath = path.join(root, "deploy.sh");
const source = fs.readFileSync(deployPath, "utf8");

test("deploy script is valid bash and waits for MongoDB before starting app", () => {
  assert.doesNotThrow(() => execFileSync("bash", ["-n", deployPath]));
  assert.match(source, /ensure_mongodb\(\)/);
  assert.match(source, /wait_for_mongodb_once\(\)/);
  assert.match(source, /docker compose up -d "\$MONGO_SERVICE"/);
  assert.match(source, /docker compose restart "\$MONGO_SERVICE"/);
  assert.match(source, /mongo_diagnostics/);

  const mongoStep = source.indexOf('echo "[5/7] Checking MongoDB..."');
  const appStep = source.indexOf('echo "[6/7] Starting application..."');
  assert.ok(mongoStep >= 0 && appStep > mongoStep);
});

test("rollback restores MongoDB health before starting the previous app", () => {
  const rollbackStart = source.indexOf("rollback() {");
  const rollbackEnd = source.indexOf("\n}\n\necho", rollbackStart);
  const rollback = source.slice(rollbackStart, rollbackEnd);

  assert.match(rollback, /git reset --hard "\$OLD_COMMIT"/);
  assert.match(rollback, /ensure_mongodb/);
  assert.match(rollback, /docker compose up -d --build "\$SERVICE"/);
  assert.ok(rollback.indexOf("ensure_mongodb") < rollback.indexOf('docker compose up -d --build "$SERVICE"'));
});
