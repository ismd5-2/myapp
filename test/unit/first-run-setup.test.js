const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

// These patterns match fixed recovery paths, coordinator identity and production
// profile validation in the files that implement those protocols.
function maskProtocolIdentifiers(file, source) {
  const paths = {
    "services/mcp/chatWebhook.js": /"X-QuangIT-(?:Event-Id|Timestamp|Signature)"(?=: )/g,
    "services/brand.js": /\^quangit\$\/i\.test\(value\.trim\(\)\)/g,
    "services/backup.js": /(["'])\/run\/quangit-recovery\/(?:input|checkpoint)\1/g,
    "services/backupControl.js": /(["'])\/run\/quangit-recovery\/request\.json\1/g,
    "services/ciCoordinator.js": /^const LEGACY_SNAPSHOT_SOURCE = "quangit-ci-coordinator";$/m,
    "services/mcp/apps.js": /^const uiRoot = "ui:\/\/quangit\/";$/m,
    "services/systemUpdates.js": /(?:\(\?:ISMD5\|QUANGIT\)|QUANGIT)_PROD_(?:\(\?:PUBLIC_\)\?)?\[A-F0-9\]\{16\}_/g,
    "routers/adminUpdates.js": /(?:\(\?:ISMD5\|QUANGIT\)|QUANGIT)_PROD_(?:\(\?:PUBLIC_\)\?)?\[A-F0-9\]\{16\}_/g
  };
  return paths[file] ? source.replace(paths[file], '""') : source;
}

test("branding scan exempts only fixed protocol identifiers in their owner files", () => {
  for (const [file, value] of [
    ["services/mcp/chatWebhook.js", '"X-QuangIT-Signature": signature'],
    ["services/backup.js", '"/run/quangit-recovery/input"'],
    ["services/backup.js", "'/run/quangit-recovery/checkpoint'"],
    ["services/backupControl.js", '"/run/quangit-recovery/request.json"'],
    ["services/ciCoordinator.js", 'const LEGACY_SNAPSHOT_SOURCE = "quangit-ci-coordinator";'],
    ["services/mcp/apps.js", 'const uiRoot = "ui://quangit/";'],
    ["services/systemUpdates.js", "/^QUANGIT_PROD_[A-F0-9]{16}_$/"],
    ["services/systemUpdates.js", "/^QUANGIT_PROD_(?:PUBLIC_)?[A-F0-9]{16}_$/"],
    ["routers/adminUpdates.js", "/^QUANGIT_PROD_(?:PUBLIC_)?[A-F0-9]{16}_$/"]
  ])
    assert.doesNotMatch(maskProtocolIdentifiers(file, value), /quangit/i);
  for (const [file, value] of [
    ["views/themes/default/content.ejs", '"/run/quangit-recovery/input"'],
    ["services/backupControl.js", '"/run/quangit-recovery/input"'],
    ["services/backup.js", '"/run/quangit-recovery/request.json"'],
    ["services/backup.js", '"/run/quangit-recovery/input/extra"'],
    ["services/backup.js", '"Please use /run/quangit-recovery/input"'],
    ["services/zaloBot/webhook.js", '"X-QuangIT-Signature": signature'],
    ["services/mcp/chatWebhook.js", '"X-QuangIT-Other": value'],
    ["services/mcp/chatWebhook.js", '"QuangIT"'],
    ["services/backup.js", '"QuangIT"'],
    ["services/ciCoordinator.js", 'node("span", "quangit-ci-coordinator");'],
    ["services/mcp/apps.js", "<title>QuangIT</title>"],
    ["services/mcp/appView.js", 'const uiRoot = "ui://quangit/";'],
    ["views/themes/default/content.ejs", 'const LEGACY_SNAPSHOT_SOURCE = "quangit-ci-coordinator";'],
    ["services/systemUpdates.js", '"QuangIT production credentials"'],
    ["services/systemUpdates.js", "/^QUANGIT_PROD_[A-F0-9]{12}_$/"],
    ["routers/pages.js", "/^QUANGIT_PROD_(?:PUBLIC_)?[A-F0-9]{16}_$/"]
  ])
    assert.match(maskProtocolIdentifiers(file, value), /quangit/i);
});

test("runtime branding comes from APP_NAME", () => {
  const view = read("services/view.js");
  const pages = read("routers/pages.js");
  const auth = read("services/auth.js");
  assert.match(view, /process\.env\.APP_NAME/);
  assert.match(pages, /process\.env\.APP_NAME/);
  assert.match(auth, /process\.env\.APP_NAME/);
  assert.doesNotMatch(view + pages + auth, /["\x27]QuangIT["\x27]/i);
});

test("fresh install has a locked first-run setup flow", () => {
  const setup = read("services/setup.js");
  const router = read("routers/setup.js");
  const guard = read("middleware/setupGuard.js");
  const page = read("views/themes/default/setup/content.ejs");
  assert.match(setup, /role: "admin"/);
  assert.match(setup, /setup_completed/);
  assert.match(router, /post\("\/api\/setup"/);
  assert.match(guard, /redirect\(302, "\/setup"\)/);
  assert.match(page, /data-setup-form/);
  assert.match(page, /appName/);
});

test("application runtime contains no hard-coded legacy brand", () => {
  const roots = [
    "app.js",
    "server.js",
    "docker-compose.yml",
    "services",
    "routers",
    "middleware",
    "models",
    "views",
    "public/js"
  ];
  const extensions = new Set([".js", ".ejs", ".json", ".yml", ".yaml"]);
  const files = [];
  const walk = target => {
    const full = path.join(root, target);
    const stat = fs.statSync(full);
    if (stat.isFile()) {
      files.push(full);
      return;
    }
    for (const entry of fs.readdirSync(full)) walk(path.join(target, entry));
  };
  roots.forEach(walk);
  const offenders = files
    .filter(
      file =>
        extensions.has(path.extname(file)) ||
        ["app.js", "server.js", "docker-compose.yml"].includes(path.basename(file))
    )
    .filter(file => {
      // Managed translations, immutable package/project IDs and storage identifiers are not branding fallbacks.
      const source = maskProtocolIdentifiers(path.relative(root, file), fs.readFileSync(file, "utf8"))
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/["'](?:pro\.quangit\.app|quangitpro|quangit_pwa_launch_checked)["']/g, "")
        .replace(/__quangitMobileDashboard/g, "")
        // The xterm vendor bundle is committed with this global name; renaming it needs a bundle rebuild.
        .replace(/QuangitTerminalVendor/g, "")
        // Fixed host protocol, image/project and scratch identifiers are not visible branding.
        .replace(/quangit-(?:fleet|node-drain|enroll)(?=[-.\s"'\\])/g, "managed-vps")
        .replace(/quangitpro-app/g, "managed-app-image");
      return /quangit/i.test(source);
    })
    .map(file => path.relative(root, file));
  assert.deepEqual(offenders, []);
});

test("compose avoids globally hard-coded container names", () => {
  const compose = read("docker-compose.yml");
  assert.doesNotMatch(compose, /container_name\s*:/);
});

test("page skeleton is reused without flashing on fast AJAX navigation", () => {
  const container = read("views/themes/default/container.ejs");
  const scripts = read("public/js/scripts.js");
  assert.match(container, /shared\/page-loader/);
  const loader = read("views/themes/default/shared/page-loader.ejs");
  assert.match(loader, /class="page-loader show" aria-hidden="false"/);
  assert.match(loader, /app-skeleton-page/);
  assert.match(scripts, /function showPageLoader\(route = false\)/);
  assert.match(scripts, /function hidePageLoader\(token = null\)/);
  assert.match(scripts, /function schedulePageLoader\(delay = 120\)/);
  assert.match(scripts, /180 - \(performance\.now\(\) - pageLoaderShownAt\)/);
  assert.match(scripts, /async function loadPage[\s\S]*const loaderToken = schedulePageLoader\(\)/);
  assert.match(scripts, /finally[\s\S]*hidePageLoader\(loaderToken\)/);
  assert.match(scripts, /addEventListener\("load", hidePageLoader/);
});

test("guest pages do not start notification fetching", () => {
  const container = read("views/themes/default/container.ejs");
  const scripts = read("public/js/scripts.js");
  assert.match(container, /data-app-authenticated=/);
  assert.match(scripts, /dataset\.appAuthenticated === "true"/);
  assert.match(scripts, /if \(!isAuthenticated\) return;/);
});
