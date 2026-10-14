// N1 temporary collector: register Express routes only; no listen/database connection.
const fs = require("fs"),
  path = require("path"),
  express = require("express");
const root = process.cwd(),
  originalRouter = express.Router,
  mounts = new WeakMap(),
  sources = new WeakMap();
const source = () => {
  const s = new Error().stack
    .split("\n")
    .find(x => x.includes(root + "/") && !x.includes("node_modules") && !x.includes("collect.cjs"));
  return s?.trim().replaceAll(root + "/", "") || "app.js";
};
express.Router = function (...args) {
  const r = originalRouter(...args);
  mounts.set(r, []);
  const use = r.use;
  r.use = function (...a) {
    let prefix = typeof a[0] === "string" ? a.shift() : "/";
    mounts.get(r).push({ prefix, handlers: a.flat(Infinity), source: source(), at: r.stack.length });
    return use.call(this, prefix, ...a);
  };
  const route = r.route;
  r.route = function (p) {
    const out = route.call(this, p);
    sources.set(out, source());
    return out;
  };
  return r;
};
Object.assign(express.Router, originalRouter);
const originalAppRoute = express.application.route;
express.application.route = function (p) {
  const out = originalAppRoute.call(this, p);
  sources.set(out, source());
  return out;
};
const originalUse = express.application.use,
  appMount = [];
express.application.use = function (...a) {
  let prefix = typeof a[0] === "string" ? a.shift() : "/";
  appMount.push({ prefix, handlers: a.flat(Infinity), source: source() });
  return originalUse.call(this, prefix, ...a);
};
globalThis.configs = { setup_completed: true };
const app = require("../../app")();
const mw = require("../../middleware"),
  engine = require("../../services/permissionEngine");
const guard = f =>
  f === mw.auth
    ? "auth"
    : f === mw.pageAuth
      ? "pageAuth"
      : f === mw.admin
        ? "admin"
        : f.name || f.toString().slice(0, 180).replace(/\s+/g, " ");
const join = (a, b) => (a.replace(/\/$/, "") + (b === "/" ? "/" : b)).replace(/\/+/g, "/");
const rows = [];
function contract(p, local) {
  const src = local.map(f => f.toString()).join(" ");
  const page =
    /^\/(app|wallet(?:\/deposits)?|shop|affiliate|profile|admin|addons(?:\/(manage|examples|:id))?)\/?$/.test(p) ||
    p === "/" ||
    p.startsWith("/p/") ||
    p.startsWith("/login-approvals/");
  const auth = p.startsWith("/auth/");
  const redirect = /^\/(login|register|forgot-password|reset-password|verify-email|settings|change-language|r\/)/.test(
    p
  );
  return {
    layout: page
      ? "Metronic container (home may be intercepted by standalone addon)"
      : auth
        ? "AUTH_MAP standalone"
        : p === "/setup"
          ? "setup container"
          : "none / handler-defined",
    output: page
      ? "full HTML / X-Requested-Page fragment"
      : auth
        ? "full HTML / authenticated redirect"
        : redirect
          ? "redirect / guard JSON error"
          : /attachment|download|sendFile/.test(src)
            ? "native file response; see handler"
            : p.startsWith("/api/fragments/")
              ? "JSON envelope containing registry HTML"
              : p.startsWith("/api/")
                ? "API response; see handler (JSON by default)"
                : "metadata/static/handler-defined",
    caller: page
      ? "delegated anchor / App.navigate; see N1 inventory caller table"
      : auth || redirect
        ? "native anchor / identity action"
        : "App.fetch / fetch / browser resource or native download; no page hydration",
    hydration: page
      ? "executePageScripts + Metronic init when same scope and fragment"
      : p.startsWith("/api/fragments/")
        ? "App.loadHtml/loadModal, separate registry"
        : "none via App.loadPage",
    exception: page
      ? "scope mismatch, full document, redirect, status/type guard => native"
      : "native navigation / outside page fragment contract"
  };
}

function walk(r, prefix, parents = [], mountSource = "") {
  if (!r.stack) return;
  let common = [...parents];
  for (const layer of r.stack) {
    if (layer.route) {
      const route = layer.route,
        p = typeof route.path === "string" ? join(prefix, route.path) : prefix + " [regexp " + route.path + "]";
      for (const method of Object.keys(route.methods)) {
        const local = route.stack.filter(x => !x.method || x.method === method).map(x => x.handle);
        const gates = [...common, ...local.slice(0, -1)].map(guard);
        const admin = gates.includes("admin");
        rows.push({
          ...contract(p, local),
          method: method.toUpperCase(),
          path: p,
          source: sources.get(route),
          mountSource,
          guards: gates,
          permission: admin
            ? engine.forRequest({ originalUrl: p, method: method.toUpperCase(), path: p }) || "any admin grant"
            : gates.includes("auth") || gates.includes("pageAuth")
              ? "authenticated; handler/owner checks also apply"
              : "handler-specific/public; see source",
          scope: require("../../middleware/securityHeaders").isStrictScriptPath(p)
            ? p.startsWith("/profile")
              ? "profile"
              : "protected"
            : "appearance"
        });
      }
    } else {
      const m = (mounts.get(r) || []).find(x => x.handlers.includes(layer.handle));
      if (layer.handle.stack) walk(layer.handle, join(prefix, m?.prefix || "/"), common, m?.source || mountSource);
      else common.push(layer.handle);
    }
  }
}
for (const m of appMount) for (const h of m.handlers) if (h.stack) walk(h, m.prefix, [], m.source);
walk({ stack: app.router.stack.filter(layer => layer.route) }, "");
const manifests = [];
for (const id of fs.readdirSync("examples/addons")) {
  const f = "examples/addons/" + id + "/addon.json";
  if (!fs.existsSync(f)) continue;
  const data = JSON.parse(fs.readFileSync(f));
  if (!data.native) continue;
  const hostFile = "examples/addons/" + id + "/" + data.native.entry;
  const src = fs.existsSync(hostFile) ? fs.readFileSync(hostFile, "utf8") : "";
  const declarations = [...src.matchAll(/(\w+)\.(get|post|put|patch|delete|all)\(\s*(["'`])([^"'`]+)\3/g)].map(m => ({
    router: m[1],
    method: m[2].toUpperCase(),
    relativePath: m[4],
    source: hostFile + ":" + String(src.slice(0, m.index).split("\n").length)
  }));
  manifests.push({
    id,
    source: f,
    homepage: data.native.homepage || null,
    routes: data.native.routes || [],
    declarations
  });
}
const out = {
  baseline:
    process.env.N1_BASELINE ||
    require("child_process").execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  provenance:
    "Express registration only; no handlers, database, installed addons or production state queried. HEAD support implicit for GET; regex paths preserved. Native declarations are lexical evidence, not proof of installed routes; computed/nested native routes require source review.",
  core: rows,
  nativeExamples: manifests
};
fs.writeFileSync(
  "docs/navigation-n1/routes.json",
  '{\n  "baseline": ' +
    JSON.stringify(out.baseline) +
    ',\n  "provenance": ' +
    JSON.stringify(out.provenance) +
    ',\n  "core": [\n' +
    out.core.map(row => "    " + JSON.stringify(row)).join(",\n") +
    '\n  ],\n  "nativeExamples": [\n' +
    out.nativeExamples.map(row => "    " + JSON.stringify(row)).join(",\n") +
    "\n  ]\n}\n"
);
console.log(
  JSON.stringify({
    coreRoutes: rows.length,
    nativeManifests: manifests.length,
    coreSources: [...new Set(rows.map(x => x.source.split(":")[0]))].length
  })
);
process.exit(0);
