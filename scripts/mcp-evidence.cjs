"use strict";
// Local developer CLI. Web processes never accept file names, binaries or commands.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { z } = require("zod");
const semver = require("semver");
const number = z.number().int().min(0).max(1e10);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
function json(filename) {
  const f = fs.lstatSync(filename);
  if (!f.isFile() || f.size > 4 * 1024 * 1024) throw Error("input");
  return JSON.parse(fs.readFileSync(filename, "utf8"));
}
function dependencies(pkg, lock, outdated) {
  const groups = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
  const packages = new Set(groups.flatMap(g => Object.keys(pkg[g] || {})));
  const changed = new Set();
  for (const g of groups) {
    const a = pkg[g] || {},
      b = lock.packages[""][g] || {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[k] !== b[k]) changed.add(k);
  }
  let majorUpdates = null;
  if (outdated != null) {
    const records = z.record(z.string(), z.object({ current: z.string(), latest: z.string() })).parse(outdated);
    majorUpdates = Object.entries(records).filter(
      ([name, v]) => packages.has(name) && semver.major(v.latest) > semver.major(v.current)
    ).length;
  }
  return { dependencies: packages.size, drift: changed.size, majorUpdates };
}
function architecture(outdated) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }).trimEnd();
  const commit = git("rev-parse", "HEAD");
  const clean = () => {
    if (
      git("rev-parse", "--show-prefix") ||
      git("status", "--porcelain", "--untracked-files=no") ||
      git("rev-parse", "HEAD") !== commit
    )
      throw Error("checkout");
  };
  clean();
  const paths = git("ls-files", "-z")
    .split("\0")
    .filter(f =>
      /^(?:(?:services|models|routers|middleware|controllers|config|scripts|lib)\/.+|[^/]+)\.[cm]?[jt]s$/.test(f)
    );
  const files = new Set(paths),
    seen = new Set(),
    used = new Set();
  const ts = require("typescript");
  let duplicates = 0;
  for (const name of paths) {
    const stat = fs.lstatSync(name);
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error("source");
    const src = fs.readFileSync(name, "utf8");
    const hash = createHash("sha256").update(src).digest("hex");
    if (stat.size >= 256 && seen.has(hash)) duplicates++;
    seen.add(hash);
    for (const { fileName } of ts.preProcessFile(src, true, true).importedFiles) {
      if (!fileName.startsWith(".")) continue;
      const base = path.posix.join(path.posix.dirname(name), fileName);
      const match = ["", ".js", ".ts", ".cjs", ".mjs", "/index.js", "/index.ts"]
        .map(ext => base + ext)
        .find(n => files.has(n));
      if (match && match !== name) used.add(match);
    }
  }
  // Only flag library candidates. Framework entrypoints are often loaded at runtime.
  const unreferenced = paths.filter(
    n => /^(services|lib)\//.test(n) && !/(?:^|\/)index\./.test(n) && !used.has(n)
  ).length;
  const result = {
    commit,
    modules: files.size,
    duplicates,
    unreferenced,
    ...dependencies(json("package.json"), json("package-lock.json"), outdated)
  };
  clean();
  return result;
}
const builds = z
  .array(
    z.strictObject({
      product: z.enum(["agent", "native", "notifyvn"]),
      file: z.string().min(1).max(4096),
      version: z.string().regex(/^\d+\.\d+\.\d+$/),
      code: number.positive(),
      expected: sha.nullable()
    })
  )
  .min(1)
  .max(12);
const ids = { agent: "com.ismd5.agent", native: "com.ismd5.app", notifyvn: "com.ismd5.notifyvn" };
function checkIdentity(row, manifest) {
  const match = manifest.match(/^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'/m);
  if (!match || match[1] !== ids[row.product] || Number(match[2]) !== row.code || match[3] !== row.version)
    throw Error("manifest");
}
async function packages(
  input,
  base,
  inspect = filename =>
    execFileSync("aapt", ["dump", "badging", filename], {
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"]
    })
) {
  const list = [];
  for (const { file, ...row } of builds.parse(input)) {
    const filename = path.resolve(base, file);
    const info = fs.lstatSync(filename);
    if (
      !info.isFile() ||
      !info.size ||
      info.size > 2 ** 31 ||
      info.mtimeMs > Date.now() ||
      list.some(b => b.product === row.product && b.code === row.code)
    )
      throw Error("package");
    checkIdentity(row, inspect(filename));
    const sum = createHash("sha256");
    for await (const chunk of fs.createReadStream(filename)) sum.update(chunk);
    const after = fs.lstatSync(filename);
    if (info.ctimeMs !== after.ctimeMs || info.ino !== after.ino || info.size !== after.size) throw Error("changed");
    list.push({ ...row, digest: sum.digest("hex"), bytes: info.size, builtAt: info.mtime.toISOString() });
  }
  return { builds: list };
}
const settings = z.record(z.string().regex(/^[\w.-]{1,100}$/), sha);
function migration(from, to) {
  const timing = { settings, latencyMs: number.nullable() };
  const a = z
    .strictObject({
      ...timing,
      requiredMb: number,
      files: z.array(z.strictObject({ bytes: number, digest: sha })).max(30000)
    })
    .parse(from);
  const b = z.strictObject({ ...timing, availableMb: number }).parse(to);
  const seen = new Set();
  let duplicateBytes = 0,
    missingSettings = 0,
    changedSettings = 0;
  for (const file of a.files) {
    if (seen.has(file.digest)) duplicateBytes += file.bytes;
    seen.add(file.digest);
  }
  for (const [k, v] of Object.entries(a.settings)) {
    if (!Object.hasOwn(b.settings, k)) missingSettings++;
    else if (b.settings[k] !== v) changedSettings++;
  }
  return {
    requiredMb: a.requiredMb,
    availableMb: b.availableMb,
    missingSettings,
    changedSettings,
    duplicateBytes,
    previousMs: a.latencyMs,
    latencyMs: b.latencyMs
  };
}
async function run([mode, first, second, ...extra]) {
  let out;
  if (mode === "architecture" && !second) out = architecture(first ? json(first) : null);
  else if (mode === "packages" && first && !second)
    out = await packages(json(first), path.dirname(path.resolve(first)));
  else if (mode === "migration" && first && second && !extra.length) out = migration(json(first), json(second));
  else throw Error("mode");
  return { ...out, at: new Date().toISOString() };
}
if (require.main === module)
  run(process.argv.slice(2))
    .then(value => console.log(JSON.stringify(value, null, 2)))
    .catch(() => {
      console.error("Check the input schema, clean checkout or Android build tools. See docs/MCP_DESK.md.");
      process.exitCode = 1;
    });
module.exports = { dependencies, checkIdentity, packages, migration };
