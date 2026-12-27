/** Full website studio: one draft, isolated previews, explicit publication and revision conflicts. */
(() => {
  window.renderLayoutEditor = async (panel, vi, loadScript) => {
    if (!panel.isConnected) return;
    window.__layoutEditorCleanup?.();
    if (!window.createStudioProfessional) {
      if (!window.__studioProfessionalReady)
        window.__studioProfessionalReady = new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src =
            "/api/admin/assets/js/layout-studio-pro.js?v=" +
            encodeURIComponent(
              document.querySelector('script[src*="/js/scripts.js?v="]')?.src.split("?v=")[1] || "dev"
            );
          script.onload = resolve;
          script.onerror = () => {
            window.__studioProfessionalReady = null;
            reject(new Error(App.t("frontend.admin.unable_to_load_admin_module")));
          };
          document.head.append(script);
        });
      await window.__studioProfessionalReady;
    }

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
        if (!api || !current() || !api.supports(source.value) || !api.language(slot)) return;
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
        codeView = api.attach({ host, source, slot, onLarge: fallback });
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
    const getSource = () => (isHtml() ? section()?.html || "" : typeof draft[slot] === "string" ? draft[slot] : "");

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
      if (isHtml()) section().html = value;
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
    const renderHistory = () => {
      App.ui.unmount(history);
      history.replaceChildren();
      if (!modern) history.append(el("h3", App.t("frontend.layout_editor.version_history"), "fs-5 mt-8"));
      if (!state.history.length)
        history.append(el("p", App.t("frontend.layout_editor.no_previous_versions"), "text-muted"));
      else history.append(el("p", tReview("history_snapshot"), "text-muted fs-7"));
      if (state.history.length) {
        const search = el("input", "", "form-control form-control-sm my-3");
        search.type = "search";
        search.placeholder = wn("versionFilter");
        search.setAttribute("aria-label", search.placeholder);
        search.oninput = () => {
          for (const item of history.querySelectorAll("[data-studio-version]"))
            item.hidden = !item.firstElementChild.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
        };
        history.append(search);
      }
      for (const version of state.history) {
        const row = el(
          "div",
          "",
          "d-flex flex-wrap align-items-center justify-content-between border-bottom py-3 gap-3"
        );
        row.dataset.studioVersion = version.id;
        const label = App.formatDateTime(version.at) + " · " + revisionLabel(version.revision);
        const caption = el("div", "", "flex-grow-1 text-break min-w-0");
        caption.append(
          el("strong", label),
          el(
            "div",
            tReview("history_action") + " · " + (version.actorName || version.actor || tReview("history_unknown")),
            "text-muted fs-7"
          )
        );
        if (Number.isInteger(version.revision) && version.revision === state.publicationRevision)
          caption.append(el("span", wn("publicVersion"), "badge badge-light-success"));
        if (version.note) caption.append(el("div", version.note, "fs-7 text-break"));
        const actions = [
          {
            label: tReview("history_compare"),
            action: () =>
              run(async () => {
                const item = await request("/history/" + encodeURIComponent(version.id));
                if (disposed || !row.isConnected) return;
                pro
                  .showComparison(item.layout, tReview("history_before"), tReview("history_compare") + " · " + label)
                  .scrollIntoView({ block: "center" });
              })
          },
          {
            label: tReview("history_preview"),
            action: () =>
              run(async () => {
                previewChanged();
                const result = await request("/preview", {
                  historyId: version.id,
                  slot: "all",
                  renderMode: "metronic",
                  theme: pro.previewTheme(),
                  previewClient,
                  previewNumber: ++previewNumber
                });
                if (disposed || !row.isConnected) return;
                history.querySelector("[data-version-view]")?.remove();
                const box = el("section", "", "w-100"),
                  view = el("iframe", "", "border w-100 rounded bg-white");
                box.dataset.versionView = version.id;
                view.dataset.historyPreview = version.id;
                view.title = tReview("history_snapshot") + " · " + label;
                view.setAttribute("sandbox", "");
                view.style.height = "60vh";
                view.src = result.url;
                box.append(
                  el("h4", view.title, "fs-6 mt-3"),
                  view,
                  button(tReview("close"), () => box.remove())
                );
                row.after(box);
                box.scrollIntoView({ block: "center" });
              })
          }
        ];
        if (allowed("layout.code") && allowed("layout.write"))
          actions.push({
            label: App.t("frontend.layout_editor.restore_as_draft"),
            action: () =>
              run(async () => {
                if (conflict || !(await App.confirm(App.t("frontend.layout_editor.replace_draft_with_this_version"))))
                  return;
                queue.cancel();
                state = await request("/restore", { revision: state.revision, id: version.id });
                if (disposed) return;
                draft = structuredClone(state.draft);
                resetSaveState();
                render();
                renderHistory();
                App.toast(App.t("frontend.layout_editor.restored_as_draft"));
              })
          });
        row.append(caption, App.actionMenu(actions, { label: App.t("login_security.actions") }));
        history.append(row);
      }
      if (state.history.length >= 20 && !state.historyEnd)
        history.append(
          button(App.t("frontend.layout_editor.load_more_versions"), async () => {
            const last = state.history.at(-1);
            const items = await request("/history?before=" + encodeURIComponent(last.at + "~" + last.id));
            const seen = new Set(state.history.map(v => v.id));
            for (const v of items)
              if (!seen.has(v._id)) {
                seen.add(v._id);
                state.history.push({
                  id: v._id,
                  at: v.createdAt,
                  actor: v.actor,
                  actorName: v.actorName,
                  note: v.note,
                  revision: v.revision
                });
              }
            state.historyEnd = items.length < 50 || last === state.history.at(-1);
            renderHistory();
          })
        );
    };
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
          : isHtml()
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
      if (renderMode === "metronic") options.simulation = { ...simulation };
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
    function reviewPublication() {
      const { reviewScope, sameReview } = window.LayoutStudioProfessional;
      let scope = reviewScope(state.published, state.draft, draft);
      const shell = el("section", "", "card card-bordered p-5 mb-5 min-w-0");
      shell.dataset.studioReview = "1";
      shell.tabIndex = -1;
      shell.setAttribute("aria-label", tReview("review_stepper"));
      const trackerNav = el("div", "", "stepper-nav d-flex flex-wrap gap-3 mb-5");
      const names = ["review_scope", "review_checks", "review_note"];
      for (const [i, key] of names.entries()) {
        const item = el("span", i + 1 + " · " + tReview(key), "stepper-item rounded px-3 py-2");
        item.dataset.ktStepperElement = "nav";
        trackerNav.append(item);
      }
      const body = el("div", "", "mb-5"),
        controls = el("div", "", "d-flex flex-wrap align-items-center gap-3");
      const action = (key, caption, tone = "light-primary") => {
        const node = el("button", tReview(caption), "btn btn-sm btn-" + tone);
        node.dataset.reviewAction = key;
        node.type = "button";
        return node;
      };
      const cancel = action("cancel", "review_cancel", "light"),
        previous = action("back", "review_back"),
        next = action("next", "review_next"),
        saveDraft = action("save", "review_save"),
        confirm = action("publish", "review_confirm", "primary");
      next.dataset.ktStepperAction = "next";
      previous.dataset.ktStepperAction = "previous";
      confirm.dataset.ktStepperAction = "submit";
      const note = el("input", "", "form-control");
      note.type = "text";
      note.dataset.reviewNote = "1";
      const heading = el("h3", "", "fs-4 mb-4");
      heading.setAttribute("aria-live", "polite");
      controls.append(cancel, previous, saveDraft, next, confirm);
      shell.append(el("h2", tReview("review_stepper"), "fs-3"), trackerNav, heading, body, controls);
      host.before(shell);
      let stepper;
      try {
        if (window.KTStepper) stepper = new window.KTStepper(shell);
      } catch {
        shell.remove();
        throw new Error(App.t("frontend.admin.unable_to_load_admin_module"));
      }
      let step = 1,
        reviewed = null,
        working = false,
        closed = false;
      const stamp = () => ({ revision: state.revision, edit: editVersion });
      let snapshot = stamp();
      const current = () =>
        !closed &&
        !disposed &&
        shell.isConnected &&
        !conflict &&
        snapshot.revision === state.revision &&
        snapshot.edit === editVersion &&
        !pro.isDirty();
      const addScope = (name, areas) => {
        const label = el("h4", tReview(name) + " · " + areas.length, "fs-6 fw-bold");
        const list = el("ul", "", "mb-4 ps-5 text-break");
        for (const key of areas) {
          const line = el("li", pro.compareLabel?.(key) || key);
          const [area, slug] = key.split(".");
          const id = area === "pages" && slug ? "page:" + slug : area === "pages[]" ? "pages" : area;
          const target =
            document.getElementById("studio-tab-" + encodeURIComponent(id)) ||
            document.getElementById("studio-tab-pages");
          if (target && navigation.contains(target)) {
            const jump = el("button", contextText("go_edit"), "btn btn-sm btn-link ms-3");
            jump.type = "button";
            jump.onclick = () => {
              if (working || closed || !current()) return;
              cancel.click();
              target.click();
              content.scrollIntoView({ block: "nearest" });
            };
            line.append(jump);
          }
          list.append(line);
        }
        body.append(label, list);
      };
      const draw = () => {
        shell.dataset.reviewStep = String(step);
        stepper?.goTo(step);
        [...trackerNav.children].forEach((item, i) => {
          item.classList.toggle("bg-light-primary", i === step - 1);
          item.classList.toggle("fw-bold", i === step - 1);
          if (i === step - 1) item.setAttribute("aria-current", "step");
          else item.removeAttribute("aria-current");
        });
        heading.textContent = tReview(names[step - 1]) + " · " + revisionLabel(snapshot.revision);
        body.replaceChildren();
        previous.hidden = step === 1;
        confirm.hidden = step !== 3;
        next.hidden = step === 3;
        saveDraft.hidden = step !== 2 || !dirty || !allowed("layout.write");
        next.textContent = tReview(step === 1 ? "review_next" : "review_check");
        next.disabled = step === 2 && dirty;
        if (step === 1) {
          addScope("review_total", scope.total);
          addScope("review_unsaved", scope.unsaved);
          addScope("review_saved", scope.saved);
        } else if (step === 2) {
          const ready = tracker.ready() && !lastPreview?.edit;
          if (visual && visual.dataset.studioVisualReport === String(snapshot.revision))
            body.append(el("p", visual.dataset.summary, "text-break"));
          body.append(
            el(
              "p",
              ready ? tReview("review_preview") + " · " + lastPreview.slot : tReview("review_preview_missing"),
              ready ? "text-success" : "text-muted"
            )
          );
          if (dirty) body.append(el("p", tReview("review_pending"), "text-warning"));
          else addScope("review_saved", scope.saved);
        } else {
          addScope("review_total", scope.total);
          body.append(el("p", tReview("review_approved"), "text-success"));
          field(App.t("frontend.layout_editor.version_note_optional"), note, body);
          body.append(el("p", tReview("history_snapshot"), "text-muted fs-7"));
        }
        shell.focus({ preventScroll: true });
        shell.scrollIntoView({ block: "center" });
      };
      return new Promise((resolve, reject) => {
        const finish = (result, error) => {
          if (closed) return;
          closed = true;
          cancelReview = null;
          stepper?.destroy();
          shell.remove();
          if (error) reject(error);
          else resolve(result);
        };
        cancelReview = () => finish(null);
        const act = async fn => {
          if (working || closed) return;
          working = true;
          controls.inert = true;
          try {
            if (!current())
              throw new Error(App.t("frontend.layout_editor.another_session_changed_this_draft_reload_before_saving"));
            await fn();
          } catch (error) {
            finish(null, error);
          } finally {
            working = false;
            controls.inert = false;
          }
        };
        cancel.onclick = () => {
          if (!working) finish(null);
        };
        shell.onkeydown = event => {
          if (!working && event.key === "Escape") finish(null);
        };
        const back = () =>
          act(async () => {
            if (step > 1) {
              reviewed = null;
              step--;
              draw();
            }
          });
        const advance = () =>
          act(async () => {
            if (step === 2) {
              if (dirty) return;
              const check = await request("/review?revision=" + snapshot.revision);
              if (!current() || snapshot.revision !== check.revision || check.normalized)
                throw new Error(tReview("review_normalized"));
              reviewed = check.revision;
            }
            if (step < 3) {
              step++;
              draw();
            }
          });
        if (stepper) {
          stepper.on("kt.stepper.next", advance);
          stepper.on("kt.stepper.previous", back);
        } else {
          next.onclick = advance;
          previous.onclick = back;
        }
        saveDraft.onclick = () =>
          act(async () => {
            if (!allowed("layout.write") || step !== 2 || !dirty) return;
            const before = structuredClone(draft);
            if (!(await save()) || closed) {
              finish(null);
              return;
            }
            if (!sameReview(before, state.draft, snapshot.revision, state.revision)) {
              finish(null);
              pro
                .showComparison(before, tReview("review_prior"), tReview("review_compare"))
                .scrollIntoView({ block: "center" });
              App.toast(tReview("review_normalized"), true);
              return;
            }
            snapshot = stamp();
            scope = reviewScope(state.published, state.draft, draft);
            draw();
          });
        confirm.onclick = () =>
          act(async () => {
            if (step === 3 && !dirty && reviewed === snapshot.revision)
              finish({ revision: reviewed, note: note.value });
          });
        try {
          draw();
        } catch (error) {
          finish(null, error);
        }
      });
    }
    const publish = button(
      App.t("frontend.layout_editor.publish"),
      async () => {
        queue.cancel();
        if (conflict || !allowed("layout.publish") || !(await validDesign())) return;
        if (pro.isDirty()) throw new Error(tReview("review_rich"));
        syncVisual();
        queue.cancel();
        const approval = await reviewPublication();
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
        action: () => run(() => showPreview(false, false, "all"))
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
        if (lastPreview?.renderMode === "metronic") previewChanged();
      });
      for (const [value, text] of choices) select.add(new Option(text, value));
      select.value = simulation[key];
      return select;
    };
    const pagePicker = picker("slug", App.t("studio_pro.simulation_page"), "studioPage", []);
    const updatePages = () => {
      if (!draft.pages.some(page => page.slug === simulation.slug)) simulation.slug = "";
      pagePicker.replaceChildren(
        new Option(App.t("studio_pro.simulation_home"), ""),
        ...draft.pages.map(page => new Option("/p/" + page.slug, page.slug))
      );
      pagePicker.value = simulation.slug;
    };
    picker("viewer", App.t("studio_pro.simulation_viewer"), "studioViewer", [
      ["guest", App.t("studio_pro.simulation_guest")],
      ["member", App.t("studio_pro.sample_member")]
    ]);
    picker("lang", App.t("studio_pro.simulation_language"), "studioLanguage", [
      ["vi", App.t("legal.language_vi")],
      ["en", App.t("legal.language_en")]
    ]);
    const simulate = button(App.t("studio_pro.simulation_open"), () => {
      quick.checked = false;
      runScripts.checked = false;
      return openPreview(true, "all");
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
      const scope = { ...simulation, revision: state.revision, width, theme: pro.previewTheme() };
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
            scope.slug ? "/p/" + scope.slug : "/",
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
      if (isHtml() || ["css", "js", "head"].includes(slot)) {
        if (isHtml() && allowed("layout.write")) {
          // Save and publish replace the draft while these controls stay mounted.
          const enabled = input(section().enabled, value => (section().enabled = value), "checkbox");
          enabled.dataset.studioEnabled = "1";
          const switches = modern ? el("div", "", "studio-switches") : content;
          if (modern) content.append(switches);
          const setting = (key, short, control) => {
            const caption = App.t(["frontend", "layout_editor", key].join("."));
            if (!modern) return field(caption, control);
            const label = el("label", "", "form-check form-switch form-check-custom");
            control.setAttribute("aria-label", caption);
            label.title = caption;
            label.append(control, el("span", blockLabel(short), "form-check-label"));
            switches.append(label);
          };
          setting("enable_custom_content", "short_enable", enabled);
          if (allowed("layout.code")) {
            const full = input(
              section().mode === "full",
              value => {
                section().mode = value ? "full" : "safe";
              },
              "checkbox"
            );
            full.disabled = treeActive();
            full.dataset.studioFull = "1";
            setting("full_html_scripts_frames_forms_svg_arbitrary_classes_and_styles", "short_full", full);
          }
          if (slot.startsWith("page:")) {
            field(
              App.t("addons.public_note_title"),
              input(section().title, value => (section().title = value))
            );
            field(
              App.t("frontend.layout_editor.seo_description"),
              input(section().description, value => (section().description = value))
            );
            field(
              App.t("frontend.layout_editor.authenticated_visitors_only"),
              input(
                section().visibility === "authenticated",
                value => (section().visibility = value ? "authenticated" : "public"),
                "checkbox"
              )
            );
          }
        }
        source.value = getSource();
        if (slot.startsWith("page:")) treeControls();
        source.readOnly = treeActive() || !allowed("layout.write") || (!isHtml() && !allowed("layout.code"));
        source.oninput = () => {
          canvas = false;
          setSource(source.value);
        };
        field((isHtml() ? "HTML" : slot.toUpperCase()) + App.t("frontend.layout_editor.source"), source);
        source.parentElement.classList.add("studio-source-field");
        sourceMeter ||= App.editors?.sourceMeter(source, () =>
          isHtml() && section()?.mode !== "full" ? state.sourceLimits?.fragment : state.sourceLimits?.code
        );
        if (sourceMeter) {
          source.after(sourceMeter.output);
          sourceMeter.refresh();
        }
        const editorActions = [
          {
            label: App.t("frontend.layout_editor.format"),
            action: () =>
              run(async () => {
                if (source.readOnly) return;
                const initial = source.value,
                  start = source.selectionStart,
                  end = source.selectionEnd,
                  partial = start !== end;
                const code = partial ? initial.slice(start, end) : initial;
                let result;
                try {
                  result = await request("/format", { type: isHtml() || slot === "head" ? "html" : slot, code });
                } catch (error) {
                  const match = /^STUDIO_FORMAT_LINE_(\d+)$/.exec(error.data?.errorCode);
                  if (match && currentRender === renderRevision && source.value === initial)
                    codeView?.mark(
                      Number(match[1]) + (partial ? initial.slice(0, start).split("\n").length - 1 : 0),
                      App.t("admin.custom_code_invalid")
                    );
                  throw error;
                }
                if (disposed || currentRender !== renderRevision || source.value !== initial) return;
                if (partial)
                  source.setRangeText(
                    code.endsWith("\n") ? result.code : result.code.replace(/\n$/, ""),
                    start,
                    end,
                    "select"
                  );
                else source.value = result.code;
                setSource(source.value);
              })
          },
          {
            label: App.t("frontend.layout_editor.find_and_replace"),
            action: () =>
              codeView
                ? codeView.find()
                : run(async () => {
                    if (source.readOnly) return;
                    const find = await App.prompt(App.t("frontend.layout_editor.find_text"), "");
                    if (!find) return;
                    const value = await App.prompt(App.t("frontend.layout_editor.replace_with"), "");
                    if (value === null || disposed || currentRender !== renderRevision) return;
                    source.value = source.value.split(find).join(value);
                    setSource(source.value);
                  })
          },
          { label: App.t("frontend.layout_editor.preview"), action: () => run(() => openPreview()) }
        ];
        if (isHtml() && allowed("layout.write")) {
          editorActions.push({
            label: App.t("ui_media.rich_block"),
            action: () => {
              if (content.querySelector("[data-rich-block]")) return;
              const box = el("section", "", "card border p-5 mt-4");
              box.dataset.richBlock = "1";
              const rich = el("textarea", "", "form-control");
              rich.dataset.uiRichEditor = "1";
              rich.setAttribute("aria-label", App.t("ui_media.rich_text"));
              const actions = el("div", "", "d-flex flex-wrap gap-3 mt-4");
              const close = () => {
                App.ui.unmount(box);
                box.remove();
              };
              actions.append(
                button(App.t("ui_media.insert"), async () => {
                  if (rich.value.trim() && (await insertBlock("<section>" + rich.value + "</section>"))) close();
                }),
                button(App.t("ui_media.cancel"), close, "light")
              );
              box.append(el("h4", App.t("ui_media.rich_text"), "fs-5"), rich, actions);
              content.append(box);
              App.ui.mount(box);
            }
          });
        }
        if (isHtml()) {
          editorActions.push({
            label: App.t("frontend.layout_editor.visual_editing"),
            action: () => run(() => (pro ? pro.setMode("canvas") : showPreview(true)))
          });
          if (!treeActive() && allowed("layout.write")) {
            const gallery = el("details", "", "my-4 text-break w-100");
            gallery.append(
              el("summary", wn("library"), "fw-bold cursor-pointer"),
              el("p", wn("dragHint"), "form-text")
            );
            for (const key of ["welcome", "faq", "contact"]) {
              const sample = el("section");
              sample.append(el("h2", wn(key)), el("p", wn(key + "Copy")));
              if (key === "faq") sample.append(el("p", wn("contactCopy")));
              const tile = el("div", "", "border rounded p-4 mb-3");
              const add = button(wn("append"), () => insertBlock(sample.outerHTML, undefined, true));
              add.setAttribute("aria-label", wn("append") + " · " + wn(key));
              tile.append(sample, add);
              gallery.append(tile);
            }
            content.append(gallery);
          }
          if (!treeActive() && allowed("layout.write") && websiteBlocks.length) {
            const templates = App.actionMenu(
              websiteBlocks.map(item => ({
                label: blockLabel("block_" + item.key),
                action: () =>
                  run(() => {
                    if (!item.modes.includes(section().mode === "full" ? "full" : "safe")) return;
                    return insertBlock(item.render(), () => {
                      section().enabled = true;
                      content.querySelector("[data-studio-enabled]").checked = true;
                    });
                  })
              })),
              { label: App.t("frontend.layout_editor.insert_block") }
            );
            content.append(templates);
          }
        }
        content.append(
          App.actionMenu(
            !source.readOnly
              ? editorActions
              : editorActions.filter(item => item.label === App.t("frontend.layout_editor.preview")),
            { label: App.t("frontend.layout_editor.editing_tools") }
          )
        );
        content.append(
          el(
            "p",
            "{{siteName}}, {{siteDescription}}, {{year}}, {{logo}}, {{navigation}}, {{pageTitle}}, {{userName}}, {{accountUrl}} · Ctrl/Cmd+S · Ctrl/Cmd+Enter",
            "text-muted fs-7 mt-4"
          )
        );
        if (isHtml() && allowed("layout.write")) {
          const tools = el("div", "", "studio-canvas-tools d-flex flex-wrap gap-3 mt-4");
          for (const [label, cmd] of [
            [App.t("frontend.layout_editor.bold"), "bold"],
            [App.t("frontend.layout_editor.italic"), "italic"],
            [App.t("frontend.layout_editor.undo"), "undo"],
            [App.t("frontend.layout_editor.redo"), "redo"]
          ])
            tools.append(
              button(label, () => {
                if (canvas) {
                  frame.contentDocument.execCommand(cmd);
                  syncVisual();
                }
              })
            );
          tools.append(
            button(App.t("frontend.layout_editor.move_block_up"), () => {
              if (canvas && selected?.previousElementSibling) {
                selected.parentElement.insertBefore(selected, selected.previousElementSibling);
                syncVisual();
              }
            })
          );
          tools.append(
            button(App.t("frontend.layout_editor.move_block_down"), () => {
              if (canvas && selected?.nextElementSibling) {
                selected.parentElement.insertBefore(selected.nextElementSibling, selected);
                syncVisual();
              }
            })
          );
          const color = input(
            "#1b84ff",
            value => {
              if (canvas && selected) {
                selected.style.color = value;
                syncVisual();
              }
            },
            "color"
          );
          color.style.width = "60px";
          color.setAttribute("aria-label", App.t("frontend.layout_editor.element_color"));
          tools.append(color);
          tools.append(
            button(App.t("frontend.layout_editor.edit_element_attributes"), async () => {
              if (!canvas || !selected) return;
              const attr = await App.prompt(
                App.t("frontend.layout_editor.attribute_name_class_style_href_src"),
                "class"
              );
              if (!attr) return;
              const value = await App.prompt(App.t("admin.value"), selected.getAttribute(attr) || "");
              if (value === null) return;
              selected.setAttribute(attr, value);
              syncVisual();
            })
          );
          content.append(tools);
        }
      } else if (slot === "legalPages") {
        const mount = el("div", "", "studio-legal-pages");
        mount.dataset.studioLegalPages = "1";
        content.append(mount);
        (async () => {
          if (!window.renderStudioLegalPages) {
            if (!window.__studioLegalPagesReady)
              window.__studioLegalPagesReady = new Promise((resolve, reject) => {
                const script = document.createElement("script");
                script.src = "/api/admin/assets/js/studio-legal-pages.js";
                script.onload = resolve;
                script.onerror = () => {
                  window.__studioLegalPagesReady = null;
                  reject(new Error(App.t("frontend.admin.unable_to_load_admin_module")));
                };
                document.head.append(script);
              });
            await window.__studioLegalPagesReady;
          }
          if (disposed || currentRender !== renderRevision) return;
          const cleanup = await window.renderStudioLegalPages({
            host: mount,
            getDraft: () => draft,
            changed,
            canWrite: () => allowed("layout.write"),
            language: vi ? "vi" : "en",
            active: () => !disposed && currentRender === renderRevision,
            request,
            selectionChanged(key, lang) {
              legalSelection = "legal:" + key + ":" + lang;
              lastPreview = null;
              previewChanged();
            },
            preview: (key, lang) => showPreview(false, true, "legal:" + key + ":" + lang)
          });
          if (disposed || currentRender !== renderRevision) cleanup?.();
          else legalEditorCleanup = cleanup;
        })().catch(error => {
          if (!disposed && currentRender === renderRevision) App.toast(error.message, true);
        });
      } else if (slot === "systemPages") {
        content.append(el("p", App.t("system_studio.help"), "text-gray-600"));
        const selector = el("select", "", "form-select");
        selector.dataset.systemPageSelect = "1";
        for (const key of Object.keys(draft.systemPages)) {
          const option = el("option", App.t(["system_studio", key].join(".")));
          option.value = key;
          option.selected = key === systemSelection;
          selector.append(option);
        }
        selector.onchange = () => {
          systemSelection = selector.value;
          render();
        };
        field(App.t("system_studio.page"), selector);
        const pageKey = systemSelection;
        draft.systemPages[pageKey] = {
          mode: "safe",
          html: "{{authContent}}",
          css: "",
          js: "",
          ...draft.systemPages[pageKey]
        };
        // Save/undo replaces the draft object; callbacks must use the current page.
        const item = () => draft.systemPages[pageKey];
        field(
          App.t("frontend.layout_editor.enable_custom_content"),
          input(item().enabled, value => (item().enabled = value), "checkbox")
        );
        field(
          App.t("system_studio.accent"),
          input(item().accent, value => (item().accent = value), "color")
        );
        const layout = el("select", "", "form-select");
        for (const value of ["split", "center"]) {
          const option = el("option", App.t(["system_studio", value].join(".")));
          option.value = value;
          option.selected = item().layout === value;
          layout.append(option);
        }
        layout.disabled = !allowed("layout.write");
        layout.onchange = () => {
          item().layout = layout.value;
          changed();
        };
        field(App.t("system_studio.layout"), layout);
        for (const lang of ["vi", "en"]) {
          const group = el("fieldset", "", "border rounded p-5 mb-5");
          group.append(el("legend", lang.toUpperCase(), "fs-5 fw-bold float-none w-auto px-2"));
          for (const key of ["title", "description", "content"]) {
            const control =
              key === "title"
                ? input(item()[key][lang], value => (item()[key][lang] = value))
                : el("textarea", "", "form-control");
            if (key !== "title") {
              control.rows = key === "content" ? 6 : 3;
              control.value = item()[key][lang];
              control.disabled = !allowed("layout.write");
              control.oninput = () => {
                item()[key][lang] = control.value;
                changed();
              };
            }
            control.dataset.systemField = key + ":" + lang;
            field(App.t(["system_studio", key].join(".")), control, group);
          }
          content.append(group);
        }
        const deep = el("fieldset", "", "border rounded p-5 mb-5");
        deep.dataset.systemDeepEditor = "1";
        deep.append(el("legend", App.t("system_studio.deep_title"), "fs-5 fw-bold float-none w-auto px-2"));
        deep.append(el("p", App.t("system_studio.deep_help"), "text-gray-600"));
        const fullMode = input(
          item().mode === "full",
          value => {
            item().mode = value ? "full" : "safe";
          },
          "checkbox"
        );
        fullMode.dataset.systemFullMode = "1";
        fullMode.disabled = !allowed("layout.code") || !allowed("layout.write");
        field(App.t("system_studio.deep_enable"), fullMode, deep);
        for (const type of ["html", "css", "js"]) {
          const editor = el("textarea", "", "form-control font-monospace fs-7");
          editor.rows = type === "html" ? 14 : 9;
          editor.spellcheck = false;
          editor.value = item()[type];
          editor.dataset.systemCode = type;
          editor.readOnly = !allowed("layout.code") || !allowed("layout.write");
          editor.oninput = () => {
            item()[type] = editor.value;
            changed();
          };
          field(App.t(["system_studio", "code_" + type].join(".")), editor, deep);
          if (allowed("layout.code") && allowed("layout.write")) {
            deep.append(
              button(App.t("system_studio.format_check"), async () => {
                const formatted = await request("/format", { type, code: editor.value });
                item()[type] = formatted.code;
                editor.value = formatted.code;
                changed();
                App.toast(App.t("system_studio.syntax_ok"));
              })
            );
          }
        }
        content.append(deep);
        if (allowed("layout.code"))
          content.append(
            button(App.t("system_studio.script_preview"), async () => {
              if (!(await App.confirm(App.t("system_studio.script_preview_confirm")))) return;
              runScripts.checked = true;
              await showPreview(false, false);
            })
          );
        content.append(button(App.t("frontend.layout_editor.appearance_preview"), () => showPreview(false, true)));
      } else if (slot === "errorPages") {
        const mount = el("div");
        content.append(el("p", App.t("system_studio.errors_help"), "text-gray-600"), mount);
        Promise.resolve()
          .then(async () => {
            if (!window.renderErrorPageManager) {
              await new Promise((resolve, reject) => {
                const script = document.createElement("script");
                script.src =
                  "/api/admin/assets/js/admin/error-pages.js?v=" +
                  encodeURIComponent(
                    document.querySelector('script[src*="/js/scripts.js?v="]')?.src.split("?v=")[1] || "dev"
                  );
                script.onload = resolve;
                script.onerror = reject;
                document.head.append(script);
              });
            }
            if (disposed || currentRender !== renderRevision) return;
            const cleanup = await window.renderErrorPageManager(mount, {
              App,
              vi,
              hasGrant: allowed,
              studioTools: true,
              request: async (url, options) => (await App.request(url, options)).data,
              alive: () => !disposed && currentRender === renderRevision
            });
            if (disposed || currentRender !== renderRevision) cleanup?.();
            else errorManagerCleanup = cleanup;
          })
          .catch(error => {
            if (!disposed && currentRender === renderRevision) App.toast(error.message, true);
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
      } else if (slot === "pages") {
        content.append(
          button(App.t("frontend.layout_editor.add_page"), async () => {
            const slug = await App.prompt(App.t("frontend.layout_editor.path_p_page_name"), "");
            if (!slug) return;
            if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || draft.pages.some(p => p.slug === slug))
              throw new Error(App.t("frontend.layout_editor.invalid_or_duplicate_page_name"));
            draft.pages.push({
              slug,
              title: slug,
              description: "",
              enabled: true,
              mode: allowed("layout.code") ? "full" : "safe",
              html:
                '<section class="card"><div class="card-body"><h1>' +
                slug +
                "</h1><p>" +
                App.escapeHtml(App.t("frontend.layout_editor.page_content")) +
                "</p></div></section>",
              visibility: "public"
            });
            changed();
            slot = "page:" + slug;
            render();
          })
        );
        for (const { slug: pageSlug, title } of draft.pages) {
          const row = el("div", "", "d-flex justify-content-between border-bottom py-4 gap-4");
          row.append(el("span", title + " · /p/" + pageSlug));
          row.append(
            App.actionMenu(
              [
                {
                  label: App.t("admin.edit"),
                  action: () => {
                    slot = "page:" + pageSlug;
                    render();
                  }
                },
                {
                  label: App.t("frontend.layout_editor.duplicate"),
                  action: () =>
                    run(async () => {
                      const slug = await App.prompt(App.t("frontend.layout_editor.new_page_name"), pageSlug + "-copy");
                      if (!slug) return;
                      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || draft.pages.some(p => p.slug === slug))
                        throw new Error(App.t("frontend.layout_editor.invalid_or_duplicate_page_name"));
                      const current = draft.pages.find(p => p.slug === pageSlug);
                      draft.pages.push({ ...structuredClone(current), slug });
                      changed();
                      render();
                    })
                },
                { divider: true },
                {
                  label: App.t("frontend.layout_editor.remove_from_draft"),
                  danger: true,
                  action: () =>
                    run(async () => {
                      if (!(await App.confirm(App.t("frontend.layout_editor.remove_this_page_from_the_draft")))) return;
                      draft.pages = draft.pages.filter(p => p.slug !== pageSlug);
                      changed();
                      render();
                    })
                }
              ],
              { label: App.t("login_security.actions") }
            )
          );
          content.append(row);
        }
      } else if (slot === "navigation") {
        content.append(
          button(App.t("frontend.layout_editor.add_menu_item"), () => {
            draft.navigation.push({ label: App.t("frontend.layout_editor.menu"), href: "/", newTab: false });
            changed();
            render();
          })
        );
        draft.navigation.forEach((_, index) => {
          // Moving or removing a row renders the list again. Saving preserves the order.
          const item = () => draft.navigation[index];
          const row = el("div", "", "border rounded p-4 my-4");
          field(
            App.t("frontend.layout_editor.label"),
            input(item().label, value => (item().label = value)),
            row
          );
          field(
            App.t("frontend.layout_editor.link"),
            input(item().href, value => (item().href = value)),
            row
          );
          field(
            App.t("frontend.layout_editor.open_new_tab"),
            input(item().newTab, value => (item().newTab = value), "checkbox"),
            row
          );
          row.append(
            App.actionMenu(
              [
                {
                  label: App.t("frontend.layout_editor.move_up"),
                  action: () => {
                    if (index) {
                      [draft.navigation[index - 1], draft.navigation[index]] = [item(), draft.navigation[index - 1]];
                      changed();
                      render();
                    }
                  }
                },
                {
                  label: App.t("frontend.layout_editor.move_down"),
                  action: () => {
                    if (index + 1 < draft.navigation.length) {
                      [draft.navigation[index + 1], draft.navigation[index]] = [item(), draft.navigation[index + 1]];
                      changed();
                      render();
                    }
                  }
                },
                { divider: true },
                {
                  label: App.t("passkey.remove"),
                  danger: true,
                  action: () => {
                    draft.navigation.splice(index, 1);
                    changed();
                    render();
                  }
                }
              ],
              { label: App.t("login_security.actions") }
            )
          );
          content.append(row);
        });
      } else if (slot === "assets") {
        const chooser = el("div", "", "mb-4");
        const file = el("input", "", "form-control");
        file.type = "file";
        file.setAttribute("aria-label", App.t("frontend.layout_editor.upload_images_fonts_videos_or_files"));
        if (!allowed("layout.code")) file.accept = ".png,.jpg,.jpeg,.gif,.webp,.avif,.ico";
        file.disabled = !allowed("layout.write");
        chooser.append(file);
        field(App.t("frontend.layout_editor.upload_images_fonts_videos_or_files"), chooser);
        uploadSelection = App.media.upload(chooser, {
          input: file,
          maxFiles: App.adminEditorUnlimited ? 0 : 5,
          maxBytes: App.adminEditorUnlimited ? 0 : 10 * 1024 * 1024
        });
        const selection = uploadSelection;
        const uploadButton = button(App.t("frontend.layout_editor.upload"), async () => {
          if (!allowed("layout.write") || disposed) return;
          uploadButton.setAttribute("data-kt-indicator", "on");
          uploadButton.setAttribute("aria-busy", "true");
          try {
            let failures = 0;
            for (const f of selection.files()) {
              try {
                selection.progress(f, 0, App.t("ui_media.uploading"));
                if (disposed || currentRender !== renderRevision) return;
                const base64 = await new Promise((resolve, reject) => {
                  const reader = new FileReader();
                  const abort = () => {
                    reader.abort();
                    reject(new DOMException("Aborted", "AbortError"));
                  };
                  reads.signal.addEventListener("abort", abort, { once: true });
                  const release = () => reads.signal.removeEventListener("abort", abort);
                  reader.onload = () => {
                    release();
                    resolve(String(reader.result).split(",")[1]);
                  };
                  reader.onerror = () => {
                    release();
                    reject(new Error(App.t("ui_media.read_failed")));
                  };
                  reader.readAsDataURL(f);
                });
                if (disposed || currentRender !== renderRevision) return;
                const result = (
                  await App.request("/api/admin/site-assets", { method: "POST", body: { name: f.name, base64 } })
                ).data;
                if (disposed || currentRender !== renderRevision) return;
                selection.remove(f);
                App.toast(result.url);
              } catch (error) {
                if (error.name === "AbortError" || disposed || currentRender !== renderRevision) return;
                failures++;
                selection.progress(f, 0, error.message);
              }
            }
            if (failures) App.toast(App.t("nc.upload_partial", { count: failures }), true);
            else if (!disposed && currentRender === renderRevision) render();
          } finally {
            uploadButton.removeAttribute("data-kt-indicator");
            uploadButton.removeAttribute("aria-busy");
          }
        });
        uploadButton.dataset.ui5Upload = "1";
        uploadButton.textContent = "";
        const uploadLabel = el("span", App.t("frontend.layout_editor.upload"), "indicator-label");
        const uploadProgress = el("span", App.t("ui_media.uploading"), "indicator-progress");
        uploadProgress.append(el("span", "", "spinner-border spinner-border-sm align-middle ms-2"));
        uploadButton.append(uploadLabel, uploadProgress);
        uploadButton.disabled = !allowed("layout.write");
        content.append(uploadButton);
        selection.bindAction(uploadButton, { label: App.t("nc.upload_all") });
        if (allowed("trash.read")) {
          const trashHost = el("details", "", "border rounded p-3 mt-4");
          trashHost.append(el("summary", App.t("frontend.trash.media_trash"), "fw-semibold cursor-pointer"));
          const trashBody = el("div", "", "mt-3");
          const previewStatus = el("p", "", "text-muted small text-break");
          const previewButton = el("button", App.t("frontend.trash.retention_preview"), "btn btn-sm btn-light-primary");
          previewButton.type = "button";
          previewButton.dataset.mediaRetentionPreview = "";
          previewStatus.dataset.mediaRetentionResult = "";
          previewButton.onclick = () =>
            run(async () => {
              previewButton.disabled = true;
              try {
                const { data } = await App.request("/api/admin/site-assets/trash-retention");
                if (disposed || currentRender !== renderRevision) return;
                previewStatus.textContent =
                  App.t("frontend.trash.retention_preview_result", {
                    mode: data.mode,
                    days: data.days,
                    scanned: data.scanned,
                    eligible: data.ageEligible,
                    pending: data.pendingManual
                  }) +
                  (!data.valid || !data.supported || data.truncated || !data.scopeMatches
                    ? " · " + App.t("frontend.trash.retention_preview_blocked")
                    : "") +
                  (data.scope ? " · Scope: " + data.scope : "");
              } finally {
                previewButton.disabled = false;
              }
            });
          trashHost.append(
            el("p", App.t("frontend.trash.media_note"), "text-muted fs-7"),
            previewButton,
            previewStatus,
            trashBody
          );
          trashHost.addEventListener("toggle", () => {
            if (!trashHost.open) return;
            void run(async () => {
              const result = await App.request("/api/admin/site-assets/trash");
              if (disposed || currentRender !== renderRevision) return;
              trashBody.replaceChildren();
              for (const item of result.data) {
                const row = el(
                  "div",
                  "",
                  "d-flex flex-wrap gap-2 align-items-center justify-content-between border-bottom py-2"
                );
                row.append(el("span", item.name + " · " + App.formatDateTime(item.deletedAt), "text-break"));
                if (item.state && ["archiving", "restoring", "purging"].includes(item.state))
                  row.append(el("span", App.t("frontend.trash.media_pending"), "text-warning fs-7"));
                if (item.restorable && allowed("trash.write") && allowed("layout.write")) {
                  const restore = el("button", App.t("admin.restore"), "btn btn-sm btn-light-primary");
                  restore.type = "button";
                  restore.onclick = () =>
                    run(async () => {
                      if (
                        !(await App.confirm(App.t("frontend.trash.media_restore"))) ||
                        !(await App.ensureRecentAuth()) ||
                        disposed ||
                        currentRender !== renderRevision
                      )
                        return;
                      await App.request("/api/admin/site-assets/trash/" + encodeURIComponent(item.id) + "/restore", {
                        method: "POST",
                        body: {}
                      });
                      render();
                    });
                  row.append(restore);
                }
                if (item.purgeAllowed && allowed("trash.write") && allowed("layout.write")) {
                  const purge = el("button", App.t("frontend.trash.delete_forever"), "btn btn-sm btn-light-danger");
                  purge.type = "button";
                  purge.onclick = () =>
                    run(async () => {
                      if (
                        !(await App.confirm(
                          App.t("frontend.trash.delete_forever_this_cannot_be_undone") + "\n" + item.name
                        )) ||
                        !(await App.ensureRecentAuth()) ||
                        disposed ||
                        currentRender !== renderRevision
                      )
                        return;
                      purge.disabled = true;
                      try {
                        await App.request("/api/admin/site-assets/trash/" + encodeURIComponent(item.id) + "/purge", {
                          method: "POST",
                          body: { confirm: "PURGE " + item.id }
                        });
                        render();
                      } finally {
                        purge.disabled = false;
                      }
                    });
                  row.append(purge);
                }
                trashBody.append(row);
              }
              if (!trashBody.childElementCount)
                trashBody.append(
                  el("p", App.t("frontend.trash.trash_is_empty_or_you_have_no_resource_access"), "text-muted")
                );
            });
          });
          content.append(trashHost);
        }
        App.request("/api/admin/site-assets")
          .then(result => {
            if (slot !== "assets" || disposed || currentRender !== renderRevision) return;
            for (const item of result.data) {
              const row = el("div", "", "d-flex justify-content-between align-items-center border-bottom py-3 gap-3");
              row.append(el("code", item.url));
              row.append(
                App.actionMenu(
                  [
                    {
                      label: App.t("frontend.layout_editor.copy_url"),
                      action: () =>
                        run(async () => {
                          await App.copyText(item.url, { isActive: () => !disposed && host.isConnected });
                        })
                    },
                    { label: App.t("frontend.core_platform.open"), href: item.url, target: "_blank" },
                    { divider: true },
                    {
                      label: App.t("frontend.trash.media_move"),
                      danger: true,
                      action: () =>
                        run(async () => {
                          if (
                            !allowed("trash.write") ||
                            !allowed("layout.write") ||
                            !(await App.confirm(App.t("frontend.trash.media_confirm"))) ||
                            !(await App.ensureRecentAuth()) ||
                            disposed ||
                            currentRender !== renderRevision
                          )
                            return;
                          await App.request("/api/admin/site-assets/" + encodeURIComponent(item.name), {
                            method: "DELETE"
                          });
                          render();
                        })
                    }
                  ],
                  { label: App.t("login_security.actions") }
                )
              );
              content.append(row);
            }
          })
          .catch(error => {
            if (!disposed && currentRender === renderRevision) App.toast(error.message, true);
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
