"use strict";

window.renderCoreCache = async ({
  has,
  host,
  loadScript,
  node,
  request,
  root,
  summary,
  tableShell,
  vi,
  isActive,
  onCleanup
}) => {
  const [state] = await Promise.all([
    request("/api/admin/core/cache"),
    loadScript("/api/admin/assets/js/admin-cache-rebuild.js")
  ]);
  if (!isActive()) return;

  const ttl = value => {
    const ms = Number(value) || 0;
    if (!ms) return App.t("frontend.core_platform.no_expiry");
    if (ms < 1000) return ms + " ms";
    if (ms < 60000) return Math.round(ms / 1000) + "s";
    if (ms < 3600000) return Math.round(ms / 60000) + "m";
    return Math.round((ms / 3600000) * 10) / 10 + "h";
  };

  if (has("redis.read")) {
    const link = node("a", App.t("redis_manager.title"), "btn btn-light-primary btn-sm mb-4");
    link.href = "/admin?tab=core&coreTab=redisManager";
    host.append(link);
  }
  const redis = state.distributed || {};
  const driverLabel =
    state.driver === "redis"
      ? state.fallback
        ? App.t("frontend.core_platform.redis_memory_fallback")
        : App.t("frontend.core_platform.redis_shared_cache")
      : App.t("frontend.core_platform.local_memory");
  const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
  const info = node("div");
  info.append(node("h3", App.t("frontend.core_platform.cache_groups"), "fs-4 fw-bold mb-0"));
  toolbar.append(info);

  host.append(toolbar);
  const rebuild = window.mountCacheRebuild(host, { request, isActive });
  if (has("cache.write")) {
    const rebuildAll = node("button", App.t("frontend.core_platform.rebuild_all"), "btn btn-sm btn-primary");
    rebuildAll.type = "button";
    rebuildAll.onclick = () => rebuild.run();
    toolbar.append(rebuildAll);
  }

  host.append(
    summary([
      [App.t("frontend.core_platform.driver"), driverLabel, "primary"],
      [
        "Redis",
        redis.configured
          ? redis.connected
            ? App.t("frontend.core_platform.cc4_online")
            : App.t("frontend.core_platform.memory_fallback")
          : App.t("activity.disabled"),
        redis.connected ? "success" : redis.configured ? "warning" : "secondary"
      ],
      [App.t("frontend.core_platform.l1_entries"), state.totalEntries, "info"],
      [
        App.t("frontend.core_platform.l1_hit_rate"),
        state.hitRate == null ? "—" : state.hitRate + "%",
        state.hitRate == null || state.hitRate >= 50 ? "success" : "warning"
      ]
    ])
  );

  const cacheNote = redis.configured
    ? App.t("frontend.core_platform.redis_l2_hit_miss_writes_invalidations_latency_ms_there_are_l1_na", {
        value: redis.hits || 0,
        value2: redis.misses || 0,
        value3: redis.writes || 0,
        value4: redis.invalidations || 0,
        value5: redis.latencyMs ?? "—",
        namespaces: state.namespaces
      })
    : App.t("frontend.core_platform.using_memory_only_with_namespaces_enable_cache_driver_redis_to_sh", {
        namespaces: state.namespaces
      });
  host.append(node("div", cacheNote, "alert alert-light-primary mb-6"));

  const shell = tableShell([
    App.t("frontend.core_platform.cache_group"),
    App.t("frontend.core_platform.entries"),
    "TTL",
    App.t("frontend.core_platform.limit"),
    App.t("frontend.core_platform.hits_misses"),
    App.t("frontend.core_platform.hit_rate"),
    App.t("frontend.core_platform.evict_expire"),
    App.t("login_security.actions")
  ]);

  const renderRow = item => {
    const tr = node("tr");
    tr.append(
      node("td", item.namespace, "fw-bold font-monospace"),
      node("td", String(item.entries)),
      node("td", ttl(item.ttlMs), "text-nowrap"),
      node("td", String(item.maxEntries)),
      node("td", item.hits + " / " + item.misses, "text-nowrap"),
      node("td", item.hitRate == null ? "—" : item.hitRate + "%"),
      node("td", item.evictions + " / " + item.expirations, "text-nowrap")
    );
    const actions = node("td");
    if (has("cache.write")) {
      actions.append(
        App.actionMenu(
          [
            {
              label: App.t("frontend.core_platform.rebuild_namespace"),
              action: () => rebuild.run(item.namespace)
            }
          ],
          { label: App.t("login_security.actions") }
        )
      );
    } else actions.append("—");
    tr.append(actions);
    return tr;
  };

  host.append(shell.wrap);
  const pager = App.ui.snapshotTable({
    tableId: "admin.core-cache-namespaces",
    target: shell.body,
    items: state.items || [],
    searchText: item => item.namespace,
    isActive,
    append: (items, { target }) => target.append(...items.map(renderRow))
  });
  let stopMonitor, stopInspector;
  onCleanup(() => {
    pager.destroy();
    rebuild.destroy();
    stopMonitor?.();
    stopInspector?.();
  });
  await Promise.all([
    loadScript("/api/admin/assets/js/admin-cache-monitor.js"),
    loadScript("/api/admin/assets/js/admin-operations-tools.js")
  ]);
  if (isActive()) {
    stopMonitor = window.renderAdminCacheMonitor(host, vi, isActive);
    const inspectHost = node("div");
    host.append(inspectHost);
    stopInspector = await window.renderAdminOperationsTool(inspectHost, {
      kind: "redis",
      has,
      isAdmin: root?.dataset.adminRole === "admin",
      alive: isActive
    });
    if (!isActive()) stopInspector?.();
  }
};
