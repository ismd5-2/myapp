"use strict";

window.renderCorePlatform = async (panel, vi, loadScript, moduleContext = {}) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (url, options) => (await App.request(url, options)).data;
  const root = document.querySelector("[data-admin-root]");
  const allowed = JSON.parse(root?.dataset.adminGrants || "[]");
  const has = grant =>
    allowed.includes("*") ||
    allowed.includes(grant) ||
    (grant.endsWith(".read") && allowed.includes(grant.replace(/\.read$/, ".write")));
  const fmt = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const bytes = value => {
    const size = Number(value) || 0;
    if (size < 1024) return size + " B";
    if (size < 1024 ** 2) return (size / 1024).toFixed(1) + " KB";
    if (size < 1024 ** 3) return (size / 1024 ** 2).toFixed(1) + " MB";
    return (size / 1024 ** 3).toFixed(2) + " GB";
  };
  const badge = (text, kind = "secondary") => node("span", text, "badge badge-light-" + kind);
  const input = (type = "text") => {
    const el = document.createElement("input");
    el.type = type;
    el.className = "form-control";
    return el;
  };
  const field = (label, control, cls = "col-md-6") => {
    const col = node("div", "", cls);
    col.append(node("label", label, "form-label fw-semibold"), control);
    return col;
  };
  const tableShell = headers => {
    const wrap = node("div", "", "table-responsive");
    const table = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
    const thead = node("thead");
    const tr = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
    headers.forEach(label => tr.append(node("th", label)));
    thead.append(tr);
    const body = node("tbody");
    table.append(thead, body);
    wrap.append(table);
    return { wrap, table, body };
  };
  const summary = values => {
    const row = node("div", "", "row g-4 mb-6 admin-metrics");
    for (const [label, value, color = "primary"] of values) {
      const col = node("div", "", "col-6 col-xl-3");
      const card = node("div", "", "card card-flush border border-gray-200 h-100");
      const body = node("div", "", "card-body p-5");
      body.append(
        node("div", label, "text-muted fs-7 fw-semibold mb-2"),
        node("div", String(value), "fs-2 fw-bold text-" + color)
      );
      card.append(body);
      col.append(card);
      row.append(col);
    }
    return row;
  };

  let destroyed = false;
  let activeCleanup = null;
  let viewGeneration = 0;
  let current = "";

  const host = node("div");
  const inspectorHost = node("div");
  panel.replaceChildren();
  const canInspect = [
    "audit.read",
    "incidents.read",
    "system.read",
    "jobs.read",
    "repair.read",
    "users.read",
    "backups.read"
  ].some(has);
  if (canInspect) {
    await loadScript("/api/admin/assets/js/operation-inspector.js");
  }
  const stopInspector = canInspect ? window.mountOperationInspector(inspectorHost) : null;

  const head = node("div", "", "admin-view-heading mb-5");
  const selected = window.AdminNavigation.selected();
  const entry = window.AdminNavigation.entries.find(item => item.id === selected);
  const title = node(
    "h2",
    App.t(entry?.label || (selected === "guide" ? "core_help.title" : "admin.core")),
    "me-auto mb-0"
  );
  const helpButton = node("button", App.t("core_help.open"), "btn btn-sm btn-light-primary");
  helpButton.type = "button";
  const helpIcon = node("i", "", "ki-outline ki-book-open");
  helpIcon.setAttribute("aria-hidden", "true");
  helpButton.prepend(helpIcon);
  helpButton.addEventListener("click", () => {
    if (current === "guide") return;
    const url = new URL(location.href);
    url.searchParams.set("tab", "core");
    url.searchParams.set("coreTab", "guide");
    url.searchParams.set("guide", current);
    App.navigate(url.href);
  });
  head.append(title);
  if (canInspect) {
    inspectorHost.className = "admin-inspector";
    head.append(inspectorHost);
  }
  head.append(helpButton);
  // Context help remains available without a second navigation strip.
  panel.append(head);

  const tabs = [
    ["management", App.t("management.title"), "modules.read"],
    ...(root?.dataset.adminRole === "admin" ? [["egress", App.t("egress.title"), "secrets.read"]] : []),
    ["nginx", App.t("nginx_manager.title"), "nginx.read"],
    ["cloudflare", App.t("cloudflare_manager.title"), "cloudflare.read"],
    ["vpsCapacity", App.t("admin_ops.capacity_title"), "capacity.read"],
    ["browserStorage", App.t("admin_ops.browser_title"), "storage.read"],
    ["codeEditor", App.t("code_editor.title"), "layout.code"],
    ["packages", App.t("packages.title"), "updates.read"],
    ["githubCenter", App.t("github_center.title"), "updates.read"],
    ...(root?.dataset.adminRole === "admin" ? [["assistant", App.t("admin_ai.title"), "system.read"]] : []),
    ["permissions", App.t("frontend.core_platform.permissions"), "permissions.read"],
    ["credentials", App.t("frontend.core_platform.secrets_credentials"), "secrets.read"],
    ["loadbalancer", App.t("loadbalancer.title"), "loadbalancer.read"],
    ["docker", App.t("docker_inventory.title"), "docker.read"],
    ["transfer", App.t("frontend.core_platform.import_export"), "transfer.read"],
    ["trash", App.t("frontend.core_platform.trash"), "trash.read"],
    ["api", App.t("frontend.core_platform.api_management"), "api.read"],
    ...(root?.querySelector("[data-pusher-admin]") ? [["pusher", App.t("rt.title"), "api.read"]] : []),
    ["fcm", App.t("fcm.title"), "secrets.read"],
    ["zalo", App.t("zalo.title"), "zalo.read"],
    ["telegram", App.t("telegram.title"), "telegram.read"],
    ...(root?.dataset.adminRole === "admin" ? [["facebook", App.t("mcp.fbTitle"), "mcp.write"]] : []),
    ["mcp", App.t("mcp.title"), "mcp.read"],
    ["apiMonitor", App.t("frontend.core_platform.api_monitor"), "api.read"],
    ["webhooks", App.t("frontend.core_platform.webhooks"), "webhooks.read"],
    ["modules", App.t("frontend.core_platform.modules"), "modules.read"],
    ["cache", App.t("frontend.core_platform.cache"), "cache.read"],
    ["redisManager", App.t("redis_manager.title"), "redis.read"],
    ["database", App.t("frontend.core_platform.database_index_health"), "database.read"],
    ["explorer", App.t("database_explorer.title"), "database.read"],
    ["repair", App.t("frontend.core_platform.repair"), "repair.read"],
    ["storage", App.t("frontend.core_platform.storage"), "storage.read"],
    ["migrations", App.t("frontend.core_platform.migrations"), "migrations.read"],
    ["features", App.t("frontend.core_platform.feature_flags"), "features.read"],
    ["incidents", App.t("frontend.core_platform.incidents"), "incidents.read"],
    ["tracing", App.t("trace_monitor.title"), "system.read"]
  ].filter(([, , grant]) => has(grant));
  if (tabs.length) tabs.push(["guide", App.t("core_help.title"), null]);

  panel.append(host);

  function setActive(id) {
    current = id;
    helpButton.hidden = id === "guide";
  }

  function cleanup() {
    App.ui?.unmount(host);
    viewGeneration++;
    activeCleanup?.();
    activeCleanup = null;
  }

  async function renderRepair() {
    const generation = viewGeneration;
    await Promise.all([
      loadScript("/api/admin/assets/js/repair-center.js"),
      loadScript("/api/admin/assets/js/repair-recovery.js")
    ]);
    if (destroyed || current !== "repair" || generation !== viewGeneration || !host.isConnected) return;
    own("repair", await window.renderRepairCenter(host, { has, fmt, alive: () => !destroyed && current === "repair" }));
  }

  async function renderRetention() {
    await loadScript("/api/admin/assets/js/retention-manager.js");
    own(
      "retention",
      await window.renderRetentionManager(host, { has, active: () => !destroyed && current === "retention" })
    );
  }

  const own = (id, dispose) => {
    if (destroyed || current !== id || !host.isConnected) dispose?.();
    else activeCleanup = dispose;
  };

  async function show(id, force = false) {
    if (destroyed) return;
    cleanup();
    setActive(id);
    const generation = viewGeneration;
    host.replaceChildren();
    const isActive = () => !destroyed && current === id && generation === viewGeneration && host.isConnected;
    const context = {
      host,
      root,
      vi,
      node,
      badge,
      field,
      input,
      fmt,
      bytes,
      summary,
      tableShell,
      has,
      request,
      loadScript,
      show,
      force,
      isActive,
      onCleanup(dispose) {
        if (isActive()) activeCleanup = dispose;
        else dispose();
      }
    };
    try {
      if (id === "management") {
        const generation = viewGeneration;
        await loadScript("/api/admin/assets/js/management.js");
        if (destroyed || current !== id || generation !== viewGeneration) return;
        const managed = node("div");
        host.append(managed);
        const dispose = await window.renderManagement(managed);
        if (destroyed || current !== id || generation !== viewGeneration) dispose?.();
        else activeCleanup = dispose;
      } else if (id === "guide") {
        const available = tabs.filter(([tab]) => tab !== "guide");
        const topic = new URLSearchParams(location.search).get("guide");
        window.renderCorePlatformGuide(host, available, topic);
      } else if (id === "docker") {
        for (const script of [
          "/api/admin/assets/js/log-formatter.js",
          "/api/admin/assets/js/admin-docker.js",
          "/api/admin/assets/js/admin-docker-detail.js",
          "/api/admin/assets/js/admin-docker-operations.js",
          "/api/admin/assets/js/admin-docker-build.js"
        ])
          await loadScript(script);
        if (!destroyed && current === id && host.isConnected)
          own(
            id,
            window.renderDockerInventory(host, {
              canResources: root?.dataset.adminRole === "admin",
              canFleet: has("loadbalancer.read"),
              canLogs: has("docker.logs"),
              canOperate: has("docker.operate"),
              canDeploy: has("docker.deploy")
            })
          );
      } else if (id === "cloudflare") {
        await loadScript("/api/admin/assets/js/admin/cloudflare-manager.js");
        if (!destroyed && current === id && host.isConnected) own(id, window.mountCloudflareManager(host, { has }));
      } else if (id === "egress") {
        await loadScript("/api/admin/assets/js/egress.js");
        const active = () => !destroyed && current === id && generation === viewGeneration && host.isConnected;
        if (active()) own(id, window.renderEgress(host, active, tableShell));
      } else if (id === "nginx") {
        await loadScript("/api/admin/assets/js/admin/nginx.js");
        if (destroyed || current !== id || !host.isConnected) return;
        const button =
          moduleContext.button ||
          ((text, onClick, cls = "btn btn-sm btn-light-primary") => {
            const el = node("button", text, cls);
            el.type = "button";
            el.addEventListener("click", onClick);
            return el;
          });
        const instance = window.AdminModuleRegistry.factories.nginx({
          ...moduleContext,
          coreEmbed: true,
          panel: host,
          node,
          button,
          request: moduleContext.request || request,
          loadScript,
          hasGrant: has
        });
        own(id, () => instance.cleanup());
        await instance.views.nginx();
      } else if (id === "vpsCapacity") {
        await loadScript("/api/admin/assets/js/admin-operations-tools.js");
        own(
          id,
          await window.renderAdminOperationsTool(host, {
            kind: "capacity",
            has,
            alive: () => !destroyed && current === id
          })
        );
      } else if (id === "browserStorage") {
        await loadScript("/api/admin/assets/js/admin-browser-storage.js");
        own(id, await window.renderBrowserStorage(host, { has, alive: () => !destroyed && current === id }));
      } else if (id === "packages") {
        await loadScript("/api/admin/assets/js/packages.js");
        const active = () => !destroyed && current === id && generation === viewGeneration && host.isConnected;
        if (active()) own(id, window.renderPackages(host, active, tableShell, summary));
      } else if (id === "githubCenter") {
        await loadScript("/api/admin/assets/js/admin-github-center.js");
        if (destroyed || current !== id || !host.isConnected) return;
        own(id, window.renderGithubCenter(host, { vi, has, loadScript }));
      } else if (id === "codeEditor") {
        own(id, await window.renderCodeEditor(host, () => !destroyed && current === "codeEditor", loadScript));
      } else if (id === "assistant") {
        const dispose = await window.renderAdminAssistant(host, () => !destroyed && current === "assistant");
        if (destroyed || current !== id || !host.isConnected) dispose?.();
        else activeCleanup = dispose;
      } else if (id === "permissions") await window.renderCorePermissions(context);
      else if (id === "credentials") {
        const active = () => !destroyed && current === id && generation === viewGeneration && host.isConnected;
        await loadScript("/api/admin/assets/js/keyring-center.js");
        if (active()) own(id, window.renderCredentials(host, vi, has, active));
      } else if (id === "transfer")
        own(id, await window.renderDataTransfer(host, vi, has, () => !destroyed && current === "transfer"));
      else if (id === "trash")
        own(id, await window.renderTrash(host, vi, has, () => !destroyed && current === "trash"));
      else if (id === "fcm") {
        await loadScript("/api/admin/assets/js/fcm.js");
        const active = () => !destroyed && current === id && generation === viewGeneration && host.isConnected;
        if (active()) own(id, window.renderFcm(host, active, tableShell));
      } else if (id === "zalo" || id === "telegram") {
        await Promise.all([
          loadScript("/api/admin/assets/js/zalo.js"),
          loadScript("/api/admin/assets/js/zalo-photo.js"),
          loadScript("/api/admin/assets/js/zalo-format.js"),
          loadScript("/api/admin/assets/js/zalo-composer.js")
        ]);
        const active = () => !destroyed && current === id && generation === viewGeneration && host.isConnected;
        if (active()) own(id, window.renderZalo(host, active, id));
      } else if (id === "facebook") {
        await Promise.all([
          loadScript("/api/admin/assets/js/zalo-photo.js"),
          loadScript("/api/admin/assets/js/facebook-tools.js"),
          loadScript("/api/admin/assets/js/facebook.js")
        ]);
        const active = () => !destroyed && current === id && generation === viewGeneration && host.isConnected;
        if (active()) own(id, window.renderFacebook(host, active));
      } else if (id === "mcp") {
        await Promise.all([
          loadScript("/api/admin/assets/js/mcp.js"),
          loadScript("/api/admin/assets/js/mcp-zalo.js"),
          loadScript("/api/admin/assets/js/mcp-desk.js"),
          loadScript("/api/admin/assets/js/mcp-chatgpt.js"),
          loadScript("/api/admin/assets/js/mcp-workspace.js")
        ]);
        const active = () => !destroyed && current === id && generation === viewGeneration && host.isConnected;
        if (active()) own(id, window.renderMcp(host, active));
      } else if (id === "pusher") {
        await loadScript("/js/realtime-apps.js");
        if (destroyed || current !== id || generation !== viewGeneration || !host.isConnected) return;
        host.append(root.querySelector("[data-pusher-admin]").content.cloneNode(true));
        own(id, window.mountPusherApps(host.querySelector("[data-rt-apps]")));
      } else if (id === "api" || id === "apiMonitor") {
        await loadScript("/api/admin/assets/js/api-monitor.js");
        if (!destroyed && current === id && host.isConnected)
          own(
            id,
            await window.renderApiMonitor(host, vi, has("api.write"), () => !destroyed && current === id, {
              has,
              loadScript,
              initialTab: id === "api" ? "management" : new URLSearchParams(location.search).get("apiTab")
            })
          );
      } else if (id === "webhooks")
        own(id, await window.renderWebhooks(host, vi, has, () => !destroyed && current === "webhooks"));
      else if (id === "modules") await window.renderCoreModules(context);
      else if (id === "cache") await window.renderCoreCache(context);
      else if (id === "redisManager") {
        await Promise.all(
          ["redis-manager", "redis-editor", "redis-operations"].map(file =>
            loadScript("/api/admin/assets/js/" + file + ".js")
          )
        );
        const active = () => !destroyed && current === id && generation === viewGeneration && host.isConnected;
        if (active())
          own(
            id,
            window.mountRedisManager(host, {
              has,
              request,
              fmt,
              bytes,
              tableShell,
              summary,
              node,
              badge,
              field,
              active
            })
          );
      } else if (id === "database") {
        await window.renderCoreDatabase(context);
        const stopDatabase = activeCleanup;
        if (has("database.performance.read") && isActive()) {
          await loadScript("/api/admin/assets/js/admin-operations-tools.js");
          if (!isActive()) return;
          const inspectHost = node("div");
          host.append(inspectHost);
          const stopPerformance = await window.renderAdminOperationsTool(inspectHost, {
            kind: "database",
            has,
            alive: () => !destroyed && current === id
          });
          if (!isActive()) return stopPerformance?.();
          own(id, () => {
            stopDatabase?.();
            stopPerformance?.();
          });
        }
      } else if (id === "explorer") {
        const dispose = await window.renderDatabaseExplorer(host, () => !destroyed && current === "explorer", has);
        if (destroyed || current !== id || !host.isConnected) dispose?.();
        else activeCleanup = dispose;
      } else if (id === "loadbalancer") await window.renderCoreLoadBalancer(context);
      else if (id === "repair") await renderRepair();
      else if (id === "storage") await window.renderCoreStorage(context);
      else if (id === "retention") await renderRetention();
      else if (id === "migrations") await window.renderCoreMigrations(context);
      else if (id === "features") await window.renderCoreFeatures(context);
      else if (id === "incidents") await window.renderCoreIncidents(context);
      else if (id === "tracing") own(id, window.renderTraceMonitor(host, vi, has("system.write"), has("api.read")));
    } catch (error) {
      if (!destroyed && current === id && generation === viewGeneration && host.isConnected) {
        App.toast(error.message, true);
        host.append(
          node("div", App.t("frontend.core_platform.unable_to_load_core_platform_data"), "alert alert-light-danger")
        );
      }
    }
  }

  if (
    !tabs.length &&
    !window.AdminNavigation.available(has, root?.dataset.adminRole).some(item => item.area === "core")
  ) {
    host.append(
      node(
        "div",
        App.t("frontend.core_platform.you_do_not_have_access_to_the_core_platform"),
        "alert alert-light-warning"
      )
    );
  } else {
    const requestedCoreTab = new URLSearchParams(location.search).get("coreTab");
    if (requestedCoreTab && tabs.some(([id]) => id === requestedCoreTab)) await show(requestedCoreTab);
    else window.AdminNavigation.overview(host, window.AdminNavigation.available(has, root?.dataset.adminRole));
  }

  return () => {
    destroyed = true;
    stopInspector?.();
    inspectorHost.remove();
    cleanup();
  };
};
