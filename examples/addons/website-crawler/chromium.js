const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { createWriteStream } = require("node:fs");
const { pipeline } = require("node:stream/promises");
const { Transform } = require("node:stream");
const { setTimeout: delay } = require("node:timers/promises");
const { CookieJar, fail, requestOnce, safeUrl } = require("./http");
const { robotsChecker } = require("./transform");
const { filename, availableFilename, displayUrl } = require("./crawler");
const { cssSnapshot, links, snapshot } = require("./snapshot");

const MIB = 1024 * 1024;
const LIMITS = { pages: 10, depth: 2, bytes: 25 * MIB, file: 5 * MIB, runtime: 120000 };
const pageMs = 20000;
const maxRequests = 300;
const maxDisk = 128 * MIB;
const agent = "ISMD5-WebsiteCrawler/1.0";
const redirects = new Set([301, 302, 303, 307, 308]);
const allowResponse = [
  "content-type",
  "content-security-policy",
  "cross-origin-resource-policy",
  "cross-origin-opener-policy",
  "cross-origin-embedder-policy",
  "referrer-policy",
  "x-content-type-options"
];
const reason = code => Object.assign(new Error(code), { code });

function limitFor(limits) {
  return Object.fromEntries(
    Object.entries(LIMITS).map(([name, value]) => [name, Math.min(limits[name] ?? value, value)])
  );
}
function network(config, limits, controller, transport) {
  const origin = new URL(config.url).origin;
  const jar = new CookieJar("");
  let active = 0;
  const waiting = [];
  const totals = { wire: 0, decoded: 0, requests: 0 };
  function policy(value) {
    const url = safeUrl(value);
    if (url.origin !== origin) fail("origin_changed");
    if (config.exclude.some(prefix => url.pathname.startsWith(prefix))) fail("excluded");
    return url;
  }
  function attempt() {
    controller.signal.throwIfAborted();
    if (++totals.requests > maxRequests) {
      controller.abort(reason("request_limit"));
      throw controller.signal.reason;
    }
  }
  async function read(url, method, accept, robots = false) {
    if (active < 4) active++;
    else await new Promise(resolve => waiting.push(resolve));
    try {
      controller.signal.throwIfAborted();
      const cookie = jar.header(url);
      const response = await transport(url, {
        outboundAgent: config.outboundAgent,
        signal: controller.signal,
        timeoutMs: robots ? 5000 : 10000,
        maxBytes: robots ? Math.min(MIB, limits.file) : limits.file,
        method,
        headers: { ...(cookie && { cookie }), ...(accept && { accept }) },
        onBytes(kind, size) {
          totals[kind] += size;
          if (totals[kind] > config.maxBytes) {
            controller.abort(reason("byte_limit"));
            throw controller.signal.reason;
          }
        }
      });
      jar.receive(response.headers["set-cookie"], url);
      return response;
    } finally {
      if (waiting.length) waiting.shift()();
      else active--;
    }
  }
  async function robots() {
    let url = new URL("/robots.txt", origin);
    for (let n = 0; n <= 5; n++) {
      attempt();
      const response = await read(url, "GET", "", true);
      if (redirects.has(response.status) && response.headers.location && n < 5) {
        url = policy(new URL(response.headers.location, url));
        continue;
      }
      if (response.status >= 500 || redirects.has(response.status) || [401, 403, 429].includes(response.status))
        fail("robots_unavailable");
      return response.status >= 200 && response.status < 300 ? response.body.toString("utf8") : "";
    }
  }
  let allowedByRobots;
  function allowed(value) {
    const url = policy(value);
    if (!allowedByRobots(url)) fail("robots_denied");
    return url;
  }
  return {
    totals,
    attempt,
    allowed,
    async prepare() {
      allowedByRobots = robotsChecker(await robots());
    },
    async request(request, navigation) {
      const method = request.method();
      if (!["GET", "HEAD"].includes(method)) fail("method_blocked");
      const url = allowed(request.url());
      if (request.redirectChain().length > 5) fail("redirect_limit");
      const accept = request.headers().accept || "";
      const response = await read(url, method, /^[\x20-\x7e]{1,512}$/.test(accept) ? accept : "");
      const headers = Object.fromEntries(
        allowResponse.filter(key => response.headers[key]).map(key => [key, response.headers[key]])
      );
      const type = String(headers["content-type"] || "")
        .toLowerCase()
        .split(";")[0]
        .trim();
      if (redirects.has(response.status)) {
        if (!response.headers.location) fail("redirect_limit");
        headers.location = allowed(new URL(response.headers.location, url)).href;
        if (request.redirectChain().length >= 5) fail("redirect_limit");
      }
      if (
        /^\s*attachment(?:\s*;|$)/i.test(String(response.headers["content-disposition"] || "")) ||
        (navigation && !redirects.has(response.status) && type !== "text/html" && type !== "application/xhtml+xml")
      )
        fail("not_html");
      const body = method === "HEAD" || [204, 205, 304].includes(response.status) ? undefined : response.body;
      return { url: url.href, type, status: response.status, headers, body };
    }
  };
}

function assetKind(type) {
  if (type === "text/css") return "css";
  if (
    /^(image\/(png|jpeg|gif|webp|avif|x-icon|vnd\.microsoft\.icon)|font\/(woff2?|otf|ttf)|application\/(font-woff|vnd\.ms-fontobject))$/.test(
      type
    )
  )
    return "asset";
  if (/^(text|application)\/(javascript|ecmascript|x-javascript)$/.test(type)) return "script";
  return "";
}

async function quiet(page, activity, signal, timeout) {
  const until = Date.now() + timeout;
  let previous;
  while (Date.now() < until) {
    await delay(250, undefined, { signal });
    const shape = await page.evaluate(() => [document.body?.scrollHeight, document.body?.innerText.length].join(":"));
    if (shape === previous && Date.now() - activity.last >= 500 && activity.pending === 0) return;
    previous = shape;
  }
}

async function crawlChromium(config, directory, options) {
  const { check, signal, libraries, progress, connect, transport = requestOnce } = options;
  const limits = limitFor(options.limits);
  config = {
    ...config,
    maxBytes: Math.min(limits.bytes, config.maxBytes),
    maxPages: Math.min(limits.pages, config.maxPages),
    maxDepth: Math.min(limits.depth, config.maxDepth)
  };
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  if (signal.aborted) cancel();
  else signal.addEventListener("abort", cancel, { once: true });
  const deadline = setTimeout(() => controller.abort(reason("time_limit")), limits.runtime);
  const broker = network(config, limits, controller, transport);
  const pending = [{ url: config.url, depth: 0 }];
  const discovered = new Set([config.url]);
  const captures = new Map();
  const pages = new Map();
  const assets = new Map();
  const files = [];
  const occupied = new Map();
  const issues = Object.create(null);
  const activity = { last: Date.now(), pending: 0 };
  let browser,
    page,
    current,
    documentFailure,
    done = 0,
    size = 0,
    lastProgress = 0;
  let snapshots = 0,
    assetCount = 0,
    api = 0,
    omitted = 0,
    stopCode = "",
    incomplete = false;
  const stats = () => ({
    done,
    bytes: broker.totals.decoded,
    queued: pending.length,
    pages: snapshots,
    assets: assetCount,
    errors: Object.values(issues).reduce((sum, count) => sum + count, 0),
    limited: incomplete
  });
  async function report(phase, force = false) {
    if (!force && Date.now() - lastProgress < 1000) return;
    lastProgress = Date.now();
    await progress({ ...stats(), phase });
  }
  function putIssue(code, partial) {
    issues[code] = (issues[code] || 0) + 1;
    incomplete ||= partial;
    if (partial) stopCode ||= code;
  }
  function mapFile(url, kind) {
    const parsed = new URL(url);
    let file = filename(url, kind);
    if (parsed.search)
      file = "__variants__/" + crypto.createHash("sha256").update(url).digest("hex").slice(0, 24) + "/" + file;
    file = availableFilename(file, displayUrl(url), occupied);
    occupied.set(file, url);
    return file;
  }
  async function save(prefix, file, data) {
    const bytes = Buffer.byteLength(data);
    if (bytes > maxDisk - size) fail("disk_limit");
    size += bytes;
    const destination = path.join(directory, prefix, file);
    await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    await fs.writeFile(destination, data, { mode: 0o600 });
  }
  const inFlight = new Set();
  async function intercept(request) {
    activity.pending++;
    const isDocument = request.isNavigationRequest() && request.frame() === page.mainFrame();
    try {
      broker.attempt();
      if (!isDocument && ["document", "media", "websocket", "eventsource", "ping"].includes(request.resourceType())) {
        omitted++;
        return await request.abort();
      }
      const response = await broker.request(request, isDocument);
      const body = response.body;
      if (isDocument && body && response.status >= 200 && response.status < 300) {
        if (!current) return await request.abort();
        current.original = { url: response.url, status: response.status, body };
      } else if (body && response.status >= 200 && response.status < 300 && !isDocument) {
        const kind = assetKind(response.type);
        if (["xhr", "fetch"].includes(request.resourceType()) && !kind) api++;
        else if (kind && !captures.has(response.url)) {
          const file = mapFile(response.url, kind);
          captures.set(response.url, file);
          if (kind !== "script") {
            assets.set(response.url, file);
            for (const alias of request.redirectChain()) assets.set(safeUrl(alias.url()).href, file);
          }
          try {
            await save("raw", file, body);
            files.push({
              url: displayUrl(response.url),
              source: response.url,
              file,
              kind,
              bytes: body.length,
              status: response.status
            });
            assetCount++;
          } catch (error) {
            captures.delete(response.url);
            for (const [url, target] of assets) if (target === file) assets.delete(url);
            throw error;
          }
        } else if (!kind) omitted++;
      } else if (response.status >= 400) putIssue("http_error", true);
      await request.respond({ status: response.status, headers: response.headers, body });
    } catch (error) {
      const code = [
        "origin_changed",
        "robots_denied",
        "excluded",
        "method_blocked",
        "private_target",
        "redirect_limit",
        "not_html",
        "file_limit",
        "disk_limit",
        "request_concurrency"
      ].includes(error.code || error.message)
        ? error.code || error.message
        : "request_failed";
      if (isDocument) documentFailure = code;
      if (!controller.signal.aborted) putIssue(code, isDocument || !["excluded", "method_blocked"].includes(code));
      await request.abort().catch(() => {});
    } finally {
      activity.pending--;
      activity.last = Date.now();
    }
  }

  try {
    await report("rendering", true);
    await broker.prepare();
    browser = await connect(controller.signal);
    const context = await browser.createBrowserContext();
    page = await context.newPage();
    const rootTarget = page.target();
    context.on("targetcreated", target => {
      if (target !== rootTarget && target.type() === "page")
        void target
          .page()
          .then(popup => popup?.close())
          .catch(() => {});
    });
    await page.setBypassServiceWorker(true);
    await page.setCacheEnabled(false);
    await page.setUserAgent(agent);
    await page.setViewport({ width: 1280, height: 800 });
    await page.setRequestInterception(true);
    page.on("request", request => {
      const task = intercept(request);
      inFlight.add(task);
      void task.then(
        () => inFlight.delete(task),
        () => inFlight.delete(task)
      );
    });
    while (pending.length) {
      await check();
      controller.signal.throwIfAborted();
      const item = pending.shift();
      if (pages.has(item.url)) continue;
      documentFailure = "";
      current = {};
      const end = Date.now() + pageMs;
      const pageDeadline = setTimeout(() => void page.close().catch(() => {}), pageMs);
      try {
        await page.goto(item.url, { waitUntil: "domcontentloaded", timeout: pageMs });
        await quiet(page, activity, controller.signal, 3000);
        if (config.scroll !== false) {
          const scrollEnd = Math.min(end, Date.now() + 6000);
          for (let n = 0; n < 6 && Date.now() < scrollEnd; n++) {
            const advanced = await page.evaluate(() => {
              const before = window.scrollY;
              window.scrollBy(0, Math.floor(window.innerHeight * 0.85));
              return window.scrollY !== before;
            });
            await quiet(page, activity, controller.signal, Math.min(900, Math.max(0, scrollEnd - Date.now())));
            if (!advanced) break;
          }
        }
        const target = broker.allowed(page.url()).href;
        if (!current.original || documentFailure) throw reason(documentFailure || "not_html");
        const rendered = await page.evaluate(max => {
          const html = document.documentElement.outerHTML;
          return html.length <= max ? { html, base: document.baseURI } : null;
        }, limits.file);
        if (!rendered || Buffer.byteLength(rendered.html) > limits.file) throw reason("file_limit");
        const dom = rendered.html;
        let base = target;
        try {
          base = safeUrl(rendered.base).href;
        } catch {}
        const original = current.original;
        if (!pages.has(target) && !pages.has(original.url)) {
          const file = mapFile(original.url, "page");
          await save("raw", file, original.body);
          await save("dom", file, dom);
          files.push({
            url: displayUrl(original.url),
            base,
            file,
            kind: "page",
            status: original.status,
            bytes: original.body.length
          });
          pages.set(original.url, file);
          pages.set(target, file);
          snapshots++;
        }
        const pageFile = pages.get(target) || pages.get(original.url);
        pages.set(target, pageFile);
        pages.set(item.url, pageFile);
        if (item.depth < config.maxDepth) {
          for (const ref of links(dom, base, libraries)) {
            if (discovered.has(ref) || pages.has(ref) || new URL(ref).origin !== new URL(config.url).origin) continue;
            if (discovered.size >= config.maxPages) {
              stopCode ||= "page_limit";
              incomplete = true;
              break;
            }
            discovered.add(ref);
            pending.push({ url: ref, depth: item.depth + 1 });
          }
        }
      } catch (error) {
        controller.signal.throwIfAborted();
        const code =
          documentFailure ||
          (page.isClosed() || error.name === "TimeoutError"
            ? "page_timeout"
            : ["origin_changed", "robots_denied", "excluded", "file_limit", "disk_limit", "not_html"].includes(
                  error.code
                )
              ? error.code
              : "request_failed");
        if (!documentFailure) putIssue(code, true);
        if (page.isClosed()) break;
      } finally {
        clearTimeout(pageDeadline);
        current = null;
        done++;
        await report("rendering");
      }
      if (pending.length) await delay(config.delayMs, undefined, { signal: controller.signal });
    }
  } catch (error) {
    if (signal.aborted && signal.reason?.code !== "cancelled") throw signal.reason;
    const code = controller.signal.reason?.code || error.code || error.message;
    if (error.status === 403 && !["private_target", "robots_denied"].includes(code)) throw error;
    incomplete = true;
    stopCode = [
      "cancelled",
      "time_limit",
      "byte_limit",
      "request_limit",
      "browser_unavailable",
      "robots_unavailable",
      "private_target",
      "origin_changed"
    ].includes(code)
      ? code
      : "request_failed";
  } finally {
    clearTimeout(deadline);
    controller.abort(reason("interrupted"));
    browser?.disconnect();
    await Promise.allSettled(inFlight);
    signal.removeEventListener("abort", cancel);
  }

  if (signal.aborted && signal.reason?.code !== "cancelled") throw signal.reason;
  const cancelled = signal.reason?.code === "cancelled" || stopCode === "cancelled";
  if (!snapshots) {
    await fs.rm(directory, { recursive: true, force: true });
    return {
      ...stats(),
      phase: "",
      stopCode: cancelled ? "cancelled" : stopCode || "not_html",
      status: cancelled ? "cancelled" : "failed"
    };
  }
  await report("packaging", true);
  const packageDeadline = AbortSignal.timeout(30000);
  const entries = [];
  try {
    for (const record of files) {
      packageDeadline.throwIfAborted();
      if (signal.aborted && signal.reason?.code !== "cancelled") throw signal.reason;
      const { kind, file, base } = record;
      entries.push("raw/" + file);
      if (kind === "script") continue;
      const raw = await fs.readFile(path.join(directory, kind === "page" ? "dom" : "raw", file));
      const output =
        kind === "page"
          ? snapshot(raw.toString("utf8"), base, file, pages, assets, libraries)
          : kind === "css"
            ? cssSnapshot(raw.toString("utf8"), record.source, file, assets, libraries)
            : raw;
      await save("site", file, output);
      entries.push("site/" + file);
    }
    const manifest = {
      format: "ismd5-website-crawl-chromium-v1",
      engine: "chromium",
      captureMode: "static_snapshot",
      complete: !cancelled && !incomplete,
      stopCode: cancelled ? "cancelled" : stopCode,
      limits: { ...limits, bytes: config.maxBytes, requests: maxRequests, disk: maxDisk },
      ...broker.totals,
      api,
      omitted,
      issues,
      files: files.map(({ base, source, ...record }) => record)
    };
    await save("", "manifest.json", JSON.stringify(manifest, null, 2));
    entries.push("manifest.json");
    await fs.rm(path.join(directory, "dom"), { recursive: true, force: true });
    const zip = new libraries.yazl.ZipFile();
    for (const entry of entries) zip.addFile(path.join(directory, entry), entry);
    const zipLimit = new Transform({
      transform(chunk, _encoding, callback) {
        size += chunk.length;
        callback(size > maxDisk ? reason("disk_limit") : null, chunk);
      }
    });
    const temporary = path.join(directory, "website.zip.tmp");
    const writing = pipeline(zip.outputStream, zipLimit, createWriteStream(temporary, { mode: 0o600 }), {
      signal: packageDeadline
    });
    zip.end();
    await writing;
    if (!cancelled && !signal.aborted) await check();
    if (signal.aborted && (!cancelled || signal.reason?.code !== "cancelled")) throw signal.reason;
    await fs.rename(temporary, path.join(directory, "website.zip"));
    return {
      ...stats(),
      phase: "",
      stopCode: cancelled ? "cancelled" : stopCode,
      archive: true,
      status: cancelled ? "cancelled" : incomplete ? "partial" : "completed"
    };
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    if (error.code === "cancelled") return { ...stats(), phase: "", status: "cancelled", stopCode: "cancelled" };
    if (error.code === "disk_limit" || packageDeadline.aborted)
      return {
        ...stats(),
        phase: "",
        status: "failed",
        stopCode: packageDeadline.aborted ? "time_limit" : "disk_limit"
      };
    throw error;
  }
}

module.exports = { crawlChromium, limitFor };
