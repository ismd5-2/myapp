/** Pinned public DNS, bounded decoded responses and origin-scoped credentials. */
const dns = require("node:dns/promises");
const net = require("node:net");
const http = require("node:http");
const https = require("node:https");
const zlib = require("node:zlib");

function fail(code, status = 400) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  throw error;
}
function safeUrl(value, base) {
  let url;
  try {
    url = new URL(value, base);
  } catch {
    fail("invalid_url");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 4096)
    fail("invalid_url");
  url.hash = "";
  return url;
}
function publicIp(ip) {
  const version = net.isIP(ip);
  if (version === 4) {
    const [a, b, c] = ip.split(".").map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 192 && b === 88 && c === 99) ||
      (a === 198 && [18, 19].includes(b)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (version !== 6) return false;
  const [a, b = "0"] = ip.toLowerCase().split(":");
  const first = parseInt(a, 16),
    second = parseInt(b || "0", 16);
  // Only global unicast; excludes mapped/private, IETF special, 6to4 and documentation.
  return (
    first >= 0x2000 &&
    first <= 0x3fff &&
    first !== 0x2002 &&
    first !== 0x3fff &&
    !(first === 0x2001 && (second <= 0x1ff || second === 0xdb8))
  );
}
async function resolvePublic(hostname) {
  const name = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (name === "localhost" || /\.(localhost|local|internal)$/.test(name)) fail("private_target", 403);
  let addresses;
  try {
    addresses = net.isIP(name) ? [{ address: name, family: net.isIP(name) }] : await dns.lookup(name, { all: true });
  } catch {
    fail("dns_failed", 502);
  }
  if (!addresses.length || addresses.some(x => !publicIp(x.address))) fail("private_target", 403);
  return addresses[0];
}
function headers(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length > 40)
    fail("invalid_headers");
  const result = {};
  const blocked =
    /^(host|content-length|transfer-encoding|connection|proxy-.*|upgrade|set-cookie|accept-encoding|te|trailer)$/;
  let bytes = 0;
  for (const [key, value] of Object.entries(input)) {
    const name = key.toLowerCase();
    if (
      !/^[a-z0-9!#$%&'*+.^_`|~-]{1,80}$/.test(name) ||
      blocked.test(name) ||
      typeof value !== "string" ||
      /[\r\n\0]/.test(value)
    )
      fail("invalid_headers");
    bytes += Buffer.byteLength(name + value);
    if (bytes > 16384) fail("invalid_headers");
    result[name] = value;
  }
  return result;
}
class CookieJar {
  constructor(raw = "") {
    this.items = new Map();
    this.raw = raw;
  }
  receive(values, url) {
    for (const value of values || []) {
      const parts = value.split(";").map(x => x.trim()),
        pair = parts.shift();
      const split = pair.indexOf("=");
      if (split < 1) continue;
      const attrs = Object.fromEntries(
        parts.map(x => {
          const n = x.indexOf("=");
          return n < 0 ? [x.toLowerCase(), true] : [x.slice(0, n).toLowerCase(), x.slice(n + 1)];
        })
      );
      const domain = String(attrs.domain || url.hostname)
        .replace(/^\./, "")
        .toLowerCase();
      // Deliberately keep cookies on the exact login origin, even for parent-domain cookies.
      if (url.hostname !== domain && !url.hostname.endsWith("." + domain)) continue;
      const path =
        typeof attrs.path === "string" && attrs.path.startsWith("/")
          ? attrs.path
          : url.pathname.slice(0, url.pathname.lastIndexOf("/") + 1) || "/";
      const name = pair.slice(0, split),
        id = name + ":" + path;
      let expires = attrs.expires ? Date.parse(attrs.expires) : Infinity;
      if (attrs["max-age"] !== undefined && /^-?\d+$/.test(String(attrs["max-age"])))
        expires = Date.now() + Number(attrs["max-age"]) * 1000;
      if (!Number.isFinite(expires) && expires !== Infinity) expires = Infinity;
      this.items.set(id, { name, value: pair.slice(split + 1), path, secure: !!attrs.secure, expires });
      if (this.items.size > 200) this.items.delete(this.items.keys().next().value);
    }
  }
  header(url) {
    const eligible = [...this.items.values()].filter(
      x =>
        x.expires > Date.now() &&
        (!x.secure || url.protocol === "https:") &&
        (url.pathname === x.path ||
          (url.pathname.startsWith(x.path) && (x.path.endsWith("/") || url.pathname[x.path.length] === "/")))
    );
    eligible.sort((a, b) => b.path.length - a.path.length);
    const names = new Set([...this.items.values()].map(x => x.name));
    const raw = this.raw
      .split(";")
      .map(x => x.trim())
      .filter(x => x && !names.has(x.split("=")[0]));
    return [...raw, ...eligible.map(x => x.name + "=" + x.value)].join("; ");
  }
}
async function requestOnce(url, options, resolver = resolvePublic) {
  const signal = AbortSignal.any([
    options.signal || new AbortController().signal,
    AbortSignal.timeout(options.timeoutMs || 15000)
  ]);
  const target = await Promise.race([
    resolver(url.hostname),
    new Promise((_, reject) => {
      const abort = () => reject(new Error("request_timeout"));
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    })
  ]);
  const agent = await options.outboundAgent?.(url.protocol === "https:", signal);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const req = transport.request(
      url,
      {
        method: options.method || "GET",
        signal,
        agent: agent || false,
        lookup: (_name, _options, callback) =>
          _options?.all ? callback(null, [target]) : callback(null, target.address, target.family),
        headers: {
          "user-agent": "ISMD5-WebsiteCrawler/1.0",
          accept: "*/*",
          ...options.headers,
          "accept-encoding": "gzip, deflate, br"
        }
      },
      response => {
        const max = options.maxBytes || 5 * 1024 * 1024;
        if (Number(response.headers["content-length"] || 0) > max) {
          reject(new Error("file_limit"));
          response.destroy();
          req.destroy();
          return;
        }
        let wire = 0,
          size = 0;
        const encoding = String(response.headers["content-encoding"] || "").toLowerCase();
        const decoder =
          encoding === "gzip"
            ? zlib.createGunzip()
            : encoding === "deflate"
              ? zlib.createInflate()
              : encoding === "br"
                ? zlib.createBrotliDecompress()
                : null;
        if (encoding && encoding !== "identity" && !decoder) {
          req.destroy(new Error("unsupported_encoding"));
          return;
        }
        const stream = decoder ? response.pipe(decoder) : response;
        const chunks = [];
        const stop = error => {
          stream.destroy();
          response.destroy();
          req.destroy();
          reject(error);
        };
        function account(kind, bytes) {
          try {
            options.onBytes?.(kind, bytes);
            return true;
          } catch (error) {
            stop(error);
            return false;
          }
        }
        response.prependListener("data", data => {
          wire += data.length;
          if (account("wire", data.length) && wire > max) stop(new Error("file_limit"));
        });
        response.on("aborted", () => stop(new Error("incomplete_response")));
        response.on("error", stop);
        stream.on("error", stop);
        stream.on("data", data => {
          if (!account("decoded", data.length)) return;
          size += data.length;
          if (size > max) stop(new Error("file_limit"));
          else chunks.push(data);
        });
        stream.on("end", () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks),
            url: url.href
          })
        );
      }
    );
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}
function client(config, resolver) {
  const origin = safeUrl(config.url).origin;
  const jar = new CookieJar(config.cookie || config.headers.cookie || "");
  return async (value, options = {}) => {
    let url = safeUrl(value),
      method = options.method || "GET",
      body = options.body || "";
    const chain = [];
    for (let i = 0; i <= 5; i++) {
      const same = url.origin === origin;
      if (options.sameOrigin && !same) fail("origin_changed", 403);
      const selected = same ? { ...config.headers } : {};
      delete selected.cookie;
      // Never forward origin credentials on an HTTPS → HTTP downgrade.
      if (same && options.headers) Object.assign(selected, options.headers);
      if (same) {
        if (config.auth.type === "basic")
          selected.authorization =
            "Basic " + Buffer.from(config.auth.username + ":" + config.auth.password).toString("base64");
        if (config.auth.type === "bearer") selected.authorization = "Bearer " + config.auth.token;
        const cookie = jar.header(url);
        if (cookie) selected.cookie = cookie;
      }
      const response = await requestOnce(
        url,
        { ...options, outboundAgent: config.outboundAgent, headers: selected, method, body },
        resolver
      );
      if (same) jar.receive(response.headers["set-cookie"], url);
      if (![301, 302, 303, 307, 308].includes(response.status)) return { ...response, chain };
      if (!response.headers.location || i === 5) fail("redirect_limit", 502);
      const next = safeUrl(response.headers.location, url);
      if (url.protocol === "https:" && next.protocol !== "https:") fail("insecure_redirect", 403);
      if (body && next.origin !== origin) fail("origin_changed", 403);
      if (response.status === 303 || ([301, 302].includes(response.status) && method === "POST")) {
        method = "GET";
        body = "";
      }
      chain.push(url.href);
      url = next;
    }
  };
}
module.exports = { fail, safeUrl, publicIp, resolvePublic, headers, CookieJar, requestOnce, client };
