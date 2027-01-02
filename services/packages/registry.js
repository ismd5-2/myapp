"use strict";
const https = require("node:https");
const zlib = require("node:zlib");
const semver = require("semver");
const transport = require("../egress/transport");
const { valid, stable, fail } = require("./catalog");
const pending = new Map();
const cache = new Map();
async function request(name) {
  const signal = AbortSignal.timeout(10000);
  const agent = await transport.agent("packages", true, signal);
  return new Promise((resolve, reject) => {
    const req = https.get(
      "https://registry.npmjs.org/" + encodeURIComponent(name),
      { agent, signal, headers: { "accept-encoding": "gzip", accept: "application/json" } },
      res => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error("registry"));
        }
        const stream = res.headers["content-encoding"] === "gzip" ? res.pipe(zlib.createGunzip()) : res;
        let size = 0;
        const chunks = [];
        res.on("error", reject);
        stream.on("error", reject);
        stream.on("data", chunk => {
          size += chunk.length;
          if (size > 16 * 1024 * 1024) {
            req.destroy();
            stream.destroy(new Error("size"));
            return;
          }
          chunks.push(chunk);
        });
        stream.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch (error) {
            reject(error);
          }
        });
      }
    );
    req.on("error", reject);
  });
}
function summarize(name, data) {
  const latest = data["dist-tags"]?.latest;
  if (data.name !== name || !stable(latest) || !data.versions?.[latest]) fail("registry", 502);
  const versions = Object.keys(data.versions).filter(stable).sort(semver.rcompare);
  const details = versions.map(version => {
    const v = data.versions[version];
    return {
      version,
      at: Date.parse(data.time?.[version]) || 0,
      deprecated: String(v.deprecated || "").slice(0, 350),
      engine: String(v.engines?.node || "").slice(0, 150),
      integrity: v.dist?.integrity,
      script: ["preinstall", "install", "postinstall"].some(k => !!v.scripts?.[k])
    };
  });
  const repo = String(data.versions[latest].repository?.url || "").match(
    /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/i
  )?.[1];
  return { name, latest, details, repo: repo && !repo.includes("..") ? "https://github.com/" + repo : "" };
}
async function metadata(name, fresh = false) {
  if (!valid(name)) fail();
  const old = cache.get(name);
  if (!fresh && old?.until > Date.now()) return old.data;
  if (!pending.has(name)) {
    pending.set(
      name,
      request(name)
        .then(data => {
          const value = summarize(name, data);
          if (cache.size >= 120) cache.delete(cache.keys().next().value);
          cache.set(name, { until: Date.now() + 3600000, data: value });
          return value;
        })
        .catch(() => fail("registry", 502))
        .finally(() => pending.delete(name))
    );
  }
  return pending.get(name);
}
async function scan(src, audit) {
  const queue = src.packages.filter(p => p.section !== "indirect");
  const items = [],
    missing = [];
  const deadline = Date.now() + 45000;
  async function next() {
    while (queue.length && Date.now() < deadline) {
      const { name } = queue.shift();
      try {
        const { latest, details } = await metadata(name, true);
        items.push({ name, latest, ...details.find(v => v.version === latest) });
      } catch {
        missing.push(name);
      }
    }
  }
  const [issues] = await Promise.all([audit(src).catch(() => null), ...Array.from({ length: 4 }, next)]);
  return { at: Date.now(), digest: src.digest, items, missing: missing.concat(queue.map(p => p.name)), audit: issues };
}
module.exports = { metadata, summarize, scan };
