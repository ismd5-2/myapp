"use strict";
const { Agent, Work } = require("../../models/Facebook");
const { z, id, wrap, unwrap, message, day } = require("../zaloBot/common");
const { hash, numeric } = require("./config");
const { safeIncoming } = require("../mcp/chatText");
const has = (c, key) => c.facebookFeatures?.includes(key) === true;
const features = [
  "context",
  "pageHistory",
  "pageInbox",
  "pageFaq",
  "pageTyping",
  "events",
  "handoff",
  "draft",
  "sources",
  "health",
  "media",
  "transcribe",
  "assets",
  "typing",
  "react",
  "read",
  "manage",
  "groups",
  "groupSend",
  "requests",
  "market",
  "notifications",
  "posts",
  "reports"
];
const featureList = z
  .array(z.enum(features))
  .max(features.length)
  .refine(a => new Set(a).size === a.length);
function check(ok) {
  if (!ok) throw Error("unavailable");
}
const defaults = {
  mode: "auto",
  groupIds: [],
  products: [],
  sources: [],
  delay: 4,
  limit: 20,
  daily: 100,
  start: 0,
  end: 24,
  retain: false,
  language: "auto",
  reviewMinutes: 30
};
const ids = z
  .array(z.string().refine(numeric))
  .max(40)
  .refine(a => new Set(a).size === a.length);
const schema = z.strictObject({
  mode: z.enum(["read", "review", "auto"]),
  groupIds: ids,
  products: ids,
  delay: z.number().int().min(0).max(15),
  limit: z.number().int().min(1).max(30),
  daily: z.number().int().min(1).max(10000),
  start: z.number().int().min(0).max(23),
  end: z.number().int().min(1).max(24),
  retain: z.boolean(),
  language: z.enum(["auto", "vi", "en"]),
  reviewMinutes: z.number().int().min(1).max(120),
  sources: z
    .array(z.strictObject({ title: z.string().trim().min(1).max(100), text: message, until: z.iso.datetime() }))
    .max(40)
});
const key = cfg => hash("agent", cfg.owner, cfg.channel, cfg.account, cfg.version || "host");
const pilotKey = (cfg, c) =>
  c && has(c, "pageFaq") && cfg.appId && c.generation && c.grant?.issuedAt
    ? hash("page-pilot", key(cfg), cfg.appId, c._id, c.generation, c.grant.issuedAt)
    : null;
async function settings(cfg, client) {
  check(cfg);
  const row = await Agent.findById(key(cfg)).select("+sealed").lean();
  if (!row)
    return { ...defaults, mode: !client || client.facebookFeatures?.length ? "review" : "auto", revision: "new" };
  const doc = unwrap(row.sealed);
  check(row.owner === cfg.owner && doc.key === row._id && row.revision === doc.revision);
  const values = schema.parse(doc.values);
  // Automatic replies must be explicitly authorized for this exact Page and registration.
  if (
    values.mode === "auto" &&
    (doc.pilot || (client && has(client, "pageHistory"))) &&
    (!doc.pilot || doc.pilot !== pilotKey(cfg, client))
  )
    values.mode = "review";
  return { ...values, revision: row.revision };
}
async function save(cfg, previous, values, pilot) {
  const _id = key(cfg),
    revision = id(),
    owner = cfg.owner;
  if (pilot) check(pilotKey(cfg, pilot));
  const sealed = wrap({
    key: _id,
    revision,
    values: schema.parse(values),
    ...(pilot && { pilot: pilotKey(cfg, pilot) })
  });
  const r = await Agent.updateOne(
    { _id, owner, revision: previous },
    { $set: { revision, sealed } },
    { upsert: previous === "new" }
  );
  check(r.matchedCount || r.upsertedCount);
  return revision;
}
function visible(cfg) {
  return { slot: cfg.slot || cfg.channel, owner: cfg.owner, version: key(cfg) };
}
function hours(p, at = Date.now()) {
  const hour = (new Date(at).getUTCHours() + 7) % 24;
  return p.start < p.end ? hour >= p.start && hour < p.end : hour >= p.start || hour < p.end;
}
const dateKey = (time = Date.now()) => new Date(time + 7 * 3600000).toISOString().slice(0, 10);
const metricKey = (cfg, at) => hash("metrics", key(cfg), dateKey(at));
async function meter(cfg, name, n = 1, cap) {
  const _id = metricKey(cfg),
    field = "metric." + name;
  const where = { _id, ...(cap ? { $or: [{ [field]: { $lt: cap } }, { [field]: { $exists: false } }] } : {}) };
  const r = await Agent.updateOne(
    where,
    { $set: { owner: cfg.owner, last: new Date(), expires: new Date(Date.now() + 31 * day) }, $inc: { [field]: n } },
    { upsert: true }
  ).catch(e => {
    if (e.code !== 11000) throw e;
    return null;
  });
  if (cap) check(r);
}
async function summary(cfg, at) {
  const row = await Agent.findById(metricKey(cfg, at)).lean(),
    m = row?.metric || {};
  return {
    date: dateKey(at),
    received: m.received || 0,
    sent: m.sent || 0,
    unknown: m.unknown || 0,
    failed: m.failed || 0,
    handoffs: m.handoffs || 0,
    drafts: m.drafts || 0,
    auto: m.autoSent || 0,
    firstReplies: m.firstReplies || 0,
    meanFirstReplySeconds: m.firstReplies ? Math.round((m.firstLatency || 0) / m.firstReplies) : null,
    meanResponseSeconds: m.sent ? Math.round((m.latency || 0) / m.sent) : null
  };
}
const commands = new Map([
  ["/gia", "price"],
  ["/price", "price"],
  ["/hotro", "support"],
  ["/help", "support"],
  ["/nhanvien", "human"],
  ["/human", "human"]
]);
function classify(text) {
  const normalized = text
    .normalize("NFKC")
    .replace(/\u200d/g, "")
    .trim();
  const first = normalized.split(/\s+/)[0].toLowerCase();
  const intent =
    commands.get(first) ||
    (/hoàn tiền|khiếu nại|refund|complaint|gặp nhân viên|human agent/i.test(normalized)
      ? "human"
      : /giá|price|bao nhiêu/i.test(normalized)
        ? "price"
        : "question");
  const language = /[ăâđêôơư\u00c0-\u1ef9]/i.test(normalized)
    ? "vi"
    : /\b(price|hello|thank|how|where|what|can you|please|help)\b/i.test(normalized)
      ? "en"
      : "und";
  if (commands.has(first)) return { text: intent, intent, language };
  if (
    /otp|password|mật khẩu|xác minh|xác thực|mã đăng nhập|passcode|security code|verification code|bảo mật|\b(?:pin|cvv|token)\b/iu.test(
      normalized
    )
  )
    return null;
  const masked = normalized
    .replace(
      /((?:giá|price|cost|vnd|đơn(?: hàng)?|order|mã đơn)\s*[:#]?\s*(?:dh|ord)?)([0-9]{4,8})(?!\d)/giu,
      "$1[redacted]"
    )
    .replace(/(?<!\d)\d{4,8}(?=\s*(?:đồng|vnd|đ\b|₫|usd))/giu, "[redacted]");
  const value = safeIncoming(masked);
  return value
    ? { text: value, intent, language, ...(masked !== normalized && { redactionReason: "commercialNumber" }) }
    : null;
}
function sources(p) {
  return p.sources
    .filter(s => Date.parse(s.until) > Date.now())
    .map(s => ({ ...s, sourceRef: hash(p.revision, s).slice(0, 24) }));
}
function evidence(p, client, row, ref) {
  if (ref) check(has(client, "sources") && sources(p).some(s => s.sourceRef === ref));
  if (row.intent === "price" && has(client, "sources")) check(ref);
}
async function expire(cfg) {
  await Promise.all([Agent.deleteOne({ _id: key(cfg) }), Work.deleteMany(visible(cfg))]);
}
module.exports = {
  sources,
  evidence,
  settings,
  save,
  visible,
  has,
  features,
  featureList,
  defaults,
  schema,
  key,
  check,
  hours,
  meter,
  summary,
  classify,
  expire
};
