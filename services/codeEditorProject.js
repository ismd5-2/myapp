"use strict";
const { Worker } = require("node:worker_threads");
const path = require("node:path");
const language = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const limits = { bytes: 3 * 1024 * 1024, files: 600, ms: 15000, heap: 256 };
let inFlight = 0;
function run(input, signal, ms) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(require.resolve("./codeEditorLanguage"), {
      env: {},
      execArgv: [],
      workerData: { ...input, codeEditorLanguage: true },
      resourceLimits: { maxOldGenerationSizeMb: limits.heap, maxYoungGenerationSizeMb: 16 }
    });
    let done = false;
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      signal?.removeEventListener("abort", cancel);
      void worker.terminate().then(() => resolve(result), reject);
    };
    const cancel = () => finish({ error: "project_cancelled" });
    const deadline = setTimeout(() => finish({ error: "project_limit" }), Math.max(1, ms));
    worker.once("message", finish);
    worker.once("error", () => finish({ error: "project_limit" }));
    worker.once("exit", () => finish({ error: "project_failed" }));
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}
module.exports = function create({ entries, read, relative, fail, batches, hash, maxFile }) {
  async function snapshot(owner, name, check = () => {}) {
    const dir = path.posix.dirname(name);
    const priority = key => (key === name ? 0 : path.posix.dirname(key) === dir ? 1 : 2);
    const tree = await entries(owner, "", true, check);
    // Custom compiler and path mappings are never executed or used to read
    // dependencies outside the draft. Refuse a semantic rename if required.
    let custom = false;
    for (const file of tree.filter(f => !f.directory && /^(?:js|ts)config(?:\.[\w-]+)?\.json$/i.test(f.name))) {
      check();
      if (file.size > 65536) {
        custom = true;
        break;
      }
      try {
        const config = await read(owner, file.path);
        if (/"(?:extends|paths|baseUrl|rootDirs|references|moduleSuffixes)"\s*:/.test(config.content)) {
          custom = true;
          break;
        }
      } catch (error) {
        if (![400, 404, 413].includes(error.statusCode)) throw error;
        custom = true;
        break;
      }
    }
    const all = tree
      .filter(f => !f.directory && language.test(f.path))
      .sort((a, b) => priority(a.path) - priority(b.path));
    let bytes = 0;
    const files = [];
    for (const file of all) {
      check();
      if (files.length >= limits.files) break;
      if (file.size > maxFile || bytes + file.size > limits.bytes) continue;
      try {
        const info = await read(owner, file.path);
        bytes += Buffer.byteLength(info.content);
        if (bytes > limits.bytes) break;
        files.push(info);
      } catch (error) {
        if (![400, 404, 413].includes(error.statusCode)) throw error;
      }
    }
    const fingerprint = hash(
      JSON.stringify(files.map(file => [file.path, file.revision]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    );
    return { files, fingerprint, bytes, total: all.length, partial: custom || files.length !== all.length };
  }
  async function verify(owner, fingerprint, check) {
    const current = await snapshot(owner, "", check);
    if (current.partial || current.fingerprint !== fingerprint) fail("conflict", 409);
  }
  async function execute(owner, input, signal, rename) {
    const { line, column, revision, next } = input;
    const name = relative(input.path);
    const action = rename ? "rename" : input.action;
    if (
      !language.test(name) ||
      ![line, column].every(n => Number.isSafeInteger(n) && n > 0) ||
      !/^[a-f0-9]{64}$/.test(revision || "") ||
      (!rename && !["definition", "references", "suggest"].includes(action))
    )
      fail("project_position");
    if (rename && (typeof next !== "string" || !next.length || next.length > 128)) fail("project_name");
    if (inFlight >= 2) fail("busy", 409);
    const started = Date.now();
    const check = () => {
      if (signal?.aborted) fail("project_cancelled", 409);
      if (Date.now() - started > limits.ms) fail("project_limit", 413);
    };
    inFlight++;
    try {
      check();
      const scope = await batches.scope(owner);
      const { files, fingerprint, total, partial, bytes } = await batches.barrier(owner, false, () =>
        snapshot(owner, name, check)
      );
      if (!files.length || files[0].path !== name) fail("project_limit", 413);
      if (files[0].revision !== revision) fail("conflict", 409);
      if (rename && partial) fail("project_partial", 409);
      check();
      const result = await run(
        { files, name, line, column, action, next: rename ? next : undefined },
        signal,
        limits.ms - (Date.now() - started)
      );
      check();
      if (result.error) fail(result.error, result.error === "project_limit" ? 413 : 400);
      if (scope !== (await batches.scope(owner))) fail("release_target_changed", 409);
      if (rename)
        return batches.barrier(owner, true, async dir => {
          await verify(owner, fingerprint, check);
          check();
          return batches.prepare(owner, dir, "rename", result.changes, 0, { projectRevision: fingerprint });
        });
      return {
        ...result,
        partial: partial || result.partial,
        scanned: files.length,
        totalFiles: total,
        bytes,
        elapsed: Date.now() - started,
        diagnostics: result.diagnostics.map(({ code, ...item }) => ({
          ...item,
          source: "project",
          severity: "error",
          message: "TS" + code
        }))
      };
    } finally {
      inFlight--;
    }
  }
  return {
    verify,
    api: {
      projectLookup: (owner, input, signal) => execute(owner, input, signal, false),
      previewRename: (owner, input, signal) => execute(owner, input, signal, true)
    }
  };
};
