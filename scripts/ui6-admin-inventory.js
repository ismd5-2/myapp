"use strict";
/** Reproducible source evidence for UI6. This is not browser acceptance. */
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const admin = read("admin-assets/js/admin.js");
const object = name =>
  JSON.parse(
    JSON.stringify(
      vm.runInNewContext("(" + admin.match(new RegExp("const " + name + " = (\\{[\\s\\S]*?\\n    \\});"))[1] + ")")
    )
  );
const modules = object("moduleSources"),
  routes = object("viewModules");
const core = read("admin-assets/js/core-platform.js");
const tabs = core.slice(core.indexOf("  const tabs = ["), core.indexOf("  const nav = node("));
const coreTabs = [...tabs.matchAll(/\["([a-z]+)",/g)].map(match => match[1]);
const sourcePath = url =>
  url.startsWith("/api/admin/assets/") ? url.replace("/api/admin/assets/", "admin-assets/") : "public" + url;
const pending = [
    "admin-assets/js/admin.js",
    "admin-assets/js/admin-access.js",
    ...Object.values(modules).map(sourcePath)
  ],
  seen = new Set();
const shell = new Set(
  [
    "scripts",
    "ui-components",
    "ui-feedback",
    "ui-forms",
    "ui-clipboard",
    "ui-media",
    "ui-admin",
    "i18n",
    "pwa",
    "mobile-shell",
    "mobile-dashboard",
    "global-search",
    "notifications",
    "passkeys",
    "recent-auth",
    "addon-menu"
  ].map(name => "/js/" + name + ".js")
);
const files = [];
while (pending.length) {
  const file = pending.shift();
  if (seen.has(file) || !fs.existsSync(path.join(root, file))) continue;
  seen.add(file);
  const source = read(file);
  for (const match of source.matchAll(
    /["']((?:\/api\/admin\/assets)?\/js\/(?:admin\/)?[a-z0-9-]+\.js)(?:\?[^"']*)?["']/g
  ))
    if (!shell.has(match[1])) pending.push(sourcePath(match[1]));
  const evidence = [];
  source.split("\n").forEach((line, index) => {
    if (/select|textarea|maxLength|datetime-local|type = "file"|copyText|dataUi|dataset\.ui/.test(line))
      evidence.push({ line: index + 1, text: line.trim() });
  });
  files.push({ file, sha256: crypto.createHash("sha256").update(source).digest("hex"), evidence });
}
const result = {
  phase: "UI6",
  date: "2026-10-26",
  baseline: "b676b4fb1ae74de0cb32ed9a6482887a9d96eb83",
  note: "Source inventory only. Runtime acceptance and final release identity are recorded in the UI6 PR and browser logs.",
  routes: {
    admin: routes,
    core: [...new Set([...coreTabs, "guide"])],
    workbench: ["query", "aggregate", "indexes", "advisor"],
    governance: ["backup", "approvals", "audit"]
  },
  policies: {
    forms:
      "Explicit Admin root boundary: native-compatible Select2, Autosize, Maxlength, local date/time and existing native constraint validation; unnamed/dynamic fields retained.",
    code: "JSON/EJSON, JS, HTML/EJS, SQL-like filters, HTTP headers/bodies and readonly outputs retain source/plaintext editors; no rich-text conversion or inferred masks.",
    tables:
      "Keep UI3's one remoteTable/infinite owner and bounded-snapshot classifications. No second DataTable/pager on remote tables.",
    ownership:
      "Destroyed fragments release vendor/listener/property ownership; hidden settings panes suspend widgets. No automatic writes, confirmations, provider submissions or new permissions.",
    uploads:
      "Shared selection-only Dropzone: Admin installer ZIP, automation script/package, data-transfer JSON and Layout assets; Layout's transient OS JSON picker remains a one-shot explicit import dialog.",
    auth: "Current-password/2FA/recovery challenges and redacted credentials stay native; no password meter on API keys and no copying unavailable server secrets.",
    phases:
      "Installed Addon runtime, User and PWA migrations are UI7; visual/performance polish is UI8; broad rollout certification is UI9."
  },
  modules,
  files: files.sort((a, b) => a.file.localeCompare(b.file))
};
if (process.argv.includes("--write"))
  fs.writeFileSync(path.join(root, "docs/UI6_ADMIN_INVENTORY.json"), JSON.stringify(result, null, 2) + "\n");
else process.stdout.write(JSON.stringify(result, null, 2) + "\n");
