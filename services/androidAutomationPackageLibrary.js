"use strict";
const Package = require("../models/AndroidAutomationPackage");
const User = require("../models/User");
const scripts = require("./androidAutomationScripts");
const packages = require("./androidAutomationPackages");
const permissions = require("./adminPermissions");
const audit = require("./audit");
const realtime = require("./realtime");
const AppError = require("./appError");
const apiPagination = require("./apiPagination");
const tablePresentation = require("./tablePresentation");
function fail(status = 400) {
  throw new AppError(status, "android_automation.package_invalid");
}
function check(req, write = false) {
  if (
    !req?.user?._id ||
    !req.authSessionId ||
    !permissions.can(req.user, "android.read") ||
    (write && !permissions.can(req.user, "android.write"))
  )
    throw new AppError(403, "errors.forbidden");
}
function id(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) fail();
  return value;
}
function fields(raw, allowed) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some(k => !allowed.includes(k))) fail();
}
const access = req => ({ $or: [{ createdBy: req.user._id }, { sharedWith: req.user._id }] });
const summary = (row, req) => ({
  id: String(row._id),
  title: row.title,
  revision: row.revision,
  accessRevision: row.accessRevision,
  owned: String(row.createdBy) === String(req.user._id),
  updatedAt: row.updatedAt,
  sharedWith: String(row.createdBy) === String(req.user._id) ? row.sharedWith.map(String) : undefined
});
function changed(row, extra = []) {
  for (const owner of new Set([String(row.createdBy), ...row.sharedWith.map(String), ...extra.map(String)]))
    realtime.emitLocalUser(owner, "android:automation-packages", {});
}
async function record(req, action, target) {
  if (
    !(await audit.record(req, {
      action: "android.automation.package." + action,
      resource: "android-automation",
      target: String(target)
    }))
  )
    throw new AppError(503, "android_agent.unavailable");
}
async function list(req) {
  check(req);
  const input = req.query || {};
  const { limit, before } = apiPagination.parse(input, { defaultLimit: 10 });
  const filter = access(req);
  if (before) filter._id = { $gt: before };
  const match = tablePresentation.pattern(input.q);
  if (match) filter.title = match;
  const { nextCursor, ...page } = await tablePresentation.mongoPage(Package, filter, input, {
    limit,
    direction: 1,
    select: "-versions",
    serialize: row => summary(row, req)
  });
  return nextCursor === undefined ? page : { ...page, hasMore: Boolean(nextCursor), cursor: nextCursor };
}
async function get(req, packageId, revision) {
  check(req);
  id(packageId);
  const row = await Package.findOne({ _id: packageId, ...access(req) }).lean();
  if (!row) fail(404);
  const number = revision === undefined ? row.revision : Number(revision);
  if (!Number.isSafeInteger(number) || number < 1) fail();
  const version = row.versions.find(v => v.number === number);
  if (!version) fail(404);
  return {
    ...summary(row, req),
    selectedRevision: number,
    artifact: version.artifact,
    versions: row.versions.map(v => ({ number: v.number, createdAt: v.createdAt }))
  };
}
async function publish(req, raw, packageId) {
  check(req, true);
  fields(raw, ["scriptId", "scriptRevision", "description", "tags", "expectedRevision", "expectedAccessRevision"]);
  if (typeof raw.scriptId !== "string" || !Number.isSafeInteger(raw.scriptRevision) || raw.scriptRevision < 1) fail();
  let current = null;
  if (packageId) {
    id(packageId);
    current = await Package.findOne({ _id: packageId, createdBy: req.user._id }).lean();
    if (!current) fail(404);
    if (
      !Number.isSafeInteger(raw.expectedRevision) ||
      current.revision !== raw.expectedRevision ||
      !Number.isSafeInteger(raw.expectedAccessRevision) ||
      current.accessRevision !== raw.expectedAccessRevision
    )
      fail(409);
  } else {
    if (raw.expectedRevision !== undefined || raw.expectedAccessRevision !== undefined) fail();
    if ((await Package.countDocuments({ createdBy: req.user._id })) >= 50) fail(409);
  }
  const source = await scripts.get(req, raw.scriptId, raw.scriptRevision);
  let artifact;
  try {
    artifact = packages.createPackage(source.workflow, { description: raw.description, tags: raw.tags });
  } catch {
    fail();
  }
  await record(req, current ? "revise" : "publish", packageId || source.id);
  const version = { number: current ? current.revision + 1 : 1, artifact, createdAt: new Date() };
  const row = current
    ? await Package.findOneAndUpdate(
        {
          _id: packageId,
          createdBy: req.user._id,
          revision: raw.expectedRevision,
          accessRevision: raw.expectedAccessRevision
        },
        {
          $set: { title: artifact.manifest.title },
          $inc: { revision: 1, accessRevision: 1 },
          $push: { versions: { $each: [version], $slice: -20 } }
        },
        { returnDocument: "after" }
      ).lean()
    : await Package.create({
        title: artifact.manifest.title,
        createdBy: req.user._id,
        sharedWith: [],
        versions: [version]
      });
  if (!row) fail(409);
  changed(row);
  return summary(row, req);
}
async function share(req, packageId, raw) {
  check(req, true);
  id(packageId);
  fields(raw, ["expectedAccessRevision", "recipientIds"]);
  if (
    !Number.isSafeInteger(raw.expectedAccessRevision) ||
    !Array.isArray(raw.recipientIds) ||
    raw.recipientIds.length > 20
  )
    fail();
  const ids = raw.recipientIds.map(id).map(x => x.toLowerCase());
  if (new Set(ids).size !== ids.length || ids.includes(String(req.user._id))) fail();
  // Sharing IDs are supplied explicitly; this endpoint never enumerates private user accounts.
  const users = await User.find({ _id: { $in: ids }, active: { $ne: false } })
    .select("role permissions")
    .lean();
  if (users.length !== ids.length || users.some(user => !permissions.can(user, "android.read"))) fail();
  const old = await Package.findOne({ _id: packageId, createdBy: req.user._id }).select("-versions").lean();
  if (!old) fail(404);
  await record(req, "share", packageId);
  const row = await Package.findOneAndUpdate(
    { _id: packageId, createdBy: req.user._id, accessRevision: raw.expectedAccessRevision },
    { $set: { sharedWith: ids }, $inc: { accessRevision: 1 } },
    { returnDocument: "after" }
  )
    .select("-versions")
    .lean();
  if (!row) fail(409);
  changed(row, old.sharedWith);
  return summary(row, req);
}
async function remove(req, packageId, revision) {
  check(req, true);
  id(packageId);
  if (!Number.isSafeInteger(revision)) fail();
  const row = await Package.findOne({ _id: packageId, createdBy: req.user._id, accessRevision: revision })
    .select("-versions")
    .lean();
  if (!row) fail(409);
  await record(req, "delete", packageId);
  const result = await Package.deleteOne({ _id: packageId, createdBy: req.user._id, accessRevision: revision });
  if (!result.deletedCount) fail(409);
  changed(row);
  return { deleted: true };
}
async function use(req, packageId, raw) {
  check(req, true);
  fields(raw, ["revision", "targetId"]);
  const item = await get(req, packageId, raw.revision);
  if (
    !Number.isSafeInteger(raw.revision) ||
    raw.revision < 1 ||
    typeof raw.targetId !== "string" ||
    !/^[a-z][a-z0-9_-]{2,63}$/.test(raw.targetId)
  )
    fail();
  await record(req, "use", packageId);
  // A recipient gets a fresh disabled script; no trigger/device/session/permissions are copied.
  return scripts.save(req, { workflow: { ...item.artifact.workflow, id: raw.targetId } });
}
module.exports = { list, get, publish, share, remove, use };
