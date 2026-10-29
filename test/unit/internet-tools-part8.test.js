const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const ids = ["meta-checker", "robots-sitemap", "technology-detector", "user-agent-parser"];

class AppError extends Error {
  constructor(statusCode, i18nKey) {
    super(i18nKey);
    this.statusCode = statusCode;
    this.i18nKey = i18nKey;
  }
}

const service = require("../../examples/addons/_shared/services/web-inspector")({
  services: { AppError }
});

test("Internet tools Part 8 addon packages are installable and self-contained", async () => {
  for (const id of ids) {
    assert.equal(example.has(id), true);
    const parsed = await pkg.inspect(await example(id));
    assert.equal(parsed.manifest.id, id);
    assert.ok(require("semver").gte(parsed.manifest.version, "1.0.0"));
    assert.equal(require("semver").satisfies(require("../../package.json").version, parsed.manifest.core), true);
    assert.deepEqual(parsed.manifest.permissions, []);
    assert.ok(parsed.files.has("assets/web-inspector-tools.js"));
  }

  for (const id of ["meta-checker", "robots-sitemap", "technology-detector"]) {
    const parsed = await pkg.inspect(await example(id));
    assert.equal(parsed.manifest.native.routes[0].prefix, "/api/addons/internet-tools/" + id);
    assert.ok(parsed.files.has("host.js"));
    assert.ok(parsed.files.has("services/web-inspector.js"));
  }

  const userAgent = await pkg.inspect(await example("user-agent-parser"));
  assert.equal(userAgent.manifest.native, undefined);
});

test("Meta parser extracts SEO and social fields without executing page scripts", () => {
  const html = `<!doctype html><html lang="vi"><head>
    <meta charset="utf-8">
    <title>Example &amp; Site</title>
    <meta name="description" content="Mô tả trang">
    <meta name="robots" content="index,follow">
    <meta property="og:title" content="OG title">
    <meta property="og:image" content="/cover.jpg">
    <meta name="twitter:card" content="summary_large_image">
    <link rel="canonical" href="/canonical">
    <link rel="icon" href="/favicon.ico">
    <script>globalThis.__must_not_run = true</script>
  </head><body></body></html>`;
  const data = service.htmlMetadata(html, "https://example.com/page");

  assert.equal(data.title, "Example & Site");
  assert.equal(data.description, "Mô tả trang");
  assert.equal(data.language, "vi");
  assert.equal(data.charset, "utf-8");
  assert.equal(data.canonical, "https://example.com/canonical");
  assert.equal(data.favicon, "https://example.com/favicon.ico");
  assert.equal(data.openGraph.title, "OG title");
  assert.equal(data.openGraph.image, "https://example.com/cover.jpg");
  assert.equal(data.twitter.card, "summary_large_image");
  assert.equal(globalThis.__must_not_run, undefined);
});

test("Robots and sitemap parsers keep bounded crawler and URL summaries", () => {
  const robots = service.parseRobots(`
User-agent: *
Disallow: /admin
Allow: /admin/help
Sitemap: https://example.com/sitemap.xml

User-agent: Googlebot
Crawl-delay: 5
`);
  assert.equal(robots.groups.length, 2);
  assert.deepEqual(robots.groups[0].agents, ["*"]);
  assert.ok(robots.groups[0].rules.some(rule => rule.directive === "disallow" && rule.value === "/admin"));
  assert.deepEqual(robots.sitemaps, ["https://example.com/sitemap.xml"]);

  const sitemap = service.parseSitemapXml(
    '<?xml version="1.0"?><urlset><url><loc>https://example.com/a</loc></url><url><loc>https://example.com/b</loc></url></urlset>'
  );
  assert.equal(sitemap.kind, "urlset");
  assert.equal(sitemap.urlCount, 2);
  assert.deepEqual(sitemap.locations, ["https://example.com/a", "https://example.com/b"]);
});

test("Technology detector reports evidence rather than claiming certainty", () => {
  const html = `
    <meta name="generator" content="WordPress 6">
    <link rel="stylesheet" href="/wp-content/theme.css">
    <script src="/_next/static/app.js"></script>
    <script src="/bootstrap.bundle.min.js"></script>
  `;
  const items = service.detectTechnologies(html, {
    server: "cloudflare",
    "cf-ray": "abc",
    "x-powered-by": "Express"
  });

  for (const name of ["Cloudflare", "Express", "WordPress", "Next.js", "Bootstrap"])
    assert.ok(
      items.some(item => item.name === name),
      name
    );
  assert.ok(items.every(item => ["high", "medium", "low"].includes(item.confidence)));
  assert.ok(items.every(item => item.evidence));
});

test("Web inspection transport blocks private networks and revalidates redirects", () => {
  const source = read("examples/addons/_shared/services/web-inspector.js");
  assert.match(source, /internet_tools\.private_target/);
  assert.match(source, /localhost/);
  assert.match(source, /192 && b === 168/);
  assert.match(source, /resolvePublicHost\(parsed\.hostname\)/);
  assert.match(source, /safeUrl\(new URL\(location, current\)\.toString\(\)\)/);
  assert.equal(
    JSON.parse(read("examples/addons/meta-checker/addon.json")).limits.find(item => item.key === "htmlBytes").default,
    1048576
  );
  assert.match(source, /request\.setTimeout\(TIMEOUT_MS/);
  assert.doesNotMatch(source, /child_process|\.execFile\(|\.spawn\(/);
});

test("Part 8 shared browser bundle parses and User-Agent parsing stays client-side", () => {
  const ui = read("examples/addons/_shared/assets/web-inspector-tools.js");
  assert.doesNotThrow(() => new Function(ui));

  for (const id of ids) assert.match(ui, new RegExp(id));
  assert.match(ui, /navigator\.userAgent/);
  assert.match(ui, /Android WebView/);
  assert.match(ui, /Samsung Internet/);
  assert.match(ui, /Windows 10\/11/);
  assert.match(ui, /App\.actionMenu/);
  assert.match(ui, /App\.toast/);
  assert.match(ui, /btn btn-sm btn-primary/);

  const userAgentSection = ui.slice(ui.indexOf("function setupUserAgent"));
  assert.doesNotMatch(userAgentSection, /App\.request/);
});

test("Part 8 native host exposes only authenticated addon APIs", () => {
  const host = read("examples/addons/_shared/native/web-inspector-host.js");
  assert.match(host, /api\.use\(auth/);
  assert.match(host, /rateLimit/);
  assert.match(host, /service\.metaCheck/);
  assert.match(host, /service\.robotsSitemap/);
  assert.match(host, /service\.technologyDetect/);
  assert.doesNotMatch(host, /publicPages/);
});

test("Part 8 loaders use revisioned addon-private assets", () => {
  for (const id of ids) {
    const loader = read("examples/addons/" + id + "/ui.js");
    assert.match(loader, /AddonBundleRevisions/);
    assert.match(loader, new RegExp("/api/addons/" + id + "/assets/assets/web-inspector-tools\\.js"));
  }
});
