"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const source = file => fs.readFileSync(path.join(root, file), "utf8");

test("UI3 one paging owner and no eager global DataTables initialization", () => {
  const registry = source("public/js/ui-components.js");
  assert.match(registry, /remoteOwners = new WeakMap/);
  assert.match(registry, /remoteOwners\.has\(target\)/);
  assert.match(registry, /remoteOwners\.delete\(target\)/);
  assert.match(registry, /options\.owner\?\.onCleanup\?\.\(destroy\)/);
  assert.match(registry, /await ensureAssets\("datatables"\)/);
  assert.match(registry, /if \(options\.ajax \|\| options\.serverSide \|\| options\.paging\)/);
  assert.doesNotMatch(registry, /DOMContentLoaded[^\n]*DataTable\(/);
});

test("UI3 Website Configs uses a single DataTables owner with numbered and cursor queries", () => {
  const website = source("admin-assets/js/admin/config-center.js");
  assert.match(website, /itemPager = App\.ui\.dataTable\(/);
  assert.match(website, /tableId: "admin.configs"/);
  assert.match(website, /tableId: "admin.config-history"/);
  assert.match(website, /numbered \? \{ page \} : cursor \? \{ cursor \}/);
  assert.match(website, /itemPager\?\.destroy\(\)/);
  assert.doesNotMatch(website, /itemPager = App\.infiniteTable\(/);
});

test("UI3 inventory is reproducible and documents the remaining production scope", () => {
  const report = source("docs/UI3_TABLE_INVENTORY.md");
  const policy = source("docs/UI_CONVENTIONS.md");
  assert.match(report, /file ứng viên/);
  assert.match(report, /Addon source \(not installed\)/);
  assert.match(report, /Android Native/);
  assert.match(policy, /App\.ui\.remoteTable/);
  assert.match(policy, /App\.ui\.staticDataTable/);
});

test("UI3 Admin Wallets adopts shared page pager without altering account operations", () => {
  const src = source("admin-assets/js/admin/wallets.js");
  assert.match(src, /infinite = App\.ui\.dataTable\(/);
  assert.match(src, /tableId: "admin.wallets"/);
  assert.match(src, /mode: "page"/);
  assert.match(src, /fetchPage: \(\{ page, limit, signal \}\)/);
  assert.match(src, /\/api\/admin\/wallets\?" \+ new URLSearchParams\(\{ page, limit, search: query, count: "1" \}\)/);
  assert.match(src, /await infinite\.ready/);
  assert.match(src, /infinite\?\.destroy\(\)/);
  assert.doesNotMatch(src, /infinite = App\.infiniteTable\(/);
});

test("UI3 Admin Users and Analytics retain server paging and lifecycle cleanup", () => {
  const users = source("admin-assets/js/admin/users.js");
  const analytics = source("admin-assets/js/admin/analytics.js");
  assert.match(users, /userInfinite = App\.ui\.dataTable\(/);
  assert.match(users, /mode: "page"/);
  assert.match(users, /tableId: "admin.users"/);
  assert.match(users, /fetchPage: \(\{ page: nextPage, limit, query: filters, signal \}\)/);
  assert.match(users, /await userInfinite\.reload\(filters\)/);
  assert.match(users, /params\.set\("role", filters\.role\)/);
  assert.match(users, /params\.set\("status", filters\.status\)/);
  assert.match(users, /userInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(users, /userPage =/);
  assert.match(analytics, /visitorInfinite = App\.ui\.dataTable\(/);
  assert.match(analytics, /tableId: "admin.analytics-visitors"/);
  assert.match(analytics, /fetchPage: \(\{ page, limit, query, signal \}\)/);
  assert.match(analytics, /visitorInfinite\?\.reload\(\{ search:/);
  assert.match(analytics, /visitorInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(analytics, /visitorHasMore/);
});

test("UI3 System Cron and Email use managed tables and Docker history use managed paging", () => {
  const system = source("admin-assets/js/admin/system.js");
  const operation = source("admin-assets/js/admin-docker-operations.js");
  const build = source("admin-assets/js/admin-docker-build.js");
  const dockerOps = source("services/dockerOperations.js");
  const dockerBuild = source("services/dockerBuild.js");
  const paging = source("services/dockerHistoryPaging.js");
  assert.match(system, /cronInfinite = App\.ui\.dataTable\(/);
  assert.match(system, /const handle = App\.ui\.dataTable\(/);
  assert.match(system, /emailInfinite = App\.ui\.dataTable\(/);
  assert.match(system, /tableId: "admin.cron-runs"/);
  assert.match(system, /tableId: "admin.email-logs"/);
  assert.doesNotMatch(system, /emailInfinite = App\.infiniteTable\(/);
  assert.match(operation, /pager = App\.ui\.dataTable\(/);
  assert.match(operation, /pager\?\.destroy\(\)/);
  assert.match(build, /pager = App\.ui\.dataTable\(/);
  assert.match(build, /pager\?\.destroy\(\)/);
  assert.match(dockerOps, /dockerHistoryPaging/);
  assert.match(dockerBuild, /dockerHistoryPaging/);
  assert.match(paging, /owner: req\.user\._id/);
  assert.match(paging, /presentation\.mongoPage\(Model, filter, query/);
});

test("UI3 Database Workbench uses shared DataTables for Query and Advisor", () => {
  const src = source("admin-assets/js/database-workbench.js");
  const chunk = src.slice(src.indexOf("  function queryView()"), src.indexOf("  function aggregateView()"));
  const advisor = src.slice(src.indexOf("  function advisorView()"), src.indexOf("  function activate("));
  assert.match(chunk, /App\.ui\.dataTable\(/);
  assert.match(chunk, /tableId: "admin.database-query"/);
  assert.match(chunk, /numbered \? \{ page \} : \{ cursor: cursor \|\| "0" \}/);
  assert.match(chunk, /infinite\?\.destroy\(\)/);
  assert.doesNotMatch(chunk, /App\.infiniteTable\(/);
  assert.match(advisor, /App\.ui\.dataTable\(/);
  assert.match(advisor, /baseAdvisor\s*\+\s*"usage\?"/);
  assert.match(advisor, /\{ signal \}/);
  assert.doesNotMatch(advisor, /App\.infiniteTable\(/);
  assert.match(src, /const clear = \(\) => \{/);
  assert.match(src, /infinite\?\.destroy\(\)/);
});

test("UI3 Outbox and Audit use one remote cursor owner and clean up their live listeners", () => {
  const outbox = source("admin-assets/js/admin-operations.js")
    .split("window.renderEmailOutbox")[1]
    .split("window.renderOperations")[0];
  const audit = source("admin-assets/js/audit-log.js");
  assert.match(outbox, /App\.ui\.remoteTable\(/);
  assert.match(outbox, /limit: 10/);
  assert.match(audit, /App\.ui\.dataTable\(/);
  assert.match(audit, /tableId: "admin.audit"/);
  assert.doesNotMatch(audit, /infinite\?\.refresh\(/);
  for (const [name, src] of [
    ["outbox", outbox],
    ["audit", audit]
  ]) {
    assert.match(src, /mode: "cursor"/, name);
    assert.match(src, /\{ signal \}/, name);
    assert.match(src, /infinite\?\.reload\(/, name);
    assert.match(src, /infinite(?:\?)?\.destroy\(/, name);
    assert.doesNotMatch(src, /App\.infiniteTable\(/, name);
  }
  assert.match(audit, /new URLSearchParams\(\{ \.\.\.query, view: "summary" \}\)/);
  assert.match(audit, /const unwatch = watchJournal\("admin:audit"/);
  assert.match(audit, /unwatch\(\)/);
  assert.match(outbox, /App\.socket\?\.off\("email:outbox", refresh\)/);
});

test("UI3 System Tasks separates realtime snapshot from server cursor history", () => {
  const system = source("admin-assets/js/system-tasks.js");
  const service = source("services/systemTasks.js");
  const router = source("routers/admin.js");
  assert.match(system, /App\.ui\.remoteTable\(/);
  assert.match(system, /\/api\/admin\/system\/tasks\/history\?/);
  assert.match(system, /fetchPage: (?:async )?\(\{ cursor, limit, signal \}\)/);
  assert.match(system, /pager\.reload\(\)/);
  assert.match(system, /pager\.destroy\(\)/);
  assert.match(system, /socket\?\.off\("system:tasks", onTasks\)/);
  assert.doesNotMatch(system, /App\.infiniteTable\(/);
  assert.match(service, /async function history\(\{ cursor = null, limit = 10 \} = \{\}\)/);
  assert.match(service, /nextCursor: docs\.length > safeLimit/);
  assert.match(router, /router\.get\("\/system\/tasks\/history"/);
  assert.match(router, /validation\.objectId\(req\.query\.cursor\)/);
});

test("UI3 Database Explorer uses numbered collections and a cursor-based database navigation list", () => {
  const src = source("admin-assets/js/database-explorer.js");
  assert.match(src, /return App\.ui\.dataTable\(/);
  assert.match(src, /databaseInfinite = App\.ui\.remoteTable\(/);
  assert.match(src, /tableId: "admin.database-collections"/);
  assert.match(src, /limit: 30/);
  assert.match(src, /fetchPage: \(\{ cursor, limit, query, signal \}\)/);
  assert.match(src, /collectionInfinite\.reload\(query\)/);
  assert.match(src, /query: collectionQuery\(\)/);
  assert.match(src, /databaseInfinite\.reload\(\{ search:/);
  assert.match(src, /collectionInfinite\?\.destroy\(\)/);
  assert.match(src, /databaseInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(src, /App\.infiniteTable\(/);
});

test("UI3 Docker Inventory uses server cursor and metadata-only realtime without modifying Docker controls", () => {
  const ui = source("admin-assets/js/admin-docker.js");
  const svc = source("services/dockerInventory.js");
  const realtime = source("services/realtime.js");
  assert.match(ui, /infinite = App\.ui\.dataTable\(/);
  assert.match(ui, /tableId: "admin.docker-inventory"/);
  assert.match(ui, /fetchPage: async \(\{ page, cursor, limit, query, signal, numbered \}\)/);
  assert.match(ui, /"\/api\/admin\/core\/docker\/inventory\?" \+ params/);
  assert.match(ui, /infinite\.reload\(/);
  assert.match(ui, /infinite\?\.destroy\(/);
  assert.match(ui, /"system:docker-inventory-watch", "summary"/);
  assert.doesNotMatch(ui, /App\.infiniteTable\(/);
  assert.match(svc, /const summaryWatchers = new WeakSet\(\)/);
  assert.match(svc, /const cursor = filterText\(query\.cursor, 128\)/);
  assert.match(realtime, /dockerInventory\.subscribe\(socket, enabled === "summary"\)/);
});

test("UI3 User Profile Activity uses remote cursor paging and retains socket incremental updates", () => {
  const src = source("public/js/profile-activity.js");
  const view = source("views/themes/default/account/activity.ejs");
  assert.match(src, /pager = App\.ui\.remoteTable\(/);
  assert.match(src, /mode: "cursor"/);
  assert.match(src, /limit: 25/);
  assert.match(src, /fetchPage: \(\{ cursor, limit, signal \}\)/);
  assert.match(src, /pager\.reload\(\)/);
  assert.match(src, /pager\?\.destroy\(\)/);
  assert.match(src, /socket\?\.on\("account:activity", onActivity\)/);
  assert.doesNotMatch(view, /data-activity-more/);
});

test("UI3 Webhooks use separate managed DataTables without changing endpoint controls", () => {
  const src = source("admin-assets/js/webhooks.js");
  assert.match(src, /endpointInfinite = App\.ui\.dataTable\(/);
  assert.match(src, /deliveryInfinite = App\.ui\.dataTable\(/);
  assert.match(src, /fetchPage: \(\{ page, cursor, limit, query, signal, numbered \}\)/);
  assert.match(src, /tableId: "admin.webhook-endpoints"/);
  assert.match(src, /tableId: "admin.webhook-deliveries"/);
  assert.match(src, /change\?\.endpoints !== false/);
  assert.match(src, /endpointInfinite\.refresh\(\)/);
  assert.match(src, /deliveryInfinite\.reload\(deliveryFilters\(\)\)/);
  assert.match(src, /endpointInfinite\?\.destroy\(\)/);
  assert.match(src, /deliveryInfinite\?\.destroy\(\)/);
  assert.match(src, /App\.actionMenu\(/);
});

test("API Management uses shared page pager", () => {
  const src = source("admin-assets/js/api-management.js");
  assert.match(src, /keyPager = App\.ui\.dataTable\(/);
  assert.match(src, /tableId: "admin.api-keys"/);
  assert.match(src, /mode: "page"/);
  assert.match(src, /await keyPager\.ready/);
  assert.match(src, /keyPager\?\.destroy\(/);
});

test("UI3 Data Transfer history uses one managed DataTable while preview stays bounded", () => {
  const src = source("admin-assets/js/data-transfer.js");
  assert.match(src, /historyInfinite = App\.ui\.dataTable\(/);
  assert.match(src, /mode: "page"/);
  assert.match(src, /tableId: "admin.data-transfer-history"/);
  assert.match(src, /fetchPage: \(\{ page, limit, query, signal \}\)/);
  assert.match(src, /historyInfinite\.refresh\(\)/);
  assert.match(src, /historyInfinite\.destroy\(\)/);
  assert.doesNotMatch(src, /historyPage \+= 1/);
  assert.match(src, /previewInfinite = App\.ui\.snapshotTable\(/);
  assert.match(src, /tableId: "admin.data-transfer-preview"/);
  assert.match(src, /App\.confirm\(/);
});

test("UI3 user and Admin deposit histories delegate cursor paging to one remote owner", () => {
  const src = source("public/js/deposits.js");
  assert.match(src, /listInfinite = App\.ui\.remoteTable\(/);
  assert.match(src, /mode: "cursor"/);
  assert.match(src, /limit: 20/);
  assert.match(src, /fetchPage: async \(\{ cursor, query, signal \}\)/);
  assert.match(src, /params\.set\("before", cursor\)/);
  assert.match(src, /listInfinite\.reload\(\{ status: filter\?\.value \|\| "all" \}\)/);
  assert.match(src, /listInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(src, /App\.infiniteTable\(/);
  assert.doesNotMatch(src, /const more = button\(t\("more"\)/);
  assert.match(src, /sessionStorage\.setItem\(storageKey, JSON\.stringify\(pending\)\)/);
  assert.match(src, /App\.ensureRecentAuth\(\)/);
});

test("UI3 Addon Manager uses a single server cursor pager with lifecycle cleanup", () => {
  const ui = source("admin-assets/js/addon-manager.js");
  const api = source("routers/addons.js");
  assert.match(ui, /listInfinite = App\.ui\.remoteTable\(/);
  assert.match(ui, /mode: "cursor"/);
  assert.match(ui, /limit: 10/);
  assert.match(ui, /fetchPage: \(\{ cursor, limit, signal \}\)/);
  assert.match(ui, /"\/api\/admin\/addons\?" \+ query, \{ signal \}/);
  assert.match(ui, /await listInfinite\.ready/);
  assert.match(ui, /listInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(ui, /App\.infiniteTable\(/);
  assert.match(api, /administration\.get\("\/", async \(req, res\)/);
  assert.match(api, /nextCursor: records\.length > limit/);
});

test("UI3 Admin Credentials uses one page pager with masked secret operations and cleanup", () => {
  const src = source("admin-assets/js/credentials.js");
  assert.match(src, /pager = App\.ui\.dataTable\(/);
  assert.match(src, /tableId: "admin.credentials"/);
  assert.match(src, /mode: "page"/);
  assert.match(src, /fetchPage: async \(\{ page, limit, query, signal \}\)/);
  assert.match(src, /return request\("\?" \+ params, \{ signal \}\)/);
  assert.match(src, /pager\.reload\(\{ search: search\.value\.trim\(\), provider: provider\.value \}\)/);
  assert.match(src, /await pager\.ready/);
  assert.match(src, /pager\?\.destroy\(\)/);
  assert.match(src, /App\.actionMenu\(/);
  assert.match(src, /App\.confirm\(/);
  assert.doesNotMatch(src, /App\.infiniteTable\(/);
  assert.doesNotMatch(src, /page = 0/);
});

test("UI3 Admin Tracing uses a cursor owner with signal, realtime reload and teardown", () => {
  const src = source("admin-assets/js/admin-tracing.js");
  assert.match(src, /alertPager = App\.ui\.dataTable\(/);
  assert.match(src, /mode: "cursor"/);
  assert.match(src, /tableId: "admin.tracing-alerts"/);
  assert.match(src, /fetchPage: async \(\{ page, cursor, limit, query, signal, numbered \}\)/);
  assert.match(src, /nextCursor: result\.cursor/);
  assert.match(src, /alertPager\.refresh\(\)/);
  assert.match(src, /alertPager\?\.destroy\(\)/);
  assert.match(src, /socket\?\.off\?\.\("system:log", onSystemLog\)/);
  assert.doesNotMatch(src, /App\.infiniteTable\(/);
  assert.match(src, /api\("\/policy", \{ method: "PUT"/);
});

test("UI3 Core Jobs, Events and Incidents use isolated remote page owners", () => {
  const src = source("admin-assets/js/core-platform.js");
  const jobs = source("admin-assets/js/task-center-operations.js");
  const incidents = src.split("async function renderIncidents()")[1].split("async function show(id)")[0];
  assert.match(jobs, /jobInfinite = App\.ui\.dataTable\(/);
  assert.match(jobs, /eventInfinite = App\.ui\.dataTable\(/);
  assert.match(jobs, /mode: "page"/);
  assert.match(jobs, /tableId: "admin.jobs"/);
  assert.match(jobs, /tableId: "admin.events"/);
  assert.match(jobs, /\{ page, limit, query, signal \}/);
  assert.match(jobs, /\{ page, limit, signal \}/);
  assert.match(jobs, /jobInfinite\.destroy\(\)/);
  assert.match(jobs, /eventInfinite\.destroy\(\)/);
  assert.doesNotMatch(jobs, /App\.infiniteTable\(/);
  assert.match(incidents, /pager = App\.ui\.dataTable\(/);
  assert.match(incidents, /const controls = \{ status, severity, assignment, q: search, \.\.\.extra \}/);
  assert.match(incidents, /assignment: query\.assignment/);
  assert.match(incidents, /Object\.entries\(controls\)\.map\(\(\[key, control\]\) => \[key, control\.value\]\)/);
  assert.match(incidents, /query: filters\(\)/);
  assert.match(incidents, /afterRender: syncSelection/);
  assert.match(incidents, /query, signal/);
  assert.match(incidents, /\bstatus: query\.status[\s\S]*?severity: query\.severity[\s\S]*?q: query\.q/);
  assert.match(incidents, /Object\.keys\(extra\)\.map\(key => \[key, query\[key\]/);
  assert.match(incidents, /pager\.reload\(filters\(\)\)/);
  assert.match(
    incidents,
    /own\("incidents", \(\) => \{\s*clearTimeout\(searchTimer\);\s*center\.destroy\(\);\s*pager\.destroy\(\)/
  );
  assert.doesNotMatch(incidents, /App\.infiniteTable\(/);
});

test("UI3 Android Automation Batches use separate managed DataTables and cleanup", () => {
  const src = source("admin-assets/js/admin/automation-batches.js");
  assert.equal((src.match(/App\.ui\.dataTable\(/g) || []).length, 3);
  assert.match(src, /target: deviceBody,[\s\S]*?mode: "cursor"/);
  assert.match(src, /target: deviceBody/);
  assert.match(source("public/js/ui-components.js"), /scrollRoot: options\.scrollRoot/);
  assert.match(src, /target: details,[\s\S]*?mode: "cursor"/);
  assert.match(src, /target: body,[\s\S]*?mode: "cursor"/);
  assert.match(src, /nextCursor: result\.cursor/);
  assert.match(src, /devicePager\.refresh\(\)/);
  assert.match(src, /listPager\.refresh\(\)/);
  assert.match(src, /devicePager\?\.destroy\(\)/);
  assert.match(src, /detailPager\?\.destroy\(\)/);
  assert.match(src, /listPager\?\.destroy\(\)/);
  assert.match(src, /App\.ensureRecentAuth\(\)/);
  assert.match(src, /requestId: crypto\.randomUUID\(\)/);
  assert.doesNotMatch(src, /App\.infiniteTable\(/);
});

test("UI3 Android Automation scripts and runs use two separate managed DataTables", () => {
  const src = source("admin-assets/js/admin/automation.js");
  assert.match(src, /const control = App\.ui\.dataTable\(/);
  assert.match(src, /mode: "cursor"/);
  assert.match(src, /fetchPage: async \(\{ page, cursor, limit, query, signal, numbered \}\)/);
  assert.match(src, /listPager\?\.destroy\(\)/);
  assert.match(src, /historyPager\?\.destroy\(\)/);
  assert.match(src, /return existing\.refresh\(\)/);
});

test("UI3 Android Automation Triggers and Package Library use configurable DataTables and preserve controls", () => {
  for (const path of ["admin-assets/js/admin/automation-triggers.js", "admin-assets/js/admin/automation-packages.js"]) {
    const src = source(path);
    assert.match(src, /pager = App\.ui\.dataTable\(/);
    assert.match(src, /mode: "cursor"/);
    assert.match(src, /fetchPage: async \(\{ page, cursor, limit, query, signal, numbered \}\)/);
    assert.match(src, /return pager\.refresh\(\)/);
    assert.match(src, /return pager\.ready/);
    assert.match(src, /pager\?\.destroy\(\)/);
    assert.match(src, /App\.ensureRecentAuth\(\)/);
    assert.doesNotMatch(src, /App\.infiniteTable\(/);
  }
});

test("UI3 Admin Android devices, command, network, notification and Mika histories use independent DataTables", () => {
  const src = source("admin-assets/js/admin/android.js");
  const tables = [...src.matchAll(/App\.ui\.dataTable\(\{\s*tableId: "([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(tables.sort(), [
    "admin.android-command-history",
    "admin.android-devices",
    "admin.android-network-history",
    "admin.android-notification-history",
    "admin.mika-runs"
  ]);
  assert.equal((src.match(/App\.ui\.dataTable\(/g) || []).length, tables.length);
  assert.match(src, /tableId: "admin\.mika-runs",\s*target: body,\s*mode: "cursor",\s*search: true,\s*isActive: live/);
  assert.match(src, /mikaCleanup = \(\) => \{[^}]*table\?\.destroy\(\)/);
  assert.match(src, /target: body,[\s\S]*?mode: "cursor"/);
  assert.match(src, /nextCursor: result\.cursor/);
  assert.match(src, /historyInfinite\.ready\.catch\(fail\)/);
  assert.match(src, /await infinite\.ready/);
  assert.match(src, /historyInfinite\?\.destroy\(\)/);
  assert.match(src, /infinite\?\.destroy\(\)/);
  assert.match(src, /App\.ensureRecentAuth\(\)/);
  assert.match(src, /confirm_delete/);
  assert.match(src, /android:changed/);
});

test("UI3 Android Network and Notifications preserve scoped filters and event-triggered refresh", () => {
  const src = source("admin-assets/js/admin/android.js");
  assert.match(src, /tableId: "admin.android-network-history"/);
  assert.match(src, /tableId: "admin.android-notification-history"/);
  assert.match(src, /networkInfinite\?\.reload\(\{ q: networkQuery, transport: networkTransport \}\)/);
  assert.match(src, /notificationInfinite\?\.reload\(\{ q: notificationQuery \}\)/);
  assert.match(src, /watchHistory\(networkInfinite, wrap, currentDevice\)/);
  assert.match(src, /watchHistory\(notificationInfinite, wrap, currentDevice\)/);
  assert.match(src, /viewport.scrollTop > 32/);
  assert.match(src, /networkUpdates\?\.changed\(\)/);
  assert.match(src, /notificationUpdates\?\.changed\(\)/);
  assert.match(src, /networkInfinite\?\.destroy\(\)/);
  assert.match(src, /notificationInfinite\?\.destroy\(\)/);
});

test("UI3 Affiliate commissions use single remote cursor pager and keep policy forms and payment authorization", () => {
  const src = source("public/js/affiliate.js");
  assert.match(src, /commissionInfinite = App\.ui\.remoteTable\(/);
  assert.match(src, /mode: "cursor"/);
  assert.match(src, /limit: 20/);
  assert.match(src, /fetchPage: async \(\{ cursor, signal \}\)/);
  assert.match(src, /query\.set\("before", cursor\)/);
  assert.match(src, /nextCursor: result\.next/);
  assert.match(src, /commissionInfinite\.reload\(\)/);
  assert.match(src, /commissionInfinite\?\.destroy\(\)/);
  assert.match(src, /App\.ensureRecentAuth\(\)/);
  assert.match(src, /App\.watchFormDraft\?\.\(form\)/);
  assert.doesNotMatch(src, /rows\.push\(\.\.\.page\.items\)/);
  assert.doesNotMatch(src, /App\.infiniteTable\(/);
});

test("UI3 personal and Admin wallet detail history share numbered and cursor pagination", () => {
  const wallet = source("public/js/wallet.js");
  assert.match(wallet, /return App\.ui\.dataTable\(/);
  assert.match(wallet, /mode: "cursor"/);
  assert.match(wallet, /fetchPage: async \(\{ page, cursor, limit, query, signal, numbered \}\)/);
  assert.match(wallet, /params\.set\("before", cursor\)/);
  assert.match(wallet, /nextCursor: history\.next == null \? null : String\(history\.next\)/);
  assert.match(wallet, /historyInfinite\.refresh\(\)/);
  assert.match(wallet, /historyInfinite\?\.destroy\(\)/);
  assert.match(wallet, /account\.revision < revision/);
  assert.match(wallet, /sessionStorage\.setItem\(storageKey, JSON\.stringify\(pending\)\)/);
  assert.doesNotMatch(wallet, /App\.infiniteTable\(/);
});

test("UI3 Shop Orders use remote cursor pager while preserving checkout and refund flow", () => {
  const src = source("public/js/shop.js");
  const admin = source("admin-assets/js/admin/commerce.js");
  assert.match(src, /ordersPager = App\.ui\.remoteTable\(/);
  assert.match(src, /mode: "cursor"/);
  assert.match(src, /limit: 20/);
  assert.match(src, /fetchPage: async \(\{ cursor, signal \}\)/);
  assert.match(src, /query\.set\("before", cursor\)/);
  assert.match(src, /nextCursor: result\.next/);
  assert.match(src, /await ordersPager\.reload\(\)/);
  assert.match(src, /ordersPager\?\.destroy\(\)/);
  assert.match(
    src,
    /sessionStorage\.setItem\(storageKey, JSON\.stringify\(payment\)\)[\s\S]*pending = payment;[\s\S]*request\(base \+ "\/checkout", \{ method: "POST", body: pending \}\)/
  );
  assert.match(src, /App\.ensureRecentAuth\(\)/);
  assert.match(admin, /view === "orders" \? \{ items: result\.items, nextCursor: result\.next \}/);
  assert.match(admin, /if \(write && order\.status === "fulfilled"\)/);
  assert.match(admin, /App\.ensureRecentAuth\(\)[\s\S]*?request\(base \+ "\/orders\/" \+ order\.id \+ "\/refund"/);
  assert.doesNotMatch(src, /\/api\/admin\/commerce|\/refund/);
  assert.doesNotMatch(src, /orders\.push\(\.\.\.data\.items\)/);
  assert.doesNotMatch(src, /App\.infiniteTable\(/);
});

test("UI3 Product Catalog cursor coexists with Shop Orders and legacy APIs", () => {
  const ui = source("public/js/shop.js");
  const admin = source("admin-assets/js/admin/commerce.js");
  const service = source("services/commerce.js");
  assert.match(ui, /productsPager = App\.ui\.remoteTable\(/);
  assert.match(ui, /ordersPager = App\.ui\.remoteTable\(/);
  assert.equal((ui.match(/App\.ui\.remoteTable\(/g) || []).length, 2);
  assert.match(ui, /fetchPage: async \(\{ cursor, limit, signal \}\)/);
  assert.match(ui, /await productsPager\.reload\(\)/);
  assert.match(ui, /await ordersPager\.reload\(\)/);
  assert.match(ui, /productsPager\?\.destroy\(\)/);
  assert.match(ui, /ordersPager\?\.destroy\(\)/);
  assert.doesNotMatch(ui, /products\.push\(/);
  assert.doesNotMatch(ui, /orders\.push\(/);
  assert.equal((admin.match(/App\.ui\.remoteTable\(/g) || []).length, 1);
  assert.match(admin, /return App\.ui\.remoteTable\(\{[\s\S]*?mode: "cursor"/);
  assert.match(admin, /tableId: "admin.shop-products"/);
  assert.match(admin, /if \(cursor\) query\.set\("before", cursor\)/);
  assert.match(admin, /await \(view === "products" \? pager\.refresh\(\) : pager\.reload\(\)\)/);
  assert.match(admin, /pager\?\.destroy\(\)/);
  assert.match(admin, /App\.watchFormDraft\?\.\(form\)/);
  assert.doesNotMatch(ui, /App\.watchFormDraft\?\.\(form\)/);
  assert.match(service, /const remote =\s+\[[^\]]*"kind"[^\]]*"sort"[^\]]*"q"[^\]]*"category"[^\]]*\]/);
  assert.match(ui, /if \(category\) query\.set\("category", category\)/);
  assert.match(service, /const nextCursor = rows\.length > pageLimit/);
  assert.match(service, /if \(!remote\) return items;/);
  assert.match(service, /return \{ items, nextCursor, hasMore: Boolean\(nextCursor\) \};/);
});
