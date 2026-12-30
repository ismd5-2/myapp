"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const backup = require("./backup");
const control = require("./backupControl");
const config = require("./config");
const offsite = require("./backupOffsite");
const library = require("./backupLibrary");
const catalog = require("./backupCatalog");
const { safeBackupId } = require("./backupFormat");
const { can } = require("./adminPermissions");
const day = 86400000;
let timer,
  running,
  lastSample = 0;
const historyFile = () => path.join(control.root(), "storage-history.json");
async function history() {
  try {
    return JSON.parse(await fs.readFile(historyFile(), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}
function forecast(points) {
  const valid = points.filter(row => Number.isFinite(row.free));
  if (valid.length < 2) return null;
  const first = valid[0],
    last = valid.at(-1),
    used = first.free - last.free;
  if (used <= 0 || last.at - first.at < day) return null;
  return Math.floor((last.free * (last.at - first.at)) / used / day);
}
function threshold(percent) {
  return [95, 90, 80].find(n => percent >= n) || 0;
}
async function disk() {
  const stats = await fs.statfs(backup.BACKUP_ROOT);
  const free = stats.bavail * stats.bsize,
    used = (stats.blocks - stats.bfree) * stats.bsize;
  const percent = (used / (used + free)) * 100;
  return { free, used, percent, threshold: threshold(percent) };
}
async function localTotals() {
  const ids = [];
  let bytes = 0,
    trash = 0,
    trashBytes = 0,
    unknown = 0,
    unknownTrash = 0;
  for (const entry of await catalog.entries()) {
    if (!entry.isDirectory()) continue;
    const id = safeBackupId(entry.name);
    const match = /^\.backup-(trash|purging)-(\d{13}-[a-f0-9-]{36}-.+)$/.exec(entry.name);
    if (!id && !match) continue;
    const key = id || require("./backupTrash").parse(match[2]).id;
    let size;
    try {
      size = await catalog.size(path.join(backup.BACKUP_ROOT, entry.name), key);
    } catch (error) {
      // An archive can move into or out of trash between readdir and lstat.
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (id) {
      ids.push(id);
      bytes += size || 0;
      if (size === null) unknown++;
    } else {
      trash++;
      trashBytes += size || 0;
      if (size === null) unknownTrash++;
    }
  }
  return { ids, count: ids.length, bytes, unknown, trash, trashBytes, unknownTrash };
}
async function sample() {
  const at = Date.now();
  const previous = await history();
  const prior = previous.at(-1);
  const today = Math.floor(at / day);
  const { free } = await disk();
  const { bytes, unknown } = await localTotals();
  const row = { at, free, bytes: unknown ? null : bytes };
  const current = offsite.settings();
  if (current.enabled && current.provider === "cloudflare-r2" && current.hasCredentials) {
    row.scope = library.scope("r2");
    if (prior?.scope === row.scope && at - prior.remoteAt < day) {
      row.remote = prior.remote;
      row.remoteAt = prior.remoteAt;
    } else {
      const total = await offsite.storageTotals().catch(() => null);
      if (total?.scope === row.scope) {
        row.remote = total;
        row.remoteAt = at;
      }
    }
  }
  await control.atomic(historyFile(), [
    ...previous.filter(point => Math.floor(point.at / day) < today && point.at > at - day * 90),
    row
  ]);
  lastSample = at;
}
async function dashboard(req) {
  library.grant(req, "backups.read");
  const { ids, ...local } = await localTotals();
  const pins = await library.pins("local");
  local.pinned = ids.filter(id => pins.has(id)).length;
  local.duplicate = catalog.duplicateIds(ids).size;
  const snapshots = await history(),
    latest = snapshots.at(-1);
  const remote = offsite.settings().provider === "cloudflare-r2" ? library.scope("r2") : null;
  const r2 =
    remote && latest?.scope === remote && latest.remote
      ? { ...latest.remote, at: latest.remoteAt, monthlyUsd: (latest.remote.bytes / 1e9) * 0.015 }
      : null;
  if (!can(req.user, "trash.read")) {
    for (const row of [local, r2])
      if (row) {
        delete row.trash;
        delete row.trashBytes;
        delete row.unknownTrash;
      }
  }
  const overview = await require("./recoveryOverview").overview(ids);
  local.latest = overview.latest;
  const drills = ["local", "offsite"]
    .map(name => config.get("dr_last_" + name + "_drill", null))
    .filter(
      row =>
        row?.status === "success" &&
        row.recoveryReady &&
        row.scope === "isolated-data-files-credentials" &&
        row.evidenceVersion === 2 &&
        (row.source === "local" || (remote && row.remoteEvidence?.scope === remote))
    )
    .sort((a, b) => Date.parse(b.checkedAt || b.recoveryCreatedAt) - Date.parse(a.checkedAt || a.recoveryCreatedAt));
  return {
    local,
    r2,
    disk: await disk(),
    overview,
    verified: overview.verified,
    verifiedRemote: overview.offsite,
    drill: drills[0]?.backupId || null,
    history: snapshots.map(row => ({
      at: row.at,
      bytes: row.bytes,
      remote: remote && row.scope === remote ? row.remote?.bytes : null
    })),
    daysLeft: forecast(snapshots.slice(-30)),
    policies: { local: await library.policy("local"), r2: remote ? await library.policy("r2") : null },
    stores: { local: "local", r2: remote }
  };
}
async function tick() {
  if (running || Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1) return;
  running = (async () => {
    await fs.mkdir(backup.BACKUP_ROOT, { recursive: true, mode: 0o700 });
    await catalog.backfill();
    if (Date.now() - lastSample >= 3600000) {
      await sample();
      const interval = Number(process.env.BACKUP_INCREMENTAL_INTERVAL_HOURS);
      if (Number.isInteger(interval) && interval >= 1 && interval <= 168) {
        const points = await require("./backupIncremental").list();
        const newest = points[0];
        const created = Date.parse(newest?.createdAt);
        const damaged = newest && (newest.damaged || !Number.isFinite(created));
        if (damaged) require("./logger").warn("backup.incremental_damaged", { id: newest.id });
        if (!newest || damaged || Date.now() - created >= interval * 3600000) {
          await require("./systemTasks").run({ kind: "backup", title: "Scheduled incremental backup" }, task =>
            backup.create({ incremental: true, pruneAfter: false }, { assert: task.assertLease })
          );
        }
      }
    }
  })()
    .catch(error => {
      if (error.code !== "ENOENT") require("./logger").warn("backup.inventory_failed", { code: error.code });
    })
    .finally(() => {
      running = null;
    });
  await running;
}
function start() {
  if (timer) return;
  timer = setInterval(tick, 60000);
  timer.unref();
}
async function stop() {
  clearInterval(timer);
  timer = null;
  await running;
}
module.exports = { start, stop, dashboard, forecast, threshold, disk, sample };
