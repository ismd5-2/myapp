"use strict";
const { z } = require("zod");
const { num, time, ref, flag, empty, number, iso } = require("./metrics");
const required = ["cloudflare.read"],
  host = ["nginx.read", "capacity.read"];
const zone = { zoneRef: ref },
  page = { ...zone, page: z.number().int().min(1).max(100).optional() };
const ttl = z.union([z.literal(1), z.literal(300), z.literal(600), z.literal(1800), z.literal(3600)]);
const fallback = async fn => {
  try {
    return await fn();
  } catch (e) {
    if (e.statusCode === 403 && e.i18nKey === "errors.forbidden") throw e;
    return null;
  }
};
function install(add, { digest, zones }) {
  const cf = require("../cloudflareManagerZones");
  const scoped = fn => async (u, a, now) => {
    const match = (await zones()).slice(0, 64).filter(r => digest("zone", r._id) === a.zoneRef);
    return match.length === 1 ? fn(match[0], a, now) : null;
  };
  add(
    "domain_health",
    required,
    "Provider control-plane state and policy verification. Does not prove public DNS propagation.",
    z.strictObject(zone),
    z.strictObject({
      checkedAt: time,
      active: flag.nullable(),
      tls: z.enum(["off", "flexible", "full", "strict", "unknown"]),
      policies: num,
      verified: num
    }),
    scoped(async r => {
      const data = await fallback(() => cf.summary(r._id)),
        info = data?.overview,
        security = data?.security,
        mode = security?.tls;
      const items = security?.desired;
      return {
        checkedAt: iso(info?.checkedAt),
        active:
          info?.state === "confirmed" &&
          ["active", "pending", "initializing", "moved", "deleted", "deactivated"].includes(info.value?.status)
            ? info.value.status === "active"
            : null,
        tls:
          mode?.state === "confirmed" && ["off", "flexible", "full", "strict"].includes(mode.value)
            ? mode.value
            : "unknown",
        policies: number(items?.length),
        verified: number(items?.filter(x => x.verified === true).length)
      };
    })
  );
  add(
    "cloudflare_traffic",
    required,
    "Previous complete UTC day, provider analytics only. Null when not measured.",
    z.strictObject(zone),
    z.strictObject({
      day: z.iso.date(),
      requests: num,
      cachedRequests: num,
      hitPct: num,
      bytes: num,
      cachedBytes: num
    }),
    scoped(async (r, a, now) => {
      const s = await fallback(() => cf.traffic(r._id, now)),
        requests = number(s?.requests),
        cachedRequests = number(s?.cachedRequests);
      return {
        day: new Date(now - 86400000).toISOString().slice(0, 10),
        requests,
        cachedRequests,
        hitPct:
          requests && cachedRequests !== null && cachedRequests <= requests ? (100 * cachedRequests) / requests : null,
        bytes: number(s?.bytes),
        cachedBytes: number(s?.cachedBytes)
      };
    })
  );
  const read = (r, a) => fallback(() => cf.records(r._id, { page: a.page || 1, perPage: 10 }));
  const project = (r, id) => ({
    recordRef: digest("dns", id + ":" + r.id),
    version: digest("dns-version", JSON.stringify([id, r.id, r.modified_on, r.type, r.ttl, r.proxied])),
    type: r.type,
    proxied: r.proxied === true,
    ttl: number(r.ttl)
  });
  const editable = r =>
    !!(r.id && r.modified_on && r.proxied === false && ["A", "AAAA", "CNAME"].includes(r.type) && number(r.ttl));
  const item = z.strictObject({
    recordRef: ref,
    version: ref,
    type: z.enum(["A", "AAAA", "CNAME"]),
    proxied: flag,
    ttl: num
  });
  add(
    "dns_diagnostics",
    required,
    "Versioned, unproxied address records from one saved zone. No names or values.",
    z.strictObject(page),
    z.strictObject({ at: time, available: flag, total: num, items: z.array(item).max(10) }),
    scoped(async (r, a) => {
      const data = await read(r, a);
      return {
        at: iso(data?.checkedAt),
        available: !!data,
        total: number(data?.total),
        items: (data?.items || []).filter(editable).map(row => project(row, r._id))
      };
    })
  );
  add(
    "dns_change_preview",
    required,
    "Compare TTL only against a fresh record revision. Never writes or verifies propagation.",
    z.strictObject({ ...page, recordRef: ref, version: ref, ttl }),
    z.strictObject({
      state: z.enum(["unavailable", "changed", "unchanged", "preview"]),
      before: num,
      proposed: num,
      servingVerified: z.literal(false)
    }),
    scoped(async (r, a) => {
      const data = await read(r, a),
        rows = (data?.items || [])
          .filter(editable)
          .map(row => project(row, r._id))
          .filter(row => row.recordRef === a.recordRef && row.version === a.version);
      const before = rows.length === 1 ? rows[0].ttl : null;
      return {
        state: !data ? "unavailable" : before === null ? "changed" : before === a.ttl ? "unchanged" : "preview",
        before,
        proposed: a.ttl,
        servingVerified: false
      };
    })
  );
  add(
    "nginx_health",
    host,
    "Service and configuration check counts for the configured primary host.",
    empty,
    z.strictObject({ at: time, instances: num, running: num, invalid: num, untested: num }),
    async user => {
      const rows = (await fallback(() => require("../nginxManager").snapshot({ user }, "primary")))?.instances;
      return {
        at: rows ? new Date().toISOString() : null,
        instances: number(rows?.length),
        running: number(rows?.filter(x => ["active", "running"].includes(x.state)).length),
        invalid: number(rows?.filter(x => x.test?.valid === false).length),
        untested: number(rows?.filter(x => typeof x.test?.valid !== "boolean").length)
      };
    }
  );
  add(
    "ssl_certificates",
    host,
    "Certificate expiry on the primary system instance. Opaque domains, earliest expiry first.",
    empty,
    z.strictObject({
      at: time,
      available: flag,
      renewalActive: flag.nullable(),
      limited: flag,
      items: z.array(z.strictObject({ ref, expiresAt: time, days: z.number().int().nullable() })).max(20)
    }),
    async (user, a, now) => {
      const s = await fallback(() => require("../nginxManager").httpsStatus({ user }, "primary", "system"));
      const rows = s?.available ? s.items : [];
      return {
        at: s ? new Date().toISOString() : null,
        available: s?.available === true,
        renewalActive: s?.available ? s.renewalActive === true : null,
        limited: rows.length > 20,
        items: rows
          .map(r => {
            const expiresAt = iso(r.expiresAt * 1000);
            return {
              ref: digest("certificate", r.domain),
              expiresAt,
              days: expiresAt ? Math.floor((Date.parse(expiresAt) - now) / 86400000) : null
            };
          })
          .sort((x, y) => (x.days ?? Infinity) - (y.days ?? Infinity))
          .slice(0, 20)
      };
    }
  );
}
module.exports = { install };
