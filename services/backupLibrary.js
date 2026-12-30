"use strict";
const path = require("node:path");
const fs = require("node:fs/promises");
const AppError = require("./appError");
const control = require("./backupControl");
const catalog = require("./backupCatalog");
const inventory = require("./backupInventory");
const { safeBackupId } = require("./backupFormat");
const { can } = require("./adminPermissions");
const lock = require("./operationLock");
const audit = require("./audit");
const r2 = require("./backupR2Trash");
const offsite = () => require("./backupOffsite");
const local = () => require("./backup");
const invalid = () => new AppError(400, "errors.validation");
const changed = () => new AppError(409, "recovery_center.prune_changed");
function grant(req, ...rights) {
  if (!rights.every(right => can(req.user, right))) throw new AppError(403, "errors.forbidden");
}
function scope(kind) {
  if (kind === "local") return "local";
  if (kind === "r2" && offsite().settings().provider === "cloudflare-r2") return r2.scope(offsite().settings());
  throw invalid();
}
function file(key) {
  return path.join(control.root(), "library", key + ".json");
}
async function read(key, fallback) {
  try {
    const { signature, data } = JSON.parse(await fs.readFile(file(key), "utf8"));
    if (!control.authentic(JSON.stringify(["library", key, data]), signature)) throw changed();
    return data;
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}
// Signal only after a successful write. Readers fetch their own permitted
// snapshot, so notes, store identifiers and deletion handles stay private.
function notifyReaders() {
  require("./realtime").emitLocalPermission("backups.read", "backup:changed", {});
}
async function save(key, data) {
  const signature = control.mac(JSON.stringify(["library", key, data]));
  await control.atomic(file(key), { signature, data });
  notifyReaders();
}
async function annotations(kind) {
  return new Map(await read("notes-" + scope(kind), []));
}
async function pins(kind) {
  return new Set([...(await annotations(kind))].filter(([, value]) => value.pinned).map(([id]) => id));
}
async function annotate(req) {
  grant(req, "backups.write");
  const { kind, id, name, note, tags, pinned, store } = req.body;
  if (
    typeof id !== "string" ||
    !safeBackupId(id) ||
    typeof pinned !== "boolean" ||
    typeof name !== "string" ||
    name.length > 100 ||
    typeof note !== "string" ||
    note.length > 500 ||
    !Array.isArray(tags) ||
    tags.length > 10 ||
    tags.some(x => typeof x !== "string" || !x.trim() || x.length > 32)
  )
    throw invalid();
  return lock.run("backup-label", async lease => {
    if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1)
      throw new AppError(409, "admin.backup_single_node_required");
    if (scope(kind) !== store) throw changed();
    if (kind === "local") {
      if (!(await fs.lstat(local().backupDirectory(id))).isDirectory()) throw invalid();
    } else await offsite().activeIdentity(id, store);
    const data = await annotations(kind);
    const value = { name: name.trim(), note: note.trim(), tags: [...new Set(tags.map(x => x.trim()))], pinned };
    data.set(id, value);
    await audit.record(
      req,
      { action: "backup.annotate", resource: "backup", target: id, metadata: { kind, pinned } },
      { strict: true }
    );
    lease.assert();
    await save("notes-" + store, [...data]);
    return value;
  });
}
const matchesVerification = (row, status) => !!row.verifiedAt === (status === "verified");
function filters(query) {
  const dates = inventory.filters({ since: query.since, until: query.until });
  const { q = "", status = "" } = query;
  const number = (value, fallback) => {
    if (!value) return fallback;
    if (typeof value !== "string" || !/^\d{1,15}$/.test(value)) throw invalid();
    return Number(value);
  };
  const min = number(query.min, 0),
    max = number(query.max, Number.MAX_SAFE_INTEGER);
  if (
    min > max ||
    typeof q !== "string" ||
    q.length > 100 ||
    !["", "verified", "unverified", "pinned", "duplicate"].includes(status)
  )
    throw invalid();
  return row => {
    if (dates.since || dates.until) {
      // Local and R2 IDs encode the same UTC backup instant. R2's "at" is the upload time.
      const stamp = /^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)(?:[.-](\d{3}))?Z(?:-\d+)?$/.exec(row.id);
      if (!stamp) return false;
      const [, dateHour, minute, second, ms = "000"] = stamp;
      if (!inventory.matchesDay(`${dateHour}:${minute}:${second}.${ms}Z`, dates)) return false;
    }
    return (
      ((!min && max === Number.MAX_SAFE_INTEGER) ||
        (Number.isSafeInteger(row.bytes) && row.bytes >= min && row.bytes <= max)) &&
      (!status ||
        (status === "pinned"
          ? row.pinned
          : status === "duplicate"
            ? row.duplicate
            : matchesVerification(row, status))) &&
      [row.id, row.name, row.note, ...row.tags].join(" ").toLowerCase().includes(q.toLowerCase())
    );
  };
}
async function page(req) {
  grant(req, "backups.read");
  const { kind = "local", cursor, status } = req.query;
  const needsProof = kind === "local" && ["verified", "unverified"].includes(status);
  const matches = filters(needsProof ? { ...req.query, status: "" } : req.query),
    store = scope(kind),
    notes = await annotations(kind);
  const decorate = row => ({ name: "", note: "", tags: [], pinned: false, ...row, ...notes.get(row.id) });
  const limit = 25;
  if (kind === "r2") {
    const result = await offsite().page({ limit, cursor });
    return { ...result, store, items: result.items.map(decorate).filter(matches) };
  }
  if (cursor !== undefined && (typeof cursor !== "string" || !safeBackupId(cursor))) throw invalid();
  const ids = (await catalog.entries())
    .filter(e => e.isDirectory() && safeBackupId(e.name))
    .map(e => e.name)
    .sort()
    .reverse();
  const size = id => catalog.size(local().backupDirectory(id), id).catch(() => null);
  const onlyDuplicates = status === "duplicate";
  let candidates = ids;
  if (onlyDuplicates) {
    // A filtered request can reach another process with a cold cache. Load
    // compact summaries across cursor boundaries before selecting candidates.
    const measured = [];
    for (const id of ids) if ((await size(id)) !== null) measured.push(id);
    const duplicates = catalog.duplicateIds(measured);
    candidates = measured.filter(id => duplicates.has(id));
  }
  const items = [];
  let nextCursor = null;
  for (const id of candidates) {
    if (cursor && id >= cursor) continue;
    if (status === "pinned" && !notes.get(id)?.pinned) continue;
    const bytes = onlyDuplicates ? (catalog.summary(id)?.bytes ?? null) : await size(id);
    const row = decorate({ id, bytes, duplicate: onlyDuplicates });
    if (!matches(row)) continue;
    // A receipt check may traverse every artifact in the archive. Only the
    // verification filters need that work to determine the next cursor.
    if (items.length < limit || needsProof) {
      const proof = await inventory.evidence(id);
      row.verifiedAt = proof?.intact ? proof.checkedAt : null;
      if (needsProof && !matchesVerification(row, status)) continue;
    }
    if (items.length === limit) {
      nextCursor = items.at(-1).id;
      break;
    }
    items.push(row);
  }
  if (!onlyDuplicates) {
    const duplicates = catalog.duplicateIds(ids);
    for (const item of items) item.duplicate = duplicates.has(item.id);
  }
  return { store, items, nextCursor };
}
async function bulk(req) {
  const { kind, store, action, items } = req.body;
  const restore = action === "restore",
    upload = action === "upload";
  if (!["archive", "restore", "upload"].includes(action) || (upload && kind !== "local")) throw invalid();
  grant(
    req,
    "backups.read",
    ...(upload ? ["backups.write"] : [restore ? "backups.restore" : "backups.delete", "trash.write"]),
    ...(restore ? ["trash.read"] : [])
  );
  require("./backupTrashBatch").validate(items, item => item?.id);
  if (items.some(x => typeof x?.id !== "string" || !safeBackupId(x.id))) throw invalid();
  if (scope(kind) !== store) throw changed();
  if (upload && scope("r2") !== req.body.destination) throw changed();
  const trash = require("./backupTrash");
  const results = [];
  for (const { id, handle, deletion } of items) {
    try {
      if (upload) {
        if (scope("r2") !== req.body.destination) throw changed();
        await audit.record(
          req,
          { action: "backup.offsite_upload_requested", target: id, resource: "backup" },
          { strict: true }
        );
        await require("./systemTasks").run(
          { kind: "backup_offsite", title: "Upload offsite " + id, actor: req.user._id },
          task => offsite().upload(id, task, req.body.destination)
        );
      } else if (kind === "r2") {
        await offsite().trashChange(
          Object.assign(Object.create(req), { body: { scope: store, deletion } }),
          id,
          restore
        );
      } else if (restore) {
        if (trash.parse(handle).id !== id) throw invalid();
        await trash.recover(req, handle);
      } else await trash.archive(req, id);
      results.push({ id, ok: true });
    } catch (error) {
      results.push({ id, ok: false, reason: error.i18nKey || "errors.internal" });
      if (![404, 409].includes(error.statusCode) || error.code === "operation_lock_busy") break;
    }
  }
  if (results.some(item => item.ok)) notifyReaders();
  return { items: results, unprocessed: items.length - results.length };
}
function normalize(kind, value) {
  const defaults = kind === "local" ? [7, 2, 1] : [14, 4, 6];
  const { daily, weekly, monthly, enabled } = value || {
    daily: defaults[0],
    weekly: defaults[1],
    monthly: defaults[2],
    enabled: false
  };
  if (
    typeof enabled !== "boolean" ||
    ![daily, weekly, monthly].every(n => Number.isInteger(n) && n >= 0 && n <= 365) ||
    daily < 1
  )
    throw invalid();
  return { daily, weekly, monthly, enabled };
}
async function policy(kind) {
  const key = scope(kind);
  return normalize(kind, await read("policy-" + key, null));
}
// Keep the newest point in each distinct UTC period. A point can satisfy
// multiple periods. Missing dates never cause a point to become disposable.
function keepSet(items, rules) {
  const keep = new Set(),
    days = new Set(),
    weeks = new Set(),
    months = new Set();
  for (const { id } of [...items].sort((a, b) => b.id.localeCompare(a.id))) {
    const day = id.slice(0, 10),
      date = Date.parse(day);
    if (!Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== day) {
      keep.add(id);
      continue;
    }
    const week = Math.floor((date / 86400000 + 3) / 7);
    for (const [set, key, max] of [
      [days, day, rules.daily],
      [weeks, week, rules.weekly],
      [months, day.slice(0, 7), rules.monthly]
    ]) {
      if (set.size < max && !set.has(key)) {
        set.add(key);
        keep.add(id);
      }
    }
  }
  return keep;
}
async function retention(req) {
  grant(req, "backups.delete", "backups.read", "trash.write");
  const { kind, preview, expiresAt, token, store } = req.body;
  if (!req.body.rules) throw invalid();
  const rules = normalize(kind, req.body.rules);
  return lock.run("backup-calendar", async lease => {
    if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1)
      throw new AppError(409, "admin.backup_single_node_required");
    if (scope(kind) !== store) throw changed();
    const keep = Number(process.env.BACKUP_RETENTION_COUNT || 14);
    const plan =
      kind === "local"
        ? await local().cleanupPlan({
            keep: rules.enabled ? 1 : Number.isSafeInteger(keep) && keep > 0 ? keep : 14,
            assert: lease.assert,
            rules
          })
        : await offsite().calendarPlan(rules);
    const ids = plan.candidates.map(x => x.id);
    const until = preview === true ? Date.now() + 600000 : expiresAt;
    const existing = await policy(kind);
    const content = JSON.stringify([
      "calendar-v1",
      String(req.user._id),
      store,
      existing,
      rules,
      ids,
      plan.replacement,
      until
    ]);
    if (preview === true) return { ids, replacement: plan.replacement, expiresAt: until, token: control.mac(content) };
    if (
      !Number.isSafeInteger(until) ||
      until <= Date.now() ||
      !control.authentic(content, token) ||
      scope(kind) !== store
    )
      throw changed();
    await audit.record(
      req,
      { action: "backup.retention_configured", resource: "backup", target: store, metadata: rules },
      { strict: true }
    );
    lease.assert();
    await save("policy-" + store, rules);
    return { rules };
  });
}
module.exports = {
  grant,
  scope,
  annotations,
  pins,
  annotate,
  page,
  bulk,
  filters,
  policy,
  keepSet,
  retention,
  normalize,
  read,
  save
};
