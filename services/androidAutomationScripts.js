"use strict";

const crypto = require("node:crypto");
const Script = require("../models/AndroidAutomationScript");
const permissions = require("./adminPermissions");
const audit = require("./audit");
const AppError = require("./appError");
const { validateWorkflow } = require("./androidAutomationWorkflow");
const contract = require("./androidAutomationContract");
const { execute } = require("./androidAutomationDeviceHost");

const ID = /^[a-z][a-z0-9_-]{2,63}$/;

function fail(status = 400) {
  throw new AppError(status, "android_agent.invalid");
}
function check(req, grant) {
  if (!req?.user?._id || !req.authSessionId || !permissions.can(req.user, grant)) {
    throw new AppError(403, "errors.forbidden");
  }
}
function safeId(value) {
  if (typeof value !== "string" || !ID.test(value)) fail();
  return value;
}
function digest(workflow) {
  return crypto.createHash("sha256").update(JSON.stringify(workflow)).digest("hex");
}
function summary(row) {
  return {
    id: row._id,
    title: row.title,
    revision: row.revision,
    scopes: row.scopes,
    enabled: row.enabled,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}
async function auditWrite(req, action, target, metadata = {}) {
  if (!(await audit.record(req, { action, resource: "android-automation", target, metadata })))
    throw new AppError(503, "android_agent.unavailable");
}
async function list(req) {
  check(req, "android.read");
  const limit = 20;
  const cursor = req.query?.cursor ? safeId(req.query.cursor) : null;
  const rows = await Script.find({ ...(cursor ? { _id: { $gt: cursor } } : {}) })
    .sort({ _id: 1 })
    .limit(limit + 1)
    .lean();
  return {
    items: rows.slice(0, limit).map(summary),
    hasMore: rows.length > limit,
    cursor: rows.length > limit ? rows[limit - 1]._id : null
  };
}
async function get(req, id, requestedRevision) {
  check(req, "android.read");
  safeId(id);
  const doc = await Script.findById(id).lean();
  if (!doc) throw new AppError(404, "android_agent.invalid");
  const number = requestedRevision === undefined ? doc.revision : Number(requestedRevision);
  if (!Number.isSafeInteger(number) || number < 1) fail();
  const version = doc.versions.find(entry => entry.number === number);
  if (!version) throw new AppError(404, "android_agent.invalid");
  return {
    ...summary(doc),
    selectedRevision: version.number,
    digest: version.digest,
    workflow: version.workflow,
    recentRevisions: doc.versions.map(entry => ({
      number: entry.number,
      digest: entry.digest,
      createdAt: entry.createdAt
    }))
  };
}
async function save(req, payload) {
  check(req, "android.write");
  if (!payload || Object.keys(payload).some(key => !["workflow", "expectedRevision"].includes(key))) fail();
  const workflow = validateWorkflow(payload.workflow);
  const id = safeId(workflow.id);
  const now = new Date();
  const hash = digest(workflow);
  const author = req.user._id;
  if (payload.expectedRevision === undefined) {
    await auditWrite(req, "android.automation.import", id, { digest: hash });
    try {
      const result = await Script.create({
        _id: id,
        revision: 1,
        title: workflow.title,
        scopes: workflow.scopes,
        enabled: false,
        createdBy: author,
        updatedBy: author,
        versions: [{ number: 1, digest: hash, workflow, author, createdAt: now }]
      });
      return summary(result);
    } catch (error) {
      if (error.code === 11000) throw new AppError(409, "android_agent.invalid");
      throw error;
    }
  }
  const expected = payload.expectedRevision;
  if (!Number.isSafeInteger(expected) || expected < 1 || expected > 100000) fail();
  await auditWrite(req, "android.automation.revise", id, { from: expected, digest: hash });
  const updated = await Script.findOneAndUpdate(
    { _id: id, revision: expected },
    {
      $set: { title: workflow.title, scopes: workflow.scopes, updatedBy: author, enabled: false },
      $inc: { revision: 1 },
      $push: {
        versions: { $each: [{ number: expected + 1, digest: hash, workflow, author, createdAt: now }], $slice: -20 }
      }
    },
    { new: true }
  ).lean();
  if (!updated) throw new AppError(409, "android_agent.invalid");
  return summary(updated);
}
async function setEnabled(req, id, expectedRevision, enabled) {
  check(req, "android.write");
  safeId(id);
  if (!Number.isSafeInteger(expectedRevision) || typeof enabled !== "boolean") fail();
  await auditWrite(req, "android.automation.toggle", id, { enabled });
  const result = await Script.findOneAndUpdate(
    { _id: id, revision: expectedRevision },
    { $set: { enabled, updatedBy: req.user._id } },
    { new: true }
  ).lean();
  if (!result) throw new AppError(409, "android_agent.invalid");
  return summary(result);
}
async function run(req, id, payload, options = {}) {
  check(req, "android.write");
  safeId(id);
  if (
    !payload ||
    Object.keys(payload).some(key => !["deviceId", "revision"].includes(key)) ||
    typeof payload.deviceId !== "string" ||
    !Number.isSafeInteger(payload.revision)
  )
    fail();
  const details = await get(req, id, payload.revision);
  if (!details.enabled || details.revision !== payload.revision) throw new AppError(409, "android_agent.invalid");
  await auditWrite(req, "android.automation.execute", id, {
    deviceId: payload.deviceId,
    revision: payload.revision,
    digest: details.digest
  });
  return execute(req, payload.deviceId, details.workflow, {
    ...options,
    assertActive: async () =>
      !!(await Script.exists({
        _id: id,
        revision: payload.revision,
        enabled: true
      }))
  });
}
function capabilities(req) {
  check(req, "android.read");
  return {
    ...contract.capabilities(),
    workflowFormat: 1,
    importFormats: ["json"],
    maximumSteps: 60,
    javascriptExecution: false
  };
}
function validate(req, payload) {
  check(req, "android.write");
  if (!payload || Object.keys(payload).some(key => key !== "workflow")) fail();
  const workflow = validateWorkflow(payload.workflow);
  return {
    valid: true,
    id: workflow.id,
    title: workflow.title,
    scopes: workflow.scopes,
    steps: workflow.steps.length,
    digest: digest(workflow)
  };
}
module.exports = { list, get, save, setEnabled, run, capabilities, validate };
