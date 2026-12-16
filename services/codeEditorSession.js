"use strict";
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const path = require("node:path");
const policy = require("./adminEditorPolicy");

const lifetime = 7 * 24 * 3600000;
const revision = () => crypto.randomBytes(16).toString("hex");
const integer = (value, fallback = 0) =>
  Number.isSafeInteger(value) && value >= fallback && value <= 0x7fffffff ? value : fallback;
const position = value => ({ lineNumber: integer(value?.lineNumber, 1), column: integer(value?.column, 1) });
const storage = dir => path.join(path.dirname(dir), ".workspace", path.basename(dir), "sessions");

async function persist(dir, file, state) {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const next = path.join(dir, "." + revision() + ".tmp");
  try {
    const handle = await fs.open(next, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify(state));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(next, file);
    const parent = await fs.open(dir, "r");
    try {
      await parent.sync();
    } finally {
      await parent.close();
    }
  } finally {
    await fs.rm(next, { force: true });
  }
}

module.exports = function createSessions({ barrier, relative, hash, fail, source, maxFile, maxUpload }) {
  async function key(owner, device, force) {
    if (typeof device !== "string" || !/^[a-f0-9]{24}$/i.test(device)) fail("invalid_path");
    const identity = await source(owner, force);
    return hash(JSON.stringify(["editor-session-v1", String(owner), device, identity, policy.unlimited()]));
  }
  async function current(dir, scope) {
    const file = path.join(storage(dir), scope + ".json");
    const state = await fs
      .readFile(file, "utf8")
      .then(JSON.parse)
      .catch(error => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
    if (state && state.scope !== scope) fail("session_changed", 409);
    return {
      file,
      state: state && state.time + lifetime > Date.now() ? state : { scope, revision: null, tabs: [], time: null }
    };
  }
  function metadata(state) {
    return {
      scope: state.scope,
      revision: state.revision,
      time: state.time,
      nonce: state.nonce,
      recent: state.recent || [],
      count: state.tabs.length,
      dirty: state.tabs.filter(t => t.content !== undefined).length
    };
  }
  function validate(input, state) {
    if (input?.scope !== state.scope || input.revision !== state.revision) fail("session_changed", 409);
  }
  async function sessionInfo(owner, device) {
    const scope = await key(owner, device, true);
    return barrier(owner, false, async dir => metadata((await current(dir, scope)).state));
  }
  async function restoreSession(owner, device, input) {
    const scope = await key(owner, device, true);
    return barrier(owner, false, async dir => {
      const { state } = await current(dir, scope);
      validate(input, state);
      return state;
    });
  }
  function snapshot(scope, input, previous) {
    const state = { scope, revision: revision(), time: Date.now(), tabs: [], active: null };
    if (input.clear === true) return state;
    if (typeof input.nonce === "string" && /^[a-f0-9-]{36}$/.test(input.nonce)) state.nonce = input.nonce;
    if (!Array.isArray(input.tabs) || input.tabs.length > policy.cap(100)) fail("invalid_path");
    const names = new Set();
    const existing = new Map(previous.tabs.map(tab => [tab.path, tab]));
    let size = 0;
    for (const item of input.tabs) {
      const name = relative(item?.path);
      if (names.has(name) || typeof item.revision !== "string" || !/^[a-f0-9]{64}$/.test(item.revision))
        fail("invalid_path");
      names.add(name);
      const tab = {
        path: name,
        revision: item.revision,
        position: position(item.position),
        scrollTop: integer(item.scrollTop),
        scrollLeft: integer(item.scrollLeft)
      };
      const prior = existing.get(name);
      if (
        item.reuse === true &&
        (item.content !== undefined || prior?.revision !== item.revision || prior?.content === undefined)
      )
        fail("session_changed", 409);
      const content = item.reuse === true ? prior.content : item.content;
      if (content !== undefined) {
        if (typeof content !== "string" || content.includes("\0") || !content.isWellFormed()) fail("binary");
        const bytes = Buffer.byteLength(content);
        size += bytes;
        if (bytes > policy.cap(maxFile) || size > policy.cap(maxUpload)) fail("file_too_large", 413);
        tab.content = content;
      }
      state.tabs.push(tab);
    }
    if (state.tabs.length && !names.has(input.active)) fail("invalid_path");
    if (state.tabs.length) state.active = input.active;
    if (input.recent !== undefined) {
      if (!Array.isArray(input.recent) || input.recent.length > 15) fail("invalid_path");
      state.recent = [...new Set(input.recent.map(name => relative(name)))];
    }
    if (input.panes) {
      const { focus, views } = input.panes;
      if (![0, 1].includes(focus) || !Array.isArray(views) || views.length !== 2 || views[focus]?.path !== state.active)
        fail("invalid_path");
      state.panes = {
        focus,
        views: views.map(view => {
          if (!names.has(view?.path)) fail("invalid_path");
          return {
            path: view.path,
            position: position(view.position),
            scrollTop: integer(view.scrollTop),
            scrollLeft: integer(view.scrollLeft)
          };
        })
      };
    }
    return state;
  }
  async function saveSession(owner, device, input) {
    const scope = await key(owner, device, false);
    return barrier(owner, true, async dir => {
      const { state, file } = await current(dir, scope);
      validate(input, state);
      const next = snapshot(scope, input, state);
      await persist(storage(dir), file, next);
      // Reclaim expired copies and abandoned temporary files only under the workspace barrier.
      for (const name of await fs.readdir(storage(dir))) {
        if (!/^(?:[a-f0-9]{64}\.json|\.[a-f0-9]{32}\.tmp)$/.test(name)) continue;
        const old = path.join(storage(dir), name);
        if (old !== file && (await fs.lstat(old)).mtimeMs + lifetime <= Date.now()) await fs.rm(old, { force: true });
      }
      return metadata(next);
    });
  }
  return {
    api: { sessionInfo, restoreSession, saveSession },
    clear: dir => fs.rm(storage(dir), { recursive: true, force: true })
  };
};
