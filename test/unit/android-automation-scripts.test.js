"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const scripts = require("../../services/androidAutomationScripts");
const Script = require("../../models/AndroidAutomationScript");
const permissions = require("../../services/adminPermissions");
const audit = require("../../services/audit");

const uid = "507f1f77bcf86cd799439012";
const req = { user: { _id: uid }, authSessionId: "507f1f77bcf86cd799439011", query: {} };
const example = () => ({
  formatVersion: 1,
  id: "sample_script",
  title: "Sample script",
  scopes: ["ui.read"],
  steps: [{ type: "readText", selector: { text: "Ready" }, output: "status" }]
});
function mocks() {
  const targets = [
    [Script, "create"],
    [Script, "findOneAndUpdate"],
    [Script, "findById"],
    [Script, "find"],
    [permissions, "can"],
    [audit, "record"]
  ];
  const originals = targets.map(([obj, key]) => obj[key]);
  let created;
  let log = [];
  permissions.can = () => true;
  audit.record = async (_req, event) => {
    log.push(event);
    return true;
  };
  Script.create = async document => {
    created = document;
    return document;
  };
  Script.findOneAndUpdate = (_filter, update) => ({
    lean: async () => ({
      _id: example().id,
      title: example().title,
      revision: 2,
      enabled: false,
      scopes: ["ui.read"],
      createdAt: new Date(),
      updatedAt: new Date(),
      versions: update.$push?.versions?.$each || []
    })
  });
  Script.findById = () => ({ lean: async () => created });
  Script.find = () => ({
    sort() {
      return this;
    },
    select() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => (created ? [created] : [])
  });
  return {
    get created() {
      return created;
    },
    log,
    restore() {
      targets.forEach(([obj, key], index) => {
        obj[key] = originals[index];
      });
    }
  };
}

test("S2 imports a checked JSON workflow disabled and versioned", async () => {
  const mock = mocks();
  try {
    const result = await scripts.save(req, { workflow: example() });
    assert.equal(result.id, "sample_script");
    assert.equal(result.revision, 1);
    assert.equal(result.enabled, false);
    assert.equal(mock.created.versions.length, 1);
    assert.match(mock.created.versions[0].digest, /^[a-f0-9]{64}$/);
    assert.equal(mock.log[0].action, "android.automation.import");
    const latest = await scripts.get(req, "sample_script");
    assert.equal(latest.workflow.id, "sample_script");
    assert.equal(latest.recentRevisions.length, 1);
  } finally {
    mock.restore();
  }
});

test("S2 revision is compare-and-swap, auditable and disabled by default", async () => {
  const mock = mocks();
  try {
    const result = await scripts.save(req, { workflow: example(), expectedRevision: 1 });
    assert.equal(result.revision, 2);
    assert.equal(result.enabled, false);
    assert.equal(mock.log[0].action, "android.automation.revise");
  } finally {
    mock.restore();
  }
});

test("S2 rejects unrecognized imports and executable script strings", async () => {
  const mock = mocks();
  try {
    await assert.rejects(() => scripts.save(req, { workflow: "process.exit(1)" }));
    await assert.rejects(() =>
      scripts.save(req, {
        workflow: { ...example(), steps: [{ type: "javascript", source: "fetch('https://x')" }] }
      })
    );
    await assert.rejects(() => scripts.save(req, { workflow: example(), extra: true }));
    assert.equal(mock.log.length, 0);
  } finally {
    mock.restore();
  }
});

test("S2 permissions and audit failures block import", async () => {
  const mock = mocks();
  try {
    permissions.can = () => false;
    await assert.rejects(() => scripts.save(req, { workflow: example() }));
    assert.equal(mock.log.length, 0);
    permissions.can = () => true;
    audit.record = async () => false;
    await assert.rejects(() => scripts.save(req, { workflow: example() }));
  } finally {
    mock.restore();
  }
});

test("S2 list returns safe summary without workflow, outputs or secrets", async () => {
  const mock = mocks();
  try {
    await scripts.save(req, { workflow: example() });
    const result = await scripts.list(req);
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].id, "sample_script");
    assert(!("versions" in result.items[0]));
    assert(!("workflow" in result.items[0]));
  } finally {
    mock.restore();
  }
});

test("S2 requires expected revision before enabling a script", async () => {
  const mock = mocks();
  try {
    await assert.rejects(() => scripts.setEnabled(req, "sample_script", "1", true));
    const enabled = await scripts.setEnabled(req, "sample_script", 1, true);
    assert.equal(enabled.id, "sample_script");
    assert.equal(mock.log[0].action, "android.automation.toggle");
  } finally {
    mock.restore();
  }
});

test("S2 capability manifest advertises isolated JavaScript and validates without execution", () => {
  const mock = mocks();
  try {
    const capabilities = scripts.capabilities(req);
    assert.equal(capabilities.workflowFormat, 1);
    assert.deepEqual(capabilities.importFormats, ["json", "yaml", "js"]);
    assert.equal(capabilities.javascriptImportMode, "metadata-header-or-static-json-module");
    assert.equal(capabilities.javascriptExecution, true);
    assert.equal(capabilities.javascriptRuntime, "quickjs-wasm");
    assert(capabilities.available.some(item => item.operation === "ui.tapElement"));
    const report = scripts.validate(req, { workflow: example() });
    assert.equal(report.valid, true);
    assert.equal(report.steps, 1);
    assert.match(report.digest, /^[a-f0-9]{64}$/);
    assert(!("workflow" in report));
    assert.equal(mock.log.length, 0);
  } finally {
    mock.restore();
  }
});
