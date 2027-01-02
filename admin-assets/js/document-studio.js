"use strict";
(() => {
  const el = (tag, text = "", cls = "") => {
    const n = document.createElement(tag);
    n.textContent = text;
    n.className = cls;
    return n;
  };
  window.renderDocumentStudio = async (host, { section = "email", hasGrant, request }) => {
    host.dataset.studioDocument = section;
    let stopped = false,
      state,
      id,
      language = App.i18n?.language || (document.documentElement.lang === "en" ? "en" : "vi"),
      dirty = false,
      busy = false,
      generation = 0,
      tools = null;
    const locales = new Map([
      ["vi", App.t("frontend.error_page_manager.vietnamese")],
      ["en", "English"]
    ]);
    for (const { code, name } of App.i18n?.languages || []) locales.set(code, name);
    if (!locales.has(language)) language = "vi";
    const t = key => App.t(`nc.` + key),
      selector = el("select", "", "form-select mb-5"),
      status = el("div", "", "text-muted mb-4"),
      form = el("form", "", "studio-document-form"),
      fields = el("div", "", "studio-document-fields"),
      actions = el("div", "", "d-flex flex-wrap gap-3 mt-5"),
      history = el("div", "", "mt-5");
    const read = new AbortController(),
      selected = [];
    selector.dataset.control = "select2";
    const kinds =
      section === "email"
        ? [
            "email:layout",
            "email:welcome",
            "email:verification",
            "email:reset",
            "email:login_alert",
            "email:login_approval",
            "email:smtp_test",
            "email:critical"
          ]
        : ["http:layout"];
    for (const item of kinds) {
      const o = el(
        "option",
        item.endsWith(":layout") ? t("studio_common_layout") : App.t(`nc.studio_kind_` + item.slice(6))
      );
      o.value = item;
      selector.append(o);
    }
    const source = el("textarea", "", "form-control font-monospace mb-4"),
      css = el("textarea", "", "form-control font-monospace mb-4"),
      subject = el("input", "", "form-control mb-4"),
      text = el("textarea", "", "form-control mb-4"),
      mode = el("select", "", "form-select mb-4"),
      layout = el("select", "", "form-select mb-4"),
      langs = el("nav", "", "nav nav-tabs gap-3 mb-5");
    source.rows = 20;
    source.spellcheck = false;
    css.rows = 7;
    css.spellcheck = false;
    text.rows = 5;
    mode.dataset.control = layout.dataset.control = "select2";
    for (const [value, label] of [
      ["text", "studio_default"],
      ["full", "studio_full"]
    ]) {
      const o = el("option", t(label));
      o.value = value;
      mode.append(o);
    }
    for (const value of ["common", "standalone"]) {
      const o = el("option", t("studio_layout_" + value));
      o.value = value;
      layout.append(o);
    }
    const frame = el("iframe", "", "w-100 border rounded mt-5 bg-white");
    frame.title = t("studio_preview");
    frame.setAttribute("sandbox", "");
    frame.style.height = "600px";
    frame.classList.remove("w-100");
    frame.style.width = "390px";
    frame.hidden = true;
    const previewBox = el("div", "", "overflow-auto w-100 mt-5");
    previewBox.append(frame);
    previewBox.hidden = true;
    const writable = () => hasGrant((section === "email" ? "email" : "settings") + ".write");
    const publicationNote = el("input", "", "form-control mt-4");
    publicationNote.maxLength = 160;
    publicationNote.placeholder = t("studio_note");
    publicationNote.setAttribute("aria-label", t("studio_note"));
    publicationNote.disabled = !writable();
    const live = () => !stopped && host.isConnected;
    const refreshSourceMeters = () => {
      sourceMeter?.refresh();
      cssMeter?.refresh();
    };
    const summary = el("div", "", "website-studio-context");
    function showContext() {
      summary.textContent = [
        selector.selectedOptions[0]?.textContent,
        language.toUpperCase(),
        App.t("website_admin.draft") + " #" + state.revision,
        state.published ? App.t("website_admin.public") : App.t("website_admin.default")
      ].join(" · ");
    }
    const refreshStatus = () => {
      status.textContent = [state?.staticSyncPending && t("studio_static_pending"), dirty && t("studio_unsaved")]
        .filter(Boolean)
        .join(" · ");
    };
    const mark = () => {
      refreshSourceMeters();
      dirty = true;
      refreshStatus();
      tools?.pro.record();
    };
    const capture = () => {
      if (!state) return;
      const d = state.draft;
      d.html ||= { vi: "", en: "" };
      if (source.value || ["vi", "en"].includes(language)) d.html[language] = source.value;
      else delete d.html[language];
      d.css = css.value;
      d.mode = id.endsWith(":layout") && mode.value === "text" ? "default" : mode.value;
      d.layout = layout.value;
      if (!id.endsWith(":layout")) {
        d.subjects ||= { vi: d.subject, en: d.subject };
        d.bodies ||= { vi: d.body, en: d.body };
        d.subjects[language] = subject.value;
        d.bodies[language] = text.value;
        d.subject = d.subjects.vi;
        d.body = d.bodies.vi;
      }
    };
    const fill = () => {
      showContext();
      const d = state.draft;
      source.value = d.html?.[language] || "";
      css.value = d.css || "";
      subject.value = d.subjects?.[language] ?? d.subject ?? "";
      text.value = d.bodies?.[language] ?? d.body ?? "";
      refreshSourceMeters();
      mode.value = ["default", "text"].includes(d.mode) ? "text" : "full";
      layout.value = d.layout || "common";
      const common = id.endsWith(":layout");
      for (const control of [subject, text, layout]) {
        control.hidden = common;
        control.closest("[data-studio-doc-field]").hidden = common;
      }
      for (const n of [source, css, mode, layout]) n.disabled = !writable() || !hasGrant("layout.code");
      for (const n of [subject, text]) n.disabled = !writable();
      refreshStatus();
      archiveDraft.hidden =
        section !== "email" || id.endsWith(":layout") || !hasGrant("trash.write") || !writable() || !state.revision;
      history.replaceChildren();
      if (state.draftArchives?.length) {
        history.append(el("h4", App.t("frontend.trash.email_draft_trash"), "fs-5 mb-2"));
        for (const item of state.draftArchives) {
          const row = el("div", "", "d-flex flex-wrap gap-2 align-items-center mb-2");
          row.append(el("span", App.formatDateTime(item.at), "text-muted"));
          for (const [action, label] of [
            ["restore-draft", "admin.restore"],
            ["purge-draft", "frontend.trash.delete_forever"]
          ]) {
            const b = el("button", App.t(label), "btn btn-sm btn-light");
            b.type = "button";
            b.disabled = !writable() || !hasGrant("trash.write") || (item.mode === "full" && !hasGrant("layout.code"));
            b.onclick = () =>
              run(async () => {
                if (
                  dirty ||
                  !(await App.confirm(
                    App.t(
                      action === "restore-draft"
                        ? "frontend.trash.email_draft_restore"
                        : "frontend.trash.email_draft_purge"
                    )
                  )) ||
                  !(await App.ensureRecentAuth())
                )
                  return;
                state = await request("/api/admin/document-templates/" + encodeURIComponent(id) + "/" + action, {
                  method: "POST",
                  body: {
                    revision: state.revision,
                    id: item.id,
                    ...(action === "purge-draft" ? { confirm: "PURGE" } : {})
                  }
                });
                if (live()) {
                  fill();
                  tools?.onRender();
                }
              });
            row.append(b);
          }
          history.append(row);
        }
      }
      for (const item of state.history || []) {
        const b = el(
          "button",
          t("studio_restore") + " · " + App.formatDateTime(item.at) + " · " + (item.note || ""),
          "btn btn-sm btn-light d-block mb-2 text-break"
        );
        b.type = "button";
        b.disabled = !writable();
        b.onclick = () =>
          run(async () => {
            if (!(await App.confirm(t("studio_restore_confirm"))) || !(await App.ensureRecentAuth())) return;
            state = await request("/api/admin/document-templates/" + encodeURIComponent(id) + "/restore", {
              method: "POST",
              body: { revision: state.revision, id: item.id }
            });
            dirty = false;
            fill();
          });
        history.append(b);
      }
      langs.querySelectorAll("[data-language]").forEach(n => {
        n.classList.toggle("active", n.dataset.language === language);
        n.setAttribute("aria-selected", String(n.dataset.language === language));
      });
    };
    const run = async fn => {
      if (busy || !live()) return;
      busy = true;
      form.inert = selector.disabled = true;
      try {
        await fn();
      } catch (e) {
        if (live() && e.name !== "AbortError") App.toast(e.message, true);
      } finally {
        busy = false;
        form.inert = selector.disabled = false;
      }
    };
    for (const [lang, label] of locales) {
      const b = el("button", label, "nav-link");
      b.type = "button";
      b.dataset.language = lang;
      b.setAttribute("role", "tab");
      b.onclick = () =>
        run(async () => {
          await tools?.settled();
          capture();
          language = lang;
          fill();
          tools?.onRender();
        });
      langs.append(b);
    }
    langs.setAttribute("role", "tablist");
    const field = (label, control) => {
      const wrap = el("div", "", "mb-4"),
        l = el("label", t(label), "form-label");
      control.id = "document-studio-" + label;
      l.htmlFor = control.id;
      wrap.dataset.studioDocField = label;
      wrap.append(l, control);
      fields.append(wrap);
    };
    fields.append(langs);
    field("studio_mode", mode);
    field("studio_subject", subject);
    field("studio_text", text);
    field("studio_layout", layout);
    field("studio_html", source);
    field("studio_css", css);
    const sourceMeter = App.editors?.sourceMeter(source, () => state?.sourceLimits?.html),
      cssMeter = App.editors?.sourceMeter(css, () => state?.sourceLimits?.css);
    if (sourceMeter) source.after(sourceMeter.output);
    if (cssMeter) css.after(cssMeter.output);
    fields.append(el("p", t("studio_variables"), "text-muted text-break fs-7"));
    const button = (label, action) => {
      const b = el("button", t(label), "btn btn-light-primary");
      b.type = "button";
      b.onclick = () => run(action);
      actions.append(b);
      return b;
    };
    const renderPreview = async (editor = false) => {
      capture();
      const result = await request("/api/admin/document-templates/" + encodeURIComponent(id) + "/preview", {
        method: "POST",
        body: { draft: state.draft, language, editor }
      });
      return result;
    };
    const previewButton = button("studio_preview", async () => {
      if (tools) {
        await tools.showPreview();
        if (live()) previewBox.scrollIntoView({ block: "start" });
        return;
      }
      const result = await renderPreview();
      if (!live()) return;
      frame.srcdoc = result.html;
      previewBox.hidden = frame.hidden = false;
    });
    const save = async () => {
      await tools?.settled();
      capture();
      state = await request("/api/admin/document-templates/" + encodeURIComponent(id) + "/save", {
        method: "POST",
        body: { revision: state.revision, draft: state.draft }
      });
      dirty = false;
      if (live()) fill();
    };
    const saveButton = button("studio_save", async () => {
      if (await App.ensureRecentAuth()) await save();
    });
    saveButton.disabled = !writable();
    const publish = button("studio_publish", async () => {
      if (!(await App.confirm(t("studio_publish_confirm"))) || !(await App.ensureRecentAuth())) return;
      await tools?.settled();
      if (dirty) await save();
      state = await request("/api/admin/document-templates/" + encodeURIComponent(id) + "/publish", {
        method: "POST",
        body: { revision: state.revision, note: publicationNote.value }
      });
      if (live()) fill();
    });
    publish.disabled = !writable();
    const archiveDraft = el("button", App.t("frontend.trash.email_draft_archive"), "btn btn-light-danger");
    archiveDraft.type = "button";
    archiveDraft.hidden = true;
    archiveDraft.onclick = () =>
      run(async () => {
        await tools?.settled();
        if (dirty) return App.toast(App.t("frontend.trash.email_draft_save_first"), true);
        if (!(await App.confirm(App.t("frontend.trash.email_draft_confirm"))) || !(await App.ensureRecentAuth()))
          return;
        state = await request("/api/admin/document-templates/" + encodeURIComponent(id) + "/archive-draft", {
          method: "POST",
          body: { revision: state.revision }
        });
        if (live()) {
          fill();
          tools?.onRender();
        }
      });
    actions.append(archiveDraft);
    if (section === "email" && hasGrant("audit.read")) {
      const auditHistory = el("a", App.t("admin_journal_v2.resource_history"), "btn btn-sm btn-light");
      const sync = () => {
        auditHistory.href =
          "/admin?" +
          new URLSearchParams({
            tab: "audit",
            journalResource: "document-template",
            journalTarget: selector.value
          });
      };
      selector.addEventListener("change", sync);
      selector.addEventListener("select2:select", sync);
      auditHistory.addEventListener("click", sync);
      sync();
      actions.append(auditHistory);
    }
    form.onsubmit = e => e.preventDefault();
    form.addEventListener("keydown", event => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s" || saveButton.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      saveButton.click();
    });
    const bar = el("div", "", "studio-doc-bar");
    const about = el("div", "", "min-w-0 flex-grow-1");
    const commands = el("div", "", "studio-commands");
    status.setAttribute("role", "status");
    about.append(summary, status);
    saveButton.classList.add("btn-sm");
    previewButton.className = "btn btn-sm btn-light";
    publish.className = "btn btn-sm btn-primary";
    commands.append(saveButton, previewButton, publish);
    bar.append(about, commands);
    previewBox.classList.add("studio-live-preview");
    const back = el("button", App.t("studio_pro.back_editor"), "btn btn-sm btn-light-primary mb-2");
    back.type = "button";
    back.onclick = () => {
      previewButton.focus({ preventScroll: true });
      form.scrollIntoView({ block: "start" });
    };
    previewBox.prepend(back);
    form.append(bar, fields, publicationNote, actions, previewBox, history);
    host.replaceChildren(selector, form);
    for (const n of [source, css, subject, text, mode, layout]) n.addEventListener("input", mark);
    async function choose(value) {
      const revision = ++generation;
      const result = await request("/api/admin/document-templates/" + encodeURIComponent(value), {
        signal: read.signal
      });
      if (!live() || revision !== generation) return;
      id = value;
      state = result;
      dirty = false;
      frame.hidden = true;
      previewBox.hidden = true;
      publicationNote.value = "";
      fill();
      await mountTools();
    }
    async function mountTools() {
      tools?.cleanup();
      tools = null;
      if (!window.mountDocumentStudioTools) {
        window.__documentStudioToolsReady ||= new Promise((resolve, reject) => {
          const script = el("script");
          script.src = "/api/admin/assets/js/document-studio-tools.js";
          script.onload = resolve;
          script.onerror = () => {
            window.__documentStudioToolsReady = null;
            reject(new Error(t("operations_loading")));
          };
          document.head.append(script);
        });
        await window.__documentStudioToolsReady;
      }
      if (!live()) return;
      const isCommon = id.endsWith(":layout");
      tools = await window.mountDocumentStudioTools({
        host,
        content: fields,
        source,
        css,
        frame,
        preview: previewBox,
        live,
        canWrite: writable,
        canCode: () => writable() && hasGrant("layout.code"),
        canUploadAsset: () => hasGrant("layout.write"),
        getDraft: () => state.draft,
        getState: () => state,
        setDraft: value => {
          state.draft = structuredClone(value);
          dirty = true;
        },
        capture,
        fill,
        changed: mark,
        dirty: () => dirty,
        resource: () => id,
        isHtml: () => mode.value === "full",
        renderPreview,
        variables: isCommon
          ? ["appName", "body", "year", "title", "description", "language"]
          : [
              "appName",
              "name",
              "subject",
              "link",
              "expiry",
              "time",
              "message",
              "ip",
              "userAgent",
              "year",
              ...(id === "email:login_approval" ? ["code"] : [])
            ],
        blocks: isCommon
          ? [
              ["cta", "<header><h1>{{appName}}</h1></header>", t("studio_block_header")],
              ["stats", "<footer>© {{year}} {{appName}}</footer>", t("studio_block_signature")]
            ]
          : undefined,
        importDraft: async value =>
          (
            await request("/api/admin/document-templates/" + encodeURIComponent(id) + "/import-preview", {
              method: "POST",
              body: value
            })
          ).draft,
        test:
          section === "email"
            ? to =>
                request("/api/admin/document-templates/" + encodeURIComponent(id) + "/send-test", {
                  method: "POST",
                  body: { to, draft: state.draft, language }
                })
            : null
      });
    }
    selector.onchange = () =>
      run(async () => {
        if ((dirty || tools?.pro.isDirty()) && !(await App.confirm(t("studio_discard_confirm")))) {
          selector.value = id;
          return;
        }
        await choose(selector.value);
      });
    await choose(kinds[0]);
    App.ui?.mount?.(host);
    mode.addEventListener("change", () => {
      capture();
      if (mode.value === "full" && !id.endsWith(":layout")) {
        for (const lang of new Set(["vi", "en", language, ...Object.keys(state.draft.bodies || {})]))
          if (!state.draft.html[lang]?.trim())
            state.draft.html[lang] =
              "<main><h1>{{subject}}</h1><p>" +
              App.escapeHtml(state.draft.bodies?.[lang] || state.draft.body || "").replace(/\n/g, "<br>") +
              "</p></main>";
        source.value = state.draft.html[language];
        mark();
      }
      tools?.onRender();
    });
    const cleanup = () => {
      stopped = true;
      tools?.cleanup();
      App.ui?.unmount?.(host);
      generation++;
      read.abort();
      frame.srcdoc = "";
      for (const fn of selected) fn();
    };
    cleanup.isDirty = () => dirty || tools?.pro.isDirty();
    return cleanup;
  };
  window.renderStudioHub = async (host, ctx) => {
    let cleanup,
      stopped = false,
      generation = 0,
      current = "";
    const nav = el("nav", "", "studio-sections"),
      pane = el("div", "", "studio-section-body"),
      t = key => App.t(`nc.` + key);
    const initial = new URLSearchParams(location.search).get("studio") || "website";
    const sections = [
      "website",
      ...(ctx.hasGrant("email.read") ? ["email"] : []),
      ...(ctx.hasGrant("settings.read") ? ["http"] : [])
    ];
    const select = async value => {
      if (stopped || current === value) return;
      if (cleanup?.isDirty?.() && !(await App.confirm(t("studio_discard_confirm")))) return;
      if (stopped || !pane.isConnected) return;
      current = value;
      pane.setAttribute("aria-labelledby", "studio-section-" + value);
      const url = new URL(location.href);
      url.searchParams.set("studio", value);
      window.history.replaceState(window.history.state, "", url);
      const n = ++generation;
      cleanup?.();
      cleanup = null;
      const sectionHost = el("div");
      pane.replaceChildren(sectionHost);
      nav.querySelectorAll("button").forEach(b => {
        b.classList.toggle("active", b.dataset.section === value);
        b.tabIndex = b.dataset.section === value ? 0 : -1;
        b.setAttribute("aria-selected", String(b.dataset.section === value));
      });
      try {
        let next;
        if (value === "website") {
          await ctx.loadScripts([
            "/api/admin/assets/js/layout-studio-pro.js",
            "/api/admin/assets/js/studio-theme.js",
            "/api/admin/assets/js/studio-blocks.js",
            "/api/admin/assets/js/studio-history.js",
            "/api/admin/assets/js/studio-source.js",
            "/api/admin/assets/js/layout-editor.js"
          ]);
          if (stopped || n !== generation || !sectionHost.isConnected) return;
          next = await window.renderLayoutEditor(sectionHost, ctx.vi, ctx.loadScript);
        } else if (value === "email")
          next = await window.renderDocumentStudio(sectionHost, { ...ctx, section: "email" });
        else {
          await ctx.loadScript("/api/admin/assets/js/admin/error-pages.js");
          if (stopped || n !== generation || !sectionHost.isConnected) return;
          const layout = el("div", "", "mb-5"),
            pages = el("div");
          pages.dataset.httpPagesStudio = "1";
          sectionHost.append(layout, pages);
          const a = await window.renderDocumentStudio(layout, { ...ctx, section: "http" });
          if (stopped || n !== generation) {
            a?.();
            return;
          }
          const b = await window.renderErrorPageManager(pages, {
            ...ctx,
            studioTools: true,
            alive: () => !stopped && n === generation && current === "http"
          });
          next = () => {
            a?.();
            b?.();
          };
          next.isDirty = () => a?.isDirty?.() || b?.isDirty?.();
        }
        if (stopped || n !== generation) next?.();
        else cleanup = next;
      } catch (error) {
        if (stopped || n !== generation) return;
        current = "";
        throw error;
      }
    };
    nav.setAttribute("role", "tablist");
    nav.setAttribute("aria-label", App.t("frontend.layout_editor.website_studio"));
    pane.id = "studio-section-body";
    pane.setAttribute("role", "tabpanel");
    nav.onkeydown = event => {
      if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const position = sections.indexOf(event.target.dataset.section);
      const index =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? sections.length - 1
            : (position + (event.key === "ArrowRight" ? 1 : -1) + sections.length) % sections.length;
      select(sections[index])
        .then(() => {
          if (!stopped) nav.querySelector("[aria-selected=true]")?.focus();
        })
        .catch(e => App.toast(e.message, true));
    };
    for (const value of sections) {
      const b = el("button", t("studio_section_" + value), "btn btn-sm");
      const icon = el(
        "i",
        "",
        "fa-solid fa-" + { website: "globe", email: "envelope", http: "triangle-exclamation" }[value]
      );
      icon.setAttribute("aria-hidden", "true");
      b.prepend(icon);
      b.id = "studio-section-" + value;
      b.setAttribute("aria-controls", pane.id);
      b.type = "button";
      b.dataset.section = value;
      b.setAttribute("role", "tab");
      b.onclick = () => select(value).catch(e => App.toast(e.message, true));
      nav.append(b);
    }
    const release = App.addNavigationGuard?.(
      () => stopped || current === "website" || !cleanup?.isDirty?.() || App.confirm(t("studio_discard_confirm"))
    );
    host.replaceChildren(nav, pane);
    const dispose = () => {
      if (stopped) return;
      stopped = true;
      release?.();
      App.ui?.unmount?.(pane);
      generation++;
      cleanup?.();
    };
    try {
      await select(sections.includes(initial) ? initial : "website");
      return dispose;
    } catch (error) {
      dispose();
      throw error;
    }
  };
})();
