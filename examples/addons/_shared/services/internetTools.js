module.exports = addonHost => {
  /** Shared, bounded Internet diagnostics used by built-in Internet utility addons. */
  const dns = require("node:dns/promises");
  const http = require("node:http");
  const https = require("node:https");
  const net = require("node:net");
  const tls = require("node:tls");
  const { domainToASCII } = require("node:url");
  const { AppError } = addonHost.services;

  const DNS_TIMEOUT_MS = 4000;
  const TCP_TIMEOUT_MS = 4000;
  const HTTP_TIMEOUT_MS = 5000;
  const limitMaxRemoteBytes = () => addonHost.limits?.upper("remoteBytes", 524288) ?? 524288;

  function fail(key = "internet_tools.invalid_input", status = 400) {
    throw new AppError(status, key);
  }

  function text(value, max = 500) {
    if (typeof value !== "string") fail();
    const result = value.trim();
    if (!result || result.length > max) fail();
    return result;
  }

  function normalizeIp(value) {
    const raw = String(value || "").trim();
    if (raw.startsWith("::ffff:") && net.isIP(raw.slice(7)) === 4) return raw.slice(7);
    return raw;
  }

  function domain(value) {
    const raw = text(value, 253).replace(/\.$/, "").toLowerCase();
    const ascii = domainToASCII(raw);
    if (
      !ascii ||
      ascii.length > 253 ||
      ascii.split(".").some(label => !label || label.length > 63 || !/^[a-z0-9-]+$/i.test(label) || /^-|-$/.test(label))
    )
      fail("internet_tools.invalid_domain");
    return ascii;
  }

  function host(value) {
    const raw = normalizeIp(text(value, 253).replace(/^\[|\]$/g, ""));
    if (net.isIP(raw)) return raw;
    return domain(raw);
  }

  function port(value, fallback = 443) {
    const parsed = value === undefined || value === null || value === "" ? fallback : Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) fail("internet_tools.invalid_port");
    return parsed;
  }

  function publicIpv4(ip) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return false;
    const [a, b, c] = parts;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    )
      return false;
    return true;
  }

  function publicIpv6(ip) {
    const value = ip.toLowerCase();
    if (
      value === "::" ||
      value === "::1" ||
      value.startsWith("fc") ||
      value.startsWith("fd") ||
      /^fe[89ab]/.test(value) ||
      value.startsWith("ff") ||
      value.startsWith("2001:db8:")
    )
      return false;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
    return mapped ? publicIpv4(mapped[1]) : true;
  }

  function publicIp(ip) {
    const version = net.isIP(ip);
    return version === 4 ? publicIpv4(ip) : version === 6 ? publicIpv6(ip) : false;
  }

  async function withTimeout(promiseFactory, timeoutMs, key = "internet_tools.timeout") {
    let timer;
    try {
      return await Promise.race([
        promiseFactory(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new AppError(504, key)), timeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function resolveHost(value) {
    const clean = host(value);
    if (net.isIP(clean)) {
      if (!publicIp(clean)) fail("internet_tools.private_target", 403);
      return { host: clean, addresses: [{ address: clean, family: net.isIP(clean) }] };
    }

    if (clean === "localhost" || clean.endsWith(".localhost") || clean.endsWith(".local"))
      fail("internet_tools.private_target", 403);

    let addresses;
    try {
      addresses = await withTimeout(() => dns.lookup(clean, { all: true, verbatim: true }), DNS_TIMEOUT_MS);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(502, "internet_tools.resolve_failed");
    }
    if (!addresses.length) throw new AppError(404, "internet_tools.resolve_failed");
    if (addresses.some(item => !publicIp(item.address))) fail("internet_tools.private_target", 403);
    return { host: clean, addresses };
  }

  async function optionalDns(task) {
    try {
      return await withTimeout(task, DNS_TIMEOUT_MS);
    } catch (error) {
      if (["ENODATA", "ENOTFOUND", "ENOENT", "ESERVFAIL", "ETIMEOUT", "ECONNREFUSED"].includes(error?.code)) return [];
      if (error instanceof AppError && error.statusCode === 504) return [];
      throw error;
    }
  }

  async function boundedJson(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        redirect: "error",
        headers: {
          accept: "application/json, application/rdap+json, application/dns-json",
          "user-agent": "InternetTools/1.0"
        }
      });
      if (!response.ok) return null;
      const length = Number(response.headers.get("content-length") || 0);
      if (length > limitMaxRemoteBytes()) return null;
      const body = await response.text();
      if (Buffer.byteLength(body) > limitMaxRemoteBytes()) return null;
      return JSON.parse(body);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function rdapSummary(data) {
    if (!data || typeof data !== "object") return null;
    const events = Array.isArray(data.events)
      ? data.events
          .filter(item => item && typeof item.eventAction === "string" && typeof item.eventDate === "string")
          .slice(0, 20)
          .map(item => ({ action: item.eventAction, date: item.eventDate }))
      : [];
    const nameservers = Array.isArray(data.nameservers)
      ? data.nameservers
          .map(item => item?.ldhName)
          .filter(Boolean)
          .slice(0, 30)
      : [];
    const registrar =
      Array.isArray(data.entities) &&
      data.entities.find(entity => Array.isArray(entity.roles) && entity.roles.includes("registrar"));
    return {
      handle: typeof data.handle === "string" ? data.handle : "",
      status: Array.isArray(data.status) ? data.status.slice(0, 20) : [],
      port43: typeof data.port43 === "string" ? data.port43 : "",
      registrarHandle: typeof registrar?.handle === "string" ? registrar.handle : "",
      events,
      nameservers
    };
  }

  async function domainDns(value) {
    const name = domain(value);
    const [a, aaaa, cname, mx, ns, txt, soa, rdap, dnssec] = await Promise.all([
      optionalDns(() => dns.resolve4(name)),
      optionalDns(() => dns.resolve6(name)),
      optionalDns(() => dns.resolveCname(name)),
      optionalDns(() => dns.resolveMx(name)),
      optionalDns(() => dns.resolveNs(name)),
      optionalDns(() => dns.resolveTxt(name)),
      optionalDns(() => dns.resolveSoa(name)),
      boundedJson("https://rdap.org/domain/" + encodeURIComponent(name)),
      boundedJson("https://dns.google/resolve?name=" + encodeURIComponent(name) + "&type=DNSKEY&do=1")
    ]);

    return {
      domain: name,
      records: {
        A: a,
        AAAA: aaaa,
        CNAME: cname,
        MX: Array.isArray(mx) ? mx.sort((x, y) => x.priority - y.priority) : [],
        NS: ns,
        TXT: Array.isArray(txt) ? txt.map(parts => parts.join("")) : [],
        SOA: soa && !Array.isArray(soa) ? soa : Array.isArray(soa) && soa.length ? soa[0] : null
      },
      rdap: rdapSummary(rdap),
      dnssec: dnssec
        ? {
            authenticated: dnssec.AD === true,
            status: Number.isInteger(dnssec.Status) ? dnssec.Status : null,
            answerCount: Array.isArray(dnssec.Answer) ? dnssec.Answer.length : 0
          }
        : null
    };
  }

  function objectStrings(value) {
    if (!value || typeof value !== "object") return {};
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => typeof item === "string" || typeof item === "number")
        .slice(0, 30)
    );
  }

  async function sslCheck(value, portValue = 443) {
    const cleanHost = host(value);
    if (net.isIP(cleanHost)) fail("internet_tools.invalid_domain");
    const cleanPort = port(portValue, 443);
    const resolved = await resolveHost(cleanHost);
    const target = resolved.addresses[0];

    return withTimeout(
      () =>
        new Promise((resolve, reject) => {
          const started = process.hrtime.bigint();
          const socket = tls.connect({
            host: target.address,
            port: cleanPort,
            servername: cleanHost,
            rejectUnauthorized: false,
            family: target.family
          });
          socket.setTimeout(TCP_TIMEOUT_MS);
          socket.once("secureConnect", () => {
            const certificate = socket.getPeerCertificate(true);
            const cipher = socket.getCipher();
            const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
            const result = {
              host: cleanHost,
              port: cleanPort,
              resolvedAddress: target.address,
              authorized: socket.authorized,
              authorizationError: socket.authorizationError || "",
              protocol: socket.getProtocol() || "",
              cipher: cipher ? { name: cipher.name, version: cipher.version } : null,
              latencyMs: Math.round(elapsedMs * 10) / 10,
              certificate: certificate?.subject
                ? {
                    subject: objectStrings(certificate.subject),
                    issuer: objectStrings(certificate.issuer),
                    subjectAltName: typeof certificate.subjectaltname === "string" ? certificate.subjectaltname : "",
                    validFrom: certificate.valid_from || "",
                    validTo: certificate.valid_to || "",
                    fingerprint256: certificate.fingerprint256 || "",
                    serialNumber: certificate.serialNumber || "",
                    bits: Number.isInteger(certificate.bits) ? certificate.bits : null
                  }
                : null
            };
            socket.end();
            resolve(result);
          });
          socket.once("timeout", () => socket.destroy(new AppError(504, "internet_tools.timeout")));
          socket.once("error", reject);
        }),
      TCP_TIMEOUT_MS + 500
    );
  }

  async function ipLookup(value) {
    const ip = normalizeIp(text(value, 128));
    const version = net.isIP(ip);
    if (!version) fail("internet_tools.invalid_ip");

    const reverse = await optionalDns(() => dns.reverse(ip));
    if (!publicIp(ip)) {
      return {
        ip,
        version,
        public: false,
        reverse,
        location: null,
        network: null
      };
    }

    const remote = await boundedJson("https://ipwho.is/" + encodeURIComponent(ip));
    return {
      ip,
      version,
      public: true,
      reverse,
      location:
        remote?.success === false || !remote
          ? null
          : {
              country: remote.country || "",
              countryCode: remote.country_code || "",
              region: remote.region || "",
              city: remote.city || "",
              latitude: typeof remote.latitude === "number" ? remote.latitude : null,
              longitude: typeof remote.longitude === "number" ? remote.longitude : null,
              timezone: remote.timezone?.id || ""
            },
      network:
        remote?.success === false || !remote
          ? null
          : {
              asn: remote.connection?.asn || null,
              isp: remote.connection?.isp || "",
              org: remote.connection?.org || "",
              domain: remote.connection?.domain || ""
            }
    };
  }

  function safeHttpUrl(value) {
    let parsed;
    try {
      parsed = new URL(text(value, 3000));
    } catch {
      fail("internet_tools.invalid_url");
    }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password)
      fail("internet_tools.invalid_url");
    parsed.hash = "";
    return parsed;
  }

  function responseHeaders(headers) {
    return Object.fromEntries(
      Object.entries(headers)
        .filter(([, value]) => typeof value === "string" || Array.isArray(value))
        .slice(0, 80)
        .map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : value])
    );
  }

  async function requestOnce(value, { method = "GET", maxBytes = 65536 } = {}) {
    const parsed = value instanceof URL ? value : safeHttpUrl(value);
    const resolved = await resolveHost(parsed.hostname);
    const target = resolved.addresses[0];
    const cleanPort = port(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
    const transport = parsed.protocol === "https:" ? https : http;

    return withTimeout(
      () =>
        new Promise((resolve, reject) => {
          const started = process.hrtime.bigint();
          const request = transport.request(
            {
              protocol: parsed.protocol,
              hostname: target.address,
              family: target.family,
              port: cleanPort,
              method,
              path: parsed.pathname + parsed.search,
              servername: parsed.protocol === "https:" ? parsed.hostname : undefined,
              rejectUnauthorized: true,
              headers: {
                host: parsed.host,
                accept: "*/*",
                "user-agent": "InternetTools/1.0"
              }
            },
            response => {
              const chunks = [];
              let bytes = 0;
              response.on("data", chunk => {
                if (bytes >= maxBytes) return;
                const remaining = maxBytes - bytes;
                const piece = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
                bytes += piece.length;
                chunks.push(piece);
              });
              response.on("end", () => {
                const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
                resolve({
                  url: parsed.toString(),
                  statusCode: response.statusCode || 0,
                  statusMessage: response.statusMessage || "",
                  headers: responseHeaders(response.headers),
                  body: Buffer.concat(chunks).toString("utf8"),
                  truncated: Number(response.headers["content-length"] || 0) > bytes,
                  resolvedAddress: target.address,
                  durationMs: Math.round(elapsedMs * 10) / 10
                });
              });
            }
          );
          request.setTimeout(HTTP_TIMEOUT_MS, () => request.destroy(new AppError(504, "internet_tools.timeout")));
          request.once("error", reject);
          request.end();
        }),
      HTTP_TIMEOUT_MS + 500
    );
  }

  async function httpInspect(value, { maxRedirects = 5, method = "GET", maxBytes = 65536 } = {}) {
    const first = safeHttpUrl(value);
    let current = first;
    const redirects = [];
    const started = process.hrtime.bigint();

    for (let attempt = 0; attempt <= maxRedirects; attempt++) {
      const response = await requestOnce(current, { method, maxBytes });
      const location = response.headers.location;
      if (response.statusCode >= 300 && response.statusCode < 400 && location && attempt < maxRedirects) {
        let next;
        try {
          next = new URL(location, current);
        } catch {
          break;
        }
        if (!["http:", "https:"].includes(next.protocol)) fail("internet_tools.invalid_url");
        const safeNext = safeHttpUrl(next.toString());
        redirects.push({
          from: current.toString(),
          statusCode: response.statusCode,
          to: safeNext.toString()
        });
        current = safeNext;
        continue;
      }
      const totalMs = Number(process.hrtime.bigint() - started) / 1e6;
      return {
        requestedUrl: first.toString(),
        finalUrl: current.toString(),
        redirects,
        ...response,
        totalDurationMs: Math.round(totalMs * 10) / 10
      };
    }

    throw new AppError(508, "internet_tools.too_many_redirects");
  }

  async function httpStatuses(values) {
    const list = Array.isArray(values)
      ? values
      : String(values || "")
          .split(/\r?\n/)
          .map(item => item.trim())
          .filter(Boolean);
    if (!list.length || list.length > 10) fail("internet_tools.invalid_input");
    const results = [];
    for (const value of list) {
      try {
        const result = await httpInspect(value, { maxRedirects: 5, maxBytes: 4096 });
        results.push({
          input: value,
          ok: result.statusCode >= 200 && result.statusCode < 400,
          statusCode: result.statusCode,
          statusMessage: result.statusMessage,
          finalUrl: result.finalUrl,
          redirects: result.redirects,
          durationMs: result.totalDurationMs,
          error: ""
        });
      } catch (error) {
        results.push({
          input: value,
          ok: false,
          statusCode: null,
          statusMessage: "",
          finalUrl: "",
          redirects: [],
          durationMs: null,
          error: error.i18nKey || String(error.message || "failed")
        });
      }
    }
    return results;
  }

  async function portCheck(value, values) {
    const ports = Array.isArray(values)
      ? values.map(Number)
      : String(values || "")
          .split(/[\s,]+/)
          .filter(Boolean)
          .map(Number);
    const unique = [...new Set(ports)];
    if (!unique.length || unique.length > 12) fail("internet_tools.invalid_input");
    unique.forEach(value => port(value));
    return Promise.all(unique.map(portValue => tcpCheck(value, portValue)));
  }

  async function tcpCheck(value, portValue) {
    const cleanPort = port(portValue, 443);
    const startedResolve = process.hrtime.bigint();
    const resolved = await resolveHost(value);
    const dnsMs = Number(process.hrtime.bigint() - startedResolve) / 1e6;
    const target = resolved.addresses[0];

    const result = await withTimeout(
      () =>
        new Promise(resolve => {
          const started = process.hrtime.bigint();
          const socket = net.createConnection({
            host: target.address,
            port: cleanPort,
            family: target.family
          });
          let done = false;
          const finish = (open, error = "") => {
            if (done) return;
            done = true;
            const tcpMs = Number(process.hrtime.bigint() - started) / 1e6;
            socket.destroy();
            resolve({
              open,
              error,
              tcpMs: Math.round(tcpMs * 10) / 10
            });
          };
          socket.setTimeout(TCP_TIMEOUT_MS);
          socket.once("connect", () => finish(true));
          socket.once("timeout", () => finish(false, "timeout"));
          socket.once("error", error => finish(false, error.code || "connection_failed"));
        }),
      TCP_TIMEOUT_MS + 500
    );

    return {
      host: resolved.host,
      port: cleanPort,
      resolvedAddress: target.address,
      family: target.family,
      dnsMs: Math.round(dnsMs * 10) / 10,
      ...result
    };
  }

  return {
    domain,
    host,
    port,
    publicIp,
    resolveHost,
    safeHttpUrl,
    domainDns,
    sslCheck,
    ipLookup,
    tcpCheck,
    httpInspect,
    httpStatuses,
    portCheck
  };
};
