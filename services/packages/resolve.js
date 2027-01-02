"use strict";
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const semver = require("semver");
const { valid, stable, kind, fail, hash, references } = require("./catalog");
const { metadata } = require("./registry");
const transport = require("../egress/transport");
const { routeFor } = require("../egress/policy");
const exec = promisify(execFile);
const registry = "https://registry.npmjs.org/";
function checkLock(lock) {
  if (lock?.lockfileVersion !== 3 || !lock.packages?.[""]) fail();
  for (const [key, p] of Object.entries(lock.packages)) {
    if (!key) continue;
    if (
      p.link ||
      !/^sha512-[a-zA-Z0-9+/]+=*$/.test(p.integrity) ||
      !String(p.resolved).startsWith(registry) ||
      !semver.valid(p.version)
    )
      fail("integrity", 409);
  }
}
async function temp(src, work) {
  // npm cannot inherit the application's per-request egress agent. Never bypass a forced route.
  const rule = routeFor(await require("../egress/store").load(), "packages");
  if (rule && rule.target !== "direct") fail("route", 409);
  checkLock(src.lock);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "package-preview-"));
  try {
    await Promise.all(
      src.names.map((name, i) => fs.writeFile(path.join(dir, name), src.originals[i], { mode: 0o600 }))
    );
    const run = async args => {
      try {
        return (
          await exec(
            "npm",
            [
              ...args,
              "--ignore-scripts",
              "--no-fund",
              "--registry=" + registry,
              "--git=/bin/false",
              "--fetch-retries=1",
              "--fetch-timeout=10000",
              "--no-update-notifier"
            ],
            {
              cwd: dir,
              timeout: 60000,
              killSignal: "SIGKILL",
              maxBuffer: 4 * 1024 * 1024,
              env: {
                PATH: process.env.PATH,
                HOME: dir,
                NPM_CONFIG_USERCONFIG: "/dev/null",
                NPM_CONFIG_GLOBALCONFIG: path.join(dir, "global.npmrc"),
                NODE_OPTIONS: "--max-old-space-size=192"
              }
            }
          )
        ).stdout;
      } catch (e) {
        const code =
          e.stderr?.match(/\b(ERESOLVE|EBADENGINE|EINTEGRITY|E404|EOVERRIDE|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)\b/)?.[1] ||
          "npm";
        fail("resolver", 409, { code });
      }
    };
    return await work(dir, run);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
// Use the audit bulk endpoint directly to avoid resolving all reverse dependencies on a live VPS.
function findings(result, versions) {
  if (!result || typeof result !== "object" || Array.isArray(result)) fail("auditFailed", 502);
  const severity = ["info", "low", "moderate", "high", "critical"];
  const rows = [];
  for (const [name, items] of Object.entries(result)) {
    if (!Object.hasOwn(versions, name) || !Array.isArray(items)) fail("auditFailed", 502);
    const via = items
      .map(a => {
        const range = a.vulnerable_versions;
        if (!severity.includes(a.severity) || !range || !semver.validRange(range)) fail("auditFailed", 502);
        return {
          title: String(a.title || "").slice(0, 400),
          severity: a.severity,
          id: a.url?.match(/GHSA-[\w-]+/)?.[0] || String(a.id),
          range
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id));
    if (via.length)
      rows.push({ name, severity: severity[Math.max(...via.map(a => severity.indexOf(a.severity)))], via });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
async function audit({ lock }) {
  checkLock(lock);
  const versions = Object.create(null);
  for (const [key, item] of Object.entries(lock.packages)) {
    if (!key) continue;
    const name = key.split("node_modules/").pop();
    const list = (versions[name] ??= []);
    if (!list.includes(item.version)) list.push(item.version);
  }
  const signal = AbortSignal.timeout(12000);
  const agent = await transport.agent("packages", true, signal);
  const body = JSON.stringify(versions);
  try {
    const response = await transport.fetchJSON(
      registry + "-/npm/v1/security/advisories/bulk",
      {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
        body
      },
      agent
    );
    if (!response.ok) fail("auditFailed", 502);
    return findings(await response.json(), versions);
  } catch {
    fail("auditFailed", 502);
  }
}
function validate(input, src, policy) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 20) fail();
  const seen = new Set();
  return input.map(entry => {
    const { name, version, action, section } = entry || {};
    if (!valid(name) || !["set", "remove", "add"].includes(action) || seen.has(name)) fail();
    seen.add(name);
    if (policy.locked.includes(name)) fail("locked", 409);
    const current = src.packages.find(p => p.name === name && p.section !== "indirect");
    if (action === "add" ? current || !["dependencies", "devDependencies"].includes(section) : !current) fail();
    if (action !== "remove" && (!stable(version) || version === current?.version)) fail();
    const target = action === "remove" ? null : version;
    return {
      name,
      version: target,
      from: current?.version || null,
      section: current?.section || section,
      kind: action === "set" ? kind(current.version, target) : action
    };
  });
}
function delta(before, after) {
  const diff = [];
  for (const key of new Set([...Object.keys(before.packages), ...Object.keys(after.packages)])) {
    if (!key) continue;
    const a = before.packages[key],
      b = after.packages[key];
    if (a?.version === b?.version && a?.integrity === b?.integrity && a?.resolved === b?.resolved) continue;
    if (a && b && a.version === b.version && a.integrity !== b.integrity) fail("integrity", 409);
    diff.push({ path: key, from: a?.version || null, to: b?.version || null, script: !!b?.hasInstallScript });
  }
  return diff;
}
async function resolve(src, input, policy) {
  const changes = validate(input, src, policy);
  const refs = await references(
    changes.map(p => p.name),
    src.scope
  );
  const manifest = structuredClone(src.manifest);
  for (const change of changes) {
    const { name, version, section } = change;
    change.files = refs.get(name);
    if (!version) {
      if (change.files.length) fail("used", 409, { name, file: change.files[0] });
      delete manifest[section][name];
      continue;
    }
    const info = (await metadata(name)).details.find(d => d.version === version);
    if (!info?.integrity || info.deprecated) fail("ineligible", 409);
    if (info.engine && !semver.satisfies(process.version, info.engine)) fail("engine", 409);
    change.info = info;
    (manifest[section] ??= {})[name] = version;
  }
  return temp(src, async (dir, run) => {
    const before = await audit(src);
    for (const key of ["dependencies", "devDependencies"])
      if (manifest[key])
        manifest[key] = Object.fromEntries(
          Object.entries(manifest[key]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        );
    const text = JSON.stringify(manifest, null, src.prefix ? 0 : 2) + "\n";
    await fs.writeFile(path.join(dir, src.names[0]), text);
    await run([
      "install",
      "--package-lock-only",
      "--no-audit",
      "--strict-peer-deps",
      "--engine-strict",
      "--include=dev"
    ]);
    const content = await fs.readFile(path.join(dir, src.names[1]), "utf8");
    const lock = JSON.parse(content);
    checkLock(lock);
    for (const { name, version, section, info } of changes) {
      const node = lock.packages["node_modules/" + name];
      if (
        version
          ? node?.version !== version || node?.integrity !== info.integrity
          : Object.hasOwn(lock.packages[""][section] || {}, name)
      )
        fail("integrity", 409);
    }
    const diff = delta(src.lock, lock);
    if (!diff.length && text === src.originals[0]) fail();
    if (diff.some(d => policy.locked.includes(d.path.split("node_modules/").pop()))) fail("locked", 409);
    const after = await audit({ lock });
    const introduced = after.filter(v => !before.some(a => JSON.stringify(a) === JSON.stringify(v)));
    const blocked = !!introduced.find(v => ["critical", "high"].includes(v.severity));
    const files = [text, content].map((v, i) => ({
      path: src.prefix + src.names[i],
      beforeHash: hash(src.originals[i]),
      base64: Buffer.from(v).toString("base64")
    }));
    const revision = hash(JSON.stringify([src.digest, files, policy, after]));
    const review =
      !!src.prefix ||
      introduced.length > 0 ||
      changes.some(c => c.kind !== "patch" || c.info?.script || semver.major(c.version) === 0) ||
      diff.some(d => d.script || !changes.some(c => d.path === "node_modules/" + c.name));
    return { files, view: { changes, diff, before, after, blocked, revision, review } };
  });
}
module.exports = { resolve, checkLock, audit, validate, delta, findings };
