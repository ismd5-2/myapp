const { viewSource } = require("../helpers/view-source");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "../..");
const read = p => viewSource(p);

test("container.ejs is the active Metronic shell", () => {
  const layout = read("views/themes/default/container.ejs");
  assert.match(layout, /id="kt_app_body"/);
  assert.match(layout, /plugins\/global\/plugins\.bundle\.css/);
  assert.match(layout, /include\('header\/content'\)/);
  assert.match(layout, /systemData\.render_content/);
});

test("active legacy shell contains no banking or obsolete crypto references", () => {
  const text = ["views/themes/default/container.ejs", "views/themes/default/header/navbar.ejs", "public/js/scripts.js"]
    .map(read)
    .join("\n")
    .toLowerCase();
  for (const term of ["techcombank", "vietcombank", "mbbank", "jsencrypt", "crypto-js"])
    assert.equal(text.includes(term), false, term);
});

test("legacy UI asset bundles are shipped", () => {
  for (const p of [
    "public/plugins/global/plugins.bundle.css",
    "public/plugins/global/plugins.bundle.js",
    "public/css/style.bundle.css",
    "public/css/custom.css"
  ])
    assert.equal(fs.existsSync(path.join(root, p)), true, p);
});

test("legacy language control matches the backend GET compatibility route", () => {
  const script = read("public/js/scripts.js");
  const pages = read("routers/pages.js");
  assert.match(
    script,
    /\/change-language\?lang=\$\{encodeURIComponent\(lang\)\}&redirect=\$\{encodeURIComponent\(current\)\}/
  );
  assert.match(pages, /router\.get\("\/change-language"/);
  assert.doesNotMatch(script, /request\("\/change-language",\s*\{\s*method:\s*"POST"/);
});

test("legacy 404 is a standalone document and error handler renders it directly", () => {
  const errorView = read("views/themes/default/error/404.ejs");
  const handler = read("middleware/errorHandler.js");
  assert.match(errorView, /<!DOCTYPE html>/i);
  assert.match(errorView, /pages\.error_404_title/);
  assert.match(errorView, /pages\.error_404_description/);
  assert.match(handler, /await renderPage\(pageName, data\)/);
  assert.doesNotMatch(handler, /renderPageFull/);
});

test("legacy language menu uses direct non-AJAX GET links", () => {
  const menu = read("views/themes/default/footer/language.ejs");
  assert.match(
    menu,
    /href="\/change-language\?lang=<%=encodeURIComponent\(item\.code\)%>&redirect=<%=encodeURIComponent\(/
  );
  assert.match(menu, /typeof currentPath !== 'undefined'/);
  assert.match(menu, /disable-smooth/);
  assert.doesNotMatch(menu, /javascript:void\(0\)/);
});

test("AJAX navigation falls back to full page for HTTP errors", () => {
  const script = read("public/js/scripts.js");
  assert.match(script, /!response\.ok/);
  assert.match(script, /return nativeFallback\(response\)/);
});

test("auth pages and navigation into or out of Contact bypass smooth AJAX navigation", () => {
  const script = read("public/js/scripts.js");
  const policy = script.slice(
    script.indexOf("const documentNavigationPolicy ="),
    script.indexOf("function scrollToFragment(")
  );
  const from = scope =>
    require("node:vm").runInNewContext(policy + "\ncanLoadPage", {
      URL,
      location: new URL(scope === "contact" ? "https://example.com/contact" : "https://example.com/"),
      document: { querySelector: selector => (selector === 'meta[name="app-csp-scope"]' ? { content: scope } : {}) }
    });
  const canLoadPage = from("appearance");
  assert.equal(canLoadPage("/account"), true);
  assert.equal(from("contact")("/account"), false);
  for (const route of [
    "/contact",
    "/contact/?lang=en",
    "/auth/login",
    "/auth/register",
    "/auth/forgot-password",
    "/auth/reset-password",
    "/auth/verify-email"
  ]) {
    assert.equal(canLoadPage(route), false, route);
  }
  assert.match(script, /<!doctype html/i);
});

test("legacy modal adapter calls typed fragment endpoint and shows Bootstrap modal", () => {
  const script = read("public/js/scripts.js");
  assert.match(script, /request\("\/api\/fragments\/modal"/);
  assert.match(script, /method: "POST"/);
  assert.match(script, /body: \{ \.\.\.body, type, action \}/);
  assert.match(script, /\.app-modals/);
  assert.match(script, /bootstrap\?\.Modal/);
  assert.match(script, /modal\.show\(\)/);
  assert.match(script, /hidden\.bs\.modal/);
});

test("browser auth URLs match legacy frontend contract with compatibility redirects", () => {
  const pages = read("routers/pages.js");
  const login = read("views/themes/default/auth/login.ejs");
  const register = read("views/themes/default/auth/regsiter.ejs");
  const guest = read("views/themes/default/header/guest-toolbar.ejs");
  assert.match(pages, /"\/auth\/login"/);
  assert.match(pages, /"\/auth\/register"/);
  assert.match(pages, /redirectLegacyAuth\("\/auth\/login"\)/);
  assert.match(pages, /redirectLegacyAuth\("\/auth\/register"\)/);
  assert.match(guest, /\/auth\/login/);
  assert.match(login, /\/auth\/register/);
  assert.match(register, /\/auth\/login/);
});

test("logout uses the API adapter instead of a nonexistent browser GET route", () => {
  const script = read("public/js/scripts.js");
  const toolbar = read("views/themes/default/header/user-toolbar.ejs");
  assert.match(toolbar, /data-app-logout/);
  assert.doesNotMatch(toolbar, /href="[^"]*\/auth\/logout"/);
  assert.match(script, /App\.request\("\/api\/auth\/logout", \{ method: "POST" \}\)/);
});

test("production workflow is dispatched once after Quangpro for the exact verified commit", () => {
  const workflow = read(".github/workflows/deploy.yml");
  const queue = read(".github/workflows/quangpro-lab-ci.yml");
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /workflow_run:/);
  assert.equal(queue.split("gh workflow run deploy.yml").length, 2);
  assert.ok(queue.includes('-f sha="$TARGET_SHA" -f source=auto'));
  assert.ok(queue.includes("needs: lab"));
  assert.match(workflow, /git show "\$ISMD5_CI_VERIFIED_SHA:deploy\.sh"/);
  assert.match(workflow, /--target "\$ISMD5_CI_VERIFIED_SHA"/);
  assert.match(workflow, /mktemp \/tmp\/ismd5-deploy/);
  assert.doesNotMatch(workflow, /git reset --hard origin\/main/);
});

test("modal service exposes request data and generated id to legacy EJS", () => {
  const fragments = read("services/fragments.js");
  assert.match(fragments, /modalData: \{ \.\.\.\(req\.body \|\| \{\}\), id \}/);
});

test("AJAX page navigation hydrates fragment scripts and reinitializes Metronic", () => {
  const script = read("public/js/scripts.js");
  assert.match(script, /executePageScripts/);
  assert.match(script, /hydrationPromise = hydratePage\(target, href, /);
  assert.match(script, /await hydrationPromise/);
  assert.match(script, /GLOBAL_SCRIPT_PATHS/);
  assert.match(script, /KTComponents\?\.init/);
  assert.match(script, /KTMenu\?\.createInstances/);
  assert.match(script, /app:page-loaded/);
});

test("modal adapter remains available without homepage demo controls", () => {
  const script = read("public/js/scripts.js");
  const home = read("views/themes/default/home/content.ejs");
  assert.doesNotMatch(home, /modal-url="home,test"/);
  assert.match(script, /closest\("\.load-modal"\)/);
  assert.match(script, /getAttribute\("modal-url"\)/);
  assert.match(script, /getAttribute\("modal-data"\)/);
  assert.match(script, /App\.loadModal\(type, action, data\)/);
  assert.match(script, /split\("\|"\)/);
});

test("profile no longer depends on removed legacy req/runtimeConfig globals", () => {
  const profile = read("views/themes/default/account/content.ejs");
  assert.doesNotMatch(profile, /req\.action/);
  assert.doesNotMatch(profile, /runtimeConfig\.encryptedAesKey/);
  assert.match(profile, /href="\/profile\?tab=security"/);
  assert.match(profile, /data-account-tab="security"/);
  assert.doesNotMatch(profile, /history\.pushState|App\.request|App\.hydrateFragment/);
  assert.match(profile, /data-force-password-change/);
});

test("protected pages redirect to canonical auth login URL", () => {
  const auth = read("middleware/pageAuth.js");
  assert.match(auth, /\/auth\/login\?redirect=/);
  // Reject /login?redirect= unless it is preceded by /auth.\n  assert.doesNotMatch(auth, /(?<!\\/auth)\\/login\\?redirect=/);
});

test("legacy theme views contain no retired demo routes, brands, or sample identities", () => {
  const themeRoot = path.join(root, "views/themes/default");
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".ejs")) files.push(full);
    }
  };
  walk(themeRoot);
  const source = files
    .map(file => fs.readFileSync(file, "utf8"))
    .join("\n")
    .toLowerCase();
  for (const term of [
    "../../demo1/dist",
    "keenthemes.com",
    "devs.keenthemes.com",
    "max smith",
    "max@kt.com",
    "sf, bay area",
    "/account/overview",
    "/account/settings",
    "/account/security",
    "/account/billing",
    "/account/statements",
    "/account/referrals",
    "/account/api-keys",
    "/account/logs",
    "runtimeconfig",
    "encryptedaeskey",
    "jsencrypt",
    "cryptojs",
    "/api/v1/"
  ])
    assert.equal(source.includes(term), false, term);
});
