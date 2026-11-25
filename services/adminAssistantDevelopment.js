/* Development handoff only. No AI, arbitrary URL fetching, shell or deploy. */
const Brief = require("../models/AdminAssistantBrief");
const Settings = require("../models/AdminAssistantSettings");
const assistant = require("./adminAssistant");
const secretCrypto = require("./secretCrypto");
const profiles = require("./adminAssistantProfiles");
const health = require("./health");
const audit = require("./audit");
const realtime = require("./realtime");
const AppError = require("./appError");
const workflow = Object.freeze(["review", "reproduce", "patch", "test", "rollback", "ci", "deploy", "verify"]);
const limits = { issueUrl: 150, title: 200, description: 8000, expected: 2000, actual: 2000 };
function validate(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(key => ![...Object.keys(limits), "kind"].includes(key))
  )
    throw new AppError(400, "admin_ai.invalid_brief");
  const result = {};
  for (const [key, max] of Object.entries(limits)) {
    if (body[key] !== undefined && (typeof body[key] !== "string" || body[key].length > max))
      throw new AppError(400, "admin_ai.invalid_brief");
    result[key] = (body[key] || "").trim();
  }
  if (!result.title || !result.description || !["bug", "enhancement"].includes(body.kind))
    throw new AppError(400, "admin_ai.invalid_brief");
  // References are supplied by the administrator, not fetched or verified.
  // Accept any well-formed GitHub issue URL so owner/repository transfers do
  // not require code changes; the server validates the active repository when
  // the reference is consumed.
  if (
    result.issueUrl &&
    !/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}\/issues\/[1-9][0-9]{0,9}$/.test(
      result.issueUrl
    )
  )
    throw new AppError(400, "admin_ai.invalid_brief");
  result.kind = body.kind;
  return result;
}
async function sanitizeSource(source) {
  await profiles.refreshSecrets();
  const stored = await Settings.findById("openai").select("+apiKey").lean();
  let key = "";
  try {
    key = stored?.apiKey ? secretCrypto.decrypt(stored.apiKey) : "";
  } catch {
    /* Built-in work briefs remain available when a stored provider key is unreadable. */
  }
  return Object.fromEntries(
    Object.entries(source).map(([name, value]) => [
      name,
      (key ? assistant.redact(value).split(key).join("[REDACTED]") : assistant.redact(value)).slice(
        0,
        limits[name] || 100
      )
    ])
  );
}
async function create(req, body, evidenceLinks = []) {
  assistant.assertAdmin(req);
  const source = validate(body);
  if ((await Brief.countDocuments({ owner: req.user._id, expiresAt: { $gt: new Date() } })) >= 100)
    throw new AppError(409, "admin_ai.brief_limit");
  const live = health.live(),
    ready = health.ready();
  const item = await Brief.create({
    owner: req.user._id,
    source: await sanitizeSource(source),
    ...(evidenceLinks.length ? { evidenceLinks } : {}),
    baseline: {
      capturedAt: new Date().toISOString(),
      release: assistant.safe(live.release),
      ready: ready.ready === true,
      checks: assistant.safe(ready.checks),
      sourceVerification: "administrator_supplied",
      checksCompleted: false
    },
    workflow: [...workflow]
  });
  const entry = await audit.record(req, {
    action: "admin_ai.brief_created",
    resource: "admin-assistant",
    target: item._id,
    metadata: { mode: "manual_template", releaseSha: live.release?.releaseSha }
  });
  if (!entry) {
    await Brief.deleteOne({ _id: item._id, owner: req.user._id });
    throw new AppError(503, "admin_ai.audit_unavailable");
  }
  realtime.emitLocalUser(String(req.user._id), "admin:assistant:briefs", {});
  const result = item.toObject();
  delete result.owner;
  return result;
}
async function history(req) {
  assistant.assertAdmin(req);
  return Brief.find({ owner: req.user._id, expiresAt: { $gt: new Date() } })
    .select("source.title source.issueUrl baseline.release createdAt expiresAt")
    .sort({ createdAt: -1 })
    .limit(30)
    .lean();
}
async function find(req, value) {
  assistant.assertAdmin(req);
  if (!/^[a-f0-9]{24}$/i.test(String(value || ""))) throw new AppError(404, "errors.not_found");
  const result = await Brief.findOne({ _id: String(value), owner: req.user._id, expiresAt: { $gt: new Date() } })
    .select("-owner")
    .lean();
  if (!result) throw new AppError(404, "errors.not_found");
  return result;
}

function validateProgress(body) {
  const statuses = ["pending", "in_progress", "blocked", "reported_complete"];
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(key => !["revision", "step", "status", "note", "releaseSha"].includes(key)) ||
    !Number.isSafeInteger(body.revision) ||
    body.revision < 0 ||
    body.revision > 100 ||
    !workflow.includes(body.step) ||
    !statuses.includes(body.status) ||
    typeof body.note !== "string" ||
    !body.note.trim() ||
    body.note.length > 4000 ||
    (body.releaseSha !== undefined &&
      (typeof body.releaseSha !== "string" || !/^[a-f0-9]{40}$/.test(body.releaseSha))) ||
    (body.status === "reported_complete" && !body.releaseSha)
  )
    throw new AppError(400, "admin_ai.invalid_progress");
  return { step: body.step, status: body.status, note: body.note.trim(), releaseSha: body.releaseSha || "" };
}
async function recordProgress(req, id, body) {
  assistant.assertAdmin(req);
  const source = validateProgress(body);
  const current = await find(req, id);
  if ((current.revision || 0) !== body.revision) throw new AppError(409, "admin_ai.progress_conflict");
  const progress = current.progress || [];
  if (progress.length >= 100) throw new AppError(409, "admin_ai.progress_limit");
  const sanitized = await sanitizeSource({ description: source.note });
  const entry = {
    ...source,
    note: sanitized.description.slice(0, 4000),
    recordedAt: new Date(),
    verification: "administrator_supplied"
  };
  // Audit attempts before mutation. A failed CAS remains an attempted update, never a completion receipt.
  const logged = await audit.record(req, {
    action: "admin_ai.brief_progress_requested",
    resource: "admin-assistant",
    target: id,
    metadata: { step: source.step, status: source.status, revision: body.revision, releaseSha: source.releaseSha }
  });
  if (!logged) throw new AppError(503, "admin_ai.audit_unavailable");
  const result = await Brief.findOneAndUpdate(
    {
      _id: current._id,
      owner: req.user._id,
      expiresAt: { $gt: new Date() },
      ...(body.revision === 0
        ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] }
        : { revision: body.revision }),
      "progress.99": { $exists: false }
    },
    { $push: { progress: entry }, $inc: { revision: 1 } },
    { new: true, runValidators: true }
  )
    .select("-owner")
    .lean();
  if (!result) throw new AppError(409, "admin_ai.progress_conflict");
  realtime.emitLocalUser(String(req.user._id), "admin:assistant:briefs", {});
  return result;
}
module.exports = { validate, create, history, find, workflow, validateProgress, recordProgress };
