/** Sequential bounded crawl produces originals, offline mirror and an honest manifest. */
const fs = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { pipeline } = require("node:stream/promises");
const { createWriteStream } = require("node:fs");
const { safeUrl, fail, headers, client } = require("./http");
const { transform, robotsAllowed } = require("./transform");
const LIMITS = { pages: 100, bytes: 100 * 1024 * 1024, file: 5 * 1024 * 1024, runtime: 240000 };

function normalize(body, limits = LIMITS) {
  if (!body || typeof body !== "object" || Array.isArray(body)) fail("invalid_input");
  const url = safeUrl(body.url).href;
  const integer = (value, fallback, min, max) => {
    const n = Number(value ?? fallback);
    if (!Number.isInteger(n) || n < min || n > max) fail("invalid_input");
    return n;
  };
  const text = (value, max = 65536) => {
    if (value === undefined) return "";
    if (typeof value !== "string" || Buffer.byteLength(value) > max) fail("invalid_input");
    return value;
  };
  const method = body.method || "GET";
  if (!["GET", "POST"].includes(method)) fail("invalid_input");
  if (body.engine !== undefined && !["http", "chromium"].includes(body.engine)) fail("invalid_input");
  const chromium = body.engine === "chromium";
  if (
    chromium &&
    (method !== "GET" ||
      new URL(url).port ||
      body.body ||
      body.cookie ||
      body.login ||
      Object.keys(body.headers || {}).length ||
      (body.auth && (body.auth.type !== "none" || body.auth.username || body.auth.password || body.auth.token)) ||
      body.respectRobots === false ||
      (body.scroll !== undefined && typeof body.scroll !== "boolean"))
  )
    fail("chromium_options");
  const selectedHeaders = headers(body.headers || {});
  const cookie = text(body.cookie, 16384);
  if (/[\r\n\0]/.test(cookie)) fail("invalid_input");
  const auth = body.auth || { type: "none" };
  if (!auth || typeof auth !== "object" || !["none", "basic", "bearer"].includes(auth.type)) fail("invalid_input");
  const normalizedAuth = {
    type: auth.type,
    username: text(auth.username, 1000),
    password: text(auth.password, 4000),
    token: text(auth.token, 8000)
  };
  if (Object.values(normalizedAuth).some(x => /[\r\n\0]/.test(x))) fail("invalid_input");
  let login = null;
  if (body.login?.url) {
    const loginUrl = safeUrl(body.login.url, url);
    if (loginUrl.origin !== new URL(url).origin) fail("origin_changed");
    const loginMethod = body.login.method || "POST";
    if (!["GET", "POST"].includes(loginMethod)) fail("invalid_input");
    login = {
      url: loginUrl.href,
      method: loginMethod,
      body: text(body.login.body),
      headers: headers(body.login.headers || {})
    };
  }
  if (body.exclude !== undefined && (!Array.isArray(body.exclude) || body.exclude.length > 30)) fail("invalid_input");
  const exclude = (body.exclude || ["/logout", "/signout"]).map(x => {
    const p = text(x, 1000);
    if (!p.startsWith("/")) fail("invalid_input");
    return p;
  });
  return {
    ...(chromium && { engine: "chromium", scroll: body.scroll !== false }),
    url,
    method,
    body: method === "POST" ? text(body.body) : "",
    headers: selectedHeaders,
    cookie,
    auth: normalizedAuth,
    login,
    maxPages: integer(body.maxPages, chromium ? Math.min(limits.pages, 10) : 25, 1, limits.pages),
    maxDepth: integer(body.maxDepth, chromium ? Math.min(limits.depth ?? 2, 2) : 2, 0, limits.depth ?? 10),
    maxBytes: integer(
      body.maxBytes,
      chromium ? Math.min(limits.bytes, 25 * 1024 * 1024) : 50 * 1024 * 1024,
      1024,
      limits.bytes
    ),
    delayMs: integer(body.delayMs, 200, 100, 5000),
    externalAssets: false,
    respectRobots: body.respectRobots !== false,
    exclude
  };
}
function displayUrl(value) {
  const u = new URL(value);
  return u.origin + u.pathname;
}
function filename(url, kind) {
  const target = new URL(url);
  const segments = target.pathname
    .split("/")
    .filter(Boolean)
    .map(segment => {
      let decoded;
      try {
        decoded = decodeURIComponent(segment);
      } catch {
        decoded = segment;
      }
      if (!/[\/\\]/.test(decoded) && decoded !== "." && decoded !== "..") segment = decoded;
      return segment
        .replace(/[<>:"\\|?*\x00-\x1f]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase())
        .replace(/\.$/, "%2E");
    });
  if (segments.some(x => x === "." || x === "..")) fail("invalid_path");
  if (!segments.length || target.pathname.endsWith("/")) segments.push(kind === "page" ? "index.html" : "index");
  else if (kind === "page" && !path.posix.extname(segments.at(-1))) segments.push("index.html");
  return segments.join("/");
}
function availableFilename(file, url, occupied) {
  const conflict = candidate =>
    [...occupied].some(
      ([existing, source]) =>
        source !== url &&
        (existing === candidate || existing.startsWith(candidate + "/") || candidate.startsWith(existing + "/"))
    );
  if (!conflict(file)) return file;
  const label = encodeURIComponent(new URL(url).search.slice(1) || "path-conflict").slice(0, 160);
  let version = 0,
    candidate;
  do {
    candidate = path.posix.join("__variants__" + (version ? "-" + version : ""), label, file);
    version++;
  } while (conflict(candidate));
  return candidate;
}
async function crawl(
  config,
  directory,
  { signal, progress = async () => {}, check = async () => {}, transport, libraries, limits = LIMITS } = {}
) {
  const effective = signal || new AbortController().signal;
  const started = Date.now(),
    originalCheck = check;
  check = async () => {
    if (limits.runtime && Date.now() - started > limits.runtime) {
      const error = new Error("timeout");
      error.code = "timeout";
      throw error;
    }
    await originalCheck();
  };
  const request = transport || client(config);
  const origin = new URL(config.url).origin;
  const pending = [{ url: config.url, kind: "page", depth: 0, entry: true }],
    scheduled = new Set([config.url]);
  const records = [],
    files = new Map(),
    occupied = new Map();
  let pages = 1,
    bytes = 0,
    done = 0,
    limited = false,
    aborted = false,
    stopCode = "";
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const robots = new Map();
  async function allowed(url) {
    if (!config.respectRobots) return true;
    const host = new URL(url).origin;
    if (!robots.has(host)) {
      const result = await request(host + "/robots.txt", {
        signal: effective,
        sameOrigin: host === origin,
        maxBytes: 1024 * 1024
      });
      if (result.status >= 500 || [401, 403, 429].includes(result.status)) fail("robots_unavailable", 502);
      robots.set(host, result.status >= 200 && result.status < 300 ? result.body.toString("utf8") : "");
    }
    return robotsAllowed(robots.get(host), url);
  }
  try {
    effective.throwIfAborted();
    await check();
    if (config.login) {
      const login = await request(config.login.url, {
        ...config.login,
        sameOrigin: true,
        signal: effective,
        maxBytes: limits.file
      });
      if (login.status < 200 || login.status >= 400) fail("login_failed", 502);
    }
    while (pending.length) {
      effective.throwIfAborted();
      await check();
      const item = pending.shift();
      if (config.exclude.some(x => new URL(item.url).pathname.startsWith(x))) {
        records.push({ ...item, error: "excluded" });
        continue;
      }
      if (!(await allowed(item.url))) {
        records.push({ ...item, error: "robots_denied" });
        continue;
      }
      try {
        const response = await request(item.url, {
          signal: effective,
          method: item.entry ? config.method : "GET",
          body: item.entry ? config.body : "",
          sameOrigin: true,
          maxBytes: Math.min(limits.file, config.maxBytes - bytes)
        });
        const record = { ...item, finalUrl: response.url, status: response.status, bytes: response.body.length };
        const type = String(response.headers["content-type"] || "").toLowerCase();
        if (response.status < 200 || response.status >= 300) {
          record.error = "http_error";
          records.push(record);
          continue;
        }
        if (item.kind === "page" && !/text\/html|application\/xhtml\+xml/.test(type)) {
          record.error = "not_html";
          records.push(record);
          continue;
        }
        if (bytes + response.body.length > config.maxBytes) {
          limited = true;
          stopCode = "byte_limit";
          break;
        }
        if (item.kind === "asset") {
          if (/text\/css/.test(type)) item.kind = "css";
          else if (/javascript|ecmascript/.test(type)) item.kind = "js";
        }
        record.kind = item.kind;
        record.file = availableFilename(filename(item.url, item.kind), item.url, occupied);
        occupied.set(record.file, item.url);
        const raw = path.join(directory, "raw", record.file);
        await fs.mkdir(path.dirname(raw), { recursive: true, mode: 0o700 });
        await fs.writeFile(raw, response.body, { mode: 0o600 });
        bytes += response.body.length;
        files.set(item.url, record.file);
        files.set(response.url, record.file);
        for (const alias of response.chain || []) files.set(alias, record.file);
        records.push(record);
        if (["page", "css", "js"].includes(item.kind)) {
          const found = await transform(
            response.body.toString("utf8"),
            item.kind,
            response.url,
            record.file,
            null,
            libraries
          );
          for (const ref of found.refs) {
            if (["base", "link"].includes(ref.kind) || scheduled.has(ref.url) || files.has(ref.url)) continue;
            const sub = new URL(ref.url),
              isPage = ref.kind === "page";
            if (config.exclude.some(x => sub.pathname.startsWith(x))) continue;
            if (isPage && (sub.origin !== origin || item.depth >= config.maxDepth)) continue;
            if (sub.origin !== origin) continue;
            if (isPage && pages >= config.maxPages) {
              limited = true;
              continue;
            }
            scheduled.add(ref.url);
            if (isPage) pages++;
            pending.push({ ...ref, depth: isPage ? item.depth + 1 : item.depth });
          }
        }
      } catch (error) {
        if (effective.aborted || error.code === "cancelled") throw error;
        records.push({
          ...item,
          error: ["file_limit", "private_target", "origin_changed", "insecure_redirect", "redirect_limit"].includes(
            error.code || error.message
          )
            ? error.code || error.message
            : "request_failed"
        });
      } finally {
        done++;
        await progress({
          done,
          queued: pending.length,
          bytes,
          pages: records.filter(x => x.file && x.kind === "page").length,
          assets: records.filter(x => x.file && x.kind !== "page").length,
          errors: records.filter(x => x.error).length,
          limited
        });
      }
      if (bytes >= config.maxBytes) {
        limited = true;
        stopCode = "byte_limit";
        break;
      }
      if (pending.length) await delay(config.delayMs, undefined, { signal: effective });
    }
  } catch (error) {
    aborted = true;
    stopCode =
      error.code === "cancelled" || signal?.reason?.code === "cancelled"
        ? "cancelled"
        : effective.aborted
          ? signal?.aborted
            ? "interrupted"
            : "time_limit"
          : ["login_failed", "robots_unavailable"].includes(error.code)
            ? error.code
            : "request_failed";
  }
  // Never serve downloaded HTML through the application; it is only a ZIP attachment.
  for (const record of records.filter(x => x.file)) {
    await check().catch(() => {});
    const data = await fs.readFile(path.join(directory, "raw", record.file));
    const output = ["page", "css", "js"].includes(record.kind)
      ? Buffer.from(
          (await transform(data.toString("utf8"), record.kind, record.finalUrl, record.file, files, libraries)).text
        )
      : data;
    const destination = path.join(directory, "site", record.file);
    await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    await fs.writeFile(destination, output, { mode: 0o600 });
  }
  const manifest = {
    format: "quangit-website-crawl-v1",
    createdAt: new Date().toISOString(),
    complete: !aborted && !limited && !records.some(x => x.error),
    limited,
    stopCode,
    bytes,
    files: records,
    pending: pending.map(x => ({ url: x.url, kind: x.kind, depth: x.depth })),
    limitations: [
      "HTTP source only; no backend/database source, browser execution, runtime API responses or computed JS imports.",
      "raw contains original decoded HTTP bodies; site rewrites downloaded declared resources only.",
      "No submitted request headers, credentials, cookies or login body are included. Page content and URLs can contain private website data."
    ]
  };
  await fs.writeFile(path.join(directory, "manifest.json"), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  const { ZipFile } = libraries.yazl;
  const zip = new ZipFile();
  for (const record of records.filter(x => x.file))
    for (const prefix of ["raw", "site"])
      zip.addFile(path.join(directory, prefix, record.file), prefix + "/" + record.file);
  zip.addFile(path.join(directory, "manifest.json"), "manifest.json");
  const archive = path.join(directory, "website.zip");
  const writing = pipeline(zip.outputStream, createWriteStream(archive, { mode: 0o600 }));
  zip.end();
  await writing;
  return {
    status:
      aborted && stopCode === "cancelled"
        ? "cancelled"
        : !records.some(x => x.file)
          ? "failed"
          : manifest.complete
            ? "completed"
            : "partial",
    stopCode,
    bytes,
    done,
    pages: records.filter(x => x.file && x.kind === "page").length,
    assets: records.filter(x => x.file && x.kind !== "page").length,
    errors: records.filter(x => x.error).length,
    limited,
    archive: true
  };
}
module.exports = { LIMITS, normalize, displayUrl, filename, availableFilename, crawl };
