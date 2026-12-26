"use strict";
window.createCodeEditorTools = ctx => {
  const {
    App,
    node,
    button,
    input,
    monaco,
    base,
    request,
    mutate,
    open,
    alive,
    perform,
    changed,
    applyFile,
    hasGrant,
    language
  } = ctx;
  const t = (key, vars) => App.t(["code_editor", key].join("."), vars);
  const reads = new AbortController();
  const root = node("section", "", "border rounded mt-5 p-3 min-w-0"),
    nav = node("ul", "", "nav nav-tabs mb-3");
  root.dataset.editorTools = "1";
  nav.setAttribute("role", "tablist");
  const panes = {},
    links = {},
    breakpoints = new Map();
  let terminal,
    terminalFit,
    terminalObserver,
    terminalSubscription,
    terminalId,
    terminalOffset = 0;
  let legacyWarning = false;
  let ctrlArmed = false;
  let keyBuffer = "",
    keyBusy = false,
    keyTimer,
    resizeTimer;
  let disposed = false,
    diffEditor,
    diffModels = [],
    lastSequence = -1,
    currentState,
    selected = "git";
  let editor = ctx.editor,
    decoration,
    mouse,
    modelChanged;
  const aliveHere = () => !disposed && alive();
  const run = work =>
    perform(async () => {
      if (aliveHere()) await work();
    });
  function action(host, key, work) {
    const el = button(t(key), () => run(work), "btn btn-sm btn-light-primary");
    el.dataset.editorTool = key;
    host.append(el);
    return el;
  }
  const style = node("style");
  style.textContent =
    ".editor-debug-breakpoint{background:var(--bs-danger);border-radius:50%;width:12px!important;height:12px!important;margin:4px}.editor-debug-line{background:rgba(255,193,7,.18)}";
  root.append(style, nav);
  for (const key of ["git", "terminal", "debugger"]) {
    const li = node("li", "", "nav-item"),
      link = node("a", t("tools_" + key), "nav-link" + (key === selected ? " active" : ""));
    link.href = "#";
    link.id = "editor-tools-tab-" + key;
    link.setAttribute("role", "tab");
    link.setAttribute("aria-selected", String(key === selected));
    link.tabIndex = key === selected ? 0 : -1;
    const pane = node("div", "", "min-w-0");
    pane.id = "editor-tools-pane-" + key;
    pane.setAttribute("role", "tabpanel");
    pane.setAttribute("aria-labelledby", link.id);
    pane.hidden = key !== selected;
    link.setAttribute("aria-controls", pane.id);
    link.addEventListener("click", event => {
      event.preventDefault();
      selectPane(key);
      if (key === "git") run(loadGit);
      else
        run(async () => {
          if (key === "terminal") await setupTerminal();
          await loadState();
          if (key === "terminal") terminal?.fit();
        });
      diffEditor?.layout();
    });
    li.append(link);
    nav.append(li);
    root.append(pane);
    links[key] = link;
    panes[key] = pane;
  }
  function selectPane(key) {
    selected = key;
    for (const name of Object.keys(panes)) {
      panes[name].hidden = name !== key;
      links[name].classList.toggle("active", name === key);
      links[name].setAttribute("aria-selected", String(name === key));
      links[name].tabIndex = name === key ? 0 : -1;
    }
  }
  nav.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const names = Object.keys(links),
      index = names.indexOf(selected);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? names.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + names.length) % names.length;
    event.preventDefault();
    links[names[next]].click();
    links[names[next]].focus();
  });
  const gitActions = node("div", "", "d-flex flex-wrap gap-2 mb-3"),
    gitFiles = node("div", "", "d-flex flex-column gap-2"),
    gitLog = node("div", "", "d-flex flex-column gap-2 mt-3"),
    comparison = node("section", "", "mt-3 min-w-0"),
    diffTitle = node("h4", "", "text-break mb-0 me-auto"),
    diffHost = node("div", "", "border rounded mt-2");
  const diffClose = button(
    t("close"),
    () => {
      closeComparison();
      editor.focus();
    },
    "btn btn-sm btn-light"
  );
  diffClose.dataset.editorDiffClose = "1";
  const keepDraft = node("button", t("save_conflict_keep"), "btn btn-sm btn-light-primary");
  keepDraft.type = "button";
  keepDraft.hidden = true;
  const diffToolbar = node("div", "", "d-flex align-items-center flex-wrap gap-2");
  const downloadEdits = node("button", t("download_edits"), "btn btn-sm btn-light");
  downloadEdits.type = "button";
  downloadEdits.hidden = true;
  diffToolbar.append(diffTitle, keepDraft, downloadEdits, diffClose);
  comparison.hidden = true;
  comparison.append(diffToolbar, diffHost);
  diffHost.dataset.editorDiff = "1";
  diffHost.style.height = "380px";

  function closeComparison() {
    diffEditor?.dispose();
    diffEditor = null;
    diffModels.forEach(model => model.dispose());
    diffModels = [];
    comparison.hidden = true;
    keepDraft.hidden = true;
    keepDraft.onclick = null;
    downloadEdits.hidden = true;
    downloadEdits.onclick = null;
  }
  function openComparison(path, original, modified, options = {}) {
    if (!aliveHere()) return;
    closeComparison();
    selectPane("git");
    diffTitle.textContent = t(options.saved ? "diff_saved_title" : "diff_source_title", { path });
    comparison.hidden = false;
    if (options.downloadEdits) {
      downloadEdits.hidden = false;
      downloadEdits.onclick = () => {
        const url = URL.createObjectURL(new Blob([modified], { type: "text/plain;charset=utf-8" }));
        const link = node("a");
        link.href = url;
        link.download = path.split("/").pop();
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
    }
    if (options.keepDraft) {
      keepDraft.hidden = false;
      keepDraft.onclick = () =>
        perform(async () => {
          if (await options.keepDraft()) closeComparison();
        });
    }
    diffModels = [
      monaco.editor.createModel(original, language(path)),
      monaco.editor.createModel(modified, language(path))
    ];
    diffEditor = window.StudioMonaco.createDiff(diffHost, {
      automaticLayout: true,
      readOnly: true,
      originalEditable: false,
      renderSideBySide: window.innerWidth >= 1000,
      minimap: { enabled: false },
      diffWordWrap: "on",
      scrollBeyondLastLine: false
    });
    diffEditor.setModel({ original: diffModels[0], modified: diffModels[1] });
    diffClose.focus();
  }
  async function reviewChange(path) {
    const data = await request(base + "/git/diff?path=" + encodeURIComponent(path), { signal: reads.signal });
    openComparison(path, data.original, data.modified);
  }
  action(gitActions, "git_refresh", loadGit);
  action(gitActions, "git_history", async () => {
    const data = await request(base + "/git/history", { signal: reads.signal });
    if (!aliveHere()) return;
    gitLog.replaceChildren(node("div", t("git_history_limit"), "text-muted fs-7"));
    for (const commit of data.commits)
      gitLog.append(
        node(
          "div",
          commit.sha.slice(0, 12) + " · " + App.formatDateTime(commit.date) + " · " + commit.subject,
          "text-break font-monospace fs-7"
        )
      );
  });
  panes.git.append(comparison, gitActions, gitFiles, gitLog);
  async function loadGit() {
    const data = await request(base + "/changes", { signal: reads.signal });
    if (!aliveHere()) return;
    gitFiles.replaceChildren(node("div", t("changes_count", { count: data.files.length }), "fw-semibold"));
    for (const file of data.files) {
      const row = node("div", "", "d-flex flex-wrap gap-2 align-items-center");
      row.append(node("span", t("change_" + file.action) + " · " + file.path, "text-break flex-grow-1"));
      const diff = action(row, "git_diff", () => reviewChange(file.path));
      diff.setAttribute("aria-label", t("git_diff") + " " + file.path);
      action(row, "git_discard", async () => {
        if (changed()) {
          App.toast(t("save_all_first"), true);
          return;
        }
        const metadata =
          file.action === "added"
            ? await request(base + "/metadata?path=" + encodeURIComponent(file.path), { signal: reads.signal })
            : {};
        if (!aliveHere() || !(await App.confirm(t("git_discard_confirm", { path: file.path }))) || !aliveHere()) return;
        const result = await mutate(file.action === "added" ? "remove" : "source", {
          path: file.path,
          revision: metadata.revision
        });
        if (!result || !aliveHere()) return;
        await applyFile(file.path, file.action === "added" ? { removed: true } : result);
        await loadGit();
        App.toast(t("git_discarded"));
      });
      gitFiles.append(row);
    }
  }
  const toolsStatus = node("div", t("tools_stopped"), "text-muted fs-7 mb-3");
  toolsStatus.setAttribute("role", "status");
  const shellActions = node("div", "", "d-flex flex-wrap gap-2 mb-3"),
    output = node("pre", "", "bg-dark text-light rounded p-3 fs-7");
  output.style.cssText = "height:240px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%";
  output.tabIndex = 0;
  output.setAttribute("aria-label", t("terminal_output"));
  output.dataset.editorTerminalOutput = "1";
  const terminalHost = node("div", "", "bg-dark rounded p-2 mb-2");
  terminalHost.style.cssText = "height:260px;overflow:hidden;min-width:0";
  terminalHost.dataset.editorTty = "1";
  async function setupTerminal() {
    if (terminal || !canRun) return;
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = base + "/terminal-vendor/xterm/css/xterm.css";
    root.append(stylesheet);
    await ctx.loadScript(base + "/terminal-vendor/xterm/lib/xterm.js");
    await ctx.loadScript(base + "/terminal-vendor/fit/lib/addon-fit.js");
    if (!aliveHere()) return;
    terminal = new window.Terminal({
      cursorBlink: true,
      fontSize: 13,
      scrollback: 2000,
      convertEol: false,
      theme: { background: "#101319", foreground: "#e5e8ef" }
    });
    terminalFit = new window.FitAddon.FitAddon();
    terminal.loadAddon(terminalFit);
    terminal.open(terminalHost);
    terminal.fit = () => {
      if (!panes.terminal.hidden) {
        terminalFit.fit();
        resizeTerminal();
      }
    };
    terminal.fit();
    output.hidden = true;
    terminalSubscription = terminal.onData(value => {
      if (ctrlArmed && value.length === 1) {
        ctrlArmed = false;
        ctrlButton.setAttribute("aria-pressed", "false");
        ctrlButton.classList.remove("active");
        if (/^[a-z]$/i.test(value)) value = String.fromCharCode(value.toUpperCase().charCodeAt(0) - 64);
      }
      queueTerminalInput(value);
    });
    terminalObserver = new ResizeObserver(() => terminal?.fit());
    terminalObserver.observe(terminalHost);
    renderTerminal(currentState);
  }
  function queueTerminalInput(value) {
    if (!terminal || !aliveHere() || currentState?.status !== "running" || terminalHost.hidden) return;
    if (new TextEncoder().encode(keyBuffer + value).length > 8192) {
      App.toast(t("terminal_input_full"), true);
      return;
    }
    keyBuffer += value;
    scheduleKeys(30);
  }
  const keyBar = node("div", "", "d-flex flex-wrap gap-2 mb-3");
  const ctrlButton = button(
    t("terminal_key_ctrl"),
    () => {
      if (!terminal || currentState?.status !== "running" || terminalHost.hidden) return;
      ctrlArmed = !ctrlArmed;
      ctrlButton.setAttribute("aria-pressed", String(ctrlArmed));
      ctrlButton.classList.toggle("active", ctrlArmed);
      terminal.focus();
    },
    "btn btn-sm btn-light"
  );
  ctrlButton.setAttribute("aria-pressed", "false");
  ctrlButton.setAttribute("aria-label", t("terminal_ctrl_hint"));
  ctrlButton.title = t("terminal_ctrl_hint");
  ctrlButton.dataset.editorTtyKey = "terminal_key_ctrl";
  keyBar.append(ctrlButton);
  for (const [key, value] of [
    ["terminal_key_ctrlc", "\u0003"],
    ["terminal_key_tab", "\t"],
    ["terminal_key_escape", "\u001b"],
    ["terminal_key_up", "\u001b[A"],
    ["terminal_key_down", "\u001b[B"],
    ["terminal_key_left", "\u001b[D"],
    ["terminal_key_right", "\u001b[C"]
  ]) {
    const control = button(
      t(key),
      () => {
        queueTerminalInput(value);
        terminal?.focus();
      },
      "btn btn-sm btn-light"
    );
    control.dataset.editorTtyKey = key;
    keyBar.append(control);
  }
  function terminalPacket(payload) {
    return new Promise(resolve => {
      if (!App.socket?.connected) return resolve({ error: "unavailable" });
      App.socket
        .timeout(12000)
        .emit(
          "code-editor:terminal-input",
          ctx.workspace ? { ...payload, workspace: ctx.workspace } : payload,
          (error, value) => resolve(error ? { error: "unknown" } : value || { error: "unknown" })
        );
    });
  }
  function scheduleKeys(delay) {
    clearTimeout(keyTimer);
    keyTimer = setTimeout(() => {
      keyTimer = null;
      flushKeys();
    }, delay);
  }
  async function flushKeys() {
    if (keyBusy || !keyBuffer || !aliveHere()) return;
    keyBusy = true;
    const text = keyBuffer;
    keyBuffer = "";
    try {
      let response = await terminalPacket({ action: "input", text });
      if (response.error === "reauthentication_required") {
        if ((await App.ensureRecentAuth({ sensitive: true, strict: true, signal: reads.signal })) && aliveHere())
          response = await terminalPacket({ action: "input", text });
      }
      if (response.error === "busy") {
        keyBuffer = text + keyBuffer;
        scheduleKeys(250);
      } else if (response.error) {
        keyBuffer = "";
        App.toast(t("terminal_input_failed"), true);
      }
    } finally {
      keyBusy = false;
      if (keyBuffer && aliveHere() && !keyTimer) scheduleKeys(30);
    }
  }
  function resizeTerminal() {
    if (!terminal || currentState?.status !== "running" || panes.terminal.hidden) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(async () => {
      if (keyBusy) return resizeTerminal();
      keyBusy = true;
      try {
        await terminalPacket({ action: "resize", cols: terminal.cols, rows: terminal.rows });
      } finally {
        keyBusy = false;
        if (keyBuffer) scheduleKeys(30);
      }
    }, 150);
  }
  function renderTerminal(data) {
    if (!terminal || !data?.output || typeof data.outputEnd !== "number") return;
    if (terminalId !== data.id) {
      terminalId = data.id;
      terminalOffset = 0;
      terminal.reset();
    }
    const start = data.outputEnd - data.output.length;
    if (terminalOffset < start || terminalOffset > data.outputEnd) {
      terminal.reset();
      terminalOffset = start;
    }
    if (terminalOffset < data.outputEnd) terminal.write(data.output.slice(terminalOffset - start));
    terminalOffset = data.outputEnd;
  }
  const command = input();
  command.classList.add("font-monospace");
  command.placeholder = t("terminal_command");
  command.setAttribute("aria-label", t("terminal_command"));
  command.dataset.editorTerminalInput = "1";
  const terminalHint = node("p", t("terminal_hint"), "text-muted fs-7"),
    commandRow = node("div", "", "d-flex gap-2");
  commandRow.append(command);
  const importPath = input();
  importPath.placeholder = t("terminal_file");
  importPath.setAttribute("aria-label", t("terminal_file"));
  importPath.dataset.editorImportPath = "1";
  const importRow = node("div", "", "d-flex flex-wrap gap-2 mt-3");
  importRow.append(importPath);
  const canRun = hasGrant("system.write");
  async function tool(data) {
    if (!canRun) return;
    const result = await mutate("tools", data);
    if (result && aliveHere() && data.action !== "import") renderState(result);
    return result;
  }
  async function send() {
    if (!command.value) return;
    const value = command.value;
    command.value = "";
    await tool({ action: "input", text: value + "\n" });
  }
  command.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      run(send);
    }
  });
  action(commandRow, "terminal_send", send);
  action(shellActions, "tools_start", async () => {
    if (changed()) {
      App.toast(t("save_all_first"), true);
      return;
    }
    await tool({ action: "start" });
  });
  action(shellActions, "tools_refresh", loadState);
  action(shellActions, "terminal_interrupt", () => tool({ action: "interrupt" }));
  action(shellActions, "tools_stop", () => tool({ action: "stop" }));
  action(importRow, "terminal_import", async () => {
    if (changed()) {
      App.toast(t("save_all_first"), true);
      return;
    }
    const path = importPath.value.trim();
    if (!path || !(await App.confirm(t("terminal_import_confirm", { path }))) || !aliveHere()) return;
    const result = await tool({ action: "import", path });
    if (result && aliveHere()) {
      await applyFile(path, result);
      App.toast(t("terminal_imported"));
    }
  });
  panes.terminal.append(terminalHint, toolsStatus, shellActions, terminalHost, keyBar, output, commandRow, importRow);
  const debugActions = node("div", "", "d-flex flex-wrap gap-2 my-3"),
    entry = input();
  entry.setAttribute("aria-label", t("debug_entry"));
  entry.placeholder = t("debug_entry");
  entry.dataset.editorDebugEntry = "1";
  const debugState = node("div", t("debug_stopped"), "fw-semibold text-break"),
    breakpointList = node("div", "", "text-muted fs-7 text-break my-2"),
    frames = node("div", "", "d-flex flex-column gap-2 my-2"),
    variables = node("pre", "", "bg-light rounded p-3 fs-7 text-break");
  variables.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto";
  debugState.setAttribute("role", "status");
  debugState.dataset.editorDebugState = "1";
  variables.dataset.editorVariables = "1";
  const expression = input();
  expression.placeholder = t("debug_expression");
  expression.setAttribute("aria-label", t("debug_expression"));
  expression.dataset.editorExpression = "1";
  const evalRow = node("div", "", "d-flex gap-2");
  evalRow.append(expression);
  const evaluation = node("pre", "", "text-break my-2");
  evaluation.style.whiteSpace = "pre-wrap";
  evaluation.dataset.editorEvaluation = "1";
  action(debugActions, "debug_start", async () => {
    if (changed()) {
      App.toast(t("save_all_first"), true);
      return;
    }
    await tool({
      action: "debug",
      command: "start",
      path: entry.value.trim(),
      breakpoints: [...breakpoints].flatMap(([path, lines]) => [...lines].map(line => ({ path, line })))
    });
  });
  for (const key of ["resume", "pause", "stepOver", "stepInto", "stepOut", "stop"])
    action(debugActions, "debug_" + key, () => tool({ action: "debug", command: key }));
  action(evalRow, "debug_evaluate", () => tool({ action: "debug", command: "evaluate", expression: expression.value }));
  panes.debugger.append(
    node("p", t("debug_hint"), "text-muted fs-7"),
    entry,
    breakpointList,
    debugActions,
    debugState,
    node("h4", t("debug_frames"), "fs-6 mt-3"),
    frames,
    node("h4", t("debug_variables"), "fs-6"),
    variables,
    evalRow,
    evaluation
  );
  if (!canRun) {
    for (const pane of [panes.terminal, panes.debugger]) {
      pane.prepend(node("p", t("tools_permission"), "text-muted"));
      pane.querySelectorAll("button,input").forEach(el => (el.disabled = true));
    }
  }
  function paintBreakpoints() {
    // Editor model URI is provided by the parent; use its path instead of relying on URI scheme.
    const activePath = ctx.activePath();
    const items = [...(breakpoints.get(activePath) || [])].map(line => ({
      range: new monaco.Range(line, 1, line, 1),
      options: { isWholeLine: false, glyphMarginClassName: "editor-debug-breakpoint" }
    }));
    const frame = currentState?.debug?.frames?.[0];
    if (currentState?.debug?.status === "paused" && frame?.path === activePath)
      items.push({
        range: new monaco.Range(frame.line, 1, frame.line, 1),
        options: { isWholeLine: true, className: "editor-debug-line" }
      });
    decoration.set(items);
    breakpointList.textContent =
      t("debug_breakpoints") +
      ": " +
      [...breakpoints].flatMap(([path, lines]) => [...lines].map(line => path + ":" + line)).join(", ");
  }
  function setEditor(view) {
    mouse?.dispose();
    modelChanged?.dispose();
    decoration?.clear();
    editor = view;
    decoration = editor.createDecorationsCollection();
    editor.updateOptions({ glyphMargin: true });
    mouse = editor.onMouseDown(event => {
      if (event.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN || !event.target.position) return;
      const path = ctx.activePath();
      if (!path || !/\.(?:js|mjs|cjs)$/.test(path)) return;
      const points = breakpoints.get(path) || new Set(),
        line = event.target.position.lineNumber;
      points.has(line) ? points.delete(line) : points.add(line);
      breakpoints.set(path, points);
      paintBreakpoints();
    });
    const changedModel = () => {
      entry.value = ctx.activePath() || "";
      importPath.value = ctx.activePath() || "";
      paintBreakpoints();
    };
    modelChanged = editor.onDidChangeModel(changedModel);
    changedModel();
  }
  setEditor(editor);
  function renderState(data) {
    if (!aliveHere()) return;
    if (data.id === currentState?.id && data.sequence !== undefined && data.sequence < lastSequence) return;
    if (data.id !== currentState?.id) lastSequence = -1;
    if (data.sequence !== undefined) lastSequence = data.sequence;
    const wasRunning = currentState?.status === "running";
    currentState = data;
    const legacy = data.status === "running" && typeof data.outputEnd !== "number";
    terminalHost.hidden = legacy;
    output.hidden = !!terminal && !legacy;
    if (legacy && !legacyWarning) {
      legacyWarning = true;
      App.toast(t("terminal_upgrade"), true);
    }
    if (!legacy) legacyWarning = false;
    if (data.status !== "running" || legacy) {
      ctrlArmed = false;
      ctrlButton.setAttribute("aria-pressed", "false");
      ctrlButton.classList.remove("active");
    }
    if (!wasRunning && data.status === "running") resizeTerminal();
    renderTerminal(data);
    toolsStatus.textContent = t("tools_" + (data.status || "stopped"));
    output.textContent = (data.output || "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
    output.scrollTop = output.scrollHeight;
    const state = data.debug || { status: "stopped" };
    debugState.textContent = t("debug_" + state.status);
    frames.replaceChildren();
    for (const frame of state.frames || []) {
      if (frame.path && !frame.path.startsWith("/") && !frame.path.startsWith("node:"))
        frames.append(
          button(
            frame.name + " · " + frame.path + ":" + frame.line,
            () => run(() => open(frame.path, frame.line)),
            "btn btn-sm btn-light text-start text-break"
          )
        );
      else frames.append(node("div", frame.name + " · " + frame.path + ":" + frame.line, "text-break fs-7"));
    }
    variables.textContent = (state.variables || []).map(v => v.name + " = " + v.value).join("\n");
    evaluation.textContent = state.evaluation || "";
    paintBreakpoints();
  }
  async function loadState() {
    if (canRun) renderState(await request(base + "/tools", { signal: reads.signal }));
  }
  const onConnect = () => {
    if (selected !== "git") loadState().catch(() => {});
  };
  const onTools = value => {
    if ((value.workspace || "") === (ctx.workspace || "")) renderState(value);
  };
  App.socket?.on("code-editor:tools", onTools);
  App.socket?.on("connect", onConnect);
  return {
    element: root,
    openComparison,
    setEditor,
    reviewChange,
    cleanup() {
      disposed = true;
      reads.abort();
      App.socket?.off("code-editor:tools", onTools);
      App.socket?.off("connect", onConnect);
      clearTimeout(keyTimer);
      clearTimeout(resizeTimer);
      terminalObserver?.disconnect();
      terminalSubscription?.dispose();
      terminal?.dispose();
      mouse.dispose();
      modelChanged.dispose();
      decoration.clear();
      closeComparison();
      if (currentState?.status === "running")
        request(base + "/tools", { method: "POST", body: { action: "stop" } }).catch(() => {});
    }
  };
};
