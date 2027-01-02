"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const semver = require("semver");
const AppError = require("../appError");
const root = path.resolve(__dirname, "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const valid = name =>
  typeof name === "string" &&
  name.length <= 214 &&
  /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) &&
  !["node_modules", "favicon.ico", "constructor", "prototype"].includes(name);
const stable = v => typeof v === "string" && semver.valid(v) === v && !semver.prerelease(v);
const fail = (key = "invalid", code = 400, vars = {}) => {
  throw new AppError(code, "packages." + key, vars);
};
function kind(v, to) {
  if (!stable(to) || !semver.valid(v)) return "unknown";
  if (semver.lt(to, v)) return "downgrade";
  if (semver.eq(to, v)) return "same";
  return semver.major(v) !== semver.major(to) ? "major" : semver.minor(v) !== semver.minor(to) ? "minor" : "patch";
}
async function source(scope) {
  if (!["core", "soketi"].includes(scope)) fail();
  const prefix = scope === "core" ? "" : "ops/soketi/";
  const names = ["package.json", "package-lock.json"];
  const originals = await Promise.all(names.map(name => fs.readFile(path.join(root, prefix, name), "utf8")));
  const [manifest, lock] = originals.map(v => JSON.parse(v));
  if (lock.lockfileVersion !== 3 || !lock.packages?.[""]) fail("invalid", 409);
  const packages = Object.entries(lock.packages)
    .filter(([key]) => key)
    .map(([key, p]) => {
      const name = key.split("node_modules/").pop();
      const direct = key === "node_modules/" + name;
      const section = direct && ["dependencies", "devDependencies"].find(k => Object.hasOwn(manifest[k] || {}, name));
      return {
        name,
        path: key,
        section: section || "indirect",
        range: section ? manifest[section][name] : "",
        version: p.version,
        script: !!p.hasInstallScript,
        deprecated: p.deprecated || "",
        engine: p.engines?.node || "",
        integrity: !!p.integrity
      };
    })
    .sort(
      (a, b) => Number(a.section === "indirect") - Number(b.section === "indirect") || a.name.localeCompare(b.name)
    );
  for (const item of packages.filter(p => p.section !== "indirect" && valid(p.name))) {
    const dir = prefix ? path.join("/opt", path.basename(manifest.name)) : root;
    try {
      item.installed = JSON.parse(await fs.readFile(path.join(dir, item.path, "package.json"), "utf8")).version;
    } catch {
      item.installed = null;
    }
  }
  return { scope, prefix, names, originals, manifest, lock, packages, digest: hash(JSON.stringify(originals)) };
}
async function references(names, scope) {
  const found = new Map(names.map(name => [name, []]));
  async function walk(dir) {
    const files = await fs.readdir(path.join(root, dir), { withFileTypes: true }).catch(() => []);
    for (const f of files) {
      if (["node_modules", "vendor", "runtime"].includes(f.name)) continue;
      const file = path.join(dir, f.name);
      if (f.isDirectory()) {
        await walk(file);
        continue;
      }
      if (!f.isFile() || !/\.[cm]?[jt]sx?$/.test(file) || file.endsWith(".min.js")) continue;
      const full = path.join(root, file);
      if ((await fs.stat(full)).size > 1500000) continue;
      const code = await fs.readFile(full, "utf8");
      for (const match of code.matchAll(
        /\b(?:require(?:\.resolve)?\s*\(|import\s*\(|import\s+|from\s+)\s*["'`]((?:@[^/"'`]+\/)?[^/"'`]+)[/"'`]/g
      )) {
        const list = found.get(match[1]);
        if (list && list.length < 100 && !list.includes(file)) list.push(file);
      }
    }
  }
  if (scope === "soketi") await walk("ops/soketi");
  else {
    for (const dir of ["services", "routers", "middleware", "models", "scripts", "config", "test"]) await walk(dir);
    for (const name of ["app.js", "server.js"]) {
      const code = await fs.readFile(path.join(root, name), "utf8");
      for (const [n, hits] of found) if (code.includes('"' + n + '"') || code.includes("'" + n + "'")) hits.push(name);
    }
  }
  return found;
}
function rows(src, scan) {
  const current = src.digest === scan?.digest ? scan : null;
  return src.packages.map(p => {
    const info = current?.items.find(x => x.name === p.name);
    const advisory = current?.audit?.find(x => x.name === p.name);
    return {
      ...p,
      latest: info?.latest,
      kind: kind(p.version, info?.latest),
      deprecated: p.deprecated || info?.deprecated,
      engine: info?.engine || p.engine,
      incompatible: !!info?.engine && !semver.satisfies(process.version, info.engine),
      advisory
    };
  });
}
module.exports = { valid, stable, kind, fail, hash, source, references, rows };
