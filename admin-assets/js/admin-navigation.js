"use strict";
/** Navigation metadata only: API permissions remain enforced by each feature. */
(() => {
  const entries = [
    {
      id: "management",
      area: "core",
      group: "infrastructure",
      label: "management.title",
      grant: "modules.read",
      core: true
    },
    {
      id: "egress",
      area: "core",
      group: "infrastructure",
      label: "egress.title",
      grant: "secrets.read",
      core: true
    },
    {
      id: "nginx",
      area: "core",
      group: "infrastructure",
      label: "nginx_manager.title",
      grant: "nginx.read",
      core: true
    },
    {
      id: "cloudflare",
      area: "core",
      group: "infrastructure",
      label: "cloudflare_manager.title",
      grant: "cloudflare.read",
      core: true
    },
    {
      id: "vpsCapacity",
      area: "core",
      group: "infrastructure",
      label: "admin_ops.capacity_title",
      grant: "capacity.read",
      core: true
    },
    {
      id: "browserStorage",
      area: "core",
      group: "data",
      label: "admin_ops.browser_title",
      grant: "storage.read",
      core: true
    },
    { id: "health", area: "system", group: "monitoring", label: "admin.health", grant: "system.read", core: false },
    {
      id: "capacity",
      area: "system",
      group: "monitoring",
      label: "frontend.admin.slo_capacity",
      grant: "system.read",
      core: false
    },
    {
      id: "operations",
      area: "system",
      group: "monitoring",
      label: "frontend.admin.diagnostics_alerts",
      grant: "system.read",
      core: false
    },
    {
      id: "tracing",
      area: "system",
      group: "monitoring",
      label: "trace_monitor.title",
      grant: "system.read",
      core: true
    },
    { id: "fcm", area: "core", group: "integrations", label: "fcm.title", grant: "secrets.read", core: true },
    { id: "pusher", area: "core", group: "integrations", label: "rt.title", grant: "api.read", core: true },
    { id: "zalo", area: "core", group: "integrations", label: "zalo.title", grant: "zalo.read", core: true },
    {
      id: "telegram",
      area: "core",
      group: "integrations",
      label: "telegram.title",
      grant: "telegram.read",
      core: true
    },
    { id: "facebook", area: "core", group: "integrations", label: "mcp.fbTitle", grant: "mcp.write", core: true },
    { id: "mcp", area: "core", group: "integrations", label: "mcp.title", grant: "mcp.read", core: true },
    {
      id: "apiMonitor",
      area: "core",
      group: "integrations",
      label: "frontend.core_platform.api_monitor",
      grant: "api.read",
      core: true
    },
    {
      id: "incidents",
      area: "system",
      group: "monitoring",
      label: "frontend.core_platform.incidents",
      grant: "incidents.read",
      core: true
    },
    {
      id: "siteTime",
      area: "system",
      group: "configuration",
      label: "admin_navigation.site_time",
      grant: "settings.read",
      core: false
    },
    {
      id: "languages",
      area: "system",
      group: "configuration",
      label: "admin.languages",
      grant: "languages.read",
      core: false
    },
    {
      id: "tables",
      area: "system",
      group: "configuration",
      label: "table_presentation.title",
      grant: "settings.read",
      core: false
    },
    {
      id: "smtp",
      area: "system",
      group: "configuration",
      label: "admin_navigation.smtp",
      grant: "email.read",
      core: false
    },
    {
      id: "configs",
      area: "system",
      group: "configuration",
      label: "admin.configs",
      grant: "settings.read",
      core: false
    },
    { id: "logs", area: "system", group: "logs", label: "admin.logs", grant: "system.read", core: false },
    {
      id: "audit",
      area: "system",
      group: "logs",
      label: "frontend.admin.audit_logs",
      grant: "audit.read",
      core: false
    },
    { id: "tasks", area: "system", group: "tasks", label: "admin.tasks", grant: "system.read", core: false },
    { id: "cron", area: "system", group: "tasks", label: "admin_navigation.cron", grant: "cron.read", core: false },
    { id: "emails", area: "system", group: "email", label: "admin.emails", grant: "email.read", core: false },
    {
      id: "outbox",
      area: "system",
      group: "email",
      label: "frontend.admin_operations.email_outbox",
      grant: "email.read",
      core: false
    },
    { id: "packages", area: "core", group: "development", label: "packages.title", grant: "updates.read", core: true },
    {
      id: "githubCenter",
      area: "core",
      group: "development",
      label: "github_center.title",
      grant: "updates.read",
      core: true
    },
    {
      id: "updates",
      area: "system",
      group: "releases",
      label: "frontend.admin.updates",
      grant: "updates.read",
      core: false
    },
    {
      id: "release-smoke",
      area: "system",
      group: "releases",
      label: "frontend.admin.provider_release_smoke",
      grant: "system.read",
      core: false
    },
    {
      id: "backups",
      area: "system",
      group: "backups",
      label: "frontend.admin.backups",
      grant: "backups.read",
      core: false
    },
    {
      id: "docker",
      area: "core",
      group: "infrastructure",
      label: "docker_inventory.title",
      grant: "docker.read",
      core: true
    },
    {
      id: "loadbalancer",
      area: "core",
      group: "infrastructure",
      label: "loadbalancer.title",
      grant: "loadbalancer.read",
      core: true
    },
    {
      id: "ssh",
      area: "core",
      group: "infrastructure",
      label: "admin_navigation.ssh",
      grant: "system.read",
      core: false
    },
    {
      id: "defense",
      area: "core",
      group: "infrastructure",
      label: "frontend.admin.security_defense_center",
      grant: "security.read",
      core: false
    },
    {
      id: "database",
      area: "core",
      group: "database",
      label: "frontend.core_platform.database_index_health",
      grant: "database.read",
      core: true
    },
    {
      id: "explorer",
      area: "core",
      group: "database",
      label: "database_explorer.title",
      grant: "database.read",
      core: true
    },
    {
      id: "migrations",
      area: "core",
      group: "database",
      label: "frontend.core_platform.migrations",
      grant: "migrations.read",
      core: true
    },
    {
      id: "storage",
      area: "core",
      group: "data",
      label: "frontend.core_platform.storage",
      grant: "storage.read",
      core: true
    },
    {
      id: "retention",
      area: "system",
      group: "tasks",
      label: "cleanup_manager.title",
      grant: "retention.read",
      core: false
    },
    {
      id: "transfer",
      area: "core",
      group: "data",
      label: "frontend.core_platform.import_export",
      grant: "transfer.read",
      core: true
    },
    {
      id: "trash",
      area: "core",
      group: "data",
      label: "frontend.core_platform.trash",
      grant: "trash.read",
      core: true
    },
    {
      id: "api",
      area: "core",
      group: "integrations",
      label: "frontend.core_platform.api_management",
      grant: "api.read",
      core: true,
      aliasOf: "apiMonitor"
    },
    {
      id: "webhooks",
      area: "core",
      group: "integrations",
      label: "frontend.core_platform.webhooks",
      grant: "webhooks.read",
      core: true
    },
    {
      id: "credentials",
      area: "core",
      group: "integrations",
      label: "frontend.core_platform.secrets_credentials",
      grant: "secrets.read",
      core: true
    },
    {
      id: "modules",
      area: "core",
      group: "maintenance",
      label: "frontend.core_platform.modules",
      grant: "modules.read",
      core: true
    },
    {
      id: "features",
      area: "core",
      group: "maintenance",
      label: "frontend.core_platform.feature_flags",
      grant: "features.read",
      core: true
    },
    {
      id: "cache",
      area: "core",
      group: "maintenance",
      label: "frontend.core_platform.cache",
      grant: "cache.read",
      core: true
    },
    {
      id: "redisManager",
      area: "core",
      group: "maintenance",
      label: "redis_manager.title",
      grant: "redis.read",
      core: true
    },
    {
      id: "repair",
      area: "core",
      group: "maintenance",
      label: "frontend.core_platform.repair",
      grant: "repair.read",
      core: true
    },
    {
      id: "codeEditor",
      area: "core",
      group: "development",
      label: "code_editor.title",
      grant: "layout.code",
      core: true
    },
    { id: "assistant", area: "core", group: "development", label: "admin_ai.title", grant: "system.read", core: true },
    {
      id: "permissions",
      area: "users",
      group: "access",
      label: "frontend.core_platform.permissions",
      grant: "permissions.read",
      core: true
    },
    { id: "mobileApp", area: "site", group: "pwa", label: "mobile_app.title", grant: "settings.read", core: false }
  ];
  const url = item =>
    item.aliasOf
      ? "/admin?tab=core&coreTab=" + item.aliasOf + "&apiTab=management"
      : item.core
        ? "/admin?tab=core&coreTab=" + item.id
        : "/admin?tab=" + item.id;
  const selected = () => {
    const q = new URLSearchParams(location.search);
    const id = q.get("tab") === "core" ? q.get("coreTab") : q.get("tab");
    return entries.find(item => item.id === id)?.aliasOf || id;
  };
  const area = id => entries.find(item => item.id === id)?.area;
  const available = (has, role) =>
    entries.filter(
      item =>
        !item.aliasOf &&
        (item.id !== "pusher" || !!globalThis.document?.querySelector("[data-pusher-admin]")) &&
        (item.id !== "ssh" || has("*")) &&
        (!["assistant", "egress", "facebook"].includes(item.id) || role === "admin") &&
        (has(item.grant) || (item.id === "tasks" && (has("tasks.read") || has("jobs.read"))))
    );
  if (typeof module === "object" && module.exports) {
    module.exports = { entries, url, available };
    return;
  }

  const plainClick = event =>
    event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
  const areaLabel = id => App.t(["admin", id].join("."));

  const icons = {
    monitoring: "pulse",
    configuration: "setting-2",
    siteTime: "time",
    tables: "element-11",
    smtp: "sms",
    logs: "document",
    tasks: "calendar-tick",
    email: "sms",
    releases: "rocket",
    backups: "cloud",
    infrastructure: "technology-2",
    data: "folder",
    integrations: "abstract-26",
    development: "code",
    database: "data",
    maintenance: "setting-2",
    users: "people",
    wallets: "wallet",
    deposits: "bank",
    affiliate: "graph-up",
    permissions: "key",
    android: "android",
    automation: "click",
    addons: "category",
    osint: "shield-tick",
    site: "devices",
    seo: "chart-line-up",
    languages: "text-align-center",
    configs: "setting-2",
    notifications: "notification-bing",
    layout: "element-11",
    errorPages: "file-deleted",
    mobileApp: "screen"
  };
  function icon(name) {
    const element = document.createElement("i");
    element.className = "ki-outline ki-" + name;
    element.setAttribute("aria-hidden", "true");
    return element;
  }

  function groupEntries(items, section) {
    const groups = new Map();
    for (const item of items) {
      if (item.area !== section) continue;
      if (!groups.has(item.group)) groups.set(item.group, []);
      groups.get(item.group).push(item);
    }
    return groups;
  }

  function mountPrimary({ root, groups, canView, hasGrant, node, show }) {
    const primary = root.querySelector("[data-admin-primary-tabs]");
    const desktop = window.matchMedia("(min-width: 992px)");
    const orient = () => primary.setAttribute("aria-orientation", desktop.matches ? "vertical" : "horizontal");
    orient();
    desktop.addEventListener("change", orient);
    const entriesForRole = available(hasGrant, root.dataset.adminRole);
    const allowedAreas = new Set(entriesForRole.map(item => item.area));
    for (const item of primary.querySelectorAll("[data-admin-tab]")) {
      const id = item.dataset.adminTab;
      item.hidden = ["system", "core"].includes(id)
        ? !allowedAreas.has(id)
        : id === "users" && hasGrant("permissions.read")
          ? false
          : groups[id]
            ? !groups[id].tabs.some(([key]) => canView(key))
            : !canView(id);
      item.addEventListener("click", event => {
        if (!plainClick(event)) return;
        event.preventDefault();
        show(id);
      });
    }
    mountSearch({ root, groups, canView, hasGrant });
    const mobile = root.querySelector("[data-admin-mobile-drawer]");
    const toggle = root.querySelector("[data-admin-mobile-toggle]");
    const nav = mobile.querySelector("nav");
    const addLink = (host, href, label, view) => {
      const link = node("a", label, "nav-link rounded px-3 py-2 text-break text-gray-800");
      link.href = href;
      link.dataset.adminMobileView = view;
      host.append(link);
    };
    for (const primaryLink of primary.querySelectorAll("[data-admin-tab]:not([hidden])")) {
      const parent = primaryLink.dataset.adminTab;
      const section = node("details", "", "mb-2");
      const sections = groupEntries(entriesForRole, parent);
      const tabs = (groups[parent]?.tabs || []).filter(([id]) => id !== parent && !area(id) && canView(id));
      const href = primaryLink.getAttribute("href");
      const label = primaryLink.textContent.trim();
      const redirect = parent === "system" || (parent === "users" && !canView(parent));
      const landing = redirect && entriesForRole.find(item => item.area === parent);
      if (!tabs.length && !sections.size) {
        addLink(nav, landing ? url(landing) : href, label, landing ? landing.id : parent);
        continue;
      }
      const summary = node("summary", label, "fw-semibold py-2 px-3 cursor-pointer text-break");
      summary.prepend(primaryLink.querySelector("i").cloneNode());
      section.append(summary);
      if (!landing) addLink(section, href, label, parent);
      for (const [id, text] of tabs) addLink(section, "/admin?tab=" + id, text, id);
      for (const [group, items] of sections) {
        if (parent === "system" || parent === "core")
          section.append(node("h3", App.t(["admin_navigation", group].join(".")), "fs-7 text-muted mt-4 mb-1 ps-5"));
        for (const item of items) addLink(section, url(item), App.t(item.label), item.id);
      }
      nav.append(section);
    }
    let drawer;
    const expand = () => toggle.setAttribute("aria-expanded", "true");
    const collapse = () => {
      toggle.setAttribute("aria-expanded", "false");
      if (!desktop.matches && mobile.contains(document.activeElement)) toggle.focus({ preventScroll: true });
    };
    const resize = () => {
      if (desktop.matches) drawer?.hide();
    };
    const open = () => {
      drawer ||= new bootstrap.Offcanvas(mobile);
      drawer.show();
    };
    const hideOnNavigation = event => {
      if (plainClick(event) && event.target.closest("a")) drawer?.hide();
    };
    mobile.addEventListener("show.bs.offcanvas", expand);
    mobile.addEventListener("hidden.bs.offcanvas", collapse);
    toggle.addEventListener("click", open);
    nav.addEventListener("click", hideOnNavigation);
    desktop.addEventListener("change", resize);
    return () => {
      desktop.removeEventListener("change", orient);
      desktop.removeEventListener("change", resize);
      toggle.removeEventListener("click", open);
      nav.removeEventListener("click", hideOnNavigation);
      if (!drawer) return;
      if (mobile.classList.contains("show") || mobile.classList.contains("showing")) {
        mobile.addEventListener("hidden.bs.offcanvas", () => drawer.dispose(), { once: true });
        drawer.hide();
      } else if (mobile.classList.contains("hiding"))
        mobile.addEventListener("hidden.bs.offcanvas", () => drawer.dispose(), { once: true });
      else drawer.dispose();
    };
  }

  function selectMobile(root, view, parent) {
    const nav = root.querySelector("[data-admin-mobile-drawer] nav");
    const links = [...nav.querySelectorAll("[data-admin-mobile-view]")];
    const selectedView = view === "core" ? selected() || view : view;
    const current =
      links.find(link => link.dataset.adminMobileView === selectedView) ||
      links.find(link => link.dataset.adminMobileView === parent);
    for (const link of links) {
      const selected = link === current;
      if (selected) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
      link.classList.toggle("bg-light-primary", selected);
      link.classList.toggle("text-primary", selected);
    }
    const group = current?.closest("details");
    if (group) group.open = true;
  }

  function mountSearch({ root, groups, canView, hasGrant }) {
    const search = root.querySelector("[data-admin-feature-search]");
    const input = search.querySelector("input");
    const panel = search.querySelector(".nav-search-panel");
    const destinations = new Map();
    const shortcuts = [];
    const add = (href, title, context = "", symbol = "setting-2") => {
      const description = context !== title ? context : "";
      destinations.set(href, { href, title, description, icon: "ki-" + symbol });
    };
    for (const tab of root.querySelectorAll("[data-admin-tab]:not([hidden])")) {
      const href = tab.getAttribute("href");
      const title = tab.textContent.trim();
      const symbol = tab.querySelector("i")?.className.match(/\bki-(?!outline\b)[a-z0-9-]+/)?.[0];
      const item = { href, title, icon: symbol };
      shortcuts.push(item);
      destinations.set(href, item);
    }
    for (const [group, { tabs }] of Object.entries(groups)) {
      for (const [id, label] of tabs)
        if (canView(id) && !area(id)) add("/admin?tab=" + id, label, areaLabel(group), icons[id]);
    }
    for (const item of available(hasGrant, root.dataset.adminRole)) {
      const context = [areaLabel(item.area), App.t(["admin_navigation", item.group].join("."))].join(" → ");
      add(url(item), App.t(item.label), context, icons[item.id] || icons[item.group]);
    }
    if (root.dataset.adminRole === "admin" && hasGrant("updates.read"))
      add(
        "/admin?tab=core&coreTab=githubCenter&ciStudio=1",
        App.t("workflow_studio.title"),
        App.t("workflow_studio.search_terms"),
        icons.development
      );
    if (canView("site")) {
      for (const [key, label, grant] of [
        ["basic", App.t("frontend.website.general")],
        ["login", App.t("frontend.login_methods_admin.sign_in_and_captcha")],
        ["announcement", App.t("frontend.website.visitor_announcement")],
        ["email", App.t("frontend.website.email_templates"), "email.read"],
        ["css", "CSS", "layout.read"],
        ["js", "JS", "layout.read"]
      ])
        if (!grant || hasGrant(grant))
          add("/admin?tab=site&siteTab=" + key, label, App.t("frontend.admin.website_settings"));
    }
    if (canView("mobileApp"))
      add("/admin?tab=mobileApp", App.t("admin_navigation.pwa"), App.t("admin.site"), icons.mobileApp);
    const close = () => {
      panel.hidden = true;
      list.reset();
    };
    const list = App.navigationSearch(search, close);
    const show = () => {
      const query = list.normalize(input.value.trim());
      const items = query
        ? [...destinations.values()].filter(item =>
            list.normalize(item.title + " " + (item.description || "")).includes(query)
          )
        : shortcuts;
      list.render(
        items,
        query ? App.t("search.results") : App.t("search.quick_access"),
        App.t("admin_navigation.search_empty")
      );
      panel.hidden = false;
    };
    input.addEventListener("input", show);
    input.addEventListener("focus", show);
    input.addEventListener("click", () => {
      if (panel.hidden) show();
    });
    search.addEventListener("focusout", event => {
      if (!search.contains(event.relatedTarget)) close();
    });
    search.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.key === "Escape" && !panel.hidden) {
        event.preventDefault();
        input.focus();
        close();
      } else if (panel.hidden && ["ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        input.focus();
        show();
      }
    });
  }

  function mount(container, section, current, items) {
    container.replaceChildren();
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "btn btn-light-primary d-lg-none mb-3";
    toggle.textContent = App.t("admin_navigation.menu");
    toggle.prepend(icon("category"));
    const menu = document.createElement("nav");
    menu.className = "offcanvas offcanvas-start admin-group-menu border rounded bg-body p-4";
    menu.tabIndex = -1;
    menu.setAttribute("aria-label", App.t(["admin", section].join(".")));
    const close = document.createElement("button");
    close.type = "button";
    close.className = "btn btn-sm btn-light d-lg-none align-self-end mb-3";
    close.textContent = App.t("common.close");
    const heading = document.createElement("h2");
    heading.className = "admin-group-title";
    heading.textContent = menu.getAttribute("aria-label");
    menu.append(close, heading);
    let drawer,
      visible = false,
      closing = false;
    const desktop = window.matchMedia("(min-width: 992px)");
    const resize = () => {
      if (desktop.matches && visible) drawer?.hide();
    };
    desktop.addEventListener("change", resize);
    menu.addEventListener("show.bs.offcanvas", () => {
      visible = true;
      toggle.setAttribute("aria-expanded", "true");
    });
    menu.addEventListener("hide.bs.offcanvas", () => {
      closing = true;
    });
    menu.addEventListener("hidden.bs.offcanvas", () => {
      closing = false;
      visible = false;
      toggle.setAttribute("aria-expanded", "false");
      if (menu.contains(document.activeElement)) toggle.focus({ preventScroll: true });
    });
    toggle.setAttribute("aria-haspopup", "dialog");
    toggle.setAttribute("aria-expanded", "false");
    menu.id = "admin-group-menu";
    toggle.setAttribute("aria-controls", menu.id);
    toggle.onclick = () => {
      drawer ||= new bootstrap.Offcanvas(menu);
      drawer.show();
    };
    close.onclick = () => drawer?.hide();
    for (const [group, groupItems] of groupEntries(items, section)) {
      const detail = document.createElement("details");
      detail.className = "mb-3";
      detail.open = groupItems.some(item => item.id === current);
      const summary = document.createElement("summary");
      summary.className = "fw-semibold py-2 cursor-pointer";
      summary.textContent = App.t(["admin_navigation", group].join("."));
      summary.prepend(icon(icons[group]));
      detail.append(summary);
      for (const item of groupItems) {
        const link = document.createElement("a");
        link.href = url(item);
        link.className =
          "nav-link rounded py-2 px-3 text-break" +
          (item.id === current ? " active bg-light-primary text-primary" : "");
        link.textContent = App.t(item.label);
        if (item.core) link.dataset.coreTab = item.id;
        else {
          link.dataset.adminSubtab = item.id;
          link.id = "admin-subtab-" + item.id;
        }
        if (item.id === current) link.setAttribute("aria-current", "page");
        link.addEventListener("click", event => {
          if (!plainClick(event)) return;
          event.preventDefault();
          drawer?.hide();
          App.navigate(link.href);
        });
        detail.append(link);
      }
      menu.append(detail);
    }
    container.append(toggle, menu);
    return () => {
      desktop.removeEventListener("change", resize);
      if (drawer && (visible || closing)) {
        menu.addEventListener("hidden.bs.offcanvas", () => drawer.dispose(), { once: true });
        if (visible && !closing) drawer.hide();
      } else drawer?.dispose();
    };
  }
  function overview(panel, items) {
    const title = document.createElement("h2");
    title.textContent = App.t("admin_navigation.overview");
    panel.replaceChildren(title);
    const grid = document.createElement("div");
    grid.className = "row g-4 admin-tool-grid";
    panel.append(grid);
    for (const [group, groupItems] of groupEntries(items, "core")) {
      const card = document.createElement("section");
      card.className = "col-12 col-xl-6";
      const body = document.createElement("div");
      body.className = "card border h-100 p-5";
      const heading = document.createElement("h3");
      heading.textContent = App.t(["admin_navigation", group].join("."));
      heading.prepend(icon(icons[group]));
      body.append(heading);
      for (const item of groupItems) {
        const link = document.createElement("a");
        link.href = url(item);
        link.className = "d-block py-2";
        link.textContent = App.t(item.label);
        link.append(icon("arrow-right"));
        body.append(link);
      }
      card.append(body);
      grid.append(card);
    }
  }
  function decorate(ctx, current) {
    const { root, subtabs, groups, node, parentTab, canView, hasGrant, show } = ctx;
    const section = parentTab(current);
    const entry = window.AdminNavigation.entries.find(
      item => item.id === (current === "core" ? window.AdminNavigation.selected() : current)
    );
    const breadcrumb = root.querySelector("[data-admin-breadcrumb]");
    const rail = root.querySelector(".admin-workspace-rail");
    const layout = root.querySelector(".admin-group-layout");
    breadcrumb.hidden = current === "overview";
    const crumbs = node("ol", "", "breadcrumb breadcrumb-dot text-break mb-0");
    const addCrumb = (label, href, currentPage = false) => {
      const item = node("li", href ? "" : label, "breadcrumb-item");
      if (href) {
        const link = node("a", label, "link-primary");
        link.href = href;
        item.append(link);
      }
      if (currentPage) item.setAttribute("aria-current", "page");
      crumbs.append(item);
    };
    if (section !== "overview") addCrumb(App.t("admin.overview"), "/admin?tab=overview");
    if (entry || section !== current) addCrumb(areaLabel(section), "/admin?tab=" + section);
    if (entry) addCrumb(App.t(["admin_navigation", entry.group].join(".")));
    addCrumb(
      entry
        ? App.t(entry.label)
        : current === "core" && selected() === "guide"
          ? App.t("core_help.title")
          : groups[section]?.tabs.find(([id]) => id === current)?.[1] || areaLabel(current),
      null,
      true
    );
    crumbs.lastElementChild.id = "admin-current-page";
    breadcrumb.replaceChildren(crumbs);
    if (["system", "core"].includes(section)) {
      subtabs.classList.remove("d-none");
      subtabs.classList.add("admin-group-sidebar");
      rail.prepend(subtabs);
      return window.AdminNavigation.mount(
        subtabs,
        section,
        current === "core" ? window.AdminNavigation.selected() : current,
        window.AdminNavigation.available(hasGrant, root.dataset.adminRole)
      );
    }
    subtabs.classList.remove("admin-group-sidebar");
    if (subtabs.parentElement !== layout) layout.prepend(subtabs);
    const parent = parentTab(current);
    const group = groups[parent];
    subtabs.replaceChildren();
    subtabs.classList.toggle("d-none", !group);
    if (!group) return;
    const scroll = node("div", "", "overflow-auto pb-1");
    const nav = node("div", "", "nav nav-pills flex-nowrap gap-2");
    nav.dataset.adminSubtabs = parent;
    nav.setAttribute("role", "tablist");
    nav.setAttribute("aria-label", root.querySelector('[data-admin-tab="' + parent + '"]')?.textContent || "");
    for (const [id, label] of group.tabs.filter(
      ([id]) => canView(id) && (!window.AdminNavigation.area(id) || window.AdminNavigation.area(id) === parent)
    )) {
      const item = node("button", label, "nav-link text-nowrap flex-shrink-0" + (id === current ? " active" : ""));
      item.type = "button";
      item.dataset.adminSubtab = id;
      item.id = "admin-subtab-" + id;
      item.setAttribute("role", "tab");
      item.setAttribute("aria-controls", "admin-main-panel");
      item.setAttribute("aria-selected", String(id === current));
      item.tabIndex = id === current ? 0 : -1;
      item.addEventListener("click", () => show(id));
      nav.append(item);
    }
    if (parent === "users" && hasGrant("permissions.read")) {
      const link = node("a", App.t("frontend.core_platform.permissions"), "nav-link text-nowrap");
      link.href = "/admin?tab=core&coreTab=permissions";
      link.dataset.adminSubtab = "permissions";
      link.dataset.coreTab = "permissions";
      link.id = "admin-subtab-permissions";
      link.setAttribute("role", "tab");
      link.setAttribute("aria-controls", "admin-main-panel");
      link.setAttribute("aria-selected", String(current === "core"));
      link.tabIndex = current === "core" ? 0 : -1;
      if (current === "core") {
        link.classList.add("active");
        link.setAttribute("aria-current", "page");
      }
      nav.append(link);
    }
    for (const item of nav.children) item.prepend(icon(icons[item.dataset.adminSubtab]));
    scroll.append(nav);
    subtabs.append(scroll);
    // Keep the current deep link visible without scrolling the whole document.
    const active = nav.querySelector(".active");
    if (!active) return;
    const reveal = () => {
      const bounds = scroll.getBoundingClientRect();
      const tab = active.getBoundingClientRect();
      if (tab.left < bounds.left || tab.right > bounds.right)
        scroll.scrollLeft += tab.left - bounds.left - (bounds.width - tab.width) / 2;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(scroll);
    observer.observe(nav);
    return () => observer.disconnect();
  }

  function initialRedirect(requested, has, role) {
    const items = available(has, role);
    const query = new URLSearchParams(location.search);
    const siteTab = query.get("siteTab");
    if (requested === "site" && ["tables", "smtp"].includes(siteTab) && items.some(item => item.id === siteTab)) {
      query.set("tab", siteTab);
      query.delete("siteTab");
      return "/admin?" + query.toString();
    }
    if (
      has("jobs.read") &&
      (requested === "jobs" ||
        (requested === "core" &&
          (query.get("coreTab") === "jobs" || (query.get("coreTab") === "guide" && query.get("guide") === "jobs"))))
    ) {
      if (query.get("coreTab") === "guide") return "/admin?tab=systemGuide&guide=tasks";
      query.set("tab", "tasks");
      query.set("taskTab", "queue");
      query.delete("coreTab");
      return "/admin?" + query.toString();
    }
    if (requested === "nginx" && has("nginx.read")) return url(entries.find(item => item.id === "nginx"));
    if (
      requested === "systemGuide" &&
      new URLSearchParams(location.search).get("guide") === "nginx" &&
      has("nginx.read")
    )
      return "/admin?tab=core&coreTab=guide&guide=nginx";
    const first =
      requested === "system"
        ? items.find(item => item.area === "system")
        : requested === "users" && !has("users.read")
          ? items.find(item => item.area === "users")
          : requested === "core" && !selected() && !items.some(item => item.area === "core")
            ? items.find(item => item.core)
            : null;
    return first?.core || (first?.id === "tasks" && has("jobs.read")) ? url(first) : null;
  }
  window.AdminNavigation = {
    initialRedirect,
    decorate,
    entries,
    url,
    selected,
    area,
    available,
    mount,
    overview,
    mountPrimary,
    selectMobile
  };
})();
