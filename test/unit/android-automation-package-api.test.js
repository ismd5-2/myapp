"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const scripts = require("../../services/androidAutomationScripts");
const packages = require("../../services/androidAutomationPackages");
const Script = require("../../models/AndroidAutomationScript");
const permissions = require("../../services/adminPermissions");
const audit = require("../../services/audit");

const request = { user: { _id: "507f1f77bcf86cd799439012" }, authSessionId: "507f1f77bcf86cd799439011" };
const workflow = {
  formatVersion: 1, id: "package_demo", title: "Package Demo", scopes: ["ui.read"],
  steps: [{ type: "sleep", ms: 1 }]
};
function withMocks(fn) {
  return async () => {
    const original = {
      can: permissions.can, record: audit.record, create: Script.create,
      findById: Script.findById, findOneAndUpdate: Script.findOneAndUpdate
    };
    const events = [];
    let stored;
    let revisionUpdate;
    permissions.can = () => true;
    audit.record = async (_req, event) => { events.push(event); return true; };
    Script.create = async doc => { stored = doc; return doc; };
    Script.findById = () => ({ lean: async () => stored });
    Script.findOneAndUpdate = (filter, update) => {
      revisionUpdate = { filter, update };
      return { lean: async () => ({
        _id: workflow.id, title: workflow.title, scopes: workflow.scopes,
        enabled: false, revision: 2
      }) };
    };
    try {
      await fn({ events, getStored: () => stored, getRevisionUpdate: () => revisionUpdate });
    } finally {
      permissions.can = original.can;
      audit.record = original.record;
      Script.create = original.create;
      Script.findById = original.findById;
      Script.findOneAndUpdate = original.findOneAndUpdate;
    }
  };
}
test("S6 package import remains disabled, audited, and exportable", withMocks(async m => {
  const artifact = packages.createPackage(workflow);
  const imported = await scripts.importPackage(request, artifact);
  assert.equal(imported.enabled, false);
  assert.equal(m.getStored().versions.length, 1);
  assert.equal(m.events[0].action, "android.automation.import");
  const exported = await scripts.exportPackage(request, workflow.id, 1);
  assert.deepEqual(exported, artifact);
}));
test("S6 restore uses revision CAS and always disables execution", withMocks(async m => {
  const artifact = packages.createPackage(workflow);
  const result = await scripts.importPackage(request, artifact, 1);
  assert.equal(result.revision, 2);
  assert.deepEqual(m.getRevisionUpdate().filter, { _id: workflow.id, revision: 1 });
  assert.equal(m.getRevisionUpdate().update.$set.enabled, false);
  assert.equal(m.events[0].action, "android.automation.revise");
}));
test("S6 tampering or revoked permissions fails before write and audit", withMocks(async m => {
  const artifact = packages.createPackage(workflow);
  await assert.rejects(() => scripts.importPackage(request, {
    ...artifact, manifest: { ...artifact.manifest, digest: "0".repeat(64) }
  }));
  assert.equal(m.events.length, 0);
  permissions.can = () => false;
  await assert.rejects(() => scripts.importPackage(request, artifact));
  await assert.rejects(() => scripts.exportPackage(request, workflow.id, 1));
  assert.equal(m.getStored(), undefined);
}));
