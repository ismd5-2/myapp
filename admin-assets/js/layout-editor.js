/** Full website studio: one draft, isolated previews, explicit publication and revision conflicts. */
(() => {
  window.renderLayoutEditor = async (panel, vi, loadScript) => {
    if (!panel.isConnected) return;
    window.__layoutEditorCleanup?.();
    const el = (tag, value = "", cls = "") => {
      const n = document.createElement(tag);
      n.textContent = value;
      n.className = cls;
      return n;
    };
    const host = el("div");
    host.dataset.appearanceStudio = "1";
    panel.replaceChildren(host);
    let pendingRevision = null,
      observedRevision = 0,
      mergePanel = null,
      cancelMerge = null,
      personal = null;
    const workspaceId = new URLSearchParams(location.search).get("workspace");
    if (workspaceId && !/^[a-f0-9-]{36}$/.test(workspaceId)) throw new Error(App.t("layout.invalid"));
    let sharedContext,
      sharing = false,
      presenceTimer;
    const request = async (path = "", body) => {
      if (workspaceId && ["/publish", "/restore", "/visual-check"].includes(path))
        throw new Error(App.t("studio_pro.work_private"));
      const privateRequest = workspaceId && (path === "" || path === "/save");
      if (privateRequest && !sharedContext) sharedContext = (await App.request("/api/admin/layout")).data;
      const endpoint = privateRequest ? "/workspaces/" + workspaceId + path : path;
      const writing = ["/save", "/publish", "/restore"].includes(path);
      if (writing) pendingRevision = body.revision + 1;
      try {
        const result = (
          await App.request("/api/admin/layout" + endpoint, body === undefined ? {} : { method: "POST", body })
        ).data;
        // A later read after a successful CAS must never become an unreviewed base.
        if (writing && (result.revision !== pendingRevision || observedRevision > result.revision))
          throw Object.assign(
            new Error(App.t("frontend.layout_editor.another_session_changed_this_draft_reload_before_saving")),
            { status: 409 }
          );
        if (privateRequest) {
          if (!result.own) throw new Error(App.t("errors.forbidden"));
          return { ...sharedContext, ...result, history: [], historyEnd: true };
        }
        return result;
      } catch (error) {
        if (
          (writing || path.startsWith("/review?") || path === "/visual-check") &&
          !disposed &&
          (error.status === 409 || (writing && observedRevision > state.revision))
        )
          markConflict();
        throw error;
      } finally {
        if (writing) pendingRevision = null;
      }
    };
    const blockLabel = key => App.t(["studio_pro", key].join("."));
    const websiteBlocks = window.StudioBlocks?.catalog(blockLabel) || [];
    const grants = (await App.request("/api/admin/permissions")).data.allowed;
    if (!host.isConnected) return;
    const allowed = grant => grants.includes("*") || grants.includes(grant);
    let state = await request(),
      draft = structuredClone(state.draft),
      dirty = false,
      busy = false,
      disposed = false;
    if (!host.isConnected) return;
    const modern = new URLSearchParams(location.search).get("studioLayout") !== "classic" && !!window.KTDrawer;
    let workspace = null;
    let pro = null;
    let sourceMeter = null;
    let themeCleanup = null;
    let designMode = "light";
    let errorManagerCleanup = null;
    let legalEditorCleanup = null;
    let systemSelection = "login";
    let dragAttributes = new WeakMap();
    let uploadSelection = null;
    let renderRevision = 0;
    const reads = new AbortController();
    let slot = new URLSearchParams(location.search).get("editor") || "homepage",
      editVersion = 0,
      conflict = false,
      savedAt = "",
      selected = null,
      canvas = false;
    const status = el("span", "", "badge text-wrap text-start"),
      content = el("div"),
      history = el("div"),
      preview = el("div", "", "mt-6 overflow-auto");
    let frame = el("iframe", "", "border rounded bg-white");
    frame.dataset.studioPrimaryPreview = "1";
    frame.title = App.t("frontend.layout_editor.appearance_preview");
    frame.style.width = "100%";
    frame.style.height = "650px";
    preview.hidden = true;
    const previewHint = el("div", App.t("studio_pro.preview_required"), "text-warning small mb-2");
    previewHint.hidden = true;
    preview.append(previewHint, frame);
    const autosave = el("input", "", "form-check-input");
    autosave.type = "checkbox";
    autosave.dataset.studioAutosave = "1";
    const canAutosave = () => autosave.checked && !conflict && allowed("layout.write");
    const queue = window.LayoutStudioProfessional.createAutosave(
      () => canAutosave() && !busy && !disposed && host.isConnected && dirty,
      () => run(() => save(true))
    );
    autosave.onchange = () => {
      if (!canAutosave()) queue.cancel();
      else if (dirty) queue.schedule();
    };
    const runScripts = el("input", "", "form-check-input");
    runScripts.type = "checkbox";
    const quick = el("input", "", "form-check-input");
    quick.type = "checkbox";
    quick.dataset.studioQuick = "1";
    const simulation = { slug: "", viewer: "guest", lang: vi ? "vi" : "en" };
    let contactField = simulation.lang;
    const sourceType = () => (slot !== "contact" ? slot : ["vi", "en"].includes(contactField) ? "html" : contactField);
    const previewClient = crypto.randomUUID();
    let previewNumber = 0,
      displayedTheme = "light",
      legalSelection = "legal:about:" + (vi ? "vi" : "en"),
      lastPreview = null,
      cancelLoad = null;
    const tracker = window.LayoutStudioProfessional.createPreviewTracker(() => [
      editVersion,
      state.revision,
      renderRevision,
      slot,
      systemSelection,
      legalSelection,
      vi,
      pro?.previewMode(),
      displayedTheme,
      quick.checked,
      runScripts.checked
    ]);
    function previewChanged() {
      clearVisual();
      tracker.clear();
      cancelLoad?.();
      previewHint.hidden = preview.hidden;
      frame.dataset.studioStale = "true";
      host.querySelector("[data-studio-audit]")?.remove();
    }
    quick.onchange = previewChanged;
    runScripts.onchange = previewChanged;
    const navigation = el("nav", "", "nav nav-tabs gap-2 flex-nowrap overflow-auto text-nowrap mb-5");
    navigation.setAttribute("role", "tablist");
    navigation.setAttribute("aria-label", App.t("ui_admin.layout_tabs"));
    content.id = "studio-main-panel";
    content.setAttribute("role", "tabpanel");
    const source = el("textarea", "", "form-control font-monospace fs-7");
    source.rows = 20;
    source.spellcheck = false;
    source.wrap = "off";
    source.style.tabSize = "2";
    source.dataset.studioSource = "1";
    const useMonaco =
      allowed("layout.code") && !!loadScript && new URLSearchParams(location.search).get("studioMonaco") !== "classic";
    const monacoService = useMonaco
      ? async (...values) => {
          if (values.some(v => typeof v !== "string" || v.length > 256 * 1024)) return null;
          await loadScript("/api/admin/assets/js/studio-monaco.js");
          const api = window.StudioMonaco;
          if (!api.supports(...values)) return null;
          await api.load({ App });
          return api;
        }
      : null;
    let codeView = null,
      codeRevision = 0,
      codeHost = null;
    function releaseCode() {
      codeRevision++;
      codeView?.dispose();
      codeView = null;
      codeHost?.remove();
      codeHost = null;
    }
    async function codeMode(visible) {
      releaseCode();
      if (!visible || !monacoService || disposed || !content.contains(source) || treeActive()) return;
      const revision = codeRevision;
      const current = () => !disposed && revision === codeRevision && source.isConnected;
      const fallback = () => {
        if (!current()) return;
        const focused = codeHost?.contains(document.activeElement);
        releaseCode();
        if (focused) source.focus();
      };
      try {
        const api = await monacoService(source.value);
        if (!api || !current() || !api.supports(source.value) || !api.language(sourceType())) return;
        codeHost = el("div", "", "min-w-0");
        const host = el("div", "", "rounded border overflow-hidden");
        host.dataset.studioMonaco = slot;
        const plain = el("button", App.t("studio_pro.plain_source"), "btn btn-sm btn-light mt-2");
        plain.type = "button";
        plain.onclick = () => {
          fallback();
          source.focus();
        };
        codeHost.append(host, plain);
        source.after(codeHost);
        codeView = api.attach({ host, source, slot: sourceType(), onLarge: fallback });
      } catch {
        fallback();
      }
    }
    const contextLabel = el("div", "", "website-studio-context");
    const contextText = key => App.t(["website_admin", key].join("."));
    const dirtyStatus = () => {
      const page = navigation.querySelector('[aria-selected="true"]');
      contextLabel.textContent = [
        modern ? "" : page?.textContent,
        simulation.lang.toUpperCase(),
        contextText("draft") + " #" + state.revision,
        contextText("public") +
          " " +
          (Number.isInteger(state.publicationRevision) ? "#" + state.publicationRevision : "—")
      ]
        .filter(Boolean)
        .join(" · ");
      status.dataset.studioSaveState = conflict ? "conflict" : dirty ? "unsaved" : "saved";
      if (modern) {
        const current = page?.textContent || App.t("frontend.layout_editor.website_studio");
        heading.textContent = heading.title = current;
        status.textContent = blockLabel(conflict ? "short_conflict" : dirty ? "short_dirty" : "short_saved");
        status.title = conflict
          ? App.t("frontend.layout_editor.another_session_changed_this_draft_reload_before_saving")
          : [contextLabel.textContent, savedAt].filter(Boolean).join(" · ");
        return;
      }
      if (conflict) {
        status.textContent = App.t("frontend.layout_editor.another_session_changed_this_draft_reload_before_saving");
        return;
      }
      status.textContent =
        App.t("frontend.layout_editor.revision") +
        state.revision +
        (dirty ? App.t("frontend.layout_editor.unsaved") : App.t("frontend.layout_editor.draft_saved")) +
        (!dirty && savedAt ? " · " + savedAt : "");
    };
    const changed = () => {
      editVersion++;
      previewChanged();
      dirty = true;
      pro?.record();
      dirtyStatus();
      if (canAutosave()) queue.schedule();
    };
    const run = async action => {
      if (busy || disposed) return;
      busy = true;
      host.inert = true;
      try {
        await action();
      } catch (error) {
        if (!disposed && error.name !== "AbortError") App.toast(error.message, true);
      } finally {
        busy = false;
        host.inert = false;
        queue.flush();
      }
    };
    const button = (label, action, cls = "light-primary") => {
      const n = el("button", label, "btn btn-sm btn-" + cls);
      n.type = "button";
      n.onclick = () => run(action);
      return n;
    };
    const retry = button(App.t("table_controls.retry"), () => save(), "light-warning");
    retry.dataset.studioRetry = "1";
    retry.hidden = true;
    const resetSaveState = () => {
      queue.cancel();
      conflict = false;
      renderConflict();
      retry.hidden = true;
      savedAt = "";
      dirty = false;
    };
    const field = (label, input, parent = content) => {
      const box = el("div", "", "mb-4");
      const caption = el("label", label, "form-label");
      input.id ||= "studio-field-" + Math.random().toString(36).slice(2);
      caption.htmlFor = input.id;
      box.append(caption, input);
      parent.append(box);
      return input;
    };
    const input = (value, onChange, type = "text") => {
      const n = el("input", "", "form-control form-control-sm");
      n.type = type;
      if (type === "checkbox") {
        n.className = "form-check-input";
        n.checked = value;
      } else n.value = value ?? "";
      n.oninput = () => {
        onChange(type === "checkbox" ? n.checked : n.value);
        changed();
      };
      n.disabled = !allowed("layout.write");
      return n;
    };
    const { colorFields, expandHex, designPattern, invalidDesignField } = window.StudioDesignRules;
    const designHint = key =>
      colorFields.includes(key) ? App.t("frontend.layout_editor.hex_hint") : App.t("frontend.layout_editor.size_hint");
    async function validDesign(automatic = false) {
      const form = content.querySelector("[data-studio-design]");
      if (form && !automatic && !(await App.forms.validate(form))) return false;
      const problem = window.StudioTheme?.invalid(draft.design.tokens);
      if (problem) {
        if (!automatic) App.toast(App.t("frontend.layout_editor.design") + " · " + problem, true);
        return false;
      }
      const invalid = invalidDesignField(draft.design);
      if (invalid && !automatic && !form)
        App.toast(App.t("frontend.layout_editor.design") + " · " + designHint(invalid), true);
      return !invalid;
    }
    function designField(form, key, label) {
      const value = input(draft.design[key], next => (draft.design[key] = next));
      value.name = key;
      value.pattern = designPattern(key).source;
      value.autocomplete = "off";
      field(label, value, form);
      const row = value.parentElement;
      row.classList.add("fv-row");
      const help = el("div", designHint(key), "form-text");
      help.id = value.id + "-hint";
      value.setAttribute("aria-describedby", help.id);
      const refresh = () => {
        const invalid = !value.validity.valid;
        value.setAttribute("aria-invalid", String(invalid));
        value.classList.toggle("is-invalid", invalid);
        help.classList.toggle("text-danger", invalid);
      };
      value.addEventListener("input", refresh);
      if (colorFields.includes(key)) {
        const group = el("div", "", "d-flex align-items-center flex-wrap gap-2");
        value.before(group);
        const picker = el("input", "", "form-control form-control-color form-control-sm");
        picker.type = "color";
        picker.disabled = value.disabled;
        picker.setAttribute("aria-label", label);
        picker.dataset.studioColor = key;
        const update = next => {
          value.value = next;
          value.dispatchEvent(new Event("input", { bubbles: true }));
        };
        const sync = () => {
          picker.value = expandHex(value.value).slice(0, 7) || "#000000";
          picker.classList.toggle("opacity-50", !value.value);
        };
        picker.oninput = () => update(picker.value + expandHex(value.value).slice(7));
        value.addEventListener("input", sync);
        value.classList.add("flex-grow-1", "w-auto");
        value.style.minWidth = "0";
        const clear = button(App.t("frontend.layout_editor.clear_color"), () => update(""));
        clear.disabled = value.disabled;
        clear.dataset.studioClearColor = key;
        group.append(picker, value, clear);
        sync();
      }
      row.append(help);
      refresh();
    }
    const isHtml = () => ["header", "footer", "homepage"].includes(slot) || slot.startsWith("page:");
    const section = () => (slot.startsWith("page:") ? draft.pages.find(p => p.slug === slot.slice(5)) : draft[slot]);
    const getSource = () =>
      slot === "contact"
        ? draft.contact[contactField]
        : isHtml()
          ? section()?.html || ""
          : typeof draft[slot] === "string"
            ? draft[slot]
            : "";

    const builderMemory = new Map(),
      componentCache = {};
    async function mountBuilder(container, revision) {
      const page = section().slug;
      const alive = () =>
        !disposed && container.isConnected && renderRevision === revision && treeActive() && section().slug === page;
      try {
        await loadScript("/api/admin/assets/js/studio-builder.js");
        if (!alive()) return;
        if (!builderMemory.has(page)) builderMemory.set(page, {});
        window.StudioBuilder.mount({
          box: container,
          memo: builderMemory.get(page),
          library:
            state.componentWrites === false
              ? null
              : {
                  cache: componentCache,
                  request,
                  run,
                  project: () => draft,
                  apply: async record => {
                    if (!alive()) return;
                    const components = window.StudioBlocks.components;
                    const slugs = components.affected(draft, record.id);
                    if (!slugs.length) throw new Error(blockLabel("component_no_pages"));
                    if (!allowed("layout.code") && draft.pages.some(p => slugs.includes(p.slug) && p.mode === "full"))
                      throw new Error(App.t("errors.forbidden"));
                    const edit = editVersion;
                    const targets = slugs.map(slug => "/p/" + slug);
                    if (
                      !(await App.confirm(
                        blockLabel("component_apply_confirm") +
                          " " +
                          record.name +
                          " · v" +
                          record.version +
                          "\n" +
                          targets.join(", ")
                      ))
                    )
                      return;
                    if (!alive() || edit !== editVersion || conflict) return;
                    let pages;
                    try {
                      pages = components.update(draft, record);
                    } catch {
                      throw new Error(blockLabel("component_locked"));
                    }
                    // Validate all affected pages under the current grant before touching the editor.
                    const result = await request("/preview", { draft: { ...draft, pages } });
                    if (!alive() || edit !== editVersion || conflict) return;
                    pro.flushHistory();
                    draft.pages = result.draft.pages;
                    changed();
                    render();
                    pro.flushHistory();
                    App.toast(blockLabel("component_applied"));
                  }
                },
          read: section,
          canWrite:
            allowed("layout.write") &&
            state.blockWrites !== false &&
            (section().mode !== "full" || allowed("layout.code")),
          preview: () => run(() => showPreview(false, true)),
          write: (builder, html, continuous) => {
            if (
              !alive() ||
              state.blockWrites === false ||
              !allowed("layout.write") ||
              (section().mode === "full" && !allowed("layout.code"))
            )
              throw new Error(blockLabel("tree_frozen"));
            if (!continuous) pro?.flushHistory();
            Object.assign(section(), { builder, html });
            source.value = html;
            sourceMeter?.refresh();
            changed();
            if (!continuous) pro?.flushHistory();
          }
        });
      } catch {
        if (alive()) container.textContent = blockLabel("builder_unavailable");
      }
    }
    const treeActive = () => slot.startsWith("page:") && section()?.builder?.state === "active";
    function treeControls() {
      const tools = window.StudioBlocks?.tree;
      const data = section().builder;
      if (!tools || (!data && !allowed("layout.write"))) return;
      const box = el("div", "", "d-flex gap-2 align-items-center flex-wrap mb-4");
      box.dataset.studioTree = data?.state || "legacy";
      box.append(
        el(
          "span",
          blockLabel(!data ? "tree_legacy" : data.state === "active" ? "tree_linked" : "tree_kept"),
          "text-muted fs-7"
        )
      );
      const change = (key, act) => {
        const control = button(blockLabel(key), async () => {
          const revision = renderRevision;
          if (!(await App.confirm(blockLabel(key + "_ask"))) || disposed || revision !== renderRevision) return;
          if (pro?.isDirty() && !(await pro.applyRich())) return;
          syncVisual();
          pro?.flushHistory();
          act(section());
          canvas = false;
          changed();
          render();
          pro?.flushHistory();
        });
        control.dataset.treeAction = key;
        box.append(control);
      };
      if (state.blockWrites === false) box.append(el("span", blockLabel("tree_frozen"), "text-warning"));
      else if (allowed("layout.write") && (section().mode !== "full" || allowed("layout.code"))) {
        if (!data) change("tree_convert", page => (page.builder = tools.fromHtml(page.html, crypto.randomUUID())));
        else {
          if (data.state === "active") change("tree_archive", page => (page.builder.state = "archived"));
          else
            change("tree_resume", page => {
              page.html = tools.render(page.builder);
              page.builder.state = "active";
            });
          change("tree_original", page => {
            page.builder.state = "archived";
            page.html = page.builder.original;
          });
        }
      }
      content.append(box);
      if (treeActive() && loadScript && new URLSearchParams(location.search).get("studioBuilder") !== "classic") {
        const area = el("section", "", "mb-5 min-w-0");
        content.append(area);
        mountBuilder(area, renderRevision);
      }
    }
    const setSource = value => {
      if (treeActive()) {
        source.value = getSource();
        return;
      }
      codeView?.sync();
      sourceMeter?.refresh();
      if (value === getSource()) return;
      if (slot === "contact") {
        if (!allowed("layout.code") || !allowed("layout.write")) return;
        draft.contact[contactField] = value;
      } else if (isHtml()) section().html = value;
      else draft[slot] = value;
      changed();
    };
    const syncVisual = () => {
      if (!canvas) return;
      const root = frame.contentDocument?.querySelector("#appearance-preview-content");
      if (root) {
        const clone = root.cloneNode(true);
        [...root.children].forEach((child, index) => {
          if (dragAttributes.has(child)) {
            const old = dragAttributes.get(child);
            if (old === null) clone.children[index].removeAttribute("draggable");
            else clone.children[index].setAttribute("draggable", old);
          }
        });
        pro?.serialize(root, clone);
        setSource(clone.innerHTML);
        pro?.changedCanvas();
        source.value = getSource();
      }
    };
    const wn = key => App.t(["website_next", key].join("."));
    const tReview = key => App.t(["studio_pro", key].join("."));
    const revisionLabel = rev => App.t("frontend.layout_editor.revision") + (rev ?? "—");
    const renderHistory = () =>
      window.renderStudioHistory({
        allowed,
        button,
        el,
        history,
        modern,
        previewChanged,
        previewClient,
        pro,
        renderHistory,
        request,
        revisionLabel,
        run,
        state,
        tReview,
        wn,
        active: () => !disposed && history.isConnected,
        nextPreview: () => ++previewNumber,
        async restore(id) {
          if (conflict || !(await App.confirm(App.t("frontend.layout_editor.replace_draft_with_this_version")))) return;
          queue.cancel();
          state = await request("/restore", { revision: state.revision, id });
          if (disposed) return;
          draft = structuredClone(state.draft);
          resetSaveState();
          render();
          renderHistory();
          App.toast(App.t("frontend.layout_editor.restored_as_draft"));
        }
      });
    let saveNotice;
    async function save(automatic = false) {
      queue.cancel();
      if (conflict || disposed || !(await validDesign(automatic))) return false;
      if (pro?.isDirty() && (automatic || !(await pro.applyRich()))) return false;
      syncVisual();
      queue.cancel();
      const submitted = editVersion;
      retry.hidden = true;
      try {
        const replaceBlockPages = state.draft.pages
          .filter(old => old.builder && draft.pages.some(p => p.slug === old.slug && !p.builder))
          .map(p => p.slug);
        state = await request("/save", {
          revision: state.revision,
          draft: structuredClone(draft),
          ...(replaceBlockPages.length ? { replaceBlockPages } : {})
        });
      } catch (error) {
        queue.cancel();
        retry.hidden = conflict || error.status === 409 || !allowed("layout.write");
        dirtyStatus();
        throw error;
      }
      if (disposed || !host.isConnected) return false;
      savedAt = App.siteTime.formatTime(Date.now());
      previewChanged();
      renderHistory();
      // Keep the returned revision, but never replace newer local input.
      if (submitted !== editVersion) {
        dirtyStatus();
        return false;
      }
      draft = structuredClone(state.draft);
      dirty = false;
      source.value = getSource();
      codeView?.sync();
      sourceMeter?.refresh();
      pro?.flushHistory();
      dirtyStatus();
      if (!automatic) {
        if (saveNotice?.isConnected) saveNotice.dismiss?.();
        saveNotice = App.toast(App.t("frontend.layout_editor.draft_saved_2"));
      }
      return true;
    }
    let dragged = null;
    function enableDragging(root) {
      for (const n of root.children) {
        if (dragAttributes.has(n)) continue;
        dragAttributes.set(n, n.getAttribute("draggable"));
        n.draggable = true;
        n.ondragstart = event => {
          selected = dragged = n;
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", "");
          }
          pro?.flushHistory();
        };
        n.ondragend = () => {
          dragged = null;
        };
        n.ondragover = event => {
          if (dragged?.parentElement === root) event.preventDefault();
        };
        n.ondrop = event => {
          if (dragged?.parentElement !== root) return;
          event.preventDefault();
          const sourceItem = dragged;
          dragged = null;
          if (sourceItem !== n) {
            const rect = n.getBoundingClientRect();
            root.insertBefore(sourceItem, event.clientY > rect.top + rect.height / 2 ? n.nextSibling : n);
            syncVisual();
            pro?.flushHistory();
          }
        };
      }
    }
    async function insertBlock(html, activate, append = false) {
      if (treeActive()) throw new Error(blockLabel("tree_linked"));
      if (!allowed("layout.write") || !isHtml() || !(await pro.prepareBlock())) return false;
      const root = canvas && frame.contentDocument?.querySelector("#appearance-preview-content");
      if (canvas && !root?.isContentEditable) throw new Error(App.t("studio_pro.preview_required"));
      syncVisual();
      pro.flushHistory();
      activate?.();
      if (root) {
        // Insert in the sandbox so the next visual sync includes the new block.
        root.insertAdjacentHTML("beforeend", html);
        enableDragging(root);
        syncVisual();
      } else {
        source.setRangeText(
          html,
          append ? source.value.length : source.selectionStart,
          append ? source.value.length : source.selectionEnd,
          "end"
        );
        setSource(source.value);
      }
      pro.flushHistory();
      return true;
    }
    const previewSlot = () =>
      slot === "legalPages"
        ? legalSelection
        : slot === "systemPages"
          ? "system:" + systemSelection
          : slot === "contact" || isHtml()
            ? slot
            : "all";
    async function showPreview(edit = false, forceSafe = false, target = previewSlot()) {
      if (disposed || !host.isConnected || !(await validDesign())) return false;
      if (!edit && pro.previewMode() === "canvas") await pro.setMode("code");
      syncVisual();
      previewChanged();
      const scripts = !edit && !forceSafe && !target.startsWith("legal:") && runScripts.checked;
      displayedTheme = pro.previewTheme();
      const ticket = tracker.begin();
      const renderMode = target === "all" && !edit && !scripts && !quick.checked ? "metronic" : "quick";
      const options = {
        slot: target,
        edit,
        runScripts: scripts,
        theme: displayedTheme,
        themePreference: pro.themePreference(),
        renderMode
      };
      if (target === "contact") options.simulation = { lang: simulation.lang, viewer: simulation.viewer };
      else if (renderMode === "metronic") options.simulation = { ...simulation };
      lastPreview = options;
      let result;
      try {
        result = await request("/preview", {
          draft: structuredClone(draft),
          ...options,
          previewClient,
          previewNumber: ++previewNumber
        });
      } catch (error) {
        if (!tracker.current(ticket)) return false;
        throw error;
      }
      if (!tracker.current(ticket) || disposed || !host.isConnected) return false;
      // A separate browsing context prevents an earlier load from satisfying this request.
      const next = frame.cloneNode(false);
      next.setAttribute("sandbox", scripts ? "allow-scripts" : "allow-same-origin");
      next.setAttribute("aria-busy", "true");
      next.src = result.url;
      frame.contentDocument?.removeEventListener("keydown", keydown);
      selected = null;
      canvas = false;
      return new Promise((resolve, reject) => {
        const finish = ok => {
          clearTimeout(timer);
          cancelLoad = null;
          next.onload = null;
          next.removeAttribute("aria-busy");
          resolve(ok);
        };
        const timer = setTimeout(() => {
          reject(new Error(App.t("studio_pro.preview_required")));
          finish(false);
        }, 15000);
        cancelLoad = () => finish(false);
        next.onload = () => {
          if (disposed || !host.isConnected || frame !== next || !tracker.current(ticket)) return finish(false);
          const doc = next.contentDocument;
          if (!scripts && doc?.URL !== next.src) return;
          const root = doc?.querySelector(
            renderMode === "metronic" ? "body[data-studio-full-preview]" : "#appearance-preview-content"
          );
          if (!scripts && !root && !target.startsWith("system:")) {
            reject(new Error(App.t("studio_pro.preview_required")));
            return finish(false);
          }
          canvas = edit;
          pro.onPreview(edit);
          if (!scripts && displayedTheme !== pro.previewTheme()) {
            displayedTheme = pro.previewTheme();
            tracker.loaded(tracker.begin());
          }
          doc?.addEventListener("keydown", keydown);
          if (edit && root) {
            root.contentEditable = "true";
            root.oninput = syncVisual;
            root.onclick = event => {
              event.preventDefault();
              selected = event.target === root ? null : event.target;
            };
            pro.onCanvas(root);
            enableDragging(root);
          }
          if (tracker.current(ticket)) tracker.loaded(ticket);
          next.dataset.studioStale = "false";
          previewHint.hidden = true;
          finish(true);
        };
        frame.replaceWith(next);
        frame = next;
        pro.bindFrame(next);
        preview.hidden = false;
      });
    }
    async function auditRoot() {
      const target = lastPreview?.slot || previewSlot();
      if (!tracker.ready() || !frame.contentDocument) {
        if (!(await showPreview(canvas && isHtml(), true, target))) return null;
      }
      const doc = frame.contentDocument;
      return target.startsWith("system:") || lastPreview?.renderMode === "metronic"
        ? doc?.body
        : doc?.querySelector("#appearance-preview-content");
    }
    function changePreviewTheme(theme, systemChange = false) {
      // A media query can change during a POST or iframe navigation. The
      // passive frame reads the effective color again in onPreview.
      if (systemChange && !tracker.ready()) return;
      const previous = lastPreview,
        wasReady = tracker.ready();
      displayedTheme = theme;
      previewChanged();
      if (preview.hidden || !previous) return;
      if (frame.contentDocument && !previous.runScripts && wasReady) {
        frame.contentDocument.documentElement.setAttribute("data-bs-theme", theme);
        frame.contentDocument.documentElement.setAttribute("data-bs-theme-mode", pro.themePreference());
        tracker.loaded(tracker.begin());
        frame.dataset.studioStale = "false";
        previewHint.hidden = true;
      } else if (!previous.runScripts || (wasReady && runScripts.checked)) {
        run(() => showPreview(previous.edit && pro.previewMode() === "canvas", !previous.runScripts, previous.slot));
      }
    }
    const header = el("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-4 mb-5");
    header.dataset.studioSummary = "1";
    header.classList.add("rounded", "p-4");
    const title = el("div", "", "studio-title flex-grow-1 min-w-0");
    const heading = el("h2", App.t("frontend.layout_editor.website_studio"), "fw-bold fs-2");
    title.append(
      heading,
      el(
        "p",
        App.t("frontend.layout_editor.full_html_css_javascript_custom_pages_menus_assets_and_design_sav"),
        modern ? "visually-hidden text-muted" : "text-muted mb-2"
      ),
      contextLabel,
      status
    );
    header.append(title);
    if (modern) {
      status.setAttribute("role", "status");
      preview.classList.add("studio-live-preview");
      const back = el("button", blockLabel("back_editor"), "btn btn-sm btn-light-primary mb-2");
      back.type = "button";
      back.dataset.studioBack = "1";
      back.onclick = () => {
        const activeMode = host.querySelector("[data-studio-mode][aria-selected=true]");
        const target = activeMode?.getClientRects().length
          ? activeMode
          : header.querySelector("[data-studio-command=preview]");
        target.focus({ preventScroll: true });
        host.scrollIntoView({ block: "start" });
      };
      preview.prepend(back);
    }
    async function openPreview(forceSafe = false, target = previewSlot()) {
      if (await showPreview(false, forceSafe, target)) {
        workspace?.close();
        preview.scrollIntoView({ block: "start" });
      }
    }
    let cancelReview = null;
    const publish = button(
      App.t("frontend.layout_editor.publish"),
      async () => {
        queue.cancel();
        if (conflict || !allowed("layout.publish") || !(await validDesign())) return;
        if (pro.isDirty()) throw new Error(tReview("review_rich"));
        syncVisual();
        queue.cancel();
        const version = editVersion;
        await loadScript("/api/admin/assets/js/studio-publication.js");
        if (disposed || conflict || !host.isConnected || version !== editVersion || pro.isDirty()) return;
        const approval = await window.reviewStudioPublication({
          allowed,
          content,
          contextText,
          el,
          field,
          host,
          navigation,
          pro,
          request,
          revisionLabel,
          save,
          tReview,
          tracker,
          active: () => !disposed && !conflict,
          getDraft: () => draft,
          getEditVersion: () => editVersion,
          getPreview: () => ({ lastPreview, visual }),
          getState: () => state,
          isDirty: () => dirty,
          onCancel: callback => {
            cancelReview = callback;
          }
        });
        if (!approval || disposed || conflict || dirty || state.revision !== approval.revision) return;
        const submitted = editVersion;
        state = await request("/publish", approval);
        if (disposed) return;
        previewChanged();
        if (submitted === editVersion) {
          draft = structuredClone(state.draft);
          resetSaveState();
        }
        dirtyStatus();
        renderHistory();
        App.toast(App.t("frontend.layout_editor.appearance_published"));
      },
      "primary"
    );
    publish.disabled = !!workspaceId || !allowed("layout.publish");
    if (modern) {
      header.dataset.studioBar = "1";
      const saveCommand = button(App.t("frontend.layout_editor.save_draft"), save, "light-primary");
      saveCommand.disabled = !allowed("layout.write");
      const previewCommand = button(App.t("frontend.layout_editor.preview"), () => openPreview(), "light");
      saveCommand.setAttribute("aria-keyshortcuts", "Control+S Meta+S");
      previewCommand.setAttribute("aria-keyshortcuts", "Control+Enter Meta+Enter");
      saveCommand.dataset.studioCommand = "save";
      previewCommand.dataset.studioCommand = "preview";
      publish.dataset.studioCommand = "publish";
      const commands = el("div", "", "studio-commands");
      for (const [command, icon] of [
        [saveCommand, "floppy-disk"],
        [previewCommand, "eye"],
        [publish, "paper-plane"]
      ]) {
        const glyph = el("i", "", "fa-solid fa-" + icon);
        glyph.setAttribute("aria-hidden", "true");
        command.prepend(glyph);
        commands.append(command);
      }
      header.append(commands);
    } else header.append(publish);
    if (workspaceId)
      header.append(el("span", blockLabel("work_private") + " · " + state.name, "badge badge-light-warning text-wrap"));
    const presence = el("span", "", "studio-presence text-muted fs-7");
    header.append(presence);
    const client = crypto.randomUUID();
    const pulse = async () => {
      if (!sharing || disposed || document.hidden || !host.isConnected) return;
      try {
        const other = await request("/presence", { slot, client });
        if (sharing && !disposed) presence.textContent = other.map(entry => entry.name + " · " + entry.slot).join(", ");
      } catch {
        presence.textContent = "";
      }
    };
    const toggleSharing = () => {
      sharing = !sharing;
      clearInterval(presenceTimer);
      presence.textContent = "";
      if (sharing) {
        pulse();
        presenceTimer = setInterval(pulse, 15000);
      }
      return sharing;
    };
    host.append(header, navigation, content);
    const conflictBox = el("section", "", "card card-bordered p-4 mb-4 min-w-0");
    conflictBox.dataset.studioConflict = "1";
    conflictBox.hidden = true;
    const conflictText = key => App.t(["studio_pro", key].join("."));
    function localCopy() {
      syncVisual();
      return {
        format: "app-appearance-v1",
        revision: state.revision,
        draft: structuredClone(draft),
        rich: pro?.unapplied() || null
      };
    }
    const exportCopy = copy => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(copy)], { type: "application/json" }));
      const a = el("a");
      a.href = url;
      a.download = "studio-personal-" + copy.revision + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    function renderConflict() {
      conflictBox.replaceChildren();
      conflictBox.hidden = !conflict && !personal;
      autosave.disabled = conflict || !allowed("layout.write");
      publish.disabled = !!workspaceId || conflict || !allowed("layout.publish");
      if (conflict) {
        const message = el("p", conflictText("merge_paused"), "mb-3 text-break fw-semibold");
        message.setAttribute("role", "alert");
        const actions = el("div", "", "d-flex flex-wrap gap-3");
        const download = button(conflictText("merge_download"), () => exportCopy(localCopy()));
        download.dataset.conflictAction = "download";
        actions.append(download);
        if (
          allowed("layout.write") &&
          loadScript &&
          new URLSearchParams(location.search).get("studioMerge") !== "classic"
        ) {
          const review = button(conflictText("merge_title"), resolveConflicts);
          review.dataset.conflictAction = "review";
          actions.append(review);
        }
        conflictBox.append(message, actions);
      }
      if (personal) {
        const previous = el("div", "", "mt-3");
        const copy = button(conflictText("merge_personal"), () => exportCopy(personal));
        copy.dataset.conflictAction = "personal";
        previous.append(copy);
        if (personal.rich) {
          const rich = el("details", "", "mt-3");
          rich.append(el("summary", conflictText("merge_rich") + " · " + personal.rich.slot, "text-break"));
          const source = el("textarea", "", "form-control font-monospace mt-2");
          source.readOnly = true;
          source.value = personal.rich.html;
          source.rows = 6;
          source.setAttribute("aria-label", conflictText("merge_local"));
          rich.append(source);
          previous.append(rich);
        }
        conflictBox.append(previous);
      }
    }
    function markConflict() {
      if (disposed || !host.isConnected) return;
      queue.cancel();
      retry.hidden = true;
      conflict = true;
      autosave.checked = false;
      cancelReview?.();
      previewChanged();
      if (mergePanel && observedRevision > mergePanel.revision) mergePanel.invalidate();
      dirtyStatus();
      renderConflict();
    }
    async function resolveConflicts(proposal = null) {
      if ((!proposal && !conflict) || !allowed("layout.write") || disposed) return;
      if (errorManagerCleanup?.isDirty()) throw new Error(conflictText("merge_separate"));
      queue.cancel();
      await loadScript("/api/admin/assets/js/studio-conflicts.js");
      const latest = await request();
      if (disposed || !host.isConnected) return;
      if (latest.revision < observedRevision) throw new Error(conflictText("merge_stale"));
      const mine = proposal
          ? { format: "app-appearance-v1", draft: proposal.draft, revision: proposal.revision }
          : localCopy(),
        edit = editVersion;
      const combined = await new Promise(resolve => {
        cancelMerge = () => resolve(null);
        mergePanel = window.StudioConflicts.review({
          host,
          base: proposal?.base || state.draft,
          draft: mine.draft,
          localRevision: mine.revision,
          latest,
          personal: mine,
          label: path => (path === "pages[]" ? conflictText("merge_order") : pro.compareLabel(path)),
          onClose: resolve
        });
      }).finally(() => {
        mergePanel?.dispose();
        mergePanel = null;
        cancelMerge = null;
      });
      if (!combined || disposed || !host.isConnected) return;
      const unchanged = () => edit === editVersion && mine.rich?.html === pro.unapplied()?.html;
      if (latest.revision < observedRevision || !unchanged()) throw new Error(conflictText("merge_stale"));
      const result = await request("/save", { revision: latest.revision, draft: combined });
      if (disposed || !host.isConnected) return;
      if (!unchanged()) {
        markConflict();
        return;
      }
      personal = mine;
      state = result;
      draft = structuredClone(result.draft);
      resetSaveState();
      editVersion++;
      render();
      renderHistory();
      pro.flushHistory();
      App.toast(conflictText("merge_saved"));
      await showPreview(false, true, "all");
    }

    const mainActions = [
      { label: App.t("frontend.layout_editor.save_draft"), action: () => run(save) },
      {
        label: App.t("frontend.layout_editor.preview_entire_page"),
        action: () => run(() => showPreview(false, false, slot === "contact" ? "contact" : "all"))
      },
      {
        label: App.t("frontend.layout_editor.export_json"),
        action: () => {
          if (conflict) return exportCopy(localCopy());
          const blob = new Blob([JSON.stringify({ format: "app-appearance-v1", draft }, null, 2)], {
            type: "application/json"
          });
          const url = URL.createObjectURL(blob);
          const a = el("a");
          a.href = url;
          a.download = "app-appearance.json";
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      },
      {
        label: App.t("frontend.layout_editor.import_json"),
        action: () => {
          const n = el("input");
          n.type = "file";
          n.accept = ".json,application/json";
          n.onchange = () =>
            run(async () => {
              if (!n.files[0]) return;
              const value = JSON.parse(await n.files[0].text());
              if (disposed || !host.isConnected) return;
              if (value.format !== "app-appearance-v1" || !value.draft)
                throw new Error(App.t("frontend.layout_editor.invalid_configuration"));
              if (
                !(await App.confirm(App.t("frontend.layout_editor.replace_this_draft_with_the_imported_configuration")))
              )
                return;
              if (disposed || !host.isConnected) return;
              const result = await request("/preview", { draft: value.draft });
              if (disposed || !host.isConnected) return;
              draft = result.draft;
              changed();
              render();
            });
          n.click();
        }
      },
      {
        label: App.t("frontend.layout_editor.reload_draft"),
        action: () =>
          run(async () => {
            if (
              (conflict || dirty || pro?.isDirty() || errorManagerCleanup?.isDirty()) &&
              !(await App.confirm(App.t("frontend.layout_editor.discard_unsaved_changes")))
            )
              return;
            const before = conflict ? localCopy() : null;
            const latest = await request();
            if (disposed || !host.isConnected) return;
            if (before) personal = before;
            state = latest;
            draft = structuredClone(state.draft);
            resetSaveState();
            canvas = false;
            render();
            renderHistory();
          })
      },
      { divider: true },
      {
        label: App.t("frontend.layout_editor.disable_customizations"),
        danger: true,
        action: () =>
          run(async () => {
            if (!(await App.confirm(App.t("frontend.layout_editor.prepare_a_draft_using_the_original_theme")))) return;
            for (const k of ["header", "footer", "homepage"]) draft[k].enabled = false;
            if (draft.contact) draft.contact.enabled = false;
            Object.values(draft.systemPages || {}).forEach(item => (item.enabled = false));
            draft.css = "";
            draft.js = "";
            draft.head = "";
            draft.pages.forEach(p => (p.enabled = false));
            draft.design = {
              primary: "#1b84ff",
              background: "",
              color: "",
              font: "",
              radius: "",
              width: "",
              bodyClass: "",
              toolbar: true,
              csp: {}
            };
            changed();
            render();
          })
      }
    ];
    const actions = el("div", "", "d-flex flex-wrap gap-3 align-items-center my-5");
    actions.append(
      App.actionMenu(
        allowed("layout.write")
          ? mainActions
          : mainActions.filter(item =>
              [
                App.t("frontend.layout_editor.preview_entire_page"),
                App.t("frontend.layout_editor.export_json"),
                App.t("frontend.layout_editor.reload_draft")
              ].includes(item.label)
            ),
        { label: App.t("frontend.layout_editor.draft_actions") }
      )
    );
    const autoLabel = el("label", "", "form-check");
    autoLabel.title = App.t("frontend.layout_editor.autosave_after_editing");
    if (modern) autoLabel.classList.add("form-switch", "form-check-custom");
    autoLabel.append(autosave, el("span", modern ? blockLabel("short_auto") : autoLabel.title, "form-check-label"));
    autosave.disabled = !allowed("layout.write");
    actions.append(autoLabel, retry);
    host.append(actions);
    const previewControls = el("div", "", "d-flex flex-wrap align-items-center gap-3 mb-3");
    if (!modern)
      for (const [width, label] of [
        ["100%", App.t("frontend.layout_editor.desktop")],
        ["768px", App.t("frontend.layout_editor.tablet")],
        ["390px", App.t("frontend.layout_editor.mobile")]
      ])
        previewControls.append(
          button(label, () => {
            clearVisual();
            frame.style.width = width;
          })
        );
    const customWidth = el("input", "", "form-control form-control-sm");
    customWidth.type = "number";
    customWidth.min = "1";
    customWidth.max = "8192";
    customWidth.oninput = () => {
      clearVisual();
      if (customWidth.value && customWidth.validity.valid) {
        frame.style.width = customWidth.value + "px";
        previewControls.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
      }
    };
    customWidth.style.width = "120px";
    customWidth.placeholder = "px";
    customWidth.setAttribute("aria-label", App.t("frontend.layout_editor.preview_width"));
    previewControls.append(customWidth);
    const scriptLabel = el("label", "", "form-check");
    scriptLabel.append(
      runScripts,
      el("span", App.t("frontend.layout_editor.run_javascript_in_preview"), "form-check-label")
    );
    const quickLabel = el("label", "", "form-check");
    quickLabel.append(quick, el("span", App.t("frontend.layout_editor.quick_preview"), "form-check-label"));
    previewControls.append(quickLabel, scriptLabel);
    const contextControls = el("fieldset", "", "row g-3 align-items-end mb-4");
    contextControls.append(el("legend", App.t("studio_pro.simulation"), "fs-6 fw-semibold mb-0"));
    const picker = (key, caption, marker, choices) => {
      const select = el("select", "", "form-select form-select-sm");
      select.dataset[marker] = "1";
      select.dataset.uiSelect = key === "slug" ? "search" : "";
      const column = el("div", "", "col-12 col-sm-6 col-xl-3");
      const label = el("label", caption, "form-label");
      select.id = "studio-simulation-" + key;
      label.htmlFor = select.id;
      column.append(label, select);
      contextControls.append(column);
      select.addEventListener("change", () => {
        if (simulation[key] === select.value) return;
        clearVisual();
        simulation[key] = select.value;
        dirtyStatus();
        if (lastPreview?.renderMode === "metronic" || lastPreview?.slot === "contact") previewChanged();
        if (slot === "contact" && key === "lang" && ["vi", "en"].includes(contactField)) {
          contactField = simulation.lang;
          render();
        }
      });
      for (const [value, text] of choices) select.add(new Option(text, value));
      select.value = simulation[key];
      return select;
    };
    const pagePicker = picker("slug", App.t("studio_pro.simulation_page"), "studioPage", []);
    const updatePages = () => {
      const contact = slot === "contact";
      quickLabel.hidden = contact;
      runScripts.disabled = contact && !allowed("layout.code");
      if (runScripts.disabled) runScripts.checked = false;
      pagePicker.disabled = contact;
      if (contact) {
        pagePicker.replaceChildren(new Option("/contact", ""));
        window.jQuery?.(pagePicker).trigger("change.select2");
        return;
      }
      if (!draft.pages.some(page => page.slug === simulation.slug)) simulation.slug = "";
      pagePicker.replaceChildren(
        new Option(App.t("studio_pro.simulation_home"), ""),
        ...draft.pages.map(page => new Option("/p/" + page.slug, page.slug))
      );
      pagePicker.value = simulation.slug;
      window.jQuery?.(pagePicker).trigger("change.select2");
    };
    picker("viewer", App.t("studio_pro.simulation_viewer"), "studioViewer", [
      ["guest", App.t("studio_pro.simulation_guest")],
      ["member", App.t("studio_pro.sample_member")]
    ]);
    const languagePicker = picker("lang", App.t("studio_pro.simulation_language"), "studioLanguage", [
      ["vi", App.t("legal.language_vi")],
      ["en", App.t("legal.language_en")]
    ]);
    const simulate = button(App.t("studio_pro.simulation_open"), () => {
      quick.checked = false;
      runScripts.checked = false;
      return openPreview(true, slot === "contact" ? "contact" : "all");
    });
    simulate.dataset.studioSimulate = "1";
    const simulateBox = el("div", "", "col-12 col-sm-6 col-xl-3");
    simulateBox.classList.add("d-flex", "flex-wrap", "gap-2");
    simulateBox.append(simulate);
    let visual = null,
      visualGeneration = 0;
    function clearVisual() {
      visualGeneration++;
      visual?.remove();
      visual = null;
    }
    const visualCheck = button(tReview("visual_check"), async () => {
      syncVisual();
      if (dirty || conflict || pro.isDirty()) throw new Error(tReview("visual_save"));
      const width = frame.style.width.endsWith("px")
        ? parseInt(frame.style.width, 10)
        : Math.min(1440, Math.max(320, Math.round(preview.clientWidth || innerWidth)));
      if (width < 320 || width > 1440) throw new Error(tReview("visual_width"));
      const scope = {
        ...simulation,
        revision: state.revision,
        width,
        theme: pro.previewTheme(),
        ...(slot === "contact" ? { slot } : {})
      };
      clearVisual();
      const generation = visualGeneration;
      visualCheck.textContent = tReview("visual_progress");
      let result;
      try {
        result = await request("/visual-check", scope);
      } finally {
        visualCheck.textContent = tReview("visual_check");
      }
      if (
        disposed ||
        !host.isConnected ||
        dirty ||
        conflict ||
        generation !== visualGeneration ||
        result.revision !== state.revision ||
        scope.theme !== pro.previewTheme() ||
        Object.keys(simulation).some(k => scope[k] !== simulation[k])
      )
        return;
      if (result.unavailable) throw new Error(tReview("visual_unavailable"));
      visual = el("section", "", "card card-bordered p-4 my-4 min-w-0");
      visual.dataset.studioVisualReport = String(result.revision);
      const summary =
        (result.complete ? tReview("visual_complete") : tReview("visual_missing")) +
        " · " +
        tReview("visual_changed") +
        " " +
        result.changedPixels +
        " · " +
        tReview("visual_regions") +
        " " +
        result.regions;
      visual.dataset.summary = summary;
      visual.append(
        el("h3", tReview("visual_check") + " · " + revisionLabel(result.revision), "fs-4"),
        el(
          "p",
          [
            scope.slot === "contact" ? "/contact" : scope.slug ? "/p/" + scope.slug : "/",
            scope.lang,
            scope.viewer === "member" ? tReview("sample_member") : tReview("simulation_guest"),
            scope.theme,
            width + " px"
          ].join(" · "),
          "text-muted text-break"
        ),
        el("p", summary, "fw-semibold text-break"),
        el("p", tReview("visual_warn"), "text-muted")
      );
      const row = el("div", "", "row g-3");
      for (const [caption, item] of [
        [tReview("published"), result.published],
        [tReview("draft"), result.draft],
        [tReview("visual_marked"), { image: result.marked }]
      ]) {
        const column = el("div", "", "col-12 col-lg-4 min-w-0"),
          detail = el("details", "", "mb-3"),
          image = el("img", "", "w-100 border rounded");
        detail.open = true;
        detail.append(el("summary", caption, "fw-semibold mb-2"));
        image.alt = caption;
        image.src = item.image;
        detail.append(image);
        column.append(detail);
        if (item.issues) {
          const list = el("ul", "", "fs-7 ps-5");
          const stats = {
            time: item.ms,
            height: item.captured + " / " + item.fullHeight,
            blocked: item.blocked,
            ...item.issues
          };
          for (const [key, value] of Object.entries(stats))
            list.append(el("li", tReview("visual_" + key) + " · " + value, "text-break"));
          column.append(list);
        }
        row.append(column);
      }
      visual.append(row, button(tReview("close"), clearVisual));
      preview.before(visual);
      workspace?.close();
      visual.tabIndex = -1;
      visual.scrollIntoView({ block: "center" });
    });
    visualCheck.dataset.studioVisualCheck = "1";
    simulateBox.append(visualCheck);

    contextControls.append(simulateBox);
    host.append(previewControls, contextControls, preview, history);
    if (modern) {
      workspace = window.LayoutStudioProfessional.workspace({
        host,
        header,
        navigation,
        content,
        actions,
        previewControls,
        contextControls,
        preview,
        history
      });
    }
    header.after(conflictBox);
    App.ui.mount(contextControls);
    const pageControls = { allowed, button, changed, content, getDraft: () => draft, el, field, input };
    function render() {
      updatePages();
      previewChanged();
      // A new editing context must not keep the previous document running offscreen.
      if (modern && !preview.hidden) {
        const idle = frame.cloneNode(false);
        idle.removeAttribute("src");
        idle.removeAttribute("aria-busy");
        frame.contentDocument?.removeEventListener("keydown", keydown);
        frame.replaceWith(idle);
        frame = idle;
        pro.bindFrame(idle);
        preview.hidden = true;
      }
      lastPreview = null;
      canvas = false;
      errorManagerCleanup?.();
      errorManagerCleanup = null;
      themeCleanup?.();
      themeCleanup = null;
      legalEditorCleanup?.();
      legalEditorCleanup = null;
      releaseCode();
      const currentRender = ++renderRevision;
      const active = () => !disposed && host.isConnected && currentRender === renderRevision;
      async function mountSection(src, mount) {
        try {
          await loadScript(src);
          if (active()) await mount();
        } catch (error) {
          if (!active()) return;
          App.toast(error.message, true);
          content.replaceChildren(button(App.t("table_controls.retry"), render));
        }
      }
      uploadSelection?.destroy();
      uploadSelection = null;
      App.ui.unmount(content);
      navigation.replaceChildren();
      content.replaceChildren();
      const tabs = [
        ["homepage", App.t("frontend.layout_editor.homepage")],
        ["header", "Header"],
        ["footer", "Footer"],
        ["css", "CSS"],
        ["js", "JavaScript"],
        ["head", "Head / SEO"],
        ["pages", App.t("frontend.layout_editor.pages")],
        ["navigation", App.t("frontend.layout_editor.menu")],
        ["design", App.t("frontend.layout_editor.design")],
        ...(loadScript && !workspaceId ? [["approvals", blockLabel("approval_title")]] : []),
        ...(loadScript ? [["workspaces", blockLabel("work_title")]] : []),
        ...(loadScript ? [["themes", blockLabel("themes_title")]] : []),
        ["assets", App.t("frontend.layout_editor.assets")],
        ["systemPages", App.t("system_studio.tab")],
        ["contact", App.t("legal.public_contact")],
        ["legalPages", App.t("legal.studio_tab")],
        ...(allowed("settings.read") ? [["errorPages", App.t("frontend.admin.http_error_pages")]] : [])
      ];
      for (const p of draft.pages) tabs.push(["page:" + p.slug, p.title || p.slug]);
      if (!tabs.some(([id]) => id === slot)) slot = "homepage";
      for (const [id, label] of tabs) {
        const tabLink = el("a", label, "nav-link flex-shrink-0" + (id === slot ? " active" : ""));
        tabLink.dataset.studioSlot = id;
        tabLink.href = "#studio-main-panel";
        tabLink.id = "studio-tab-" + encodeURIComponent(id);
        tabLink.setAttribute("role", "tab");
        tabLink.setAttribute("aria-controls", content.id);
        tabLink.setAttribute("aria-selected", String(id === slot));
        tabLink.tabIndex = id === slot ? 0 : -1;
        tabLink.onclick = event => {
          event.preventDefault();
          run(async () => {
            if (id === slot) return;
            if (
              (pro?.isDirty() || errorManagerCleanup?.isDirty()) &&
              !(await App.confirm(App.t("studio_pro.discard_rich")))
            )
              return;
            syncVisual();
            if (slot === "contact" || id === "contact") runScripts.checked = false;
            slot = id;
            const url = new URL(location.href);
            url.searchParams.set("editor", id);
            window.history.replaceState(window.history.state, "", url);
            render();
          });
        };
        navigation.append(tabLink);
      }
      workspace?.renderNavigation();
      content.setAttribute("aria-labelledby", "studio-tab-" + encodeURIComponent(slot));
      const contact = slot === "contact";
      if (contact) {
        if (["vi", "en"].includes(contactField)) contactField = simulation.lang;
        window.renderStudioContact({
          allowed,
          content,
          el,
          input,
          current: contactField,
          getPage: () => draft.contact,
          select(key) {
            if (!active() || key === contactField) return;
            pro.flushHistory();
            contactField = key;
            if (["vi", "en"].includes(key)) {
              simulation.lang = key;
              languagePicker.value = key;
              window.jQuery?.(languagePicker).trigger("change.select2");
            }
            render();
            content.querySelector("[data-contact-field=" + key + "]")?.focus();
          }
        });
      }
      if (contact || isHtml() || ["css", "js", "head"].includes(slot)) {
        window.renderStudioSource({
          allowed,
          blockLabel,
          button,
          content,
          active,
          el,
          field,
          input,
          insertBlock,
          isHtml,
          modern,
          openPreview,
          pro,
          request,
          run,
          section,
          setSource,
          showPreview,
          slot: sourceType(),
          source,
          syncVisual,
          treeActive,
          websiteBlocks,
          wn,
          getCodeView: () => codeView,
          getFrame: () => frame,
          getSelection: () => selected,
          isCanvas: () => canvas,
          mountSource() {
            source.value = getSource();
            if (slot.startsWith("page:")) treeControls();
            source.readOnly = treeActive() || !allowed("layout.write") || (!isHtml() && !allowed("layout.code"));
            source.oninput = () => {
              canvas = false;
              setSource(source.value);
            };
            field((isHtml() ? "HTML" : sourceType().toUpperCase()) + App.t("frontend.layout_editor.source"), source);
            source.parentElement.classList.add("studio-source-field");
            sourceMeter ||= App.editors?.sourceMeter(source, () =>
              isHtml() && section()?.mode !== "full" ? state.sourceLimits?.fragment : state.sourceLimits?.code
            );
            if (sourceMeter) {
              source.after(sourceMeter.output);
              sourceMeter.refresh();
            }
          }
        });
      } else if (slot === "legalPages") {
        const mount = el("div", "", "studio-legal-pages");
        mount.dataset.studioLegalPages = "1";
        content.append(mount);
        mountSection("/api/admin/assets/js/studio-legal-pages.js", async () => {
          const cleanup = await window.renderStudioLegalPages({
            host: mount,
            getDraft: () => draft,
            changed,
            canWrite: () => allowed("layout.write"),
            language: vi ? "vi" : "en",
            active,
            request,
            selectionChanged(key, lang) {
              legalSelection = "legal:" + key + ":" + lang;
              lastPreview = null;
              previewChanged();
            },
            preview: (key, lang) => showPreview(false, true, "legal:" + key + ":" + lang)
          });
          if (active()) legalEditorCleanup = cleanup;
          else cleanup?.();
        });
      } else if (slot === "systemPages") {
        mountSection("/api/admin/assets/js/studio-system-pages.js", () =>
          window.renderStudioSystemPages({
            ...pageControls,
            request,
            runScripts,
            showPreview,
            systemSelection,
            selectPage(key) {
              systemSelection = key;
              render();
            }
          })
        );
      } else if (slot === "errorPages") {
        const mount = el("div");
        content.append(el("p", App.t("system_studio.errors_help"), "text-gray-600"), mount);
        mountSection("/api/admin/assets/js/admin/error-pages.js", async () => {
          const cleanup = await window.renderErrorPageManager(mount, {
            App,
            vi,
            hasGrant: allowed,
            studioTools: true,
            request: async (url, options) => (await App.request(url, options)).data,
            alive: active
          });
          if (active()) errorManagerCleanup = cleanup;
          else cleanup?.();
        });
      } else if (slot === "approvals") {
        const active = () => !disposed && host.isConnected && currentRender === renderRevision;
        loadScript("/api/admin/assets/js/studio-reviews.js")
          .then(
            () =>
              active() &&
              window.StudioReviews.mount({
                box: content,
                active,
                request,
                el,
                button,
                allowed,
                read: () => state,
                clean: () => !dirty && !pro.isDirty() && !conflict,
                reload: async () => {
                  state = await request();
                  if (active()) {
                    draft = structuredClone(state.draft);
                    resetSaveState();
                    render();
                    renderHistory();
                  }
                },
                publish: async input => {
                  state = await request("/publish", input);
                  if (active()) {
                    draft = structuredClone(state.draft);
                    resetSaveState();
                    render();
                    renderHistory();
                    App.toast(App.t("frontend.layout_editor.appearance_published"));
                  }
                }
              })
          )
          .catch(error => {
            if (active()) App.toast(error.message, true);
          });
      } else if (slot === "workspaces") {
        const active = () => !disposed && host.isConnected && currentRender === renderRevision;
        loadScript("/api/admin/assets/js/studio-workspaces.js")
          .then(
            () =>
              active() &&
              window.StudioWorkspaces.mount({
                box: content,
                active,
                request,
                el,
                button,
                allowed,
                read: () => state,
                workspaceId,
                exportCopy,
                toggleSharing,
                sharing: () => sharing,
                clean: () => !dirty && !pro.isDirty() && !conflict,
                combine: resolveConflicts
              })
          )
          .catch(error => {
            if (active()) App.toast(error.message, true);
          });
      } else if (slot === "themes") {
        const active = () => !disposed && host.isConnected && currentRender === renderRevision;
        loadScript("/api/admin/assets/js/studio-themes.js")
          .then(
            () =>
              active() &&
              window.StudioThemes.mount({
                el,
                button,
                box: content,
                request,
                active,
                allowed,
                read: () => state,
                getDraft: () => draft,
                use: value => {
                  pro.flushHistory();
                  draft = value;
                  changed();
                  render();
                  pro.flushHistory();
                },
                activate: async row => {
                  if (conflict || dirty || pro.isDirty()) throw new Error(blockLabel("themes_pending"));
                  if (
                    !(await App.confirm(blockLabel("themes_confirm") + " " + row.name + " · v" + row.version)) ||
                    !active()
                  )
                    return;
                  state = await request("/publish", {
                    revision: state.revision,
                    theme: { id: row.id, version: row.version },
                    confirmTheme: row.id + "." + row.version,
                    note: row.name + " · v" + row.version
                  });
                  if (!active()) return;
                  draft = structuredClone(state.draft);
                  resetSaveState();
                  render();
                  renderHistory();
                  App.toast(App.t("frontend.layout_editor.appearance_published"));
                }
              })
          )
          .catch(error => {
            if (active()) App.toast(error.message, true);
          });
      } else if (slot === "design") {
        const form = el("form");
        form.dataset.studioDesign = "1";
        form.dataset.uiValidate = "1";
        form.onsubmit = event => event.preventDefault();
        content.append(form);
        for (const [key, label] of [
          ["primary", App.t("frontend.layout_editor.primary_color")],
          ["background", App.t("frontend.layout_editor.background")],
          ["color", App.t("frontend.layout_editor.text_color")],
          ["radius", App.t("frontend.layout_editor.radius_px_rem")],
          ["width", App.t("frontend.layout_editor.content_width_px")]
        ])
          designField(form, key, label);
        if (window.StudioTheme && new URLSearchParams(location.search).get("studioTheme") !== "classic") {
          themeCleanup = window.StudioTheme.mount({
            form,
            el,
            read: () => draft.design,
            changed,
            writable: allowed("layout.write"),
            mode: designMode,
            select: next => {
              designMode = next;
            }
          });
        }
        App.ui.mount(form);
        for (const [key, label, type] of [
          ["font", App.t("frontend.layout_editor.font_family"), "text"],
          ["bodyClass", App.t("frontend.layout_editor.body_classes"), "text"],
          ["toolbar", App.t("frontend.layout_editor.show_account_toolbar"), "checkbox"]
        ])
          field(
            label,
            input(draft.design[key], value => (draft.design[key] = value), type)
          );
        if (allowed("layout.code"))
          for (const key of ["script", "style", "img", "font", "connect", "frame", "media", "form"])
            field(
              App.t("frontend.layout_editor.external_sources") + key + " (https://cdn.example.com, https:)",
              input(
                (draft.design.csp[key] || []).join(" "),
                value => (draft.design.csp[key] = value.split(/\s+/).filter(Boolean))
              )
            );
      } else if (slot === "pages" || slot === "navigation") {
        mountSection("/api/admin/assets/js/studio-pages.js", () =>
          window.renderStudioPages({
            ...pageControls,
            slot,
            render,
            run,
            openPage(slug) {
              slot = "page:" + slug;
              render();
            }
          })
        );
      } else if (slot === "assets") {
        mountSection("/api/admin/assets/js/studio-assets.js", () => {
          uploadSelection = window.renderStudioAssets({
            active,
            allowed,
            button,
            content,
            el,
            field,
            reads,
            render,
            run
          });
        });
      }
      pro?.onRender();
      dirtyStatus();
    }
    const navigationKeydown = event => {
      const tabs = [...navigation.querySelectorAll('[role="tab"]:not([hidden])')],
        index = tabs.indexOf(event.target);
      if (workspace && index >= 0 && ["Enter", " "].includes(event.key)) {
        event.preventDefault();
        tabs[index].click();
        workspace.close();
        return;
      }
      if (workspace && ["ArrowUp", "ArrowDown"].includes(event.key)) {
        if (index < 0) return;
        event.preventDefault();
        const next = tabs[(index + (event.key === "ArrowDown" ? 1 : -1) + tabs.length) % tabs.length];
        next.click();
        queueMicrotask(() => document.getElementById(next.id)?.focus());
        return;
      }
      if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? tabs.length - 1
            : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      const id = tabs[next].id;
      tabs[next].click();
      queueMicrotask(() => document.getElementById(id)?.focus());
    };
    navigation.addEventListener("keydown", navigationKeydown);
    const keydown = event => {
      if (!host.isConnected || slot === "errorPages" || window.Swal?.isVisible()) return;
      const inMonaco = event.target.closest?.("[data-studio-monaco], [data-studio-line-diff]");
      if (inMonaco && (event.ctrlKey || event.metaKey) && ["s", "enter"].includes(event.key.toLowerCase()))
        event.stopPropagation();
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (allowed("layout.write")) run(save);
      } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        run(() => openPreview());
      } else if (
        (event.ctrlKey || event.metaKey) &&
        !inMonaco &&
        event.key.toLowerCase() === "z" &&
        !event.target.closest("input,textarea,[contenteditable=true],.ck")
      ) {
        event.preventDefault();
        if (allowed("layout.write")) run(() => (event.shiftKey ? pro.redo() : pro.undo()));
      } else if (event.key === "Tab" && event.target === source && !source.readOnly) {
        event.preventDefault();
        const start = source.selectionStart;
        source.setRangeText("  ", start, source.selectionEnd, "end");
        setSource(source.value);
      }
    };
    const beforeUnload = event => {
      if ((dirty || pro?.isDirty() || errorManagerCleanup?.isDirty()) && host.isConnected) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const updated = data => {
      if (workspaceId && !data?.own) return;
      if (!Number.isSafeInteger(data?.revision) || data.revision <= state.revision || disposed || !host.isConnected)
        return;
      observedRevision = Math.max(observedRevision, data.revision);
      if (pendingRevision === null) markConflict();
    };
    const connected = () => {
      if (host.isConnected)
        request()
          .then(latest => updated(latest))
          .catch(() => {});
    };
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      clearInterval(presenceTimer);
      cancelReview?.();
      cancelMerge?.();
      releaseCode();
      previewChanged();
      queue.cancel();
      reads.abort();
      uploadSelection?.destroy();
      errorManagerCleanup?.();
      legalEditorCleanup?.();
      themeCleanup?.();
      workspace?.cleanup();
      pro?.cleanup();
      guard?.();
      App.ui.unmount(host);
      navigation.removeEventListener("keydown", navigationKeydown);
      frame.contentDocument?.removeEventListener("keydown", keydown);
      frame.onload = null;
      document.removeEventListener("keydown", keydown, true);
      window.removeEventListener("beforeunload", beforeUnload);
      App.socket?.off("appearance:changed", updated);
      App.socket?.off("connect", connected);
      if (window.__layoutEditorCleanup === cleanup) window.__layoutEditorCleanup = null;
    };
    pro = window.createStudioProfessional({
      workspace,
      host,
      content,
      frame,
      preview,
      source,
      codeMode,
      monacoService,
      vi,
      canWrite: () => allowed("layout.write"),
      getDraft: () => draft,
      getState: () => state,
      compareLabel: path => {
        const [area, page, field, lang] = path.split(".");
        const tab = host.querySelector("#studio-tab-" + (area === "pages[]" ? "pages" : area));
        const label = tab?.textContent.trim() || area;
        if (area === "legalPages" && page)
          return [label, App.t(["legal", page].join(".")), field?.toUpperCase()].filter(Boolean).join(" · ");
        if (area === "systemPages" && page) {
          const name = key => App.t(["system_studio", key].join("."));
          const column = ["title", "description", "content", "layout", "accent"].includes(field)
            ? name(field)
            : field?.toUpperCase();
          return [label, name(page), column, lang?.toUpperCase()].filter(Boolean).join(" · ");
        }
        return page ? label + " · " + page : label;
      },
      getSource,
      setSource,
      websiteBlocks,
      treeActive,
      htmlMode: () => (!isHtml() || treeActive() ? "" : section().mode === "full" ? "full" : "safe"),
      insertBlock: html => run(() => insertBlock(html)),
      isHtml,
      getSlot: () => slot,
      changed,
      render,
      showPreview,
      previewChanged,
      clearVisual,
      previewReady: tracker.ready,
      auditRoot,
      changePreviewTheme,
      syncVisual,
      select: element => {
        selected = element;
      },
      canvas: value => {
        canvas = value;
      },
      dragAttribute: element => ({ present: dragAttributes.has(element), value: dragAttributes.get(element) }),
      replaceDraft: value => {
        // History returns an isolated draft, including mutable lists.
        draft = value;
        dirty = true;
        canvas = false;
        source.value = getSource();
      }
    });
    const guard = App.addNavigationGuard?.(
      () =>
        !(dirty || pro?.isDirty() || errorManagerCleanup?.isDirty()) ||
        App.confirm(App.t("frontend.layout_editor.discard_unsaved_changes"))
    );
    document.addEventListener("keydown", keydown, true);
    window.addEventListener("beforeunload", beforeUnload);
    App.socket?.on("appearance:changed", updated);
    App.socket?.on("connect", connected);
    window.__layoutEditorCleanup = cleanup;
    render();
    renderHistory();
    cleanup.isDirty = () => dirty || pro?.isDirty() || errorManagerCleanup?.isDirty();
    return cleanup;
  };
})();
