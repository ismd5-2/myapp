"use strict";
const { z } = require("zod");
const { empty, num, time, flag, iso } = require("../metrics");
const github = require("../../githubRepository");
const day = 86400000;
const limit = 200;
const count = z.number().int().nonnegative();
function ciSummary(rows, percent) {
  const sample = rows.slice(0, limit);
  const sum = (k, items = sample) => items.reduce((s, r) => s + r[k], 0);
  const retries = sample.filter(r => r.attempt > 1);
  return {
    at: iso(sample[0]?.completedAt),
    sample: sample.length,
    limited: rows.length > limit,
    failed: sample.filter(r => ["failure", "timed_out"].includes(r.conclusion)).length,
    retries: retries.length,
    hostedSeconds: sum("hostedSeconds"),
    unknownSeconds: sum("unknownSeconds"),
    retrySeconds: sum("hostedSeconds", retries),
    percent,
    scenarioSeconds: Math.floor((sum("hostedSeconds", retries) * percent) / 100)
  };
}
async function efficiency(u, { percent = 25 }, now) {
  const initial = await github.current();
  if (!initial?.repositoryId) return null;
  const rows = await require("../../../models/CiRunMetric")
    .find({
      repositoryId: initial.repositoryId,
      completedAt: { $gte: new Date(now - 7 * day), $lte: new Date(now) },
      expiresAt: { $gt: new Date(now) }
    })
    .sort({ completedAt: -1, _id: -1 })
    .limit(limit + 1)
    .select("attempt conclusion completedAt hostedSeconds unknownSeconds")
    .maxTimeMS(1200)
    .lean();
  const current = await github.current();
  if (
    current?.repositoryId !== initial.repositoryId ||
    current.sourceRevision !== initial.sourceRevision ||
    current.installationId !== initial.installationId
  )
    return null;
  return ciSummary(rows, percent);
}
async function incidents(u, a, now) {
  const active = require("../../incidents").filterFor({ status: "active" }, u._id);
  const rows = await require("../../../models/Incident")
    .find(active)
    .sort({ lastSeenAt: -1, _id: -1 })
    .limit(101)
    .select("releaseSha firstSeenAt lastSeenAt count severity")
    .maxTimeMS(1000)
    .lean();
  const sha = require("../../releaseIdentity").current().releaseSha;
  const sample = rows.slice(0, 100);
  const known = sample.filter(r => sha && /^[a-f0-9]{40}$/.test(r.releaseSha));
  const matched = known.filter(r => r.releaseSha === sha);
  return {
    at: iso(sample[0]?.lastSeenAt),
    active: sample.length,
    limited: rows.length > 100,
    critical: sample.filter(r => r.severity === "critical").length,
    sameRelease: matched.length,
    otherRelease: known.length - matched.length,
    unknown: sample.length - known.length,
    repeated: sample.filter(r => r.count > 1).length,
    new24h: sample.filter(r => r.firstSeenAt && r.firstSeenAt.getTime() >= now - day && r.firstSeenAt.getTime() <= now)
      .length,
    hasRelease: !!sha
  };
}
async function notifications(u, a, now) {
  const list = () =>
    require("../../../models/AndroidDevice")
      .find({ createdBy: u._id, revokedAt: null })
      .select("_id busy lastSeen")
      .sort({ _id: 1 })
      .limit(65)
      .maxTimeMS(850)
      .lean();
  const devices = await list();
  const selected = devices.slice(0, 64);
  const events = await require("../../../models/AndroidNotification")
    .find({
      device: { $in: selected.map(d => d._id) },
      cleared: { $ne: true },
      expiresAt: { $gt: new Date(now) },
      receivedAt: { $gte: new Date(now - day), $lte: new Date(now) }
    })
    .sort({ receivedAt: -1, _id: -1 })
    .select("postedAt receivedAt")
    .limit(limit + 1)
    .maxTimeMS(1100)
    .lean();
  if (devices.map(d => d._id).join() !== (await list()).map(d => d._id).join()) return null;
  const sample = events.slice(0, limit);
  const delays = sample
    .filter(r => r.postedAt > 0 && r.postedAt <= r.receivedAt.getTime())
    .map(r => r.receivedAt.getTime() - r.postedAt)
    .sort((x, y) => x - y);
  return {
    at: iso(sample[0]?.receivedAt),
    devices: selected.length,
    busy: selected.filter(r => r.busy).length,
    offline: selected.filter(r => !r.lastSeen || now - r.lastSeen > 90000 || r.lastSeen > now).length,
    events: sample.length,
    delayed: delays.filter(v => v > 60000).length,
    clockUnknown: sample.length - delays.length,
    p95Ms: delays.length ? delays[Math.ceil(delays.length * 0.95) - 1] : null,
    limited: devices.length > 64 || events.length > limit
  };
}
async function seo(u, a, now) {
  const { releaseSha: sha, environment } = require("../../releaseIdentity").current();
  const origin = require("../../seoRendering").origin();
  const channel = origin && require("../../seoReleaseCheck").channelFor(origin, environment);
  const row =
    sha &&
    channel &&
    (await require("../../../models/SeoReleaseCheck")
      .findOne({ sha, channel, checkedAt: { $lte: new Date(now) }, expiresAt: { $gt: new Date(now) } })
      .select("checkedAt report.rows.issues report.regressions")
      .sort({ checkedAt: -1 })
      .maxTimeMS(900)
      .lean());
  const all = row?.report?.rows;
  if (!Array.isArray(all) || !all.length)
    return { at: null, pages: null, affected: null, canonical: null, regressions: null, stale: true };
  const tagged = all.filter(r => Array.isArray(r.issues) && r.issues.length);
  return {
    at: iso(row.checkedAt),
    pages: all.length,
    affected: tagged.length,
    canonical: tagged.filter(r => r.issues.includes("canonical")).length,
    regressions: row.report.regressions?.length ?? null,
    stale: now - row.checkedAt > day
  };
}
async function audience(u, a, now) {
  const sessions = await require("../../../models/Session")
    .find({ startedAt: { $gte: new Date(now - 14 * day), $lte: new Date(now) } })
    .sort({ startedAt: -1, _id: -1 })
    .select("startedAt registeredAt visitorId")
    .limit(5001)
    .maxTimeMS(1200)
    .lean();
  const current = sessions.slice(0, 5000).filter(r => r.startedAt.getTime() >= now - 7 * day);
  const unique = new Set(current.map(x => x.visitorId).filter(Boolean));
  return {
    at: iso(current[0]?.startedAt),
    sessions: current.length,
    visitors: unique.size,
    registrations: current.filter(r => r.registeredAt >= r.startedAt && r.registeredAt <= now).length,
    previous: sessions.length > 5000 ? null : sessions.length - current.length,
    limited: sessions.length > 5000
  };
}
function install(add) {
  const read = (name, grants, description, fields, handler) =>
    add(name, grants, description, empty, z.strictObject({ at: time, ...fields }), handler);
  read(
    "release_incidents",
    ["incidents.read", "system.read"],
    "Correlate the latest 100 active incidents with the serving SHA, without claiming causality.",
    {
      active: count,
      critical: count,
      limited: flag,
      sameRelease: count,
      otherRelease: count,
      unknown: count,
      repeated: count,
      new24h: count,
      hasRelease: flag
    },
    incidents
  );
  add(
    "ci_efficiency",
    ["updates.read", "tasks.read"],
    "Seven-day sample of up to 200 CI runs. Simulate reducing hosted retry seconds by percent. Never changes CI or estimates a billed amount.",
    z.strictObject({ percent: count.max(100).optional() }),
    z.strictObject({
      at: time,
      sample: count,
      limited: flag,
      failed: count,
      retries: count,
      hostedSeconds: num,
      unknownSeconds: num,
      retrySeconds: num,
      percent: count,
      scenarioSeconds: num
    }),
    efficiency
  );
  read(
    "notification_diagnostics",
    ["android.read"],
    "Delivery lag over 24h on owner devices. No message fields or proof of missing notifications.",
    {
      devices: count,
      busy: count,
      offline: count,
      events: count,
      delayed: count,
      clockUnknown: count,
      p95Ms: num,
      limited: flag
    },
    notifications
  );
  read(
    "seo_snapshot",
    ["seo.read"],
    "Current release checks including crawler controls. No page text, paths or queries.",
    { pages: num, affected: num, canonical: num, regressions: num, stale: flag },
    seo
  );
  read(
    "visitor_trends",
    ["analytics.read"],
    "Session counts for two rolling weeks, sampled at 5000. No visitor IDs.",
    { sessions: count, visitors: count, registrations: count, previous: num, limited: flag },
    audience
  );
}
module.exports = { install, ciSummary };
