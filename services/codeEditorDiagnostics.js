"use strict";
const path = require("node:path");
const fs = require("node:fs/promises");
const policy = require("./adminEditorPolicy");
const { privateDir, workspace, optional, durable } = require("./codeEditorStorage");
const storage = dir => path.join(workspace(dir), "diagnostics");
const valid = id => typeof id === "string" && /^[a-f0-9]{24}$/.test(id);
const key = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
const lifetime = 7 * 86400000;
function message(value) {
  const line = String(value ?? "")
    .slice(0, 4096)
    .split(/[\r\n]/, 1)[0]
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]|[\x00-\x1f\x7f]/g, " ")
    .trim();
  if (!line) return "";
  if (
    /-----BEGIN|-----END|authorization|(?:secret|token|password|credential|cookie|private[_-]?key|api[_-]?key)\s*["']?\s*[:=]|(?:^|\s)bearer\s|github_pat_|gh[pousr]_|sk-[\w-]{10,}|\beyJ[\w-]+\.[\w-]+|[A-Za-z0-9+/=_-]{80,}/i.test(
      line
    )
  )
    return "[redacted]";
  return require("./adminAssistantSanitize").redact(line).slice(0, 320);
}
const position = value =>
  Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= 2147483647 ? Number(value) : null;
function collect(relative) {
  const seen = new Set();
  const report = { items: [], duplicates: 0, invalid: 0, truncated: false, skipped: 0 };
  function add(row) {
    const text = message(row.message);
    if (!text) return;
    let name;
    if (row.path !== undefined) {
      try {
        name = relative(row.path);
        if (!position(row.line) || !position(row.column ?? 1)) throw Error();
      } catch {
        report.invalid++;
        return;
      }
    }
    const item = {
      source: row.source,
      severity: ["warning", "info"].includes(row.severity) ? row.severity : "error",
      message: text,
      ...(name ? { path: name, line: position(row.line), column: position(row.column ?? 1) } : {})
    };
    const fingerprint = require("node:crypto")
      .createHash("sha256")
      .update(JSON.stringify([item, row.message]))
      .digest("hex");
    if (seen.has(fingerprint)) {
      report.duplicates++;
      return;
    }
    seen.add(fingerprint);
    if (report.items.length >= 500) {
      report.truncated = true;
      return;
    }
    report.items.push(item);
  }
  function log(source, data) {
    report.truncated ||= !!(data.truncated || data.next);
    for (const raw of data.lines || []) {
      if (typeof raw !== "string") continue;
      const line = raw
        .slice(0, 1024)
        .trim()
        .replace(/^\[([0-9T:.Z-]+)\]\s+/, "");
      const directive = /^::(error|warning|notice)\s+([^:]+)::(.*)$/i.exec(line);
      if (directive) {
        const fields = Object.fromEntries(directive[2].split(",").map(pair => pair.split("=", 2)));
        add({
          source,
          path: fields.file,
          line: fields.line,
          column: fields.col || 1,
          severity: directive[1] === "notice" ? "info" : directive[1],
          message: directive[3]
        });
        continue;
      }
      const match = /^(.{1,500}?)(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\))\s*[: -]\s*(.+)$/.exec(line);
      if (match) {
        add({
          source,
          path: match[1].replace(/^\.\//, ""),
          line: match[2] || match[4],
          column: match[3] || match[5] || 1,
          severity: /^warn/i.test(match[6]) ? "warning" : "error",
          message: match[6]
        });
      } else if (/^(?:not ok \d+|error\b|warning\b|fail(?:ed)?\b)/i.test(line))
        add({ source, message: line, severity: /^warn/i.test(line) ? "warning" : "error" });
    }
  }
  return { report, add, log };
}
module.exports = function createDiagnostics({
  relative,
  entries,
  read,
  hash,
  fail,
  analyze,
  source,
  root,
  batches,
  maxFile,
  publication,
  workspaceBase
}) {
  const scope = async owner => hash(JSON.stringify([String(owner), await source(owner, true), policy.unlimited()]));
  async function record(dir, owner, id, snapshot) {
    if (!valid(id)) fail("invalid_path");
    const store = storage(dir);
    await privateDir(store);
    for (const old of await fs.readdir(store)) {
      if (!valid(old)) continue;
      const item = path.join(store, old);
      if ((await fs.stat(item)).mtimeMs + lifetime <= Date.now()) await fs.rm(item, { recursive: true, force: true });
    }
    const dest = path.join(store, id);
    const meta = { id, time: Date.now(), scope: await scope(owner), baseSha: snapshot.baseSha, files: [] };
    if (
      snapshot.binding &&
      meta.scope !==
        hash(JSON.stringify([String(owner), require("./ciEconomy").sourceKey(snapshot.binding), policy.unlimited()]))
    )
      fail("release_target_changed", 409);
    await fs.mkdir(dest, { mode: 0o700 });
    try {
      for (const file of snapshot.files) {
        if (file.base64 === null) continue;
        const bytes = Buffer.from(file.base64, "base64");
        if (bytes.length > maxFile || bytes.includes(0) || !Buffer.from(bytes.toString("utf8")).equals(bytes)) continue;
        const name = relative(file.path);
        const revision = hash(bytes);
        await durable(path.join(dest, hash(name)), bytes);
        meta.files.push({ path: name, revision });
      }
      await durable(path.join(dest, "index.json"), JSON.stringify(meta));
    } catch (error) {
      await fs.rm(dest, { recursive: true, force: true });
      throw error;
    }
  }
  async function evidence(owner, id) {
    if (!valid(id)) fail("invalid_path");
    const state = await publication(owner);
    const receipt = [state.result, ...(state.history || [])].find(item => item?.id === id);
    if (!receipt) fail("missing", 404);
    const dir = path.join(storage(await root(owner)), id);
    const raw = await optional(fs.readFile(path.join(dir, "index.json"), "utf8"));
    const meta = raw && JSON.parse(raw);
    if (meta && (meta.id !== id || meta.scope !== (await scope(owner)))) fail("release_target_changed", 409);
    const active = meta && meta.time + lifetime > Date.now() ? meta : null;
    return {
      receipt,
      dir,
      meta: active,
      files: new Map((active?.files || []).map(file => [file.path, file.revision]))
    };
  }
  const checkedContent = batches.protect(async (owner, id, filename) => {
    const name = relative(filename);
    const { dir, files } = await evidence(owner, id);
    if (!files.has(name)) fail("checked_expired", 410);
    const bytes = await fs.readFile(path.join(dir, hash(name)));
    if (hash(bytes) !== files.get(name)) fail("conflict", 409);
    return { content: bytes.toString("utf8"), revision: files.get(name) };
  });
  const scanDraft = batches.protect(async (owner, folder = "", cursor = 0, signal) => {
    if (!Number.isSafeInteger(cursor) || cursor < 0) fail("invalid_path");
    const all = (await entries(owner, relative(folder, true), true)).filter(
      e => !e.directory && /\.(?:[cm]?[jt]sx?|json|ejs|php|css|html|ya?ml)$/i.test(e.path)
    );
    const { report, add } = collect(relative);
    const revisions = new Map();
    const texts = new Map();
    const start = Date.now();
    let index = cursor,
      total = 0;
    for (; index < all.length; index++) {
      if (signal?.aborted) fail("search_cancelled", 409);
      const file = all[index];
      if (index > cursor && (index - cursor >= 16 || Date.now() - start > 3500 || total + file.size > 2 * maxFile))
        break;
      if (file.size > maxFile) {
        report.skipped++;
        continue;
      }
      try {
        const current = await read(owner, file.path);
        total += file.size;
        const data = await analyze(current);
        if (!data.supported) {
          report.skipped++;
          continue;
        }
        revisions.set(file.path, current.revision);
        for (const error of data.diagnostics || []) {
          add({ ...error, source: "syntax", path: file.path });
          texts.set(file.path, current.content);
        }
      } catch (error) {
        if (!["code_editor.binary", "code_editor.missing", "code_editor.file_too_large"].includes(error.i18nKey))
          throw error;
        report.skipped++;
      }
    }
    return {
      ...report,
      items: report.items.map(item => ({ ...item, revision: revisions.get(item.path) })),
      checked: [...texts].map(([path, content]) => ({ path, content })),
      cursor: index < all.length ? index : null,
      scanned: index,
      total: all.length
    };
  });
  async function reportDiagnostics(owner, id, includeCI) {
    const { report, add, log } = collect(relative);
    let receipt,
      meta,
      files = new Map();
    if (id) {
      ({ receipt, meta, files } = await batches.barrier(owner, false, () => evidence(owner, id)));
      if (meta) {
        const publisher = require("./codeEditorPublish");
        for (const phase of ["checks", "tests", "build", "push"]) {
          try {
            log(phase, await publisher.log(owner, phase, "0", id));
          } catch {
            report.truncated = true;
          }
        }
      } else report.expired = true;
    }
    const base = await batches.barrier(owner, false, () => workspaceBase(owner));
    const sha = receipt?.sha || receipt?.baseSha || base;
    if (includeCI && key(sha) && (!id || (meta && receipt?.sha))) {
      const economy = require("./ciEconomy");
      try {
        const source = await economy.runs();
        const runs = source.runs.filter(
          run =>
            run.sha === sha && ["failure", "timed_out", "action_required", "startup_failure"].includes(run.conclusion)
        );
        report.truncated ||= runs.length > 3;
        for (const run of runs.slice(0, 3)) {
          const data = await economy.jobs(run);
          economy.requireSource(source, data);
          if (run.sha !== data.sha) fail("release_target_changed", 409);
          report.truncated ||= !!(data.truncated || data.detailsTruncated);
          for (const job of data.jobs) {
            if (!["failure", "timed_out", "action_required", "startup_failure"].includes(job.conclusion)) continue;
            report.truncated ||= !!(job.stepsTruncated || job.annotationsTruncated);
            if (!job.errors?.length) add({ source: "ci", message: job.name || run.path });
            for (const [index, value] of (job.errors || []).entries()) {
              const location = job.locations?.[index];
              if (location?.path)
                add({
                  source: "ci",
                  path: location.path,
                  line: location.line,
                  column: location.column,
                  message: value
                });
              else {
                const count = report.items.length + report.duplicates + report.invalid;
                log("ci", { lines: [value] });
                if (count === report.items.length + report.duplicates + report.invalid)
                  add({ source: "ci", message: value });
              }
            }
          }
        }
        await economy.assertCurrent(source);
      } catch {
        report.ciUnavailable = true;
        report.items = report.items.filter(row => row.source !== "ci");
      }
    }
    return batches.barrier(owner, false, async dir => {
      if (id && meta && meta.scope !== (await scope(owner))) fail("release_target_changed", 409);
      const baseline = await optional(fs.readFile(path.join(dir, ".baseline.json"), "utf8"));
      const known = baseline && JSON.parse(baseline);
      const current = new Map();
      for (const item of report.items) {
        if (!item.path) continue;
        if (!current.has(item.path)) current.set(item.path, await read(owner, item.path).catch(() => null));
        const file = current.get(item.path);
        const checked = files.get(item.path);
        const original =
          known?.sha === sha && Object.hasOwn(known.hashes || {}, item.path) ? known.hashes[item.path] : undefined;
        item.revision = checked || original;
        item.stale = !file || !item.revision || file.revision !== item.revision;
        if (checked) item.receipt = id;
      }
      return { ...report, sha, base };
    });
  }
  return {
    api: { scanDraft, checkedContent, reportDiagnostics },
    record,
    clear: dir => fs.rm(storage(dir), { force: true, recursive: true })
  };
};
module.exports.message = message;
module.exports.collect = collect;
