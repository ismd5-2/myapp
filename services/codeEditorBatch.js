"use strict";

// The draft remains a directory. An OS-held SQLite lock excludes readers while a
// batch is being installed. The durable .lock file, not the lock lifetime, decides
// recovery after a process or host restart.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const policy = require("./adminEditorPolicy");
const PREVIEW = 15 * 60000;
const UNDO = 24 * 3600000;
const { constants: bufferLimits } = require("node:buffer");
const { workspace: state, validId, privateDir, optional, durable, flush } = require("./codeEditorStorage");

module.exports = function createBatches({
  root,
  resolve,
  relative,
  read,
  search,
  capacity,
  hash,
  fail,
  assertWritable,
  sourceScope,
  verifyProject,
  verifyPreview,
  maxUpload,
  maxEntries,
  maxFile
}) {
  const store = dir => path.join(state(dir), "operations");
  const folder = (dir, id) => {
    if (!validId(id)) fail("invalid_path");
    return path.join(store(dir), id);
  };
  const scope = async owner => hash(JSON.stringify([String(owner), policy.unlimited(), await sourceScope(owner)]));
  const historyDir = (dir, file) => path.join(dir, ".history", hash(file.path));
  const barrier = async (owner, exclusive, work) => {
    if (exclusive) assertWritable();
    const dir = await root(owner);
    const marker = path.join(dir, ".lock");
    await privateDir(state(dir));
    const { DatabaseSync } = require("node:sqlite");
    const guard = new DatabaseSync(path.join(state(dir), "barrier.sqlite"));
    // Shared locks are compatible with ordinary saves and the existing directory
    // lock. An exclusive lock is automatically released even on SIGKILL.
    try {
      guard.exec(exclusive ? "BEGIN EXCLUSIVE" : "BEGIN; SELECT count(*) FROM sqlite_master");
      let lock = await optional(fs.lstat(marker));
      if (lock?.isFile() && !exclusive) {
        assertWritable();
        guard.exec("ROLLBACK; BEGIN EXCLUSIVE");
        lock = await optional(fs.lstat(marker));
      }
      if (lock?.isFile()) await recover(owner, dir);
      else if (lock && (exclusive || !lock.isDirectory())) fail("busy", 409);
      return await work(dir);
    } catch (error) {
      if (error.code === "ERR_SQLITE_ERROR" && [5, 6].includes(error.errcode)) fail("busy", 409);
      throw error;
    } finally {
      guard.close();
    }
  };
  const protect =
    fn =>
    (owner, ...args) =>
      barrier(owner, false, () => fn(owner, ...args));
  async function load(dir, id) {
    const location = folder(dir, id);
    const raw = await optional(fs.readFile(path.join(location, "plan.json"), "utf8"));
    if (!raw) fail("batch_missing", 404);
    const plan = JSON.parse(raw);
    if (plan.id !== id || !Array.isArray(plan.files)) fail("batch_recovery", 503);
    const applied = await optional(fs.stat(path.join(location, "apply.done")));
    const undone = await optional(fs.stat(path.join(location, "undo.done")));
    const status = undone ? "undone" : applied ? "committed" : "preview";
    const expiresAt = applied ? applied.mtimeMs + UNDO : Math.min(plan.expiresAt ?? Infinity, plan.created + PREVIEW);
    return { plan, location, status, expiresAt, digest: hash(raw) };
  }
  async function authorized(owner, dir, id) {
    const batch = await load(dir, id);
    if (batch.expiresAt <= Date.now()) fail("batch_expired", 410);
    if (batch.plan.scope !== (await scope(owner))) fail("release_target_changed", 409);
    return batch;
  }
  function summary(batch, extra = {}) {
    const { plan, status, expiresAt } = batch;
    return {
      id: plan.id,
      kind: plan.kind,
      status,
      expiresAt,
      count: plan.count,
      skipped: plan.skipped,
      files: plan.files.map(file => ({
        path: file.path,
        count: file.count,
        before: file.before,
        after: file.after,
        binary: file.binary,
        beforeExecutable: !!(file.mode & 0o111),
        afterExecutable: !!(modeFor(file, "after") & 0o111)
      })),
      changed: false,
      ...extra
    };
  }
  async function checkSpace(dir, bytes) {
    const { bsize, bavail } = await fs.statfs(dir);
    if (bytes > bavail * bsize) fail("quota", 413);
  }
  async function prune(dir) {
    let retained = 0;
    const list = (await optional(fs.readdir(store(dir)))) || [];
    for (const id of list.filter(validId)) {
      const location = folder(dir, id);
      const applied = await optional(fs.stat(path.join(location, "apply.done")));
      const stamp = applied || (await optional(fs.stat(location)));
      if (stamp && Date.now() - stamp.mtimeMs > (applied ? UNDO : PREVIEW)) {
        await fs.rm(location, { recursive: true, force: true });
      } else if (!policy.unlimited()) {
        const plan = await optional(fs.readFile(path.join(location, "plan.json"), "utf8"));
        if (plan) retained += JSON.parse(plan).bytes;
      }
    }
    return retained;
  }
  const fingerprint = bytes => (bytes === null ? null : hash(bytes));
  const length = bytes => bytes?.length || 0;
  const modeFor = (file, side) => (side === "after" ? (file.afterMode ?? file.mode) : file.mode);
  const binary = bytes => bytes !== null && (bytes.includes(0) || !Buffer.from(bytes.toString("utf8")).equals(bytes));
  async function onDisk(owner, name, max) {
    const filename = await resolve(owner, name);
    const stat = await optional(fs.lstat(filename));
    if (!stat) return { bytes: null, mode: null };
    if (!stat.isFile()) fail("invalid_path");
    if (stat.size > policy.cap(max)) fail("file_too_large", 413);
    return { bytes: await fs.readFile(filename), mode: stat.mode & 0o777 };
  }
  async function image(location, file, side) {
    if (file[side] === null) return null;
    const bytes = await fs.readFile(path.join(location, file.index + "-" + side));
    if (hash(bytes) !== file[side]) fail("batch_recovery", 503);
    return bytes;
  }
  async function prepare(owner, dir, kind, changes, skipped = 0, { projectRevision, expiresAt, proof } = {}) {
    const retained = await prune(dir);
    const id = crypto.randomBytes(16).toString("hex");
    const plan = {
      id,
      scope: await scope(owner),
      kind,
      projectRevision,
      proof,
      expiresAt,
      created: Date.now(),
      count: 0,
      skipped,
      bytes: 0,
      files: []
    };
    const location = folder(dir, id);
    await privateDir(store(dir));
    await fs.mkdir(location, { mode: 0o700 });
    try {
      const seen = new Set();
      let growth = 0;
      for await (const change of changes) {
        const name = relative(change.path);
        if (seen.has(name)) fail("invalid_path");
        seen.add(name);
        const raw = kind === "checkpoint";
        const { bytes: before, mode } = await onDisk(owner, name, raw ? maxUpload : maxFile);
        if (fingerprint(before) !== change.revision) fail("conflict", 409);
        if (
          !raw &&
          ((before === null && kind !== "room") ||
            binary(before) ||
            typeof change.content !== "string" ||
            change.content.includes("\0") ||
            !change.content.isWellFormed())
        )
          fail("binary");
        const after = raw ? change.bytes : Buffer.from(change.content);
        if (after !== null && !Buffer.isBuffer(after)) fail("invalid_path");
        const afterMode = after === null ? null : raw ? (change.executable ? 0o700 : 0o600) : (mode ?? 0o600);
        if (fingerprint(before) === fingerprint(after) && Boolean(mode & 0o111) === Boolean(afterMode & 0o111))
          continue;
        if (length(after) > policy.cap(raw ? maxUpload : maxFile)) fail("file_too_large", 413);
        growth += length(after) - length(before);
        const index = plan.files.length;
        plan.bytes += length(before) + length(after);
        if (retained + plan.bytes > policy.cap(512 * 1024 * 1024)) fail("quota", 413);
        await checkSpace(location, plan.bytes + length(before) + length(after));
        if (before !== null) await durable(path.join(location, index + "-before"), before);
        if (after !== null) await durable(path.join(location, index + "-after"), after);
        const count = change.ranges?.length ?? 1;
        plan.count += count;
        plan.files.push({
          index,
          path: name,
          mode,
          afterMode,
          binary: raw && (binary(before) || binary(after)),
          before: fingerprint(before),
          after: fingerprint(after),
          ranges: change.ranges,
          count
        });
      }
      if (!plan.files.length) fail("empty");
      await capacity(owner, Math.max(0, growth));
      await durable(path.join(location, "plan.json"), JSON.stringify(plan));
      for (const name of [location, store(dir), state(dir), path.dirname(state(dir)), path.dirname(dir)])
        await flush(name);
      return summary(await load(dir, id));
    } catch (error) {
      await fs.rm(location, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }
  async function previewReplacement(owner, input, signal) {
    return barrier(owner, true, async dir => {
      const { q, matchCase = false, replacement } = input;
      if (
        typeof replacement !== "string" ||
        typeof matchCase !== "boolean" ||
        replacement.includes("\0") ||
        !replacement.isWellFormed()
      )
        fail("invalid_path");
      const { word, regex, folder, exclude, selected } = input;
      if (
        selected !== undefined &&
        (!Array.isArray(selected) ||
          !selected.length ||
          selected.some(value => typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)))
      )
        fail("invalid_path");
      const result = await search(owner, q, "content", { matchCase, word, regex, folder, exclude, signal });
      const approved = selected ? new Set(selected) : null;
      if (
        approved &&
        (approved.size !== selected.length ||
          approved.size !== result.matches.filter(hit => approved.has(hit.token)).length)
      )
        fail("conflict", 409);
      if (result.limited) fail("search_limited", 409);
      const files = new Map();
      for (const hit of result.matches) {
        if (approved && !approved.has(hit.token)) continue;
        if (!files.has(hit.path)) files.set(hit.path, []);
        files.get(hit.path).push(hit);
      }
      async function* changes() {
        for (const [name, hits] of files) {
          if (signal?.aborted) fail("search_cancelled", 409);
          const original = await read(owner, name);
          const parts = [],
            ranges = [];
          let cursor = 0,
            size = 0;
          for (const hit of hits) {
            if (
              hit.revision !== original.revision ||
              hit.start < cursor ||
              hit.end > original.content.length ||
              hit.start >= hit.end
            )
              fail("conflict", 409);
            const prefix = original.content.slice(cursor, hit.start);
            size += Buffer.byteLength(prefix) + Buffer.byteLength(replacement);
            if (size > policy.cap(maxFile) || size > bufferLimits.MAX_STRING_LENGTH) fail("file_too_large", 413);
            parts.push(prefix, replacement);
            ranges.push([hit.start, hit.end]);
            cursor = hit.end;
          }
          parts.push(original.content.slice(cursor));
          yield { ...original, content: parts.join(""), ranges };
        }
      }
      return prepare(owner, dir, "replace", changes(), result.skipped);
    });
  }
  async function review(owner, dir, id, req) {
    const batch = await authorized(owner, dir, id);
    if (batch.status === "preview") await verifyPreview(owner, dir, batch.plan, req, false);
    return batch;
  }
  const batchStatus = protect(async (owner, id, req) => {
    const dir = await root(owner);
    if (id !== undefined) return summary(await review(owner, dir, id, req));
    const current = await scope(owner);
    let latest;
    for (const key of ((await optional(fs.readdir(store(dir)))) || []).filter(validId)) {
      const stamp = await optional(fs.stat(path.join(folder(dir, key), "apply.done")));
      if (!stamp || stamp.mtimeMs + UNDO <= Date.now() || stamp.mtimeMs <= latest?.time) continue;
      const batch = await load(dir, key);
      if (batch.status === "committed" && batch.plan.scope === current) latest = { time: stamp.mtimeMs, batch };
    }
    return latest ? summary(latest.batch) : { status: "empty" };
  });
  const batchDiff = protect(async (owner, id, name, conflict = false, req) => {
    const batch = await review(owner, await root(owner), id, req);
    const file = batch.plan.files.find(item => item.path === relative(name));
    if (!file) fail("batch_missing", 404);
    const reverse = batch.status === "committed";
    const original = await image(batch.location, file, reverse ? "after" : "before");
    const modified = conflict
      ? (await onDisk(owner, name, maxUpload)).bytes
      : await image(batch.location, file, reverse ? "before" : "after");
    if (binary(original) || binary(modified))
      return { binary: true, originalSize: length(original), modifiedSize: length(modified) };
    return { original: original?.toString("utf8") || "", modified: modified?.toString("utf8") || "" };
  });
  function sides(action) {
    return action === "undo" ? ["after", "before"] : ["before", "after"];
  }
  async function preflight(owner, batch, action) {
    const [from, to] = sides(action);
    let growth = 0;
    const conflicts = [];
    const max = batch.plan.kind === "checkpoint" ? maxUpload : maxFile;
    let added = 0;
    for (const file of batch.plan.files) {
      try {
        const { bytes, mode } = await onDisk(owner, file.path, max);
        if (fingerprint(bytes) !== file[from] || (bytes !== null && mode !== modeFor(file, from))) {
          conflicts.push(file.path);
          continue;
        }
        const target = await image(batch.location, file, to);
        if (length(target) > policy.cap(max)) fail("file_too_large", 413);
        growth += length(target) - length(bytes);
        added += Number(bytes === null) - Number(target === null);
      } catch (error) {
        if (
          ![
            "code_editor.missing",
            "code_editor.invalid_path",
            "code_editor.file_too_large",
            "code_editor.binary"
          ].includes(error.i18nKey) &&
          error.code !== "ENOTDIR"
        )
          throw error;
        conflicts.push(file.path);
      }
    }
    if (!conflicts.length) {
      const all = await capacity(owner, Math.max(0, growth));
      const folders = new Set(all.filter(e => e.directory).map(e => e.path));
      const extra = new Set();
      for (const file of batch.plan.files) {
        if (file[to] === null) continue;
        let parent = path.posix.dirname(file.path);
        while (parent !== ".") {
          if (!folders.has(parent)) extra.add(parent);
          parent = path.posix.dirname(parent);
        }
      }
      if (all.length + added + extra.size > policy.cap(maxEntries)) fail("quota", 413);
    }
    return conflicts;
  }
  async function stage(owner, dir, batch, action, req) {
    const { location, plan, digest } = batch;
    const [from, to] = sides(action);
    const work = path.join(location, "work");
    await fs.rm(work, { recursive: true, force: true });
    await checkSpace(location, plan.bytes);
    await fs.mkdir(work, { mode: 0o700 });
    const history = Date.now() + "-" + crypto.randomBytes(6).toString("hex");
    const directories = new Set();
    for (const file of plan.files) {
      await privateDir(historyDir(dir, file));
      if (file[from] !== null)
        await durable(
          path.join(work, "rollback-" + file.index),
          await image(location, file, from),
          modeFor(file, from)
        );
      if (file[to] !== null) {
        await durable(path.join(work, "install-" + file.index), await image(location, file, to), modeFor(file, to));
        let parent = path.posix.dirname(file.path);
        while (parent !== ".") {
          if (await optional(fs.lstat(await resolve(owner, parent)))) break;
          directories.add(parent);
          parent = path.posix.dirname(parent);
        }
      }
    }
    const manifest = {
      id: plan.id,
      action,
      history,
      digest,
      directories: [...directories].sort((a, b) => a.length - b.length)
    };
    await durable(path.join(work, "journal"), JSON.stringify(manifest));
    for (const name of [work, location, path.join(dir, ".history"), dir]) await flush(name);
    // Preparing a large batch can outlive a grant, a snapshot or the review.
    // Nothing in the editable tree has changed until this last check passes.
    if (action === "apply") await verifyPreview(owner, dir, plan, req, true);
    if (Date.now() >= batch.expiresAt) fail("batch_expired", 410);
    // A hard link publishes a complete journal without replacing an existing lock.
    await fs.link(path.join(work, "journal"), path.join(dir, ".lock"));
    return manifest;
  }
  async function install(owner, dir, batch, manifest) {
    const { location, plan } = batch;
    const { action, history } = manifest;
    const [from, to] = sides(action);
    await flush(dir);
    for (const name of manifest.directories) {
      const target = await resolve(owner, name);
      await fs.mkdir(target, { mode: 0o700 });
      await flush(path.dirname(target));
    }
    for (const file of plan.files) {
      if (file[from] !== null) {
        const versions = historyDir(dir, file);
        await fs.link(path.join(location, file.index + "-" + from), path.join(versions, history));
        await flush(versions);
      }
      const target = await resolve(owner, file.path);
      const staged = path.join(location, "work", "install-" + file.index);
      if (file[to] === null) await fs.unlink(target);
      else if (file[from] === null) await fs.link(staged, target);
      else await fs.rename(staged, target);
      await flush(path.dirname(target));
    }
    // Only this durable receipt can turn a pending operation into a committed one.
    await fs.link(path.join(location, "work", "journal"), path.join(location, action + ".done"));
    await flush(location);
  }
  async function rollback(owner, dir, batch, manifest) {
    const [from, to] = sides(manifest.action);
    for (const file of batch.plan.files) {
      const target = await resolve(owner, file.path);
      const { bytes, mode } = await onDisk(owner, file.path, Infinity);
      const matches = side => fingerprint(bytes) === file[side] && (bytes === null || mode === modeFor(file, side));
      if (!matches(from)) {
        if (!matches(to)) fail("batch_recovery", 503);
        if (file[from] === null) await fs.unlink(target);
        else {
          const restore = path.join(batch.location, "work", "rollback-" + file.index);
          if (hash(await fs.readFile(restore)) !== file[from]) fail("batch_recovery", 503);
          await fs.rename(restore, target);
        }
        await flush(path.dirname(target));
      }
      const versions = historyDir(dir, file);
      await fs.rm(path.join(versions, manifest.history), { force: true });
      await flush(versions);
    }
    for (const name of [...(manifest.directories || [])].reverse()) {
      const target = await resolve(owner, name);
      if (await optional(fs.lstat(target))) {
        await fs.rmdir(target);
        await flush(path.dirname(target));
      }
    }
  }
  async function trimHistory(dir, plan) {
    for (const file of plan.files) {
      const versions = historyDir(dir, file);
      for (const old of (await fs.readdir(versions)).sort().reverse().slice(10))
        await fs.unlink(path.join(versions, old));
    }
  }
  async function recover(owner, dir) {
    try {
      const marker = path.join(dir, ".lock");
      const raw = await fs.readFile(marker, "utf8");
      const manifest = JSON.parse(raw);
      const { id, action, history, digest } = manifest;
      if (!validId(id) || !["apply", "undo"].includes(action) || !/^\d{13}-[a-f0-9]{12}$/.test(history))
        fail("batch_recovery", 503);
      const batch = await load(dir, id);
      if (batch.digest !== digest) fail("batch_recovery", 503);
      const receipt = await optional(fs.readFile(path.join(batch.location, action + ".done"), "utf8"));
      if (receipt === null) await rollback(owner, dir, batch, manifest);
      else {
        if (receipt !== raw) fail("batch_recovery", 503);
        await flush(batch.location);
      }
      await fs.unlink(marker);
      await flush(dir);
      await fs.rm(path.join(batch.location, "work"), { recursive: true, force: true }).catch(() => {});
      if (receipt) await trimHistory(dir, batch.plan).catch(() => {});
      return receipt !== null;
    } catch {
      // Keep journal and recovery images. No caller may see an uncertain workspace.
      fail("batch_recovery", 503);
    }
  }
  async function commitBatch(owner, id, undo = false, req) {
    return barrier(owner, true, async dir => {
      const action = undo ? "undo" : "apply";
      const batch = await authorized(owner, dir, id);
      if (undo && batch.status === "preview") fail("conflict", 409);
      if (batch.status !== (undo ? "committed" : "preview")) return summary(batch);
      const conflicts = await preflight(owner, batch, action);
      if (conflicts.length) return summary(batch, { conflicts });
      if (!undo && batch.plan.kind === "rename") await verifyProject(owner, batch.plan.projectRevision);
      const manifest = await stage(owner, dir, batch, action, req);
      try {
        await install(owner, dir, batch, manifest);
      } catch (error) {
        if (!(await recover(owner, dir))) throw error;
        return summary(await load(dir, id), { changed: true });
      }
      await recover(owner, dir);
      return summary(await load(dir, id), { changed: true });
    });
  }
  return {
    barrier,
    scope,
    prepare,
    protect,
    clear: dir => fs.rm(store(dir), { recursive: true, force: true }),
    api: { previewReplacement, batchStatus, batchDiff, commitBatch }
  };
};
