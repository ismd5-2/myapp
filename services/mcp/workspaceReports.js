"use strict";
const { z } = require("zod");
const semver = require("semver");
const { empty, flag, ref } = require("./metrics");
const count = z.number().int().nonnegative();
const sumIf = condition => ({ $sum: { $cond: [condition, 1, 0] } });
const categories = ["access", "payment", "technical", "general"];
function draft({ category = "general", lang = "vi" }) {
  const labels = (lang === "en" ? require("../../locales/en.json") : require("../../locales/vi.json")).mcp;
  return { category, lang, text: labels["draft_" + category], requiresReview: true };
}
async function supportQueue(user, a, now) {
  const [result] = await require("../../models/SupportTicket")
    .aggregate([
      { $match: { status: { $in: ["new", "working", "waiting"] }, mergedInto: null } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          unassigned: sumIf({ $eq: [{ $ifNull: ["$assignee", null] }, null] }),
          urgent: sumIf({ $eq: ["$priority", "urgent"] }),
          waiting: sumIf({ $eq: ["$status", "waiting"] }),
          overdue: sumIf({
            $and: [
              { $eq: [{ $ifNull: ["$firstReplyAt", null] }, null] },
              { $eq: [{ $type: "$replyDueAt" }, "date"] },
              { $lte: ["$replyDueAt", new Date(now)] }
            ]
          })
        }
      },
      { $project: { _id: 0 } }
    ])
    .option({ maxTimeMS: 1000 });
  const r = result || { total: 0, unassigned: 0, urgent: 0, waiting: 0, overdue: 0 };
  return {
    ...r,
    next: r.urgent ? "urgent" : r.overdue ? "overdue" : r.unassigned ? "assign" : r.total ? "review" : "clear"
  };
}
function translationHealth(user, { code = "en" }) {
  const catalog = require("../languageCatalog");
  const state = require("../localeStore").read();
  if (
    !require("../i18n")
      .languages(state)
      .some(lang => lang.code === code)
  )
    return null;
  const ctx = catalog.context(state, code);
  const config = require("../translationProviders").settings();
  let invalid = 0,
    missing = 0,
    review = 0,
    stale = 0;
  for (const key of ctx.keys) {
    const row = ctx.describe(key);
    if (!row.value.trim()) missing++;
    if (row.invalid) invalid++;
    if (row.stale) stale++;
    if (row.suggestion) review++;
  }
  const status = ctx.row.translation?.status;
  const phase = ["queued", "running", "failed", "completed", "paused", "waiting"].includes(status)
    ? status
    : status
      ? "other"
      : "idle";
  return {
    code,
    total: ctx.keys.length,
    invalid,
    missing,
    review,
    stale,
    phase,
    google: !!config.hasGoogleKey,
    lara: !!config.hasLaraKey,
    next: invalid
      ? "variables"
      : phase === "failed"
        ? "provider"
        : stale || review
          ? "review"
          : missing
            ? "translate"
            : "clear"
  };
}
function compatibility(row, digest) {
  const range = row.manifest?.core;
  const version = row.manifest?.version;
  const valid = typeof version === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version);
  const compatible =
    typeof range === "string" && range.length <= 120 && range.trim() && semver.validRange(range)
      ? semver.satisfies(require("../../package.json").version, range)
      : null;
  const quarantined = !!row.health?.quarantinedAt || row.health?.status === "quarantined";
  const failing = Number(row.health?.consecutiveFailures) > 0;
  return {
    ref: digest("addon", row._id),
    version: valid ? version : null,
    enabled: row.enabled === true,
    quarantined,
    failing,
    compatible,
    next: quarantined
      ? "isolate"
      : compatible === false
        ? "upgrade"
        : !valid || compatible === null
          ? "verify"
          : failing
            ? "diagnose"
            : "clear"
  };
}
function install(add, { digest }) {
  add(
    "support_queue",
    ["support.write"],
    "Staff backlog and first response deadlines. Excludes merged tickets. No ticket text.",
    empty,
    z.strictObject({
      total: count,
      unassigned: count,
      urgent: count,
      waiting: count,
      overdue: count,
      next: z.enum(["urgent", "overdue", "assign", "review", "clear"])
    }),
    supportQueue
  );
  add(
    "support_reply_draft",
    ["support.write"],
    "Prepare a generic bilingual reply by topic. No access to messages. Never sends or saves a reply.",
    z.strictObject({ category: z.enum(categories).optional(), lang: z.enum(["vi", "en"]).optional() }),
    z.strictObject({
      category: z.enum(categories),
      lang: z.enum(["vi", "en"]),
      text: z.string().max(900),
      requiresReview: z.literal(true)
    }),
    async (u, a) => draft(a)
  );
  add(
    "translation_health",
    ["languages.read"],
    "Inspect one locale for missing strings, placeholder drift, review and provider configuration. No keys or text.",
    z.strictObject({
      code: z
        .string()
        .regex(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$/)
        .optional()
    }),
    z.strictObject({
      code: z.string().max(32),
      total: count,
      invalid: count,
      missing: count,
      review: count,
      stale: count,
      phase: z.enum(["queued", "running", "failed", "completed", "paused", "waiting", "other", "idle"]),
      google: flag,
      lara: flag,
      next: z.enum(["variables", "provider", "review", "translate", "clear"])
    }),
    translationHealth
  );
  add(
    "addon_compatibility",
    ["addons.manage"],
    "Check the declared core range, failure status and quarantine of up to 64 installed addons. Never loads addon code.",
    empty,
    z.strictObject({
      items: z
        .array(
          z.strictObject({
            ref,
            version: z.string().max(20).nullable(),
            enabled: flag,
            quarantined: flag,
            failing: flag,
            compatible: flag.nullable(),
            next: z.enum(["isolate", "upgrade", "verify", "diagnose", "clear"])
          })
        )
        .max(64),
      limited: flag
    }),
    async () => {
      const rows = await require("../../models/Addon")
        .find({})
        .select(
          "_id enabled manifest.version manifest.core health.quarantinedAt health.status health.consecutiveFailures"
        )
        .sort({ _id: 1 })
        .limit(65)
        .maxTimeMS(1000)
        .lean();
      return { items: rows.slice(0, 64).map(r => compatibility(r, digest)), limited: rows.length > 64 };
    }
  );
}
module.exports = { install, compatibility, draft };
