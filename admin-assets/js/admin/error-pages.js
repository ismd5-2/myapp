"use strict";
(() => {
  let fieldId = 0;
  window.renderErrorPageManager = async (host, ctx) => {
    const vi = ctx.vi;
    const App = ctx.App;
    const request = ctx.request;
    const canEdit = ctx.hasGrant("settings.write");
    const canStatic = ctx.hasGrant("system.write"),
      canCode = canEdit && ctx.hasGrant("layout.code");
    let disposed = false,
      dirty = false,
      tools = null,
      pageTable = null;
    const live = () => !disposed && host.isConnected && (!ctx.alive || ctx.alive());
    const el = (tag, text = "", cls = "") => {
      const item = document.createElement(tag);
      if (text != null) item.textContent = String(text);
      item.className = cls;
      return item;
    };
    const btn = (label, action, cls = "btn btn-sm btn-light") => {
      const button = el("button", label, cls);
      button.type = "button";
      button.addEventListener("click", event =>
        Promise.resolve()
          .then(() => action(event))
          .catch(error => {
            if (live()) App.toast(error.message, true);
          })
      );
      return button;
    };
    const codes = [400, 401, 403, "403-defense", 404, 429, 500, 502, 503, 504];
    const names = {
      400: App.t("frontend.error_page_manager.bad_request"),
      401: App.t("frontend.error_page_manager.sign_in_required"),
      403: App.t("frontend.error_page_manager.access_denied"),
      "403-defense": App.t("frontend.error_page_manager.security_defense_center"),
      404: App.t("frontend.error_page_manager.not_found"),
      429: App.t("frontend.error_page_manager.too_many_requests"),
      500: App.t("frontend.error_page_manager.server_error"),
      502: App.t("frontend.error_page_manager.bad_gateway"),
      503: App.t("frontend.error_page_manager.unavailable"),
      504: App.t("frontend.error_page_manager.gateway_timeout")
    };
    let rows = await request("/api/admin/error-pages?summary=1");
    if (!live()) return;
    const w = key => App.t(["website_admin", key].join("."));
    const codeParam = new URLSearchParams(location.search).get("errorCode");
    let selected = codes.find(value => String(value) === codeParam) ?? 404;
    let lang = vi ? "vi" : "en";
    let current = null;
    let busy = false;

    host.replaceChildren();
    const header = el("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3 mb-6");
    const intro = el("div");
    intro.append(
      el("h2", App.t("frontend.error_page_manager.http_error_page_manager"), "fs-2 fw-bold mb-1"),
      el(
        "p",
        App.t("frontend.error_page_manager.edit_safe_content_preview_and_publish_with_revision_history"),
        "text-muted fs-7 mb-0"
      )
    );
    const refresh = btn(
      App.t("frontend.error_page_manager.refresh"),
      async () => {
        try {
          rows = await request("/api/admin/error-pages?summary=1");
          if (!live()) return;
          renderRows();
          await choose(selected);
        } catch (error) {
          App.toast(error.message, true);
        }
      },
      "btn btn-sm btn-light-primary"
    );
    header.append(intro, refresh);
    const grid = el("div", "", "row g-5");
    const left = el("div", "", "col-12 col-xl-4");
    const right = el("div", "", "col-12 col-xl-8");
    grid.append(left, right);
    host.append(header);
    const wn = (key, vars) => App.t(["website_next", key].join("."), vars);
    const warning = el("div", "", "text-danger fw-semibold");
    warning.role = "alert";
    const spike = ({ code }) => {
      if (live()) warning.textContent = "HTTP " + code + " · " + wn("spike");
    };
    if (ctx.hasGrant("analytics.read")) {
      const summary = el("section", "", "website-review mb-5 text-break");
      const stats = el("div", "", "d-flex flex-column gap-2");
      stats.setAttribute("aria-live", "polite");
      const refreshStats = btn(wn("reload"), async () => {
        refreshStats.disabled = true;
        try {
          const data = await request("/api/admin/error-pages/insights");
          if (!live()) return;
          stats.replaceChildren();
          warning.textContent = "";
          if (!data.items.length) stats.textContent = wn(data.enabled ? "noErrors" : "disabled");
          for (const item of data.items)
            stats.append(
              el(
                "div",
                "HTTP " + item._id + " · " + wn("trafficCounts", item) + (item.spike ? " · " + wn("spike") : ""),
                item.spike ? "text-danger fw-bold" : "text-gray-800"
              )
            );
        } finally {
          refreshStats.disabled = false;
        }
      });
      summary.append(
        el("h3", wn("traffic"), "fs-5"),
        el("p", wn("trafficHint"), "text-muted"),
        warning,
        stats,
        refreshStats
      );
      host.append(summary);
    }
    host.append(grid);

    const listCard = el("div", "", "card card-flush border border-gray-200 shadow-sm");
    const listHead = el("div", "", "card-header");
    listHead.append(el("h3", App.t("frontend.error_page_manager.http_statuses"), "card-title fs-5 fw-bold"));
    const listBody = el("div", "", "card-body p-0");
    const responsive = el("div", "", "table-responsive");
    const table = el("table", "", "table align-middle table-row-dashed fs-7 gy-3 mb-0");
    const thead = el("thead", "", "text-gray-500 fw-semibold text-uppercase fs-8");
    const hr = el("tr");
    for (const name of ["HTTP", App.t("frontend.error_page_manager.page"), App.t("frontend.error_page_manager.mode")])
      hr.append(el("th", name, "px-3"));
    thead.append(hr);
    const tbody = el("tbody");
    table.append(thead, tbody);
    responsive.append(table);
    const filter = el("select", "", "form-select form-select-sm");
    filter.setAttribute("aria-label", App.t("frontend.error_page_manager.mode"));
    for (const id of ["all", "pages", "static", "pending"]) filter.add(new Option(w(id), id));
    filter.onchange = renderRows;
    listHead.append(filter);
    listBody.append(responsive);
    listCard.append(listHead, listBody);
    left.append(listCard);

    const editCard = el("section", "", "card card-flush border border-gray-200 shadow-sm mb-5");
    const editHeader = el("div", "", "card-header flex-wrap gap-3");
    const heading = el("h3", "", "card-title fw-bold fs-5");
    const kindBadge = el("span", "", "badge badge-light-primary");
    editHeader.append(heading, kindBadge);
    const form = el("form", "", "card-body p-6");
    const callout = el("div", "", "alert alert-light-warning fs-7 mb-5");
    const toggleWrap = el("label", "", "form-check form-switch form-check-custom form-check-solid mb-5");
    const enabled = document.createElement("input");
    enabled.type = "checkbox";
    enabled.className = "form-check-input";
    enabled.disabled = !canEdit;
    toggleWrap.append(
      enabled,
      el("span", App.t("frontend.error_page_manager.use_customized_content"), "form-check-label fw-semibold ms-3")
    );
    const langs = el("div", "", "nav nav-pills nav-pills-custom mb-5 gap-2");
    const langButtons = {};
    const chooseLang = async value => {
      await tools?.settled();
      saveInputs();
      lang = value;
      iframe.srcdoc = "";
      for (const [key, b] of Object.entries(langButtons)) b.classList.toggle("active", key === lang);
      fillInputs();
      tools?.onRender();
    };
    for (const [key, name] of [
      ["vi", App.t("frontend.error_page_manager.vietnamese")],
      ["en", "English"]
    ]) {
      const b = btn(name, () => chooseLang(key), "btn btn-sm btn-light-primary");
      langButtons[key] = b;
      langs.append(b);
    }
    const controls = el("div", "", "row g-5");
    const field = (title, control, width = "col-12") => {
      const wrap = el("div", "", width);
      const label = el("label", title, "form-label fw-semibold fs-7");
      control.id ||= "error-page-field-" + ++fieldId;
      label.htmlFor = control.id;
      wrap.append(label, control);
      controls.append(wrap);
    };
    const titleInput = el("input", "", "form-control");
    titleInput.type = "text";
    titleInput.maxLength = 120;
    titleInput.required = true;
    titleInput.disabled = !canEdit;
    const descInput = el("textarea", "", "form-control");
    descInput.rows = 4;
    descInput.maxLength = 1000;
    descInput.required = true;
    descInput.disabled = !canEdit;
    const accent = el("input", "", "form-control form-control-color");
    accent.type = "color";
    accent.disabled = !canEdit;
    field(App.t("frontend.error_page_manager.title"), titleInput);
    field(App.t("frontend.error_page_manager.description"), descInput);
    const supportInput = el("textarea", "", "form-control");
    supportInput.maxLength = 1000;
    supportInput.disabled = !canEdit;
    field(App.t("frontend.error_page_manager.support_instructions"), supportInput);
    field(App.t("frontend.error_page_manager.accent_color"), accent, "col-6");
    const deepMode = el("input", "", "form-check-input");
    deepMode.type = "checkbox";
    deepMode.disabled = !canCode;
    const htmlSource = el("textarea", "", "form-control font-monospace");
    htmlSource.rows = 16;
    htmlSource.disabled = !canCode;
    htmlSource.spellcheck = false;
    const cssSource = el("textarea", "", "form-control font-monospace");
    cssSource.rows = 6;
    cssSource.disabled = !canCode;
    const layoutMode = el("select", "", "form-select");
    layoutMode.disabled = !canCode;
    layoutMode.dataset.control = "select2";
    for (const value of ["common", "standalone"]) {
      const o = el("option", App.t(`nc.studio_layout_` + value));
      o.value = value;
      layoutMode.append(o);
    }
    field(App.t("nc.studio_full"), deepMode);
    field(App.t("nc.studio_layout"), layoutMode);
    field(App.t("nc.studio_html"), htmlSource);
    field(App.t("nc.studio_css"), cssSource);
    const htmlMeter = App.editors?.sourceMeter(htmlSource, () => current?.sourceLimits?.html),
      cssMeter = App.editors?.sourceMeter(cssSource, () => current?.sourceLimits?.css);
    if (htmlMeter) htmlSource.after(htmlMeter.output);
    if (cssMeter) cssSource.after(cssMeter.output);
    function refreshSourceMeters() {
      htmlMeter?.refresh();
      cssMeter?.refresh();
    }
    const defenseHint = el("p", App.t("frontend.error_page_manager.defense_html_hint"), "form-text mb-0");
    const hintColumn = el("div", "", "col-12");
    hintColumn.append(defenseHint);
    controls.append(hintColumn);
    const actions = el("div", "", "d-flex flex-wrap align-items-center gap-2 mt-6");
    const save = btn(App.t("frontend.error_page_manager.save_draft"), () => saveDraft(), "btn btn-sm btn-primary");
    const preview = btn(App.t("frontend.error_page_manager.preview"), () => showPreview(), "btn btn-sm btn-light-info");
    const publish = btn(
      App.t("frontend.error_page_manager.publish"),
      () => publishDraft(),
      "btn btn-sm btn-light-success"
    );
    const sync = btn(
      App.t("nc.studio_sync"),
      async () => {
        if (!current?.staticSyncPending || busy || !canEdit || !canStatic || !(await App.ensureRecentAuth())) return;
        busy = true;
        form.inert = true;
        try {
          const result = await request("/api/admin/error-pages/" + selected + "/sync", {
            method: "POST",
            body: { revision: current.revision }
          });
          if (!live()) return;
          current = result;
          rows = rows.map(item => (item.code === selected ? result : item));
          renderRows();
          publicationNote.textContent = result.staticSyncPending
            ? App.t("nc.studio_static_pending")
            : App.t("nc.studio_synced");
          App.toast(publicationNote.textContent);
        } finally {
          busy = false;
          form.inert = false;
          syncStatus();
        }
      },
      "btn btn-sm btn-light-warning"
    );
    actions.append(sync);
    function syncStatus() {
      if (current?.static) {
        const warning = storageWarning(current);
        callout.textContent = warning
          ? warning + ". " + w("static_draft_only")
          : App.t(
              "frontend.error_page_manager.gateway_pages_remain_available_when_node_is_down_publishing_requires_a_configured_shared_static_directory_and_system_write_permission"
            );
      }
      sync.hidden =
        !canEdit || !canStatic || !current?.static || !current.staticSyncPending || !current.staticPublishConfigured;
      sync.disabled = busy || sync.hidden;
    }
    const publicationReason = el("input", "", "form-control mt-4");
    publicationReason.maxLength = 160;
    publicationReason.placeholder = App.t("nc.studio_note");
    publicationReason.setAttribute("aria-label", App.t("nc.studio_note"));
    publicationReason.disabled = !canEdit;
    const revision = el("span", "", "text-muted ms-auto fs-8");
    actions.append(save, preview, publish, revision);
    const publicationNote = el("div", "", "form-text mt-4");
    const templates = el("div", "", "d-flex flex-wrap gap-2 mb-4");
    const picker = el("select", "", "form-select form-select-sm w-auto mw-100");
    picker.setAttribute("aria-label", wn("template"));
    const colors = { simple: "#435a78", help: "#117264", retryPage: "#784acc" };
    for (const key of Object.keys(colors)) picker.add(new Option(wn(key), key));
    templates.append(
      picker,
      btn(wn("applyTemplate"), async () => {
        const key = picker.value,
          target = formDraft,
          language = lang;
        if (!canEdit || deepMode.checked || !target || !(await App.confirm(wn("replace")))) return;
        if (!live() || deepMode.checked || target !== formDraft || language !== lang) return;
        descInput.value = wn(key + "Text_" + lang);
        if (formDraft.accentByLanguage) accent.value = colors[key];
        saveInputs();
        descInput.dispatchEvent(new Event("input", { bubbles: true }));
        tools?.onRender();
      })
    );
    form.append(callout, toggleWrap, langs, templates, controls, publicationReason, actions, publicationNote);
    form.addEventListener("input", event => {
      if (event.target === publicationReason || event.target === picker) return;
      dirty = true;
      tools?.pro.record();
    });
    deepMode.addEventListener("change", () => {
      saveInputs();
      templates.hidden = !canEdit || deepMode.checked;
      if (deepMode.checked) {
        for (const language of ["vi", "en"])
          if (!formDraft.html[language]?.trim())
            formDraft.html[language] =
              current?.starterHtml?.[language] || "<main><h1>{{code}} · {{title}}</h1><p>{{description}}</p></main>";
        htmlSource.value = formDraft.html[lang];
        refreshSourceMeters();
        dirty = true;
      }
      tools?.onRender();
    });
    form.addEventListener("submit", event => event.preventDefault());
    form.addEventListener("keydown", event => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s" || save.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      save.click();
    });
    editCard.append(editHeader, form);
    right.append(editCard);

    const previewCard = el("section", "", "card card-flush border border-gray-200 shadow-sm mb-5");
    const previewHead = el("div", "", "card-header flex-wrap gap-2");
    previewHead.append(el("h3", App.t("frontend.error_page_manager.responsive_preview"), "card-title fs-5 fw-bold"));
    const sizeControl = el("div", "", "d-flex flex-wrap gap-2");
    const frameHost = el("div", "", "card-body bg-light text-center p-3 overflow-auto");
    const iframe = document.createElement("iframe");
    iframe.title = App.t("frontend.error_page_manager.error_page_preview");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.referrerPolicy = "no-referrer";
    iframe.style.cssText =
      "display:block;border:1px solid var(--bs-gray-300);border-radius:12px;max-width:100%;width:390px;height:540px;margin:auto;background:white";
    frameHost.append(iframe);
    for (const [width, text] of [
      [320, "320 px"],
      [390, App.t("frontend.error_page_manager.mobile")],
      [1280, "1280 px"]
    ])
      sizeControl.append(
        btn(
          text,
          () => {
            iframe.style.width = width + "px";
            iframe.style.maxWidth = width <= 390 ? "100%" : "none";
            iframe.style.height = (width <= 390 ? 540 : 630) + "px";
          },
          "btn btn-light-primary"
        )
      );
    previewHead.append(sizeControl);
    previewCard.append(previewHead, frameHost);
    right.append(previewCard);

    const historyCard = el("section", "", "card card-flush border border-gray-200 shadow-sm mb-5");
    const historyHead = el("div", "", "card-header");
    historyHead.append(el("h3", App.t("frontend.error_page_manager.publication_history"), "card-title fs-5 fw-bold"));
    const historyList = el("div", "", "card-body pt-0");
    historyCard.append(historyHead, historyList);
    right.append(historyCard);

    let formDraft = null;
    function saveInputs() {
      if (!formDraft) return;
      formDraft.title[lang] = titleInput.value;
      formDraft.description[lang] = descInput.value;
      if (formDraft.support) formDraft.support[lang] = supportInput.value;
      if (formDraft.accentByLanguage) formDraft.accentByLanguage[lang] = accent.value;
      else formDraft.accent = accent.value;
      formDraft.enabled = enabled.checked;
      formDraft.mode = deepMode.checked ? "full" : "safe";
      formDraft.html ||= { vi: "", en: "" };
      formDraft.html[lang] = htmlSource.value;
      formDraft.css = cssSource.value;
      formDraft.layout = layoutMode.value;
    }
    function fillInputs() {
      if (!formDraft) return;
      titleInput.value = formDraft.title[lang] || "";
      descInput.value = formDraft.description[lang] || "";
      hintColumn.hidden = selected !== "403-defense" || !canCode;
      supportInput.parentElement.hidden = !formDraft.support;
      supportInput.value = formDraft.support?.[lang] || "";
      accent.value = formDraft.accentByLanguage?.[lang] || formDraft.accent || "#6554f1";
      enabled.checked = formDraft.enabled;
      deepMode.checked = formDraft.mode === "full";
      templates.hidden = !canEdit || deepMode.checked;
      htmlSource.value = formDraft.html?.[lang] || "";
      cssSource.value = formDraft.css || "";
      refreshSourceMeters();
      layoutMode.value = formDraft.layout || "common";
    }
    function storageWarning(item) {
      if (!item?.static || item.staticPublishConfigured !== false) return "";
      return w(item.staticStorageIssue ? "static_" + item.staticStorageIssue : "static_off");
    }
    function renderRows() {
      const items = codes
        .map(code => ({ code, item: rows.find(value => value.code === code) }))
        .filter(({ item }) => {
          if (filter.value === "pending") return item?.staticSyncPending;
          if (filter.value === "static") return item?.static === true;
          if (filter.value === "pages") return item?.static === false;
          return true;
        });
      if (pageTable) {
        void pageTable.setItems(items);
        return;
      }
      pageTable = App.ui.snapshotTable({
        tableId: "admin.error-pages",
        target: tbody,
        items,
        isActive: live,
        searchText: ({ code }) => code + " " + names[code],
        append: (values, { target }) => {
          for (const { code, item } of values) {
            const tr = el("tr");
            if (code === selected) tr.classList.add("table-active");
            const name = btn(
              names[code],
              () => choose(code),
              "btn btn-sm btn-link text-start text-gray-800 fw-semibold text-decoration-none p-0"
            );
            const state = item?.published
              ? App.t("frontend.error_page_manager.published")
              : App.t("frontend.error_page_manager.default");
            tr.append(el("td", String(code).split("-")[0], "px-3 fw-bold"), el("td", "", "px-3"), el("td", "", "px-3"));
            tr.children[1].append(name);
            if (item?.static != null)
              tr.children[1].append(el("small", w(item.static ? "static" : "pages"), "d-block text-muted"));
            tr.children[2].append(
              el("span", state, "badge badge-light-" + (item?.published ? "success" : "secondary"))
            );
            for (const message of [item?.staticSyncPending && w("pending"), storageWarning(item)]) {
              if (message) tr.children[2].append(el("small", message, "d-block text-warning fw-semibold text-break"));
            }
            target.append(tr);
          }
        }
      });
    }
    function renderHistory() {
      historyList.replaceChildren();
      const records = [...(current?.history || [])].reverse();
      if (!records.length)
        return historyList.append(el("p", App.t("frontend.error_page_manager.no_publications_yet"), "text-muted fs-7"));
      for (const item of records) {
        const row = el("div", "", "d-flex justify-content-between align-items-center border-bottom py-3 gap-2");
        const info = el("div");
        info.append(
          el("div", "#" + item.revision + " · " + App.formatDateTime(item.at), "fw-semibold fs-7"),
          el("div", item.note || App.t("frontend.error_page_manager.previous_publication"), "text-muted fs-8")
        );
        const restore = btn(
          App.t("frontend.error_page_manager.restore_to_draft"),
          async () => {
            if (
              !canEdit ||
              !(await App.confirm(App.t("frontend.error_page_manager.restore_this_publication_as_a_draft")))
            )
              return;
            await mutation("restore", { id: item.id });
          },
          "btn btn-sm btn-light-warning"
        );
        restore.disabled = !canEdit;
        row.append(info, restore);
        historyList.append(row);
      }
    }
    async function choose(code) {
      if (busy) return;
      if (current && (dirty || tools?.pro.isDirty()) && !(await App.confirm(App.t("nc.studio_discard_confirm"))))
        return;
      busy = true;
      form.inert = true;
      try {
        const details = await request("/api/admin/error-pages/" + code);
        if (!live()) return;
        selected = code;
        const url = new URL(location.href);
        if (codeParam || code !== 404 || url.searchParams.has("errorCode")) {
          url.searchParams.set("errorCode", String(code));
          window.history.replaceState(window.history.state, "", url);
        }
        dirty = false;
        publicationReason.value = "";
        current = details;
        rows = rows.map(item => (item.code === code ? details : item));
        formDraft = JSON.parse(JSON.stringify(current.draft));
        heading.textContent = "HTTP " + String(code).split("-")[0] + " — " + names[code];
        kindBadge.textContent = current.static
          ? App.t("frontend.error_page_manager.nginx_offline")
          : App.t("frontend.error_page_manager.node_js_template");
        revision.textContent = "Revision " + current.revision;
        if (!current.static)
          callout.textContent = App.t(
            "frontend.error_page_manager.published_changes_apply_to_the_express_error_page_after_cache_refresh_up_to_12_seconds"
          );
        publicationNote.textContent = current.staticSyncPending
          ? App.t(
              "frontend.error_page_manager.static_publication_requires_resynchronization_the_live_nginx_file_may_be_older"
            )
          : App.t(
              "frontend.error_page_manager.disabling_customization_restores_the_built_in_design_and_response_status"
            );
        save.disabled = !canEdit || (details.draft.mode === "full" && !canCode);
        publish.disabled = save.disabled || (current.static && (!canStatic || !current.staticPublishConfigured));
        renderRows();
        lang = vi ? "vi" : "en";
        for (const [key, b] of Object.entries(langButtons)) b.classList.toggle("active", key === lang);
        fillInputs();
        renderHistory();
        iframe.removeAttribute("src");
        iframe.srcdoc = "";
        syncStatus();
        await mountTools();
      } finally {
        busy = false;
        syncStatus();
        form.inert = false;
      }
    }
    async function mountTools() {
      tools?.cleanup();
      tools = null;
      if (!ctx.studioTools) return;
      if (!window.mountDocumentStudioTools) {
        window.__documentStudioToolsReady ||= new Promise((resolve, reject) => {
          const script = el("script");
          script.src = "/api/admin/assets/js/document-studio-tools.js";
          script.onload = resolve;
          script.onerror = reject;
          document.head.append(script);
        });
        await window.__documentStudioToolsReady;
      }
      if (!live()) return;
      tools = await window.mountDocumentStudioTools({
        host,
        content: controls,
        source: htmlSource,
        css: cssSource,
        frame: iframe,
        preview: frameHost,
        live,
        canWrite: () => canEdit,
        canCode: () => canCode,
        canUploadAsset: () => ctx.hasGrant("layout.write"),
        getDraft: () => formDraft,
        getState: () => current,
        setDraft: value => {
          formDraft = structuredClone(value);
          dirty = true;
        },
        capture: saveInputs,
        fill: fillInputs,
        changed: () => {
          dirty = true;
          refreshSourceMeters();
        },
        dirty: () => dirty,
        resource: () => "http:" + selected,
        isHtml: () => deepMode.checked,
        renderPreview,
        variables: ["appName", "title", "description", "code", "language", "year", "requestId"],
        blocks: [
          [
            "cta",
            '<main><h1>{{code}} · {{title}}</h1><p>{{description}}</p><a href="/">' +
              App.escapeHtml(App.t("nc.studio_block_action")) +
              "</a></main>",
            App.t("nc.studio_block_action")
          ],
          ["stats", "<footer>© {{year}} {{appName}}</footer>", App.t("nc.studio_block_signature")]
        ],
        importDraft: async value =>
          (await request("/api/admin/error-pages/" + selected + "/import-preview", { method: "POST", body: value }))
            .draft
      });
    }
    async function renderPreview(editor = false) {
      saveInputs();
      return request("/api/admin/error-pages/" + selected + "/preview", {
        method: "POST",
        body: { draft: formDraft, language: lang, editor }
      });
    }

    async function mutation(action, extra = {}) {
      if (!current || busy || !live()) return false;
      busy = true;
      form.inert = true;
      save.disabled = true;
      publish.disabled = true;
      try {
        if (!(await App.ensureRecentAuth()) || !live()) return false;
        saveInputs();
        const result = await request("/api/admin/error-pages/" + selected + "/" + action, {
          method: "POST",
          body: { revision: current.revision, ...(action === "save" ? { draft: formDraft } : {}), ...extra }
        });
        if (!live()) return false;
        current = result;
        dirty = false;
        formDraft = JSON.parse(JSON.stringify(result.draft));
        rows = rows.map(item => (item.code === selected ? result : item));
        renderRows();
        renderHistory();
        revision.textContent = "Revision " + result.revision;
        fillInputs();
        tools?.onRender();
        publicationNote.textContent = current.staticSyncPending
          ? App.t("nc.studio_static_pending")
          : App.t(
              "frontend.error_page_manager.disabling_customization_restores_the_built_in_design_and_response_status"
            );
        App.toast(
          current.staticSyncPending
            ? App.t("nc.studio_static_pending")
            : App.t("frontend.error_page_manager.updated_successfully"),
          Boolean(current.staticSyncPending)
        );
        return true;
      } catch (error) {
        App.toast(error.message, true);
        // Keep the local draft on conflicts; refresh explicitly after reviewing it.
        return false;
      } finally {
        busy = false;
        form.inert = false;
        syncStatus();
        save.disabled = !canEdit || (deepMode.checked && !canCode);
        publish.disabled = save.disabled || (current?.static && (!canStatic || !current.staticPublishConfigured));
      }
    }
    async function saveDraft() {
      if (busy) return;
      await tools?.settled();
      if (busy || !live()) return;
      saveInputs();
      if (!form.checkValidity()) return form.reportValidity();
      await mutation("save");
    }
    async function showPreview() {
      if (!current || busy) return;
      if (tools && deepMode.checked) return tools.showPreview();
      saveInputs();
      if (!form.checkValidity()) return form.reportValidity();
      busy = true;
      try {
        const result = await request("/api/admin/error-pages/" + selected + "/preview", {
          method: "POST",
          body: { draft: formDraft, language: lang }
        });
        if (!live()) return;
        iframe.removeAttribute("src");
        iframe.srcdoc = result.html;
        iframe.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        busy = false;
      }
    }
    async function publishDraft() {
      if (!current || busy || !canEdit || publish.disabled) return;
      await tools?.settled();
      saveInputs();
      if (!form.checkValidity()) return form.reportValidity();
      const approved = await App.confirm(App.t("frontend.error_page_manager.publish_the_current_draft"));
      if (!approved) return;
      if (dirty && !(await mutation("save"))) return;
      await mutation("publish", {
        note: publicationReason.value || App.t("frontend.error_page_manager.published_from_admin")
      });
    }
    renderRows();
    await choose(selected);
    if (live() && ctx.hasGrant("analytics.read")) App.socket?.on("website:error-spike", spike);
    const cleanup = () => {
      disposed = true;
      App.socket?.off("website:error-spike", spike);
      pageTable?.destroy();
      tools?.cleanup();
      iframe.removeAttribute("src");
      iframe.srcdoc = "";
    };
    cleanup.isDirty = () => dirty || tools?.pro.isDirty();
    if (!ctx.studioTools)
      App.addNavigationGuard?.(() => !live() || !cleanup.isDirty() || App.confirm(App.t("nc.studio_discard_confirm")));
    return cleanup;
  };
})();
