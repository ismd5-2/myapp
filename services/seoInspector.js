const http = require("node:http"),
  https = require("node:https");
const safeHttp = require("./cronHttp");
const rendering = require("./seoRendering");
const validation = require("./seoValidation");
const AppError = require("./appError");
async function fetchPublic(path) {
  if (!["/robots.txt", "/sitemap.xml"].includes(path)) validation.path(path);
  const target = safeHttp.validateUrl(rendering.origin() + path);
  return new Promise((resolve, reject) => {
    const req = (target.protocol === "https:" ? https : http).request(
      target,
      {
        method: "GET",
        lookup: safeHttp.publicLookup,
        headers: { "User-Agent": "SiteSeoBot/1.0", "Accept-Encoding": "identity" }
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
  return { path, ...analyze(result.html, result.headers, result.status) };
}
async function availability(config) {
  if (!config.enabled) return;
  const paths = [...new Set(["/", ...config.pages.map(p => p.path), ...config.redirects.map(r => r.to)])].filter(
    p => !config.redirects.some(r => r.from === p)
  );
  let expired = false,
    timer;
  const checks = async () => {
    for (let i = 0; i < paths.length; i += 5) {
      if (expired) throw new AppError(504, "seo_manager.check_failed");
      await Promise.all(
        paths.slice(i, i + 5).map(async path => {
          const result = await module.exports.fetchPublic(path);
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
module.exports = { fetchPublic, analyze, inspect, availability, diagnostics };
