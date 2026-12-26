"use strict";
const { createHash, randomUUID } = require("node:crypto");
const Record = require("../models/SeoReleaseCheck");
const identity = require("./releaseIdentity");
const rendering = require("./seoRendering");
const inspector = require("./seoInspector");

const TRACKED = new Set(["canonical", "index", "robots", "sitemap", "http", "redirect"]);

function regressions(current, previous) {
  if (!previous) return [];
  const prior = new Map(previous.map(row => [row.path, row.issues]));
  return current.flatMap(({ path, issues }) =>
    prior.has(path)
      ? issues.filter(issue => TRACKED.has(issue) && !prior.get(path).includes(issue)).map(issue => ({ path, issue }))
      : []
  );
}

async function serves(sha) {
  const ready = await inspector.fetchPublic("/api/system/ready");
  if (ready.status !== 200) return false;
  const body = JSON.parse(ready.html);
  const data = body.data || body;
  return data.ready === true && (data.release?.releaseSha || data.releaseSha) === sha;
}

function channelFor(origin, environment) {
  return createHash("sha256").update([origin, environment].join("|")).digest("hex");
}
async function check() {
  const origin = rendering.origin();
  const { releaseSha: sha, environment } = identity.current();
  if (!origin || !/^[0-9a-f]{40}$/.test(sha || "")) return null;
  const channel = channelFor(origin, environment);
  const id = channel + ":" + sha;
  const now = new Date();
  const current = await Record.findById(id).select("checkedAt report sha").lean();
  if (current?.checkedAt) return { sha, checkedAt: current.checkedAt, ...current.report };
  const token = randomUUID();
  let winner;
  try {
    winner = await Record.findOneAndUpdate(
      { _id: id, checkedAt: null, $or: [{ leaseUntil: { $lte: now } }, { leaseUntil: null }] },
      { $set: { sha, channel, token, leaseUntil: new Date(+now + 120000), expiresAt: new Date(+now + 90 * 86400000) } },
      { upsert: true, returnDocument: "after" }
    ).lean();
  } catch (error) {
    if (error.code === 11000) return null;
    throw error;
  }
  if (!winner) return null;
  if (!(await serves(sha))) return null;
  const config = await require("./seoManagement").published();
  const [pages, crawlers, baseline] = await Promise.all([
    inspector.auditPages(config, 0),
    inspector.diagnostics(),
    Record.findOne({ channel, checkedAt: { $ne: null }, sha: { $ne: sha } })
      .sort({ checkedAt: -1 })
      .select("sha report")
      .lean()
  ]);
  if (!(await serves(sha)) || pages.rows.some(row => row.checks.includes("unavailable"))) return null;
  const rows = pages.rows.map(row => ({ path: row.path, status: row.status, issues: row.checks }));
  rows.push(
    ...crawlers.items.map(row => ({
      path: row.path,
      status: row.status,
      issues: row.valid ? [] : [row.path === "/robots.txt" ? "robots" : "sitemap"]
    }))
  );
  const checkedAt = new Date();
  const report = { rows, baselineSha: baseline?.sha || null, regressions: regressions(rows, baseline?.report?.rows) };
  await Record.updateOne({ _id: id, token }, { $set: { checkedAt, report }, $unset: { token: 1, leaseUntil: 1 } });
  return { sha, checkedAt, ...report };
}
module.exports = { check, regressions, channelFor };
