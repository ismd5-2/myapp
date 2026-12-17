"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { execFile } = require("node:child_process");
const os = require("node:os");
const { pipeline } = require("node:stream/promises");
const prettier = require("prettier");
const ejs = require("ejs");
const yauzl = require("yauzl");
const yazl = require("yazl");
const AppError = require("./appError");
const exec = promisify(execFile);
const editorPolicy = require("./adminEditorPolicy");
const repository = require("./codeEditorRepository");
const branchContext = require("./codeEditorBranches");
const selection = require("./codeEditorSelection");
const MAX_FILE = 2 * 1024 * 1024;
const MAX_UPLOAD = 12 * 1024 * 1024;
const MAX_TOTAL = 256 * 1024 * 1024;
const MAX_ENTRIES = 12000;
const blocked = new Set([
  ".git",
  "node_modules",
  ".history",
  ".lock",
  ".staging",
  ".baseline.json",
  ".publication.json",
  ".tools.json",
  ".sync-conflicts.json",
  ".repository",
  ".editor-base.json",
  ".env"
]);
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const fail = (key, status = 400) => {
  throw new AppError(status, "code_editor." + key);
};
function relative(value, empty = false) {
  if (typeof value !== "string" || value.length > 500 || /[\\\x00-\x1f]/.test(value) || path.posix.isAbsolute(value))
    fail("invalid_path");
  if (!value && empty) return "";
  const parts = value.split("/");
  if (
    parts.some(p => {
      const name = p.toLowerCase();
      return (
        !p ||
        p === "." ||
        p === ".." ||
        blocked.has(name) ||
        p.length > 180 ||
        (name.startsWith(".env.") && name !== ".env.example")
      );
    }) ||
    /^(?:addon-data|uploads|backups|public\/uploads|locales\/runtime)(?:\/|$)/i.test(value)
  )
    fail("invalid_path");
  return parts.join("/");
}
const canonicalEditorSha = () => process.env.SOURCE_EDITOR_BASE_SHA || process.env.RELEASE_SHA || "";
async function gitBaselineHashes(source, hashes) {
  if (!process.env.SOURCE_EDITOR_BASE_SHA) return hashes;
  const originals = JSON.parse(await fs.readFile(path.join(source, ".editor-base.json"), "utf8"));
  for (const [name, before] of Object.entries(originals)) {
    const key = relative(name);
    if (before === null) delete hashes[key];
    else if (/^[a-f0-9]{64}$/.test(before)) hashes[key] = before;
    else fail("publish_stale", 409);
  }
  return hashes;
}

function createService(
  base = process.env.CODE_EDITOR_ROOT ||
    path.join(process.env.ADDON_ROOT || path.resolve(__dirname, "../addon-data"), "code-editor")
) {
  async function root(owner) {
    if (!/^[a-f0-9]{24}$/i.test(String(owner))) fail("invalid_path");
    const target = branches.directory(owner);
    await fs.mkdir(target, { recursive: true, mode: 0o700 });
    return target;
  }
  async function resolve(owner, value, empty = false) {
    const rel = relative(value, empty),
      dir = await root(owner);
    let current = dir;
    for (const part of rel.split("/").filter(Boolean)) {
      current = path.join(current, part);
      const stat = await fs.lstat(current).catch(e => {
        if (e.code !== "ENOENT") throw e;
        return null;
      });
      if (stat?.isSymbolicLink()) fail("invalid_path");
    }
    return current;
  }
  function assertWritable() {
    if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) > 1 && process.env.VPS_FLEET_PRIMARY !== "true")
      fail("single_node", 503);
  }
  const search = require("./codeEditorSearch")({ relative, fail, entries, read, hash, maxFile: MAX_FILE });
  const batches = require("./codeEditorBatch")({
    root,
    resolve,
    relative,
    read,
    search,
    capacity,
    hash,
    fail,
    assertWritable,
    maxEntries: MAX_ENTRIES,
    maxUpload: MAX_UPLOAD,
    maxFile: MAX_FILE,
    async verifyPreview(owner, dir, plan, req, applying) {
      if (plan.kind === "room") await rooms.verifyCopy(owner, plan.proof, req);
      if (plan.kind === "assistant") await assistant.verifySelection(owner, plan.proof, req);
      if (plan.kind === "checkpoint" && applying) await checkpoints.verify(owner, dir, plan);
    },
    verifyProject: (owner, revision) => project.verify(owner, revision),
    sourceScope: async owner => [
      usesRepository() ? await require("./ciEconomy").currentSource() : "local",
      branchContext.id(),
      await workspaceBase(owner)
    ]
  });
  const branches = branchContext.create({ base, fail, hash, source: verifiedSource, batches, entries, resolve });
  const rooms = require("./codeEditorRooms")({
    read,
    relative,
    fail,
    hash,
    source: verifiedSource,
    batches,
    workspaceBase,
    branches
  });
  const assistant = require("./codeEditorAssistant")({ read, batches, source: verifiedSource, hash, fail });
  const project = require("./codeEditorProject")({ entries, read, relative, fail, batches, hash, maxFile: MAX_FILE });
  const sessions = require("./codeEditorSession")({
    barrier: batches.barrier,
    relative,
    hash,
    fail,
    maxFile: MAX_FILE,
    maxUpload: MAX_UPLOAD,
    source: async (owner, force) => {
      const identity = await verifiedSource(owner, force);
      return branchContext.id() ? [identity, branchContext.id()] : identity;
    }
  });
  const library = require("./codeEditorLibrary")({
    root,
    resolve,
    relative,
    source: verifiedSource,
    hash,
    fail,
    atomic,
    lock,
    protect: batches.protect,
    capacity,
    maxEntries: MAX_ENTRIES,
    maxTotal: MAX_TOTAL,
    maxUpload: MAX_UPLOAD
  });
  const checkpoints = require("./codeEditorCheckpoints")({
    batches,
    entries,
    download,
    source: verifiedSource,
    relative,
    hash,
    fail,
    maxTotal: MAX_TOTAL
  });
  const diagnostics = require("./codeEditorDiagnostics")({
    relative,
    entries,
    read,
    hash,
    fail,
    analyze,
    source: verifiedSource,
    root,
    batches,
    maxFile: MAX_FILE,
    publication,
    workspaceBase
  });
  async function verifiedSource(_owner, force) {
    if (!usesRepository()) return "local";
    try {
      const identity = await require("./systemUpdates").readProduction(force);
      return require("./ciEconomy").sourceKey(identity);
    } catch {
      fail("release_target_changed", 409);
    }
  }
  async function lock(owner, work) {
    assertWritable();
    return batches.barrier(owner, false, async dir => {
      const target = path.join(dir, ".lock");
      try {
        await fs.mkdir(target);
      } catch (e) {
        if (e.code === "EEXIST") fail("busy", 409);
        throw e;
      }
      try {
        return await work(dir);
      } finally {
        await fs.rm(target, { recursive: true, force: true });
      }
    });
  }
  async function entries(owner, directory = "", recursive = false, check) {
    const start = await resolve(owner, directory, true),
      result = [];
    let total = 0;
    async function walk(dir, prefix) {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        check?.();
        if (blocked.has(entry.name.toLowerCase()) || entry.isSymbolicLink()) continue;
        const rel = prefix ? prefix + "/" + entry.name : entry.name;
        const stat = await fs.lstat(path.join(dir, entry.name));
        if (!stat.isFile() && !stat.isDirectory()) continue;
        total += stat.isFile() ? stat.size : 0;
        result.push({
          path: rel,
          name: entry.name,
          directory: stat.isDirectory(),
          size: stat.size,
          executable: !!(stat.mode & 0o111)
        });
        if (result.length > editorPolicy.cap(MAX_ENTRIES) || total > editorPolicy.cap(MAX_TOTAL)) fail("quota", 413);
        if (recursive && stat.isDirectory()) await walk(path.join(dir, entry.name), rel);
      }
    }
    await walk(start, directory);
    return result.sort((a, b) => Number(b.directory) - Number(a.directory) || a.path.localeCompare(b.path));
  }
  async function capacity(owner, extra = 0) {
    const all = await entries(owner, "", true);
    if (all.reduce((sum, e) => sum + (e.directory ? 0 : e.size), 0) + extra > editorPolicy.cap(MAX_TOTAL))
      fail("quota", 413);
    return all;
  }
  async function read(owner, filename) {
    const target = await resolve(owner, filename);
    const stat = await fs.stat(target).catch(e => {
      if (e.code === "ENOENT") fail("missing", 404);
      throw e;
    });
    if (!stat.isFile() || stat.size > editorPolicy.cap(MAX_FILE)) fail("file_too_large", 413);
    const bytes = await fs.readFile(target);
    const content = bytes.toString("utf8");
    if (bytes.includes(0) || !Buffer.from(content).equals(bytes)) fail("binary");
    return { path: filename, content, revision: hash(bytes) };
  }
  async function backup(owner, filename, bytes) {
    const dir = path.join(await root(owner), ".history", hash(filename));
    await fs.mkdir(dir, { recursive: true });
    const id = Date.now() + "-" + crypto.randomBytes(6).toString("hex");
    await fs.writeFile(path.join(dir, id), bytes, { flag: "wx" });
    const versions = (await fs.readdir(dir)).sort().reverse();
    for (const old of versions.slice(10)) await fs.unlink(path.join(dir, old));
    return id;
  }
  async function atomic(target, bytes, mode) {
    const temp = path.join(path.dirname(target), ".staging-" + crypto.randomUUID());
    try {
      const before =
        mode ??
        (
          await fs.stat(target).catch(error => {
            if (error.code !== "ENOENT") throw error;
            return null;
          })
        )?.mode;
      await fs.writeFile(temp, bytes, { flag: "wx", mode: before & 0o111 ? 0o700 : 0o600 });
      await fs.rename(temp, target);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
  async function save(owner, input) {
    return lock(owner, async () => {
      if (typeof input.content !== "string" || Buffer.byteLength(input.content) > editorPolicy.cap(MAX_FILE))
        fail("file_too_large", 413);
      if (input.workflowBase !== undefined && input.workflowBase !== (await workspaceBase(owner)))
        fail("conflict", 409);
      const old = await read(owner, input.path);
      if (input.revision !== old.revision) fail("conflict", 409);
      await capacity(owner, Math.max(0, Buffer.byteLength(input.content) - Buffer.byteLength(old.content)));
      if (input.content !== old.content) {
        await backup(owner, input.path, Buffer.from(old.content));
        await atomic(await resolve(owner, input.path), input.content);
      }
      return { path: input.path, revision: hash(input.content) };
    });
  }
  async function create(owner, input) {
    return lock(owner, async () => {
      const target = await resolve(owner, input.path);
      if ((await capacity(owner)).length >= editorPolicy.cap(MAX_ENTRIES)) fail("quota", 413);
      try {
        if (input.directory === true) await fs.mkdir(target);
        else await fs.writeFile(target, "", { flag: "wx", mode: 0o600 });
      } catch (e) {
        if (e.code === "EEXIST") fail("exists", 409);
        if (e.code === "ENOENT") fail("missing", 404);
        throw e;
      }
      return { path: input.path };
    });
  }
  async function upload(owner, input) {
    return lock(owner, async () => {
      if (
        typeof input.base64 !== "string" ||
        input.base64.length > editorPolicy.cap(MAX_UPLOAD) * 1.4 ||
        input.base64.length % 4 !== 0 ||
        /[^A-Za-z0-9+/=]/.test(input.base64)
      )
        fail("invalid_upload");
      const bytes = Buffer.from(input.base64, "base64");
      if (bytes.toString("base64") !== input.base64) fail("invalid_upload");
      if (bytes.length > editorPolicy.cap(MAX_UPLOAD)) fail("quota", 413);
      const target = await resolve(owner, input.path);
      if (typeof input.revision === "string") {
        const previous = await download(owner, input.path);
        if (hash(previous) !== input.revision) fail("conflict", 409);
        await capacity(owner, Math.max(0, bytes.length - previous.length));
        if (!previous.equals(bytes)) {
          await backup(owner, input.path, previous);
          await atomic(target, bytes);
        }
        return { path: input.path, revision: hash(bytes) };
      }
      if ((await capacity(owner, bytes.length)).length >= editorPolicy.cap(MAX_ENTRIES)) fail("quota", 413);
      try {
        await fs.writeFile(target, bytes, { flag: "wx", mode: 0o600 });
      } catch (e) {
        if (e.code === "EEXIST") fail("exists", 409);
        throw e;
      }
      return { path: input.path };
    });
  }
  async function move(owner, input) {
    return lock(owner, async dir => {
      const from = await resolve(owner, input.path),
        to = await resolve(owner, input.to);
      if (to.startsWith(from + path.sep) || from === to) fail("invalid_path");
      if (await fs.lstat(to).catch(() => null)) fail("exists", 409);
      await fs.rename(from, to);
      // History belongs to the full path; migrate all moved files including descendants.
      const history = path.join(await root(owner), ".history");
      const moved = await entries(owner, "", true);
      const renamed = moved.filter(e => !e.directory && (e.path === input.to || e.path.startsWith(input.to + "/")));
      await selection.recordMoves(
        dir,
        renamed.map(e => [input.path + e.path.slice(input.to.length), e.path]),
        atomic
      );
      for (const item of [{ path: input.to }, ...moved.filter(e => e.path.startsWith(input.to + "/"))]) {
        const oldPath = input.path + item.path.slice(input.to.length);
        const oldDir = path.join(history, hash(oldPath));
        if (await fs.stat(oldDir).catch(() => null)) {
          await fs.rm(path.join(history, hash(item.path)), { force: true, recursive: true });
          await fs.rename(oldDir, path.join(history, hash(item.path)));
        }
      }
      return { path: input.to };
    });
  }
  async function copy(owner, input) {
    return lock(owner, async () => {
      const from = await resolve(owner, input.path),
        to = await resolve(owner, input.to);
      if (to === from || to.startsWith(from + path.sep)) fail("invalid_path");
      if (await fs.lstat(to).catch(() => null)) fail("exists", 409);
      const stat = await fs.lstat(from);
      const items = stat.isDirectory() ? await entries(owner, input.path, true) : [];
      const size = stat.isDirectory() ? items.reduce((n, e) => n + (e.directory ? 0 : e.size), 0) : stat.size;
      const all = await capacity(owner, size);
      if (all.length + items.length + 1 > editorPolicy.cap(MAX_ENTRIES)) fail("quota", 413);
      if (stat.isDirectory()) {
        // Copy only the enumerated regular files; never follow unlisted symlinks.
        await fs.mkdir(to);
        try {
          for (const item of items.sort((a, b) => a.path.length - b.path.length)) {
            const target = path.join(to, item.path.slice(input.path.length + 1));
            if (item.directory) await fs.mkdir(target);
            else await fs.copyFile(await resolve(owner, item.path), target, 1);
          }
        } catch (error) {
          await fs.rm(to, { recursive: true, force: true });
          throw error;
        }
      } else if (stat.isFile()) await fs.copyFile(from, to, 1);
      else fail("invalid_path");
      return { path: input.to };
    });
  }
  async function remove(owner, input) {
    return lock(owner, async () => {
      const bytes = await download(owner, input.path);
      if (input.revision !== hash(bytes)) fail("conflict", 409);
      await backup(owner, input.path, bytes);
      const target = await resolve(owner, input.path);
      const trash = await library.retain(owner, input.path, bytes, await fs.lstat(target));
      await fs.unlink(target);
      return { path: input.path, trash };
    });
  }
  async function removeDirectory(owner, input) {
    return lock(owner, async () => {
      await fs.rmdir(await resolve(owner, input.path));
      return { path: input.path };
    });
  }
  async function history(owner, filename) {
    relative(filename);
    const dir = path.join(await root(owner), ".history", hash(filename));
    return (
      await fs.readdir(dir).catch(e => {
        if (e.code !== "ENOENT") throw e;
        return [];
      })
    )
      .sort()
      .reverse()
      .map(id => ({ id, at: Number(id.split("-")[0]) }));
  }
  async function version(owner, filename, id) {
    relative(filename);
    if (!/^\d{13}-[a-f0-9]{12}$/.test(id)) fail("invalid_path");
    const bytes = await fs.readFile(path.join(await root(owner), ".history", hash(filename), id));
    if (bytes.includes(0) || !Buffer.from(bytes.toString("utf8")).equals(bytes)) fail("binary");
    return { path: filename, content: bytes.toString("utf8"), revision: hash(bytes) };
  }
  function usesRepository(source) {
    return !source && repository.connected();
  }
  async function sourceSha(source, fresh = false) {
    return usesRepository(source) ? repository.main(undefined, fresh) : canonicalEditorSha();
  }
  async function sourceDirectory(source, sha) {
    return usesRepository(source)
      ? repository.snapshot(base, sha ?? (await sourceSha(source)), relative)
      : source || path.resolve(__dirname, "..");
  }
  async function baselineHashes(source, sourceRoot, hashes) {
    return usesRepository(source) ? hashes : gitBaselineHashes(sourceRoot, hashes);
  }
  async function sourceCatalog(source, sha) {
    sha ??= await sourceSha(source, true);
    const sourceRoot = await sourceDirectory(source, sha);
    const full = usesRepository(source);
    const files = Object.create(null);
    const allowed = /\.(js|json|css|ejs|html|md|yml|yaml|php|ts|txt)$/i;
    let bytes = 0;
    let count = 0;
    async function scan(folder, prefix, recursive) {
      for (const item of await fs.readdir(folder, { withFileTypes: true })) {
        if (
          !full &&
          (item.name.startsWith(".") || blocked.has(item.name) || ["runtime", "uploads"].includes(item.name))
        )
          continue;
        if (!recursive && !item.isFile()) continue;
        const name = relative(prefix ? prefix + "/" + item.name : item.name);
        const disk = path.join(folder, item.name);
        if (item.isDirectory() && recursive) await scan(disk, name, true);
        if (!item.isFile() || (!full && !allowed.test(item.name))) continue;
        const stat = await fs.stat(disk);
        if (!full && stat.size > editorPolicy.cap(MAX_FILE)) continue;
        files[name] = { disk, size: stat.size, mode: stat.mode, hash: hash(await fs.readFile(disk)) };
        bytes += stat.size;
        if (++count > editorPolicy.cap(MAX_ENTRIES) || bytes > editorPolicy.cap(MAX_TOTAL)) fail("quota", 413);
      }
    }
    await scan(sourceRoot, "", full);
    if (!full) {
      for (const prefix of [
        "routers",
        "services",
        "middleware",
        "models",
        "views",
        "locales",
        "public/js",
        "public/css",
        "admin-assets/js",
        "admin-assets/css"
      ]) {
        const folder = path.join(sourceRoot, prefix);
        if ((await fs.stat(folder).catch(() => null))?.isDirectory()) await scan(folder, prefix, true);
      }
    }
    return { sourceRoot, sha, files, bytes };
  }

  async function seed(owner, source) {
    return lock(owner, async dir => {
      if ((await entries(owner)).length) fail("not_empty", 409);
      const { sourceRoot, sha, files, bytes } = await sourceCatalog(source);
      const staging = path.join(dir, ".staging");
      await fs.mkdir(staging);
      try {
        const hashes = Object.create(null);
        for (const [name, file] of Object.entries(files)) {
          const target = path.join(staging, name);
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.copyFile(file.disk, target);
          hashes[name] = file.hash;
        }
        for (const item of await fs.readdir(staging)) await fs.rename(path.join(staging, item), path.join(dir, item));
        await atomic(
          path.join(dir, ".baseline.json"),
          JSON.stringify({
            sha,
            repository: usesRepository(source),
            hashes: await baselineHashes(source, sourceRoot, hashes)
          })
        );
        return { count: Object.keys(files).length, size: bytes, source: sha || "development" };
      } finally {
        await fs.rm(staging, { recursive: true, force: true });
      }
    });
  }

  // Reconcile a saved, owner-private draft against the currently deployed source.
  // A dirty draft is NEVER silently replaced. Conflicts require explicit resolution.
  async function sync(owner, source) {
    return lock(owner, dir => syncLocked(owner, source, dir));
  }
  async function syncLocked(owner, source, dir, { strict = false, pinnedSha } = {}) {
    const publication = JSON.parse(
      await fs.readFile(path.join(dir, ".publication.json"), "utf8").catch(e => {
        if (e.code !== "ENOENT") throw e;
        return "{}";
      })
    );
    if (["queued", "checking", "pushing", "ci", "merging", "deploying", "unknown"].includes(publication.result?.status))
      fail("busy", 409);
    const tools = JSON.parse(
      await fs.readFile(path.join(dir, ".tools.json"), "utf8").catch(e => {
        if (e.code !== "ENOENT") throw e;
        return "{}";
      })
    );
    if (tools.status === "running") fail("busy", 409);
    const stage = path.join(dir, ".staging");
    await fs.mkdir(stage);
    try {
      const { sourceRoot, sha, files: current } = await sourceCatalog(source, pinnedSha);
      const basePath = path.join(dir, ".baseline.json");
      const previous = JSON.parse(
        await fs.readFile(basePath, "utf8").catch(e => {
          if (e.code !== "ENOENT") throw e;
          return "null";
        })
      ) || { sha: "", hashes: {} };
      const oldConflicts = JSON.parse(
        await fs.readFile(path.join(dir, ".sync-conflicts.json"), "utf8").catch(e => {
          if (e.code !== "ENOENT") throw e;
          return "[]";
        })
      );
      const draftEntries = (await entries(owner, "", true)).filter(e => !e.directory);
      const drafts = Object.create(null);
      for (const entry of draftEntries) {
        const disk = await resolve(owner, entry.path);
        drafts[entry.path] = { disk, size: entry.size, hash: hash(await fs.readFile(disk)) };
      }
      const updatedHashes = Object.create(null);
      const updates = [],
        conflicts = [];
      for (const name of new Set([
        ...Object.keys(current),
        ...Object.keys(previous.hashes),
        ...oldConflicts.map(c => c.path)
      ])) {
        const deployed = current[name] || null;
        const before = Object.hasOwn(previous.hashes, name) ? previous.hashes[name] : null;
        const local = drafts[name] || null;
        const runtimeHash = deployed?.hash ?? null;
        const draftHash = local?.hash ?? null;
        if (deployed !== null) updatedHashes[name] = runtimeHash;
        // File changed in the workspace while deployed source stayed the same: keep it.
        const localChanged = draftHash !== before;
        const runtimeChanged = runtimeHash !== before;
        if (oldConflicts.some(c => c.path === name) && draftHash !== runtimeHash) {
          conflicts.push({ path: name, kind: "both_changed", revision: draftHash });
        } else if (localChanged && runtimeChanged && draftHash !== runtimeHash) {
          conflicts.push({ path: name, kind: "both_changed", revision: draftHash });
        } else if (!localChanged && runtimeChanged) {
          updates.push({ name, data: deployed });
        } else if (before === null && local === null && deployed !== null) {
          updates.push({ name, data: deployed });
        }
      }
      if (strict && conflicts.length) fail("publish_stale", 409);
      // Keep locally created files, even when absent from the deployed source.
      const afterCount =
        draftEntries.length +
        updates.filter(u => u.data && !drafts[u.name]).length -
        updates.filter(u => !u.data && drafts[u.name]).length;
      const afterBytes =
        draftEntries.reduce((n, e) => n + e.size, 0) +
        updates.reduce((n, u) => n + (u.data?.size || 0) - (drafts[u.name]?.size || 0), 0);
      if (afterCount > editorPolicy.cap(MAX_ENTRIES) || afterBytes > editorPolicy.cap(MAX_TOTAL)) fail("quota", 413);
      // Apply from a validated plan and roll back on any write failure.
      const applied = [];
      try {
        for (const { name, data } of updates) {
          const target = await resolve(owner, name);
          const prior = drafts[name] ? path.join(stage, String(applied.length)) : null;
          if (prior) {
            await fs.copyFile(target, prior);
            await backup(owner, name, await fs.readFile(prior));
          }
          if (data === null) await fs.rm(target, { force: true });
          else {
            await fs.mkdir(path.dirname(target), { recursive: true });
            await atomic(target, await fs.readFile(data.disk), data.mode);
          }
          applied.push({ name, prior });
        }
        await atomic(
          basePath,
          JSON.stringify({
            sha: sha || previous.sha,
            repository: usesRepository(source),
            hashes: await baselineHashes(source, sourceRoot, updatedHashes)
          })
        );
        await atomic(path.join(dir, ".sync-conflicts.json"), JSON.stringify(conflicts));
      } catch (error) {
        for (const { name, prior } of applied.reverse()) {
          const target = await resolve(owner, name);
          if (prior === null) await fs.rm(target, { force: true });
          else await fs.rename(prior, target);
        }
        throw error;
      }
      return {
        updated: updates.length,
        conflicts,
        kept: draftEntries.length - updates.filter(u => u.data === null).length,
        source: sha || "development"
      };
    } finally {
      await fs.rm(stage, { recursive: true, force: true });
    }
  }
  async function syncStatus(owner) {
    const dir = await root(owner);
    const conflicts = JSON.parse(
      await fs.readFile(path.join(dir, ".sync-conflicts.json"), "utf8").catch(e => {
        if (e.code !== "ENOENT") throw e;
        return "[]";
      })
    );
    const all = await entries(owner, "", true);
    const parts = [];
    for (const item of all) {
      if (!item.directory) parts.push([item.path, hash(await fs.readFile(await resolve(owner, item.path)))]);
      else parts.push([item.path, null]);
    }
    return { conflicts, count: all.length, revision: hash(JSON.stringify(parts)) };
  }
  async function resolveSync(owner, input, source) {
    return lock(owner, async dir => {
      if (!["keep", "source"].includes(input.choice)) fail("invalid_path");
      const name = relative(input.path);
      const file = path.join(dir, ".sync-conflicts.json");
      const conflicts = JSON.parse(
        await fs.readFile(file, "utf8").catch(e => {
          if (e.code !== "ENOENT") throw e;
          return "[]";
        })
      );
      const entry = conflicts.find(c => c.path === name);
      if (!entry) fail("conflict", 409);
      const baseline = JSON.parse(await fs.readFile(path.join(dir, ".baseline.json"), "utf8"));
      const sha = await sourceSha(source);
      if (baseline.sha !== (sha || baseline.sha)) fail("publish_stale", 409);
      const target = path.join(await sourceDirectory(source, sha), name);
      let deployed = null;
      try {
        if ((await fs.realpath(target)) !== target || !(await fs.stat(target)).isFile()) fail("invalid_path");
        deployed = await fs.readFile(target);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      if (
        !process.env.SOURCE_EDITOR_BASE_SHA &&
        (deployed === null ? null : hash(deployed)) !== (baseline.hashes[name] || null)
      )
        fail("publish_stale", 409);
      const destination = await resolve(owner, name);
      let old = null;
      try {
        old = await fs.readFile(destination);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      if (input.revision !== entry.revision || (old === null ? null : hash(old)) !== entry.revision)
        fail("conflict", 409);
      if (input.choice === "source") {
        if (old !== null) await backup(owner, name, old);
        if (deployed === null) await fs.rm(destination, { force: true });
        else {
          await fs.mkdir(path.dirname(destination), { recursive: true });
          await atomic(destination, deployed);
        }
      }
      await atomic(file, JSON.stringify(conflicts.filter(c => c.path !== name)));
      const result = { path: name, choice: input.choice };
      if (input.choice === "source" && input.includeFile === true) {
        // Return the exact bytes committed under this lock. A second read can race another writer.
        if (deployed === null) result.removed = true;
        else if (
          deployed.length > editorPolicy.cap(MAX_FILE) ||
          deployed.includes(0) ||
          !Buffer.from(deployed.toString("utf8")).equals(deployed)
        )
          result.binary = true;
        else {
          result.content = deployed.toString("utf8");
          result.revision = hash(deployed);
        }
      }
      return result;
    });
  }
  async function clearDraft(owner, input) {
    return lock(owner, async dir => {
      if (input.confirm !== "DELETE") fail("conflict", 409);
      const publication = JSON.parse(
        await fs.readFile(path.join(dir, ".publication.json"), "utf8").catch(e => {
          if (e.code !== "ENOENT") throw e;
          return "{}";
        })
      );
      if (
        ["queued", "checking", "pushing", "ci", "merging", "deploying", "unknown"].includes(publication.result?.status)
      )
        fail("busy", 409);
      const tools = JSON.parse(
        await fs.readFile(path.join(dir, ".tools.json"), "utf8").catch(e => {
          if (e.code !== "ENOENT") throw e;
          return "{}";
        })
      );
      if (tools.status === "running") fail("busy", 409);
      const state = await syncStatus(owner);
      if (!input.revision || input.revision !== state.revision) fail("conflict", 409);
      await batches.clear(dir);
      await sessions.clear(dir);
      await library.clear(dir);
      await checkpoints.clear(dir);
      await diagnostics.clear(dir);
      await selection.clear(dir);
      // Never remove the lock until the operation finishes; other owners are independent.
      for (const name of await fs.readdir(dir)) {
        if (name === ".lock") continue;
        await fs.rm(path.join(dir, name), { recursive: true, force: true });
      }
      return { removed: state.count };
    });
  }

  async function extract(owner, input) {
    return lock(owner, async dir => {
      const archive = await resolve(owner, input.path),
        destination = await resolve(owner, input.to);
      if (!input.path.toLowerCase().endsWith(".zip")) fail("invalid_upload");
      if (await fs.lstat(destination).catch(() => null)) fail("exists", 409);
      const stat = await fs.stat(archive);
      if (stat.size > editorPolicy.cap(MAX_UPLOAD)) fail("quota", 413);
      const staging = path.join(dir, ".staging");
      await fs.mkdir(staging);
      let bytes = 0,
        count = 0;
      let zip;
      try {
        zip = await new Promise((resolveZip, reject) =>
          yauzl.open(archive, { lazyEntries: true, validateEntrySizes: true }, (e, z) =>
            e ? reject(e) : resolveZip(z)
          )
        );
        await new Promise((done, reject) => {
          zip.on("error", reject);
          zip.on("end", done);
          zip.on("entry", entry => {
            (async () => {
              const folder = entry.fileName.endsWith("/");
              const name = relative(folder ? entry.fileName.slice(0, -1) : entry.fileName);
              if (entry.generalPurposeBitFlag & 1 || ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000)
                fail("invalid_upload");
              count++;
              bytes += entry.uncompressedSize;
              if (
                count > editorPolicy.cap(MAX_ENTRIES) ||
                bytes > editorPolicy.cap(MAX_TOTAL) ||
                (!folder && entry.uncompressedSize > editorPolicy.cap(MAX_UPLOAD))
              )
                fail("quota", 413);
              const target = path.join(staging, name);
              if (folder) await fs.mkdir(target, { recursive: true });
              else {
                await fs.mkdir(path.dirname(target), { recursive: true });
                const stream = await new Promise((yes, no) =>
                  zip.openReadStream(entry, (e, s) => (e ? no(e) : yes(s)))
                );
                const handle = await fs.open(target, "wx", 0o600);
                await pipeline(stream, handle.createWriteStream());
              }
              zip.readEntry();
            })().catch(reject);
          });
          zip.readEntry();
        });
        const current = await capacity(owner, bytes);
        if (current.length + count > editorPolicy.cap(MAX_ENTRIES)) fail("quota", 413);
        await fs.rename(staging, destination);
        return { count, size: bytes, path: input.to };
      } catch (error) {
        if (error instanceof AppError) throw error;
        fail("invalid_upload");
      } finally {
        zip?.close();
        await fs.rm(staging, { recursive: true, force: true });
      }
    });
  }
  async function download(owner, filename) {
    const target = await resolve(owner, filename);
    const stat = await fs.stat(target);
    if (!stat.isFile() || stat.size > editorPolicy.cap(MAX_UPLOAD)) fail("file_too_large", 413);
    return fs.readFile(target);
  }
  async function metadata(owner, filename) {
    return { path: filename, revision: hash(await download(owner, filename)) };
  }
  async function archive(owner) {
    const all = await entries(owner, "", true);
    const zip = new yazl.ZipFile();
    for (const entry of all.filter(e => !e.directory)) zip.addFile(await resolve(owner, entry.path), entry.path);
    const chunks = [];
    const result = new Promise((yes, no) => {
      zip.outputStream.on("data", chunk => chunks.push(chunk));
      zip.outputStream.on("end", () => yes(Buffer.concat(chunks)));
      zip.outputStream.on("error", no);
      zip.on("error", no);
    });
    zip.end();
    return result;
  }
  async function readState(owner, filename) {
    if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) > 1 && process.env.VPS_FLEET_PRIMARY !== "true")
      fail("single_node", 503);
    const dir = await root(owner);
    // State writers replace a whole file atomically. Readers can observe the
    // previous or next complete snapshot without contending for the write lock.
    return JSON.parse(
      await fs.readFile(path.join(dir, filename), "utf8").catch(error => {
        if (error.code !== "ENOENT") throw error;
        return "{}";
      })
    );
  }
  async function publication(owner, value, expectedId, checked) {
    if (value === undefined) return readState(owner, ".publication.json");
    return lock(owner, async dir => {
      const file = path.join(dir, ".publication.json");
      const current = JSON.parse(
        await fs.readFile(file, "utf8").catch(e => {
          if (e.code !== "ENOENT") throw e;
          return "{}";
        })
      );
      if (value !== undefined) {
        if (expectedId !== undefined && (current.id || null) !== expectedId) fail("busy", 409);
        if (checked) await diagnostics.record(dir, owner, value.id, checked);
        const history = current.history || [];
        if (current.id && current.id !== value.id && current.result?.status) history.unshift(current.result);
        const next = history.length ? { ...value, history: history.slice(0, 20) } : value;
        await atomic(file, JSON.stringify(next));
        return next;
      }
      return current;
    });
  }
  async function workspaceBase(owner) {
    const baseline = await readState(owner, ".baseline.json");
    return /^[a-f0-9]{40}$/.test(baseline.sha || "") ? baseline.sha : canonicalEditorSha();
  }
  async function publicationSnapshot(owner, source) {
    return lock(owner, async dir => {
      const baseFile = path.join(dir, ".baseline.json");
      const conflicts = JSON.parse(
        await fs.readFile(path.join(dir, ".sync-conflicts.json"), "utf8").catch(error => {
          if (error.code !== "ENOENT") throw error;
          return "[]";
        })
      );
      if (conflicts.length) fail("publish_stale", 409);
      let baseline = JSON.parse(
        await fs.readFile(baseFile, "utf8").catch(e => {
          if (e.code !== "ENOENT") throw e;
          return "null";
        })
      );
      let all = (await entries(owner, "", true)).filter(e => !e.directory);
      const sha = await sourceSha(source, true);
      // Reconcile the complete Git tree, including paths absent from older
      // image-only baselines. Conflicting drafts remain untouched.
      if (usesRepository(source) && (!baseline || baseline.sha !== sha || baseline.repository !== true)) {
        await syncLocked(owner, source, dir, { strict: true, pinnedSha: sha });
        baseline = JSON.parse(await fs.readFile(baseFile, "utf8"));
        all = (await entries(owner, "", true)).filter(e => !e.directory);
      }
      if (!baseline) {
        // Upgrade v1 drafts against the exact repository snapshot.
        const sourceRoot = await sourceDirectory(source, sha);
        baseline = { sha, hashes: Object.create(null) };
        for (const item of all) {
          const target = path.join(sourceRoot, relative(item.path));
          try {
            if ((await fs.realpath(target)) !== target || !(await fs.stat(target)).isFile()) continue;
            baseline.hashes[item.path] = hash(await fs.readFile(target));
          } catch (e) {
            if (e.code !== "ENOENT") throw e;
          }
        }
        baseline.hashes = await baselineHashes(source, sourceRoot, baseline.hashes);
        await atomic(baseFile, JSON.stringify(baseline));
      }
      if (!/^[a-f0-9]{40}$/.test(baseline.sha) || !/^[a-f0-9]{40}$/.test(sha)) fail("publish_stale", 409);
      if (baseline.sha !== sha) {
        const sourceRoot = await sourceDirectory(source, sha);
        const refreshed = { sha, hashes: Object.create(null) },
          changes = [];
        // Validate every conflicting path before refreshing any untouched draft.
        for (const [name, original] of Object.entries(baseline.hashes)) {
          relative(name);
          const target = path.join(sourceRoot, name);
          let current = null;
          try {
            if ((await fs.realpath(target)) !== target || !(await fs.stat(target)).isFile()) fail("invalid_path");
            current = await fs.readFile(target);
          } catch (e) {
            if (e.code !== "ENOENT") throw e;
          }
          const currentHash = current === null ? null : hash(current);
          let draftHash = null;
          try {
            draftHash = hash(await download(owner, name));
          } catch (e) {
            if (e.code !== "ENOENT") throw e;
          }
          if (draftHash !== original && currentHash !== original && draftHash !== currentHash)
            fail("publish_stale", 409);
          if (currentHash !== null) refreshed.hashes[name] = currentHash;
          if (draftHash === original && currentHash !== original) changes.push({ name, current });
        }
        for (const { name, current } of changes) {
          const destination = await resolve(owner, name);
          await backup(owner, name, await fs.readFile(destination));
          if (current === null) await fs.unlink(destination);
          else await atomic(destination, current);
        }
        baseline = { sha: refreshed.sha, hashes: await baselineHashes(source, sourceRoot, refreshed.hashes) };
        await atomic(baseFile, JSON.stringify(baseline));
        all = (await entries(owner, "", true)).filter(e => !e.directory);
      }
      const hashes = Object.create(null),
        files = [];
      let total = 0;
      for (const item of all) {
        const bytes = await download(owner, item.path);
        hashes[item.path] = hash(bytes);
        const prior = Object.hasOwn(baseline.hashes, item.path) ? baseline.hashes[item.path] : null;
        if (hashes[item.path] !== prior) {
          total += bytes.length;
          files.push({
            path: item.path,
            beforeHash: prior,
            ...(item.executable ? { mode: "100755" } : {}),
            base64: bytes.toString("base64")
          });
        }
      }
      for (const [name, beforeHash] of Object.entries(baseline.hashes))
        if (!Object.hasOwn(hashes, name)) files.push({ path: name, beforeHash, base64: null });
      if (files.length > editorPolicy.cap(100) || total > editorPolicy.cap(MAX_UPLOAD)) fail("publish_limit", 413);
      const binding = usesRepository(source) ? await require("./ciEconomy").currentSource() : undefined;
      const branch = branchContext.current();
      if (
        branch &&
        branch.scope !==
          hash(
            JSON.stringify([
              String(owner),
              binding ? require("./ciEconomy").sourceKey(binding) : "local",
              editorPolicy.unlimited()
            ])
          )
      )
        fail("release_target_changed", 409);
      const renames = await selection.detect(dir, files, hashes);
      return {
        baseSha: baseline.sha,
        hashes,
        files,
        renames,
        ...(branch ? { branch: branch.id } : {}),
        ...(binding ? { binding } : {})
      };
    });
  }
  async function source(owner, input, source) {
    return lock(owner, async dir => {
      const name = relative(input.path);
      const baseFile = path.join(dir, ".baseline.json");
      const baseline = JSON.parse(await fs.readFile(baseFile, "utf8"));
      if (!Object.hasOwn(baseline.hashes, name)) fail("publish_stale", 409);
      const sourceRoot = await sourceDirectory(source);
      const destination = await resolve(owner, name),
        target = path.join(sourceRoot, name);
      let bytes = null;
      try {
        if ((await fs.realpath(target)) !== target || !(await fs.stat(target)).isFile()) fail("invalid_path");
        bytes = await fs.readFile(target);
        if (
          bytes.length > editorPolicy.cap(MAX_FILE) ||
          bytes.includes(0) ||
          !Buffer.from(bytes.toString("utf8")).equals(bytes)
        )
          fail("binary");
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      const current = await fs.readFile(destination).catch(error => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
      if (input.revision !== undefined && (!current || hash(current) !== input.revision)) fail("conflict", 409);
      if (current) await backup(owner, name, current);
      if (bytes === null) {
        await fs.rm(destination, { force: true });
        delete baseline.hashes[name];
      } else {
        await capacity(owner, bytes.length);
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await atomic(destination, bytes);
        baseline.hashes[name] = hash(bytes);
      }
      baseline.hashes = await baselineHashes(source, sourceRoot, baseline.hashes);
      await atomic(baseFile, JSON.stringify(baseline));
      const conflictFile = path.join(dir, ".sync-conflicts.json");
      const syncConflicts = JSON.parse(
        await fs.readFile(conflictFile, "utf8").catch(e => (e.code === "ENOENT" ? "[]" : Promise.reject(e)))
      );
      await atomic(conflictFile, JSON.stringify(syncConflicts.filter(c => c.path !== name)));
      return bytes === null
        ? { removed: true }
        : { path: name, content: bytes.toString("utf8"), revision: hash(bytes) };
    });
  }
  async function conflictView(owner, filename, source) {
    return lock(owner, async dir => {
      const name = relative(filename),
        baseline = JSON.parse(await fs.readFile(path.join(dir, ".baseline.json"), "utf8"));
      const ours = await read(owner, name);
      const target = path.join(await sourceDirectory(source), name);
      let theirs = null;
      try {
        if ((await fs.realpath(target)) !== target || !(await fs.stat(target)).isFile()) fail("invalid_path");
        theirs = await fs.readFile(target);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      if (theirs && (theirs.includes(0) || !Buffer.from(theirs.toString("utf8")).equals(theirs))) fail("binary");
      return {
        path: name,
        baseSha: baseline.sha,
        ours,
        runtimeSha: process.env.RELEASE_SHA || "",
        theirs: theirs?.toString("utf8") ?? null,
        theirsHash: theirs === null ? null : hash(theirs)
      };
    });
  }
  async function resolveConflict(owner, input, source) {
    return lock(owner, async dir => {
      const name = relative(input.path),
        baseFile = path.join(dir, ".baseline.json");
      const baseline = JSON.parse(await fs.readFile(baseFile, "utf8")),
        ours = await read(owner, name);
      if (
        input.baseSha !== baseline.sha ||
        input.runtimeSha !== process.env.RELEASE_SHA ||
        input.revision !== ours.revision
      )
        fail("conflict", 409);
      if (
        typeof input.content !== "string" ||
        Buffer.byteLength(input.content) > editorPolicy.cap(MAX_FILE) ||
        input.content.includes("\0")
      )
        fail("file_too_large", 413);
      const target = path.join(await sourceDirectory(source), name);
      let theirs = null;
      try {
        if ((await fs.realpath(target)) !== target || !(await fs.stat(target)).isFile()) fail("invalid_path");
        theirs = await fs.readFile(target);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const currentHash = theirs === null ? null : hash(theirs);
      if (input.theirsHash !== currentHash) fail("conflict", 409);
      await capacity(owner, Math.max(0, Buffer.byteLength(input.content) - Buffer.byteLength(ours.content)));
      await backup(owner, name, Buffer.from(ours.content));
      await atomic(await resolve(owner, name), input.content);
      if (currentHash === null) delete baseline.hashes[name];
      else baseline.hashes[name] = currentHash;
      await atomic(baseFile, JSON.stringify(baseline));
      return { path: name, revision: hash(input.content), runtimeSha: process.env.RELEASE_SHA };
    });
  }
  async function toolState(owner, value) {
    if (value === undefined) return readState(owner, ".tools.json");
    return lock(owner, async dir => {
      const file = path.join(dir, ".tools.json");
      if (value !== undefined) {
        await atomic(file, JSON.stringify(value));
        return value;
      }
      return JSON.parse(
        await fs.readFile(file, "utf8").catch(e => {
          if (e.code !== "ENOENT") throw e;
          return "{}";
        })
      );
    });
  }
  function toolPath(name) {
    relative(name);
    if (
      name.split("/").some(p => p.startsWith(".")) ||
      !/^(?:(?:routers|services|middleware|models|views|locales|public\/js|public\/css|admin-assets\/js|admin-assets\/css)\/.+\.(?:js|mjs|cjs|ts|json|ejs|php|css|scss|html|md|txt|svg)|[^/]+\.(?:js|mjs|cjs|ts|json|ejs|php|css|html|md|txt))$/.test(
        name
      )
    )
      fail("invalid_path");
  }
  async function toolSnapshot(owner) {
    return lock(owner, async () => {
      const files = [],
        hashes = {};
      let total = 0;
      for (const entry of await entries(owner, "", true)) {
        if (entry.directory) continue;
        try {
          toolPath(entry.path);
        } catch {
          continue;
        }
        const file = await read(owner, entry.path);
        total += Buffer.byteLength(file.content);
        if (files.length >= editorPolicy.cap(1000) || total > editorPolicy.cap(MAX_UPLOAD))
          fail("tools_snapshot_limit", 413);
        hashes[file.path] = file.revision;
        files.push({ path: file.path, base64: Buffer.from(file.content).toString("base64") });
      }
      if (!files.length) fail("empty");
      return { baseSha: process.env.RELEASE_SHA || "", files, hashes };
    });
  }
  async function toolImport(owner, input) {
    return lock(owner, async () => {
      toolPath(input.path);
      if (
        typeof input.content !== "string" ||
        Buffer.byteLength(input.content) > editorPolicy.cap(MAX_FILE) ||
        input.content.includes("\0")
      )
        fail("file_too_large", 413);
      let old = null;
      try {
        old = await read(owner, input.path);
      } catch (e) {
        if (e.code !== "ENOENT" && e.message !== "code_editor.missing") throw e;
      }
      if ((old?.revision ?? null) !== input.revision) fail("conflict", 409);
      await capacity(owner, Math.max(0, Buffer.byteLength(input.content) - Buffer.byteLength(old?.content || "")));
      const target = await resolve(owner, input.path);
      if (old) await backup(owner, input.path, Buffer.from(old.content));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await atomic(target, input.content);
      return { path: input.path, content: input.content, revision: hash(input.content) };
    });
  }
  async function blame(owner, filename, start = 1) {
    const name = relative(filename);
    if (!Number.isSafeInteger(start) || start < 1 || start > 999999999) fail("invalid_path");
    const base = await readState(owner, ".baseline.json");
    if (!/^[a-f0-9]{40}$/.test(base.sha) || !Object.hasOwn(base.hashes || {}, name)) fail("blame_unavailable", 409);
    const file = await read(owner, name);
    const result = await require("./systemUpdates").run(
      "editor-blame " + base.sha + " " + start,
      JSON.stringify({ path: name })
    );
    if (
      result.sha !== base.sha ||
      result.path !== name ||
      !Array.isArray(result.lines) ||
      result.lines.some((line, i) => line.number !== start + i || !/^[a-f0-9]{40}$/.test(line.sha))
    )
      fail("blame_unavailable", 409);
    return { ...result, revision: base.hashes[name], modified: file.revision !== base.hashes[name] };
  }
  async function diff(owner, filename) {
    await publicationSnapshot(owner);
    return lock(owner, async dir => {
      const name = relative(filename);
      const baseline = JSON.parse(await fs.readFile(path.join(dir, ".baseline.json"), "utf8"));
      let original = Buffer.alloc(0);
      let modified = Buffer.alloc(0);
      if (Object.hasOwn(baseline.hashes, name)) {
        const target = path.join(await sourceDirectory(undefined, baseline.sha), name);
        if ((await fs.realpath(target)) !== target || !(await fs.stat(target)).isFile()) fail("invalid_path");
        original = await fs.readFile(target);
        if (hash(original) !== baseline.hashes[name]) fail("publish_stale", 409);
      }
      try {
        modified = await download(owner, name);
      } catch (error) {
        if (error.code !== "ENOENT" && error.message !== "code_editor.missing") throw error;
      }
      const text = bytes =>
        bytes.length <= editorPolicy.cap(MAX_FILE) &&
        !bytes.includes(0) &&
        Buffer.from(bytes.toString("utf8")).equals(bytes);
      return {
        path: name,
        baseSha: baseline.sha,
        ...(text(original) && text(modified)
          ? { original: original.toString("utf8"), modified: modified.toString("utf8") }
          : { binary: true, originalSize: original.length, modifiedSize: modified.length })
      };
    });
  }
  // Match the private draft to its Git snapshot without rebasing or populating the workspace.
  async function workflowCases(owner, file, sha) {
    const selected = require("./ciSelection");
    if (!selected.selectable(file)) fail("invalid_path");
    const baseline = await readState(owner, ".baseline.json");
    if (!sha || sha !== baseline.sha || !baseline.hashes?.[file]) return { synced: false, cases: [] };
    const entry = await read(owner, file);
    if (entry.revision !== baseline.hashes[file]) return { synced: false, cases: [] };
    return { synced: true, cases: selected.cases(entry.content) };
  }
  async function workflowIndex(owner, { details = false } = {}) {
    const baseline = await readState(owner, ".baseline.json");
    const folder = ".github/workflows";
    const files = await entries(owner, folder).catch(error => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const studio = require("./workflowStudio");
    const baseSha = await workspaceBase(owner);
    const rows = [];
    // On-demand local metadata only. Do not enumerate via GitHub or send script bodies in the index.
    let bytes = 0;
    for (const file of files) {
      if (file.directory || !studio.workflowPath.test(file.path)) continue;
      const row = { path: file.path, tracked: Object.hasOwn(baseline.hashes || {}, file.path) };
      rows.push(row);
      if (!details || file.size > studio.limit || rows.length > 120 || (bytes += file.size) > 2048 * 1024) continue;
      try {
        const { content, revision } = await read(owner, file.path);
        const parsed = studio.inspect(content);
        row.modified = row.tracked && baseline.hashes[file.path] !== revision;
        if (!parsed.issues.length) {
          row.name = parsed.name;
          row.events = parsed.triggers.map(t => t.event.slice(0, 60)).slice(0, 32);
          row.runners = [...new Set(parsed.jobs.flatMap(j => j.runners))].slice(0, 32);
          row.calls = parsed.calls.slice(0, 32);
        }
      } catch (error) {
        if (![400, 404, 413].includes(error.statusCode)) throw error;
      }
    }
    if (details && baseSha !== (await workspaceBase(owner))) fail("conflict", 409);
    return { baseSha, files: rows };
  }
  async function publicationComplete(owner, state) {
    return lock(owner, async dir => {
      if (state.binding) await require("./ciEconomy").assertCurrent(state.binding);
      if (state.id) {
        const current = JSON.parse(await fs.readFile(path.join(dir, ".publication.json"), "utf8"));
        if (current.id !== state.id) fail("busy", 409);
      }
      if (!/^[a-f0-9]{40}$/.test(state.result?.mergeSha || "")) fail("publish_stale", 409);
      await atomic(
        path.join(dir, ".baseline.json"),
        JSON.stringify({ sha: state.result.mergeSha, repository: !!state.binding, hashes: state.hashes })
      );
    });
  }
  return {
    assistant,
    rooms,
    ...project.api,
    ...diagnostics.api,
    ...branches.api,
    ...batches.api,
    ...sessions.api,
    ...library.api,
    ...checkpoints.api,
    toolState,
    toolSnapshot,
    toolImport,
    diff,
    blame: batches.protect(blame),
    publication,
    workspaceBase,
    workflowIndex: batches.protect(workflowIndex),
    workflowCases: batches.protect(workflowCases),
    publicationSnapshot,
    conflictView,
    resolveConflict,
    publicationComplete,
    source,
    entries: batches.protect(entries),
    read: batches.protect(read),
    save,
    create,
    upload,
    move,
    copy,
    remove,
    removeDirectory,
    history: batches.protect(history),
    version: batches.protect(version),
    seed,
    sync,
    syncStatus: batches.protect(syncStatus),
    resolveSync,
    clearDraft,
    extract,
    download: batches.protect(download),
    metadata: batches.protect(metadata),
    archive: batches.protect(archive),
    search: batches.protect(search)
  };
}
async function analyze(input, format = false) {
  if (typeof input.content !== "string" || Buffer.byteLength(input.content) > editorPolicy.cap(MAX_FILE))
    fail("file_too_large", 413);
  relative(input.path);
  try {
    if (/\.ejs$/i.test(input.path)) {
      ejs.compile(input.content, { filename: input.path, client: true });
      return { supported: true, diagnostics: [], content: input.content, formatted: false };
    }
    if (/\.php$/i.test(input.path)) {
      // Lint only; user code is never executed.
      const temp = path.join(os.tmpdir(), "code-lint-" + crypto.randomUUID() + ".php");
      try {
        await fs.writeFile(temp, input.content, { mode: 0o600, flag: "wx" });
        await exec("php", ["-n", "-l", temp], { timeout: 4000, maxBuffer: 8192 });
        return { supported: true, diagnostics: [], content: input.content, formatted: false };
      } catch (error) {
        if (error.code === "ENOENT") return { supported: false, diagnostics: [], formatted: false };
        const message = String(error.stdout || error.stderr || error.message)
          .replaceAll(temp, input.path)
          .slice(0, 1000);
        return {
          supported: true,
          diagnostics: [
            {
              message: require("./codeEditorDiagnostics").message(message),
              line: Number(message.match(/on line (\d+)/)?.[1] || 1),
              column: 1
            }
          ],
          formatted: false
        };
      } finally {
        await fs.rm(temp, { force: true });
      }
    }
    const info = await prettier.getFileInfo(input.path);
    if (!info.inferredParser) return { supported: false, diagnostics: [], formatted: false };
    const content = await prettier.format(input.content, { parser: info.inferredParser, tabWidth: 2 });
    return { supported: true, diagnostics: [], content: format ? content : input.content, formatted: format };
  } catch (error) {
    return {
      supported: true,
      diagnostics: [
        {
          message: require("./codeEditorDiagnostics").message(error.message),
          line: error.loc?.start?.line || error.loc?.line || 1,
          column: error.loc?.start?.column || error.loc?.column || 1
        }
      ],
      formatted: false
    };
  }
}
module.exports = { ...createService(), createService, analyze, relative, MAX_FILE, MAX_UPLOAD };
