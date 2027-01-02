"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const sharp = require("sharp");
const puppeteer = require("puppeteer-core");
const AppError = require("./appError");
const origin = "https://studio.invalid";
const root = path.resolve(__dirname, "../public");
const height = 900,
  limit = 2400;
const types = {
  css: "text/css",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  ico: "image/x-icon"
};
const csp =
  "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; frame-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-same-origin";
let running = false;
// Every request is either fulfilled here from static distribution files or
// rejected. No outbound HTTP, application session, redirects or live pages.
async function asset(url, budget) {
  const target = new URL(url);
  if (target.origin !== origin || !/^\/(?:css|fonts|media|plugins\/global)\/[a-zA-Z0-9_./-]+$/.test(target.pathname))
    return null;
  const ext = path.extname(target.pathname).slice(1).toLowerCase();
  if (!Object.hasOwn(types, ext)) return null;
  const file = path.join(root, target.pathname);
  if (!file.startsWith(root + path.sep) || (await fs.realpath(file)) !== file) return null;
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 6 * 1024 * 1024 || stat.size > budget.remaining) return null;
  budget.remaining -= stat.size;
  return {
    contentType: types[ext],
    body: await fs.readFile(file),
    headers: { "access-control-allow-origin": origin, "content-security-policy": csp }
  };
}
async function inspect(slugs) {
  const issues = { links: 0, unchecked: 0, images: 0, contrast: 0, overflow: 0, skipped: 0 };
  const images = Array.from(document.images);
  images.slice(0, 150).forEach(img => (img.loading = "eager"));
  const ready = await Promise.race([
    Promise.all([document.fonts.ready, ...images.slice(0, 150).map(img => img.decode().catch(() => {}))]).then(
      () => true
    ),
    new Promise(resolve => setTimeout(() => resolve(false), 2500))
  ]);
  issues.images = images.filter(item => !item.complete || !item.naturalWidth).length;
  const links = document.querySelectorAll("a[href]");
  for (const item of Array.from(links).slice(0, 400)) {
    const raw = item.getAttribute("href");
    if (!raw) {
      issues.links++;
      continue;
    }
    try {
      const url = new URL(raw, location.href);
      if (url.origin !== location.origin) continue;
      if (url.hash && url.pathname === location.pathname) {
        if (!document.getElementById(decodeURIComponent(url.hash.slice(1)))) issues.links++;
      } else if (url.pathname.startsWith("/p/")) {
        if (!slugs.includes(url.pathname.slice(3))) issues.links++;
      } else if (url.pathname !== "/") issues.unchecked++;
    } catch {
      issues.links++;
    }
  }
  const luminance = color => {
    const match = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(color);
    if (!match) return null;
    return match
      .slice(1)
      .map(value => Number(value) / 255)
      .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  };
  const nodes = document.querySelectorAll("body *");
  for (let i = 0; i < Math.min(nodes.length, 1500); i++) {
    const node = nodes[i],
      rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height || ![...node.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))
      continue;
    const style = getComputedStyle(node);
    if (style.visibility !== "visible") continue;
    const front = luminance(style.color);
    let bg = 1;
    for (let parent = node; parent; parent = parent.parentElement) {
      const css = getComputedStyle(parent);
      if (css.backgroundImage !== "none" || css.opacity !== "1") {
        bg = null;
        break;
      }
      if (css.backgroundColor === "rgba(0, 0, 0, 0)") continue;
      bg = luminance(css.backgroundColor);
      break;
    }
    if (front === null || bg === null) {
      issues.skipped++;
      continue;
    }
    const large = parseFloat(style.fontSize) >= (parseInt(style.fontWeight, 10) >= 700 ? 18.67 : 24);
    if ((Math.max(front, bg) + 0.05) / (Math.min(front, bg) + 0.05) < (large ? 3 : 4.5)) issues.contrast++;
  }
  issues.overflow = Math.max(0, document.documentElement.scrollWidth - innerWidth);
  const complete =
    ready &&
    images.length <= 150 &&
    links.length <= 400 &&
    nodes.length <= 1500 &&
    !issues.images &&
    !issues.unchecked &&
    !issues.skipped;
  return { issues, complete, fullHeight: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight) };
}
async function capture(browser, html, settings, slugs) {
  const page = await browser.newPage();
  try {
    const budget = { remaining: 20 * 1024 * 1024 };
    let count = 0,
      blocked = 0,
      loaded = false;
    const url = origin + (settings.slot === "contact" ? "/contact" : settings.slug ? "/p/" + settings.slug : "/");
    await page.setViewport({ width: settings.width, height, deviceScaleFactor: 1 });
    await page.setJavaScriptEnabled(false);
    await page.setCacheEnabled(false);
    await page.setBypassServiceWorker(true);
    await page.emulateMediaFeatures([
      { name: "prefers-reduced-motion", value: "reduce" },
      { name: "prefers-color-scheme", value: settings.theme }
    ]);
    await page.setRequestInterception(true);
    page.on("request", async req => {
      try {
        if (!loaded && req.isNavigationRequest() && req.url() === url && req.frame() === page.mainFrame()) {
          loaded = true;
          return await req.respond({
            contentType: "text/html; charset=utf-8",
            headers: { "content-security-policy": csp },
            body: html
          });
        }
        // Chrome asks for a tab icon even when no link was provided. It has no pixels on the page.
        if (req.url() === origin + "/favicon.ico") return await req.respond({ status: 204 });
        const entry = ++count <= 250 && !req.isNavigationRequest() ? await asset(req.url(), budget) : null;
        if (entry) return await req.respond(entry);
      } catch {}
      blocked++;
      if (!req.isInterceptResolutionHandled()) await req.abort().catch(() => {});
    });
    await page.setOfflineMode(true);
    const start = performance.now();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 9000 });
    if (!loaded || page.url() !== url) throw new Error("No isolated preview");
    await page.addStyleTag({
      content:
        "*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important;scroll-behavior:auto!important}"
    });
    const info = await page.evaluate(inspect, slugs);
    const ms = Math.round(performance.now() - start);
    const captured = Math.min(limit, Math.max(height, info.fullHeight));
    const png = await page.screenshot({
      type: "png",
      clip: { x: 0, y: 0, width: settings.width, height: captured },
      captureBeyondViewport: true
    });
    return { ...info, ms, captured, png, blocked, complete: info.complete && !blocked && info.fullHeight <= limit };
  } finally {
    await page.close().catch(() => {});
  }
}
async function difference(images, width) {
  const h = Math.max(...images.map(item => item.captured)),
    raw = { width, height: h, channels: 3 };
  const [a, b] = await Promise.all(
    images.map(item =>
      sharp(item.png)
        .flatten({ background: "#fff" })
        .removeAlpha()
        .extend({ bottom: h - item.captured, top: 0, left: 0, right: 0, background: "#fff" })
        .raw()
        .toBuffer()
    )
  );
  const marked = Buffer.from(b),
    tiles = new Set(),
    size = 32;
  let changedPixels = 0;
  for (let i = 0; i < a.length; i += 3) {
    if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) < 12) continue;
    changedPixels++;
    const pixel = i / 3,
      x = pixel % width,
      y = Math.floor(pixel / width);
    tiles.add(Math.floor(y / size) * width + Math.floor(x / size));
  }
  for (const tile of tiles) {
    const left = (tile % width) * size,
      top = Math.floor(tile / width) * size;
    for (let y = top; y < Math.min(h, top + size); y++)
      for (let x = left; x < Math.min(width, left + size); x++) {
        const i = (y * width + x) * 3,
          weight = x === left || x === left + size - 1 || y === top || y === top + size - 1 ? 0.88 : 0.2;
        marked[i] = marked[i] * (1 - weight) + weight * 240;
        marked[i + 1] *= 1 - weight;
        marked[i + 2] = marked[i + 2] * (1 - weight) + weight * 94;
      }
  }
  const thumbnail = async buffer =>
    "data:image/webp;base64," +
    (
      await sharp(buffer, { raw })
        .resize({ width: Math.min(width, 720) })
        .webp({ quality: 78 })
        .toBuffer()
    ).toString("base64");
  const describe = async ({ png, ...info }, bytes) => ({
    ...info,
    hash: crypto.createHash("sha256").update(bytes).digest("hex"),
    image: await thumbnail(bytes)
  });
  return {
    published: await describe(images[0], a),
    draft: await describe(images[1], b),
    marked: await thumbnail(marked),
    changedPixels,
    regions: tiles.size,
    height: h,
    complete: images.every(item => item.complete)
  };
}
async function compare(html, settings, slugs) {
  if (running) throw new AppError(429, "studio_pro.visual_busy");
  if (process.env.STUDIO_VISUAL_DISABLED === "1") throw new AppError(503, "studio_pro.visual_unavailable");
  if (!Number.isInteger(settings.width) || settings.width < 320 || settings.width > 1440)
    throw new AppError(400, "layout.invalid");
  if (html.some(item => Buffer.byteLength(item) > 4 * 1024 * 1024))
    return { ...settings, complete: false, unavailable: true };
  running = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);
  let browser;
  try {
    const args = [
      "--disable-dev-shm-usage",
      "--disable-background-networking",
      "--no-first-run",
      "--disable-extensions",
      "--host-resolver-rules=MAP * ~NOTFOUND"
    ];
    if (process.env.NODE_ENV === "test") args.push("--no-sandbox");
    browser = await puppeteer.launch({
      headless: true,
      pipe: true,
      signal: controller.signal,
      timeout: 10000,
      protocolTimeout: 12000,
      env: { PATH: process.env.PATH, LANG: "C.UTF-8", TZ: "UTC", HOME: process.env.HOME },
      executablePath:
        process.env.PASSKEY_BROWSER_BIN || process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium-browser",
      args
    });
    const baseline = await capture(browser, html[0], settings, slugs[0]);
    const candidate = await capture(browser, html[1], settings, slugs[1]);
    return { ...settings, ...(await difference([baseline, candidate], settings.width)) };
  } finally {
    clearTimeout(timer);
    await browser?.close().catch(() => controller.abort());
    running = false;
  }
}
async function run(input) {
  const { revision, width, lang, theme, viewer, slug } = input || {};
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Number.isInteger(width) ||
    width < 320 ||
    width > 1440 ||
    !["vi", "en"].includes(lang) ||
    !["light", "dark"].includes(theme) ||
    !["member", "guest"].includes(viewer) ||
    typeof slug !== "string" ||
    slug.length > 160 ||
    (slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
  )
    throw new AppError(400, "layout.invalid");
  if (running) throw new AppError(429, "studio_pro.visual_busy");
  if (process.env.STUDIO_VISUAL_DISABLED === "1") return { revision, unavailable: true, complete: false };
  const layout = require("./siteLayout"),
    preview = require("./studioPreview");
  const state = await layout.get();
  if (state.revision !== revision) throw new AppError(409, "layout.conflict");
  const settings = {
    revision,
    width,
    lang,
    theme,
    viewer,
    slug,
    ...(input.slot === "contact" ? { slot: "contact", slug: "" } : {})
  };
  const pair = [state.published, state.draft];
  const html = await Promise.all(pair.map(draft => preview.render({ ...settings, draft, visual: true })));
  const slugs = pair.map(project => (project.pages || []).filter(page => page.enabled).map(page => page.slug));
  const result = await compare(html, settings, slugs);
  const head = await require("../models/SiteLayout").findById("site").select("revision").lean();
  if ((head?.revision || 0) !== revision) throw new AppError(409, "layout.conflict");
  return result;
}
module.exports = { compare, run };
