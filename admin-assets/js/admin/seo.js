"use strict";
(() => {
  window.AdminModuleRegistry.define("seo", ctx => {
    const { App, panel, node, button, input, select, field, request: send, hasGrant, note } = ctx;
    const wn = (key, vars) => App.t(["website_next", key].join("."), vars);
    const readController = new AbortController();
    let loadController = null;
    const request = async (url, options = {}) => {
      const read =
        ["GET", "HEAD"].includes(String(options.method || "GET").toUpperCase()) || /\/(preview|validate)$/.test(url);
      const result = await send(
        url,
        read
          ? {
              ...options,
              signal: options.signal ? AbortSignal.any([options.signal, readController.signal]) : readController.signal
            }
          : options
      );
      if (read && disposed) throw new DOMException("View disposed", "AbortError");
      return result;
    };
    const t = (key, vars) => App.t(["seo_manager", key].join("."), vars);
    const w = (key, vars) => App.t(["website_admin", key].join("."), vars);
    let previewPath = "",
      expiresAt = 0,
      expiry,
      lastAudit,
      issuesOnly = false,
      auditTarget = null,
      batchModal;
    const clone = x => JSON.parse(JSON.stringify(x));
    const writer = hasGrant("seo.write");
    let workspaceContent;
    const pagers = new Set();
    const clearTables = () => {
      for (const pager of pagers) pager.destroy();
      pagers.clear();
    };
    let state,
      draft,
      dirty = false,
      busy = false,
      disposed = false,
      token = "",
      active = new URLSearchParams(location.search).get("seoTab") || "overview",
      selected = "/",
      pendingKey = null,
      pendingKind = "",
      remoteRevision = 0,
      loadId = 0,
      draftEpoch = 0;
    const mark = () => {
      draftEpoch++;
      dirty = true;
      token = "";
      expiresAt = 0;
      clearTimeout(expiry);
      pendingKey = null;
      updateStatus();
    };
    const unregisterGuard = App.addNavigationGuard?.(
      () => disposed || !dirty || App.confirm(App.t("profile.discard_changes"))
    );
    let status, publishButton, stale;
    const area = value => {
      const a = node("textarea", "", "form-control form-control-sm font-monospace");
      a.rows = 4;
      a.value = value || "";
      return a;
    };
    function control(host, key, value, set, kind = "text", options = null) {
      const c = options ? select(options, value) : kind === "textarea" ? area(value) : input(value, kind);
      c.dataset.seoField = key;
      c.disabled = !writer;
      const label = t(key === "title" ? "meta_title" : key);
      if (kind === "checkbox") {
        const toggle = node("label", "", "form-check form-switch form-check-custom form-check-solid gap-3 py-2 mb-3");
        c.className = "form-check-input flex-shrink-0";
        c.setAttribute("role", "switch");
        toggle.append(c, node("span", label, "form-check-label fw-semibold"));
        host.append(toggle);
      } else {
        field(host, label, c);
      }
      c.addEventListener(kind === "checkbox" ? "change" : "input", () => {
        if (busy) return;
        set(kind === "checkbox" ? c.checked : c.value);
        mark();
      });
      return c;
    }
    function updateStatus() {
      const outdated = remoteRevision > (state?.revision || 0);
      const expired = expiresAt > 0 && expiresAt <= Date.now();
      if (outdated || expired) token = "";
      if (status) {
        const parts = [t(dirty ? "unsaved" : "revision", { revision: state?.revision || 0 })];
        if (writer && !dirty) {
          if (outdated) parts.push(t("remote_changed"));
          else if (expired) parts.push(w("expired"));
          else if (!token) parts.push(w("need_preview"));
          else {
            parts.push(previewPath);
            if (expiresAt) parts.push(w("until", { time: App.formatDateTime(expiresAt) }));
          }
        }
        status.textContent = parts.join(" · ");
      }
      if (publishButton) publishButton.disabled = !writer || busy || dirty || !token;
      if (stale) stale.classList.toggle("d-none", remoteRevision <= (state?.revision || 0));
    }
    async function load(force = false) {
      if (disposed || !ctx.isActive("seo")) return;
      if (dirty && !force) {
        remoteRevision = Math.max(remoteRevision, (state?.revision || 0) + 1);
        updateStatus();
        return;
      }
      loadController?.abort();
      const controller = new AbortController();
      loadController = controller;
      const epoch = draftEpoch,
        id = ++loadId;
      try {
        const data = await request("/api/admin/seo", { signal: controller.signal });
        if (disposed || id !== loadId || !ctx.isActive("seo")) return;
        if (epoch !== draftEpoch) {
          remoteRevision = Math.max(remoteRevision, data.revision);
          updateStatus();
          return;
        }
        state = data;
        draft = clone(data.draft);
        dirty = false;
        token = "";
        expiresAt = 0;
        clearTimeout(expiry);
        pendingKey = null;
        render();
      } catch (error) {
        if (disposed || controller.signal.aborted || id !== loadId) return;
        let status = panel.querySelector("[data-seo-load-status]");
        if (!status) {
          status = node("div", "", "alert alert-warning d-flex flex-wrap align-items-center gap-3");
          status.dataset.seoLoadStatus = "1";
          status.setAttribute("role", "status");
          panel.prepend(status);
        }
        const retry = button(t("retry"), () => load(force), "btn btn-sm btn-light-primary");
        retry.dataset.seoRetry = "1";
        status.replaceChildren(node("span", error.message, "text-break"), retry);
      }
    }
    async function action(kind, extra = {}) {
      if (!writer || busy || disposed) return;
      busy = true;
      updateStatus();
      const buttons = [panel, batchModal?.content]
        .filter(Boolean)
        .flatMap(host => [...host.querySelectorAll("button:enabled,input:enabled,textarea:enabled,select:enabled")]);
      buttons.forEach(c => (c.disabled = true));
      try {
        if (kind === "publish") {
          if (dirty || !token) return;
          if (!(await App.ensureRecentAuth())) return;
          if (!(await App.confirm(t("confirm_publish")))) return;
          updateStatus();
          if (disposed || !token || dirty) return;
        }
        if (kind === "restore" && !(await App.confirm(t("confirm_restore")))) return;
        if (disposed) return;
        const signature = kind + ":" + JSON.stringify(extra);
        if (pendingKind !== signature) {
          pendingKey = null;
          pendingKind = signature;
        }
        pendingKey ||= crypto.randomUUID();
        const data = await request("/api/admin/seo/" + kind, {
          method: "POST",
          body: {
            revision: state.revision,
            requestId: pendingKey,
            ...(kind === "save" ? { draft } : {}),
            ...(kind === "publish" ? { previewReceipt: token } : {}),
            ...extra
          }
        });
        if (disposed) return;
        state = data;
        draft = clone(data.draft);
        dirty = false;
        token = "";
        expiresAt = 0;
        clearTimeout(expiry);
        pendingKey = null;
        note(t(kind === "publish" ? "published" : kind === "restore" ? "restored" : "saved"));
        render();
      } catch (e) {
        if (kind === "publish" && (e.status === 409 || e.statusCode === 409)) token = "";
        if (!disposed) note(e.message, true);
      } finally {
        busy = false;
        if (!disposed) {
          buttons.forEach(c => {
            if (c.isConnected) c.disabled = !writer;
          });
          updateStatus();
        }
      }
    }
    async function preview(path = selected) {
      if (busy || disposed) return;
      busy = true;
      updateStatus();
      const controls = [...panel.querySelectorAll("input,textarea,select,button")].map(c => [c, c.disabled]);
      controls.forEach(([c]) => (c.disabled = true));
      try {
        const p = await request("/api/admin/seo/preview", {
          method: "POST",
          body: { revision: state.revision, draft, path }
        });
        if (disposed) return;
        token = p.receipt;
        previewPath = path;
        expiresAt = Number(p.expiresAt) || 0;
        clearTimeout(expiry);
        if (expiresAt) expiry = setTimeout(updateStatus, Math.max(0, expiresAt - Date.now() + 1));
        const host = panel.querySelector("[data-seo-preview]");
        host.replaceChildren();
        host.append(
          node("h3", t("search_preview"), "fs-5"),
          node("div", p.metadata.canonical, "text-success text-break fs-7"),
          node("h4", p.metadata.title, "text-primary fs-4 mt-2 text-break"),
          node("p", p.metadata.description, "text-gray-700 text-break")
        );
        const share = node("div", "", "card border p-4 mt-4");
        share.append(
          node("h4", t("share_preview"), "fs-6"),
          node("strong", p.metadata.ogTitle, "text-break"),
          node("p", p.metadata.ogDescription, "text-muted text-break")
        );
        if (p.metadata.image) share.append(node("code", p.metadata.image, "text-break"));
        host.append(share);
        const code = area(p.head);
        code.readOnly = true;
        code.rows = 10;
        code.dataset.seoPreviewHead = "1";
        field(host, t("generated_head"), code);
        if (!p.saved) host.append(node("p", t("save_before_publish"), "form-text"));
        else if (!p.receipt) host.append(node("p", t("page_not_public"), "form-text"));
        note(t("preview_ready"));
        updateStatus();
      } catch (e) {
        if (!disposed) note(e.message, true);
      } finally {
        busy = false;
        if (!disposed)
          controls.forEach(([c, disabled]) => {
            if (c.isConnected) c.disabled = disabled;
          });
        updateStatus();
      }
    }
    function pageDefaults(path) {
      return {
        path,
        title: "",
        description: "",
        keywords: "",
        author: "",
        canonical: "",
        image: "",
        ogTitle: "",
        ogDescription: "",
        ogType: "website",
        index: true,
        follow: true,
        sitemap: true,
        lastmod: "",
        alternates: [],
        schema: null
      };
    }
    function render() {
      if (disposed) return;
      const prior = batchModal;
      batchModal = null;
      prior?.dispose();
      clearTables();
      workspaceContent = node("div");
      panel.replaceChildren(workspaceContent);
      const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-5");
      const title = node("div");
      title.append(node("h2", t("title"), "fs-2 fw-bold mb-1"));
      status = node("span", "", "text-muted fs-7 text-break");
      status.setAttribute("role", "status");
      title.append(status);
      toolbar.append(title);
      const actions = node("div", "", "d-flex flex-wrap gap-2");
      if (writer) {
        const save = button(t("save_draft"), () => action("save"), "btn btn-sm btn-light-primary");
        save.dataset.seoSave = "1";
        actions.append(save);
      }
      const previewAction = button(
        t("preview"),
        () => {
          activate("preview");
          preview();
        },
        "btn btn-sm btn-light-primary"
      );
      previewAction.dataset.seoPreviewAction = "1";
      actions.append(previewAction);
      if (writer) {
        publishButton = button(t("publish"), () => action("publish"), "btn btn-sm btn-primary");
        publishButton.dataset.seoPublish = "1";
        actions.append(publishButton);
      }
      const reload = button(t("reload"), async () => {
        if (!dirty || (await App.confirm(t("confirm_reload")))) await load(true);
      });
      actions.append(reload);
      toolbar.append(actions);
      workspaceContent.append(toolbar);
      stale = node("div", "", "card border-warning p-4 mb-5 d-none");
      stale.append(node("p", t("remote_changed"), "mb-0"));
      workspaceContent.append(stale);
      const nav = node("div", "", "nav nav-pills flex-nowrap overflow-auto gap-2 mb-5");
      nav.setAttribute("role", "tablist");
      nav.setAttribute("aria-label", t("title"));
      const panes = node("div"),
        tabs = {};
      function tab(id) {
        const b = button(t(id), () => activate(id), "nav-link text-nowrap");
        b.dataset.seoTab = id;
        b.id = "seo-tab-" + id;
        b.setAttribute("role", "tab");
        b.setAttribute("aria-controls", "seo-pane-" + id);
        b.setAttribute("aria-selected", "false");
        b.tabIndex = -1;
        nav.append(b);
        const host = node("section", "", "card border border-gray-200 p-5 p-lg-7 d-none");
        host.dataset.seoPane = id;
        host.id = "seo-pane-" + id;
        host.setAttribute("role", "tabpanel");
        host.setAttribute("aria-labelledby", b.id);
        panes.append(host);
        tabs[id] = { button: b, pane: host };
        return host;
      }
      function activate(id) {
        if (!Object.hasOwn(tabs, id)) id = "overview";
        active = id;
        const url = new URL(location.href);
        if (id === "overview") url.searchParams.delete("seoTab");
        else url.searchParams.set("seoTab", id);
        if (url.href !== location.href) window.history.replaceState(window.history.state, "", url);
        Object.entries(tabs).forEach(([k, v]) => {
          const selected = k === id;
          v.button.classList.toggle("active", selected);
          v.button.setAttribute("aria-selected", String(selected));
          v.button.tabIndex = selected ? 0 : -1;
          v.pane.classList.toggle("d-none", !selected);
          if (selected) {
            const item = v.button;
            nav.scrollLeft +=
              item.getBoundingClientRect().left -
              nav.getBoundingClientRect().left -
              (nav.clientWidth - item.offsetWidth) / 2;
          }
        });
      }
      nav.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const button = event.target instanceof Element ? event.target.closest('[role="tab"]') : null;
        if (!button || !nav.contains(button)) return;
        const items = Array.from(nav.querySelectorAll('[role="tab"]'));
        const index = items.indexOf(button);
        if (index < 0) return;
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : (index + (event.key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
        event.preventDefault();
        items[next].focus({ preventScroll: true });
        activate(items[next].dataset.seoTab);
      });
      workspaceContent.append(nav, panes);
      const overview = tab("overview");
      overview.append(
        node("p", t("workflow"), "text-muted"),
        node("p", t("scope_hint"), "text-muted"),
        node("p", t("provider_hint"), "text-muted")
      );
      const overviewEnabled = control(
        overview,
        "enabled",
        draft.enabled,
        v => {
          draft.enabled = v;
          redirectsEnabled.checked = v;
        },
        "checkbox"
      );
      const stats = node("div", "", "row g-4 mb-5");
      for (const [key, value] of [
        ["managed_pages", draft.pages.length],
        ["redirects", draft.redirects.length],
        ["published_revision", state.publishedRevision],
        ["history", state.history.length]
      ]) {
        const box = node("div", "", "col-6 col-lg-3");
        const card = node("div", "", "bg-light rounded p-4 h-100");
        card.append(node("span", t(key), "text-muted fs-7 d-block"), node("strong", String(value), "fs-2"));
        box.append(card);
        stats.append(box);
      }
      overview.append(stats);
      const urls = node("div", "", "d-flex flex-wrap gap-3");
      for (const [label, href] of [
        ["sitemap", "/sitemap.xml"],
        ["robots", "/robots.txt"],
        ["website", "/"]
      ]) {
        const a = node("a", t(label), "btn btn-sm btn-light");
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        urls.append(a);
      }
      overview.append(urls);
      const global = tab("global"),
        g = draft.global;
      for (const k of [
        "siteName",
        "title",
        "titleTemplate",
        "description",
        "keywords",
        "author",
        "image",
        "twitterSite"
      ])
        control(global, k, g[k], v => (g[k] = v), k === "description" ? "textarea" : "text");
      global.append(node("p", t("template_hint"), "form-text"));
      control(global, "twitterCard", g.twitterCard, v => (g.twitterCard = v), "text", [
        "summary",
        "summary_large_image"
      ]);
      control(global, "maxImagePreview", g.maxImagePreview, v => (g.maxImagePreview = v), "text", [
        "none",
        "standard",
        "large"
      ]);
      for (const k of ["index", "follow"]) control(global, k, g[k], v => (g[k] = v), "checkbox");
      const labels = new Map((App.i18n?.languages || []).map(item => [item.code, item.name]));
      for (const lang of new Set(["vi", "en", ...labels.keys(), ...Object.keys(g.locales)])) {
        const box = node("div", "", "border rounded p-4 my-4");
        box.append(node("h3", labels.get(lang) || (["vi", "en"].includes(lang) ? t(lang) : lang), "fs-6"));
        g.locales[lang] ||= {};
        for (const k of ["title", "description"])
          control(
            box,
            k,
            g.locales[lang][k] || "",
            v => (g.locales[lang][k] = v),
            k === "description" ? "textarea" : "text"
          );
        global.append(box);
      }
      const pages = tab("pages");
      const addBar = node("div", "", "d-flex flex-wrap gap-3 mb-5");
      const newPath = input("");
      newPath.placeholder = t("path");
      newPath.dataset.seoNewPath = "1";
      newPath.disabled = !writer;
      if (writer)
        addBar.append(
          newPath,
          button(
            t("add_page"),
            () => {
              const path = newPath.value.trim();
              if (!path || draft.pages.some(p => p.path === path)) {
                note(t("invalid"), true);
                return;
              }
              draft.pages.push(pageDefaults(path));
              selected = path;
              mark();
              render();
            },
            "btn btn-sm btn-primary"
          )
        );
      pages.append(addBar);
      const listing = node("div", "", "table-responsive mt-4"),
        table = node("table", "", "table table-row-dashed align-middle");
      const th = node("thead"),
        tr = node("tr");
      for (const key of ["path", "title", "index", "sitemap", "actions"])
        tr.append(node("th", t(key === "title" ? "meta_title" : key)));
      th.append(tr);
      table.append(th);
      const tbody = node("tbody");
      table.append(tbody);
      listing.append(table);
      pages.append(listing);
      const pageEditor = node("div", "", "border rounded p-5 mt-5");
      pages.append(pageEditor);
      function editPage(p, record = false) {
        selected = p.path;
        pageEditor.replaceChildren();
        pageEditor.append(node("h3", p.path, "fs-5 text-break mb-5"));
        for (const k of [
          "path",
          "title",
          "description",
          "keywords",
          "author",
          "canonical",
          "image",
          "ogTitle",
          "ogDescription",
          "lastmod"
        ])
          control(
            pageEditor,
            k,
            p[k] || "",
            v => {
              p[k] = v;
              if (k === "path") selected = v;
            },
            ["description", "ogDescription"].includes(k) ? "textarea" : "text"
          );
        control(pageEditor, "ogType", p.ogType || "website", v => (p.ogType = v), "text", ["website", "article"]);
        for (const k of ["index", "follow", "sitemap"])
          control(pageEditor, k, p[k] !== false, v => (p[k] = v), "checkbox");
        const alternate = control(
          pageEditor,
          "alternates",
          JSON.stringify(p.alternates || [], null, 2),
          v => {
            try {
              p.alternates = JSON.parse(v);
            } catch {
              p.alternates = v;
            }
          },
          "textarea"
        );
        alternate.rows = 5;
        const sch = control(
          pageEditor,
          "schema_json",
          typeof p.schema === "string" ? p.schema : JSON.stringify(p.schema || null, null, 2),
          v => (p.schema = v),
          "textarea"
        );
        sch.rows = 8;
        pageEditor.append(node("p", t("page_hint"), "form-text"));
        const done = node("button", App.t("frontend.layout_editor.save_draft"), "btn btn-sm btn-primary mt-4");
        done.type = "button";
        done.onclick = () => action("save");
        pageEditor.append(done);
        if (record) {
          const modal = App.editors.open(pageEditor, {
            record: true,
            title: p.path,
            onClose() {
              if (!batchModal || !workspaceContent.isConnected || disposed) return;
              batchModal = null;
              if (auditTarget) {
                activate("tools");
                focusAudit();
              }
            }
          });
          batchModal = modal;
          if (auditTarget) {
            pageEditor.append(button(w("back_audit"), () => modal.dispose(), "btn btn-sm btn-light mt-4 ms-2"));
          }
        }
        pageEditor.querySelector("input")?.focus();
      }
      pagers.add(
        App.ui.snapshotTable({
          tableId: "admin.seo-pages",
          target: tbody,
          items: draft.pages,
          isActive: () => !disposed && ctx.isActive("seo"),
          searchLabel: t("search_pages"),
          searchText: page => page.path + " " + (page.title || ""),
          append: (items, { target }) => {
            for (const p of items) {
              const row = node("tr");
              for (const value of [
                p.path,
                p.title,
                p.index !== false ? t("yes") : t("no"),
                p.sitemap !== false ? t("yes") : t("no")
              ])
                row.append(node("td", value, "text-break"));
              const cell = node("td");
              const entries = [
                { label: t("edit"), action: () => editPage(p, true) },
                {
                  label: t("preview"),
                  action: () => {
                    selected = p.path;
                    activate("preview");
                    preview(p.path);
                  }
                }
              ];
              if (writer)
                entries.push(
                  { divider: true },
                  {
                    label: t("remove"),
                    danger: true,
                    action: async () => {
                      if (await App.confirm(t("confirm_remove"))) {
                        draft.pages = draft.pages.filter(x => x !== p);
                        mark();
                        render();
                      }
                    }
                  }
                );
              cell.append(App.actionMenu(entries, { label: t("actions") }));
              row.append(cell);
              target.append(row);
            }
          }
        })
      );
      const chosen = draft.pages.find(p => p.path === selected) || draft.pages[0];
      if (chosen) editPage(chosen);
      const robots = tab("robots");
      control(robots, "robots_text", draft.robots, v => (draft.robots = v), "textarea").rows = 14;
      robots.append(node("p", t("robots_hint"), "form-text"));
      const redirects = tab("redirects");
      const liveEnabled = state.published?.enabled === true;
      redirects.append(
        node(
          "p",
          t(liveEnabled ? "redirects_live_on" : "redirects_live_off"),
          liveEnabled ? "text-success" : "text-warning"
        ),
        node("p", t("redirect_hint"), "form-text")
      );
      const redirectsEnabled = control(
        redirects,
        "enabled",
        draft.enabled,
        v => {
          draft.enabled = v;
          overviewEnabled.checked = v;
        },
        "checkbox"
      );
      delete redirectsEnabled.dataset.seoField;
      redirectsEnabled.dataset.seoRedirectEnabled = "1";
      const redForm = node("div", "", "row g-3 mb-5");
      const from = input(""),
        to = input(""),
        code = select([301, 302, 307, 308], 301);
      from.dataset.seoRedirectFrom = "1";
      to.dataset.seoRedirectTo = "1";
      code.dataset.seoRedirectStatus = "1";
      for (const [key, c] of [
        ["from", from],
        ["to", to],
        ["status", code]
      ]) {
        const col = node("div", "", "col-md-4");
        c.disabled = !writer;
        field(col, t(key), c);
        redForm.append(col);
      }
      let editRedirect;
      if (writer) {
        let editing = null;
        const saveRedirect = button(
          t("add_redirect"),
          () => {
            const rule = { from: from.value.trim(), to: to.value.trim(), status: Number(code.value) };
            if (
              !/^\/(?!\/)/.test(rule.from) ||
              !/^(?:\/(?!\/)|https?:\/\/)/i.test(rule.to) ||
              rule.from === rule.to ||
              draft.redirects.some(r => r !== editing && r.from === rule.from)
            ) {
              note(t("invalid"), true);
              return;
            }
            if (editing) Object.assign(editing, rule);
            else draft.redirects.push(rule);
            mark();
            render();
          },
          "btn btn-sm btn-primary"
        );
        saveRedirect.dataset.seoRedirectSave = "1";
        const cancelEdit = button(App.t("common.cancel"), () => {
          editing = null;
          from.value = "";
          to.value = "";
          code.value = "301";
          saveRedirect.textContent = t("add_redirect");
          cancelEdit.hidden = true;
        });
        cancelEdit.hidden = true;
        redForm.append(saveRedirect, cancelEdit);
        editRedirect = rule => {
          editing = rule;
          from.value = rule.from;
          to.value = rule.to;
          code.value = String(rule.status);
          saveRedirect.textContent = App.t("common.save");
          cancelEdit.hidden = false;
          from.focus();
        };
      }
      redirects.append(redForm);
      const redList = node("div");
      redirects.append(redList);
      for (const r of draft.redirects) {
        const row = node("div", "", "border-bottom py-3"),
          main = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3"),
          actions = node("div", "", "d-flex flex-wrap gap-2"),
          result = node("div", "", "text-break fs-7 mt-2");
        result.setAttribute("aria-live", "polite");
        result.dataset.seoRedirectResult = "1";
        main.append(node("code", r.from + " → " + r.to + " (" + r.status + ")", "text-break"));
        const checkRedirect = button(t("check_page"), async () => {
          if (checkRedirect.disabled || disposed) return;
          checkRedirect.disabled = true;
          result.textContent = "";
          try {
            const live = await request("/api/admin/seo/check?path=" + encodeURIComponent(r.from));
            if (!result.isConnected) return;
            let matches = false;
            try {
              matches =
                live.status === r.status &&
                typeof live.location === "string" &&
                new URL(live.location, location.origin).href === new URL(r.to, location.origin).href;
            } catch {}
            result.textContent =
              "HTTP " +
              live.status +
              (live.location ? " → " + live.location : "") +
              " · " +
              t(matches ? "pass" : "attention");
            result.classList.toggle("text-success", matches);
            result.classList.toggle("text-warning", !matches);
          } catch (error) {
            if (result.isConnected) {
              result.textContent = error.message;
              result.classList.remove("text-success");
              result.classList.add("text-warning");
            }
          } finally {
            if (checkRedirect.isConnected) checkRedirect.disabled = false;
          }
        });
        checkRedirect.dataset.seoRedirectCheck = "1";
        actions.append(checkRedirect);
        if (writer) {
          const edit = button(t("edit"), () => editRedirect(r));
          edit.dataset.seoRedirectEdit = "1";
          actions.append(
            edit,
            button(t("remove"), async () => {
              if (await App.confirm(t("confirm_remove"))) {
                draft.redirects = draft.redirects.filter(x => x !== r);
                mark();
                render();
              }
            })
          );
        }
        main.append(actions);
        row.append(main, result);
        redList.append(row);
      }
      const verify = tab("verification");
      for (const k of ["google", "bing", "yandex", "pinterest", "googleFile"])
        control(verify, k, draft.verification[k], v => (draft.verification[k] = v));
      verify.append(node("p", t("verification_hint"), "form-text"));
      const providers = node("div", "", "d-flex flex-wrap gap-3");
      for (const [key, url] of [
        ["google_console", "https://search.google.com/search-console"],
        ["bing_console", "https://www.bing.com/webmasters/"]
      ]) {
        const a = node("a", t(key), "btn btn-sm btn-light-primary");
        a.href = url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        providers.append(a);
      }
      verify.append(providers);
      const schema = tab("schema"),
        s = draft.schema;
      control(schema, "schema_type", s.type, v => (s.type = v), "text", [
        "none",
        "Person",
        "Organization",
        "LocalBusiness"
      ]);
      control(schema, "schema_name", s.name, v => (s.name = v));
      control(schema, "schema_logo", s.logo, v => (s.logo = v));
      control(
        schema,
        "same_as",
        (s.sameAs || []).join("\n"),
        v =>
          (s.sameAs = v
            .split(/\r?\n/)
            .map(x => x.trim())
            .filter(Boolean)),
        "textarea"
      );
      schema.append(node("p", t("schema_hint"), "form-text"));
      const previewPane = tab("preview");
      const options = select([...new Set(["/", ...draft.pages.map(p => p.path)])], selected);
      options.dataset.seoPreviewPath = "1";
      options.disabled = false;
      previewPane.append(
        options,
        button(
          t("preview"),
          () => {
            selected = options.value;
            preview(selected);
          },
          "btn btn-sm btn-light-primary mt-3 mb-5"
        )
      );
      const previewHost = node("div");
      previewHost.dataset.seoPreview = "1";
      previewPane.append(previewHost);
      const history = tab("history");
      history.dataset.seoHistory = "1";
      history.append(node("p", t("history_hint"), "form-text"));
      for (const version of state.history) {
        const row = node(
          "div",
          "",
          "d-flex flex-wrap align-items-center justify-content-between border-bottom py-3 gap-3"
        );
        row.dataset.seoVersion = String(version.revision);
        row.append(
          node(
            "div",
            t("revision", { revision: version.revision }) +
              " · " +
              new Date(version.at).toLocaleString(App.lang || "vi") +
              " · " +
              (version.note || "")
          )
        );
        if (writer) row.append(button(t("restore"), () => action("restore", { restoreRevision: version.revision })));
        history.append(row);
      }
      if (!state.history.length) history.append(node("p", t("empty"), "text-muted"));
      const tools = tab("tools");
      tools.append(node("p", t("audit_hint"), "form-text"));
      const toolBar = node("div", "", "d-flex flex-wrap gap-3 mb-4"),
        auditHost = node("div");
      const checkPath = input("/");
      checkPath.dataset.seoCheckPath = "1";
      checkPath.disabled = false;
      toolBar.append(checkPath);
      async function check(kind) {
        if (busy) return;
        busy = true;
        try {
          const result = await request(
            "/api/admin/seo/" + kind + (kind === "check" ? "?path=" + encodeURIComponent(checkPath.value) : "")
          );
          if (disposed) return;
          lastAudit = null;
          auditTarget = null;
          auditHost.replaceChildren();
          if (kind === "check") {
            auditHost.append(node("h3", t("score", { score: result.score }), "fs-4"));
            for (const x of result.checks) {
              const row = node("div", "", "d-flex justify-content-between gap-3 border-bottom py-3");
              row.append(
                node("span", t("check_" + x.code), "fw-semibold"),
                node(
                  "span",
                  (x.pass ? t("pass") : t("attention")) + " · " + String(x.value),
                  "text-break " + (x.pass ? "text-success" : "text-warning")
                )
              );
              auditHost.append(row);
            }
          } else {
            for (const x of result.items)
              auditHost.append(
                node("p", x.path + " · HTTP " + x.status + " · " + (x.valid ? t("pass") : t("attention")), "text-break")
              );
          }
        } catch (e) {
          if (!disposed) note(e.message, true);
        } finally {
          busy = false;
          updateStatus();
        }
      }
      toolBar.append(
        button(t("check_page"), () => check("check"), "btn btn-sm btn-light-primary"),
        button(t("check_crawlers"), () => check("diagnostics"), "btn btn-sm btn-light-primary")
      );
      function focusAudit() {
        const target = [...auditHost.querySelectorAll("[data-audit-path]")].find(
          el => el.dataset.auditPath === auditTarget
        );
        if (target) {
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: "nearest" });
        }
        auditTarget = null;
      }
      const auditPages = async (offset, cached = null) => {
        if (busy && !cached) return;
        if (!cached) busy = true;
        try {
          const result = cached || (await request("/api/admin/seo/audit-pages?offset=" + offset));
          lastAudit = { result, offset };
          if (disposed) return;
          const roadmap = (key, fields) => App.t(["admin_roadmap", key].join("."), fields);
          auditHost.replaceChildren(node("h3", roadmap("seo_batch_title"), "fs-4"));
          auditHost.append(
            node(
              "p",
              roadmap("seo_batch_summary", {
                count: result.rows.length,
                total: result.total,
                date: App.formatDateTime(result.checkedAt)
              }),
              "text-muted"
            )
          );
          if (result.sha) auditHost.append(node("code", result.sha.slice(0, 12), "d-block mb-3"));
          const toggle = input(issuesOnly, "checkbox");
          toggle.className = "form-check-input";
          const filter = node("label", "", "form-check d-flex flex-wrap gap-2 py-3");
          filter.append(toggle, node("span", w("show_issues")));
          toggle.onchange = () => {
            issuesOnly = toggle.checked;
            void auditPages(offset, result);
          };
          auditHost.append(filter);
          const matches = result.rows.filter(row => !issuesOnly || row.checks.length);
          if (!matches.length) auditHost.append(node("p", t("empty")));
          for (const row of matches) {
            const line = node("div", "", "d-flex flex-wrap align-items-center gap-2 border-bottom py-2");
            line.append(node("strong", row.path, "text-break"), node("span", row.status ? "HTTP " + row.status : "—"));
            if (Number.isFinite(row.score))
              line.append(node("span", wn("score") + " · " + row.score + "/100", "badge badge-light-primary"));
            if (row.status === 200) {
              const results = node("div", "", "w-100 text-break");
              const links = button(wn("links"), async () => {
                links.disabled = true;
                try {
                  const rows = await request("/api/admin/seo/links?path=" + encodeURIComponent(row.path));
                  if (disposed || !line.isConnected) return;
                  results.replaceChildren(
                    node("small", wn("linksNote"), "text-muted d-block"),
                    node(
                      "strong",
                      wn("linksResult", {
                        total: rows.length,
                        broken: rows.filter(r => r.state === "broken").length,
                        unknown: rows.filter(r => r.state === "unknown").length
                      })
                    )
                  );
                  for (const link of rows)
                    results.append(
                      node(
                        "div",
                        link.path + " · " + (link.status || "—"),
                        link.state === "broken" ? "text-danger" : "text-muted"
                      )
                    );
                } catch (e) {
                  if (!disposed) note(e.message, true);
                } finally {
                  links.disabled = false;
                }
              });
              line.append(links, results);
            }
            const diagnosis = row.checks.map(code => roadmap("seo_issue_" + code)).join(" · ");
            line.append(node("span", diagnosis || t("pass"), diagnosis ? "text-warning text-break" : "text-success"));
            const page = draft.pages.find(item => item.path === row.path);
            if (page && writer)
              line.append(
                button(
                  t("edit"),
                  () => {
                    auditTarget = row.path;
                    editPage(page, true);
                  },
                  "btn btn-sm btn-light"
                )
              );
            const edit = page && writer ? line.lastElementChild : null;
            if (edit) edit.dataset.auditPath = row.path;
            auditHost.append(line);
          }
          if (offset > 0)
            auditHost.append(
              button(
                roadmap("seo_batch_previous"),
                () => auditPages(Math.max(0, offset - 8)),
                "btn btn-sm btn-light mt-3 me-2"
              )
            );
          if (result.next !== null)
            auditHost.append(
              button(roadmap("seo_batch_next"), () => auditPages(result.next), "btn btn-sm btn-light mt-3")
            );
        } catch (error) {
          if (!disposed) note(error.message, true);
        } finally {
          if (!cached) busy = false;
          if (!disposed) updateStatus();
        }
      };
      const batchAudit = button(
        App.t("admin_roadmap.seo_batch_title"),
        () => auditPages(0),
        "btn btn-sm btn-light-primary"
      );
      batchAudit.dataset.seoBatchAudit = "1";
      toolBar.append(batchAudit);
      const exp = node("a", t("export"), "btn btn-sm btn-light");
      exp.href = "/api/admin/seo/export";
      exp.download = "website-seo.json";
      toolBar.append(exp);
      if (writer) {
        const file = input("", "file");
        file.accept = ".json,application/json";
        file.dataset.seoImport = "1";
        field(tools, t("import"), file);
        file.addEventListener("change", async () => {
          if (busy) return;
          busy = true;
          updateStatus();
          try {
            const f = file.files[0];
            if (!f) return;
            if (!App.adminEditorUnlimited && f.size > 128 * 1024) throw Error(t("too_large"));
            const data = JSON.parse(await f.text());
            if (data.format !== "website-seo-v1" || !data.draft) throw Error(t("invalid"));
            if (disposed) return;
            const normalized = await request("/api/admin/seo/validate", {
              method: "POST",
              body: { draft: data.draft }
            });
            if (disposed) return;
            draft = normalized;
            mark();
            render();
            note(t("imported"));
          } catch (e) {
            if (!disposed) note(e.message, true);
          } finally {
            busy = false;
            updateStatus();
          }
        });
      }
      const releaseAudit = node("div", "", "mt-5");
      toolBar.append(
        button(t("release_audit"), async () => {
          try {
            const report = await request("/api/admin/seo/release-audit");
            if (disposed) return;
            releaseAudit.replaceChildren(node("h3", t("release_audit"), "fs-5"));
            if (!report) {
              releaseAudit.append(node("p", t("release_pending"), "text-muted"));
              return;
            }
            releaseAudit.append(
              node("p", report.sha.slice(0, 12) + " · " + App.formatDateTime(report.checkedAt), "text-muted")
            );
            if (!report.baselineSha) releaseAudit.append(node("p", t("release_baseline"), "text-muted"));
            for (const row of report.rows)
              releaseAudit.append(
                node(
                  "p",
                  row.path + " · HTTP " + row.status + " · " + (row.issues.join(", ") || t("pass")),
                  "text-break"
                )
              );
          } catch (error) {
            if (!disposed) note(error.message, true);
          }
        })
      );
      tools.append(toolBar, auditHost, releaseAudit);
      renderSearchConsole(tab("search_console"));
      if (writer) renderBulk(tab("bulk_edit"));
      nav.classList.add("website-seo-tabs");
      for (const [group, keys] of [
        ["content", ["global", "pages", "bulk_edit"]],
        ["technical", ["robots", "redirects", "verification", "schema"]],
        ["checks", ["tools", "search_console"]],
        ["publication", ["preview", "history"]]
      ]) {
        const section = node("div", "", "website-seo-group");
        section.append(node("span", w(group), "text-muted fs-8 fw-semibold"));
        const links = node("div", "", "d-flex gap-1");
        for (const key of keys) if (tabs[key]) links.append(tabs[key].button);
        section.append(links);
        nav.append(section);
      }
      if (lastAudit) void auditPages(lastAudit.offset, lastAudit.result);
      activate(active);
      if (active === "tools" && auditTarget) focusAudit();
      updateStatus();
    }
    function renderBulk(host) {
      const targets = node("fieldset", "", "border rounded p-3 mb-3");
      targets.append(node("legend", t("bulk_targets"), "fs-6"));
      const checkboxes = [];
      for (const path of new Set(["/", ...draft.pages.map(page => page.path)])) {
        const check = input("", "checkbox");
        check.className = "form-check-input me-2";
        const label = node("label", "", "d-block text-break");
        label.append(check, document.createTextNode(path));
        targets.append(label);
        checkboxes.push([path, check]);
      }
      targets.style.maxHeight = "16rem";
      targets.classList.add("overflow-auto");
      const edits = new Map();
      for (const name of ["title", "description", "canonical", "sitemap"]) {
        const enable = input("", "checkbox");
        enable.className = "form-check-input me-2";
        const label = node("label", "", "d-block");
        label.append(enable, document.createTextNode(t(name === "title" ? "meta_title" : name)));
        const value = name === "sitemap" ? select(["yes", "no"], "yes") : input("");
        if (name === "sitemap") {
          value.options[0].textContent = t("bulk_include");
          value.options[1].textContent = t("bulk_exclude");
        }
        value.setAttribute("aria-label", t(name === "title" ? "meta_title" : name));
        const row = node("div", "", "mb-3");
        row.append(label, value);
        host.append(row);
        edits.set(name, { enable, value });
      }
      host.prepend(targets);
      const redirects = area("");
      redirects.placeholder = "/old,/new,301";
      field(host, t("bulk_redirects"), redirects);
      const result = node("div", "", "mt-4");
      host.append(
        button(t("bulk_preview"), async () => {
          if (busy || disposed) return;
          if (dirty) {
            note(t("bulk_save_first"), true);
            return;
          }
          const changes = Object.fromEntries(
            [...edits]
              .filter(([, row]) => row.enable.checked)
              .map(([key, row]) => [key, key === "sitemap" ? row.value.value === "yes" : row.value.value])
          );
          const pages = checkboxes.filter(([, check]) => check.checked).map(([path]) => ({ path, ...changes }));
          try {
            const rules = redirects.value
              .split(/\r?\n/)
              .filter(line => line.trim())
              .map(line => {
                const values = line.split(",").map(value => value.trim());
                if (values.length < 2 || values.length > 3) throw new Error(t("invalid"));
                return { from: values[0], to: values[1], status: values[2] ? Number(values[2]) : 301 };
              });
            busy = true;
            const reviewed = await request("/api/admin/seo/bulk/preview", {
              method: "POST",
              body: { revision: state.revision, pages, redirects: rules }
            });
            if (disposed || !result.isConnected) return;
            result.replaceChildren(node("h4", t("bulk_diff"), "fs-5"));
            if (!reviewed.changes.length) result.append(node("p", t("empty"), "text-muted"));
            for (const change of reviewed.changes) {
              const row = node("div", "", "border-bottom py-2 text-break");
              row.append(node("strong", change.path));
              for (const [name, value] of Object.entries(change.fields))
                row.append(
                  node(
                    "p",
                    t(name === "title" ? "meta_title" : name) +
                      " · " +
                      String(value.before ?? "—") +
                      " → " +
                      String(value.after ?? "—"),
                    "mb-1"
                  )
                );
              if (change.preview)
                row.append(
                  node(
                    "div",
                    [change.preview.title, change.preview.description, change.preview.canonical]
                      .filter(Boolean)
                      .join(" · "),
                    "text-muted"
                  )
                );
              result.append(row);
            }
            if (reviewed.changes.length)
              result.append(
                button(t("bulk_apply"), async () => {
                  if (busy || disposed || dirty || state.revision !== reviewed.revision) {
                    note(t("conflict"), true);
                    return;
                  }
                  if (!(await App.confirm(t("bulk_apply")))) return;
                  if (disposed || dirty || state.revision !== reviewed.revision) return;
                  draft = reviewed.draft;
                  mark();
                  await action("save");
                })
              );
          } catch (error) {
            if (!disposed) note(error.message, true);
          } finally {
            busy = false;
            updateStatus();
          }
        }),
        result
      );
    }
    function renderSearchConsole(host) {
      const controls = node("div", "", "d-flex flex-wrap gap-3 mb-3");
      const days = select(["7", "28", "90"], "28");
      days.setAttribute("aria-label", t("gsc_days"));
      const inspection = input("/");
      inspection.setAttribute("aria-label", t("gsc_path"));
      const report = node("div"),
        inspected = node("div");
      const stateLabel = value => t("gsc_" + value);
      const reportPagers = [];
      function table(tableId, title, items, compare = false) {
        const block = node("div", "", "my-3");
        const wrap = node("div", "", "table-responsive");
        const table = node("table", "", "table align-middle table-row-dashed");
        const head = node("thead"),
          body = node("tbody"),
          header = node("tr");
        for (const name of ["gsc_key", "gsc_clicks", "gsc_impressions", "gsc_ctr", "gsc_position"]) {
          const cell = node("th", t(name));
          cell.scope = "col";
          header.append(cell);
        }
        if (compare) header.append(node("th", wn("earlier")));
        head.append(header);
        table.append(head, body);
        wrap.append(table);
        block.append(node("h4", title, "fs-5"), wrap);
        report.append(block);
        const pager = App.ui.snapshotTable({
          tableId,
          target: body,
          items,
          isActive: () => !disposed && report.isConnected,
          searchText: row => row.key,
          append: (items, { target }) => {
            for (const row of items) {
              const tr = node("tr");
              for (const value of [
                row.key || "—",
                row.clicks,
                row.impressions,
                (100 * row.ctr).toFixed(2) + "%",
                row.position.toFixed(2),
                ...(compare ? [row.prior == null ? "—" : row.prior.toFixed(2)] : [])
              ])
                tr.append(node("td", String(value), "text-break"));
              target.append(tr);
            }
          }
        });
        pagers.add(pager);
        reportPagers.push(pager);
      }
      const refresh = button(t("gsc_refresh"), async () => {
        refresh.disabled = true;
        try {
          const data = await request("/api/admin/seo/search-console?days=" + encodeURIComponent(days.value));
          if (disposed || !report.isConnected) return;
          for (const pager of reportPagers.splice(0)) {
            pager.destroy();
            pagers.delete(pager);
          }
          report.replaceChildren(node("p", stateLabel(data.state), "fw-semibold"));
          if (data.checkedAt)
            report.append(
              node(
                "p",
                [data.property, data.startDate + " → " + data.endDate, App.formatDateTime(data.checkedAt)].join(" · "),
                "text-muted text-break"
              )
            );
          if (data.failure) report.append(node("p", stateLabel(data.failure), "text-warning"));
          if (data.totals) {
            table("admin.seo-gsc-summary", t("gsc_totals"), [data.totals]);
            table("admin.seo-gsc-pages", t("gsc_pages"), data.pages || []);
            table("admin.seo-gsc-queries", t("gsc_queries"), data.queries || []);
            const period = days.value;
            const compare = button(wn("rank"), async () => {
              compare.disabled = true;
              try {
                const comparison = await request(
                  "/api/admin/seo/search-console/compare?days=" + encodeURIComponent(period)
                );
                if (disposed || !compare.isConnected) return;
                if (comparison.state !== "fresh") {
                  note(stateLabel(comparison.state), true);
                  compare.disabled = false;
                  return;
                }
                const old = reportPagers.pop();
                old.destroy();
                pagers.delete(old);
                const oldBlock = compare.previousElementSibling;
                oldBlock.remove();
                compare.replaceWith(
                  node(
                    "p",
                    wn("rankNote") + " · " + comparison.previous.startDate + " – " + comparison.previous.endDate,
                    "text-muted"
                  )
                );
                table("admin.seo-gsc-queries", t("gsc_queries"), comparison.queries, true);
              } catch (e) {
                if (!disposed) note(e.message, true);
                compare.disabled = false;
              }
            });
            report.append(compare);
          }
        } catch (error) {
          if (!disposed) note(error.message, true);
        } finally {
          refresh.disabled = false;
        }
      });
      const inspect = button(t("gsc_inspect"), async () => {
        inspect.disabled = true;
        try {
          const data = await request(
            "/api/admin/seo/search-console/inspect?path=" + encodeURIComponent(inspection.value)
          );
          if (disposed || !inspected.isConnected) return;
          inspected.replaceChildren(node("p", stateLabel(data.state), "fw-semibold"));
          if (data.path) inspected.append(node("strong", data.path));
          for (const [key, value] of Object.entries(data.index || {}))
            inspected.append(node("p", t("gsc_" + key) + " · " + value, "text-break mb-1"));
        } catch (error) {
          if (!disposed) note(error.message, true);
        } finally {
          inspect.disabled = false;
        }
      });
      controls.append(days, refresh, inspection, inspect);
      host.append(controls, report, inspected);
    }
    async function changed(data = {}) {
      remoteRevision = Math.max(remoteRevision, Number(data.revision) || 0);
      if (disposed || !ctx.isActive("seo") || busy) return;
      if (dirty) {
        updateStatus();
        return;
      }
      try {
        await load(true);
      } catch (e) {
        if (!disposed) note(e.message, true);
      }
    }
    return {
      views: {
        seo: async () => {
          App.socket?.on("seo:changed", changed);
          App.socket?.on("connect", changed);
          await load(true);
        }
      },
      cleanup() {
        disposed = true;
        clearTimeout(expiry);
        batchModal?.dispose();
        clearTables();
        readController.abort();
        loadController?.abort();
        unregisterGuard?.();
        loadId++;
        App.socket?.off("seo:changed", changed);
        App.socket?.off("connect", changed);
      }
    };
  });
})();
