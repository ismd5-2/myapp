// Immutable package replicas in Mongo; mutable native files still require shared storage.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const example = require("./example");
const AddonPackage = require("../../models/AddonPackage");
const AddonNode = require("../../models/AddonNode");
const Addon = require("../../models/Addon");
const AppError = require("../appError");
const pkg = require("./package");
const coreVersion = require("../../package.json").version;
const verified = new Map();
const pending = new Map();
const reportSamples = new Map();
const CHECK_MS = 10000;
const FRESH_MS = 20000;
// Keep the validated ZIP and expanded bytes within a per-process budget.
// The normal readiness sweep still reads the archive and compares every installed file.
const inspected = new Map();
const MAX_INSPECTED_BYTES = 16 * 1024 * 1024;
let inspectedBytes = 0;

function remember(parsed) {
  const existing = inspected.get(parsed.digest);
  if (existing) {
    inspected.delete(parsed.digest);
    inspectedBytes -= existing.size;
  }
  let size = parsed.archive.length;
  for (const file of parsed.files.values()) size += file.length;
  if (size > MAX_INSPECTED_BYTES) return;
  while (inspected.size >= 64 || inspectedBytes + size > MAX_INSPECTED_BYTES) {
    const oldest = inspected.keys().next().value;
    inspectedBytes -= inspected.get(oldest).size;
    inspected.delete(oldest);
  }
  inspected.set(parsed.digest, { parsed, size });
  inspectedBytes += size;
}

function mode(manifest) {
  return !manifest.native ? "worker" : manifest.native.execution === "process" ? "process" : "in_process";
}
function storagePolicy(manifest) {
  const expected = Math.max(1, Number(process.env.CLUSTER_EXPECTED_NODES) || 1);
  return mode(manifest) !== "in_process"
    ? "mongo"
    : expected === 1
      ? "local"
      : process.env.ADDON_SHARED_STORAGE === "true"
        ? "shared_asserted"
        : "blocked";
}
async function retain(parsed) {
  await AddonPackage.updateOne(
    { _id: parsed.digest },
    {
      $setOnInsert: {
        addon: parsed.manifest.id,
        version: parsed.manifest.version,
        contentDigest: parsed.contentDigest,
        archive: parsed.archive
      }
    },
    { upsert: true }
  );
}
function matches(parsed, doc, options) {
  if (
    parsed.digest !== doc.digest ||
    parsed.manifest.id !== doc._id ||
    parsed.manifest.version !== doc.manifest.version ||
    (doc.trust?.contentDigest && parsed.contentDigest !== doc.trust.contentDigest)
  )
    throw new AppError(503, "addons.package_mismatch");
  // Normalized manifest must match DB metadata as well as package identity.
  if (
    require("./governance").fingerprint(pkg.manifest(doc.manifest, options)) !==
    require("./governance").fingerprint(parsed.manifest)
  )
    throw new AppError(503, "addons.package_mismatch");
}
async function hydrate(doc, options) {
  const manager = require("./manager");
  const directory = manager.directory(doc._id, doc.digest);
  let archive;
  try {
    archive = await fs.readFile(path.join(directory, ".archive.zip"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const saved = await AddonPackage.findById(doc.digest).lean();
    if (!saved) throw new AppError(503, "addons.package_missing");
    archive = Buffer.isBuffer(saved.archive) ? saved.archive : Buffer.from(saved.archive.buffer);
  }
  const previous = inspected.get(doc.digest)?.parsed;
  const parsed = previous?.archive.equals(archive) ? previous : await pkg.inspect(archive, options);
  matches(parsed, doc, options);
  // Persist trusted legacy packages on first use; never import untrusted code into replicas.
  if (!doc.trust?.contentDigest) throw new AppError(503, "addons.trust_required");
  if (doc.trust.source !== "official") await require("./governance").requireTrusted(parsed);
  await retain(parsed);
  try {
    await fs.access(directory);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    // Keep staging beside the immutable cache: its parent may be a local
    // mount over shared addon data, and rename must remain on one filesystem.
    await fs.mkdir(path.dirname(directory), { recursive: true });
    const temp = path.join(path.dirname(directory), ".hydrate-" + crypto.randomUUID());
    await fs.mkdir(temp, { recursive: true });
    try {
      for (const [name, content] of parsed.files) {
        const file = path.join(temp, name);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, content, { flag: "wx", mode: 0o600 });
      }
      await fs.writeFile(path.join(temp, ".archive.zip"), archive, { flag: "wx", mode: 0o600 });
      await fs.mkdir(path.dirname(directory), { recursive: true });
      try {
        await fs.rename(temp, directory);
      } catch (renameError) {
        if (!["EEXIST", "ENOTEMPTY"].includes(renameError.code)) throw renameError;
      }
    } finally {
      await fs.rm(temp, { recursive: true, force: true });
    }
  }
  await pkg.verifyDirectory(directory, parsed.files);
  if (!options?.metadataOnly) remember(parsed);
  return directory;
}
async function checkPolicy(doc, options) {
  pkg.manifest(doc.manifest, options);
  if (storagePolicy(doc.manifest) === "blocked") throw new AppError(503, "addons.shared_storage_required");
  if (doc.manifest.native && !doc.trust?.allowNative) throw new AppError(503, "addons.native_trust_required");
  if (doc.trust?.source === "checksum") {
    const trust = await require("../../models/AddonTrust").findById(doc.trust.contentDigest).lean();
    if (!trust || trust.revokedAt) throw new AppError(503, "addons.trust_required");
    if (doc.manifest.native && !trust.allowNative) throw new AppError(503, "addons.native_trust_required");
  }
}
async function verifyForBackup(doc) {
  // Recheck the exact bytes even on a warm node. This never marks a revision ready to run.
  const options = { metadataOnly: true };
  await checkPolicy(doc, options);
  await hydrate(doc, options);
}
async function ensure(doc, { force = false } = {}) {
  await checkPolicy(doc);
  const key = doc._id + ":" + doc.digest;
  const token = require("./governance").fingerprint({ manifest: doc.manifest, trust: doc.trust });
  const cached = verified.get(key);
  if (!force && cached?.token === token && Date.now() - cached.at < CHECK_MS) return cached.directory;
  if (pending.has(key)) return pending.get(key);
  const work = hydrate(doc).then(directory => {
    verified.set(key, { at: Date.now(), token, directory });
    return directory;
  });
  pending.set(key, work);
  try {
    return await work;
  } finally {
    if (pending.get(key) === work) pending.delete(key);
  }
}
function clear() {
  verified.clear();
  inspected.clear();
  reportSamples.clear();
  inspectedBytes = 0;
}

// Cache only inspected metadata per public example. Fingerprint the actual package
// inputs each time, including promoted files, nested components and shared assets.
async function sampleInfo(id) {
  const files = await example.packageFiles(id);
  const digest = pkg.contentDigest(files);
  let cached = reportSamples.get(id);
  if (cached?.digest !== digest) {
    const task = example
      .archive(files)
      .then(buffer => pkg.inspect(buffer, { metadataOnly: true }))
      .then(parsed => parsed.manifest);
    cached = { digest, task };
    reportSamples.set(id, cached);
  }
  if (!cached.manifest) {
    try {
      cached.manifest = await cached.task;
      // Keep no request context from the promise after inspection completes.
      delete cached.task;
    } catch (error) {
      if (reportSamples.get(id) === cached) reportSamples.delete(id);
      throw error;
    }
  }
  const { manifest } = cached;
  return {
    id,
    version: manifest.version,
    core: manifest.core,
    dataVersion: manifest.dataVersion,
    mode: mode(manifest),
    compatible: pkg.compatible(manifest),
    contentDigest: digest,
    permissions: [...manifest.permissions]
  };
}
async function report() {
  const [installed, samples, nodes] = await Promise.all([
    Addon.find().sort({ _id: 1 }).lean(),
    Promise.all(example.ids().map(sampleInfo)),
    AddonNode.find().lean()
  ]);
  const fresh = nodes.filter(n => Date.now() - new Date(n.checkedAt).getTime() < FRESH_MS);
  const expected = Math.max(1, Number(process.env.CLUSTER_EXPECTED_NODES) || 1);
  const matrix = doc => ({
    id: doc._id,
    version: doc.manifest.version,
    core: doc.manifest.core,
    compatible: pkg.compatible(doc.manifest),
    dataVersion: Number(doc.manifest.dataVersion || 1),
    mode: mode(doc.manifest),
    storage: storagePolicy(doc.manifest),
    enabled: doc.enabled,
    digest: doc.digest,
    contentDigest: doc.trust?.contentDigest || null,
    permissions: doc.manifest.permissions,
    state: doc.health?.status || "unknown",
    lastBackup: doc.lastBackup || null,
    history: (doc.history || []).map(r => ({
      version: r.manifest.version,
      digest: r.digest,
      dataVersion: Number(r.manifest.dataVersion || 1)
    })),
    nodes: nodes.map(n => {
      const item = n.items.find(i => i.id === doc._id);
      const current = fresh.includes(n);
      return {
        node: n._id,
        checkedAt: n.checkedAt,
        state: !current ? "stale" : !item || item.digest !== doc.digest ? "unknown" : item.state,
        reason: item?.reason || "",
        digest: item?.digest || null
      };
    })
  });
  return {
    coreVersion,
    checkedAt: new Date(),
    expectedNodes: expected,
    activeNodes: fresh.length,
    missingNodes: Math.max(0, expected - fresh.length),
    installed: installed.map(matrix),
    examples: samples
  };
}
module.exports = { ensure, verifyForBackup, retain, matches, report, mode, storagePolicy, clear, FRESH_MS };
