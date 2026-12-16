"use strict";
const { Worker } = require("node:worker_threads");
const policy = require("./adminEditorPolicy");
const { wordBefore, wordAfter } = require("./codeEditorRegex");
const escape = text => text.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
let workers = 0;
function compileExclusions(raw, relative, fail) {
  if (!raw) return () => false;
  if (typeof raw !== "string" || raw.length > 2000) fail("search_filter");
  const { RE2 } = require("re2-wasm");
  const patterns = [];
  for (const value of raw.split(",")) {
    const item = value.trim().replace(/\/+$/, "");
    if (!item) continue;
    relative(item);
    const pattern = item
      .split(/(\*\*\/|\*\*|\*|\?)/)
      .map(token => {
        if (token === "**/") return "(?:.*/)?";
        if (token === "**") return ".*";
        if (token === "*") return "[^/]*";
        if (token === "?") return "[^/]";
        return escape(token);
      })
      .join("");
    patterns.push(new RE2((item.includes("/") ? "^" : "(?:^|/)") + pattern + "(?:$|/)", "u"));
  }
  return name => patterns.some(p => p.test(name));
}
function regexWorker(query, matchCase, signal, fail) {
  if (workers >= 4) fail("busy", 409);
  const worker = new Worker(require.resolve("./codeEditorRegex"), {
    env: {},
    execArgv: [],
    workerData: { codeEditorRegex: true, query, matchCase },
    resourceLimits: { maxOldGenerationSizeMb: 96 }
  });
  workers++;
  let waiting,
    ended = false;
  const reply = value => {
    if (waiting) {
      waiting(value);
      waiting = null;
    }
  };
  worker.on("message", reply);
  const stop = () => {
    ended = true;
    reply({ error: "search_timeout" });
  };
  worker.once("error", stop);
  worker.once("exit", () => {
    workers--;
    stop();
  });
  async function run(input) {
    if (signal?.aborted) fail("search_cancelled", 409);
    if (ended) fail("search_timeout", 408);
    const { resolve, promise } = Promise.withResolvers();
    const cancel = () => resolve({ error: "search_cancelled" });
    const timer = setTimeout(() => resolve({ error: "search_timeout" }), 5000);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      waiting = resolve;
      if (input) worker.postMessage(input);
      const result = await promise;
      if (result.error) fail(result.error, result.error === "search_timeout" ? 408 : 400);
      return result.matches;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  }
  return { run, close: () => worker.terminate() };
}
function literalMatches(pattern, text, from, word, limit) {
  pattern.lastIndex = from;
  const found = [];
  for (const hit of text.matchAll(pattern)) {
    const start = hit.index,
      end = start + hit[0].length;
    if (word && (wordBefore(text, start) || wordAfter(text, end))) continue;
    found.push([start, end]);
    if (found.length >= limit) break;
  }
  return found;
}
module.exports = function createSearch({ relative, fail, entries, read, hash, maxFile }) {
  return async function search(owner, query, mode = "content", options = {}) {
    const { word = false, regex = false, folder = "", exclude = "", matchCase = false, signal } = options;
    if (
      typeof query !== "string" ||
      !query ||
      query.length > policy.cap(120) ||
      !query.isWellFormed() ||
      query.includes("\0")
    )
      fail("invalid_path");
    if (
      [word, regex, matchCase].some(flag => typeof flag !== "boolean") ||
      typeof exclude !== "string" ||
      typeof folder !== "string"
    )
      fail("search_filter");
    if ((word || regex || folder || exclude) && process.env.CODE_EDITOR_ADVANCED_SEARCH === "off")
      fail("search_disabled", 409);
    const until = Date.now() + 30000;
    const check = () => {
      if (signal?.aborted) fail("search_cancelled", 409);
      if (Date.now() > until) fail("search_timeout", 408);
    };
    check();
    const prefix = relative(folder.trim().replace(/\/+$/, ""), true);
    if (folder.trim().startsWith("/")) fail("search_filter");
    const ignore = compileExclusions(exclude, relative, fail);
    const all = (await entries(owner, prefix, true, check)).filter(e => !e.directory);
    const reasons = { excluded: 0, large: 0, binary: 0 };
    const files = all.filter(file => {
      if (ignore(file.path)) {
        reasons.excluded++;
        return false;
      }
      if (file.size > policy.cap(maxFile)) {
        reasons.large++;
        return false;
      }
      return true;
    });
    if (mode === "path") {
      const needle = query.trim().toLowerCase();
      if (!needle) fail("invalid_path");
      const matches = files.filter(file => file.path.toLowerCase().includes(needle));
      const rank = file =>
        file.name.toLowerCase() === needle ? 0 : file.name.toLowerCase().startsWith(needle) ? 1 : 2;
      matches.sort((a, b) => rank(a) - rank(b));
      return { matches: matches.slice(0, 50).map(file => ({ path: file.path })), limited: matches.length > 50 };
    }
    const matches = [];
    let fileCount = 0,
      skipped = all.length - files.length;
    const limit = policy.unlimited() ? 1000 : 100;
    const cursorKey = name =>
      hash(JSON.stringify([String(owner), query, matchCase, regex, word, prefix, exclude, name]));
    let first = 0,
      resume;
    if (options.cursor !== undefined) {
      if (
        !policy.unlimited() ||
        typeof options.cursor !== "string" ||
        !/^[a-f0-9]{64}\.[a-f0-9]{64}\.\d{1,12}$/.test(options.cursor)
      )
        fail("invalid_path");
      resume = options.cursor.split(".");
      first = files.findIndex(entry => cursorKey(entry.path) === resume[0]);
      if (first < 0) fail("conflict", 409);
    }
    const worker = regex ? regexWorker(query, matchCase, signal, fail) : null;
    try {
      if (worker) await worker.run();
      const pattern = regex ? null : new RegExp(escape(query), matchCase ? "gu" : "giu");
      for (const entry of files.slice(first)) {
        check();
        let file;
        try {
          file = await read(owner, entry.path);
        } catch (error) {
          if (!["code_editor.binary", "code_editor.file_too_large"].includes(error.i18nKey)) throw error;
          if (resume) fail("conflict", 409);
          reasons[error.i18nKey === "code_editor.binary" ? "binary" : "large"]++;
          skipped++;
          continue;
        }
        if (resume && file.revision !== resume[1]) fail("conflict", 409);
        const text = file.content;
        const from = resume ? Number(resume[2]) : 0;
        if (from > text.length) fail("conflict", 409);
        const count = limit + 1 - matches.length;
        const ranges = worker
          ? await worker.run({ text, from, word, limit: count })
          : literalMatches(pattern, text, from, word, count);
        let line = 1,
          lineStart = 0,
          lineEnd = -1,
          counted = false;
        const key = cursorKey(entry.path);
        for (const [start, end] of ranges) {
          if (resume && start !== from) fail("conflict", 409);
          resume = undefined;
          if (matches.length >= limit) {
            const result = { matches, fileCount, skipped, reasons, limited: true };
            if (policy.unlimited()) result.next = [key, file.revision, start].join(".");
            return result;
          }
          if (!counted) fileCount++;
          counted = true;
          if (lineEnd < 0) lineEnd = text.indexOf("\n");
          while (lineEnd >= 0 && lineEnd < start) {
            line++;
            lineStart = lineEnd + 1;
            lineEnd = text.indexOf("\n", lineStart);
          }
          if (lineEnd < 0) lineEnd = text.length;
          const sample = Math.max(lineStart, start - 80);
          matches.push({
            path: entry.path,
            revision: file.revision,
            line,
            column: start - lineStart + 1,
            start,
            end,
            token: hash([key, file.revision, start, end].join(".")),
            text: text.slice(sample, Math.min(lineEnd, sample + 200))
          });
        }
        if (resume) fail("conflict", 409);
      }
      check();
      return { matches, fileCount, skipped, reasons, limited: false };
    } finally {
      if (worker) await worker.close();
    }
  };
};
