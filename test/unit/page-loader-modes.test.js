"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const root = path.resolve(__dirname, "../..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

test("website loading mode is a persisted validated global choice", async () => {
  const src = read("services/siteSettings.js");
  assert.match(src, /const PAGE_LOADERS = \["metronic", "skeleton"\]/);
  assert.match(src, /site_page_loader/);
  assert.match(src, /PAGE_LOADERS\.includes\(pageLoader\)/);
  // Config read does not use object storage. Isolate the AWS-backed storage
  // import to keep this focused test usable on minimal developer hosts.
  const Module = require("node:module");
  const originalLoad = Module._load;
  let service;
  try {
    Module._load = function (name, parent, isMain) {
      if (name === "./storage" && parent?.filename.endsWith("/services/siteSettings.js")) return {};
      return originalLoad.apply(this, arguments);
    };
    service = require("../../services/siteSettings");
  } finally {
    Module._load = originalLoad;
  }
  const old = globalThis.configs;
  try {
    globalThis.configs = {};
    assert.equal(service.get().pageLoader, "skeleton");
    globalThis.configs = { site_page_loader: "metronic" };
    assert.equal(service.get().pageLoader, "metronic");
    globalThis.configs = { site_page_loader: "unrecognized" };
    assert.equal(service.get().pageLoader, "skeleton");
    await assert.rejects(() => service.update({ pageLoader: "invalid" }), /site_settings_invalid/);
  } finally {
    globalThis.configs = old;
  }
});

test("Admin website Basic tab stores selected loader; render model reads live config", () => {
  const ui = read("admin-assets/js/admin/website-settings.js");
  const view = read("services/view.js");
  const router = read("routers/admin.js");
  assert.match(ui, /name = "sitePageLoaderMode"/);
  assert.match(ui, /pageLoader: pageLoaderMode\.value/);
  assert.match(ui, /document\.body\.dataset\.pageLoaderMode = pageLoaderMode\.value/);
  assert.match(router, /pageLoader: settings\.pageLoader/);
  assert.match(view, /site_page_loader: c\.site_page_loader === "metronic" \? "metronic" : "skeleton"/);
});

test("loader template builds valid bilingual first-paint fallback for both modes and shell scopes", () => {
  const layout = read("views/themes/default/container.ejs");
  const start = layout.indexOf("<body id=");
  const bodyEnd = layout.indexOf("<!--begin::Main-->", start);
  const loaderStart = layout.indexOf("<!--begin::Page loader-->");
  const loaderEnd = layout.indexOf("<!--end::Page loader-->");
  assert.ok(start > 0 && bodyEnd > start && loaderEnd > loaderStart);
  assert.ok(loaderStart > layout.indexOf("<!--end::Main-->", layout.indexOf("<!--end::Root-->")));
  // Keep the real shared scope setup when rendering this body-only loader fragment.
  const fragment =
    layout.slice(0, layout.indexOf("<!DOCTYPE html>")) +
    layout.slice(start, bodyEnd) +
    layout.slice(loaderStart, loaderEnd);
  for (const lang of ["vi", "en"]) {
    const dict = require("../../locales/" + lang + ".json");
    const get = key => key.split(".").reduce((v, k) => v?.[k], dict) || key;
    for (const mode of ["metronic", "skeleton"]) {
      for (const scope of ["protected", "appearance"]) {
        const html = ejs.render(
          fragment,
          {
            lang,
            t: get,
            cspNonce: "",
            cspScope: scope,
            currentPath: scope === "protected" ? "/admin" : "/",
            systemData: {
              loggedin: true,
              dataUser: { accountControl: {} },
              render_content: scope === "protected" ? "users/content" : "home/content",
              dynamicConfig: { site_page_loader: mode, site_logo: "/media/logos/logo-2.svg" }
            },
            siteLayout: { design: { bodyClass: "custom-appearance-class" } }
          },
          { filename: path.join(root, "views/themes/default/container.ejs") }
        );
        assert.equal(html.includes("custom-appearance-class"), scope === "appearance");
        assert.match(html, new RegExp('data-page-loader-mode="' + mode + '"'));
        assert.match(html, /class="app-loader-metronic/);
        assert.match(html, /class="app-skeleton-page"/);
        assert.match(html, /spinner-border/);
        assert.match(html, /data-page-loader-error/);
        assert.match(html, /<div class="page-loader show"[^>]* data-nosnippet>/);
        assert.match(html, /src="\/js\/page-loader\.js\?v=[^"]+" async/);
        assert.match(html, /data-page-loader-action="reload"/);
        assert.match(html, /data-page-loader-action="wait"/);
        assert.ok(html.includes(get("frontend.scripts.page_loader_wait_more")));
      }
    }
  }
});

test("SPA/initial loader support reload and wait, choose effect and reduced motion", () => {
  const js = read("public/js/scripts.js");
  const css = read("public/css/custom.css");
  const warning = read("public/js/page-loader.js");
  assert.match(warning, /setTimeout\([\s\S]*?12_000\)/);
  assert.match(warning, /location\.reload\(\)/);
  assert.match(js, /AppPageLoader\?\.start\(\)/);
  assert.match(js, /document\.body\.dataset\.pageLoaderMode === "metronic"/);
  assert.match(js, /AppPageLoader\?\.stop\(\)/);
  assert.match(css, /\[data-page-loader-mode="metronic"\] \.page-loader > \.app-skeleton-page \{ display: none; \}/);
  assert.match(css, /\.app-page-loader-warning/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  for (const lang of ["vi", "en"]) {
    const d = require("../../locales/" + lang + ".json");
    for (const key of ["page_loader_reload", "page_loader_wait_more", "page_loader_server_slow"])
      assert.ok(d.frontend.scripts[key]);
    for (const key of ["page_loader_metronic", "page_loader_skeleton"]) assert.ok(d.frontend.website[key]);
  }
});
