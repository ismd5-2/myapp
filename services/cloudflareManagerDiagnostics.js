const http = require("node:http");
const https = require("node:https");
const { Resolver } = require("node:dns").promises;
const { publicLookup, isPublicAddress } = require("./cronHttp");
const D = require("./cloudflareManagerDns");
const Z = require("./cloudflareManagerZones");
const Op = require("../models/CloudflareManagerOperation");

const resolvers = ["1.1.1.1", "8.8.8.8"];
const resolver = servers => {
  const instance = new Resolver({ timeout: 1700, tries: 1 });
  instance.setServers(servers);
  return instance;
};

function head(url) {
  const [, scheme, hostname, path] = url.match(/^(https?):\/\/([^/]+)(\/.*)$/);
  const transport = scheme === "https" ? https : http;
  return new Promise(resolve => {
    const request = transport.request(
      {
        hostname,
        path,
        method: "HEAD",
        agent: false,
        lookup: publicLookup,
        signal: AbortSignal.timeout(5000)
      },
      response => {
        const { etag, "cf-cache-status": cacheStatus, "cf-ray": ray } = response.headers;
        const certificate = response.socket.getPeerCertificate?.();
        resolve({
          state: "confirmed",
          status: response.statusCode,
          etag: etag?.slice(0, 512),
          cacheStatus: cacheStatus?.slice(0, 32),
          ray: ray?.slice(0, 80),
          certificateExpires: certificate?.valid_to
        });
        response.destroy();
      }
    );
    request.on("error", error => {
      const state =
        error.code === "CERT_HAS_EXPIRED"
          ? "cert_expired"
          : error.code === "ERR_TLS_CERT_ALTNAME_INVALID"
            ? "cert_hostname"
            : "unavailable";
      resolve({ state });
    });
    request.end();
  });
}

async function query(instance, hostname, type, limit = 30) {
  try {
    const answers = await instance.resolve(hostname, type);
    return { state: "dns_observed", answers: limit ? answers.slice(0, limit) : answers };
  } catch (error) {
    return error.code === "ENODATA" || error.code === "ENOTFOUND"
      ? { state: "dns_pending", answers: [] }
      : { state: "unavailable" };
  }
}

async function inspect(zoneId, recordId) {
  const zone = await Z.get(zoneId);
  const record = await Z.byId(zone, recordId);
  if (!record) throw D.fail("not_found", 404);
  if (!D.types.includes(record.type) || !D.inside(record.name, zone.name)) throw D.fail();
  const type = record.proxied && record.type === "CNAME" ? "A" : record.type;
  const name = record.name;
  const authorities = async () => {
    const connection = await Z.attempt(() => Z.readZone(zone));
    const names = (connection.value?.name_servers || [])
      .filter(ns => typeof ns === "string" && /^[a-z0-9-]+\.ns\.cloudflare\.com$/i.test(ns))
      .slice(0, 2);
    const instance = resolver([resolvers[0]]);
    return Promise.all(
      names.map(async server => {
        const ips = await instance.resolve4(server).catch(() => []);
        return {
          server,
          ...(ips.length && ips.every(isPublicAddress)
            ? await query(resolver(ips), name, type)
            : { state: "unavailable" })
        };
      })
    );
  };
  const [authoritative, recursive, dnssec, tls, web] = await Promise.all([
    authorities(),
    Promise.all(resolvers.map(async server => ({ server, ...(await query(resolver([server]), name, type)) }))),
    Z.attempt(async () => (await Z.request(zone, "/dnssec")).status),
    Z.attempt(async () => (await Z.request(zone, "/settings/ssl")).value),
    D.addresses.includes(record.type) && /^[a-z0-9.-]+$/.test(name) ? head("https://" + name + "/") : null
  ]);
  return { record, type, authoritative, recursive, dnssec, tls, web, checkedAt: new Date().toISOString() };
}

async function verifyImport(zoneId, id) {
  if (!D.idPattern.test(id || "")) throw D.fail();
  const zone = await Z.get(zoneId);
  const op = await Op.findOne({ _id: id, zone: zoneId, action: "import", state: "saved" }).lean();
  if (!op) throw D.fail("not_found", 404);
  const instance = resolver(resolvers);
  const results = new Map();
  for (const [side, records] of [
    ["before", op.before],
    ["after", op.after]
  ]) {
    for (const record of records) {
      if (!D.inside(record.name, zone.name)) continue;
      const type = record.proxied && record.type === "CNAME" ? "A" : record.type;
      const key = record.name + ":" + type;
      if (!results.has(key)) results.set(key, { name: record.name, type, before: [], after: [] });
      results.get(key)[side].push(record);
    }
  }
  const rows = await Promise.all(
    [...results.values()].map(async ({ name, type, before, after }) => {
      const { answers, state } = await query(instance, name, type, 0);
      return {
        name,
        type,
        answers: answers?.slice(0, 30),
        state: answers ? D.verifyAnswers(before, after, answers) : state
      };
    })
  );
  return { rows, checkedAt: new Date().toISOString() };
}

async function verifyPurge(zoneId, id, input) {
  if (
    !D.idPattern.test(id || "") ||
    typeof input.etag !== "string" ||
    !/^(W\/)?"[^"\x00-\x1f\x7f]{1,500}"$/.test(input.etag)
  )
    throw D.fail();
  const zone = await Z.get(zoneId);
  const [url] = D.parseUrls([input.url], zone.name);
  const op = await Op.findOne({ _id: id, zone: zoneId, action: "purge" }).lean();
  if (!op?.details?.urls?.slice(0, op.progress?.accepted || 0).includes(url)) throw D.fail("not_found", 404);
  const result = await head(url);
  const contentVerification =
    result.status >= 200 && result.status < 300 && result.etag
      ? result.etag === input.etag
        ? "cache_verified"
        : "cache_mismatch"
      : "content_unverified";
  return { ...result, contentVerification, checkedAt: new Date().toISOString() };
}

module.exports = { inspect, verifyImport, verifyPurge };
