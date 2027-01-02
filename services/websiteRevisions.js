"use strict";
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Config = require("../models/Config");
const AppError = require("./appError");

const Version =
  mongoose.models.WebsiteVersion ||
  mongoose.model(
    "WebsiteVersion",
    new mongoose.Schema({
      actor: { type: mongoose.Schema.Types.ObjectId, required: true },
      scope: { type: String, enum: ["general", "announcement"], required: true },
      previous: mongoose.Schema.Types.Mixed,
      changed: [String],
      at: { type: Date, default: Date.now, expires: 90 * 86400 }
    })
  );
const general = [
  "app_name",
  "site_title",
  "siteDescription",
  "site_description",
  "site_public_contact_email",
  "site_theme",
  "site_page_loader",
  "site_language",
  "site_time_zone",
  "site_date_time_format",
  "maintenance",
  "registration_enabled",
  "require_email_verification",
  "single_login_session"
];
const filters = {
  general: { $in: general },
  announcement: /^site_announcement_/,
  login: /^(login_|telegram_bot_token$|telegram_webhook_secret$)/,
  mail: /^smtp_/
};
function scopeOf(key) {
  if (general.includes(key)) return "general";
  return ["announcement", "login", "mail"].find(scope => filters[scope].test(key));
}
function tag(rows) {
  const stamps = rows
    .map(row => [row.key, String(row._id), row.revision || 0, row.updatedAt?.getTime() || 0])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return crypto.createHash("sha256").update(JSON.stringify(stamps)).digest("hex");
}
let published = {};
function loaded(rows) {
  published = Object.fromEntries(
    Object.keys(filters).map(scope => [scope, tag(rows.filter(row => scopeOf(row.key) === scope))])
  );
}
function revisions() {
  const { general, login, announcement } = published;
  return { general, login, announcement };
}
function snapshot(current, scope) {
  if (scope === "announcement") {
    const { enabled, title, content, format } = current.announcement;
    return {
      announcementEnabled: enabled,
      announcementTitle: title,
      announcementContent: content,
      announcementFormat: format
    };
  }
  const {
    appName,
    description,
    contactEmail,
    theme,
    pageLoader,
    timeZone,
    dateTimeFormat,
    language,
    maintenance,
    registrationEnabled,
    requireEmailVerification,
    singleLoginSession
  } = current;
  return {
    appName,
    description,
    contactEmail,
    theme,
    pageLoader,
    timeZone,
    dateTimeFormat,
    language,
    maintenance,
    registrationEnabled,
    requireEmailVerification,
    singleLoginSession
  };
}
async function guard(req, scope, work) {
  const revision = req.body?.websiteRevision ?? published[scope];
  const conflict = () => new AppError(409, "website_next.conflict");
  if (!revision || revision !== published[scope]) {
    await require("./config").refresh();
    throw conflict();
  }
  // Production commits settings and history together. Standalone MongoDB
  // has no transactions, so serialize editors using the shared per-group lease.
  const topology = await mongoose.connection.db.admin().command({ hello: 1 });
  const supportsTransactions = topology.setName || topology.msg === "isdbgrid";
  const session = supportsTransactions ? await mongoose.startSession() : null;
  let after = [];
  const apply = async lease => {
    after = [];
    const rows = await Config.find({ key: filters[scope] }).select("key revision updatedAt").session(session).lean();
    if (tag(rows) !== revision || published[scope] !== revision) throw conflict();
    const tx = { session, scope, afterCommit: fn => after.push(fn) };
    const previous = ["general", "announcement"].includes(scope)
      ? snapshot(require("./siteSettings").get(), scope)
      : {};
    const changed = Object.keys(previous).filter(key => req.body[key] !== undefined && req.body[key] !== previous[key]);
    lease?.assert();
    await work(tx);
    lease?.assert();
    if (changed.length) await Version.create([{ scope, actor: req.user._id, previous, changed }], { session });
  };
  try {
    if (session) await session.withTransaction(() => apply());
    else
      await require("./operationLock").run("website-settings", apply, {
        key: "website-" + scope,
        busyMessage: "website_next.conflict"
      });
  } catch (e) {
    if (!session || e.statusCode === 409 || e.code === 11000) await require("./config").refresh();
    if (e.statusCode === 409 || e.code === 11000) throw conflict();
    throw e;
  } finally {
    await session?.endSession();
  }
  for (const callback of after) await callback();
}
function list() {
  return Version.find().sort({ _id: -1 }).limit(20).select("scope actor changed at").lean();
}
async function read(id) {
  if (!/^[0-9a-f]{24}$/.test(id)) throw new AppError(400, "errors.validation");
  const row = await Version.findById(id).lean();
  if (!row) throw new AppError(404, "errors.not_found");
  return row;
}
module.exports = { loaded, revisions, mail: () => published.mail, scopeOf, guard, snapshot, list, read };
