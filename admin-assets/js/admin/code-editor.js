"use strict";
(() => {
  let monacoReady;
  function loadMonaco(ctx) {
    if (window.monaco?.editor) return Promise.resolve(window.monaco);
    if (!monacoReady)
      monacoReady = (async () => {
        const base = "/api/admin/code-editor/vendor/";
        const shell = document.querySelector('script[src*="/js/scripts.js?v="]');
        const release = shell ? new URL(shell.src).searchParams.get("v") : "dev";
        const query = "?v=" + encodeURIComponent(release || "dev");
        window.MonacoEnvironment = {
          getWorker(_id, label) {
            const worker =
              {
                javascript: "ts",
                typescript: "ts",
                css: "css",
                scss: "css",
                less: "css",
                json: "json",
                html: "html",
                handlebars: "html",
                razor: "html"
              }[label] || "editor";
            return new Worker(base + worker + ".worker.js" + query, { type: "module", name: label });
          }
        };
        await new Promise((resolve, reject) => {
          const existing = document.querySelector("link[data-code-editor-style]");
          if (existing?.sheet) return resolve();
          const link = existing || document.createElement("link");
          link.rel = "stylesheet";
          link.href = base + "editor.css" + query;
          link.dataset.codeEditorStyle = "true";
          link.addEventListener("load", resolve, { once: true });
          link.addEventListener(
            "error",
            () => {
              link.remove();
              reject(new Error(ctx.App.t("frontend.admin.unable_to_load_admin_module")));
            },
            { once: true }
          );
          if (!existing) document.head.append(link);
        });
        const api = await import(base + "editor.js" + query);
        window.monaco = api;
        return api;
      })().catch(error => {
        monacoReady = null;
        throw error;
      });
    return monacoReady;
  }
  const createEditor = ctx => {
    const { App, panel, node, button, input, hasGrant } = ctx;
    const workspace = new URLSearchParams(location.search).get("editorBranch") || "";
    const scopedHeaders = workspace ? { "X-Editor-Branch": workspace } : {};
    const request = (url, options = {}) =>
      ctx.request(url, workspace ? { ...options, headers: { ...options.headers, ...scopedHeaders } } : options);
    const t = (key, vars) => App.t(["code_editor", key].join("."), vars);
    const base = "/api/admin/code-editor";
    const tabs = new Map();
    let pendingBatch, batchCheck, room;
    let visibleFiles = new Set();
    let disposed = false,
      busy = false,
      directory = "",
      explorer,
      versions,
      git,
      center,
      active = null,
      editor,
      monaco,
      tree,
      tabBar,
      pathLabel,
      status,
      problems,
      historyHost,
      generation = 0,
      treeGeneration = 0,
      uploadOwner,
      publicationHost,
      changesHost,
      versionHost,
      syncHost,
      toolsUi,
      sourceOperationsCleanup,
      publicationPending,
      saveAllControl;
    let themeObserver, editorChange, typingTimer, autosaveTimer, autosaveControl, recovery, layout, mobile;
    let previewStatus = {},
      previewControls,
      previewStart,
      previewOpen,
      previewStop,
      previewRetry,
      previewDetails,
      previewExpiry,
      previewBeside,
      previewSize,
      previewFiles,
      previewMethod,
      previewClient;
    const previewScreens = { phone: [390, 844], tablet: [768, 1024], desktop: [1280, 800] };
    function leavePreview() {
      if (!previewClient) return;
      const client = previewClient;
      previewClient = null;
      // COOP separates the window handles. Revoke this page's grants on
      // the server instead of relying on cross-origin window access.
      void request(base + "/preview/leave", { method: "POST", body: { client }, keepalive: true }).catch(() => {});
    }
    function onPreviewSocket(value) {
      if ((value.workspace || "") === workspace) onPreview(value);
    }
    function onPreview(value) {
      clearTimeout(previewExpiry);
      if (value.status && value.status !== "stopped" && Number.isSafeInteger(value.expiresAt)) {
        const expiry = { enabled: true, status: "expired" };
        const remaining = value.expiresAt - Date.now();
        if (remaining <= 0) value = expiry;
        else previewExpiry = setTimeout(() => onPreview(expiry), remaining);
      }
      previewStatus = value;
      if (!previewControls) return;
      const active = value.status && !["stopped", "expired"].includes(value.status);
      previewStart.classList.toggle("d-none", Boolean(active));
      const openable = active && Boolean(value.revision && (value.status === "ready" || value.previousRestored));
      for (const el of [previewOpen, previewBeside, previewSize]) el.classList.toggle("d-none", !openable);
      if (!active) previewClient = null;
      previewMethod.textContent = !navigator.onLine
        ? t("preview_offline")
        : value.previousRestored
          ? t("preview_prior")
          : active && value.update
            ? t("preview_" + value.update + (value.status === "ready" ? "_done" : ""))
            : "";
      previewFiles.replaceChildren();
      previewFiles.hidden = !active || !value.pending?.length;
      if (!previewFiles.hidden) {
        previewFiles.append(
          node("summary", t("preview_review_pending") + " (" + value.pending.length + ")", "fw-semibold")
        );
        const list = node("ul", "", "overflow-auto mt-2 text-break");
        list.style.maxHeight = "180px";
        for (const name of value.pending) list.append(node("li", name));
        previewFiles.append(list);
      }
      previewStop.classList.toggle("d-none", !active);
      previewRetry.classList.toggle("d-none", value.status !== "failed");
      previewDetails.textContent = active
        ? [
            t(value.error?.startsWith("preview_") ? value.error : "preview_" + (value.error || value.status)),
            value.baseSha?.slice(0, 12),
            value.revision?.slice(0, 12)
          ]
            .filter(Boolean)
            .join(" · ")
        : value.status === "expired"
          ? t("preview_expired")
          : "";
    }
    const previewRequest = action => mutate("preview/" + action, {});
    const previewSetupPath = base + "/preview/setup";
    const previewSetupSteps = [
      "account",
      "host",
      "dns",
      "resolution",
      "images",
      "certificate",
      "gateway",
      "https",
      "access"
    ];
    const previewSetupRunning = setup => ["queued", "running", "retry"].includes(setup.status);
    async function finishPreviewSetup(notifyReady) {
      const current = await request(base + "/preview", { signal: signal.signal });
      if (!alive()) return;
      onPreview(current);
      if (!current.enabled) return App.toast(t("preview_setup_saved_unavailable"), true);
      if (notifyReady) App.toast(t("preview_setup_completed"));
      else {
        const next = await previewRequest("start");
        if (next) onPreview(next);
      }
    }
    async function startPreview() {
      const current = await request(base + "/preview", { signal: signal.signal });
      if (!alive()) return;
      onPreview(current);
      if (!current.enabled) return showPreviewSetup();
      if (current.status === "ready") return openPreview();
      const value = await previewRequest("start");
      if (value) onPreview(value);
    }
    async function showPreviewSetup(initial) {
      let setup = initial || (await request(previewSetupPath, { signal: signal.signal }));
      if (!alive()) return;
      if (setup.status === "completed") return finishPreviewSetup(false);
      const content = node("div", "", "text-start");
      const message = node("p", "", "mb-3");
      message.setAttribute("role", "status");
      const list = node("ol", "", "ps-5 mb-0");
      content.append(message, list);
      let timer;
      let visible = false;
      function renderProgress() {
        const running = previewSetupRunning(setup);
        message.textContent = t(
          setup.error ||
            (running ? "preview_setup_queued" : setup.automatic ? "preview_setup_details" : "preview_setup_dns")
        );
        list.replaceChildren();
        if (!setup.status) return;
        const current = previewSetupSteps.indexOf(setup.step);
        previewSetupSteps.forEach((step, index) => {
          const state =
            index < current
              ? "done"
              : index > current
                ? "waiting"
                : setup.status === "failed"
                  ? "failed"
                  : setup.status === "retry"
                    ? "retry"
                    : "running";
          const row = node("li", "", "mb-2");
          row.dataset.previewStep = step;
          row.dataset.previewStepState = state;
          row.append(
            node("span", t("preview_step_" + step)),
            document.createTextNode(" · "),
            node("strong", t("preview_step_status_" + state))
          );
          list.append(row);
        });
      }
      async function poll() {
        if (!visible || !alive()) return;
        try {
          const value = await request(previewSetupPath, { signal: signal.signal });
          if (!visible || !alive()) return;
          setup = value;
          if (setup.status === "completed") {
            window.Swal.close();
            await finishPreviewSetup(true);
            return;
          }
          renderProgress();
          if (!previewSetupRunning(setup)) {
            window.Swal.update({ showConfirmButton: setup.automatic });
            return;
          }
        } catch (error) {
          if (!visible || !alive() || error?.name === "AbortError") return;
          message.textContent = t("preview_setup_progress_unavailable");
        }
        if (visible) timer = setTimeout(poll, 3500);
      }
      renderProgress();
      const choice = await window.Swal.fire({
        titleText: t("preview_setup_title"),
        html: content,
        showConfirmButton: setup.automatic && !previewSetupRunning(setup),
        confirmButtonText: t("preview_setup_auto"),
        showDenyButton: true,
        denyButtonText: t("preview_setup_manual"),
        showCancelButton: true,
        cancelButtonText: t("preview_setup_cancel"),
        didOpen() {
          visible = true;
          if (previewSetupRunning(setup)) timer = setTimeout(poll, 900);
        },
        willClose() {
          visible = false;
          clearTimeout(timer);
        }
      });
      if (!alive()) return;
      if (choice.isDenied) {
        const steps = node("ol", "", "text-start");
        for (const step of ["dns", "host", "verify"]) steps.append(node("li", t("preview_manual_" + step)));
        const manual = node("div");
        manual.append(steps);
        if (
          typeof setup.repository === "string" &&
          /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/.test(setup.repository)
        ) {
          const guide = node("a", t("preview_manual_guide"));
          guide.href = "https://github.com/" + setup.repository + "/blob/main/DEPLOYMENT.md#code-editor-live-preview";
          guide.target = "_blank";
          guide.rel = "noopener noreferrer";
          manual.append(guide);
        }
        await window.Swal.fire({ titleText: t("preview_setup_manual"), html: manual });
      }
      if (choice.isConfirmed) {
        const next = await previewRequest("setup");
        if (next && alive()) await showPreviewSetup(next);
      }
    }
    async function stopPreview() {
      const value = await previewRequest("stop");
      if (value) onPreview(value);
    }
    async function openPreview(beside = false) {
      if (!navigator.onLine) return App.toast(t("preview_offline"), true);
      const size = beside ? previewSize.value : "auto";
      const origin = previewStatus.origin;
      if (!origin || !previewStatus.revision) return App.toast(t("preview_not_ready"), true);
      let features;
      if (beside) {
        const [w, h] = previewScreens[size];
        const width = Math.min(w + 24, Math.floor(screen.availWidth * 0.52)),
          height = Math.min(h + 96, screen.availHeight);
        const left = (screen.availLeft || 0) + screen.availWidth - width;
        features = [
          "popup=yes",
          "resizable=yes",
          "scrollbars=yes",
          "width=" + width,
          "height=" + height,
          "left=" + left,
          "top=" + (screen.availTop || 0)
        ].join(",");
      }
      const popup = window.open("", "_blank", features);
      if (!popup) return App.toast(t("preview_popup_blocked"), true);
      try {
        previewClient ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
          byte.toString(16).padStart(2, "0")
        ).join("");
        const client = previewClient;
        const value = await mutate("preview/ticket", { client });
        if (!alive() || !navigator.onLine || previewClient !== client || value?.origin !== origin || popup.closed) {
          popup.close();
          return;
        }
        const form = popup.document.createElement("form");
        form.method = "POST";
        form.action = origin + "/__editor-preview/session";
        const field = popup.document.createElement("input");
        field.type = "hidden";
        field.name = "ticket";
        field.value = value.ticket;
        const mode = popup.document.createElement("input");
        mode.type = "hidden";
        mode.name = "size";
        mode.value = size;
        form.append(field, mode);
        popup.document.body.append(form);
        popup.opener = null;
        form.submit();
      } catch {
        popup.close();
        App.toast(t("preview_unavailable"), true);
      }
    }
    function loadPreview() {
      if (!hasGrant("capacity.write")) return;
      void request(base + "/preview", { signal: signal.signal })
        .then(value => {
          if (alive()) onPreview(value);
        })
        .catch(error => {
          if (alive() && [401, 403].includes(error.status)) onPreview({});
        });
    }

    const actions = [];
    const signal = new AbortController();
    const alive = () => !disposed && ctx.isActive("codeEditor");
    const dirty = tab => tab.model.getValue() !== tab.saved;
    const changed = () => [...tabs.values()].some(dirty);
    const beforeUnload = event => {
      if (alive() && (changed() || room?.pending())) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    const guard = App.addNavigationGuard?.(
      () => !alive() || (!changed() && !room?.pending()) || App.confirm(App.t("profile.discard_changes"))
    );
    function notify(error) {
      if (alive() && error?.name !== "AbortError") App.toast(error?.message || t("failed"), true);
    }
    async function perform(work) {
      if (!alive() || busy) return;
      busy = true;
      actions.forEach(b => (b.disabled = true));
      try {
        await work();
      } catch (error) {
        notify(error);
      } finally {
        busy = false;
        if (alive()) update();
      }
    }
    async function mutate(action, payload, ready = () => true, requestSignal) {
      if (!hasGrant("layout.code") || !alive()) return null;
      const sensitive =
        ["publish", "apply"].includes(action) ||
        action.startsWith("assistant/") ||
        action.startsWith("rooms/") ||
        (action === "tools" && !["stop", "interrupt"].includes(payload?.action));
      if (
        !(await App.ensureRecentAuth({ sensitive, strict: sensitive, signal: signal.signal })) ||
        !alive() ||
        !ready()
      )
        return null;
      return request(base + "/" + action, { method: "POST", body: payload, signal: requestSignal });
    }
    function addAction(host, key, action, cls) {
      const control = button(t(key), () => perform(action), cls || "btn btn-sm btn-light-primary");
      control.dataset.editorAction = key;
      host.append(control);
      actions.push(control);
      return control;
    }
    function update() {
      if (!alive()) return;
      pathLabel.replaceChildren();
      if (active && /^\.github\/workflows\/[^/]+\.ya?ml$/.test(active.path) && hasGrant("*")) {
        const studio = button(
          App.t("workflow_studio.visual"),
          () =>
            perform(async () => {
              if (changed() && (!(await saveAll()) || changed())) return;
              if (alive())
                location.assign(
                  "/admin?tab=core&coreTab=githubCenter&ciStudio=1&ciFile=" + encodeURIComponent(active.path)
                );
            }),
          "btn btn-sm btn-light-primary me-3"
        );
        pathLabel.append(studio);
      }
      const parts = directory ? directory.split("/") : [];
      for (let i = 0; i <= parts.length; i++) {
        if (i > 1) pathLabel.append(node("span", "/", "text-muted mx-2"));
        const target = parts.slice(0, i).join("/");
        const crumb = node("a", i ? parts[i - 1] : "/", "text-primary text-break");
        if (i === 0 && parts.length) crumb.classList.add("me-2");
        crumb.href = "#";
        crumb.dataset.editorDirectory = target;
        if (i === parts.length) crumb.setAttribute("aria-current", "location");
        crumb.addEventListener("click", event => {
          event.preventDefault();
          perform(async () => {
            directory = target;
            await refresh();
            update();
          });
        });
        pathLabel.append(crumb);
      }
      for (const control of actions) control.disabled = busy;
      for (const control of panel.querySelectorAll("[data-needs-file]")) control.disabled = busy || !active;
      saveAllControl.disabled = busy || !changed();
      if (autosaveControl) autosaveControl.disabled = busy;
      status.textContent = active
        ? active.path + (active.model.getValue() !== active.saved ? " • " + t("unsaved") : "")
        : t("open_file");
      renderTabs();
      layout?.present();
      mobile?.present();
      center?.update();
      recovery?.schedule();
    }
    function language(filename) {
      const extension = filename.split(".").pop().toLowerCase();
      return (
        {
          js: "javascript",
          mjs: "javascript",
          cjs: "javascript",
          ts: "typescript",
          mts: "typescript",
          cts: "typescript",
          jsx: "javascript",
          tsx: "typescript",
          ejs: "ejs",
          php: "php",
          css: "css",
          scss: "scss",
          json: "json",
          html: "html",
          md: "markdown",
          yml: "yaml",
          yaml: "yaml",
          sql: "sql",
          sh: "shell",
          xml: "xml",
          txt: "plaintext"
        }[extension] || "plaintext"
      );
    }
    function renderTabs() {
      tabBar.replaceChildren();
      for (const tab of tabs.values()) {
        const item = node("li", "", "nav-item d-flex align-items-center flex-shrink-0");
        item.setAttribute("role", "presentation");
        const link = node(
          "a",
          tab.path.split("/").pop() + (tab.model.getValue() !== tab.saved ? " •" : ""),
          "nav-link px-3" + (tab === active ? " active" : "")
        );
        link.href = "#";
        link.title = tab.path;
        layout?.movable(link, tab);
        link.setAttribute("role", "tab");
        link.setAttribute("aria-selected", String(tab === active));
        link.tabIndex = tab === active ? 0 : -1;
        link.addEventListener("click", event => {
          event.preventDefault();
          activate(tab);
        });
        const close = button(
          "×",
          () =>
            perform(async () => {
              if (tab.model.getValue() !== tab.saved && !(await App.confirm(t("discard")))) return;
              if (!alive()) return;
              tabs.delete(tab.path);
              tab.model.dispose();
              if (active === tab) {
                active = null;
                editor.setModel(null);
                const next = tabs.values().next().value;
                if (next) activate(next);
              }
              update();
            }),
          "btn btn-sm btn-icon btn-light"
        );
        close.setAttribute("aria-label", t("close") + " " + tab.path);
        item.append(link, close);
        tabBar.append(item);
      }
    }
    function activate(tab, line, column = 1) {
      if (!alive()) return;
      recovery?.capture(active);
      const position = tab.sessionView;
      if (active) {
        active.views ||= new WeakMap();
        active.views.set(editor, editor.saveViewState());
      }
      active = tab;
      explorer?.remember(tab.path);
      editor.setModel(tab.model);
      const savedView = tab.views?.get(editor);
      if (savedView) editor.restoreViewState(savedView);
      else if (position) {
        tab.sessionView = position;
        recovery?.place(tab);
      }
      if (line) {
        editor.setPosition({ lineNumber: line, column });
        editor.revealLineInCenter(line);
      }
      problems.replaceChildren();
      historyHost.replaceChildren();
      update();
      editor.focus();
    }
    async function open(filename, line, column) {
      if (tabs.has(filename)) {
        activate(tabs.get(filename), line, column);
        return;
      }
      const data = await request(base + "/file?path=" + encodeURIComponent(filename));
      if (!alive()) return;
      if (tabs.has(filename)) {
        activate(tabs.get(filename), line, column);
        return;
      }
      const tab = {
        path: filename,
        saved: data.content,
        revision: data.revision,
        model: monaco.editor.createModel(
          data.content,
          language(filename),
          monaco.Uri.from({ scheme: "inmemory", authority: "workspace", path: "/" + filename })
        )
      };
      tabs.set(filename, tab);
      activate(tab, line, column);
    }
    async function refresh() {
      const id = ++treeGeneration,
        target = directory;
      const data = await request(base + "?path=" + encodeURIComponent(target));
      if (!alive() || id !== treeGeneration || target !== directory) return;
      if (Number.isSafeInteger(data.maxUpload) && data.maxUpload >= 0) uploadOwner?.setMaxBytes(data.maxUpload);
      visibleFiles = new Set(data.entries.filter(entry => !entry.directory).map(entry => entry.path));
      explorer.render(data.entries);
      update();
    }
    async function create(directoryFlag) {
      const name = await App.prompt(t(directoryFlag ? "new_folder" : "new_file"), "");
      if (!name || !alive()) return;
      const filename = directory ? directory + "/" + name : name;
      if (!(await mutate("create", { path: filename, directory: directoryFlag }))) return;
      await refresh();
      if (!directoryFlag) await open(filename);
    }
    async function rename(entry) {
      if ([...tabs.values()].some(tab => tab.path === entry.path || tab.path.startsWith(entry.path + "/"))) {
        await App.alert(t("close_before_move"));
        return;
      }
      const to = await App.prompt(t("destination"), entry.path);
      if (!to || !alive()) return;
      if (await mutate("move", { path: entry.path, to })) {
        App.toast(t("saved"));
        await refresh();
      }
    }
    async function remove(entry) {
      const tab = tabs.get(entry.path);
      const ready = () => tabs.get(entry.path) === tab && (!tab || !dirty(tab) || protectEdits(tab));
      if (!ready() || !(await App.confirm(t(entry.directory ? "delete_empty_folder" : "delete_confirm"))) || !alive())
        return;
      const metadata = entry.directory
        ? {}
        : tab || (await request(base + "/metadata?path=" + encodeURIComponent(entry.path)));
      if (
        !alive() ||
        !(await mutate(
          entry.directory ? "removeDirectory" : "remove",
          { path: entry.path, revision: metadata.revision },
          ready
        ))
      )
        return;
      receiveSource(tab, { removed: true });
      await refresh();
      App.toast(t("deleted"));
    }
    async function extract(entry) {
      const to = await App.prompt(t("extract_to"), entry.path.replace(/\.zip$/i, ""));
      if (!to || !alive()) return;
      if (await mutate("extract", { path: entry.path, to })) {
        await refresh();
        App.toast(t("extracted"));
      }
    }
    async function saveTabs(candidateTabs, automatic = false) {
      const pending = candidateTabs.filter(dirty).map(tab => ({ tab, content: tab.model.getValue() }));
      if (!pending.length || !hasGrant("layout.code") || !alive()) return false;
      if (!automatic && (!(await App.ensureRecentAuth()) || !alive())) return false;

      let saved = 0;
      for (const { tab, content } of pending) {
        if (!alive()) return false;
        try {
          const data = await request(base + "/save", {
            method: "POST",
            body: { path: tab.path, content, revision: tab.revision }
          });
          if (!alive()) return false;
          tab.revision = data.revision;
          tab.saved = content;
          saved++;
        } catch (error) {
          if (!alive()) return false;
          if (automatic) {
            autosaveControl.checked = false;
            App.toast(t("autosave_paused"), true);
          }
          App.toast(tab.path + " · " + (error.message || t("failed")), true);
          if (error.status === 409) {
            const latest = await request(base + "/file?" + new URLSearchParams({ path: tab.path }), {
              signal: signal.signal
            });
            if (!alive()) return false;
            toolsUi?.openComparison(tab.path, latest.content, tab.model.getValue(), {
              saved: true,
              keepDraft: async () => {
                if (!(await App.confirm(t("save_conflict_overwrite"))) || !alive() || tabs.get(tab.path) !== tab)
                  return false;
                tab.saved = latest.content;
                tab.revision = latest.revision;
                return saveTabs([tab]);
              }
            });
          }
          if (automatic || [401, 403, 429, 503].includes(error.status)) break;
        }
      }
      if (saved) {
        changesHost.replaceChildren();
        if (!automatic) App.toast(t("save_result", { saved, count: pending.length }), saved !== pending.length);
      }
      update();
      return saved === pending.length;
    }
    function scheduleAutosave() {
      clearTimeout(autosaveTimer);
      if (!autosaveControl?.checked || !changed() || !alive()) return;
      autosaveTimer = setTimeout(() => {
        if (busy) scheduleAutosave();
        else void perform(() => saveTabs([...tabs.values()], true));
      }, 1600);
    }
    const save = () => saveTabs(active ? [active] : []);
    const saveAll = () => saveTabs([...tabs.values()]);
    async function saveBeforeRelease() {
      if (!changed()) return true;
      if (!(await App.confirm(t("save_release_confirm"))) || !alive()) return false;
      return (await saveAll()) && !changed();
    }
    async function analyze(format = false, quiet = false) {
      const tab = active;
      if (!tab) return;
      const content = tab.model.getValue(),
        id = ++generation;
      const data = await request(base + (format ? "/format" : "/check"), {
        method: "POST",
        body: { path: tab.path, content }
      });
      if (!alive() || id !== generation || active !== tab || tab.model.isDisposed() || tab.model.getValue() !== content)
        return;
      problems.replaceChildren();
      center?.set(tab.path, content, data.diagnostics || []);
      monaco.editor.setModelMarkers(
        tab.model,
        "server",
        (data.diagnostics || []).map(d => ({
          severity: monaco.MarkerSeverity.Error,
          message: d.message,
          startLineNumber: d.line,
          startColumn: d.column,
          endLineNumber: d.line,
          endColumn: d.column + 1
        }))
      );
      if (!data.supported) problems.append(node("p", t("unsupported"), "text-muted"));
      else if (!data.diagnostics.length) problems.append(node("p", t("syntax_ok"), "text-success"));
      for (const d of data.diagnostics || []) {
        const item = button(
          tab.path + ":" + d.line + " " + d.message,
          () => {
            editor.setPosition({ lineNumber: d.line, column: d.column });
            editor.revealLineInCenter(d.line);
            editor.focus();
          },
          "btn btn-sm btn-light-danger text-start text-break"
        );
        problems.append(item);
      }
      if (format && data.formatted)
        editor.executeEdits("format", [{ range: tab.model.getFullModelRange(), text: data.content }]);
      else if (format && !quiet && !data.diagnostics.length) App.toast(t("format_unavailable"));
    }
    async function showHistory() {
      const tab = active;
      if (!tab) return;
      const list = await request(base + "/history?path=" + encodeURIComponent(tab.path));
      if (!alive() || active !== tab) return;
      historyHost.replaceChildren(node("h4", t("history")));
      versions.history(historyHost, tab, list);
      if (!list.length) historyHost.append(node("p", t("empty"), "text-muted"));
      for (const item of list)
        historyHost.append(
          button(
            new Date(item.at).toLocaleString(),
            () =>
              perform(async () => {
                const data = await request(base + "/version?path=" + encodeURIComponent(tab.path) + "&id=" + item.id);
                if (!alive() || active !== tab || !(await App.confirm(t("restore_confirm"))) || !alive()) return;
                editor.executeEdits("restore", [{ range: tab.model.getFullModelRange(), text: data.content }]);
                update();
              }),
            "btn btn-sm btn-light text-start"
          )
        );
    }
    async function download(filename) {
      try {
        if (
          !filename &&
          (!(await App.ensureRecentAuth({ sensitive: true, strict: true, signal: signal.signal })) || !alive())
        )
          return false;
        const response = await fetch(base + (filename ? "/download?path=" + encodeURIComponent(filename) : "/export"), {
          credentials: "same-origin",
          headers: scopedHeaders,
          signal: signal.signal
        });
        if (!response.ok) throw new Error(t("failed"));
        const blob = await response.blob();
        if (!alive()) return;
        const url = URL.createObjectURL(blob),
          link = node("a");
        link.href = url;
        link.download = filename ? filename.split("/").pop() : "code-workspace.zip";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return true;
      } catch (error) {
        notify(error);
        return false;
      }
    }
    function closeWorkspaceTabs() {
      if (changed()) {
        // A user may type while a sync or reset request is in flight.
        autosaveControl.checked = false;
        App.toast(t("sync_tabs_preserved"), true);
        return;
      }
      editor.setModel(null);
      tabs.forEach(tab => tab.model.dispose());
      tabs.clear();
      active = null;
      problems.replaceChildren();
      historyHost.replaceChildren();
    }
    function protectEdits(tab, original = tab.saved) {
      autosaveControl.checked = false;
      clearTimeout(autosaveTimer);
      toolsUi?.openComparison(tab.path, original, tab.model.getValue(), { saved: true, downloadEdits: true });
      App.toast(t("sync_preserved", { path: tab.path }), true);
      return false;
    }
    function receiveSource(tab, data) {
      if (!tab || tabs.get(tab.path) !== tab) return;
      if (dirty(tab)) return protectEdits(tab, data.content ?? "");
      if (data.removed || data.binary) {
        tabs.delete(tab.path);
        if (active === tab) {
          editor.setModel(null);
          active = null;
          const next = tabs.values().next().value;
          if (next) activate(next);
        }
        tab.model.dispose();
        return;
      }
      if (typeof data.content !== "string" || !data.revision) return;
      tab.saved = data.content;
      tab.revision = data.revision;
      if (tab.model.getValue() !== data.content) tab.model.setValue(data.content);
    }
    async function useSource(path, item) {
      const tab = tabs.get(path);
      const ready = () => tabs.get(path) === tab && (!tab || !dirty(tab) || protectEdits(tab));
      if (!ready() || !(await App.confirm(item ? t("sync_source_confirm", { path }) : t("source_confirm"))) || !alive())
        return;
      const data = item
        ? await mutate("resolveSync", { path, choice: "source", revision: item.revision, includeFile: !!tab }, ready)
        : await mutate("source", { path, revision: tab.revision }, ready);
      if (!data || !alive()) return;
      const preserved = receiveSource(tab, data) === false;
      changesHost.replaceChildren();
      await refresh();
      await loadSyncStatus();
      if (!preserved) App.toast(t(item ? "sync_resolved" : "source_loaded"));
    }
    async function loadSyncStatus() {
      const data = await request(base + "/sync-status", { signal: signal.signal });
      if (!alive() || !syncHost) return data;
      syncHost.replaceChildren(node("div", t("workspace_count", { count: data.count }), "fw-semibold fs-7 mb-2"));
      if (data.conflicts.length) {
        syncHost.append(
          node("div", t("sync_conflict_count", { count: data.conflicts.length }), "alert alert-warning py-2")
        );
        for (const item of data.conflicts) {
          const row = node("div", "", "d-flex flex-wrap gap-2 align-items-center mb-2");
          row.append(node("span", item.path, "text-break flex-grow-1"));
          row.append(
            button(
              t("sync_keep"),
              () =>
                perform(async () => {
                  if (await mutate("resolveSync", { path: item.path, choice: "keep", revision: item.revision })) {
                    await loadSyncStatus();
                    App.toast(t("sync_resolved"));
                  }
                }),
              "btn btn-sm btn-light-primary"
            )
          );
          row.append(
            button(t("sync_source"), () => perform(() => useSource(item.path, item)), "btn btn-sm btn-light-danger")
          );
          syncHost.append(row);
        }
      }
      return data;
    }
    async function syncWorkspace() {
      if (changed()) return App.toast(t("save_all_first"), true);
      if (!(await App.confirm(t("sync_confirm"))) || !alive()) return;
      const result = await mutate("sync", {});
      if (!result) return;
      closeWorkspaceTabs();
      directory = "";
      await refresh();
      await loadSyncStatus();
      App.toast(t("sync_result", { count: result.updated, conflicts: result.conflicts.length }));
    }
    async function clearWorkspace() {
      if (changed()) return App.toast(t("save_all_first"), true);
      const state = await request(base + "/sync-status");
      if (!(await App.confirm(t("clear_confirm", { count: state.count }))) || !alive()) return;
      if (!(await download()) || !alive()) return;
      const phrase = await App.prompt(t("clear_phrase"), "");
      if (phrase !== "DELETE" || !alive()) return;
      const result = await mutate("clearDraft", { revision: state.revision, confirm: "DELETE" });
      if (!result) return;
      closeWorkspaceTabs();
      explorer?.reset();
      versions?.reset();
      center?.reset();
      await recovery?.initialize();
      directory = "";
      await refresh();
      await loadSyncStatus();
      changesHost?.replaceChildren();
      App.toast(t("clear_done", { count: result.removed }));
    }
    const preferenceKey = "ismd5.code-editor.preferences";
    let preferences = { fontSize: 14, wrap: true, minimap: false };
    try {
      const stored = JSON.parse(
        window.localStorage.getItem(preferenceKey) ?? window.localStorage.getItem("quangit.code-editor.preferences")
      );
      if (Number.isInteger(stored?.fontSize)) preferences.fontSize = Math.min(24, Math.max(11, stored.fontSize));
      if (typeof stored?.mobileKeys === "boolean") preferences.mobileKeys = stored.mobileKeys;
      if (typeof stored?.wrap === "boolean") preferences.wrap = stored.wrap;
      if (typeof stored?.minimap === "boolean") preferences.minimap = stored.minimap;
      if (["single", "vertical", "horizontal"].includes(stored?.split)) preferences.split = stored.split;
      if (Number.isInteger(stored?.ratio)) preferences.ratio = Math.min(80, Math.max(20, stored.ratio));
      if (Number.isInteger(stored?.height)) preferences.height = Math.min(1400, Math.max(280, stored.height));
    } catch {
      // The editor is usable when a browser blocks local storage.
    }
    const editorOptions = () => ({
      fontSize: preferences.fontSize,
      wordWrap: preferences.wrap ? "on" : "off",
      minimap: { enabled: preferences.minimap }
    });
    function updatePreferences(next) {
      preferences = { ...preferences, ...next };
      layout?.configure(editorOptions());
      try {
        window.localStorage.setItem(preferenceKey, JSON.stringify(preferences));
      } catch {
        // The change still applies for this visit.
      }
    }

    async function render() {
      panel.replaceChildren();
      panel.dataset.codeEditor = "1";
      const shell = node("div", "", "card card-flush"),
        body = node("div", "", "card-body p-4");
      body.append(node("h2", t("title"), "fs-3"), node("p", t("draft_notice"), "text-muted fs-7"));
      const tools = node("div", "", "d-flex gap-2 flex-wrap mb-4");
      addAction(tools, "seed", syncWorkspace);
      addAction(tools, "clear_all", clearWorkspace, "btn btn-sm btn-light-danger");
      addAction(tools, "new_file", () => create(false));
      addAction(tools, "new_folder", () => create(true));
      addAction(tools, "up", async () => {
        directory = directory.split("/").slice(0, -1).join("/");
        await refresh();
      });
      addAction(tools, "refresh", refresh);
      addAction(tools, "export", () => download());
      body.append(tools);
      syncHost = node("div", "", "mb-3");
      body.append(syncHost);
      await Promise.all(
        [
          "/api/admin/assets/js/admin-operations-tools.js",
          "/api/admin/assets/js/admin-release-progress.js",
          "/api/admin/assets/js/admin/code-editor-search.js"
        ].map(ctx.loadScript)
      );
      if (!alive()) return;
      const sourceOperations = node("details", "", "mb-5");
      sourceOperations.dataset.editorSource = "1";
      sourceOperations.append(node("summary", App.t("admin_ops.source_title"), "fw-bold py-3"));
      const sourceOperationsHost = node("div");
      sourceOperations.append(sourceOperationsHost);
      body.append(sourceOperations);
      let sourceOperationsLoaded = false;
      sourceOperations.addEventListener("toggle", async () => {
        if (!sourceOperations.open || sourceOperationsLoaded || disposed) return;
        sourceOperationsLoaded = true;
        sourceOperationsCleanup = await window.renderAdminOperationsTool(sourceOperationsHost, {
          kind: "source",
          showMerge: (...args) => git.merge(...args),
          has: ctx.hasGrant,
          alive: () => !disposed,
          request
        });
        if (disposed) sourceOperationsCleanup?.();
      });

      const releaseTools = node("div", "", "d-flex flex-wrap gap-3 align-items-center mb-4");
      versionHost = node("div", "", "text-muted text-break fs-7 mb-3");
      if (hasGrant("updates.write")) {
        addAction(releaseTools, "apply_release", applyRelease, "btn btn-sm btn-primary");
        addAction(releaseTools, "publish", publish);
        addAction(releaseTools, "check_release", checkRelease);
      }
      addAction(releaseTools, "changes", loadChanges);
      addAction(releaseTools, "publish_refresh", loadPublication);
      addAction(releaseTools, "publication_history", showPublicationHistory);
      changesHost = node("div", "", "text-break fs-7 mb-4");
      publicationHost = node("div", "", "text-break fs-7 mb-4");
      publicationHost.dataset.editorRelease = "";
      // Reserve the space while Monaco, the conflict list and the release header settle.
      // Otherwise an early tap on a phone can land on a different action mid-layout.
      previewControls = node("div", "", "d-flex flex-wrap align-items-center gap-2 mb-3 invisible");
      previewStart = addAction(previewControls, "preview_start", startPreview);
      previewSize = node("select", "", "form-select form-select-sm w-auto mw-100");
      previewSize.dataset.editorPreviewSize = "1";
      previewSize.setAttribute("aria-label", t("preview_size"));
      for (const [name, [width, height]] of Object.entries(previewScreens)) {
        const option = node("option", t("preview_" + name) + " · " + width + " × " + height);
        option.value = name;
        previewSize.append(option);
      }
      previewSize.value = innerWidth >= 1200 ? "desktop" : "phone";
      previewControls.append(previewSize);
      previewBeside = addAction(previewControls, "preview_beside", () => openPreview(true));
      previewBeside.title = t("preview_separate");
      previewOpen = addAction(previewControls, "preview_open", () => openPreview());
      previewStop = addAction(previewControls, "preview_stop", stopPreview);
      previewRetry = addAction(previewControls, "preview_retry", startPreview);
      previewDetails = node("span", "", "text-muted fs-7");
      previewDetails.dataset.editorPreviewStatus = "";
      previewDetails.setAttribute("role", "status");
      previewFiles = node("details", "", "w-100 fs-7");
      previewFiles.dataset.editorPreviewPending = "1";
      previewMethod = node("span", "", "text-muted text-break fs-7");
      previewMethod.dataset.editorPreviewRefresh = "1";
      previewControls.append(previewDetails, previewMethod, previewFiles);
      window.addEventListener("offline", () => onPreview(previewStatus), { signal: signal.signal });
      window.addEventListener("online", loadPreview, { signal: signal.signal });
      window.addEventListener("pagehide", leavePreview, { signal: signal.signal });
      onPreview({});
      body.append(versionHost, previewControls, releaseTools, changesHost, publicationHost);
      App.socket?.on("code-editor:preview", onPreviewSocket);
      App.socket?.on("connect", loadPreview);
      loadPreview();
      const upload = node("div", "", "border rounded p-3 mb-4");
      const fileInput = node("input", "", "form-control");
      fileInput.type = "file";
      fileInput.multiple = true;
      const uploadLabel = node("label", t("upload"), "form-label");
      uploadLabel.htmlFor = "code-editor-upload";
      fileInput.id = "code-editor-upload";
      upload.append(uploadLabel, fileInput);
      body.append(upload);
      if (App.media?.upload)
        uploadOwner = App.media.upload(upload, {
          input: fileInput,
          maxFiles: App.adminEditorUnlimited ? 0 : 20,
          maxBytes: App.adminEditorUnlimited ? 0 : 12 * 1024 * 1024
        });
      upload.querySelector(".dz-default")?.remove();
      const uploadAction = addAction(body, "upload", async () => {
        const files = [...fileInput.files],
          destination = directory;
        if (!files.length) return;
        if (!(await App.ensureRecentAuth()) || !alive()) return;
        let failures = 0;
        let uploaded = 0;
        for (const file of files) {
          try {
            uploadOwner?.progress(file, 0, App.t("ui_media.uploading"));
            const base64 = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onerror = reject;
              reader.onload = () => resolve(String(reader.result).split(",")[1]);
              reader.readAsDataURL(file);
            });
            if (!alive()) return;
            const filename = destination ? destination + "/" + file.name : file.name;
            const tab = tabs.get(filename);
            let revision;
            if (visibleFiles.has(filename)) {
              if (tab && dirty(tab)) throw new Error(t("save_all_first"));
              revision = (await request(base + "/metadata?path=" + encodeURIComponent(filename))).revision;
              if (!(await App.confirm(t("replace_uploaded_file", { path: filename }))) || !alive()) continue;
            }
            await request(base + "/upload", {
              method: "POST",
              body: { path: filename, base64, ...(revision ? { revision } : {}) }
            });
            if (tab) {
              tabs.delete(filename);
              if (active === tab) {
                active = null;
                editor.setModel(null);
              }
              tab.model.dispose();
              update();
            }
            uploaded++;
            uploadOwner?.remove?.(file);
          } catch (error) {
            if (!alive() || error.name === "AbortError") return;
            failures++;
            uploadOwner?.progress(file, 0, error.message);
          }
        }
        if (!failures) {
          uploadOwner?.clear?.();
          fileInput.value = "";
        }
        await refresh();
        if (uploaded || failures)
          App.toast(failures ? App.t("nc.upload_partial", { count: failures }) : t("uploaded"), Boolean(failures));
      });
      uploadOwner?.bindAction(uploadAction, { label: App.t("nc.upload_all") });
      const { searchBox, results, filters, query, mode, cancel } = window.createCodeEditorSearch({
        App,
        node,
        button,
        input,
        t,
        request,
        base,
        signal: signal.signal,
        alive,
        perform,
        open,
        addAction,
        searchSummary,
        replaceInWorkspace
      });
      addAction(searchBox, "batch_undo", undoBatch);
      batchCheck = addAction(searchBox, "batch_check", checkBatch, "btn btn-sm btn-warning");
      batchCheck.hidden = !pendingBatch;
      searchBox.append(cancel, filters);
      panel.addEventListener(
        "keydown",
        event => {
          if (event.target.closest("[data-editor-tools]")) return;
          if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "p")
            return;
          event.preventDefault();
          event.stopPropagation();
          mode.value = "path";
          mode.dispatchEvent(new Event("change"));
          query.focus();
          query.select();
        },
        { capture: true, signal: signal.signal }
      );
      body.append(searchBox, results);
      const grid = node("div", "", "row g-4"),
        sidebar = node("div", "", "col-12 col-lg-3 min-w-0"),
        main = node("div", "", "col-12 col-lg-9 min-w-0");
      pathLabel = node("nav", "", "d-flex flex-wrap align-items-center fw-semibold text-break mb-2");
      pathLabel.setAttribute("aria-label", t("breadcrumbs"));
      tree = node("div", "", "overflow-auto border rounded p-2");
      tree.style.maxHeight = "420px";
      sidebar.append(pathLabel, tree);
      tabBar = node("ul", "", "nav nav-tabs flex-nowrap overflow-auto");
      tabBar.dataset.editorFileTabs = "1";
      tabBar.setAttribute("role", "tablist");
      tabBar.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const links = [...tabBar.querySelectorAll('[role="tab"]')],
          index = links.indexOf(document.activeElement);
        if (index < 0) return;
        event.preventDefault();
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? links.length - 1
              : (index + (event.key === "ArrowLeft" ? -1 : 1) + links.length) % links.length;
        links[next]?.click();
        tabBar.querySelectorAll('[role="tab"]')[next]?.focus();
      });
      const toolbar = node("div", "", "d-flex flex-wrap gap-2 py-3");
      addAction(toolbar, "save", save).dataset.needsFile = "1";
      saveAllControl = addAction(toolbar, "save_all", saveAll);
      saveAllControl.title = t("save_all_shortcut");
      const autosaveLabel = node("label", "", "form-check form-switch align-self-center");
      autosaveControl = node("input", "", "form-check-input");
      autosaveControl.type = "checkbox";
      autosaveLabel.append(autosaveControl, node("span", t("autosave"), "form-check-label"));
      toolbar.append(autosaveLabel);
      autosaveControl.onchange = () =>
        perform(async () => {
          if (!autosaveControl.checked) return;
          if (!(await App.ensureRecentAuth({ signal: signal.signal })) || !alive()) {
            autosaveControl.checked = false;
            return;
          }
          await saveTabs([...tabs.values()], true);
        });
      for (const [key, work] of [
        [
          "compare_saved",
          () => {
            if (active) toolsUi?.openComparison(active.path, active.saved, active.model.getValue(), { saved: true });
          }
        ],
        ["check", () => analyze()],
        ["format", () => analyze(true)],
        ["history", showHistory],
        ["blame", () => git.blame()],
        ["source", () => active && useSource(active.path)],
        [
          "reload",
          async () => {
            const tab = active;
            if (!tab) return;
            const version = tab.model.getVersionId();
            if (!(await App.confirm(t("reload_confirm"))) || !alive()) return;
            const data = await request(base + "/file?path=" + encodeURIComponent(tab.path));
            if (!alive() || tabs.get(tab.path) !== tab) return;
            if (tab.model.getVersionId() !== version) return protectEdits(tab, data.content);
            tab.model.setValue(data.content);
            tab.saved = data.content;
            tab.revision = data.revision;
            update();
          }
        ]
      ])
        addAction(toolbar, key, work).dataset.needsFile = "1";
      const editorTools = App.actionMenu([
        ...[
          ["find_in_file", "actions.find"],
          ["replace_in_file", "editor.action.startFindReplaceAction"],
          ["goto_line", "editor.action.gotoLine"]
        ].map(([key, id]) => ({
          label: t(key),
          action: () => {
            if (active) {
              editor.focus();
              editor.getAction(id)?.run().catch(notify);
            }
          }
        })),
        { divider: true },
        { label: t("toggle_wrap"), action: () => updatePreferences({ wrap: !preferences.wrap }) },
        { label: t("toggle_minimap"), action: () => updatePreferences({ minimap: !preferences.minimap }) },
        {
          label: t("font_larger"),
          action: () => updatePreferences({ fontSize: Math.min(24, preferences.fontSize + 1) })
        },
        {
          label: t("font_smaller"),
          action: () => updatePreferences({ fontSize: Math.max(11, preferences.fontSize - 1) })
        },
        { label: t("reset_editor_view"), action: () => updatePreferences({ wrap: true, minimap: false, fontSize: 14 }) }
      ]);
      const editorToolsElement = editorTools.element || editorTools;
      const editorToolsToggle = editorToolsElement.querySelector(".dropdown-toggle");
      editorToolsToggle?.setAttribute("aria-label", t("editor_tools"));
      editorToolsElement.dataset.editorDisplayTools = "1";
      toolbar.append(editorToolsElement);
      const host = node("div", "", "border rounded");
      host.style.height = "520px";
      host.style.minWidth = "0";
      host.dataset.editorHost = "1";
      const primaryHost = node("div", "", "min-w-0 h-100 p-1");
      primaryHost.style.overflow = "hidden";
      primaryHost.style.minHeight = "0";
      host.append(primaryHost);
      status = node("div", "", "text-muted text-break fs-7 my-2");
      status.setAttribute("role", "status");
      problems = node("div", "", "d-flex flex-column gap-2 mt-3");
      problems.setAttribute("aria-live", "polite");
      historyHost = node("div", "", "d-flex flex-column gap-2 mt-3");
      main.append(tabBar, toolbar, host, status, problems, historyHost);
      grid.append(sidebar, main);
      body.append(grid);
      shell.append(body);
      panel.append(shell);
      try {
        monaco = await loadMonaco(ctx);
      } catch (error) {
        host.append(node("p", t("load_failed"), "text-danger p-3"));
        throw error;
      }
      if (!alive()) return;
      if (!monaco.languages.getLanguages().some(item => item.id === "ejs")) {
        monaco.languages.register({ id: "ejs", extensions: [".ejs"] });
        monaco.languages.setMonarchTokensProvider("ejs", {
          defaultToken: "",
          tokenizer: {
            root: [
              [/<%%/, "delimiter.ejs"],
              [/<%#/, { token: "comment.ejs", next: "@comment" }],
              [/<%[-_=]?/, { token: "delimiter.ejs", next: "@script", nextEmbedded: "javascript" }],
              [/(<\/?)([\w:-]+)/, ["delimiter.html", "tag.html"]],
              [/\/?>/, "delimiter.html"],
              [/[\w:-]+(?=\s*=)/, "attribute.name.html"],
              [/"[^"]*"|'[^']*'/, "attribute.value.html"]
            ],
            comment: [
              [/%>/, { token: "comment.ejs", next: "@pop" }],
              [/[^%]+|%/, "comment.ejs"]
            ],
            script: [
              [/[-_]?%>/, { token: "delimiter.ejs", next: "@pop", nextEmbedded: "@pop" }],
              [/[^%]+|%/, ""]
            ]
          }
        });
      }
      const theme = () => (document.documentElement.getAttribute("data-bs-theme") === "dark" ? "vs-dark" : "vs");
      editor = monaco.editor.create(primaryHost, {
        ariaLabel: t("primary_editor"),
        automaticLayout: true,
        theme: theme(),
        model: null,
        ...editorOptions(),
        scrollBeyondLastLine: false
      });
      await Promise.all(
        [
          "tools",
          "session",
          "layout",
          "tree",
          "history",
          "git",
          "problems",
          "mobile",
          "project",
          "assistant",
          "room"
        ].map(name => ctx.loadScript("/api/admin/assets/js/admin/code-editor-" + name + ".js"))
      );
      if (!alive()) return;
      explorer = window.createCodeEditorTree({
        App,
        node,
        button,
        t,
        request,
        mutate,
        perform,
        base,
        alive,
        signal: signal.signal,
        tree,
        open,
        refresh,
        remove,
        rename,
        extract,
        download,
        enter: name => {
          directory = name;
          return refresh();
        },
        ready: name => {
          if (!tabs.has(name)) return true;
          App.toast(t("close_before_move"), true);
          return false;
        },
        notify
      });
      git = window.createCodeEditorGit({
        App,
        workspace,
        node,
        button,
        t,
        request,
        signal: signal.signal,
        base,
        alive,
        changed,
        perform,
        mutate,
        open,
        active: () => active,
        notify,
        reviewChange: name => toolsUi?.reviewChange(name),
        monaco,
        language,
        canPublish: hasGrant("updates.write"),
        receive: (name, file) => {
          receiveSource(tabs.get(name), file);
          update();
        }
      });
      pathLabel.before(git.panel);
      versions = window.createCodeEditorHistory({
        App,
        node,
        button,
        t,
        request,
        perform,
        mutate,
        changed,
        active: () => active,
        alive,
        base,
        signal: signal.signal,
        applyBatch,
        notify,
        compare: (...args) => toolsUi?.openComparison(...args)
      });
      tree.before(versions.panel);
      recovery = window.createEditorSession({
        explorer,
        currentEditor: () => editor,
        panes: () => layout?.snapshot(),
        restorePanes: state => layout?.restore(state),
        App,
        editor,
        base,
        request,
        node,
        button,
        t,
        tabs,
        active: () => active,
        busy: () => busy,
        alive,
        changed,
        addAction,
        showDiffReview,
        mutate,
        open,
        activate,
        update,
        pauseAutosave: () => {
          autosaveControl.checked = false;
          clearTimeout(autosaveTimer);
        },
        signal: signal.signal
      });
      status.after(recovery.host);
      toolsUi = window.createCodeEditorTools({
        workspace,
        App,
        loadScript: ctx.loadScript,
        node,
        button,
        input,
        monaco,
        editor,
        base,
        request,
        mutate,
        open,
        alive,
        perform,
        changed,
        hasGrant,
        language,
        activePath: () => active?.path || "",
        applyFile: async (filename, data) => {
          const tab = tabs.get(filename);
          if (data.removed) {
            if (tab) {
              tabs.delete(filename);
              tab.model.dispose();
              if (active === tab) {
                active = null;
                editor.setModel(null);
              }
            }
          } else if (tab) {
            tab.model.setValue(data.content);
            tab.saved = data.content;
            tab.revision = data.revision;
          } else await open(filename);
          await refresh();
          update();
        }
      });
      center = window.createCodeEditorProblems({
        node,
        button,
        input,
        t,
        request,
        perform,
        base,
        alive,
        signal: signal.signal,
        App,
        tabs,
        open,
        compare: (...args) => toolsUi?.openComparison(...args),
        canReadCI: hasGrant("updates.read"),
        monaco,
        notify
      });
      const project = window.createCodeEditorProject({
        App,
        monaco,
        node,
        button,
        t,
        perform,
        active: () => active,
        current: () => editor,
        changed,
        alive,
        request,
        mutate,
        base,
        signal: signal.signal,
        open,
        tabs,
        applyBatch,
        center
      });
      main.append(project.panel, center.panel);
      if (hasGrant("*"))
        main.append(
          window.createCodeEditorAssistant({
            App,
            node,
            button,
            t,
            perform,
            active: () => active,
            current: () => editor,
            changed,
            alive,
            request,
            mutate,
            base,
            signal: signal.signal,
            applyBatch
          })
        );
      room = window.createCodeEditorRoom({
        App,
        node,
        button,
        input,
        t,
        perform,
        active: () => active,
        alive,
        mutate,
        base,
        signal: signal.signal,
        monaco,
        language,
        changed,
        applyBatch
      });
      main.append(room.panel, toolsUi.element);
      function select(view) {
        if (!alive() || view === editor) return;
        recovery?.capture(active);
        editor = view;
        active = [...tabs.values()].find(tab => tab.model === view.getModel()) || null;
        toolsUi?.setEditor(view);
        problems.replaceChildren();
        historyHost.replaceChildren();
        update();
      }
      const primary = editor;
      function attach(view) {
        view.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
          select(view);
          return perform(save);
        });
        view.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyS, () => perform(saveAll));
        const events = [
          view.onDidFocusEditorText(() => select(view)),
          view.onDidChangeModelContent(() => {
            if (view !== editor || !alive()) return;
            update();
            clearTimeout(typingTimer);
            typingTimer = setTimeout(() => analyze(false, true).catch(notify), 1300);
            scheduleAutosave();
          })
        ];
        if (view !== primary)
          events.push(
            view.onDidChangeCursorPosition(() => recovery?.schedule()),
            view.onDidScrollChange(() => recovery?.schedule())
          );
        const removeProject = project.attach(view);
        return () => {
          removeProject();
          events.forEach(event => event.dispose());
        };
      }
      editorChange = attach(primary);
      layout = window.createCodeEditorLayout({
        node,
        button,
        t,
        primary,
        primaryHost,
        host,
        main,
        toolbar,
        tabBar,
        tabs,
        current: () => editor,
        active: () => active,
        select,
        attach,
        options: editorOptions,
        monaco,
        signal: signal.signal,
        preferences,
        setPreferences: updatePreferences,
        update
      });
      mobile = window.createCodeEditorMobile({
        node,
        button,
        t,
        host,
        main,
        sidebar,
        toolbar,
        tabBar,
        primary,
        signal: signal.signal,
        save: () => perform(save),
        active: () => active,
        preferences,
        setPreferences: updatePreferences
      });
      themeObserver = new MutationObserver(() => monaco.editor.setTheme(theme()));
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-bs-theme"] });
      update();
      App.socket?.on("code-editor:publication", onPublication);
      App.socket?.on("connect", onPublicationConnect);
      App.socket?.on("disconnect", onPublicationDisconnect);
      await refresh();
      void recovery.initialize();
      const params = new URLSearchParams(location.search);
      const workflowFile = params.get("ciFile");
      const script = params.get("ciScript");
      if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(workflowFile || "") && alive())
        await open(workflowFile).catch(notify);
      else if (
        /^(scripts|test)\/[\w./-]+\.(?:[cm]?js|sh|php|py)$/.test(script || "") &&
        !script.includes("..") &&
        script.length <= 250 &&
        alive()
      )
        await open(script).catch(notify);
      await loadSyncStatus().catch(notify);
      await loadPublication().catch(notify);
      await loadIdentity().catch(() => {});
      if (alive()) previewControls.classList.remove("invisible");
    }
    const releaseText = key => App.t(["release_progress", key].join("."));
    const logPhases = receipt => [
      "runner",
      "checks",
      ...(receipt.liveProgress ? ["tests"] : []),
      ...(receipt.mode === "check"
        ? []
        : receipt.mode === "apply"
          ? ["build", ...(receipt.liveProgress ? ["rollout"] : [])]
          : ["push"])
    ];
    const phaseLabel = (phase, receipt) =>
      t("release_phase_" + (phase === "checks" && receipt.liveProgress ? "static" : phase));
    const completed = new Set([
      "checked",
      "applied",
      "deployed",
      "published",
      "review_required",
      "review_merged",
      "review_closed"
    ]);
    const previousReceipts = new Set();
    let publicationDisplay,
      publicationVersion = 0;
    function createPublicationDisplay(id) {
      const ui = window.AdminReleaseProgress;
      const timeline = ui.createTimeline(undefined, { compact: true });
      const details = node("div", "", "text-muted d-flex flex-wrap align-items-center gap-2 my-3");
      const connection = node("div", "", "text-muted fs-8 mb-2");
      connection.setAttribute("role", "status");
      const controls = node("div", "", "nav nav-pills flex-wrap gap-1 mb-2");
      const logHost = node("div");
      timeline.body.append(details, connection, controls, logHost);
      publicationHost.replaceChildren(timeline.element);
      const views = new Map();
      let selected = "journal",
        manual = false,
        renderedReceipt,
        renderedPhases;
      const select = (phase, jump = false) => {
        selected = phase;
        for (const [key, { control }] of views) {
          control.classList.toggle("active", key === phase);
          control.setAttribute("aria-pressed", String(key === phase));
        }
        const view = views.get(phase);
        if (view && logHost.firstChild !== view.log.element) {
          logHost.replaceChildren(view.log.element);
          if (jump) view.log.follow();
        }
      };
      const render = data => {
        const { logs, ...receipt } = data;
        const signature = JSON.stringify(receipt);
        const stateChanged = signature !== renderedReceipt;
        renderedReceipt = signature;
        if (stateChanged) {
          const mode = receipt.mode || "push";
          const phases = [
            ...(mode === "push" ? ["github_app"] : []),
            "preparing",
            "runner",
            "checks",
            ...(receipt.liveProgress ? ["tests"] : []),
            ...(mode === "apply"
              ? ["build", ...(receipt.liveProgress ? ["rollout"] : [])]
              : mode === "push"
                ? ["pushing", "create_pr", "ci", "merge", "deploy"]
                : [])
          ];
          const status = completed.has(receipt.status)
            ? "done"
            : receipt.status === "failed"
              ? "failed"
              : receipt.status === "unknown"
                ? "unknown"
                : receipt.status === "queued"
                  ? "waiting"
                  : "running";
          const skip =
            receipt.tests === "skipped" ? ["runner", "checks", "tests"] : receipt.unitTestsSkipped ? ["tests"] : [];
          if (mode === "apply" && receipt.status === "checked") skip.push("build", "rollout");
          if (receipt.status.startsWith("review_")) skip.push("ci", "merge", "deploy");
          if (receipt.status === "published") skip.push("deploy");
          const step = receipt.step || (status === "failed" || status === "running" ? phases[0] : null);
          timeline.render({
            label: t(mode === "apply" ? "apply_release" : mode === "check" ? "check_release" : "publish"),
            summary: t(
              mode === "apply" && receipt.status === "checked" ? "release_pending_only" : "release_" + receipt.status
            ),
            active: status === "running" || receipt.status === "queued",
            status,
            message:
              receipt.code === "publish_protected_path"
                ? t("release_publish_protected_path", { path: receipt.blockedPath })
                : receipt.pendingFiles?.length
                  ? t("release_pending_files", { count: receipt.pendingFiles.length })
                  : "",
            steps: ui.orderedSteps(phases, phase => phaseLabel(phase, receipt), { step, status, skip })
          });
          connection.textContent = ["done", "failed"].includes(status)
            ? ""
            : releaseText(receipt.code === "connection" || !App.socket?.connected ? "reconnecting" : "live");
          const wanted = ["journal", ...logPhases(receipt).filter(phase => !skip.includes(phase))];
          for (const phase of wanted) {
            if (views.has(phase)) {
              if (phase === "checks") views.get(phase).control.textContent = phaseLabel(phase, receipt);
              continue;
            }
            const label = phase === "journal" ? releaseText("journal") : phaseLabel(phase, receipt);
            const control = button(
              label,
              () => {
                manual = true;
                select(phase, true);
              },
              "btn btn-sm nav-link px-2 py-1"
            );
            control.dataset.editorReleaseLog = phase;
            const log = ui.createLog(label);
            views.set(phase, { control, log });
          }
          const signature = wanted.join(",");
          if (signature !== renderedPhases) {
            renderedPhases = signature;
            controls.replaceChildren(...wanted.map(phase => views.get(phase).control));
          }
          const observed = (receipt.events || []).map(event => {
            const stage = event.phase
              ? App.t(`update_management.steps.${event.phase}`)
              : event.step
                ? phaseLabel(event.step, receipt)
                : "";
            return [App.formatDateTime(event.at), t("release_" + event.status), stage].filter(Boolean).join(" · ");
          });
          if (receipt.createdAt)
            observed.unshift([App.formatDateTime(receipt.createdAt), t("release_queued")].join(" · "));
          if (!observed.length || !receipt.events?.length) {
            observed.push(
              [t("release_" + receipt.status), receipt.step && phaseLabel(receipt.step, receipt)]
                .filter(Boolean)
                .join(" · ")
            );
          }
          views.get("journal").log.update(observed.join("\n"));
          const runningLog = step === "pushing" ? "push" : step;
          select(
            !manual && status === "running" && wanted.includes(runningLog)
              ? runningLog
              : wanted.includes(selected)
                ? selected
                : "journal",
            true
          );
          renderPublicationDetails(details, receipt);
        }
        if (logs)
          for (const [phase, log] of Object.entries(logs)) {
            if (!Array.isArray(log?.lines)) continue;
            const text = log.lines.join("\n");
            views.get(phase)?.log.update(log.truncated ? t("release_log_truncated") + "\n" + text : text);
          }
      };
      return {
        id,
        render,
        reconnecting: () => {
          if (connection.textContent) connection.textContent = releaseText("reconnecting");
        },
        connected: () => {
          if (connection.textContent) connection.textContent = releaseText("live");
        }
      };
    }
    function renderPublication(data) {
      if (!alive() || !publicationHost) return;
      if (!data?.status || !data.id) {
        if (data?.status === "unchanged") App.toast(t("release_unchanged"));
        return;
      }
      if (publicationDisplay?.id !== data.id) {
        if (publicationDisplay) previousReceipts.add(publicationDisplay.id);
        publicationDisplay = createPublicationDisplay(data.id);
      }
      publicationDisplay.render(data);
    }
    function renderPublicationDetails(host, data) {
      host.replaceChildren();
      if (data.code && data.code !== "publish_protected_path")
        host.append(node("span", t("release_" + data.code), "text-warning-emphasis"));
      if (data.failure?.reason) {
        const label = (group, code) => {
          if (!/^[a-z0-9_.-]{1,95}$/.test(code || "")) return "";
          const key = `update_management.${group}.${code}`;
          const translated = App.t(key);
          return translated === key ? code : translated;
        };
        host.append(
          node(
            "div",
            App.t("update_management.action_error", {
              step: label("steps", data.failure.step),
              reason: label("reasons", data.failure.reason),
              http:
                Number.isInteger(data.failure.httpStatus) && data.failure.httpStatus > 0
                  ? " (HTTP " + data.failure.httpStatus + ")"
                  : ""
            }),
            "text-break"
          )
        );
        const settings = node("a", App.t("update_management.app.open_settings"), "btn btn-sm btn-light-primary mt-2");
        settings.href = "/admin?tab=core&coreTab=githubCenter&githubConfig=1";
        host.append(settings);
      }
      if (data.repository && data.branch)
        host.append(node("span", data.repository + " · " + data.branch, "text-break"));
      if (Array.isArray(data.pendingFiles) && data.pendingFiles.length) {
        const pending = node("details", "", "w-100");
        pending.append(node("summary", t("release_pending_files", { count: data.pendingFiles.length })));
        for (const filename of data.pendingFiles) pending.append(node("div", filename, "fs-7 text-break"));
        host.append(pending);
      }
      if (data.tests) host.append(node("span", t("release_tests_" + data.tests)));
      if (data.retryable) host.append(node("span", t("release_resume_pr")));
      if (Number.isInteger(data.exitStatus))
        host.append(node("span", t("release_exit_status", { code: data.exitStatus })));
      if (data.id) host.append(node("code", t("release_receipt", { id: data.id }), "text-break"));
      if (data.sha) host.append(node("code", data.sha.slice(0, 12)));
      if (data.mergeSha) host.append(node("code", data.mergeSha.slice(0, 12)));
      for (const [key, value] of [
        ["pull_request", data.url],
        ["ci_link", data.ciUrl]
      ]) {
        if (!value || !/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}\//.test(value))
          continue;
        const link = node("a", t(key), "me-3");
        link.href = value;
        link.target = "_blank";
        link.rel = "noopener";
        host.append(link);
      }
    }
    function appendReceiptLogs(host, receipt) {
      const phases = logPhases(receipt);
      for (const phase of phases) {
        const detail = node("details", "", "my-2");
        const output = node("pre", "", "text-break bg-light rounded p-3 mb-1");
        output.style.whiteSpace = "pre-wrap";
        const more = button(t("release_log_more"), () => page().catch(notify), "btn btn-sm btn-light");
        more.hidden = true;
        let offset = 0;
        let pending = false;
        async function page() {
          if (pending || offset === null) return;
          pending = true;
          more.disabled = true;
          try {
            const data = await request(
              base + "/publication/log?" + new URLSearchParams({ id: receipt.id, phase, offset }),
              {
                signal: signal.signal
              }
            );
            if (!alive()) return;
            if (offset === 0) output.textContent = data.truncated ? t("release_log_truncated") + "\n" : "";
            output.textContent += data.lines.length ? data.lines.join("\n") + "\n" : t("release_log_empty");
            offset = data.lines.length ? data.next : 0;
            more.hidden = offset === null || !data.lines.length;
          } finally {
            pending = false;
            more.disabled = false;
          }
        }
        detail.append(node("summary", phaseLabel(phase, receipt), "cursor-pointer fw-semibold"), output, more);
        detail.addEventListener("toggle", () => {
          if (detail.open && offset === 0) page().catch(notify);
        });
        host.append(detail);
      }
    }
    function loadPublication() {
      if (!publicationPending) {
        const version = publicationVersion;
        publicationPending = request(base + "/publication", { signal: signal.signal })
          .then(data => {
            if (version === publicationVersion) renderPublication(data);
            return data;
          })
          .finally(() => {
            publicationPending = null;
          });
      }
      return publicationPending;
    }
    function onPublication(data) {
      if ((data.workspace || "") !== workspace) return;
      if (previousReceipts.has(data?.id)) return;
      publicationVersion++;
      renderPublication(data);
      if (["deployed", "published", "applied", "review_merged"].includes(data?.status)) loadIdentity().catch(() => {});
    }
    function onPublicationConnect() {
      publicationDisplay?.connected();
      loadPublication().catch(notify);
      loadIdentity().catch(() => {});
    }
    function onPublicationDisconnect() {
      publicationDisplay?.reconnecting();
    }
    async function submitPublication(action, payload) {
      const version = publicationVersion;
      const data = await mutate(action, payload);
      if (data && (version === publicationVersion || publicationDisplay?.id !== data.id)) {
        publicationVersion++;
        renderPublication(data);
      }
    }
    async function loadIdentity() {
      const data = await request(base + "/publication/identity", { signal: signal.signal });
      if (!alive()) return;
      versionHost.textContent = t("release_versions", {
        base: data.baseSha?.slice(0, 12) || "—",
        runtime: data.runtimeSha?.slice(0, 12) || "—"
      });
    }
    async function loadChanges() {
      const data = await request(base + "/changes", { signal: signal.signal });
      if (!alive()) return null;
      versionHost.textContent = t("release_workspace_versions", {
        base: data.baseSha?.slice(0, 12) || "—",
        runtime: data.runtimeSha?.slice(0, 12) || "—",
        count: data.files.length
      });
      changesHost.replaceChildren(node("div", t("changes_count", { count: data.files.length }), "fw-semibold"));
      const choice = git.choices(data, changesHost);
      for (const file of data.files) {
        const row = node("div", "", "d-flex flex-wrap align-items-center gap-2 py-1");
        choice(row, file);
        const diff = button(
          t("git_diff"),
          () => perform(() => toolsUi?.reviewChange(file.path)),
          "btn btn-sm btn-light"
        );
        diff.setAttribute("aria-label", t("git_diff") + " " + file.path);
        row.append(node("span", t("change_" + file.action) + " · " + file.path, "text-break flex-grow-1"), diff);
        changesHost.append(row);
      }
      return data;
    }
    async function changesForRelease(apply = false) {
      if (!hasGrant("updates.write") || !alive() || !(await saveBeforeRelease())) return null;
      const changes = await git.selected(loadChanges, apply);
      if (!alive() || !changes) return null;
      if (changed()) {
        App.toast(t("save_all_first"), true);
        return null;
      }
      if (!changes.files.length) {
        App.toast(t("release_no_files"), true);
        return null;
      }
      return changes;
    }
    async function checkRelease() {
      const changes = await changesForRelease();
      if (!changes) return;
      await submitPublication("check-release", {
        revision: changes.revision,
        ...(changes.selected ? { selected: changes.selected } : {})
      });
    }
    function showDiffReview(summary, file, diff, reads, disposeDiffs) {
      const detail = node("details", "", "border rounded my-2 p-2");
      const diffHost = node("div", "", "mt-2");
      detail.append(node("summary", file), diffHost);
      detail.addEventListener("toggle", async () => {
        if (!detail.open || diffHost.dataset.loading || reads.signal.aborted) return;
        diffHost.dataset.loading = "1";
        diffHost.textContent = t("release_diff_loading");
        try {
          const content = await diff();
          if (!alive() || reads.signal.aborted) return;
          diffHost.replaceChildren();
          if (content.binary) {
            diffHost.textContent = t("release_binary_diff", {
              before: content.originalSize,
              after: content.modifiedSize
            });
            return;
          }
          diffHost.style.height = "280px";
          const original = monaco.editor.createModel(content.original, "plaintext");
          const modified = monaco.editor.createModel(content.modified, "plaintext");
          const view = monaco.editor.createDiffEditor(diffHost, {
            automaticLayout: true,
            readOnly: true,
            renderSideBySide: false,
            minimap: { enabled: false }
          });
          view.setModel({ original, modified });
          disposeDiffs.push(() => {
            view.dispose();
            original.dispose();
            modified.dispose();
          });
        } catch (error) {
          if (!reads.signal.aborted) diffHost.textContent = error.message;
          delete diffHost.dataset.loading;
        }
      });
      summary.append(detail);
    }
    function searchSummary(data) {
      const summary = node(
        "div",
        t("match_count", { hits: data.matches.length, files: data.fileCount }),
        "text-muted fs-7"
      );
      summary.dataset.editorMatchCount = "1";
      if (data.skipped) summary.append(node("span", " · " + t("search_skipped", { count: data.skipped })));
      return summary;
    }
    async function reviewBatch(batch, undo = false) {
      const summary = node("div", "", "text-start text-break");
      const checkpoint = batch.kind === "checkpoint";
      const generic = batch.kind !== "replace";
      const conflict = !!batch.conflicts?.length;
      if (conflict) {
        summary.dataset.editorConflicts = "1";
        summary.append(node("p", t("batch_conflicts"), "text-warning"));
      } else {
        summary.append(
          node(
            "p",
            generic
              ? t(checkpoint ? "checkpoint_warning" : "review_draft", { count: batch.files.length })
              : t("match_count", { hits: batch.count, files: batch.files.length }),
            "fw-semibold"
          )
        );
        if (batch.skipped) summary.append(node("p", t("search_skipped", { count: batch.skipped }), "text-muted"));
      }
      const reads = new AbortController();
      const disposers = [];
      try {
        for (const file of batch.files) {
          if (conflict && !batch.conflicts.includes(file.path)) continue;
          const params = new URLSearchParams({ id: batch.id, path: file.path, conflict: conflict ? "1" : "0" });
          showDiffReview(
            summary,
            file.path +
              " · " +
              (generic
                ? t(
                    (undo ? file.after : file.before) === null
                      ? "change_added"
                      : (undo ? file.before : file.after) === null
                        ? "change_deleted"
                        : "change_modified"
                  ) +
                  (file.beforeExecutable !== file.afterExecutable
                    ? " · " + t((undo ? file.beforeExecutable : file.afterExecutable) ? "mode_exec" : "mode_plain")
                    : "")
                : file.count),
            () => request(base + "/batch/diff?" + params, { signal: reads.signal }),
            reads,
            disposers
          );
        }
        return (
          await window.Swal.fire({
            title: t(
              conflict ? "conflict" : undo ? "batch_undo" : generic ? "review_draft" : "replace_workspace_preview",
              {
                count: batch.files.length
              }
            ),
            html: summary,
            showCancelButton: true,
            showConfirmButton: !conflict,
            confirmButtonText: t(undo ? "batch_undo" : generic ? "apply_draft" : "replace_workspace"),
            cancelButtonText: t("apply_cancel")
          })
        ).isConfirmed;
      } finally {
        reads.abort();
        disposers.forEach(dispose => dispose());
      }
    }
    async function applyBatch(batch, undo = false) {
      if (pendingBatch) return checkBatch();
      if (!alive() || !(await reviewBatch(batch, undo)) || !alive()) return;
      const ready = () => {
        if (!changed()) return true;
        App.toast(t("save_all_first"), true);
        return false;
      };
      let result;
      try {
        result = await mutate("batch/" + (undo ? "undo" : "apply"), { id: batch.id }, ready);
      } catch (error) {
        if (!alive() || (error.status && error.status < 500)) throw error;
        // Reconcile the server receipt. Never re-submit a mutation automatically.
        pendingBatch = { id: batch.id, undo };
        batchCheck.hidden = false;
        return checkBatch();
      }
      if (!result || !alive()) return;
      if (result.conflicts?.length) return reviewBatch(result, undo);
      return refreshBatch(result, undo);
    }
    async function checkBatch() {
      if (!pendingBatch || !(await App.ensureRecentAuth({ signal: signal.signal })) || !alive()) return;
      const { id, undo } = pendingBatch;
      try {
        const result = await request(base + "/batch?" + new URLSearchParams({ id }), { signal: signal.signal });
        if (!alive()) return;
        pendingBatch = null;
        batchCheck.hidden = true;
        if (result.status !== (undo ? "undone" : "committed")) return App.toast(t("batch_unconfirmed"), true);
        return refreshBatch(result, undo);
      } catch (error) {
        if ([404, 410].includes(error.status)) {
          pendingBatch = null;
          batchCheck.hidden = true;
        }
        throw error;
      }
    }
    async function refreshBatch(result, undo) {
      if (result.status !== (undo ? "undone" : "committed")) throw new Error(t("conflict"));
      let preserved = false;
      if (["checkpoint", "room"].includes(result.kind)) {
        directory = "";
        await refresh();
      }
      for (const { path, before, after, binary } of result.files) {
        if (!alive()) return;
        const tab = tabs.get(path);
        if (!tab) continue;
        if ((undo ? before : after) === null) {
          if (receiveSource(tab, { removed: true }) === false) preserved = true;
          continue;
        }
        const file = await request(base + "/file?" + new URLSearchParams({ path }), { signal: signal.signal }).catch(
          error => {
            if (binary && (error.status === 400 || error.status === 413)) return { binary: true };
            throw error;
          }
        );
        if (!alive()) return;
        if (receiveSource(tab, file) === false) preserved = true;
      }
      if (!alive()) return;
      await loadChanges().catch(() => {});
      if (!preserved && alive())
        App.toast(t(undo ? "batch_undone" : "batch_committed", { count: result.files.length }));
    }
    async function undoBatch() {
      if (pendingBatch) return checkBatch();
      if (changed()) return App.toast(t("save_all_first"), true);
      if (!(await App.ensureRecentAuth({ signal: signal.signal })) || !alive()) return;
      const batch = await request(base + "/batch", { signal: signal.signal });
      if (!alive()) return;
      if (!batch.id) return App.toast(t("batch_empty"));
      return applyBatch(batch, true);
    }
    async function replaceInWorkspace(params, selected, scan) {
      if (pendingBatch) return checkBatch();
      if (params.get("mode") !== "content" || !params.get("q").trim())
        return App.toast(t("replace_workspace_search"), true);
      if (!(await saveBeforeRelease()) || !alive()) return;
      const replacement = await App.prompt(t("replace_workspace_value"), "");
      if (typeof replacement !== "string" || !alive()) return;
      const batch = await scan(controller =>
        mutate(
          "batch/preview",
          {
            q: params.get("q"),
            matchCase: params.get("matchCase") === "1",
            regex: params.get("regex") === "1",
            word: params.get("word") === "1",
            folder: params.get("folder"),
            exclude: params.get("exclude"),
            selected,
            replacement
          },
          () => !changed() && !controller.aborted,
          controller
        )
      );
      if (batch) return applyBatch(batch);
    }
    async function reviewRelease({ files, baseSha, runtimeSha, revision, retry, selected }, target) {
      const summary = node("div", "", "text-start text-break");
      const reads = new AbortController();
      const disposeDiffs = [];
      summary.append(
        node(
          "p",
          t("release_workspace_versions", {
            base: baseSha?.slice(0, 12) || "—",
            runtime: runtimeSha?.slice(0, 12) || "—",
            count: files.length
          })
        )
      );
      if (target) summary.append(node("p", target.repository + " · " + target.branch, "fw-semibold"));
      if (selected) summary.append(node("p", t("partial_review"), "fw-semibold text-warning"));
      for (const file of files)
        showDiffReview(
          summary,
          t("change_" + file.action) + " · " + file.path,
          () => request(base + "/git/diff?" + new URLSearchParams({ path: file.path }), { signal: reads.signal }),
          reads,
          disposeDiffs
        );
      const options = {
        title: t(target ? "publish" : "apply_release_title"),
        html: summary,
        showCancelButton: true,
        confirmButtonText: t(target ? "publish" : "apply_release"),
        cancelButtonText: t("apply_cancel")
      };
      if (target) {
        const resume = retry?.repository === target.repository;
        const details = node("div", "", "mt-4");
        if (resume) details.append(node("p", t("release_commit_locked"), "text-muted"));
        if (!resume || retry.commitMessage) {
          const message = node("input", "", "form-control");
          message.type = "text";
          message.id = "code-editor-commit-message";
          message.name = "commitMessage";
          message.required = !resume;
          message.readOnly = resume;
          message.value = resume ? retry.commitMessage : "";
          const messageLabel = node("label", t("release_commit_message"), "form-label");
          messageLabel.htmlFor = message.id;
          const description = node("textarea", "", "form-control");
          description.id = "code-editor-commit-description";
          description.name = "commitDescription";
          description.rows = 4;
          description.readOnly = resume;
          description.value = resume ? retry.commitDescription || "" : "";
          const descriptionLabel = node("label", t("release_commit_description"), "form-label mt-3");
          descriptionLabel.htmlFor = description.id;
          details.append(messageLabel, message, descriptionLabel, description);
          if (!resume)
            options.preConfirm = () => {
              const commitMessage = message.value.trim();
              const commitDescription = description.value.trim();
              if (!commitMessage || [...commitMessage].length > 120 || [...commitDescription].length > 4000) {
                window.Swal.showValidationMessage(t("release_publish_commit_details"));
                (!commitMessage || [...commitMessage].length > 120 ? message : description).focus();
                return false;
              }
              return { commitMessage, commitDescription };
            };
        }
        summary.append(details);
      } else {
        if (previewStatus.revision) {
          summary.append(
            node(
              "p",
              t(previewStatus.releaseRevision === revision ? "preview_review_match" : "preview_review_stale", {
                preview: previewStatus.revision.slice(0, 12),
                release: revision?.slice(0, 12)
              }),
              "text-muted"
            )
          );
          if (previewStatus.pending?.length) {
            summary.append(node("p", t("preview_review_pending"), "fw-semibold"));
            for (const file of previewStatus.pending) summary.append(node("div", file, "fs-7"));
          }
        }
        summary.append(node("p", t("apply_required_tests"), "text-muted mt-3 mb-0"));
      }
      try {
        return await window.Swal.fire(options);
      } finally {
        reads.abort();
        disposeDiffs.forEach(dispose => dispose());
      }
    }
    async function showPublicationHistory() {
      const entries = await request(base + "/publication/history", { signal: signal.signal });
      if (!alive()) return;
      const list = node("div", "", "text-start text-break");
      for (const entry of entries) {
        const labels = [
          t("release_" + entry.status),
          entry.runtimeSha || entry.mergeSha || entry.sha,
          entry.updatedAt
        ].filter(Boolean);
        const detail = node("details", "", "my-2");
        detail.append(node("summary", labels.join(" · ")));
        if (entry.id) detail.append(node("code", t("release_receipt", { id: entry.id }), "d-block"));
        for (const filename of entry.files || []) detail.append(node("div", filename, "fs-7"));
        if (entry.id) appendReceiptLogs(detail, entry);
        if (["applied", "deployed"].includes(entry.status) && /^[a-f0-9]{40}$/.test(entry.baseSha || "")) {
          const link = node("a", t("release_open_rollback"), "btn btn-sm btn-light my-2");
          link.href = "/admin?tab=updates&rollbackSha=" + entry.baseSha;
          detail.append(link);
        }
        list.append(detail);
      }
      if (!entries.length) list.append(node("p", t("empty")));
      await window.Swal.fire({ title: t("publication_history"), html: list });
    }
    async function applyRelease() {
      const changes = await changesForRelease(true);
      if (!changes) return;
      const selection = await reviewRelease(changes);
      if (!selection?.isConfirmed || !alive()) return;
      if (changed()) {
        App.toast(t("save_all_first"), true);
        return;
      }
      await submitPublication("apply", { revision: changes.revision, runTests: true });
    }
    async function publish() {
      const changes = await changesForRelease();
      if (!changes) return;
      const target = await request(base + "/publication/target", { signal: signal.signal });
      if (!alive()) return;
      const selection = await reviewRelease(changes, target);
      if (!selection?.isConfirmed || !alive()) return;
      if (changed()) {
        App.toast(t("save_all_first"), true);
        return;
      }
      await submitPublication("publish", {
        revision: changes.revision,
        repository: target.repository,
        ...(changes.selected ? { selected: changes.selected } : {}),
        ...selection.value
      });
    }
    return {
      views: { codeEditor: render },
      cleanup() {
        leavePreview();
        disposed = true;
        App.socket?.off("code-editor:publication", onPublication);
        App.socket?.off("code-editor:preview", onPreviewSocket);
        App.socket?.off("connect", loadPreview);
        clearTimeout(previewExpiry);
        App.socket?.off("connect", onPublicationConnect);
        App.socket?.off("disconnect", onPublicationDisconnect);
        generation++;
        treeGeneration++;
        clearTimeout(typingTimer);
        clearTimeout(autosaveTimer);
        signal.abort();
        window.removeEventListener("beforeunload", beforeUnload);
        guard?.();
        themeObserver?.disconnect();
        editorChange?.();
        recovery?.cleanup();
        toolsUi?.cleanup();
        sourceOperationsCleanup?.();
        if (layout) layout.cleanup();
        else editor?.dispose();
        tabs.forEach(tab => tab.model.dispose());
        tabs.clear();
        explorer?.cleanup();
        uploadOwner?.destroy?.();
        delete panel.dataset.codeEditor;
      }
    };
  };
  window.AdminModuleRegistry.define("codeEditor", createEditor);
  window.renderCodeEditor = async (panel, isActive, loadScript) => {
    const node = (tag, text = "", cls = "") => {
      const el = document.createElement(tag);
      el.textContent = text;
      el.className = cls;
      return el;
    };
    const grants = JSON.parse(document.querySelector("[data-admin-root]")?.dataset.adminGrants || "[]");
    const instance = createEditor({
      App,
      panel,
      node,
      loadScript,
      isActive: () => isActive(),
      hasGrant: grant => grants.includes("*") || grants.includes(grant),
      request: async (url, options) => (await App.request(url, options)).data,
      input: (value = "", type = "text") => {
        const el = node("input", "", "form-control");
        el.type = type;
        el.value = value;
        return el;
      },
      button: (text, action, cls) => {
        const el = node("button", text, cls || "btn btn-sm btn-light-primary");
        el.type = "button";
        el.addEventListener("click", action);
        return el;
      }
    });
    try {
      await instance.views.codeEditor();
      return instance.cleanup;
    } catch (error) {
      instance.cleanup();
      throw error;
    }
  };
})();
