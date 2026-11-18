/* Client-only network/web converters for Developer Toolbox P1. */
(function (global) {
  "use strict";
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function ipv4(s) {
    const a = String(s).trim().split(".");
    if (a.length !== 4 || a.some(x => !/^(?:0|[1-9]\d{0,2})$/.test(x) || Number(x) > 255)) throw Error("Invalid IPv4.");
    return a.reduce((n, x) => n * 256 + Number(x), 0);
  }
  function addr(n) {
    if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw Error("IPv4 out of range.");
    return [24, 16, 8, 0].map(b => Math.floor(n / 2 ** b) % 256).join(".");
  }
  function cidr(text) {
    const m = String(text)
      .trim()
      .match(/^([^/]+)\/(\d{1,2})$/);
    if (!m) throw Error("Expected 192.168.1.10/24.");
    const ip = ipv4(m[1]),
      prefix = Number(m[2]);
    if (prefix > 32) throw Error("CIDR prefix must be 0-32.");
    const size = 2 ** (32 - prefix),
      start = Math.floor(ip / size) * size,
      end = start + size - 1;
    return {
      ip: addr(ip),
      prefix,
      mask: addr(0xffffffff - size + 1),
      wildcard: addr(size - 1),
      network: addr(start),
      broadcast: addr(end),
      first: addr(prefix <= 30 ? start + 1 : start),
      last: addr(prefix <= 30 ? end - 1 : end),
      total: size,
      usable: prefix <= 30 ? Math.max(0, size - 2) : size,
      cidr: addr(start) + "/" + prefix
    };
  }
  function convertIp(text) {
    const s = String(text).trim();
    const n = s.includes(".") ? ipv4(s) : /^(?:0x[0-9a-f]+|\d+)$/i.test(s) ? Number(s) : NaN;
    if (!Number.isSafeInteger(n) || n < 0 || n > 0xffffffff) throw Error("Invalid IPv4.");
    return {
      dotted: addr(n),
      decimal: n,
      hex: "0x" + n.toString(16).toUpperCase().padStart(8, "0"),
      binary: [24, 16, 8, 0].map(b => (Math.floor(n / 2 ** b) % 256).toString(2).padStart(8, "0")).join(".")
    };
  }
  function expand(text, limit = 256) {
    const raw = String(text).trim();
    let start, end;
    if (raw.includes("/")) {
      const net = cidr(raw);
      start = ipv4(net.network);
      end = ipv4(net.broadcast);
    } else {
      const m = raw.match(/^([^\s-]+)\s*-\s*([^\s-]+)$/);
      if (!m) throw Error("Expected CIDR or start - end.");
      start = ipv4(m[1]);
      end = ipv4(m[2]);
    }
    if (end < start) throw Error("Range end must be >= start.");
    const count = end - start + 1;
    limit = Math.min(Math.max(Number(limit) || 256, 1), 4096);
    if (count > limit) throw Error("Range has " + count + " IPs; display limit is " + limit + ". Narrow the range.");
    return { count, addresses: Array.from({ length: count }, (_, i) => addr(start + i)) };
  }
  function ula() {
    if (!global.crypto?.getRandomValues) throw Error("Secure random generator required.");
    const a = new Uint8Array(5);
    global.crypto.getRandomValues(a);
    const h = [0xfd, ...a].map(v => v.toString(16).padStart(2, "0")).join("");
    return {
      prefix: h.slice(0, 4) + ":" + h.slice(4, 8) + ":" + h.slice(8, 12) + "::/48",
      globalId: h.slice(2),
      note: "Random 40-bit Global ID (RFC 4193)."
    };
  }
  function urlParser(text) {
    if (typeof text !== "string" || text.length > 100000) throw Error("URL too long.");
    const u = new URL(text.trim());
    if (!["http:", "https:"].includes(u.protocol)) throw Error("Only HTTP(S) URLs are supported.");
    const query = [];
    u.searchParams.forEach((v, k) => query.push({ key: k, value: v }));
    return {
      protocol: u.protocol,
      origin: u.origin,
      hostname: u.hostname,
      port: u.port,
      pathname: u.pathname,
      search: u.search,
      hash: u.hash,
      query,
      credentialsPresent: Boolean(u.username || u.password),
      warning: u.username || u.password ? "URL contains credentials; never share it publicly." : ""
    };
  }
  function basicAuth(text) {
    if (typeof text !== "string" || text.length > 16384 || !text.includes(":"))
      throw Error("Enter username:password (max 16 KiB).");
    if (/[\u0000-\u001f\u007f]/.test(text)) throw Error("Control characters are not allowed.");
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (const value of bytes) binary += String.fromCharCode(value);
    return {
      header: "Authorization: Basic " + btoa(binary),
      warning: "Basic Auth is reversible encoding, not encryption. Use HTTPS."
    };
  }
  const statuses = Object.freeze({
    100: "Continue",
    101: "Switching Protocols",
    102: "Processing",
    103: "Early Hints",
    200: "OK",
    201: "Created",
    202: "Accepted",
    203: "Non-Authoritative Information",
    204: "No Content",
    205: "Reset Content",
    206: "Partial Content",
    207: "Multi-Status",
    300: "Multiple Choices",
    301: "Moved Permanently",
    302: "Found",
    303: "See Other",
    304: "Not Modified",
    307: "Temporary Redirect",
    308: "Permanent Redirect",
    400: "Bad Request",
    401: "Unauthorized",
    402: "Payment Required",
    403: "Forbidden",
    404: "Not Found",
    405: "Method Not Allowed",
    406: "Not Acceptable",
    407: "Proxy Authentication Required",
    408: "Request Timeout",
    409: "Conflict",
    410: "Gone",
    411: "Length Required",
    412: "Precondition Failed",
    413: "Content Too Large",
    414: "URI Too Long",
    415: "Unsupported Media Type",
    416: "Range Not Satisfiable",
    417: "Expectation Failed",
    418: "I'm a Teapot",
    421: "Misdirected Request",
    422: "Unprocessable Content",
    423: "Locked",
    424: "Failed Dependency",
    425: "Too Early",
    426: "Upgrade Required",
    428: "Precondition Required",
    429: "Too Many Requests",
    431: "Request Header Fields Too Large",
    451: "Unavailable For Legal Reasons",
    500: "Internal Server Error",
    501: "Not Implemented",
    502: "Bad Gateway",
    503: "Service Unavailable",
    504: "Gateway Timeout",
    505: "HTTP Version Not Supported",
    506: "Variant Also Negotiates",
    507: "Insufficient Storage",
    508: "Loop Detected",
    510: "Not Extended",
    511: "Network Authentication Required"
  });
  function httpStatus(text) {
    const n = Number(String(text).trim());
    if (!Number.isInteger(n) || n < 100 || n > 599) throw Error("HTTP status must be 100-599.");
    return {
      code: n,
      title: statuses[n] || "Unassigned",
      defined: own(statuses, n),
      category: ["", "Informational", "Success", "Redirection", "Client Error", "Server Error"][Math.floor(n / 100)],
      hint:
        n === 429
          ? "Honor Retry-After and rate limits."
          : n >= 500
            ? "Check the server/upstream."
            : n === 401
              ? "Authentication required."
              : n === 403
                ? "Permission denied."
                : n === 404
                  ? "Resource not found."
                  : "See HTTP semantics, RFC 9110."
    };
  }
  const api = { ipv4, addr, cidr, convertIp, expand, ula, urlParser, basicAuth, httpStatus };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.DeveloperToolboxP1Network = api;
})(typeof globalThis === "object" ? globalThis : self);
