"use strict";

window.renderCoreModules = async ({
  badge,
  fmt,
  host,
  node,
  request,
  show,
  summary,
  tableShell,
  force,
  isActive,
  onCleanup
}) => {
  const state = await request("/api/admin/core/modules" + (force ? "?force=1" : ""));
  if (!isActive()) return;

  const statusColor = status =>
    ({
      healthy: "success",
      degraded: "danger",
      disabled: "secondary"
    })[status] || "secondary";
  const statusLabel = status =>
    ({
      healthy: App.t("frontend.core_platform.healthy"),
      degraded: App.t("frontend.core_platform.degraded"),
      disabled: App.t("frontend.core_platform.disabled")
    })[status] || status;
  const byId = new Map(state.items.map(item => [item.id, item]));
  const recoveryState = new Map((state.autoRecovery?.items || []).map(item => [item.moduleId, item]));
  const recoveryPolicy = new Map((state.autoRecovery?.safePolicies || []).map(item => [item.moduleId, item]));
  const recoveryLabel = value =>
    ({
      healthy: App.t("frontend.core_platform.ready"),
      observing: App.t("frontend.core_platform.observing"),
      blocked: App.t("frontend.core_platform.blocked_by_dependency"),
      cooldown: "Cooldown",
      recovering: App.t("frontend.core_platform.recovering"),
      circuit_open: App.t("frontend.core_platform.circuit_open")
    })[value] || value;
  const recoveryColor = value =>
    ({
      healthy: "success",
      observing: "warning",
      blocked: "secondary",
      cooldown: "info",
      recovering: "primary",
      circuit_open: "danger"
    })[value] || "secondary";
  const reasonLabel = reason => {
    if (!reason) return "";
    if (reason.startsWith("dependency:")) {
      const [, id, status] = reason.split(":");
      return App.t("frontend.core_platform.dependency_issue") + id + " (" + status + ")";
    }
    return (
      {
        database_disconnected: App.t("frontend.core_platform.mongodb_disconnected"),
        config_not_loaded: App.t("frontend.core_platform.config_not_loaded"),
        permissions_empty: App.t("frontend.core_platform.no_permission_grants"),
        no_job_handlers: App.t("frontend.core_platform.no_job_handlers"),
        migration_failed: App.t("frontend.core_platform.migration_failed"),
        migration_drift: App.t("frontend.core_platform.migration_checksum_drift"),
        storage_driver_unsupported: App.t("frontend.core_platform.storage_driver_is_not_supported"),
        storage_unavailable: App.t("frontend.core_platform.storage_unavailable"),
        retention_invalid: App.t("frontend.core_platform.invalid_retention_config"),
        realtime_not_initialized: App.t("frontend.core_platform.realtime_not_initialized"),
        disabled_by_config: App.t("frontend.core_platform.disabled_by_configuration"),
        smtp_not_configured: App.t("frontend.core_platform.smtp_is_not_configured"),
        addon_errors_present: App.t("frontend.core_platform.one_or_more_addons_report_errors"),
        addon_disabled: App.t("frontend.core_platform.addon_is_disabled"),
        core_incompatible: App.t("frontend.core_platform.incompatible_with_current_core"),
        addon_last_error: App.t("frontend.core_platform.addon_has_a_recorded_error"),
        health_check_failed: App.t("frontend.core_platform.health_check_failed"),
        circuit_open: App.t("frontend.core_platform.circuit_breaker_is_open")
      }[reason] || reason
    );
  };
  const detailText = details => {
    if (!details || typeof details !== "object") return "—";
    const preferred = [
      "enabled",
      "total",
      "failed",
      "drift",
      "pending",
      "handlers",
      "connections",
      "groups",
      "keys",
      "driver",
      "host",
      "port",
      "permissions",
      "native",
      "homepage",
      "lastError",
      "entries",
      "namespaces",
      "hitRate",
      "policies",
      "circuits"
    ];
    const entries = [];
    for (const key of preferred) {
      if (!Object.hasOwn(details, key) || details[key] === "" || details[key] == null) continue;
      entries.push(key + ": " + String(details[key]));
    }
    return entries.length ? entries.join(" · ") : "—";
  };

  const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
  const meta = node("div");
  meta.append(
    node("div", App.t("frontend.core_platform.core_v") + state.coreVersion, "fw-bold text-gray-900"),
    node("div", App.t("frontend.core_platform.checked_at") + fmt(state.checkedAt), "text-muted fs-8")
  );
  const refresh = node("button", App.t("frontend.core_platform.recheck"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  refresh.addEventListener("click", async () => {
    refresh.disabled = true;
    try {
      await show("modules", true);
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      refresh.disabled = false;
    }
  });
  toolbar.append(meta, refresh);
  host.append(toolbar);

  host.append(
    summary([
      [App.t("frontend.core_platform.total_modules"), state.summary.total, "primary"],
      [App.t("frontend.core_platform.healthy"), state.summary.healthy, "success"],
      [App.t("frontend.core_platform.degraded"), state.summary.degraded, state.summary.degraded ? "danger" : "success"],
      [App.t("frontend.core_platform.disabled"), state.summary.disabled, "secondary"]
    ])
  );

  const recovery = state.autoRecovery || {};
  const circuits = (recovery.items || []).filter(item => item.state === "circuit_open").length;
  const recovering = (recovery.items || []).filter(item => item.state === "recovering").length;
  host.append(
    node(
      "div",
      recovery.enabled
        ? App.t("frontend.core_platform.auto_recovery_is_enabled_only_low_risk_policies_may_run_automatic", {
            value: recovery.safePolicies?.length || 0,
            value2: recovery.failuresRequired || 0,
            value3: Math.round((recovery.cooldownSeconds || 0) / 60),
            value4: recovery.circuitOpenMinutes || 0,
            value5: recovery.maxFailuresInWindow || 0,
            recovering: recovering,
            circuits: circuits
          })
        : App.t("frontend.core_platform.auto_recovery_is_disabled_module_registry_still_monitors_health_b"),
      circuits ? "alert alert-light-danger mb-6" : "alert alert-light-info mb-6"
    )
  );

  if (state.summary.criticalDegraded) {
    host.append(
      node(
        "div",
        App.t("frontend.core_platform.critical_core_module_s_are_degraded_inspect_dependency_reason_bef", {
          criticalDegraded: state.summary.criticalDegraded
        }),
        "alert alert-light-danger mb-6"
      )
    );
  } else {
    host.append(
      node(
        "div",
        App.t("frontend.core_platform.the_registry_never_restarts_disables_modules_auto_recovery_may_ca"),
        "alert alert-light-primary mb-6"
      )
    );
  }

  const shell = tableShell([
    App.t("frontend.core_platform.module"),
    App.t("frontend.core_platform.type"),
    App.t("login_security.state"),
    App.t("frontend.core_platform.version"),
    App.t("frontend.core_platform.dependencies"),
    App.t("frontend.core_platform.dependents"),
    "Auto-Recovery",
    App.t("login_security.details")
  ]);

  const renderRow = item => {
    const tr = node("tr");
    const identity = node("td");
    const nameLine = node("div", "", "d-flex align-items-center flex-wrap gap-2");
    nameLine.append(node("span", item.name, "fw-bold text-gray-900"));
    if (item.critical) nameLine.append(badge(App.t("frontend.core_platform.critical"), "danger"));
    identity.append(nameLine, node("code", item.id, "fs-8 text-muted"));
    tr.append(identity);

    const typeCell = node("td");
    typeCell.append(badge(item.type === "addon" ? "Addon" : "Core", item.type === "addon" ? "info" : "primary"));
    tr.append(typeCell);

    const stateCell = node("td");
    stateCell.append(badge(statusLabel(item.status), statusColor(item.status)));
    if (item.reason) stateCell.append(node("div", reasonLabel(item.reason), "fs-8 text-muted mt-1"));
    tr.append(stateCell);

    const versionCell = node("td");
    versionCell.append(node("div", item.version || "—", "fw-semibold font-monospace fs-7"));
    if (item.coreRange) {
      versionCell.append(
        node(
          "div",
          "core " + item.coreRange + (item.compatible === false ? " · incompatible" : ""),
          item.compatible === false ? "text-danger fs-8" : "text-muted fs-8"
        )
      );
    }
    tr.append(versionCell);

    const dependencies = node("td");
    if (item.dependencies?.length) {
      const wrap = node("div", "", "d-flex flex-wrap gap-1");
      for (const id of item.dependencies) {
        const dependency = byId.get(id);
        wrap.append(badge(id, dependency ? statusColor(dependency.status) : "warning"));
      }
      dependencies.append(wrap);
    } else dependencies.append("—");
    tr.append(dependencies);

    const dependents = node("td");
    if (item.dependents?.length) {
      dependents.append(
        badge(String(item.dependents.length), "info"),
        node(
          "div",
          item.dependents.slice(0, 4).join(", ") + (item.dependents.length > 4 ? "…" : ""),
          "text-muted fs-8 mt-1 text-break"
        )
      );
    } else dependents.append("—");
    tr.append(dependents);

    const recoveryCell = node("td");
    const policy = recoveryPolicy.get(item.id);
    const recoveryItem = recoveryState.get(item.id);
    if (!policy) {
      recoveryCell.append(node("span", App.t("frontend.core_platform.manual_only"), "text-muted fs-8"));
    } else {
      recoveryCell.append(
        badge(
          recoveryItem ? recoveryLabel(recoveryItem.state) : App.t("frontend.core_platform.ready"),
          recoveryItem ? recoveryColor(recoveryItem.state) : "success"
        )
      );
      recoveryCell.append(node("div", policy.tool, "font-monospace text-muted fs-8 mt-1"));
      if (recoveryItem?.circuitOpenUntil)
        recoveryCell.append(
          node(
            "div",
            App.t("frontend.core_platform.open_until") + fmt(recoveryItem.circuitOpenUntil),
            "text-danger fs-8 mt-1"
          )
        );
    }
    tr.append(recoveryCell);

    const details = node("td", detailText(item.details), "text-muted fs-8");
    tr.append(details);
    return tr;
  };

  host.append(shell.wrap);
  const pager = App.ui.snapshotTable({
    tableId: "admin.core-modules",
    target: shell.body,
    items: state.items,
    searchText: item =>
      [item.name, item.id, item.version, statusLabel(item.status), reasonLabel(item.reason)].join(" "),
    isActive,
    append: (rows, { target }) => target.append(...rows.map(renderRow))
  });
  onCleanup(() => pager.destroy());
  await pager.ready;
};
