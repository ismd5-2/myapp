"use strict";
const Review = require("../models/StudioReview"),
  reviews = require("./studioReviews"),
  AppError = require("./appError");
const kind = "studio.publish",
  enabled = () => process.env.STUDIO_SCHEDULES_DISABLED !== "1";
const stale = () => new AppError(409, "studio_pro.review_changed"),
  invalid = () => new AppError(400, "layout.invalid");
const layout = () => require("./siteLayout");
const pending = (id, version) => ({
  _id: id,
  status: "approved",
  "schedule.status": "scheduled",
  "schedule.version": version
});
async function dispatch(id, entry) {
  const payload = { id, version: entry.version };
  const job = await require("./jobQueue").enqueueDurable(kind, payload, {
    createdBy: entry.actor,
    delayMs: Math.max(0, entry.at.getTime() - Date.now()),
    dedupeKey: kind + "." + id + "." + entry.version
  });
  await Review.updateOne(pending(id, entry.version), { $set: { "schedule.jobId": String(job._id) } });
}
async function recover() {
  if (!enabled()) return;
  for await (const row of Review.find({
    status: "approved",
    "schedule.status": "scheduled",
    "schedule.jobId": { $exists: false }
  })
    .select("schedule")
    .lean()
    .cursor())
    await dispatch(row._id, row.schedule);
}
function command(row) {
  const theme = row.theme ? { theme: row.theme, confirmTheme: row.theme.id + "." + row.theme.version } : {};
  return { revision: row.revision, reviewId: row._id, note: row.note, ...theme };
}
async function preflight(actor, row) {
  const user = await reviews.actor(actor, "layout.publish"),
    state = await layout().get();
  const input = command(row);
  if (state.revision !== row.revision || row.status !== "approved") throw stale();
  const project = await layout().checkedPublication(await layout().candidate(input, state));
  if (
    require("./appearance").codeChanged(project, state.published) &&
    !require("./adminPermissions").can(user, "layout.code")
  )
    throw new AppError(403, "errors.forbidden");
  await reviews.authorize(state, input, project);
  return input;
}
async function set(actor, id, input) {
  if (!enabled()) throw stale();
  const at = new Date(input.at);
  if (
    typeof input.at !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(input.at) ||
    !Number.isFinite(at.getTime()) ||
    at.toISOString() !== input.at ||
    at.getTime() <= Date.now() ||
    typeof input.zone !== "string" ||
    input.zone.length > 100 ||
    !Number.isSafeInteger(input.version) ||
    input.version < 0
  )
    throw invalid();
  try {
    new Intl.DateTimeFormat("en", { timeZone: input.zone });
  } catch {
    throw invalid();
  }
  const row = await reviews.byId(id);
  await preflight(actor, row);
  const entry = { actor, version: input.version + 1, zone: input.zone, at, status: "scheduled" };
  const check = input.version ? input.version : { $exists: false };
  const changed = await Review.updateOne(
    { _id: id, status: "approved", "schedule.version": check },
    { $set: { schedule: entry } }
  );
  if (!changed.modifiedCount) throw stale();
  // Persist intent before enqueueing. Recovery replays only an unfinished hand-off with the same dedupe key.
  await dispatch(id, entry);
  return entry;
}
async function cancel(actor, id, version) {
  await reviews.actor(actor, "layout.publish");
  if (!Number.isSafeInteger(version) || version < 1) throw invalid();
  const result = await Review.updateOne(pending(id, version), {
    $inc: { "schedule.version": 1 },
    $set: { "schedule.status": "cancelled", "schedule.cancelledBy": actor, "schedule.cancelledAt": new Date() }
  });
  if (!result.modifiedCount) throw stale();
  return { cancelled: true };
}
async function run({ id, version }, ctx = {}) {
  const row = await Review.findOne(pending(id, version)).lean();
  if (!row) return { skipped: true };
  if (Date.now() < row.schedule.at.getTime()) throw new Error("studio_schedule_too_early");
  try {
    ctx.assertLease?.();
    if (!enabled()) throw stale();
    const input = await preflight(row.schedule.actor, row);
    ctx.assertLease?.();
    const result = await layout().mutate(input, row.schedule.actor, "publish", {
      version,
      assertLease: ctx.assertLease
    });
    return { published: true, revision: result.revision };
  } catch (e) {
    if (!(await Review.exists(pending(id, version)))) return { skipped: true };
    if (![400, 403, 404, 409, 413].includes(e.statusCode)) throw e;
    const changed = await Review.updateOne(pending(id, version), {
      $set: { "schedule.status": "blocked", "schedule.reason": e.i18nKey || "layout.invalid" }
    });
    return changed.modifiedCount ? { blocked: true } : { skipped: true };
  }
}
module.exports = { kind, set, cancel, run, recover, enabled };
