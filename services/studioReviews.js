"use strict";
const crypto = require("node:crypto"),
  Review = require("../models/StudioReview"),
  Layout = require("../models/SiteLayout");
const User = require("../models/User"),
  permissions = require("./adminPermissions"),
  snapshots = require("./studioSnapshots");
const AppError = require("./appError"),
  equal = (a, b) => String(a) === String(b);
const layout = () => require("./siteLayout"),
  forbidden = () => new AppError(403, "errors.forbidden");
const stale = () => new AppError(409, "studio_pro.review_changed"),
  invalid = () => new AppError(400, "layout.invalid");
const hash = draft => crypto.createHash("sha256").update(JSON.stringify(draft)).digest("hex");
const scopeOf = theme => (theme ? "theme:" + theme.id : "site");
const meta = row => ({
  id: row._id,
  status: row.status,
  revision: row.revision,
  liveRevision: row.liveRevision,
  theme: row.theme,
  requester: row.requester,
  reviewer: row.reviewer,
  note: row.note,
  reason: row.reason,
  createdAt: row.createdAt,
  digest: row.digest,
  schedule: row.schedule,
  noticePending: row.noticePending
});
async function actor(id, grant) {
  const user = await User.findById(id).lean();
  if (!user || user.status !== "active" || !permissions.can(user, grant)) throw forbidden();
  return user;
}
async function byId(id) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw invalid();
  const row = await Review.findById(id).lean();
  if (!row) throw new AppError(404, "errors.not_found");
  return row;
}
async function visible(id, row) {
  if (!equal(id, row.requester) && !equal(id, row.reviewer)) await actor(id, "layout.publish");
}
async function list(id) {
  const user = await actor(id, "layout.read");
  const rows = await Review.find(
    permissions.can(user, "layout.publish") ? {} : { $or: [{ requester: id }, { reviewer: id }] }
  )
    .select("-snapshot")
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  return rows.map(row => ({ ...meta(row), mine: equal(id, row.requester), assigned: equal(id, row.reviewer) }));
}
async function detail(id, key) {
  const row = await byId(key);
  await visible(id, row);
  const draft = await snapshots.open(row.snapshot);
  if (hash(draft) !== row.digest) throw stale();
  return { ...meta(row), draft };
}
async function notify(row) {
  const pending = row.status === "pending" || row.status === "cancelled";
  const userId = pending ? row.reviewer : row.requester;
  const filter = { _id: row._id, status: row.status };
  try {
    await require("./notification").create({
      userId,
      type: "info",
      titleKey: "studio_pro.approval_title",
      messageKey: "studio_pro.approval_" + row.status,
      params: { revision: row.revision },
      data: { reviewId: row._id, revision: row.revision },
      skipEmail: true,
      skipPush: true,
      dedupeKey: "studio.review." + row._id + "." + row.status
    });
    await Review.updateOne(filter, { $set: { noticePending: false } });
    return true;
  } catch {
    return false;
  }
}
async function retry(id, key) {
  const row = await byId(key);
  await visible(id, row);
  return { sent: await notify(row) };
}
async function policy(id, input) {
  await actor(id, "layout.publish");
  if (
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    typeof input.scope !== "string" ||
    !/^(site|theme:[a-f0-9-]{36})$/.test(input.scope) ||
    typeof input.enabled !== "boolean"
  )
    throw invalid();
  try {
    const result = await Layout.findOneAndUpdate(
      { _id: "site", revision: input.revision },
      { [input.enabled ? "$addToSet" : "$pull"]: { reviewScopes: input.scope }, $inc: { revision: 1 } },
      { upsert: input.revision === 0, returnDocument: "after" }
    ).lean();
    if (!result) throw stale();
    require("./realtime").emitLocalPermission?.("layout.read", "appearance:changed", {
      revision: result.revision,
      action: "policy"
    });
    return { revision: result.revision, reviewScopes: result.reviewScopes };
  } catch (error) {
    if (error.code === 11000) throw stale();
    throw error;
  }
}
async function submit(id, input) {
  await actor(id, "layout.write");
  const state = await layout().get();
  if (state.revision !== input.revision) throw stale();
  if (typeof input.reviewer !== "string" || !input.reviewer.trim()) throw invalid();
  const reviewer = await User.findOne({ username: input.reviewer.trim().toLowerCase() }).lean();
  if (!reviewer || equal(id, reviewer._id)) throw forbidden();
  await actor(reviewer._id, "layout.publish");
  const project = await layout().checkedPublication(await layout().candidate(input, state));
  const theme = input.theme ? { id: input.theme.id, version: input.theme.version } : null;
  const author = theme
    ? (
        await require("../models/StudioTheme")
          .findById(theme.id + "." + theme.version)
          .select("actor")
          .lean()
      )?.actor
    : state.draftBy || state.updatedBy;
  if (equal(reviewer._id, author)) throw forbidden();
  const row = {
    _id: crypto.randomUUID(),
    requester: id,
    reviewer: reviewer._id,
    author,
    revision: state.revision,
    liveRevision: state.publicationRevision || 0,
    theme,
    digest: hash(project),
    status: "pending",
    note: String(input.note || "").slice(0, 400),
    noticePending: true
  };
  await snapshots.transaction([], [project], async session => {
    await Review.create([{ ...row, snapshot: await snapshots.pack(project, session) }], { session });
  });
  await notify(row);
  return meta(await byId(row._id));
}
async function decide(id, key, status, reason = "") {
  const row = await byId(key),
    cancel = status === "cancelled";
  if (!["changes", "approved", "cancelled"].includes(status)) throw invalid();
  if (cancel ? !equal(id, row.requester) && !equal(id, row.reviewer) : !equal(id, row.reviewer)) throw forbidden();
  if (!cancel || equal(id, row.reviewer)) await actor(id, "layout.publish");
  else await actor(id, "layout.write");
  if (!cancel) {
    if (equal(row.requester, id) || equal(row.author, id)) throw forbidden();
    const state = await layout().get();
    if (state.revision !== row.revision || hash(await snapshots.open(row.snapshot)) !== row.digest) throw stale();
  }
  const changed = await Review.findOneAndUpdate(
    { _id: key, status: { $in: cancel ? ["pending", "approved"] : ["pending"] } },
    { $set: { status, reason: String(reason).slice(0, 500), decidedAt: new Date(), noticePending: true } },
    { returnDocument: "after" }
  ).lean();
  if (!changed) throw stale();
  await notify(changed);
  return meta(await byId(key));
}
async function authorize(state, input, project) {
  const scopes = state.reviewScopes || [];
  if (!input.reviewId) {
    if (scopes.includes("site") || scopes.includes(scopeOf(input.theme))) throw stale();
    return null;
  }
  const row = await byId(input.reviewId);
  if (
    row.status !== "approved" ||
    row.revision !== state.revision ||
    row.liveRevision !== (state.publicationRevision || 0) ||
    scopeOf(row.theme) !== scopeOf(input.theme) ||
    row.theme?.version !== input.theme?.version ||
    row.digest !== hash(project) ||
    row.digest !== hash(await snapshots.open(row.snapshot))
  )
    throw stale();
  await actor(row.reviewer, "layout.publish");
  await actor(row.requester, "layout.write");
  if (equal(row.reviewer, row.requester) || equal(row.reviewer, row.author)) throw forbidden();
  return row;
}
async function consume(row, session, revision, worker) {
  if (worker) {
    worker.assertLease?.();
    if (
      !require("./studioSchedules").enabled() ||
      row.schedule?.status !== "scheduled" ||
      row.schedule.version !== worker.version
    )
      throw stale();
  }
  if (!session) throw stale();
  const result = await Review.updateOne(
    {
      _id: row._id,
      status: "approved",
      digest: row.digest,
      ...(worker
        ? { "schedule.version": worker.version, "schedule.status": "scheduled", "schedule.at": { $lte: new Date() } }
        : { "schedule.status": { $ne: "scheduled" } })
    },
    {
      $set: {
        status: "published",
        publication: revision,
        noticePending: true,
        ...(worker ? { "schedule.status": "published", "schedule.finishedAt": new Date() } : {})
      }
    },
    { session }
  );
  if (!result.modifiedCount) throw stale();
}
module.exports = { list, detail, submit, decide, retry, policy, authorize, consume, actor, byId, notify, hash };
