const { randomUUID } = require("node:crypto");
const { Resolver } = require("node:dns").promises;
const { isIP } = require("node:net");
const Op = require("../models/CloudflareManagerOperation");
const CoreJob = require("../models/CoreJob");
const ZoneModel = require("../models/CloudflareManagerZone");
const User = require("../models/User");
const audit = require("./audit");
const jobs = require("./jobQueue");
const Z = require("./cloudflareManagerZones");
const D = require("./cloudflareManagerDns");

const operations = new Set(["create", "edit", "proxy", "delete", "restore", "purge", "site", "import"]);
const actor = req => String(req.user._id);
const newId = () => randomUUID().replaceAll("-", "");
const cacheBatchSize = 25;
const initialProgress = () => ({ accepted: 0, observations: [] });
const operationComment = (id, index, batch) => "Managed DNS operation " + id + (batch ? "-" + index : "");

function view(row) {
  const {
    _id: id,
    zone,
    action,
    state,
    before,
    desired,
    after,
    details,
    progress,
    error,
    jobId,
    createdAt,
    updatedAt
  } = row;
  return { id, zone, action, state, before, desired, after, details, progress, error, jobId, createdAt, updatedAt };
}

async function history(id, query = {}) {
  const zone = await Z.get(id);
  const page = Math.max(1, Math.min(10000, Number.parseInt(query.page, 10) || 1));
  const perPage = [10, 25, 50, 100].includes(Number(query.perPage)) ? Number(query.perPage) : 50;
  const filter = { zone: id, state: { $ne: "preview" } };
  if (operations.has(query.action)) filter.action = query.action;
  if (["queued", "running", "saved", "ready", "failed", "unknown"].includes(query.state)) filter.state = query.state;
  if (typeof query.hostname === "string" && query.hostname.trim()) {
    const name = D.recordName(query.hostname.trim(), zone.name);
    filter.$or = ["before.name", "desired.name", "details.hostnames"].map(field => ({ [field]: name }));
  }
  if (typeof query.actor === "string" && query.actor.trim()) {
    const name = query.actor.trim().slice(0, 120);
    const actors = await User.find({ name }).select("_id").limit(100).lean();
    filter.actor = { $in: actors.map(item => item._id) };
  }
  for (const [key, operator] of [
    ["from", "$gte"],
    ["until", "$lt"]
  ]) {
    if (!query[key]) continue;
    if (typeof query[key] !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(query[key])) throw D.fail();
    const value = new Date(query[key] + "T00:00:00Z");
    if (!Number.isFinite(value.valueOf()) || value.toISOString().slice(0, 10) !== query[key]) throw D.fail();
    if (key === "until") value.setUTCDate(value.getUTCDate() + 1);
    (filter.createdAt ||= {})[operator] = value;
  }
  const [rows, total] = await Promise.all([
    Op.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * perPage)
      .limit(perPage)
      .populate("actor", "name")
      .lean(),
    Op.countDocuments(filter)
  ]);
  return { items: rows.map(row => ({ ...view(row), actor: row.actor?.name || "" })), total, page, perPage };
}

async function groups(zone, names) {
  const unique = [...new Set(names)].sort();
  return Promise.all(unique.map(name => Z.siblings(zone, name)));
}

async function purgePlan(zone, input) {
  const children = await ZoneModel.find({ name: { $ne: zone.name } })
    .select("name")
    .lean();
  const delegated = children.map(child => child.name).filter(name => D.inside(name, zone.name));
  const urls = D.parseUrls(input.urls, zone.name, delegated);
  const names = [...new Set(urls.map(url => new URL(url).hostname))];
  const nonProxied = [];
  for (const group of await groups(zone, names)) {
    if (group[0] && !group.some(record => record.proxied)) nonProxied.push(group[0].name);
  }
  return { urls, nonProxied, hostnames: names, contentVerification: "unverified" };
}

function restorable(record, zone) {
  const data = D.normalize(record, zone.name);
  for (const key of ["comment", "tags", "settings", "private_routing"]) {
    if (Object.hasOwn(record, key)) data[key] = record[key];
  }
  return data;
}

async function restorePlan(zone, id) {
  if (!D.idPattern.test(id || "")) throw D.fail();
  const original = await Op.findOne({ _id: id, zone: zone._id, state: { $in: ["saved", "ready"] } }).lean();
  if (!original || !["create", "edit", "proxy", "delete", "restore", "import"].includes(original.action))
    throw D.fail("not_found", 404);
  const latest = await Promise.all(original.after.map(record => Z.byId(zone, record.id)));
  if (D.digest(latest) !== D.digest(original.after)) throw D.fail("stale", 409);
  const oldRecords = original.before.map(record => restorable(record, zone));
  const retained = new Set(original.after.map(record => record.id));
  return {
    before: latest,
    desired: oldRecords.map((record, i) =>
      retained.has(original.before[i].id) ? { ...record, id: original.before[i].id } : record
    ),
    details: {
      restores: id,
      ...(latest.some(record => !original.before.some(old => old.id === record.id)) && original.action === "import"
        ? { confirmation: zone.name }
        : {})
    }
  };
}

async function importPlan(zone, input) {
  if (input.zone !== zone._id || !Array.isArray(input.records) || !input.records.length || input.records.length > 25)
    throw D.fail();
  const before = [];
  const desired = [];
  const ids = new Set();
  let deletes = false;
  for (const item of input.records) {
    if (!item || typeof item !== "object" || !["upsert", "delete"].includes(item.change)) throw D.fail();
    if (item.id) {
      if (!D.idPattern.test(item.id) || ids.has(item.id)) throw D.fail();
      ids.add(item.id);
      const current = await Z.byId(zone, item.id);
      if (!current || !D.types.includes(current.type)) throw D.fail("not_found", 404);
      if (item.change === "delete") {
        deletes = true;
        before.push(current);
        continue;
      }
      const next = D.patch(current, D.normalize({ ...item, proxied: current.proxied }, zone.name));
      if (!D.comparable(current, next)) {
        before.push(current);
        desired.push({ ...next, id: current.id });
      }
    } else {
      if (item.change === "delete") throw D.fail();
      desired.push(D.normalize(item, zone.name));
    }
  }
  if (!before.length && !desired.length) throw D.fail("import_no_change", 409);
  return { before, desired, details: { confirmation: deletes ? zone.name : "" } };
}

async function exportDns(id) {
  const records = [];
  for (let page = 1; page <= 20; page++) {
    const result = await Z.records(id, { page, perPage: 100 });
    records.push(
      ...result.items
        .filter(record => D.types.includes(record.type))
        .map(record => ({
          id: record.id,
          type: record.type,
          name: record.name,
          content: record.content,
          ttl: record.ttl,
          proxied: record.proxied,
          priority: record.priority,
          data: record.data
        }))
    );
    if (result.items.length < 100 || (result.total !== null && page * 100 >= result.total))
      return { version: 1, zone: id, records };
  }
  throw D.fail("export_limit", 409);
}

async function dnsPlan(zone, action, input) {
  if (action === "import") return importPlan(zone, input);
  if (action === "restore") return restorePlan(zone, input.operation);
  if (action === "create" || action === "site")
    return { before: [], desired: [D.normalize(input.record, zone.name)], details: {} };
  const current = await Z.byId(zone, input.recordId);
  if (!current || !D.types.includes(current.type)) throw D.fail("not_found", 404);
  if (action === "delete") return { before: [current], desired: [], details: { confirmation: current.name } };
  if (action === "edit")
    return {
      before: [current],
      desired: [
        {
          id: current.id,
          ...D.patch(current, D.normalize({ ...input.record, type: current.type, proxied: current.proxied }, zone.name))
        }
      ],
      details: {}
    };
  if (typeof input.enabled !== "boolean" || !current.proxiable || !D.addresses.includes(current.type)) throw D.fail();
  const records =
    input.enabled || current.type === "CNAME"
      ? [current]
      : (await Z.siblings(zone, current.name)).filter(record => ["A", "AAAA"].includes(record.type) && record.proxied);
  if (!records.length || records.every(record => record.proxied === input.enabled)) throw D.fail("no_change", 409);
  const defense =
    !input.enabled &&
    (await require("../models/UrlBlocklistDelivery")
      .findOne({
        layer: "cloudflare",
        target: zone._id,
        site: current.name
      })
      .select("verified desired state")
      .lean());
  return {
    before: records,
    desired: records.map(record => ({
      id: record.id,
      type: record.type,
      name: record.name,
      proxied: input.enabled,
      ttl: 1
    })),
    details: { defense: defense || null, confirmation: input.enabled ? "" : current.name }
  };
}

const namesFor = plan => [...plan.before, ...plan.desired].map(record => record.name);

async function preview(req, id, input = {}) {
  const action = input.action;
  if (!operations.has(action)) throw D.fail();
  authorize(req.user, action);
  const zone = await Z.get(id);
  Z.wants(zone, action === "purge" ? "cacheToken" : "dnsToken");
  let plan;
  let digest;
  if (action === "purge") {
    plan = { before: [], desired: [], details: await purgePlan(zone, input) };
  } else {
    plan = await dnsPlan(zone, action, input);
    const observed = (await groups(zone, namesFor(plan))).flat();
    if (
      action === "import" &&
      plan.before.some(record => D.digest(observed.find(item => item.id === record.id) || null) !== D.digest(record))
    )
      throw D.fail("stale", 409);
    const projected = [];
    for (const record of plan.desired) {
      const existing = plan.before.find(item => item.id === record.id);
      if (action !== "proxy" && (!existing || !D.comparable(existing, record)))
        D.validateConflicts(
          [...observed, ...projected],
          record,
          plan.before.map(item => item.id)
        );
      projected.push({ ...record, id: undefined });
    }
    digest = D.digest(observed);
    if (action === "site") {
      plan.details = await require("./cloudflareManagerSite").preview(req, zone, plan.desired[0], input.site);
    }
  }
  if ((await Op.countDocuments({ actor: req.user._id, state: "preview", previewUntil: { $gt: new Date() } })) >= 25)
    throw D.fail("busy", 409);
  const row = await Op.create({
    _id: newId(),
    actor: req.user._id,
    zone: id,
    revision: zone.revision,
    action,
    before: plan.before,
    desired: plan.desired,
    details: plan.details,
    digest,
    previewUntil: new Date(Date.now() + 4 * 60 * 1000),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000)
  });
  return view(row);
}

function authorize(user, action) {
  if (action === "purge") {
    Z.allowed(user, "cloudflare.cache.purge");
  } else {
    Z.superAdmin(user);
    Z.allowed(user, "cloudflare.dns.write");
  }
}

async function applyDns(zone, row) {
  const existing = new Map(row.before.map(record => [record.id, record]));
  const toDelete = row.before.filter(record => !row.desired.some(next => next.id === record.id));
  if (row.action === "edit" || row.action === "proxy") toDelete.length = 0;
  const marker = index =>
    operationComment(row._id, index, row.desired.length > 1 && ["import", "restore"].includes(row.action));
  const desired = row.desired.map((record, index) => {
    if (record.id) return record;
    const { tags, ...fields } = record;
    return { ...fields, ...(tags?.length ? { tags } : {}), comment: marker(index) };
  });
  const base = "/dns_records";
  const observe = async () => {
    const result = [];
    const pendingComments = [];
    const ownership = { ...(row.progress?.dnsOwnership || {}) };
    for (const [index, record] of desired.entries()) {
      const originalComment = row.desired[index].comment ?? (row.action === "import" ? "" : undefined);
      const savedId = record.id || ownership[index];
      const found = savedId
        ? await Z.byId(zone, savedId)
        : (await Z.siblings(zone, record.name)).find(item => item.comment === marker(index));
      if (record.id || typeof originalComment !== "string") {
        if (!D.comparable(found, record)) return null;
      } else {
        const finalized = savedId && (found?.comment ?? "") === originalComment;
        if (!D.comparable(found, finalized ? { ...record, comment: found?.comment } : record)) return null;
        if (!finalized) pendingComments.push({ index, id: found.id, comment: originalComment });
      }
      result.push(found);
    }
    for (const record of toDelete) if (await Z.byId(zone, record.id)) return null;
    if (pendingComments.length) {
      for (const update of pendingComments) ownership[update.index] = update.id;
      await Op.updateOne({ _id: row._id }, { $set: { "progress.dnsOwnership": ownership } });
      for (const { index, id, comment } of pendingComments) {
        try {
          await Z.request(zone, base + "/" + id, { method: "PATCH", body: { comment } }, "dnsToken");
        } catch {
          // The DNS batch already took effect. Keep this operation eligible for reconciliation.
          return null;
        }
        const observed = await Z.byId(zone, id);
        if (!observed || (observed.comment ?? "") !== comment) return null;
        result[index] = observed;
      }
    }
    return result;
  };
  if (row.state === "unknown" || row.state === "running") {
    const recovered = await observe();
    if (!recovered) throw D.fail("unknown", 409);
    return { status: "saved", after: recovered };
  }
  if (D.digest((await groups(zone, namesFor(row))).flat()) !== row.digest) throw D.fail("stale", 409);
  const changes = { deletes: toDelete.map(record => ({ id: record.id })), patches: [], posts: [] };
  for (const record of desired) {
    const { id, ...body } = record;
    if (id) {
      if (!D.comparable(existing.get(id), record)) changes.patches.push({ id, ...body });
    } else changes.posts.push(body);
  }
  await Op.updateOne({ _id: row._id }, { $set: { state: "running" } });
  try {
    if (changes.deletes.length || changes.patches.length || changes.posts.length)
      await Z.request(zone, base + "/batch", { method: "POST", body: changes }, "dnsToken");
  } catch (error) {
    const rejected = error.providerStatus >= 400 && error.providerStatus < 500;
    if (rejected) throw error;
  }
  const after = await observe();
  if (!after) return { status: "unknown", after: [] };
  return { status: "saved", after };
}

async function confirm(req, zoneId, operationId, input = {}) {
  if (!D.idPattern.test(operationId || "") || input.confirmed !== true) throw D.fail();
  return Z.locked(zoneId, async guard => {
    const row = await Op.findOne({ _id: operationId, zone: zoneId, actor: req.user._id }).lean();
    if (!row) throw D.fail("not_found", 404);
    authorize(req.user, row.action);
    const zone = await Z.get(zoneId);
    const purpose = row.action === "purge" ? "cacheToken" : "dnsToken";
    Z.wants(zone, purpose);
    if (row.revision !== zone.revision) throw D.fail("stale", 409);
    if (row.state === "preview") {
      if (row.previewUntil <= new Date()) throw D.fail("stale", 409);
      if (row.details?.confirmation && input.hostname !== row.details.confirmation) throw D.fail("confirmation", 400);
      await audit.record(
        req,
        {
          action: "cloudflare." + row.action,
          resource: "cloudflare-zone",
          target: zoneId,
          before: row.before,
          after: row.desired,
          metadata: { operation: operationId, count: row.details?.urls?.length || 0 }
        },
        { strict: true }
      );
      guard.assert();
      await Op.updateOne({ _id: operationId }, { $set: { state: "queued" }, $unset: { expiresAt: "" } });
      row.state = "queued";
    }
    if (["purge", "site"].includes(row.action)) {
      if (row.state === "queued") {
        const job = await jobs.enqueue(
          "cloudflare." + row.action,
          { zoneId, operationId },
          {
            createdBy: req.user._id,
            dedupeKey: "cloudflare:" + operationId,
            maxAttempts: row.action === "site" ? 10 : 5
          }
        );
        await Op.updateOne({ _id: operationId }, { $set: { jobId: String(job._id) } });
        row.jobId = String(job._id);
      }
      return view(row);
    }
    if (!["queued", "running", "unknown"].includes(row.state)) return view(row);
    try {
      guard.assert();
      const result = await applyDns(zone, row);
      guard.assert();
      const updated = await Op.findByIdAndUpdate(
        operationId,
        {
          $set: { state: result.status, after: result.after, error: result.status === "unknown" ? "unknown" : "" }
        },
        { returnDocument: "after" }
      ).lean();
      return view(updated);
    } catch (error) {
      const latest = await Op.findById(operationId).select("state").lean();
      const rejected = error.providerStatus >= 400 && error.providerStatus < 500;
      const unknown = ["running", "unknown"].includes(latest?.state) && !rejected;
      await Op.updateOne(
        { _id: operationId },
        {
          $set: {
            state: unknown ? "unknown" : "failed",
            error: unknown
              ? "unknown"
              : error.i18nKey?.startsWith("cloudflare_manager.")
                ? error.i18nKey.slice(19)
                : "provider_error"
          }
        }
      );
      throw error;
    }
  });
}

async function reconcile(req, zoneId, id) {
  if (!D.idPattern.test(id || "")) throw D.fail();
  const row = await Op.findOne({
    _id: id,
    zone: zoneId,
    actor: req.user._id,
    state: { $in: ["running", "unknown"] },
    action: { $nin: ["purge", "site"] }
  }).lean();
  if (!row) throw D.fail("not_found", 404);
  return confirm(req, zoneId, id, { confirmed: true });
}

async function runPurge(row, zone, ctx) {
  const progress = row.progress || initialProgress();
  const urls = row.details.urls;
  await Op.updateOne({ _id: row._id }, { $set: { state: "running" } });
  for (let offset = progress.accepted; offset < urls.length;) {
    ctx.assertLease();
    const files = urls.slice(offset, offset + cacheBatchSize);
    try {
      await Z.request(zone, "/purge_cache", { method: "POST", body: { files } }, "cacheToken");
    } catch (error) {
      if (error.providerStatus === 429 && ctx.attempt < ctx.maxAttempts) {
        await Op.updateOne({ _id: row._id }, { $set: { state: "queued", error: "rate_limited" } });
        error.retryDelayMs = error.retryAfterMs || 30000;
        throw error;
      }
      await Op.updateOne({ _id: row._id }, { $set: { state: "failed", error: "provider_error" } });
      throw error;
    }
    ctx.assertLease();
    offset += files.length;
    progress.accepted = offset;
    progress.observations.push({ count: files.length, acceptedAt: new Date().toISOString() });
    await Op.updateOne({ _id: row._id }, { $set: { progress } });
    await CoreJob.updateOne(
      { _id: ctx.id, runToken: ctx.runToken, status: "running" },
      { $set: { result: { accepted: progress.accepted, total: urls.length } } }
    );
  }
  await Op.updateOne({ _id: row._id }, { $set: { state: "saved", error: "" } });
  return { accepted: progress.accepted, total: urls.length, contentVerification: "unverified" };
}

async function runJob(action, { zoneId, operationId }, ctx) {
  return Z.locked(zoneId, async () => {
    const row = await Op.findOne({ _id: operationId, zone: zoneId, action }).lean();
    if (!row) throw D.fail("not_found", 404);
    if (["saved", "ready"].includes(row.state)) return { state: row.state, progress: row.progress };
    try {
      const user = await User.findById(row.actor).lean();
      authorize(user, action);
      const zone = await Z.get(zoneId);
      Z.wants(zone, action === "purge" ? "cacheToken" : "dnsToken");
      if (zone.revision !== row.revision) throw D.fail("stale", 409);
      return action === "purge"
        ? await runPurge(row, zone, ctx)
        : await require("./cloudflareManagerSite").run(row, zone, user, ctx, applyDns);
    } catch (error) {
      if (error.retryDelayMs && ctx.attempt < ctx.maxAttempts) throw error;
      await Op.updateOne(
        { _id: operationId, state: { $in: ["running", "queued"] } },
        {
          $set: {
            state: "failed",
            error: error.i18nKey?.startsWith("cloudflare_manager.") ? error.i18nKey.slice(19) : "provider_error"
          }
        }
      );
      throw error;
    }
  });
}

async function observeDns(zoneId, id) {
  const zone = await Z.get(zoneId);
  const record = await Z.byId(zone, id);
  if (!record) throw D.fail("not_found", 404);
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  let items;
  try {
    items = await resolver.resolve(record.name, record.type);
  } catch {
    return { state: "dns_pending" };
  }
  const expected = String(record.content || "").replace(/\.$/, "");
  let confirmed = false;
  if (record.proxied) return { state: "proxy_configured" };
  if (isIP(expected) || record.type === "CNAME")
    confirmed = items.some(value => String(value).replace(/\.$/, "") === expected);
  if (record.type === "MX")
    confirmed = items.some(
      value => value.exchange.replace(/\.$/, "") === expected && value.priority === record.priority
    );
  if (record.type === "TXT")
    confirmed = items.some(value =>
      D.comparable({ content: value.join(""), type: "TXT" }, { content: record.content, type: "TXT" })
    );
  if (record.type === "CAA")
    confirmed = items.some(
      value => value.critical === record.data?.flags && value[record.data?.tag] === record.data?.value
    );
  return { state: confirmed ? "dns_observed" : "dns_pending", checkedAt: new Date().toISOString() };
}

function register() {
  for (const action of ["purge", "site"])
    jobs.register("cloudflare." + action, (payload, ctx) => runJob(action, payload, ctx));
}

module.exports = { history, exportDns, preview, confirm, reconcile, observeDns, register };
