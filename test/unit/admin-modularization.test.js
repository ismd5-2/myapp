"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { getEventListeners } = require("node:events");

const project = path.join(__dirname, "..", "..");
const read = file => fs.readFileSync(path.join(project, file), "utf8");

test("admin shell lazy-loads feature modules", () => {
  const view = read("views/themes/default/users/content.ejs");
  const eagerScripts = [...view.matchAll(/<script\s+src="([^"]+)"/g)].map(match => match[1].split("?")[0]);
  assert.deepEqual(eagerScripts, ["/api/admin/assets/js/admin-access.js"]);

  const core = read("admin-assets/js/admin.js");
  for (const name of ["analytics", "users", "website", "system", "addons", "security"]) {
    assert.match(core, new RegExp("/js/admin/" + name + "\\.js"));
    assert.ok(fs.existsSync(path.join(project, "admin-assets/js/admin", name + ".js")));
  }
});

test("Admin loads shared and page-specific helpers only once per release", async () => {
  const core = read("admin-assets/js/admin.js");
  const loader = core.slice(core.indexOf("const lazyScripts ="), core.indexOf("const moduleSources ="));
  const root = { dataset: { release: "abc123" } };
  const loaded = [];
  const document = {
    createElement: () => Object.assign(new EventTarget(), { dataset: {} }),
    head: {
      append(script) {
        loaded.push(script);
        script.dispatchEvent(new Event("load"));
      }
    }
  };
  const load = require("node:vm").runInNewContext(loader + "\nloadScripts", { window: {}, root, document });
  const scripts = [
    "/api/admin/assets/js/admin-release-progress.js",
    "/api/admin/assets/js/admin-updates.js",
    "/api/admin/assets/js/admin-email.js",
    "/api/admin/assets/js/core-storage-view.js",
    "/api/admin/assets/js/admin/code-editor-preview.js",
    "/api/admin/assets/js/core-platform-incidents.js",
    "/api/admin/assets/js/studio-pages.js"
  ];
  await load([scripts[0]]);
  await load(scripts);
  root.dataset.release = "def456";
  await Promise.all([load(scripts), load(scripts)]);
  assert.deepEqual(
    loaded.map(script => script.src),
    ["abc123", "def456"].flatMap(sha => scripts.map(src => src + "?v=" + sha))
  );
  // A cached script must not retain listeners from a previous dashboard.
  for (const script of loaded) {
    assert.equal(getEventListeners(script, "error").length, 0);
    assert.equal(getEventListeners(script, "load").length, 0);
  }
});

test("admin core remains a loader instead of another feature monolith", () => {
  const core = read("admin-assets/js/admin.js");
  const lineCount = core.split("\n").length;
  assert.ok(lineCount < 750, "expected admin core under 750 lines, got " + lineCount);
  assert.doesNotMatch(core, /async function analyticsDashboard/);
  assert.doesNotMatch(core, /async function users\(/);
  assert.doesNotMatch(core, /async function site\(/);
});

test("preview subscriptions follow the workspace and are released on every editor close", async () => {
  const { EventEmitter } = require("node:events");
  const socket = new EventEmitter();
  const window = new EventTarget();
  const node = () => ({
    dataset: {},
    classList: { toggle() {} },
    setAttribute() {},
    append() {},
    replaceChildren() {}
  });
  require("node:vm").runInNewContext(read("admin-assets/js/admin/code-editor-preview.js"), {
    window,
    innerWidth: 390,
    navigator: { onLine: true },
    clearTimeout,
    setTimeout
  });
  for (const workspace of ["feature", "", "feature"]) {
    const controller = new AbortController();
    const { signal } = controller;
    let resolve;
    const pending = new Promise(done => (resolve = done));
    const preview = window.createCodeEditorPreview({
      App: { socket },
      workspace,
      base: "/api/admin/code-editor",
      node,
      addAction: node,
      t: key => key,
      request: () => pending,
      hasGrant: () => true,
      alive: () => !signal.aborted,
      signal
    });
    assert.equal(socket.listenerCount("code-editor:preview"), 1);
    assert.equal(socket.listenerCount("connect"), 1);
    socket.emit("code-editor:preview", { workspace: "other", status: "failed" });
    assert.equal(preview.status.status, undefined);
    socket.emit("code-editor:preview", { workspace, status: "ready", revision: "draft" });
    assert.equal(preview.status.revision, "draft");
    controller.abort();
    resolve({ status: "stopped" });
    await pending;
    assert.equal(preview.status.revision, "draft");
    assert.equal(socket.listenerCount("code-editor:preview"), 0);
    assert.equal(socket.listenerCount("connect"), 0);
    for (const name of ["online", "offline", "pagehide"]) assert.equal(getEventListeners(window, name).length, 0);
  }
});

test("storage view keeps byte counts, empty disks and disk warning thresholds", () => {
  const window = {};
  require("node:vm").runInNewContext(read("admin-assets/js/core-storage-view.js"), { window, App: { t: key => key } });
  for (const [usedPercent, tone] of [
    [null, "success"],
    [79, "success"],
    [80, "warning"],
    [89, "warning"],
    [90, "danger"]
  ]) {
    let cards;
    window.createCoreStorageView({
      host: { append: value => (cards = value) },
      summary: rows => rows,
      state: { bytes: 1024, disk: { usedPercent } },
      bytes: value => value + " B"
    });
    assert.equal(cards[2][1], "1024 B");
    assert.equal(cards[3][1], usedPercent === null ? "—" : usedPercent + "%");
    assert.equal(cards[3][2], tone);
  }
});

test("Studio validates design fields in display order without modifying the draft", () => {
  const window = {};
  require("node:vm").runInNewContext(read("admin-assets/js/layout-studio-pro.js"), { window });
  const { invalidDesignField, expandHex } = window.StudioDesignRules;
  const values = Object.freeze({
    primary: "#abcd",
    background: "#abcdef12",
    color: "#fff",
    radius: "0.5rem",
    width: "95%"
  });
  assert.equal(invalidDesignField(values), undefined);
  assert.equal(expandHex("#abcd"), "#aabbccdd");
  assert.equal(expandHex("#ggg"), "");
  assert.equal(invalidDesignField({ ...values, primary: "#xx", radius: "bad" }), "primary");
  assert.equal(invalidDesignField({ ...values, width: "100vh" }), "width");
  assert.equal(invalidDesignField({ radius: "-5px" }), "radius");
  assert.equal(invalidDesignField({ width: "" }), undefined);
});

test("verified Admin entries share a factory per release and can retry a failed script", async () => {
  const core = read("admin-assets/js/admin-access.js");
  const loader = core.slice(
    core.indexOf("function loadAdminDashboard("),
    core.indexOf("async function startAdminEntry(")
  );
  const window = {};
  const scripts = [];
  const document = {
    createElement: () => ({ remove() {} }),
    head: { append: script => scripts.push(script) }
  };
  const loadScript = require("node:vm").runInNewContext(loader + "\nloadAdminDashboard", { window, document });
  const load = sha => loadScript("/api/admin/assets/js/admin.js?v=" + sha);
  const first = load("abc");
  assert.equal(load("abc"), first);
  window.startAdminDashboard = () => 1;
  scripts[0].onload();
  assert.equal(await first, window.startAdminDashboard);
  assert.equal(load("abc"), first);
  const next = load("def");
  scripts[1].onerror();
  await assert.rejects(next);
  const broken = load("def");
  scripts[2].onload();
  await assert.rejects(broken);
  const retry = load("def");
  window.startAdminDashboard = () => 2;
  scripts[3].onload();
  assert.equal(await retry, window.startAdminDashboard);
  assert.deepEqual(
    scripts.map(script => script.src),
    ["abc", "def", "def", "def"].map(sha => "/api/admin/assets/js/admin.js?v=" + sha)
  );
});

test("core tabs request only their permitted module and ignore a view disposed during loading", async () => {
  const assets = require("../../services/adminBrowserAssets");
  const location = { search: "" };
  let factory,
    rendered = 0;
  const window = {
    AdminModuleRegistry: {
      define: (name, create) => {
        assert.equal(name, "security");
        factory = create;
      }
    },
    AdminNavigation: {
      available: has => (has("allowed") ? [{ id: new URLSearchParams(location.search).get("coreTab") }] : [])
    },
    renderCorePlatform: () => {
      rendered++;
    }
  };
  require("node:vm").runInNewContext(read("admin-assets/js/admin/security.js"), { window, location, URLSearchParams });
  const base = "/api/admin/assets/js/core-platform";
  const requests = [];
  const open = (tab, granted = true) => {
    location.search = "?coreTab=" + tab;
    return factory({
      root: { dataset: { adminRole: "admin" } },
      hasGrant: () => granted,
      isActive: () => true,
      loadScripts: scripts => requests.push([...scripts])
    });
  };
  for (const id of [
    "modules",
    "permissions",
    "loadbalancer",
    "database",
    "cache",
    "storage",
    "migrations",
    "features",
    "incidents"
  ]) {
    await open(id).views.core();
    assert.deepEqual(requests.pop(), [base + ".js", base + "-" + id + ".js"]);
    assert.deepEqual(assets.lookup("js/core-platform-" + id + ".js").grants, [id + ".read"]);
  }
  for (const id of ["cache", "constructor", "__proto__"]) {
    await open(id, id !== "cache").views.core();
    assert.deepEqual(requests.pop(), [base + ".js"]);
  }
  const instance = open("modules");
  const before = rendered;
  const loading = instance.views.core();
  instance.cleanup();
  await loading;
  assert.equal(rendered, before);
});
