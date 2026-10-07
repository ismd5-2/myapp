"use strict";
/**
 * Core loader của trang quản trị. Feature được tách theo khu vực và chỉ tải khi mở tab.
 * Giữ helper, phân quyền, điều hướng và lifecycle ở một nơi để dễ debug.
 */
(() => {
  // AJAX navigation can execute this file again with a new Admin DOM.
  // Dispose the previous instance first so timers/socket handlers never accumulate.
  window.__adminPageCleanup?.();

  function init() {
    App.ensureRecentAuth = window.ensureRecentAdminAuth;
    const root = document.querySelector("[data-admin-root]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    const vi = root.dataset.lang === "vi";
    const words = vi
      ? {
          analytics: "Thống kê",
          users: "Người dùng",
          admins: "Quản trị viên",
          site: "Website",
          configs: "Cấu hình",
          cron: "Tác vụ",
          backups: "Bản sao lưu",
          logs: "Nhật ký hệ thống",
          emails: "Email đã gửi",
          key: "Khóa",
          value: "Giá trị",
          type: "Kiểu",
          description: "Mô tả",
          public: "Công khai",
          name: "Tên",
          role: "Vai trò",
          status: "Trạng thái",
          login: "Đăng nhập",
          actions: "Thao tác",
          save: "Lưu",
          create: "Tạo",
          edit: "Sửa",
          remove: "Xóa",
          run: "Chạy",
          inspect: "Kiểm tra",
          restore: "Khôi phục",
          time: "Thời gian",
          actor: "Người thực hiện",
          target: "Đối tượng",
          search: "Tìm người dùng",
          more: "Tải thêm",
          empty: "Không có dữ liệu",
          yes: "Có",
          no: "Không",
          saved: "Đã lưu",
          removed: "Đã xóa",
          created: "Đã tạo",
          failed: "Yêu cầu thất bại",
          confirm: "Xác nhận xóa?",
          maintenance: "Hãy bật chế độ bảo trì trước khi khôi phục.",
          prompt: "Nhập chính xác chuỗi xác nhận sau để khôi phục:",
          backup: "Sao lưu ngay",
          cancel: "Hủy",
          enable: "Bật",
          disable: "Tắt",
          next: "Lần chạy tiếp theo",
          history: "Lịch sử",
          response: "Phản hồi",
          active: "Hoạt động",
          inactive: "Tạm khóa",
          editUser: "Chỉnh sửa người dùng",
          access: "Quyền truy cập",
          secretSet: "Đã thiết lập (ẩn)",
          secretEmpty: "Chưa thiết lập",
          secretKeep: "Để trống nếu không muốn đổi"
        }
      : {
          analytics: "Analytics",
          users: "Users",
          admins: "Admins",
          site: "Website",
          configs: "Configs",
          cron: "Jobs",
          backups: "Backups",
          logs: "System logs",
          emails: "Sent emails",
          key: "Key",
          value: "Value",
          type: "Type",
          description: "Description",
          public: "Public",
          name: "Name",
          role: "Role",
          status: "Status",
          login: "Login",
          actions: "Actions",
          save: "Save",
          create: "Create",
          edit: "Edit",
          remove: "Delete",
          run: "Run",
          inspect: "Inspect",
          restore: "Restore",
          time: "Time",
          actor: "Actor",
          target: "Target",
          search: "Search users",
          more: "Load more",
          empty: "No data",
          yes: "Yes",
          no: "No",
          saved: "Saved",
          removed: "Deleted",
          created: "Created",
          failed: "Request failed",
          confirm: "Confirm deletion?",
          maintenance: "Enable maintenance mode before restoring.",
          prompt: "Type this exact confirmation to restore:",
          backup: "Back up now",
          cancel: "Cancel",
          enable: "Enable",
          disable: "Disable",
          next: "Next run",
          history: "History",
          response: "Response",
          active: "Active",
          inactive: "Inactive",
          editUser: "Edit user",
          access: "Access",
          secretSet: "Set (hidden)",
          secretEmpty: "Not set",
          secretKeep: "Leave empty to keep the current value"
        };
    const panel = root.querySelector("[data-admin-panel]");
    const subtabs = root.querySelector("[data-admin-subtabs-container]");
    const message = root.querySelector("[data-admin-message]");
    const TABLE_PAGE_SIZE = 10;
    let tab = "analytics";
    let disposed = false;
    let viewGeneration = 0;
    let activeInstance = null;

    function cleanupAdminPage() {
      if (disposed) return;
      disposed = true;
      viewGeneration += 1;
      try {
        activeInstance?.cleanup?.();
      } catch (_) {}
      activeInstance = null;
      window.removeEventListener("app:page-loaded", handleAdminPageLoaded);
      window.removeEventListener("popstate", handlePopState);
      if (window.__adminPageCleanup === cleanupAdminPage) window.__adminPageCleanup = null;
    }

    function handleAdminPageLoaded() {
      if (!root.isConnected) cleanupAdminPage();
    }

    window.__adminPageCleanup = cleanupAdminPage;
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
    async function perform(task, success, anchor = null) {
      try {
        await task();
        note(success || words.saved, false, anchor);
        await summary();
      } catch (error) {
        note(error.message || words.failed, true, anchor);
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
        if (!raw.trim() || !Number.isFinite(number)) throw new Error("Invalid number");
        return number;
      }
      if (type === "boolean") {
        if (raw !== "true" && raw !== "false") throw new Error("Use true or false");
        return raw === "true";
      }
      const parsed = JSON.parse(raw);
      if (type === "array" && !Array.isArray(parsed)) throw new Error("Expected array");
      if (type === "object" && (parsed === null || Array.isArray(parsed) || typeof parsed !== "object"))
        throw new Error("Expected object");
      return parsed;
    };
    async function summary() {
      const result = await request("/api/admin");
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
        script.src = src;
        script.async = true;
        script.dataset.adminLazy = src;
        script.addEventListener("load", () => resolve(), { once: true });
        script.addEventListener(
          "error",
          () => {
            lazyScripts.delete(src);
            script.remove();
            reject(new Error((vi ? "Không thể tải mô-đun quản trị: " : "Unable to load admin module: ") + src));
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
      analytics: "/js/admin/analytics.js",
      users: "/js/admin/users.js",
      website: "/js/admin/website.js",
      system: "/js/admin/system.js",
      addons: "/js/admin/addons.js",
      security: "/js/admin/security.js"
    };
    const viewModules = {
      analytics: "analytics",
      users: "users",
      site: "website",
      languages: "website",
      configs: "website",
      notifications: "website",
      layout: "website",
      defense: "security",
      core: "security",
      tasks: "system",
      updates: "system",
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
      cron: "system",
      addons: "addons"
    };
    const groups = {
      site: {
        tabs: [
          ["site", vi ? "Thiết lập website" : "Website settings"],
          ["languages", vi ? "Ngôn ngữ" : "Languages"],
          ["configs", vi ? "Cấu hình" : "Configs"],
          ["notifications", vi ? "Thông báo" : "Notifications"],
          ["layout", vi ? "Giao diện" : "Layout"]
        ]
      },
      system: {
        tabs: [
          ["defense", vi ? "Trung tâm phòng thủ" : "Security Defense Center"],
          ["tasks", vi ? "Trung tâm tác vụ" : "Task center"],
          ["updates", vi ? "Cập nhật" : "Updates"],
          ["health", vi ? "Sức khỏe hệ thống" : "System health"],
          ["capacity", vi ? "SLO & công suất" : "SLO & capacity"],
          ["release-smoke", vi ? "Provider & Release Smoke" : "Provider & Release Smoke"],
          ["operations", vi ? "Chẩn đoán / cảnh báo" : "Diagnostics / alerts"],
          ["logs", vi ? "Nhật ký hệ thống" : "System logs"],
          ["audit", vi ? "Nhật ký quản trị" : "Audit logs"],
          ["emails", vi ? "Email đã gửi" : "Sent emails"],
          ["outbox", vi ? "Hàng đợi email" : "Email outbox"],
          ["ssh", "SSH Terminal"],
          ["backups", vi ? "Sao lưu" : "Backups"],
          ["cron", "Cron"]
        ]
      }
    };
    const allowedGrants = JSON.parse(root.dataset.adminGrants || "[]");
    const hasGrant = grant =>
      allowedGrants.includes("*") ||
      allowedGrants.includes(grant) ||
      (grant.endsWith(".read") && allowedGrants.includes(grant.replace(/\.read$/, ".write")));
    const viewGrant = {
      analytics: "analytics.read",
      users: "users.read",
      site: "settings.read",
      languages: "languages.read",
      configs: "settings.read",
      layout: "layout.read",
      tasks: "system.read",
      health: "system.read",
      capacity: "system.read",
      "release-smoke": "system.read",
      operations: "system.read",
      logs: "system.read",
      updates: "updates.read",
      backups: "backups.read",
      cron: "cron.read",
      audit: "audit.read",
      emails: "email.read",
      outbox: "email.read",
      notifications: "notifications.write",
      addons: "addons.manage",
      defense: "security.read"
    };
    const corePlatformGrants = [
      "secrets.read",
      "modules.read",
      "cache.read",
      "repair.read",
      "storage.read",
      "retention.read",
      "database.read",
      "api.read",
      "transfer.read",
      "trash.read",
      "webhooks.read",
      "permissions.read",
      "jobs.read",
      "migrations.read",
      "features.read",
      "incidents.read"
    ];
    const canView = id =>
      id === "ssh"
        ? allowedGrants.includes("*")
        : id === "core"
          ? corePlatformGrants.some(hasGrant)
          : hasGrant(viewGrant[id] || "system.read");
    const parentTab = value => {
      if (groups.site.tabs.some(([id]) => id === value)) return "site";
      if (groups.system.tabs.some(([id]) => id === value)) return "system";
      return value;
    };
    const resolveTab = value =>
      groups[value] && (value === "system" || !canView(value))
        ? groups[value].tabs.find(([id]) => canView(id))?.[0]
        : value;

    function decorateGroup(current) {
      const parent = parentTab(current);
      const group = groups[parent];
      subtabs.replaceChildren();
      subtabs.classList.toggle("d-none", !group);
      if (!group) return;
      const scroll = node("div", "", "overflow-auto pb-1");
      const nav = node("div", "", "nav nav-pills flex-nowrap gap-2");
      nav.dataset.adminSubtabs = parent;
      for (const [id, label] of group.tabs.filter(([id]) => canView(id))) {
        const item = node(
          "button",
          label,
          "btn btn-sm text-nowrap flex-shrink-0 " + (id === current ? "btn-primary" : "btn-light-primary")
        );
        item.type = "button";
        item.dataset.adminSubtab = id;
        item.addEventListener("click", () => show(id));
        nav.append(item);
      }
      scroll.append(nav);
      subtabs.append(scroll);
    }

    function renderLoading() {
      panel.replaceChildren();
      const host = node("div", "", "d-flex flex-column align-items-center justify-content-center py-15");
      const spinner = node("span", "", "spinner-border text-primary mb-4");
      spinner.setAttribute("role", "status");
      host.append(
        spinner,
        node("span", vi ? "Đang tải mô-đun quản trị…" : "Loading admin module…", "text-muted fw-semibold")
      );
      panel.append(host);
    }

    function syncTabUrl(viewId) {
      const url = new URL(location.href);
      if (url.searchParams.get("tab") === viewId) return;
      url.searchParams.set("tab", viewId);
      history.replaceState(history.state, "", url);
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
      isActive: id => tab === id && root.isConnected && !disposed,
      show: (id, syncUrl = true) => show(id, syncUrl),
      loadScript,
      loadScripts,
      TABLE_PAGE_SIZE
    };

    async function createModule(name) {
      const src = moduleSources[name];
      if (!src) throw new Error("Unknown admin module: " + name);
      if (!moduleRegistry.factories[name]) await loadScript(src);
      const factory = moduleRegistry.factories[name];
      if (typeof factory !== "function") throw new Error("Admin module did not register: " + name);
      return factory(context);
    }

    function cleanupActiveView() {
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
        if (generation === viewGeneration)
          note(vi ? "Bạn chưa được cấp quyền xem mục này." : "You do not have access to this section.", true);
        return;
      }
      tab = viewId;
      message.classList.add("d-none");
      const activeParent = parentTab(viewId);
      for (const item of root.querySelectorAll("[data-admin-tab]")) {
        item.classList.toggle("btn-primary", item.dataset.adminTab === activeParent);
        item.classList.toggle("btn-light", item.dataset.adminTab !== activeParent);
      }
      decorateGroup(viewId);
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
        if (typeof renderer !== "function") throw new Error("Admin view did not register: " + viewId);
        activeInstance = instance;
        await renderer();
        if (generation !== viewGeneration || tab !== viewId) return;
        decorateGroup(viewId);
      } catch (error) {
        if (activeInstance === instance) activeInstance = null;
        try {
          instance?.cleanup?.();
        } catch (_) {}
        if (generation === viewGeneration) {
          panel.replaceChildren();
          note(error.message || words.failed, true);
        }
      }
    }

    function show(next, syncUrl = true) {
      const generation = ++viewGeneration;
      return renderShow(next, generation, syncUrl);
    }

    function handlePopState() {
      if (!root.isConnected) return;
      const requested = new URLSearchParams(location.search).get("tab");
      if (requested) show(requested, false);
    }
    window.addEventListener("popstate", handlePopState);

    for (const item of root.querySelectorAll("[data-admin-tab]")) {
      const id = item.dataset.adminTab;
      item.hidden = groups[id] ? !groups[id].tabs.some(([key]) => canView(key)) : !canView(id);
    }
    root
      .querySelectorAll("[data-admin-tab]")
      .forEach(item => item.addEventListener("click", () => show(item.dataset.adminTab)));
    root.querySelector("[data-admin-refresh]")?.addEventListener("click", () => {
      summary().catch(error => note(error.message, true));
      show(tab, false);
    });
    summary().catch(error => note(error.message, true));
    const requestedTab = new URLSearchParams(location.search).get("tab");
    const initial =
      requestedTab && (groups[requestedTab] || (Object.hasOwn(viewModules, requestedTab) && canView(requestedTab)))
        ? requestedTab
        : canView("analytics")
          ? "analytics"
          : Object.keys(viewModules).find(canView);
    show(initial || "layout");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
