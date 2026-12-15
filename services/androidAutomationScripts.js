"use strict";

const crypto = require("node:crypto");
const Script = require("../models/AndroidAutomationScript");
const Run = require("../models/AndroidAutomationRun");
const permissions = require("./adminPermissions");
const audit = require("./audit");
const AppError = require("./appError");
const { validateWorkflow } = require("./androidAutomationWorkflow");
const importer = require("./androidAutomationImport");
const packages = require("./androidAutomationPackages");
const contract = require("./androidAutomationContract");
const realtime = require("./realtime");
const tablePresentation = require("./tablePresentation");

const catalogChanged = () => realtime.emitLocalPermission("android.read", "android:automation-catalog", {});
const historyChanged = req => realtime.emitLocalUser(String(req.user._id), "android:automation-history", {});
function pageLimit(req) {
  const value = req.query?.limit;
  if (value === undefined) return 20;
  if (typeof value !== "string" || !/^(10|20)$/.test(value)) fail();
  return Number(value);
}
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
function parsePayload(payload, extra = []) {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    Object.keys(payload).some(key => !["workflow", "format", "source", ...extra].includes(key))
  )
    fail();
  const hasWorkflow = Object.hasOwn(payload, "workflow");
  const hasSource = Object.hasOwn(payload, "source") || Object.hasOwn(payload, "format");
  if (
    hasWorkflow === hasSource ||
    (hasSource && (typeof payload.source !== "string" || typeof payload.format !== "string"))
  )
    fail();
  return hasWorkflow ? validateWorkflow(payload.workflow) : importer.parseScriptSource(payload);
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
  const limit = pageLimit(req);
  const cursor = req.query?.cursor ? safeId(req.query.cursor) : null;
  const input = req.query || {};
  const filter = cursor ? { _id: { $gt: cursor } } : {};
  const match = tablePresentation.pattern(input.q);
  if (match) filter.$or = [{ title: match }, { _id: match }];
  const { nextCursor, ...page } = await tablePresentation.mongoPage(Script, filter, input, {
    limit,
    direction: 1,
    select: "-versions",
    serialize: summary
  });
  return nextCursor === undefined ? page : { ...page, hasMore: Boolean(nextCursor), cursor: nextCursor };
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
  const workflow = parsePayload(payload, ["expectedRevision"]);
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
      catalogChanged();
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
    { returnDocument: "after" }
  ).lean();
  if (!updated) throw new AppError(409, "android_agent.invalid");
  catalogChanged();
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
    { returnDocument: "after" }
  ).lean();
  if (!result) throw new AppError(409, "android_agent.invalid");
  catalogChanged();
  return summary(result);
}
const RUN_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function safeRun(row) {
  return {
    id: row._id,
    scriptId: row.scriptId,
    revision: row.revision,
    deviceId: String(row.device),
    state: row.state,
    stepCount: row.stepCount,
    lastStep: row.lastStep,
    lastType: row.lastType,
    lastStatus: row.lastStatus,
    reason: row.reason,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt
  };
}
async function reconcileStaleRuns(req) {
  // More than the 120s hard runner deadline plus a conservative 60s grace.
  // A crashed worker cannot leave stale runs looking indefinitely active.
  await Run.updateMany(
    {
      actor: req.user._id,
      session: String(req.authSessionId),
      state: "running",
      $or: [
        { leaseUntil: { $lte: new Date() } },
        { leaseUntil: null, createdAt: { $lt: new Date(Date.now() - 180000) } }
      ]
    },
    {
      $set: {
        state: "unknown",
        reason: "PROCESS_INTERRUPTED",
        finishedAt: new Date(),
        leaseUntil: null,
        expiresAt: new Date(Date.now() + 7 * 86400000)
      }
    }
  );
}
async function runHistory(req) {
  check(req, "android.read");
  await reconcileStaleRuns(req);
  const limit = pageLimit(req);
  let cursor = null;
  if (req.query?.cursor !== undefined) {
    try {
      const raw = req.query.cursor;
      if (typeof raw !== "string" || raw.length > 200 || !/^[A-Za-z0-9_-]+$/.test(raw)) fail();
      cursor = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
      if (
        !cursor ||
        Object.keys(cursor).sort().join(",") !== "id,time" ||
        !RUN_ID.test(cursor.id) ||
        typeof cursor.time !== "string" ||
        !Number.isFinite(Date.parse(cursor.time))
      )
        fail();
    } catch {
      fail();
    }
  }
  const input = req.query || {};
  const start = tablePresentation.offset(input, limit);
  const filter = { actor: req.user._id, session: String(req.authSessionId) };
  const match = tablePresentation.pattern(input.q);
  if (match) filter.$and = [{ $or: ["scriptId", "state", "lastType", "reason"].map(key => ({ [key]: match })) }];
  if (cursor) {
    const createdAt = new Date(cursor.time);
    filter.$or = [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: cursor.id } }];
  }
  const runs = Run.find(filter).sort({ createdAt: -1, _id: -1 }).select("-actor -session -expiresAt");
  if (start !== null) {
    const [items, total] = await Promise.all([runs.skip(start).limit(limit).lean(), Run.countDocuments(filter)]);
    return { items: items.map(safeRun), total };
  }
  const rows = await runs.limit(limit + 1).lean();
  const last = rows[limit - 1];
  return {
    items: rows.slice(0, limit).map(safeRun),
    hasMore: rows.length > limit,
    cursor:
      rows.length > limit
        ? Buffer.from(JSON.stringify({ time: last.createdAt.toISOString(), id: last._id })).toString("base64url")
        : null
  };
}
async function runInfo(req, runId) {
  check(req, "android.read");
  if (typeof runId !== "string" || !RUN_ID.test(runId)) fail();
  await reconcileStaleRuns(req);
  const row = await Run.findOne({
    _id: runId,
    actor: req.user._id,
    session: String(req.authSessionId)
  })
    .select("-actor -session -expiresAt")
    .lean();
  if (!row) throw new AppError(404, "android_agent.invalid");
  return safeRun(row);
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
  if (details.workflow.executionMode === "continuous" && !options.unbounded)
    throw new AppError(409, "android_automation.continuous_batch_required");
  await auditWrite(req, "android.automation.execute", id, {
    deviceId: payload.deviceId,
    revision: payload.revision,
    digest: details.digest
  });
  const runId = crypto.randomUUID();
  await Run.create({
    _id: runId,
    scriptId: id,
    revision: payload.revision,
    device: payload.deviceId,
    actor: req.user._id,
    session: String(req.authSessionId),
    state: "running",
    leaseUntil: options.unbounded ? new Date(Date.now() + 45000) : null,
    expiresAt: options.unbounded ? null : new Date(Date.now() + 7 * 86400000)
  });
  if (!options.quietHistory) historyChanged(req);
  let lastProgress = 0;
  try {
    if (typeof options.onStarted === "function") await options.onStarted(runId);
    const result = await execute(req, payload.deviceId, details.workflow, {
      ...options,
      runId,
      assertActive: async () =>
        !!(await Script.exists({ _id: id, revision: payload.revision, enabled: true })) &&
        (typeof options.assertActive !== "function" || !!(await options.assertActive())),
      onEvent: async event => {
        if (options.unbounded && Date.now() - lastProgress < 1000) return;
        lastProgress = Date.now();
        // Never persist UI strings, selectors, step arguments, screenshots or script outputs.
        await Run.updateOne(
          { _id: runId, state: "running" },
          {
            $set: {
              lastStep: String(event.index).slice(0, 120),
              lastType: String(event.type).slice(0, 24),
              lastStatus: event.status
            }
          }
        );
        if (typeof options.onEvent === "function") await options.onEvent(event);
      }
    });
    await Run.updateOne(
      { _id: runId, state: "running" },
      {
        $set: {
          state: "succeeded",
          stepCount: result.stepCount,
          finishedAt: new Date(),
          leaseUntil: null,
          expiresAt: new Date(Date.now() + 7 * 86400000)
        }
      }
    );
    if (!options.quietHistory) historyChanged(req);
    return result;
  } catch (error) {
    const code = String(error?.code || "");
    const safeReason = /^ANDROID_(WORKFLOW|AUTOMATION)_[A-Z_]+$/.test(code) ? code : "EXECUTION_FAILED";
    const unknown = error.outcomeUnknown === true || /UNKNOWN|TIMEOUT|CANCELLED_OUTCOME/.test(safeReason);
    try {
      await Run.updateOne(
        { _id: runId, state: "running" },
        {
          $set: {
            state: unknown ? "unknown" : "failed",
            reason: safeReason,
            leaseUntil: null,
            expiresAt: new Date(Date.now() + 7 * 86400000),
            finishedAt: new Date()
          }
        }
      );
    } catch {
      // Preserve the original device outcome/error; do not retry an uncertain action.
    }
    if (!options.quietHistory) historyChanged(req);
    throw error;
  }
}

function capabilities(req) {
  check(req, "android.read");
  return {
    ...contract.capabilities(),
    workflowFormat: 1,
    importFormats: ["json", "yaml", "js"],
    javascriptExecution: true,
    javascriptRuntime: "quickjs-wasm",
    javascriptImportMode: "metadata-header-or-static-json-module",
    maximumSteps: 60
  };
}
function validate(req, payload) {
  check(req, "android.write");
  const workflow = parsePayload(payload);
  return {
    valid: true,
    id: workflow.id,
    title: workflow.title,
    scopes: workflow.scopes,
    steps: workflow.steps?.length ?? null,
    runtime: workflow.javascript === undefined ? "json" : "quickjs-wasm",
    digest: digest(workflow)
  };
}
async function exportSource(req, id, revision, format = "json") {
  const item = await get(req, id, revision);
  return {
    filename: item.id + "." + (format === "js" ? "js" : "json"),
    format,
    source: importer.exportScript(item.workflow, format)
  };
}
async function exportPackage(req, id, revision) {
  const item = await get(req, id, revision);
  return packages.createPackage(item.workflow);
}
async function importPackage(req, raw, expectedRevision, targetId) {
  check(req, "android.write");
  let artifact;
  try {
    artifact = packages.importPackage(raw);
  } catch {
    fail();
  }
  if (targetId !== undefined) artifact.workflow.id = safeId(targetId);
  return save(req, { workflow: artifact.workflow, ...(expectedRevision === undefined ? {} : { expectedRevision }) });
}
module.exports = {
  list,
  get,
  save,
  setEnabled,
  run,
  runHistory,
  runInfo,
  capabilities,
  validate,
  exportSource,
  exportPackage,
  importPackage
};
