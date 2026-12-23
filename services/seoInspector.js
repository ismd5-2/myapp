const http = require("node:http"),
  https = require("node:https");
const safeHttp = require("./cronHttp");
const rendering = require("./seoRendering");
const validation = require("./seoValidation");
const AppError = require("./appError");
const { createHmac, timingSafeEqual } = require("node:crypto");

const DRAFT_PROBE_HEADER = "X-Site-SEO-Draft-Probe";
const DRAFT_PROBE_TTL = 15000;
const draftProbeSignature = (path, expires) =>
  createHmac("sha256", process.env.JWT_SECRET)
    .update(JSON.stringify(["seo-draft-probe", path, expires]))
    .digest();

function draftProbeHeaders(path) {
  if (!process.env.JWT_SECRET) throw new AppError(503, "seo_manager.check_failed");
  const expires = Date.now() + DRAFT_PROBE_TTL;
  return {
    [DRAFT_PROBE_HEADER]: expires + "." + draftProbeSignature(path, expires).toString("base64url"),
    "Cache-Control": "no-cache, no-store"
  };
}

function isDraftProbe(header, path) {
  const match = /^([0-9]{13})\.([A-Za-z0-9_-]{43})$/.exec(header || "");
  if (!match || !process.env.JWT_SECRET) return false;
  const expires = Number(match[1]),
    now = Date.now();
  if (expires < now || expires > now + DRAFT_PROBE_TTL) return false;
  return timingSafeEqual(Buffer.from(match[2], "base64url"), draftProbeSignature(path, expires));
}

async function fetchPublic(path, { redirectTarget = false, draftProbe = false } = {}) {
  if (!["/robots.txt", "/sitemap.xml", "/api/system/ready"].includes(path)) validation.path(path, { redirectTarget });
  const target = safeHttp.validateUrl(rendering.origin() + path);
  return new Promise((resolve, reject) => {
    const req = (target.protocol === "https:" ? https : http).request(
      target,
      {
        method: "GET",
        lookup: safeHttp.publicLookup,
        headers: {
          "User-Agent": "SiteSeoBot/1.0",
          "Accept-Encoding": "identity",
          ...(draftProbe ? draftProbeHeaders(path) : {})
        }
      },
      res => {
        let size = 0;
        const chunks = [];
        res.on("data", c => {
          size += c.length;
          if (size > 1024 * 1024) req.destroy(new AppError(413, "seo_manager.too_large"));
          else chunks.push(c);
        });
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, html: Buffer.concat(chunks).toString("utf8") })
        );
        res.on("error", reject);
      }
    );
    const timer = setTimeout(() => req.destroy(new AppError(504, "seo_manager.check_failed")), 8000);
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
    req.end();
  });
}
function analyze(html, headers = {}, status = 200) {
  const m = rendering.readHtml(html);
  const body = String(html).replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "");
  const h1 = (body.match(/<h1\b/gi) || []).length;
  const imgs = [...body.matchAll(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)];
  const missingAlt = imgs.filter(x => !Object.hasOwn(rendering.attributes(x[0]), "alt")).length;
  const canonical = m.canonical || /<([^>]+)>;\s*rel="?canonical"?/i.exec(headers.link || "")?.[1] || "";
  const robots = [headers["x-robots-tag"] || "", m.robots].join(", ");
  const checks = [
    { code: "http", pass: status === 200, value: status },
    { code: "title", pass: m.title.length >= 10 && m.title.length <= 70, value: m.title.length },
    {
      code: "description",
      pass: m.description.length >= 50 && m.description.length <= 170,
      value: m.description.length
    },
    { code: "canonical", pass: !!canonical, value: canonical },
    { code: "index", pass: !/(?:noindex|none)/i.test(robots), value: robots },
    { code: "h1", pass: h1 === 1, value: h1 },
    { code: "alt", pass: missingAlt === 0, value: missingAlt },
    {
      code: "og",
      pass: !!m.meta["og:title"] && !!m.meta["og:description"] && !!m.meta["og:url"],
      value: !!m.meta["og:image"]
    },
    {
      code: "twitter",
      pass: !!m.meta["twitter:card"] && !!m.meta["twitter:title"],
      value: m.meta["twitter:card"] || ""
    },
    { code: "lang", pass: /<html\b[^>]*\blang\s*=\s*["'][^"']+["']/i.test(html), value: "" },
    { code: "schema", pass: /<script\b[^>]*type=["']application\/ld\+json["']/i.test(html), value: "" }
  ];
  return {
    score: Math.round((checks.filter(x => x.pass).length / checks.length) * 100),
    checks,
    metadata: { ...m, canonical, robots },
    imageCount: imgs.length,
    h1,
    checkedAt: new Date()
  };
}
async function inspect(path) {
  const result = await module.exports.fetchPublic(path);
  const location = result.status >= 300 && result.status < 400 ? result.headers.location : undefined;
  return {
    path,
    status: result.status,
    ...(typeof location === "string" ? { location: location.slice(0, 1000) } : {}),
    ...analyze(result.html, result.headers, result.status)
  };
}
async function availability(config) {
  if (!config.enabled) return;
  // External destinations are served as configured. Publication only probes local URLs.
  const destinations = new Set(config.redirects.map(rule => rule.to).filter(path => path.startsWith("/")));
  const sources = new Set(config.redirects.map(rule => rule.from));
  const paths = [...new Set(["/", ...config.pages.map(page => page.path), ...destinations])].filter(
    path => !sources.has(path)
  );
  let expired = false,
    timer;
  const checks = async () => {
    for (let i = 0; i < paths.length; i += 5) {
      if (expired) throw new AppError(504, "seo_manager.check_failed");
      await Promise.all(
        paths.slice(i, i + 5).map(async path => {
          const result = await module.exports.fetchPublic(path, {
            redirectTarget: destinations.has(path),
            draftProbe: true
          });
          if (
            result.status !== 200 ||
            !/^text\/html\b/i.test(result.headers["content-type"] || "") ||
            !/<!doctype html|<html\b/i.test(result.html)
          )
            throw new AppError(400, "seo_manager.page_not_public");
        })
      );
    }
  };
  try {
    await Promise.race([
      checks(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          reject(new AppError(504, "seo_manager.check_failed"));
        }, 20000);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function diagnostics() {
  const items = await Promise.all(
    ["/robots.txt", "/sitemap.xml"].map(async path => {
      const r = await module.exports.fetchPublic(path);
      const valid =
        r.status === 200 &&
        (path === "/robots.txt"
          ? /^User-agent:/im.test(r.html) && r.html.includes("Sitemap: " + rendering.origin() + "/sitemap.xml")
          : /<urlset\b/.test(r.html) && /http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9/.test(r.html));
      return { path, status: r.status, valid };
    })
  );
  return { items, checkedAt: new Date() };
}
const AUDIT_SIZE = 8;
function canonicalUrl(value, base) {
  try {
    return value ? new URL(value, base).href : "";
  } catch {
    return "";
  }
}

// Only follow the same public paths as the existing SEO inspector. Never follow redirects or carry credentials.
function internalPaths(html, base) {
  const paths = new Set();
  const { Parser } = require("htmlparser2");
  const root = new URL(base);
  const parser = new Parser({
    onopentag(name, attrs) {
      if (
        paths.size >= 12 ||
        name !== "a" ||
        !attrs.href ||
        attrs.href.length > 500 ||
        attrs.href.startsWith("#") ||
        Object.hasOwn(attrs, "download")
      )
        return;
      try {
        const target = new URL(attrs.href, root);
        if (
          target.origin !== root.origin ||
          target.search ||
          target.username ||
          target.password ||
          target.pathname === root.pathname
        )
          return;
        const path = validation.path(target.pathname);
        if (/^\/(?:auth|logout|login|register|account|admin|api|setup|install)(?:\/|$)/i.test(decodeURIComponent(path)))
          return;
        paths.add(path);
      } catch {
        /* Unsupported schemes and private routes are outside this audit. */
      }
    }
  });
  parser.end(html);
  return [...paths];
}
async function checkLinks(configuration, input) {
  const path = validation.path(input);
  if (path !== "/" && !configuration.pages.some(p => p.path === path)) throw new AppError(400, "errors.validation");
  const source = await module.exports.fetchPublic(path);
  if (source.status !== 200 || !/^text\/html\b/i.test(source.headers["content-type"] || ""))
    throw new AppError(400, "seo_manager.check_failed");
  const paths = internalPaths(source.html, rendering.origin() + path),
    results = [];
  for (let i = 0; i < paths.length; i += 4)
    results.push(
      ...(await Promise.all(
        paths.slice(i, i + 4).map(async target => {
          try {
            const { status } = await module.exports.fetchPublic(target);
            return {
              path: target,
              status,
              state:
                status === 404 || status === 410 || status >= 500
                  ? "broken"
                  : status >= 200 && status < 300
                    ? "ok"
                    : "unknown"
            };
          } catch {
            return { path: target, status: null, state: "unknown" };
          }
        })
      ))
    );
  return results;
}
async function auditPages(configuration, offset = 0) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000) throw new AppError(400, "errors.validation");
  const origin = rendering.origin();
  if (!origin) throw new AppError(503, "seo_manager.check_failed");
  const pages = new Map(configuration.pages.map(page => [page.path, page]));
  if (!pages.has("/")) pages.set("/", { path: "/" });
  const redirects = new Map(configuration.redirects.map(rule => [rule.from, rule]));
  for (const path of redirects.keys()) if (!pages.has(path)) pages.set(path, { path });
  const paths = [...pages.keys()].sort();
  const rows = await Promise.all(
    paths.slice(offset, offset + AUDIT_SIZE).map(async path => {
      try {
        const r = await module.exports.fetchPublic(path);
        const checks = [];
        const fail = key => checks.push(key);
        const redirect = configuration.enabled ? redirects.get(path) : undefined;
        if (redirect) {
          if (
            r.status !== redirect.status ||
            canonicalUrl(r.headers.location, origin) !== canonicalUrl(redirect.to, origin)
          )
            fail("redirect");
        } else if (r.status !== 200 || !/^text\/html\b/i.test(r.headers["content-type"] || "")) {
          fail("http");
        } else {
          const { metadata, score } = analyze(r.html, r.headers, r.status);
          const page = pages.get(path);
          const expected = rendering.resolve(configuration, path);
          if (!metadata.title.trim()) fail("title");
          if (!metadata.description.trim()) fail("description");
          if (
            canonicalUrl(metadata.canonical, origin) !==
            (configuration.enabled ? expected.canonical : canonicalUrl(path, origin))
          )
            fail("canonical");
          if ((!configuration.enabled || expected.index) && /\b(?:noindex|none)\b/i.test(metadata.robots))
            fail("index");
          if (configuration.enabled && page.alternates?.length) {
            const alternatives = new Map(
              [...r.html.matchAll(/<link\b[^>]*>/gi)]
                .map(tag => rendering.attributes(tag[0]))
                .filter(link => link.rel === "alternate" && link.hreflang)
                .map(link => [link.hreflang, canonicalUrl(link.href, origin)])
            );
            if (expected.alternates.some(link => alternatives.get(link.lang) !== link.url)) fail("alternates");
          }
          for (const script of r.html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
            if (rendering.attributes("<script " + script[1] + ">").type !== "application/ld+json") continue;
            try {
              JSON.parse(script[2]);
            } catch {
              fail("schema");
              break;
            }
          }
          return {
            path,
            status: r.status,
            checks,
            score,
            title: metadata.title.slice(0, 200),
            description: metadata.description.slice(0, 500)
          };
        }
        return { path, status: r.status, checks };
      } catch {
        return { path, status: null, checks: ["unavailable"] };
      }
    })
  );
  for (const field of ["title", "description"]) {
    const matches = new Map();
    for (const row of rows) {
      const value = row[field]?.trim().toLowerCase();
      if (value) matches.set(value, (matches.get(value) || 0) + 1);
    }
    for (const row of rows)
      if ((matches.get(row[field]?.trim().toLowerCase()) || 0) > 1) row.checks.push("duplicate_" + field);
  }
  return {
    rows,
    total: paths.length,
    next: offset + AUDIT_SIZE < paths.length ? offset + AUDIT_SIZE : null,
    checkedAt: new Date(),
    sha: require("./releaseIdentity").current().releaseSha
  };
}

module.exports = {
  internalPaths,
  checkLinks,
  fetchPublic,
  analyze,
  inspect,
  availability,
  diagnostics,
  auditPages,
  DRAFT_PROBE_HEADER,
  draftProbeHeaders,
  isDraftProbe
};
