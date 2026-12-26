"use strict";
const { randomUUID } = require("node:crypto");
const Record = require("../models/AnalyticsRecord");
const Session = require("../models/Session");
const Visit = require("../models/Visit");
const User = require("../models/User");
const AppError = require("./appError");
const permissions = require("./adminPermissions");
const reports = require("./analyticsReport");
const { day, hour, match } = reports;
const siteTime = require("./siteTime");
const { shiftDays, startOfDay, wallTime } = require("./analyticsCalendar");
const tasks = require("./systemTasks");
const locks = require("./operationLock");
const tracking = require("./analyticsToggle");
const defaults = {
  frequency: "off",
  alerts: false,
  email: false,
  notify: false,
  drop: 50,
  minimum: 30,
  cooldown: 60,
  lang: "vi"
};
const error = () => {
  throw new AppError(400, "errors.validation");
};
const minutes = 60000;
const retention = () => require("./retention").days("analytics") * day;
const until = (time, ttl = retention()) => new Date(time + ttl);
const changed = () => require("./realtime").emitLocalPermission("analytics.read", "analytics:jobs", {});
const can = (user, grant) => permissions.can(user, grant);
const id = require("node:crypto")
  .createHash("sha256")
  .update(String(require("./realtimeCluster").stats().instanceId || randomUUID()))
  .digest("hex")
  .slice(0, 10);
const writer = require("./analyticsWriter");
let timer,
  working,
  lastTick = 0,
  lastLoss = 0;
function normalize(input) {
  const s = { ...defaults };
  for (const key of ["alerts", "email", "notify"]) {
    if (typeof input?.[key] !== "boolean") error();
    s[key] = input[key];
  }
  for (const [key, max] of [
    ["minimum", 1000000],
    ["drop", 100],
    ["cooldown", 10080]
  ]) {
    if (!Number.isSafeInteger(input[key]) || input[key] < 1 || input[key] > max) error();
    s[key] = input[key];
  }
  if (!["off", "daily", "weekly"].includes(input.frequency)) error();
  s.frequency = input.frequency;
  s.lang = input.lang === "en" ? "en" : "vi";
  return s;
}
async function channels(user) {
  const mail = require("./email").smtpSettings();
  const cfg = await require("./notifyVnFcm").settings({ user });
  return { email: !!(user.email && mail.host), notify: cfg.enabled && cfg.configured };
}
async function save(user, input) {
  const value = normalize(input),
    available = await channels(user);
  if ((value.email && !available.email) || (value.notify && !available.notify))
    throw new AppError(409, "analytics_v3.unavailable");
  await Record.updateOne(
    { _id: "settings:" + user._id },
    { $set: { kind: "settings", owner: user._id, at: new Date(), value } },
    { upsert: true }
  );
  return value;
}
async function health() {
  const nodes = await Record.find({ kind: "node", until: { $gt: new Date() } })
    .select("value at")
    .lean();
  const current = { ...writer.health(), node: id, at: Date.now() };
  const cluster = require("./realtimeCluster").stats();
  return {
    nodes: [current, ...nodes.filter(n => n.value.node !== id).map(n => ({ ...n.value, at: +n.at }))],
    local: cluster.configured && !cluster.connected,
    enabled: tracking.enabled()
  };
}
async function status(user) {
  const [setting, available, events, files, quality] = await Promise.all([
    Record.findById("settings:" + user._id).lean(),
    channels(user),
    Record.find({ kind: "notice", owner: user._id }).sort({ at: -1 }).limit(10).lean(),
    Record.find({ kind: "csv", owner: user._id, until: { $gt: new Date() } })
      .select("_id until at")
      .sort({ at: -1 })
      .limit(8)
      .lean(),
    health()
  ]);
  return {
    quality,
    settings: setting?.value || defaults,
    available,
    events: events.map(e => ({ at: e.at, title: e.value.title, message: e.value.message, state: e.value.state })),
    files,
    backfill: can(user, "system.write")
  };
}
function csv(data, settings = siteTime.settings()) {
  const keys = [
    "visitors",
    "newVisitors",
    "returning",
    "unknownVisitors",
    "sessions",
    "views",
    "redirects",
    "errors4",
    "errors5",
    "legacy",
    "measured",
    "averageMs"
  ];
  // Only timestamps, numeric fields and completeness. No raw URL, referrer or identifier.
  return (
    "\ufeff" +
    [
      ["from", "to", "timezone", "complete", ...keys].join(","),
      ...data.series.map(b =>
        [
          siteTime.formatDateTime(b.start, settings),
          siteTime.formatDateTime(b.end, settings),
          settings.timeZone,
          b.complete ? 1 : 0,
          ...keys.map(k => (!b.missing && Number.isFinite(b[k]) ? b[k] : ""))
        ].join(",")
      )
    ].join("\r\n") +
    "\r\n"
  );
}
async function backfill(task) {
  const start = +require("./retention").cutoff("analytics"),
    end = Date.now();
  const base = { ...match(start, end), sessionId: { $type: "string", $ne: "" } };
  const total = await Visit.countDocuments(base);
  let count = 0,
    cursor;
  while (true) {
    await task.checkCancellation();
    const filter = cursor ? { ...base, _id: { $gt: cursor } } : base;
    const rows = await Visit.find(filter)
      .sort({ _id: 1 })
      .select("createdAt sessionId visitorId source path host protocol referer contentPage")
      .limit(300)
      .lean();
    if (!rows.length) break;
    const ops = [];
    for (const v of rows) {
      const entry = {
        source: v.source || require("./analyticsAttribution").historical(v),
        path: v.path,
        at: v.createdAt
      };
      const identity = { sessionId: v.sessionId, visitorId: v.visitorId };
      ops.push({
        updateOne: {
          filter: { ...identity, $or: [{ entry: null }, { "entry.at": { $gt: v.createdAt } }] },
          update: { $set: { entry } }
        }
      });
      if (v.contentPage) ops.push({ updateOne: { filter: identity, update: { $min: { firstPageAt: v.createdAt } } } });
    }
    task.assertLease();
    await Session.bulkWrite(ops, { ordered: true });
    cursor = rows.at(-1)._id;
    count += rows.length;
    await task.update({ completed: count, total: Math.max(count, total), unit: "rows", stage: "sessions" });
  }
  reports.invalidate();
}
async function generate(user, kind, q = {}) {
  if (!can(user, "analytics.read") || (kind === "analytics.backfill" && !can(user, "system.write")))
    throw new AppError(403, "errors.forbidden");
  const window = kind === "analytics.export" ? reports.windowFor(q) : null;
  const settings = siteTime.settings();
  const task = await tasks.start({
    kind,
    title: window ? "Analytics CSV" : "Analytics · Session sources",
    actor: user._id,
    cancellable: true
  });
  async function work() {
    await locks.run(
      kind,
      async guard => {
        await task.checkCancellation();
        if (!window) {
          await backfill(task);
          return;
        }
        await task.update(10, "CSV");
        const info = await reports.coverage(window);
        const rows = await reports.read(window, true);
        await task.update(85, "CSV");
        await task.checkCancellation();
        guard.assert();
        const owner = await User.findOne({ _id: user._id, status: "active", archivedAt: null }).lean();
        if (!owner || !can(owner, "analytics.read")) throw new AppError(403, "errors.forbidden");
        const file = csv(reports.mark(rows, window, info), settings);
        await Record.create({
          _id: "csv:" + task.id,
          kind: "csv",
          owner: user._id,
          until: until(Date.now(), hour),
          value: file
        });
      },
      { key: kind + (window ? ":" + user._id : "") }
    );
    await task.success();
  }
  setImmediate(() =>
    work()
      .catch(e => (e.code === "task_user_cancelled" ? task.success("cancelled", {}, "cancelled") : task.fail(e)))
      .catch(() => require("./logger").warn("analytics.task_failed"))
      .finally(changed)
  );
  return { taskId: task.id };
}
async function download(user, key) {
  if (!/^[a-f0-9]{24}$/.test(key) || !can(user, "analytics.read")) throw new AppError(403, "errors.forbidden");
  const item = await Record.findOne({
    _id: "csv:" + key,
    owner: user._id,
    kind: "csv",
    until: { $gt: new Date() }
  }).lean();
  if (!item) throw new AppError(404, "errors.not_found");
  return item.value;
}
async function counters(start, end) {
  const [sample] = await Visit.aggregate([
    { $match: match(start, end) },
    { $group: { _id: "$sessionId", views: { $sum: { $cond: [{ $eq: ["$contentPage", true] }, 1, 0] } } } },
    { $group: { _id: null, sessions: { $sum: { $cond: [{ $gt: ["$_id", ""] }, 1, 0] } }, views: { $sum: "$views" } } }
  ]).allowDiskUse(true);
  return { sessions: sample?.sessions || 0, views: sample?.views || 0 };
}
function trend(now, prior, settings, unhealthy) {
  if (unhealthy) return "gap";
  if (!prior.every(n => n >= settings.minimum)) return "unknown";
  return now.every((n, i) => 100 * (prior[i] - n) >= prior[i] * settings.drop) ? "drop" : "normal";
}
async function detect(t, s, timezone = reports.zone) {
  const step = 15 * minutes,
    end = Math.floor(t / step) * step;
  const prior = shiftDays(end - 2 * step, -7, timezone);
  const starts = [end - 2 * step, end - step, prior, prior + step];
  const quality = await health();
  if (!quality.enabled || quality.nodes.some(n => n.lastLoss >= t - 2 * step || n.oldestMs > minutes)) return "gap";
  if (await Record.exists({ kind: "gap", at: { $gte: new Date(end - 2 * step) } })) return "gap";
  const first = await Record.findById("measurement").lean();
  if (
    !first ||
    +first.at > starts[2] ||
    +require("./retention").cutoff("analytics") > starts[2] ||
    (await Record.exists({ kind: "gap", at: { $gte: new Date(starts[2]), $lt: new Date(starts[2] + 2 * step) } }))
  )
    return "unknown";
  const counts = await Promise.all(starts.map(start => counters(start, start + step)));
  return trend(
    counts.slice(0, 2).map(v => v.sessions),
    counts.slice(2).map(v => v.sessions),
    s,
    false
  );
}
async function bulletin(t, s, settings = siteTime.settings()) {
  const end = startOfDay(t, 0, settings.timeZone),
    start = startOfDay(t, s.frequency === "weekly" ? -7 : -1, settings.timeZone);
  const stats = await counters(start, end);
  const info = await reports.coverage({ start, end, shift: 0 });
  const partial = start < Math.max(info.since, info.measured) || info.intervals.some(t => t >= start && t < end);
  const tr = key => require("./i18n").translate(s.lang, "analytics_v3." + key);
  return {
    title: tr("digest"),
    message: [
      siteTime.formatDate(start, settings) + " – " + siteTime.formatDate(end - 1, settings),
      tr("sessions") + " " + stats.sessions,
      tr("views") + " " + stats.views,
      partial ? tr("partial") : ""
    ]
      .filter(Boolean)
      .join(" · ")
  };
}
async function deliver(user, setting, key, content) {
  const _id = "notice:" + user._id + ":" + key;
  // Write the intent once. Both transports use this same idempotency key on recovery.
  const item = await Record.findOneAndUpdate(
    { _id },
    {
      $setOnInsert: {
        kind: "notice",
        owner: user._id,
        at: new Date(),
        until: until(Date.now()),
        value: { ...content, state: "pending" }
      }
    },
    { upsert: true, returnDocument: "after" }
  ).lean();
  if (item.value.state === "sent") return;
  const { title, message } = item.value;
  if (setting.email || setting.notify) {
    const available = await channels(user);
    if ((setting.email && !available.email) || (setting.notify && !available.notify))
      throw new AppError(409, "analytics_v3.unavailable");
    if (setting.notify)
      await require("./notification").create({
        userId: user._id,
        type: "notifyvn",
        category: "messages",
        title,
        message,
        dedupeKey: _id,
        skipPush: true,
        skipEmail: true,
        forceInApp: true
      });
    if (setting.email)
      await require("./emailOutbox").enqueue(
        { to: user.email, subject: title, text: message },
        { recipientUser: user._id, kind: "analytics", requestKey: _id }
      );
  }
  await Record.updateOne({ _id }, { $set: { "value.state": "sent" } });
  changed();
}
async function processAccount(row, now) {
  const user = await User.findOne({
    _id: row.owner,
    status: "active",
    active: { $ne: false },
    archivedAt: null
  }).lean();
  if (!user || !can(user, "analytics.read")) return;
  const s = row.value,
    lang = s.lang,
    translate = key => require("./i18n").translate(lang, "analytics_v3." + key);
  const settings = siteTime.settings();
  const date = new Date(wallTime(now, settings.timeZone));
  const today = reports.date(now, settings.timeZone);
  if (s.alerts) {
    let current = await detect(now, s, settings.timeZone);
    const key = "alert:" + row.owner;
    const old = (await Record.findById(key).lean())?.value || { state: "normal", last: 0 };
    if (current === "unknown" && old.state === "gap") current = "normal";
    if (
      current !== "unknown" &&
      current !== old.state &&
      (current === "normal" || current === "gap" || now - old.last >= s.cooldown * minutes)
    ) {
      const since = Math.floor(now / (15 * minutes));
      const event = current === "normal" ? "recovery" : current;
      await deliver(user, s, event + "-" + since, { title: translate("alerts"), message: translate(event) });
      await Record.updateOne(
        { _id: key },
        { $set: { kind: "alert", owner: user._id, value: { state: current, last: now } } },
        { upsert: true }
      );
    }
  }
  if (date.getUTCHours() >= 7 && (s.frequency === "daily" || (s.frequency === "weekly" && date.getUTCDay() === 1))) {
    const key = s.frequency + "-" + today;
    if (!(await Record.exists({ _id: "notice:" + user._id + ":" + key, "value.state": "sent" })))
      await deliver(user, s, key, await bulletin(now, s, settings));
  }
}
async function tick() {
  const now = Date.now(),
    value = { ...writer.health(), node: id };
  await Record.updateOne(
    { _id: "measurement" },
    { $setOnInsert: { at: new Date(now), kind: "measurement" } },
    { upsert: true }
  );
  await Record.updateOne(
    { _id: "node:" + id },
    { $set: { kind: "node", value, at: new Date(now), until: until(now, 3 * minutes) } },
    { upsert: true }
  );
  const failed = lastTick && now - lastTick > 2 * minutes;
  if (!tracking.enabled() || value.lastLoss > lastLoss || failed) {
    const at = value.lastLoss > lastLoss ? value.lastLoss : now;
    await gap(at);
    lastLoss = value.lastLoss;
  }
  lastTick = now;
  if (require("./config").get("analytics_jobs_enabled", true) === false) return;
  await locks.run(
    "analytics.reports",
    async guard => {
      for await (const row of Record.find({
        kind: "settings",
        $or: [{ "value.alerts": true }, { "value.frequency": { $ne: "off" } }]
      })
        .lean()
        .cursor()) {
        guard.assert();
        try {
          await processAccount(row, now);
        } catch {
          require("./logger").warn("analytics.delivery_failed");
        }
      }
    },
    { key: "analytics.reports" }
  );
}
async function gap(at) {
  const _id = "gap:" + Math.floor(at / minutes);
  await Record.updateOne({ _id }, { $set: { at: new Date(at), kind: "gap", until: until(at) } }, { upsert: true });
  reports.invalidate();
}
function start() {
  if (timer) return;
  const run = () => {
    if (!working)
      working = tick()
        .catch(e => {
          if (e.code !== "operation_lock_busy") require("./logger").warn("analytics.tick_failed");
        })
        .finally(() => {
          working = null;
        });
  };
  timer = setInterval(run, minutes);
  timer.unref();
  run();
}
async function stop() {
  clearInterval(timer);
  timer = null;
  await working;
}
module.exports = {
  normalize,
  defaults,
  status,
  generate,
  download,
  save,
  start,
  stop,
  health,
  trend,
  bulletin,
  gap,
  csv,
  detect,
  processAccount,
  deliver,
  backfill
};
