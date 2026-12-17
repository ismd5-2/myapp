"use strict";
window.createCodeEditorRoom = ctx => {
  const {
    App,
    node,
    button,
    input,
    t,
    perform,
    active,
    alive,
    mutate,
    base,
    signal,
    monaco,
    language,
    changed,
    applyBatch
  } = ctx;
  const socket = App.socket,
    event = "code-editor:room";
  let session, Y;
  const panel = node("details", "", "mb-3");
  panel.dataset.editorRoom = "1";
  const start = node("div");
  const shared = node("div", "", "border rounded p-3");
  shared.hidden = true;
  const field = key => {
    const el = input();
    el.dataset.roomField = key;
    el.autocomplete = "off";
    el.spellcheck = false;
    el.placeholder = t("room_" + key);
    el.setAttribute("aria-label", el.placeholder);
    el.classList.add("mw-100", "w-auto");
    return el;
  };
  const control = (key, fn, danger = false) => {
    const el = button(
      t("room_" + key),
      () => perform(fn),
      "btn btn-sm " + (danger ? "btn-light-danger" : "btn-light-primary")
    );
    el.dataset.roomAction = key;
    return el;
  };
  const guest = field("username"),
    invite = field("invitation"),
    code = field("code");
  code.readOnly = true;
  guest.maxLength = 100;
  invite.maxLength = 48;
  const role = node("select", "", "form-select form-select-sm w-auto mw-100");
  role.dataset.roomField = "role";
  role.setAttribute("aria-label", t("room_role"));
  for (const key of ["view", "edit"]) {
    const option = node("option", t("room_" + key));
    option.value = key;
    role.append(option);
  }
  const actions = () => node("div", "", "d-flex align-items-center flex-wrap gap-2 mb-3");
  const create = actions(),
    join = actions(),
    tools = actions(),
    details = actions();
  create.append(
    guest,
    role,
    control("create", () => enter(true))
  );
  join.append(
    invite,
    control("join", () => enter(false))
  );
  start.append(create, join);
  const name = node("div", "", "fw-semibold text-break mb-2");
  const status = node("div", "", "text-muted text-break fs-7 mb-3");
  status.setAttribute("role", "status");
  status.dataset.roomStatus = "1";
  const peer = node("span", "", "badge badge-light-success text-break text-wrap");
  const copyInvite = control("invite", async () => {
    try {
      await navigator.clipboard.writeText(code.value);
      App.toast(t("room_copied"));
    } catch {
      code.focus();
      code.select();
    }
  });
  details.append(code, copyInvite, peer);
  const host = node("div", "", "border rounded min-w-0 mb-3");
  host.dataset.roomHost = "1";
  host.style.height = "min(50dvh,480px)";
  const style = node("style");
  style.textContent = ".ismd5-room-cursor{border-inline-start:3px solid var(--bs-success,#17a673)}";
  const lock = control("lock", () => operation("lock"));
  const revoke = control("revoke", () => operation("revoke"), true);
  const transfer = control("copy", () => operation("copy"));
  const download = button(
    t("download_edits"),
    () => {
      const s = session;
      if (!current(s) || !pending() || s.role === "view") return;
      const url = URL.createObjectURL(new Blob([s.model.getValue()], { type: "text/plain;charset=utf-8" }));
      const link = node("a");
      link.href = url;
      link.download = s.path.split("/").pop() + ".unsynced.txt";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    "btn btn-sm btn-light"
  );
  download.dataset.roomAction = "download";
  const reconnect = control("resume", () => authorize(session));
  const exit = control("leave", () => operation("leave"), true);
  tools.append(reconnect, transfer, download, lock, revoke, exit);
  shared.append(style, name, details, status, host, tools);
  const note = node("p", t("room_help"), "text-muted fs-7");
  panel.append(node("summary", t("room_title"), "py-3 fw-semibold"), note, start, shared);
  function current(s) {
    return s && alive() && s === session;
  }
  function pending() {
    return !!session?.queue.length;
  }
  function render(s) {
    if (!current(s)) return;
    const owner = s.role === "owner";
    const peerOnline = !!s.peer?.online;
    const readOnly = s.locked || s.role === "view" || !s.loaded || !!s.blocked;
    if (s.readOnly !== readOnly) {
      s.readOnly = readOnly;
      s.view.updateOptions({ readOnly });
    }
    lock.hidden = !owner || s.locked;
    revoke.hidden = !owner || s.revoked;
    lock.disabled = !s.ready || pending();
    reconnect.hidden = s.ready || !!s.connecting;
    transfer.hidden = s.role === "view";
    transfer.disabled = !s.ready || pending();
    download.hidden = s.role === "view" || !pending() || (s.ready && !s.locked);
    copyInvite.hidden = code.hidden = !owner || s.revoked;
    const message =
      s.blocked ||
      (s.locked && pending() && "locked_pending") ||
      (!s.ready ? (s.connecting ? "connecting" : "offline") : s.locked ? "locked" : pending() ? "pending" : "synced");
    status.textContent = [
      t("room_" + message),
      t("room_" + s.role),
      t("room_expires", { time: new Date(s.expiresAt).toLocaleTimeString() })
    ].join(" · ");
    status.dataset.roomState = message;
    shared.dataset.roomRole = s.role;
    const cursor = s.model.getPositionAt(s.peer?.position || 0);
    peer.textContent = s.peer
      ? s.peer.name +
        " · " +
        t("room_" + s.peer.role) +
        " · " +
        (peerOnline ? cursor.lineNumber + ":" + cursor.column : t("room_away"))
      : t(s.revoked ? "room_revoked" : "room_wait");
    peer.dataset.roomOnline = String(peerOnline);
    s.cursor.set(
      peerOnline
        ? [
            {
              range: new monaco.Range(cursor.lineNumber, cursor.column, cursor.lineNumber, cursor.column),
              options: {
                beforeContentClassName: "ismd5-room-cursor",
                showIfCollapsed: true,
                hoverMessage: { value: t("room_peer") }
              }
            }
          ]
        : []
    );
  }
  function stop(reason) {
    const s = session;
    if (!s) return;
    session = null;
    clearTimeout(s.timer);
    clearTimeout(s.expiry);
    s.events.forEach(x => x.dispose());
    s.undo.destroy();
    s.view.dispose();
    s.model.dispose();
    s.doc.destroy();
    code.value = invite.value = "";
    shared.hidden = true;
    name.textContent = peer.textContent = status.textContent = "";
    delete status.dataset.roomState;
    start.hidden = false;
    host.replaceChildren();
    if (reason && alive()) App.toast(t("room_" + reason), true);
  }
  function packet(s, payload) {
    return new Promise(resolve => {
      if (!socket?.connected) return resolve({ error: "offline" });
      socket.timeout(10000).emit(event, { id: s.id, ...payload }, (error, response) => {
        resolve(error || !response ? { error: "offline" } : response);
      });
    });
  }
  function pause(s, reason) {
    if (!current(s)) return;
    if (reason === "denied") return stop("denied");
    s.ready = false;
    s.blocked = reason === "reauth" ? "reauth" : reason === "invalid" ? "update" : "";
    render(s);
  }
  function schedule(s) {
    if (!s.ready || s.timer || s.sending || !current(s) || s.composing) return;
    s.timer = setTimeout(() => {
      s.timer = null;
      void flush(s);
    }, 120);
  }
  async function flush(s) {
    if (!s.ready || s.sending || !current(s) || s.composing) return;
    const count = s.queue.length;
    if (count && s.locked) return;
    const position = s.model.getOffsetAt(s.view.getPosition());
    const epoch = s.epoch;
    s.sending = true;
    const change = count ? { type: "change", update: Y.mergeUpdates(s.queue.slice(0, count)) } : { type: "cursor" };
    const reply = await packet(s, { ...change, position });
    if (!current(s) || s.epoch !== epoch) return;
    s.sending = false;
    if (reply.error === "locked") return connect(s);
    if (reply.error) return pause(s, reply.error);
    s.revision = Math.max(s.revision, reply.revision);
    s.queue.splice(0, count);
    if (s.queue.length || position !== s.model.getOffsetAt(s.view.getPosition())) schedule(s);
    render(s);
  }
  function syncModel(s) {
    const value = s.text.toString();
    if (value === s.model.getValue()) return;
    s.remote = true;
    const scroll = s.view.getScrollTop();
    try {
      s.model.setValue(value);
      if (s.anchor) {
        const position = Y.createAbsolutePositionFromRelativePosition(s.anchor, s.doc);
        if (position) s.view.setPosition(s.model.getPositionAt(position.index));
      }
      s.view.setScrollTop(scroll);
    } finally {
      s.remote = false;
    }
  }
  function receive(s, binary) {
    if (s.composing) {
      s.incoming.push(binary);
      return;
    }
    s.anchor = Y.createRelativePositionFromTypeIndex(s.text, s.model.getOffsetAt(s.view.getPosition()));
    Y.applyUpdate(s.doc, new Uint8Array(binary), "peer");
    syncModel(s);
  }
  async function connect(s) {
    if (!current(s) || s.connecting || !socket?.connected) return;
    s.connecting = true;
    s.ready = false;
    const epoch = ++s.epoch;
    render(s);
    const response = await packet(s, { type: "subscribe", actor: s.doc.clientID });
    if (!current(s) || s.epoch !== epoch) return;
    s.connecting = false;
    if (response.error) return pause(s, response.error);
    s.revision = Math.max(s.revision, response.revision);
    s.peer = response.peer;
    s.locked = response.locked;
    receive(s, response.state);
    if (s.locked && s.queue.length && !s.composing) {
      // An acknowledgement can be lost just before a freeze. Treat only
      // identical text as synced. Otherwise keep the local edits for export.
      const frozen = new Y.Doc();
      try {
        Y.applyUpdate(frozen, new Uint8Array(response.state));
        if (frozen.getText("file").toString() === s.model.getValue()) s.queue.length = 0;
      } finally {
        frozen.destroy();
      }
    }
    s.loaded = true;
    s.blocked = "";
    s.ready = true;
    schedule(s);
    render(s);
  }
  async function authorize(s) {
    if (!current(s)) return;
    if (!socket?.connected) return App.toast(t("room_offline"), true);
    if (await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) await connect(s);
  }
  function onEvent(message) {
    const s = session;
    if (!current(s) || s.id !== message?.id) return;
    if (["ended", "replaced", "revoked"].includes(message.type)) return stop(message.type);
    if (message.type === "presence") {
      if (s.peer && !message.peer) s.revoked = true;
      s.peer = message.peer;
      s.locked = message.locked;
    }
    if (message.type === "change") {
      receive(s, message.update);
      s.revision = Math.max(message.revision, s.revision);
    }
    if (message.type === "cursor" && s.peer) s.peer.position = message.position;
    render(s);
  }
  function lost() {
    const s = session;
    if (!s) return;
    s.epoch++;
    s.ready = s.connecting = s.sending = false;
    if (s.peer) s.peer.online = false;
    render(s);
  }
  function retry() {
    if (session) void connect(session);
  }
  async function display(info) {
    const doc = new Y.Doc();
    const text = doc.getText("file");
    const model = monaco.editor.createModel(
      "",
      language(info.path),
      monaco.Uri.from({ scheme: "shared", authority: "collaboration", path: "/room-" + doc.clientID + ".txt" })
    );
    model.setEOL(monaco.editor.EndOfLineSequence.LF);
    start.hidden = true;
    shared.hidden = false;
    invite.value = "";
    code.value = info.role === "owner" ? info.id : "";
    name.textContent = [info.path, info.workspace || "main", info.base?.slice(0, 12)].filter(Boolean).join(" · ");
    const view = monaco.editor.create(host, {
      model,
      automaticLayout: true,
      readOnly: true,
      minimap: { enabled: false },
      wordWrap: "on",
      ariaLabel: t("room_title")
    });
    const undo = new Y.UndoManager(text, { trackedOrigins: new Set([view]) });
    const s = (session = {
      ...info,
      doc,
      text,
      model,
      view,
      undo,
      cursor: view.createDecorationsCollection(),
      events: [],
      queue: [],
      incoming: [],
      epoch: 0
    });
    s.expiry = setTimeout(
      () => {
        if (current(s)) stop("ended");
      },
      Math.max(0, info.expiresAt - Date.now())
    );
    doc.on("update", (update, origin) => {
      if (origin !== view && origin !== undo) return;
      s.queue.push(update);
      if (origin === undo) syncModel(s);
      schedule(s);
      render(s);
    });
    view.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyZ, () => {
      if (!s.readOnly) undo.undo();
    });
    view.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyY, () => {
      if (!s.readOnly) undo.redo();
    });
    view.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => perform(() => operation("copy")));
    s.events.push(
      view.onDidChangeModelContent(event => {
        if (s.remote || !current(s)) return;
        if (s.readOnly) return syncModel(s);
        doc.transact(() => {
          for (const change of [...event.changes].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
            if (change.rangeLength) text.delete(change.rangeOffset, change.rangeLength);
            if (change.text) text.insert(change.rangeOffset, change.text);
          }
        }, view);
      }),
      view.onDidChangeCursorPosition(() => {
        if (!s.remote) schedule(s);
      }),
      view.onDidCompositionStart(() => {
        s.composing = true;
      }),
      view.onDidCompositionEnd(() => {
        s.composing = false;
        for (const update of s.incoming.splice(0)) receive(s, update);
        schedule(s);
        render(s);
      })
    );
    render(s);
    await connect(s);
    if (current(s)) name.scrollIntoView({ block: "nearest" });
  }
  async function enter(create) {
    if (session) return;
    if (!socket?.connected) return App.toast(t("room_offline"), true);
    const tab = active();
    let data = { id: invite.value.trim() };
    const ready = () =>
      alive() &&
      !session &&
      (!create || (tab === active() && tab.revision === data.revision && tab.model.getValue() === tab.saved));
    if (create) {
      if (!tab || tab.model.getValue() !== tab.saved) return App.toast(t("save_all_first"), true);
      if (!guest.value.trim()) return App.toast(t("room_username"), true);
      data = { path: tab.path, revision: tab.revision, username: guest.value.trim(), role: role.value, approved: true };
      const preview = node("div", "", "text-break text-start");
      preview.dataset.roomReview = "1";
      preview.append(
        node("p", [tab.path, data.username, t("room_" + data.role)].join(" · "), "fw-bold"),
        node("p", t("room_confirm"))
      );
      const sample = node("pre", tab.saved, "rounded p-3 bg-light overflow-auto");
      sample.style.maxHeight = "260px";
      preview.append(sample);
      const decision = await window.Swal.fire({
        titleText: t("room_create"),
        html: preview,
        showCancelButton: true,
        focusCancel: true,
        confirmButtonText: t("room_share"),
        cancelButtonText: t("apply_cancel")
      });
      if (!decision.isConfirmed || !ready()) return;
    } else if (!/^[a-f0-9]{48}$/.test(data.id)) return App.toast(t("room_denied"), true);
    Y ||= await import(base + "/vendor/collaboration.js");
    const result = await mutate("rooms/" + (create ? "create" : "join"), data, ready);
    if (result && alive()) await display(result);
  }
  async function operation(action) {
    const s = session;
    if (!s) return;
    const quitting = action === "leave";
    const op = quitting && s.role === "owner" ? "close" : action;
    if (!quitting && action !== "revoke" && (pending() || !s.ready)) return App.toast(t("room_pending"), true);
    if (action === "copy" && changed()) return App.toast(t("save_all_first"), true);
    if (action !== "copy" && !(await App.confirm(t(pending() && quitting ? "room_discard" : "room_confirm_" + op))))
      return;
    const result = await mutate("rooms/" + op, { id: s.id, revision: s.revision }, () => current(s));
    if (!current(s) || !result) return;
    if (quitting) return stop();
    if (op === "copy") return applyBatch(result);
    if (op === "revoke") s.revoked = true;
    if (op === "lock") s.locked = true;
    render(s);
  }
  function invalid() {
    if (session) stop("revoked");
  }
  socket?.on(event, onEvent);
  socket?.on("connect", retry);
  socket?.on("disconnect", lost);
  socket?.on("admin:device-required", invalid);
  socket?.on("auth:session-replaced", invalid);
  signal.addEventListener(
    "abort",
    () => {
      socket?.off(event, onEvent);
      socket?.off("connect", retry);
      socket?.off("disconnect", lost);
      socket?.off("admin:device-required", invalid);
      socket?.off("auth:session-replaced", invalid);
      if (session && socket?.connected) void packet(session, { type: "detach" });
      stop();
    },
    { once: true }
  );
  return { panel, pending };
};
