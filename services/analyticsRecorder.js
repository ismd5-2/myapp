const Visitor = require("../models/Visitor"),
  Session = require("../models/Session"),
  Visit = require("../models/Visit");
const attribution = require("./analyticsAttribution"),
  tracking = require("./analyticsToggle");
const network = require("./analyticsNetwork");
const pending = new Map();
const recent = now => ({
  $or: [{ lastVisitAt: { $lte: now } }, { lastVisitAt: { $exists: false } }, { lastVisitAt: null }]
});
async function upsert(model, filter, values) {
  try {
    return await model
      .findOneAndUpdate(
        filter,
        { $setOnInsert: values },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      )
      .lean();
  } catch (e) {
    if (e.code !== 11000) throw e;
    return model.findOne(filter).lean();
  }
}
async function persist(value) {
  if (!tracking.enabled()) return false;
  const { now, visitorId, sessionId, userId, path, ip, userAgent, sourceInput } = value;
  const [session] = await Promise.all([
    upsert(
      Session,
      { sessionId },
      { visitorId, userId, ip, userAgent, currentPath: path, startedAt: now, lastActivity: now }
    ),
    upsert(Visitor, { visitorId }, { userId, ip, userAgent, lastPath: path, firstSeen: now, lastSeen: now })
  ]);
  const candidate = await attribution.resolve(sourceInput);
  candidate.observedAt = now;
  const source = attribution.acquire(candidate, session.source, sourceInput);
  const visitorUpdate = {
    $set: {
      userId,
      ip,
      userAgent,
      browser: value.browser.name,
      browserVersion: value.browser.version,
      os: value.os.name,
      osVersion: value.os.version,
      device: value.device,
      isBot: value.bot,
      language: value.language,
      lastPath: path,
      lastVisitAt: now,
      lastSource: source
    },
    $min: { firstSeen: now },
    $max: { lastSeen: now }
  };
  if (userId) visitorUpdate.$addToSet = { knownUserIds: userId };
  await Promise.all([
    Visitor.updateOne({ visitorId, ...recent(now) }, visitorUpdate),
    Session.updateOne(
      { sessionId, ...recent(now) },
      {
        $set: { visitorId, userId, ip, userAgent, currentPath: path, lastVisitAt: now, source },
        $max: { lastActivity: now }
      }
    ),
    ...(value.contentPage ? [Session.updateOne({ sessionId, visitorId }, { $min: { firstPageAt: now } })] : []),
    Session.updateOne(
      { sessionId, visitorId, $or: [{ entry: null }, { "entry.at": { $gt: now } }] },
      { $set: { entry: { at: now, path, source } } }
    ),
    Visit.create({
      createdAt: now,
      contentPage: value.contentPage,
      _id: value.visitId,
      visitorId,
      sessionId,
      userId,
      ip,
      host: value.host,
      protocol: value.protocol,
      referer: attribution.sanitizeReferer(value.referer),
      source,
      path,
      method: "GET",
      userAgent,
      browser: value.browser.name,
      browserVersion: value.browser.version,
      os: value.os.name,
      osVersion: value.os.version,
      device: value.device,
      isBot: value.bot,
      language: value.language,
      headers: value.headers,
      lastActivityAt: now,
      statusCode: value.statusCode
    })
  ]);
  // Preserve genuine account history even when an older request finishes late.
  if (userId) await Visitor.updateOne({ visitorId }, { $addToSet: { knownUserIds: userId } });
  const analytics = require("./analytics");
  const current = await Session.findOne({ sessionId, visitorId }).select("source lastVisitAt").lean();
  if (current?.source) analytics.setSource(visitorId, sessionId, current.source, current.lastVisitAt);
  const realtime = require("./realtime");
  require("./analyticsReport").invalidate();
  require("./websiteMetrics").observed(value.statusCode);
  realtime.broadcastOnline();
  const proxyWarning = network.recorded(ip);
  realtime.emitLocalPermission("analytics.read", "analytics:changed", { proxyWarning });
}
async function record(value) {
  const key = value.sessionId,
    prior = pending.get(key) || Promise.resolve();
  const work = prior.catch(() => {}).then(() => persist(value));
  pending.set(key, work);
  try {
    await work;
  } finally {
    if (pending.get(key) === work) pending.delete(key);
  }
}
module.exports = { record };
