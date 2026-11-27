"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const control = require("../../services/backupControl");
const format = require("../../services/backupFormat");
const source = fs.readFileSync(path.join(__dirname, "../../scripts/backup-recovery.js"), "utf8");
const checkpoint = "2099-01-01T00-00-00-000Z-123456";

async function runTool(action, request, components) {
  const restores = [];
  const output = [];
  const errors = [];
  let resolveExit;
  const exited = new Promise(resolve => (resolveExit = resolve));
  const backup = {
    useRecoveryCheckpoint() {},
    async inspect() {
      return { recoveryReady: true, provenance: { trusted: true } };
    },
    async restore(...args) {
      restores.push(JSON.parse(JSON.stringify(args)));
      return { restored: args[0] };
    }
  };
  const modules = {
    mongoose: { connect: async () => {}, disconnect: async () => {} },
    "node:fs/promises": require("node:fs/promises"),
    "node:path": require("node:path"),
    "../services/backup": backup,
    "../services/backupControl": { readRequest: async () => request, selection: control.selection },
    "../services/backupFormat": format,
    "../services/config": { load: async () => {} },
    "../services/backupVerification": { verify: async () => ({ success: true }) },
    "../services/realtimeCluster": { stop: async () => {} },
    "../services/cache": { stop: async () => {} }
  };
  const process = {
    argv: ["node", "tool", action, "a".repeat(32), checkpoint, components],
    env: { MONGO_URI: "unused", QUANGIT_RECOVERY_CHECKPOINT_ID: checkpoint },
    stdout: { write: text => output.push(text) },
    exitCode: 0,
    exit: code => resolveExit(code)
  };
  vm.runInNewContext(source, {
    require: name => {
      if (!modules[name]) throw new Error("unexpected module: " + name);
      return modules[name];
    },
    process,
    console: { error: text => errors.push(text) }
  });
  const code = await exited;
  return { code, restores, output, errors };
}

test("host rollback restores only the originally selected database and runtime components", async () => {
  const cases = [
    ["full", null, true, true],
    ["database", null, true, false],
    ["runtime-files", null, false, true],
    ["code", null, false, false],
    ["custom", ["code"], false, false],
    ["custom", ["code", "database"], true, false],
    ["custom", ["database", "runtime-files"], true, true],
    ["custom", ["runtime-files"], false, true]
  ];
  for (const [scope, components, database, files] of cases) {
    const result = await runTool("rollback", { scope, components });
    assert.equal(result.code, 0, scope);
    assert.deepEqual(result.errors, []);
    assert.equal(result.restores.length, database || files ? 1 : 0, scope);
    if (database || files)
      assert.deepEqual(result.restores[0], [
        checkpoint,
        format.confirmationFor(checkpoint),
        { files, database, checkpointId: checkpoint }
      ]);
    else assert.match(result.output.join(""), /"codeOnly":true/);
  }
});

test("host apply rejects an old or mismatched database approval before restoring anything", async () => {
  for (const policy of [undefined, null, "old", "future"]) {
    const result = await runTool("apply", { scope: "database", components: null, databaseRestorePolicy: policy });
    assert.equal(result.code, 1);
    assert.deepEqual(result.restores, []);
    assert.deepEqual(result.errors, ["backup_changed"]);
  }
  const valid = await runTool("apply", {
    backupId: "2098-01-01T00-00-00-000Z-123456",
    scope: "database",
    components: null,
    databaseRestorePolicy: format.DATABASE_RESTORE_POLICY
  });
  assert.equal(valid.code, 0);
  assert.equal(valid.restores.length, 1);
});

test("split full restore records the Task Center boundary before files and can roll back files alone", async () => {
  const id = "2098-01-01T00-00-00-000Z-123456";
  const request = { backupId: id, scope: "full", databaseRestorePolicy: format.DATABASE_RESTORE_POLICY };
  const files = await runTool("apply", request, "runtime-files");
  assert.equal(files.code, 0);
  assert.deepEqual(files.restores, [
    [
      id,
      format.confirmationFor(id),
      { files: true, database: false, markDatabaseBoundary: true, checkpointId: checkpoint }
    ]
  ]);
  const database = await runTool("apply", request, "database");
  assert.equal(database.code, 0);
  assert.deepEqual(database.restores, [
    [id, format.confirmationFor(id), { files: false, database: true, checkpointId: checkpoint }]
  ]);
  const rollback = await runTool("rollback", request, "runtime-files");
  assert.equal(rollback.code, 0);
  assert.deepEqual(rollback.restores, [
    [checkpoint, format.confirmationFor(checkpoint), { files: true, database: false, checkpointId: checkpoint }]
  ]);
  const outOfScope = await runTool("rollback", { scope: "runtime-files" }, "database");
  assert.equal(outOfScope.code, 1);
  assert.deepEqual(outOfScope.errors, ["recovery_scope_invalid"]);
  assert.deepEqual(outOfScope.restores, []);
});

test("whole-scope apply keeps runtime-only and custom selections and result fields", async () => {
  const id = "2098-01-01T00-00-00-000Z-123456";
  for (const [scope, components, database, files, summary] of [
    ["runtime-files", null, false, true, { runtimeOnly: true }],
    ["custom", ["code", "database"], true, false, { components: ["code", "database"] }]
  ]) {
    const result = await runTool("apply", {
      backupId: id,
      scope,
      components,
      databaseRestorePolicy: database ? format.DATABASE_RESTORE_POLICY : null
    });
    assert.equal(result.code, 0);
    assert.deepEqual(result.restores, [
      [id, format.confirmationFor(id), { files, database, checkpointId: checkpoint }]
    ]);
    assert.deepEqual(JSON.parse(result.output[0].slice("BACKUP_RECOVERY_RESULT ".length)), {
      ...summary,
      restored: id
    });
  }
});
