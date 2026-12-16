"use strict";
window.createEditorSession = ctx => {
  const {
    App,
    editor,
    base,
    request,
    node,
    button,
    t,
    tabs,
    active,
    alive,
    changed,
    addAction,
    showDiffReview,
    mutate,
    open,
    activate,
    update,
    pauseAutosave,
    signal
  } = ctx;
  const host = node("div", "", "d-flex flex-wrap gap-2 align-items-center my-2 text-break");
  const status = node("span", "", "fs-7 text-muted");
  status.dataset.editorSession = "loading";
  status.setAttribute("role", "status");
  host.append(status);
  const restore = addAction(host, "session_restore", review);
  const discard = addAction(host, "session_discard", forget, "btn btn-sm btn-light-danger");
  const retry = addAction(host, "session_retry", () => retrySave(true));
  let current,
    pending = false,
    timer,
    reconnectTimer,
    inFlight = false,
    dirty = false,
    disposed = false,
    previous = "",
    lastAttempt,
    paused = false;
  const usable = () => alive() && !disposed;
  let acknowledged = new Map();
  const time = () => (current?.time ? new Date(current.time).toLocaleTimeString() : t("session_never"));
  function show(state) {
    if (!usable()) return;
    status.dataset.editorSession = state;
    status.classList.toggle("text-warning", ["offline", "failed", "waiting", "pending"].includes(state));
    status.textContent = t("session_" + state, {
      time: time(),
      count: current?.count || 0,
      dirty: current?.dirty || 0
    });
    restore.hidden = discard.hidden = !pending;
    retry.hidden = !["offline", "failed"].includes(state);
  }
  show("loading");
  function capture(tab) {
    const editor = ctx.currentEditor();
    if (!tab || editor.getModel() !== tab.model) return;
    tab.sessionView = {
      position: editor.getPosition(),
      scrollTop: Math.round(editor.getScrollTop()),
      scrollLeft: Math.round(editor.getScrollLeft())
    };
  }
  function signature() {
    capture(active());
    return JSON.stringify([
      active()?.path,
      ctx.panes(),
      ...Array.from(tabs.values(), tab => [
        tab.path,
        tab.revision,
        tab.model.getAlternativeVersionId(),
        tab.sessionView
      ])
    ]);
  }
  function snapshot(versions) {
    capture(active());
    return {
      scope: current.scope,
      revision: current.revision,
      nonce: crypto.randomUUID(),
      active: active()?.path || tabs.keys().next().value || null,
      panes: ctx.panes(),
      recent: ctx.explorer.recent(),
      tabs: Array.from(tabs.values(), tab => {
        const row = { path: tab.path, revision: tab.revision, ...tab.sessionView };
        const last = acknowledged.get(tab.model);
        const id = tab.model.getVersionId();
        if (last?.id === id && last.revision === tab.revision) row.reuse = true;
        else {
          const value = tab.model.getValue();
          if (value !== tab.saved) row.content = value;
        }
        if (row.reuse || row.content !== undefined) versions.set(tab.model, { id, revision: tab.revision });
        return row;
      })
    };
  }
  function schedule() {
    if (!usable()) return;
    const next = signature();
    if (previous === next) return;
    previous = next;
    dirty = true;
    clearTimeout(timer);
    if (!current || paused || pending) return;
    if (!navigator.onLine) return show("offline");
    show("waiting");
    timer = setTimeout(save, 1600);
  }
  async function save() {
    if (!usable() || !current || pending || paused || inFlight || !dirty) return;
    if (!navigator.onLine) return show("offline");
    if (ctx.busy()) {
      timer = setTimeout(save, 1000);
      return;
    }
    inFlight = true;
    dirty = false;
    try {
      const versions = new Map();
      const payload = snapshot(versions);
      lastAttempt = { nonce: payload.nonce };
      const result = await request(base + "/session/save", { method: "POST", body: payload, signal });
      if (!usable()) return;
      acknowledged = versions;
      current = result;
      lastAttempt = null;
      show(dirty ? "waiting" : "protected");
    } catch {
      if (!usable()) return;
      dirty = true;
      paused = true;
      show(navigator.onLine ? "failed" : "offline");
    } finally {
      inFlight = false;
      if (usable() && dirty && !paused) timer = setTimeout(save, 1600);
    }
  }
  async function initialize() {
    clearTimeout(timer);
    acknowledged.clear();
    try {
      const info = await request(base + "/session", { signal });
      if (!usable()) return;
      current = info;
      ctx.explorer.resume(info.recent);
      paused = false;
      pending = info.count > 0;
      previous = signature();
      dirty = tabs.size > 0;
      show(pending ? "pending" : dirty ? "waiting" : "ready");
      if (dirty && !pending) timer = setTimeout(save, 1600);
    } catch {
      paused = true;
      show(navigator.onLine ? "failed" : "offline");
    }
  }
  function reconnect(attempt = 0) {
    clearTimeout(reconnectTimer);
    if (!usable() || pending || !navigator.onLine) return;
    reconnectTimer = setTimeout(
      () => {
        if (!usable() || pending || !navigator.onLine) return;
        if (inFlight) {
          if (attempt < 3) reconnect(attempt + 1);
          return;
        }
        void retrySave(false, attempt);
      },
      350 * 2 ** attempt
    );
  }
  async function retrySave(manual, attempt = 0) {
    if (manual) clearTimeout(reconnectTimer);
    if (!usable() || inFlight || pending) return;
    if (!current) return initialize();
    if (manual && !(await App.ensureRecentAuth({ signal }))) return;
    try {
      const info = await request(base + "/session", { signal });
      if (!usable()) return;
      if (info.scope !== current.scope) {
        paused = true;
        return show("failed");
      }
      if (info.revision !== current.revision && (!lastAttempt || info.nonce !== lastAttempt.nonce)) {
        current = info;
        pending = info.count > 0;
        paused = true;
        show(pending ? "pending" : "failed");
        return;
      }
      current = info;
      lastAttempt = null;
      acknowledged.clear();
      paused = false;
      dirty = true;
      await save();
    } catch (error) {
      paused = true;
      if (!manual && !error.status && attempt < 3 && navigator.onLine) {
        show("waiting");
        return reconnect(attempt + 1);
      }
      show(navigator.onLine ? "failed" : "offline");
    }
  }
  function copy(item) {
    const link = node("a");
    const url = URL.createObjectURL(new Blob([item.content], { type: "text/plain;charset=utf-8" }));
    link.download = item.path.split("/").pop();
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function review() {
    if (changed()) return App.toast(t("save_all_first"), true);
    const state = await mutate("session/restore", { scope: current.scope, revision: current.revision });
    if (!state || !usable()) return;
    const summary = node("div", "", "text-start text-break");
    summary.append(node("p", t("session_explain"), "text-muted"));
    const diffs = [],
      reads = new AbortController();
    let confirmed = false;
    try {
      for (const item of state.tabs) {
        if (item.content === undefined) {
          summary.append(node("p", item.path, "mb-2"));
          continue;
        }
        showDiffReview(
          summary,
          item.path,
          async () => {
            const file = await request(base + "/file?" + new URLSearchParams({ path: item.path }), {
              signal: reads.signal
            });
            return { original: file.content, modified: item.content };
          },
          reads,
          diffs
        );
        summary.append(button(t("session_download"), () => copy(item), "btn btn-sm btn-light mb-2"));
      }
      confirmed = (
        await window.Swal.fire({
          title: t("session_restore"),
          html: summary,
          showCancelButton: true,
          cancelButtonText: t("apply_cancel"),
          confirmButtonText: t("session_open")
        })
      ).isConfirmed;
    } finally {
      reads.abort();
      diffs.forEach(dispose => dispose());
    }
    if (!confirmed || !usable() || changed()) return;
    pauseAutosave();
    // Fetch every current file before replacing any buffer. Missing or inaccessible
    // paths leave the protected copy available for individual download.
    for (const item of state.tabs) {
      if (!usable() || changed()) return;
      if (!tabs.has(item.path)) await open(item.path);
    }
    if (!usable() || changed()) return;
    let stale = false;
    for (const item of state.tabs) {
      const tab = tabs.get(item.path);
      if (item.content !== undefined && item.content !== tab.saved) {
        stale ||= item.revision !== tab.revision;
        tab.model.setValue(item.content);
        tab.revision = item.revision;
      }
      tab.sessionView = { position: item.position, scrollTop: item.scrollTop, scrollLeft: item.scrollLeft };
      tab.views = new WeakMap();
    }
    activate(tabs.get(state.active));
    for (const item of state.tabs) {
      tabs.get(item.path).sessionView = {
        position: item.position,
        scrollTop: item.scrollTop,
        scrollLeft: item.scrollLeft
      };
    }
    const focus = tabs.get(state.active);
    place(focus);
    ctx.restorePanes(state.panes);
    pending = false;
    paused = false;
    acknowledged.clear();
    previous = "";
    update();
    schedule();
    App.toast(t(stale ? "session_stale" : "session_restored"), stale);
  }
  function place(tab) {
    const editor = ctx.currentEditor();
    if (!tab?.sessionView || tab.model !== editor.getModel()) return;
    const { position, scrollTop, scrollLeft } = tab.sessionView;
    if (position) editor.setPosition(position);
    editor.setScrollPosition({ scrollTop, scrollLeft });
  }
  async function forget() {
    if (!pending || !(await App.confirm(t("session_forget_confirm")))) return;
    const info = await mutate("session/save", { scope: current.scope, revision: current.revision, clear: true });
    if (!info || !usable()) return;
    current = info;
    pending = false;
    paused = false;
    lastAttempt = null;
    acknowledged.clear();
    previous = "";
    show("ready");
    if (tabs.size) schedule();
  }
  const listeners = [editor.onDidChangeCursorPosition(schedule), editor.onDidScrollChange(schedule)];
  window.addEventListener(
    "offline",
    () => {
      clearTimeout(reconnectTimer);
      if (!pending) show("offline");
    },
    { signal }
  );
  window.addEventListener(
    "online",
    () => {
      if (usable() && !pending) reconnect();
    },
    { signal }
  );
  return {
    host,
    schedule,
    initialize,
    capture,
    place,
    cleanup() {
      disposed = true;
      clearTimeout(timer);
      clearTimeout(reconnectTimer);
      listeners.forEach(item => item.dispose());
      acknowledged.clear();
      lastAttempt = null;
    }
  };
};
