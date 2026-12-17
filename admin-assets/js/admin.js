"use strict";
/**
 * Core loader của trang quản trị. Feature được tách theo khu vực và chỉ tải khi mở tab.
 * Giữ helper, phân quyền, điều hướng và lifecycle ở một nơi để dễ debug.
 */
(() => {
  // AJAX navigation can execute this file again with a new Admin DOM.
  // Dispose the previous instance first so timers/socket handlers never accumulate.
  window.startAdminDashboard = async root => {
    if (!root.isConnected || root.dataset.ready) return;
    window.__adminPageCleanup?.();
    const previousAuth = App.ensureRecentAuth;
    const adminAuth = async options => {
      await loadScript("/api/admin/assets/js/admin-operations.js");
      return window.ensureRecentAdminAuth(options);
    };
    App.ensureRecentAuth = adminAuth;
    const policy = root.querySelector("[data-admin-reauth]");
    if (policy) {
      const updatePolicy = required => {
        policy.setAttribute("aria-pressed", String(required));
        policy.querySelector("span").textContent = App.t(
          required ? "admin_device.policy_on" : "admin_device.policy_off"
        );
      };
      policy.disabled = false;
      policy.addEventListener("click", async () => {
        if (policy.disabled || !root.isConnected) return;
        policy.disabled = true;
        try {
          const base = "/api/auth/admin-access/action/";
          const { data: status } = await App.request(base + "status");
          const required = status.reauthRequired === false;
          if (!root.isConnected) return;
          updatePolicy(!required);
          if (!(await App.confirm(App.t(required ? "admin_device.policy_enable" : "admin_device.policy_disable"))))
            return;
          if (!required && !(await adminAuth({ sensitive: true, strict: true }))) return;
          if (!root.isConnected) return;
          const { data } = await App.request(base + "policy", { method: "PUT", body: { required } });
          if (!root.isConnected) return;
          updatePolicy(data.reauthRequired !== false);
          App.toast(App.t("admin_device.policy_saved"));
        } catch (error) {
          if (root.isConnected) App.toast(error.message, true);
        } finally {
          policy.disabled = false;
        }
      });
    }
    root.dataset.ready = "1";
    const vi = root.dataset.lang === "vi";
    const words = {
      analytics: App.t("admin.analytics"),
      users: App.t("admin.users"),
      admins: App.t("admin.admins"),
      site: App.t("admin.site"),
      configs: App.t("admin.configs"),
      cron: App.t("frontend.admin.jobs"),
      backups: App.t("admin.backups"),
      logs: App.t("admin.logs"),
      emails: App.t("admin.emails"),
      key: App.t("frontend.admin.key"),
      value: App.t("admin.value"),
      type: App.t("admin.type"),
      description: App.t("admin.description_label"),
      public: App.t("admin.public"),
      name: App.t("admin.name"),
      role: App.t("profile.role"),
      status: App.t("login_security.state"),
      login: App.t("admin.login_permission"),
      actions: App.t("login_security.actions"),
      save: App.t("admin.save"),
      create: App.t("frontend.admin.create"),
      edit: App.t("admin.edit"),
      remove: App.t("admin.delete"),
      run: App.t("admin.run"),
      inspect: App.t("admin.inspect"),
      restore: App.t("admin.restore"),
      time: App.t("login_security.time"),
      actor: App.t("admin.actor"),
      target: App.t("admin.target"),
      search: App.t("frontend.admin.search_users"),
      more: App.t("activity.load_more"),
      empty: App.t("frontend.admin.no_data"),
      yes: App.t("common.yes"),
      no: App.t("common.no"),
      saved: App.t("admin.saved"),
      removed: App.t("admin.deleted"),
      created: App.t("admin.created"),
      failed: App.t("admin.request_failed"),
      confirm: App.t("admin.confirm_delete"),
      maintenance: App.t("frontend.admin.enable_maintenance_mode_before_restoring"),
      prompt: App.t("frontend.admin.type_this_exact_confirmation_to_restore"),
      backup: App.t("frontend.admin.back_up_now"),
      cancel: App.t("common.cancel"),
      enable: App.t("frontend.admin.enable"),
      disable: App.t("frontend.admin.disable"),
      next: App.t("admin.next_run"),
      history: App.t("frontend.admin.history"),
      response: App.t("frontend.admin_operations.response"),
      active: App.t("frontend.admin.active"),
      inactive: App.t("frontend.admin.inactive"),
      editUser: App.t("frontend.admin.edit_user"),
      access: App.t("frontend.admin.access"),
      secretSet: App.t("frontend.admin.set_hidden"),
      secretEmpty: App.t("frontend.admin.not_set"),
      secretKeep: App.t("frontend.admin.leave_empty_to_keep_the_current_value")
    };
    const panel = root.querySelector("[data-admin-panel]");
    const subtabs = root.querySelector("[data-admin-subtabs-container]");
    const message = root.querySelector("[data-admin-message]");
    const TABLE_PAGE_SIZE = 10;
    let tab = "overview";
    let disposed = false;
    let viewGeneration = 0;
    let activeInstance = null;
    let navigationCleanup = null;
    let primaryNavigationCleanup = null;
    let headerTaskCleanup = null;
    let unregisterCleanup = () => {};
    function cleanupAdminPage() {
      unregisterCleanup();
      if (disposed) return;
      App.ui?.unmount(panel);
      try {
        headerTaskCleanup?.();
      } catch (_) {}
      headerTaskCleanup = null;
      navigationCleanup?.();
      primaryNavigationCleanup?.();
      disposed = true;
      if (App.ensureRecentAuth === adminAuth) App.ensureRecentAuth = previousAuth;
      viewGeneration += 1;
      try {
        activeInstance?.cleanup?.();
      } catch (_) {}
      activeInstance = null;
      window.removeEventListener("app:page-loaded", handleAdminPageLoaded);
      if (window.__adminPageCleanup === cleanupAdminPage) window.__adminPageCleanup = null;
    }

    function handleAdminPageLoaded() {
      if (!root.isConnected) cleanupAdminPage();
    }

    window.__adminPageCleanup = cleanupAdminPage;
    unregisterCleanup = App.onPageCleanup?.(cleanupAdminPage) || (() => {});
    window.addEventListener("app:page-loaded", handleAdminPageLoaded);
    const node = (tag, text = "", cls = "") => {
      const item = document.createElement(tag);
      item.textContent = text == null ? "" : String(text);
      if (cls) item.className = cls;
      return item;
    };
    const button = (label, action, cls = "btn btn-sm btn-light") => {
      const item = node("button", label, cls);
      item.type = "button";
      item.addEventListener("click", action);
      return item;
    };
    const input = (value = "", type = "text") => {
      const item = document.createElement("input");
      item.type = type;
      item.className = "form-control form-control-sm";
      if (type === "checkbox") item.checked = Boolean(value);
      else item.value = value == null ? "" : String(value);
      return item;
    };
    const select = (values, current) => {
      const item = document.createElement("select");
      item.className = "form-select form-select-sm";
      values.forEach(value => {
        const opt = node("option", value);
        opt.value = value;
        item.append(opt);
      });
      item.value = current;
      return item;
    };
    const cell = (row, content) => {
      const td = document.createElement("td");
      if (content instanceof Node) td.append(content);
      else td.textContent = content == null ? "" : String(content);
      row.append(td);
      return td;
    };
    const table = labels => {
      const wrap = node("div", "", "table-responsive");
      const t = node("table", "", "table table-row-bordered align-middle");
      const head = document.createElement("thead"),
        tr = document.createElement("tr");
      labels.forEach(label => tr.append(node("th", label)));
      head.append(tr);
      t.append(head);
      const body = document.createElement("tbody");
      t.append(body);
      wrap.append(t);
      panel.append(wrap);
      return body;
    };
    const field = (form, label, control) => {
      const wrap = node("label", "", "d-block mb-3");
      wrap.append(node("span", label, "form-label"), control);
      form.append(wrap);
      return control;
    };
    const request = async (url, options) => (await App.request(url, options)).data;
    const note = (value, error = false, anchor = null) => {
      const target = typeof anchor === "function" ? anchor() : anchor;
      if (target) return App.actionNotice(target, value, error);
      return App.toast(value, error);
    };
    const isStaleRequest = error => disposed || error?.name === "AbortError" || App.ui?.isAbort(error);
    async function perform(task, success, anchor = null) {
      try {
        await task();
        if (disposed) return;
        note(success || words.saved, false, anchor);
        await summary();
      } catch (error) {
        if (!isStaleRequest(error)) note(error.message || words.failed, true, anchor);
      }
    }
    const heading = title => panel.append(node("h2", title, "fs-3 mb-5"));
    const empty = body => {
      if (!body.children.length) {
        const row = document.createElement("tr");
        cell(row, words.empty);
        body.append(row);
      }
    };
    const formatted = value => (value == null ? "" : App.formatDateTime(value, vi ? "vi-VN" : "en-US"));
    const valueText = value => (typeof value === "string" ? value : JSON.stringify(value));
    const parseValue = (raw, type) => {
      if (type === "string") return raw;
      if (type === "null") return null;
      if (type === "number") {
        const number = Number(raw);
        if (!raw.trim() || !Number.isFinite(number)) throw new Error(App.t("frontend.admin.invalid_number"));
        return number;
      }
      if (type === "boolean") {
        if (raw !== "true" && raw !== "false") throw new Error(App.t("frontend.admin.use_true_or_false"));
        return raw === "true";
      }
      const parsed = JSON.parse(raw);
      if (type === "array" && !Array.isArray(parsed)) throw new Error(App.t("frontend.admin.expected_array"));
      if (type === "object" && (parsed === null || Array.isArray(parsed) || typeof parsed !== "object"))
        throw new Error(App.t("frontend.admin.expected_object"));
      return parsed;
    };
    async function summary() {
      const result = await request("/api/admin");
      if (disposed || !root.isConnected) return;
      root.dataset.adminUserId = result.user?._id || "";
      const box = root.querySelector("[data-admin-summary]");
      box.replaceChildren();
      for (const [key, value] of [
        ["users", result.users],
        ["admins", result.admins],
        ["cron", result.cronJobs],
        ["backups", result.backups]
      ]) {
        if (value == null) continue;
        const col = node("div", "", "col-6 col-lg-3"),
          card = node("div", "", "card card-body");
        card.append(node("div", words[key], "text-muted"), node("strong", value, "fs-2"));
        col.append(card);
        box.append(col);
      }
    }
    const durationText = value => {
      const seconds = Math.max(0, Math.round(Number(value || 0) / 1000));
      if (seconds < 60) return seconds + "s";
      const minutes = Math.floor(seconds / 60);
      const rest = seconds % 60;
      if (minutes < 60) return minutes + "m " + rest + "s";
      const hours = Math.floor(minutes / 60);
      return hours + "h " + (minutes % 60) + "m";
    };

    const moduleRegistry = (window.AdminModuleRegistry ||= {
      factories: Object.create(null),
      define(name, factory) {
        this.factories[name] = factory;
      }
    });
    if (!moduleRegistry.factories) moduleRegistry.factories = Object.create(null);
    if (typeof moduleRegistry.define !== "function") {
      moduleRegistry.define = function define(name, factory) {
        this.factories[name] = factory;
      };
    }
    const lazyScripts = (window.__adminLazyScripts ||= new Map());

    function loadScript(src) {
      if (lazyScripts.has(src)) return lazyScripts.get(src);
      const promise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        const release = root.dataset.release;
        script.src = src + (src.includes("?") ? "&" : "?") + "v=" + encodeURIComponent(release || "dev");
        script.async = true;
        script.dataset.adminLazy = src;
        script.addEventListener("load", () => resolve(), { once: true });
        script.addEventListener(
          "error",
          () => {
            lazyScripts.delete(src);
            script.remove();
            reject(new Error(App.t("frontend.admin.unable_to_load_admin_module") + src));
          },
          { once: true }
        );
        document.head.append(script);
      });
      lazyScripts.set(src, promise);
      return promise;
    }

    const loadScripts = sources => Promise.all(sources.map(loadScript));
    const moduleSources = {
      overview: "/api/admin/assets/js/admin/overview.js",
      nginx: "/api/admin/assets/js/admin/nginx.js",
      android: "/api/admin/assets/js/admin/android.js",
      automation: "/api/admin/assets/js/admin/automation.js",
      analytics: "/api/admin/assets/js/admin/analytics.js",
      users: "/api/admin/assets/js/admin/users.js",
      wallets: "/api/admin/assets/js/admin/wallets.js",
      deposits: "/api/admin/assets/js/admin/deposits.js",
      affiliate: "/api/admin/assets/js/admin/affiliate.js",
      commerce: "/api/admin/assets/js/admin/commerce.js",
      support: "/api/admin/assets/js/admin/support.js",
      website: "/api/admin/assets/js/admin/website.js",
      seo: "/api/admin/assets/js/admin/seo.js",
      system: "/api/admin/assets/js/admin/system.js",
      codeEditor: "/api/admin/assets/js/admin/code-editor.js",
      mobileApp: "/api/admin/assets/js/admin/mobile-app.js",
      addons: "/api/admin/assets/js/admin/addons.js",
      security: "/api/admin/assets/js/admin/security.js"
    };
    const viewModules = {
      overview: "overview",
      nginx: "nginx",
      android: "android",
      automation: "automation",
      analytics: "analytics",
      users: "users",
      wallets: "wallets",
      deposits: "deposits",
      affiliate: "affiliate",
      commerce: "commerce",
      support: "support",
      site: "website",
      seo: "seo",
      languages: "website",
      configs: "website",
      notifications: "website",
      layout: "website",
      errorPages: "website",
      defense: "security",
      core: "security",
      codeEditor: "codeEditor",
      tasks: "system",
      retention: "system",
      docker: "system",
      updates: "system",
      mobileApp: "mobileApp",
      health: "system",
      capacity: "system",
      operations: "system",
      logs: "system",
      audit: "system",
      emails: "system",
      outbox: "system",
      ssh: "system",
      backups: "system",
      "release-smoke": "system",
      systemGuide: "system",
      cron: "system",
      addons: "addons",
      osint: "addons"
    };
    const groups = {
      android: {
        tabs: [
          ["android", App.t("android_agent.title")],
          ["automation", App.t("android_automation.title")]
        ]
      },
      users: {
        tabs: [
          ["users", App.t("admin.users")],
          ["wallets", App.t("admin.wallets")],
          ["deposits", App.t("admin.deposits")],
          ["affiliate", App.t("admin.affiliate")]
        ]
      },
      site: {
        tabs: [
          ["site", App.t("frontend.admin.website_settings")],
          ["seo", App.t("seo_manager.title")],
          ["languages", App.t("admin.languages")],
          ["configs", App.t("admin.configs")],
          ["notifications", App.t("frontend.website.user_notifications_tab")],
          ["layout", App.t("admin.layout")],
          ["errorPages", App.t("frontend.admin.http_error_pages")]
        ]
      },
      addons: {
        tabs: [
          ["addons", App.t("admin.addons")],
          ["osint", App.t("osint.adminTitle")]
        ]
      },
      system: {
        tabs: [
          ["defense", App.t("frontend.admin.security_defense_center")],
          ["tasks", App.t("admin.tasks")],
          ["retention", App.t("cleanup_manager.title")],
          ["updates", App.t("frontend.admin.updates")],
          ["mobileApp", App.t("mobile_app.title")],
          ["health", App.t("admin.health")],
          ["capacity", App.t("frontend.admin.slo_capacity")],
          ["release-smoke", App.t("frontend.admin.provider_release_smoke")],
          ["operations", App.t("frontend.admin.diagnostics_alerts")],
          ["logs", App.t("admin.logs")],
          ["audit", App.t("frontend.admin.audit_logs")],
          ["emails", App.t("admin.emails")],
          ["outbox", App.t("frontend.admin_operations.email_outbox")],
          ["ssh", "SSH Terminal"],
          ["backups", App.t("frontend.admin.backups")],
          ["cron", "Cron"],
          ["systemGuide", App.t("system_guide.title")]
        ]
      }
    };
    const allowedGrants = JSON.parse(root.dataset.adminGrants || "[]");
    const hasGrant = grant =>
      allowedGrants.includes("*") ||
      allowedGrants.includes(grant) ||
      (grant.endsWith(".read") && allowedGrants.includes(grant.replace(/\.read$/, ".write")));
    const viewGrant = {
      android: "android.read",
      automation: "android.read",
      analytics: "analytics.read",
      users: "users.read",
      wallets: "wallets.read",
      support: "support.write",
      deposits: "deposits.read",
      affiliate: "affiliate.read",
      commerce: "commerce.read",
      site: "settings.read",
      seo: "seo.read",
      languages: "languages.read",
      configs: "settings.read",
      layout: "layout.read",
      errorPages: "settings.read",
      codeEditor: "layout.code",
      nginx: "nginx.read",
      tasks: "system.read",
      retention: "retention.read",
      docker: "docker.read",
      health: "system.read",
      capacity: "system.read",
      "release-smoke": "system.read",
      operations: "system.read",
      logs: "system.read",
      updates: "updates.read",
      mobileApp: "settings.read",
      backups: "backups.read",
      cron: "cron.read",
      audit: "audit.read",
      emails: "email.read",
      outbox: "email.read",
      notifications: "notifications.write",
      addons: "addons.manage",
      osint: "addons.manage",
      defense: "security.read"
    };
    const corePlatformGrants = () =>
      window.AdminNavigation?.entries.filter(item => item.core).map(item => item.grant) || [];
    const canView = id =>
      id === "overview"
        ? allowedGrants.length > 0
        : id === "ssh"
          ? allowedGrants.includes("*")
          : id === "systemGuide"
            ? groups.system.tabs.some(([key]) => key !== "systemGuide" && canView(key))
            : id === "core"
              ? corePlatformGrants().some(hasGrant)
              : id === "tasks"
                ? hasGrant("system.read") || hasGrant("tasks.read") || hasGrant("jobs.read")
                : hasGrant(viewGrant[id] || "system.read");
    const parentTab = value => {
      const moved = window.AdminNavigation?.area(value === "core" ? window.AdminNavigation.selected() : value);
      if (moved) return moved;
      if (groups.android.tabs.some(([id]) => id === value)) return "android";
      if (groups.users.tabs.some(([id]) => id === value)) return "users";
      if (groups.site.tabs.some(([id]) => id === value)) return "site";
      if (groups.system.tabs.some(([id]) => id === value)) return "system";
      if (groups.addons.tabs.some(([id]) => id === value)) return "addons";
      return value;
    };
    const resolveTab = value =>
      groups[value] && (value === "system" || !canView(value))
        ? value === "system" && canView("health")
          ? "health"
          : groups[value].tabs.find(([id]) => canView(id))?.[0]
        : value;

    function decorateGroup(current) {
      navigationCleanup?.();
      navigationCleanup = window.AdminNavigation.decorate(
        { root, subtabs, groups, node, parentTab, canView, hasGrant, show },
        current
      );
    }

    function renderLoading() {
      panel.replaceChildren();
      const host = node("div", "", "d-flex flex-column align-items-center justify-content-center py-15");
      const spinner = node("span", "", "spinner-border text-primary mb-4");
      spinner.setAttribute("role", "status");
      host.append(spinner, node("span", App.t("frontend.admin.loading_admin_module"), "text-muted fw-semibold"));
      panel.append(host);
    }

    function syncTabUrl(viewId) {
      const url = new URL(location.href);
      if (url.searchParams.get("tab") === viewId) return;
      url.searchParams.set("tab", viewId);
      history.replaceState(history.state, "", url);
      window.dispatchEvent(new CustomEvent("app:section-loaded", { detail: { url: url.href, container: panel } }));
    }
    const context = {
      App: window.App,
      vi,
      words,
      root,
      panel,
      node,
      button,
      input,
      select,
      cell,
      table,
      field,
      request,
      note,
      perform,
      heading,
      empty,
      formatted,
      valueText,
      parseValue,
      durationText,
      hasGrant,
      canView,
      systemGuideTopics: groups.system.tabs.filter(([key]) => key !== "systemGuide" && canView(key)),
      isActive: id => tab === id && root.isConnected && !disposed,
      show: (id, syncUrl = true) => show(id, syncUrl),
      loadScript,
      loadScripts,
      TABLE_PAGE_SIZE
    };

    async function createModule(name) {
      const src = moduleSources[name];
      if (!src) throw new Error(App.t("frontend.admin.unknown_admin_module") + name);
      if (!moduleRegistry.factories[name]) await loadScript(src);
      const factory = moduleRegistry.factories[name];
      if (typeof factory !== "function") throw new Error(App.t("frontend.admin.admin_module_did_not_register") + name);
      const controller = new AbortController(),
        generation = viewGeneration;
      const afterRead = async promise => {
        const value = await promise;
        if (disposed || generation !== viewGeneration) throw new DOMException("View disposed", "AbortError");
        return value;
      };
      const moduleContext = {
        ...context,
        loadScript: src => afterRead(loadScript(src)),
        loadScripts: sources => afterRead(loadScripts(sources)),
        request: async (url, options = {}) => {
          // Cancel page-owned reads; writes keep the existing unknown-result/idempotency behavior.
          if (!["GET", "HEAD"].includes(String(options.method || "GET").toUpperCase())) return request(url, options);
          const result = await request(url, { ...options, signal: options.signal || controller.signal });
          if (disposed || generation !== viewGeneration) throw new DOMException("View disposed", "AbortError");
          return result;
        }
      };
      const instance = factory(moduleContext);
      let cleaned = false;
      return {
        ...instance,
        cleanup() {
          if (cleaned) return;
          cleaned = true;
          controller.abort();
          instance?.cleanup?.();
        }
      };
    }
    function cleanupActiveView() {
      App.ui?.unmount(panel);
      if (!activeInstance) return;
      try {
        activeInstance.cleanup?.();
      } catch (_) {}
      activeInstance = null;
    }

    async function renderShow(next, generation, syncUrl) {
      cleanupActiveView();
      const viewId = resolveTab(next);
      if (!viewId || !Object.hasOwn(viewModules, viewId) || !canView(viewId)) {
        if (generation === viewGeneration) note(App.t("frontend.admin.you_do_not_have_access_to_this_section"), true);
        return;
      }
      tab = viewId;
      message.classList.add("d-none");
      const activeParent = parentTab(viewId);
      for (const item of root.querySelectorAll("[data-admin-tab]")) {
        const selected = item.dataset.adminTab === activeParent;
        item.setAttribute("aria-selected", String(selected));
        item.tabIndex = selected ? 0 : -1;
        item.classList.toggle("active", selected);
        if (selected) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
      }
      window.AdminNavigation.selectMobile(root, viewId, activeParent);
      decorateGroup(viewId);
      panel.setAttribute(
        "aria-labelledby",
        root.querySelector("[data-admin-subtabs] .active")?.id ||
          (viewId === "overview" ? "admin-tab-overview" : "admin-current-page")
      );
      if (syncUrl) syncTabUrl(viewId);
      renderLoading();

      let instance = null;
      try {
        instance = await createModule(viewModules[viewId]);
        if (generation !== viewGeneration || tab !== viewId) {
          instance?.cleanup?.();
          return;
        }
        const renderer = instance?.views?.[viewId];
        if (typeof renderer !== "function")
          throw new Error(App.t("frontend.admin.admin_view_did_not_register") + viewId);
        activeInstance = instance;
        await renderer();
        if (generation !== viewGeneration || tab !== viewId) return;
        if (
          (parentTab(viewId) === "system" && viewId !== "systemGuide" && viewId !== "core") ||
          ["defense", "ssh", "mobileApp"].includes(viewId)
        ) {
          const guideLink = node("a", App.t("system_guide.open"), "btn btn-sm btn-light-primary");
          guideLink.href = "/admin?tab=systemGuide&guide=" + encodeURIComponent(viewId);
          const book = node("i", "", "ki-outline ki-book-open");
          book.setAttribute("aria-hidden", "true");
          guideLink.prepend(book);
          guideLink.addEventListener("click", event => {
            event.preventDefault();
            App.navigate(guideLink.href);
          });
          root.querySelector("[data-admin-breadcrumb]").append(guideLink);
        }
        root.dataset.adminView = viewId;
        window.dispatchEvent(new CustomEvent("app:admin-view-loaded", { detail: { tab: viewId, container: panel } }));
      } catch (error) {
        if (activeInstance === instance) activeInstance = null;
        try {
          instance?.cleanup?.();
        } catch (_) {}
        if (generation === viewGeneration && !isStaleRequest(error)) {
          panel.replaceChildren();
          note(error.message || words.failed, true);
        }
      }
    }

    function show(next, syncUrl = true) {
      if (syncUrl && ["system", "users"].includes(next)) {
        const items = window.AdminNavigation.available(hasGrant, root.dataset.adminRole);
        if (next === "system" || !canView("users")) {
          const first = items.find(item => item.area === next);
          if (first) return App.navigate(window.AdminNavigation.url(first));
        }
      }
      if (syncUrl) {
        const viewId = resolveTab(next);
        if (!viewId || !Object.hasOwn(viewModules, viewId) || !canView(viewId)) return Promise.resolve(false);
        const url = new URL(location.href);
        url.searchParams.set("tab", viewId);
        url.searchParams.delete("coreTab");
        if (viewId !== "systemGuide" && viewId !== "core") url.searchParams.delete("guide");
        return App.navigate(url.href);
      }
      const generation = ++viewGeneration;
      return renderShow(next, generation, true);
    }
    await loadScripts(["/api/admin/assets/js/admin-navigation.js", "/api/admin/assets/js/ui-admin.js"]);
    if (disposed || !root.isConnected) return;
    App.adminUI?.mount(root);
    primaryNavigationCleanup = window.AdminNavigation.mountPrimary({ root, groups, canView, hasGrant, node, show });
    async function loadTaskCenterHeader() {
      if (disposed || !root.isConnected || !(hasGrant("system.read") || hasGrant("tasks.read"))) return;
      try {
        await loadScript("/api/admin/assets/js/task-center-live.js");
        await loadScript("/api/admin/assets/js/task-center-header.js");
        if (disposed || !root.isConnected) return;
        headerTaskCleanup = window.mountTaskCenterHeader?.({ root, hasGrant, loadScript });
      } catch {
        // The global monitor is additive; it must not prevent the Admin workspace from loading.
      }
    }
    // Roving tabindex follows the visible orientation and restores focus after AJAX navigation.
    root.addEventListener("keydown", event => {
      const target = event.target instanceof Element ? event.target.closest('[role="tab"]') : null;
      if (!target || !root.contains(target)) return;
      const list = target.closest('[role="tablist"]');
      if (!list) return;
      const vertical = list.getAttribute("aria-orientation") === "vertical";
      const previous = vertical ? "ArrowUp" : "ArrowLeft";
      const next = vertical ? "ArrowDown" : "ArrowRight";
      if (![previous, next, "Home", "End"].includes(event.key)) return;
      const visible = Array.from(list.querySelectorAll('[role="tab"]')).filter(item => !item.hidden);
      const current = visible.indexOf(target);
      if (current < 0 || !visible.length) return;
      const nextIndex =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? visible.length - 1
            : (current + (event.key === next ? 1 : -1) + visible.length) % visible.length;
      const item = visible[nextIndex];
      const id = item.dataset.adminSubtab || item.dataset.adminTab;
      if (!id) return;
      event.preventDefault();
      item.focus({ preventScroll: true });
      Promise.resolve(item.dataset.adminTab || item.tagName !== "A" ? show(id) : App.navigate(item.href))
        .then(() => {
          const selector = item.dataset.adminSubtab
            ? '[data-admin-subtab="' + id + '"]'
            : '[data-admin-tab="' + id + '"]';
          document.querySelector("[data-admin-root] " + selector)?.focus({ preventScroll: true });
        })
        .catch(error => {
          if (!isStaleRequest(error)) console.error("Admin tab navigation failed", error);
        });
    });
    root.querySelector("[data-admin-refresh]")?.addEventListener("click", async () => {
      if (!(await App.confirmPageNavigation(location.href)) || disposed) return;
      summary().catch(error => {
        if (!isStaleRequest(error)) note(error.message || words.failed, true);
      });
      show(tab, false);
    });
    summary().catch(error => {
      if (!isStaleRequest(error)) note(error.message || words.failed, true);
    });
    const legacyQuery = new URLSearchParams(location.search);
    if (legacyQuery.get("tab") === "core" && legacyQuery.get("coreTab") === "retention" && hasGrant("retention.read"))
      return App.navigate("/admin?tab=retention");
    const requestedTab = new URLSearchParams(location.search).get("tab");
    const redirect = window.AdminNavigation.initialRedirect(requestedTab, hasGrant, root.dataset.adminRole);
    if (redirect) return App.navigate(redirect);
    const initial =
      requestedTab && (groups[requestedTab] || (Object.hasOwn(viewModules, requestedTab) && canView(requestedTab)))
        ? requestedTab
        : canView("overview")
          ? "overview"
          : Object.keys(viewModules).find(canView);
    void loadTaskCenterHeader();
    void Promise.resolve(show(initial || "layout", false)).catch(() => {});
  };
})();
