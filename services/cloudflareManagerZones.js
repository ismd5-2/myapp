const Zone = require("../models/CloudflareManagerZone");
const Delivery = require("../models/UrlBlocklistDelivery");
const defense = require("./cloudflareDefense");
const crypto = require("./secretCrypto");
const permissions = require("./adminPermissions");
const locks = require("./operationLock");
const audit = require("./audit");
const D = require("./cloudflareManagerDns");

const secretFields = ["readToken", "dnsToken", "cacheToken"];
const withSecrets = "+readToken +dnsToken +cacheToken";

function allowed(user, grant = "cloudflare.read") {
  if (!permissions.can(user, grant)) throw D.fail("forbidden", 403);
}
function superAdmin(user) {
  if (user?.role !== "admin") throw D.fail("forbidden", 403);
}
function zoneId(id) {
  if (!D.idPattern.test(id || "")) throw D.fail();
  return id;
}
function zonePath(id, path = "") {
  return "/zones/" + zoneId(id) + path;
}
function locked(id, work) {
  return locks.run("cloudflare.manager", work, {
    key: "cloudflare:zone:" + zoneId(id),
    busyMessage: "cloudflare_manager.busy"
  });
}

function safe(zone, legacy) {
  return {
    id: zone._id,
    name: zone.name || zone._id,
    revision: zone.revision || 0,
    defenseLinked: zone._id === legacy.zoneId,
    hasReader: Boolean(zone.readToken || zone.dnsToken || (zone._id === legacy.zoneId && legacy.hasToken)),
    hasDnsToken: Boolean(zone.dnsToken),
    hasCacheToken: Boolean(zone.cacheToken),
    dnsEnabled: zone.dnsEnabled === true,
    cacheEnabled: zone.cacheEnabled === true,
    metadata: zone.metadata || null
  };
}

async function list(user) {
  allowed(user);
  const legacy = defense.settings();
  const zones = await Zone.find({}).sort({ name: 1 }).select(withSecrets).lean();
  if (legacy.zoneId && D.idPattern.test(legacy.zoneId) && !zones.some(zone => zone._id === legacy.zoneId)) {
    if (legacy.enabled && legacy.hasToken) {
      try {
        const info = await defense.request(zonePath(legacy.zoneId));
        zones.unshift({ _id: legacy.zoneId, name: D.hostname(info.name) });
      } catch {
        zones.unshift({ _id: legacy.zoneId });
      }
    } else zones.unshift({ _id: legacy.zoneId });
  }
  return zones.map(zone => safe(zone, legacy));
}

async function get(id) {
  const stored = await Zone.findById(zoneId(id)).select(withSecrets).lean();
  if (stored) return stored;
  const legacy = defense.settings();
  if (!legacy.enabled || !legacy.hasToken || legacy.zoneId !== id) throw D.fail("zone_missing", 404);
  const info = await defense.request(zonePath(id));
  if (info?.id !== id) throw D.fail("wrong_zone", 409);
  return { _id: id, name: D.hostname(info.name), revision: 0 };
}

function wants(zone, purpose) {
  const flag = purpose === "dnsToken" ? zone.dnsEnabled : zone.cacheEnabled;
  if (!flag || !zone[purpose] || !zone.revision) throw D.fail("write_disabled", 403);
}

async function request(zone, path, options = {}, purpose = "readToken") {
  const configured = zone[purpose] || (purpose === "readToken" ? zone.dnsToken : "");
  if (configured) return defense.requestWithToken(crypto.decrypt(configured), zonePath(zone._id, path), options);
  if (purpose === "readToken" && defense.settings().zoneId === zone._id)
    return defense.request(zonePath(zone._id, path), options);
  throw D.fail("read_credentials", 409);
}

function infoView(info) {
  return {
    name: info.name,
    status: info.status || "unknown",
    setup: info.type || "",
    plan: info.plan?.name || "",
    checkedAt: new Date().toISOString()
  };
}

function credential(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_.-]{12,1000}$/.test(value)) throw D.fail("invalid_token");
  return value;
}

async function save(req, input = {}) {
  superAdmin(req.user);
  const id = zoneId(input.id);
  return locked(id, async guard => {
    const current = await Zone.findById(id).select(withSecrets).lean();
    const revision = Number(input.revision ?? 0);
    if ((current?.revision || 0) !== revision) throw D.fail("stale", 409);
    const next = { ...current, _id: id, revision: revision + 1 };
    delete next.createdAt;
    delete next.updatedAt;
    delete next.__v;
    for (const field of secretFields) {
      if (input[field] === null) next[field] = "";
      else if (input[field]) next[field] = crypto.encrypt(credential(input[field]));
    }
    next.dnsEnabled = input.dnsEnabled === true && Boolean(next.dnsToken);
    next.cacheEnabled = input.cacheEnabled === true && Boolean(next.cacheToken);
    let info;
    if (current && !next.dnsEnabled && !next.cacheEnabled && !secretFields.some(key => input[key])) {
      info = current.metadata;
      next.name = current.name;
    } else {
      info = await request(next, "");
      if (info?.id !== id) throw D.fail("wrong_zone", 409);
      next.name = D.hostname(info.name);
      if (next.dnsToken && input.dnsToken) await request(next, "/dns_records?per_page=1", {}, "dnsToken");
      info = infoView(info);
    }
    next.metadata = info;
    await audit.record(
      req,
      {
        action: "cloudflare.zone.save",
        resource: "cloudflare-zone",
        target: id,
        before: current ? safe(current, defense.settings()) : null,
        after: safe(next, defense.settings())
      },
      { strict: true }
    );
    guard.assert();
    await Zone.replaceOne({ _id: id }, next, { upsert: true });
    return safe(next, defense.settings());
  });
}

async function attempt(work) {
  try {
    return { state: "confirmed", value: await work(), checkedAt: new Date().toISOString() };
  } catch (error) {
    const status = error.providerStatus;
    if (["wrong_zone", "read_credentials"].some(key => error.i18nKey === "cloudflare_manager." + key))
      return { state: error.i18nKey.split(".")[1] };
    return {
      state:
        status === 401
          ? "invalid_token"
          : status === 403
            ? "missing_permission"
            : status === 429
              ? "rate_limited"
              : "unavailable"
    };
  }
}

async function readZone(zone) {
  const info = await request(zone, "");
  if (info?.id !== zone._id) throw D.fail("wrong_zone", 409);
  return info;
}

async function connection(id) {
  const zone = await get(id);
  const reads = purpose => request(zone, "/dns_records?per_page=1", {}, purpose).then(() => true);
  const [overview, dnsRead, dnsToken] = await Promise.all([
    attempt(async () => infoView(await readZone(zone))),
    attempt(() => reads("readToken")),
    zone.dnsToken ? attempt(() => reads("dnsToken")) : { state: "token_missing" }
  ]);
  return {
    overview,
    dnsRead,
    dnsToken,
    dnsWrite: { state: zone.dnsEnabled && zone.dnsToken ? "capability_unverified" : "read_only" },
    cache: { state: zone.cacheEnabled && zone.cacheToken ? "capability_unverified" : "read_only" },
    checkedAt: new Date().toISOString()
  };
}

async function summary(id) {
  const zone = await get(id);
  const legacy = defense.settings();
  const useDefense = legacy.enabled && legacy.zoneId === id;
  const statusRequest = path => (useDefense ? defense.request(zonePath(id, path)) : request(zone, path));
  const [info, tls, attack, waf, desired] = await Promise.all([
    attempt(async () => infoView(await readZone(zone))),
    attempt(async () => (await statusRequest("/settings/ssl")).value),
    attempt(async () => (await statusRequest("/settings/security_level")).value),
    attempt(async () => {
      const value = await statusRequest("/rulesets/phases/http_request_firewall_custom/entrypoint");
      return { rules: value.rules?.length || 0, version: value.version || "" };
    }),
    Delivery.find({ layer: "cloudflare", target: id }).select("site desired verified state checkedAt").limit(200).lean()
  ]);
  return {
    ...safe(zone, legacy),
    overview: info.state === "confirmed" ? info : { ...info, lastRead: zone.metadata || null },
    security: { tls, attack, waf, desired }
  };
}

// Read a single complete UTC day for a saved zone. This query never accepts free-form provider input.
async function traffic(id, now = Date.now()) {
  const zone = await get(id),
    date = new Date(now - 86400000).toISOString().slice(0, 10);
  const body = {
    query:
      "query Traffic($zone: String!, $day: Date!) { viewer { zones(filter: {zoneTag: $zone}) { zoneTag httpRequests1dGroups(limit: 1, filter: {date: $day}) { dimensions { date } sum { requests cachedRequests bytes cachedBytes } } } } }",
    variables: { zone: zone._id, day: date }
  };
  const token = zone.readToken || zone.dnsToken;
  const options = { method: "POST", body };
  let data;
  if (token) data = await defense.requestWithToken(crypto.decrypt(token), "/graphql", options);
  else if (defense.settings().zoneId === zone._id) data = await defense.request("/graphql", options);
  else throw D.fail("read_credentials", 409);
  const rows = data?.viewer?.zones,
    group = rows?.[0]?.httpRequests1dGroups?.[0];
  return rows?.length === 1 && rows[0].zoneTag === zone._id && group?.dimensions?.date === date ? group.sum : null;
}

async function records(id, query = {}) {
  const zone = await get(id);
  const page = Math.max(1, Math.min(100000, Number.parseInt(query.page, 10) || 1));
  const perPage = [10, 25, 50, 100].includes(Number(query.perPage)) ? Number(query.perPage) : 50;
  const params = new URLSearchParams({ page, per_page: perPage, order: "name", direction: "asc", match: "all" });
  if (typeof query.query === "string" && query.query.trim())
    params.set("name.contains", query.query.trim().slice(0, 253));
  if (query.type) {
    if (typeof query.type !== "string" || !/^[A-Z0-9]{1,20}$/.test(query.type)) throw D.fail();
    params.set("type", query.type);
  }
  if (["true", "false"].includes(query.proxied)) params.set("proxied", query.proxied);
  const data = await request(zone, "/dns_records?" + params, { envelope: true });
  return {
    items: (data.result || []).map(D.recordView),
    page,
    perPage,
    total: data.result_info?.total_count ?? null,
    checkedAt: new Date().toISOString()
  };
}

async function siblings(zone, name) {
  const found = [];
  for (let page = 1; page <= 10; page++) {
    const params = new URLSearchParams({ "name.exact": name, page, per_page: 100 });
    const result = await request(zone, "/dns_records?" + params, { envelope: true });
    found.push(...(result.result || []).filter(record => record.name === name).map(D.recordView));
    if (!result.result_info?.total_pages || page >= result.result_info.total_pages)
      return found.sort((a, b) => a.id.localeCompare(b.id));
  }
  throw D.fail("record_conflict", 409);
}

async function byId(zone, id) {
  if (!D.idPattern.test(id || "")) throw D.fail();
  try {
    return D.recordView(await request(zone, "/dns_records/" + id));
  } catch (error) {
    if (error.providerStatus === 404) return null;
    throw error;
  }
}

module.exports = {
  allowed,
  superAdmin,
  list,
  get,
  save,
  summary,
  connection,
  attempt,
  readZone,
  request,
  locked,
  wants,
  records,
  traffic,
  siblings,
  byId
};
