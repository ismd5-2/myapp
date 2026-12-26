"use strict";
(() => {
  const socket = window.App?.socket;
  const subscribers = new Map();
  let nextSubscriber = 0;
  let attached = false;
  let watchRequested = false;
  let watchActive = false;
  let watchGeneration = 0;
  let retryTimer = null;
  let retryDelay = 10000;

  const publish = (method, ...args) => {
    for (const subscriber of subscribers.values()) {
      try {
        subscriber[method]?.(...args);
      } catch (_) {}
    }
  };

  // Both views consume the same scoped result for the lifetime of this watch.
  let summary = null;
  let summaryRequest = null;
  let summaryTimer = null;
  let summaryAgain = false;
  let summaryDelay = 5000;
  let disconnected = false;

  function resetSummary() {
    clearTimeout(summaryTimer);
    summaryTimer = null;
    summaryRequest?.abort();
    summaryRequest = null;
    summary = null;
    summaryAgain = false;
    summaryDelay = 5000;
  }
  function scheduleSummary(delay) {
    clearTimeout(summaryTimer);
    if (subscribers.size && !document.hidden) summaryTimer = setTimeout(refreshSummary, delay);
  }
  async function refreshSummary() {
    if (!subscribers.size || document.hidden || (!socket?.connected && !disconnected)) return;
    clearTimeout(summaryTimer);
    summaryTimer = null;
    if (summaryRequest) {
      summaryAgain = true;
      return;
    }
    const controller = new AbortController();
    summaryRequest = controller;
    const online = socket?.connected;
    let retry = !online;
    try {
      const result = online
        ? await socket.timeout(10000).emitWithAck("task-center:summary")
        : await window.App.request("/api/admin/system/tasks/summary", { signal: controller.signal });
      if (controller.signal.aborted) return;
      const data = online ? result?.summary : result?.data;
      if (!data) {
        summary = null;
        retry = result?.error !== "forbidden";
        publish("onSummaryError");
        return;
      }
      summary = { data, receivedAt: Date.now() };
      if (online) summaryDelay = 5000;
      publish("onSummary", data);
    } catch (error) {
      if (controller.signal.aborted) return;
      summary = null;
      retry = ![401, 403].includes(error.status);
      publish("onSummaryError");
    } finally {
      if (summaryRequest === controller) {
        summaryRequest = null;
        if (summaryAgain) {
          summaryAgain = false;
          scheduleSummary(250);
        } else if (retry) {
          scheduleSummary(summaryDelay);
          summaryDelay = Math.min(60000, summaryDelay * 2);
        }
      }
    }
  }

  const clearRetry = () => {
    clearTimeout(retryTimer);
    retryTimer = null;
  };
  function scheduleRetry() {
    if (retryTimer || !subscribers.size || document.hidden) return;
    const delay = retryDelay;
    retryDelay = Math.min(60000, retryDelay * 2);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      ensureWatch();
    }, delay);
  }
  function releaseWatch(notify = true) {
    resetSummary();
    clearRetry();
    watchGeneration++;
    const shouldUnwatch = watchRequested;
    watchRequested = false;
    watchActive = false;
    if (shouldUnwatch && socket) {
      try {
        socket.emit("task-center:watch", false);
      } catch (_) {}
    }
    if (notify && subscribers.size) publish("onState", "offline");
  }
  function ensureWatch() {
    if (!subscribers.size || document.hidden) return;
    if (!socket?.connected) {
      publish("onState", "offline");
      if (disconnected && !summaryTimer && !summaryRequest) scheduleSummary(500);
      return;
    }
    if (watchRequested) return;
    clearRetry();
    watchRequested = true;
    watchActive = false;
    const generation = ++watchGeneration;
    publish("onState", "connecting");
    try {
      socket.timeout(10000).emit("task-center:watch", true, (error, result) => {
        if (generation !== watchGeneration) return;
        if (!subscribers.size || document.hidden) {
          releaseWatch();
          return;
        }
        if (error || result?.error) {
          watchRequested = false;
          watchActive = false;
          publish("onState", "offline");
          publish("onSummaryError");
          scheduleRetry();
          return;
        }
        watchActive = true;
        retryDelay = 10000;
        clearRetry();
        publish("onState", "online");
        publish("onSnapshot", result || {});
        void refreshSummary();
      });
    } catch (_) {
      watchRequested = false;
      watchActive = false;
      publish("onState", "offline");
      scheduleRetry();
    }
  }
  const onConnect = () => {
    disconnected = false;
    resetSummary();
    watchRequested = false;
    watchActive = false;
    watchGeneration++;
    retryDelay = 10000;
    ensureWatch();
  };
  const onDisconnect = () => {
    if (disconnected) return;
    disconnected = true;
    resetSummary();
    scheduleSummary(500);
    clearRetry();
    watchRequested = false;
    watchActive = false;
    watchGeneration++;
    publish("onState", "offline");
  };
  const onChanged = change => {
    if (!subscribers.size || document.hidden || !socket?.connected) return;
    // A burst of task events produces one read, plus at most one catch-up
    // if another change arrives while that read is in flight.
    if (!summaryTimer) scheduleSummary(250);
    publish("onChanged", change || {});
  };
  const onClosed = () => {
    resetSummary();
    clearRetry();
    watchRequested = false;
    watchActive = false;
    watchGeneration++;
    publish("onState", "offline");
    scheduleRetry();
  };
  const onVisibility = () => {
    if (document.hidden) releaseWatch();
    else ensureWatch();
  };
  function attach() {
    if (attached) return;
    attached = true;
    if (socket?.connected) disconnected = false;
    else if (!socket || socket.active === false) disconnected = true;
    socket?.on("connect", onConnect);
    socket?.on("disconnect", onDisconnect);
    socket?.on("connect_error", onDisconnect);
    socket?.on("task-center:changed", onChanged);
    socket?.on("task-center:closed", onClosed);
    document.addEventListener("visibilitychange", onVisibility);
  }
  function detach() {
    if (!attached) return;
    releaseWatch(false);
    attached = false;
    socket?.off("connect", onConnect);
    socket?.off("disconnect", onDisconnect);
    socket?.off("connect_error", onDisconnect);
    socket?.off("task-center:changed", onChanged);
    socket?.off("task-center:closed", onClosed);
    document.removeEventListener("visibilitychange", onVisibility);
  }
  function acquire(callbacks = {}) {
    const id = ++nextSubscriber;
    subscribers.set(id, callbacks || {});
    attach();
    try {
      callbacks.onState?.(watchActive ? "online" : socket?.connected ? "connecting" : "offline");
      // Share the initial paint, but recheck access and time-based metrics
      // when a new view opens later in the same Admin session.
      if (summary && Date.now() - summary.receivedAt < 1000) callbacks.onSummary?.(summary.data);
      else if (watchActive && !summaryRequest && !summaryTimer) void refreshSummary();
    } catch (_) {}
    ensureWatch();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      subscribers.delete(id);
      if (subscribers.size) return;
      detach();
    };
  }
  const stages = new Set([
    "backup_encrypting",
    "backup_uploading",
    "backup_exporting",
    "backup_verifying",
    "backup_unpacking",
    "backup_receiving",
    "storage_scanning",
    "storage_transition_verifying",
    "nginx_reserving",
    "nginx_queued",
    "nginx_apply",
    "nginx_packages",
    "repair_revalidate",
    "repair_execute",
    "repair_verify",
    "repair_observing",
    "repair_cleanup",
    "repair_indexes",
    "repair_clear_cache",
    "repair_cache_rebuilt",
    "repair_redis_reconnect",
    "repair_redis_checked",
    "repair_scan_config",
    "repair_reload_config",
    "storage_copying",
    "storage_verifying",
    "storage_deleting",
    "data_importing",
    "database_importing",
    "database_exporting",
    "email_preparing",
    "email_sending",
    "android_batch",
    "android_continuous",
    "editor_preparing",
    "editor_runner",
    "editor_checks",
    "editor_tests",
    "editor_build",
    "editor_rollout",
    "editor_pushing",
    "editor_ci",
    "editor_merge",
    "editor_deploy",
    "docker_build",
    "docker_update",
    "docker_start",
    "docker_stop",
    "docker_restart",
    "docker_checking",
    "docker_ready",
    "docker_unverified",
    "docker_changed",
    "docker_timeout",
    "docker_unhealthy",
    "retention_running",
    "retention_r2",
    "retention_local",
    "retention_media",
    "wait_runner",
    "building_image",
    "deployment_failed",
    "recovery_required",
    "deployed",
    "rolled_back",
    "verified_backup_and_journal",
    "checkout_and_compose",
    "start_app",
    "start_manager",
    "provider_smoke_and_commit",
    "finalizing"
  ]);
  const recoveryPhases = new Set([
    "preflight",
    "isolation",
    "checkpoint",
    "database_and_files",
    "runtime-files",
    "database",
    "code",
    "readiness",
    "complete",
    "rollback",
    "rollback_runtime_files",
    "rollback_database",
    "rollback_complete",
    "manual_recovery"
  ]);
  const units = new Set(["bytes", "files", "rows", "items", "devices", "jobs", "runs", "steps"]);
  const ended = new Set(["success", "failed", "partial_success", "rolled_back", "cancelled", "skipped"]);
  function phaseLabel(stage, t, sourceNamespace) {
    return stages.has(stage)
      ? t("phase_" + stage)
      : sourceNamespace === "backup-host" && recoveryPhases.has(stage)
        ? t("recovery_phase_" + stage.replace("-", "_"))
        : stage;
  }
  function progressView(task, t) {
    const stage = task.stage || task.message || "";
    const phase =
      ["database.transfer", "database.documents.batch"].includes(task.kind) &&
      ["running", "completed", "partial", "paused", "cancelled", "failed", "queued"].includes(stage)
        ? t("db_" + stage)
        : task.sourceNamespace === "github-actions" && task.status
          ? task.metadata?.ciCurrentStep || t("status_" + task.status)
          : phaseLabel(stage, t, task.sourceNamespace);
    const terminal = task.isTerminal || ended.has(task.status);
    let measured = null;
    if (task.progressMode !== "indeterminate") {
      const { progress, progressCompleted: done, progressTotal: total } = task;
      // Native percentages may include partial work within a job.
      if (Number.isFinite(progress)) measured = Math.max(0, Math.min(100, progress));
      else if (Number.isFinite(done) && done >= 0 && Number.isFinite(total) && total > 0)
        measured = Math.round(Math.min(1, done / total) * 10000) / 100;
    }
    const percent = terminal && task.status !== "success" && measured === 100 ? null : measured;
    const animated = !terminal && percent === null && ["running", "rolling_back"].includes(task.status);
    let value = "";
    if (Number.isFinite(task.progressCompleted) && units.has(task.progressUnit)) {
      const format = new Intl.NumberFormat(document.documentElement?.lang || undefined, { maximumFractionDigits: 2 });
      const done = format.format(task.progressCompleted);
      if (task.progressTotal === 0) value = t("progress_empty");
      else
        value =
          (Number.isFinite(task.progressTotal) ? done + " / " + format.format(task.progressTotal) : done) +
          " " +
          t("progress_unit_" + task.progressUnit);
    }
    if (
      ["database.transfer", "database.documents.batch"].includes(task.kind) &&
      Number.isSafeInteger(task.metadata?.applied)
    ) {
      const { applied, skipped, remaining, phase } = task.metadata;
      value = [
        value,
        t(phase === "scan" ? "db_valid" : "db_applied") + " " + applied,
        t("db_rejected") + " " + skipped,
        Number.isSafeInteger(remaining) ? t("db_remaining") + " " + remaining : ""
      ]
        .filter(Boolean)
        .join(" · ");
    }
    const counts = value;
    if (percent !== null) value = value ? value + " · " + percent + "%" : percent + "%";
    if (terminal && value) value = t("progress_last") + " · " + value;
    if (!value && !phase && animated) value = t("status_" + task.status);
    return { phase, percent, value, animated, counts, terminal };
  }
  function renderProgress(container, task, t, node, color = "primary", compact = false) {
    const { phase, percent, animated, value, counts, terminal } = progressView(task, t);
    if (compact && phase) container.append(node("div", phase, "text-muted fs-8 mt-1 text-break"));
    if (percent === null && !animated && !value) return;
    const wrapper = node("div", "", compact ? "mt-2" : "mt-3");
    wrapper.classList.add("tc-progress");
    const label = t("progress");
    const line = node("div", "", "d-flex align-items-center justify-content-between gap-2 mb-1");
    const caption =
      percent === null
        ? value || label
        : [terminal ? t("progress_last") : "", counts].filter(Boolean).join(" · ") || label;
    line.append(node("span", caption, "text-muted fs-8 text-break"));
    if (percent !== null || animated) {
      const amount = node(
        "span",
        percent === null ? t("unknown") : percent + "%",
        "fw-bold fs-7 text-" + color + " text-nowrap"
      );
      amount.classList.add("tc-amount");
      amount.style.fontVariantNumeric = "tabular-nums";
      line.append(amount);
    }
    wrapper.append(line);
    if (percent !== null || animated) {
      const track = node("div", "", "progress bg-light-" + color + (compact ? " h-5px" : " h-8px"));
      const bar = node("div", "", "progress-bar bg-" + color);
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-label", label + " · " + t("status_" + task.status));
      if (percent !== null) {
        bar.style.width = percent + "%";
        bar.setAttribute("aria-valuenow", String(percent));
        bar.setAttribute("aria-valuemin", "0");
        bar.setAttribute("aria-valuemax", "100");
      } else {
        bar.classList.add("progress-bar-striped", "progress-bar-animated");
        bar.style.width = "100%";
      }
      track.append(bar);
      wrapper.append(track);
    }
    container.append(wrapper);
  }

  function actionMenu(item, t, select, { details = true, github = false, archive = false } = {}) {
    const caps = item.capabilities || {};
    const entries = [];
    if (details) entries.push({ verb: "details", label: t(github ? "view_task" : "details") });
    if (caps.manage) {
      for (const verb of ["retry", "cancel"]) {
        const stopping = verb === "cancel" && caps.stopping;
        entries.push({
          verb,
          label: t(stopping ? "engine_stopping" : "native_" + verb),
          danger: verb === "cancel",
          disabled: caps[verb] !== true,
          reason: caps[verb] !== true ? t(caps.reasons?.[verb] || "native_unavailable") : ""
        });
      }
    }
    if (archive && caps.archive) entries.push({ verb: "archive", label: t("archive"), danger: true });
    if (caps.delete) entries.push({ verb: "delete", label: t("delete_record"), danger: true });
    if (!entries.length) return null;
    const menu = window.App.actionMenu(
      entries.map(entry => ({
        ...entry,
        action: () => {
          if (!entry.disabled) void select(entry.verb, toggle);
        }
      })),
      { label: t("actions"), fixed: true }
    );
    const toggle = menu.querySelector(".dropdown-toggle");
    toggle.dataset.taskCenterActions = item.id;
    toggle.setAttribute("aria-label", toggle.textContent + " · " + taskTitle(item, t));
    menu.querySelectorAll(".dropdown-item").forEach((button, index) => {
      const entry = entries[index];
      button.dataset.taskAction = entry.verb;
      if (entry.verb === "details") button.dataset.taskCenterView = item.id;
      if (entry.verb === "delete") button.dataset.taskRecordDelete = item.id;
      if (entry.disabled) {
        button.disabled = true;
        button.title = entry.reason;
        button.setAttribute("aria-label", entry.label + " · " + entry.reason);
      }
    });
    return menu;
  }

  function rowList(target, renderRow, renderEmpty) {
    const records = new Map();
    const focusSelector = "button, input, a, select, textarea";
    let empty = null;

    function disposeMenu(row) {
      const toggle = row.querySelector?.("[data-task-center-actions]");
      if (toggle) window.bootstrap?.Dropdown.getInstance(toggle)?.dispose();
    }

    function reconcile(items, append = false) {
      if (!append) {
        const retained = new Set(items.map(item => item.id));
        for (const id of records.keys()) {
          if (retained.has(id)) continue;
          remove(id);
        }
      }
      if (items.length) {
        empty?.remove();
        empty = null;
      }
      let next = append ? null : target.firstElementChild;
      const seen = new Set();
      for (const item of items) {
        if (!item?.id || seen.has(item.id)) continue;
        seen.add(item.id);
        const previous = records.get(item.id);
        const signature = JSON.stringify(item);
        let row = previous?.row;
        let focus = null;
        let reopen = false;
        if (!row || previous.signature !== signature) {
          const currentFocus = document.activeElement;
          const oldRow = row;
          row = renderRow(item);
          if (oldRow?.contains(currentFocus)) {
            focus =
              oldRow === currentFocus
                ? row
                : row.querySelectorAll(focusSelector)[
                    [...oldRow.querySelectorAll(focusSelector)].indexOf(currentFocus)
                  ];
          }
          if (oldRow) {
            reopen = Boolean(oldRow.querySelector?.('[data-task-center-actions][aria-expanded="true"]'));
            disposeMenu(oldRow);
            oldRow.replaceWith(row);
            if (next === oldRow) next = row;
          } else if (append) target.append(row);
          records.set(item.id, { row, signature });
        } else if (row.contains(document.activeElement)) focus = document.activeElement;
        if (!append && row !== next) target.insertBefore(row, next);
        if (reopen) {
          const toggle = row.querySelector("[data-task-center-actions]");
          toggle?.focus({ preventScroll: true });
          window.bootstrap?.Dropdown.getInstance(toggle)?.show();
        }
        if (focus && focus !== document.activeElement) focus.focus({ preventScroll: true });
        if (!append) next = row.nextElementSibling;
      }
      if (!records.size && !empty && renderEmpty) {
        empty = renderEmpty();
        target.append(empty);
      }
    }

    function remove(id) {
      const row = records.get(id)?.row;
      if (!row) return;
      disposeMenu(row);
      row.remove();
      records.delete(id);
    }

    return {
      reconcile,
      remove,
      get: id => records.get(id)?.row,
      reset() {
        for (const id of records.keys()) remove(id);
        empty?.remove();
        empty = null;
      }
    };
  }
  const taskTitle = (task, t) =>
    task.kind === "database.documents.batch"
      ? t("db_batch")
      : task.kind === "database.transfer"
        ? [
            t("db_transfer"),
            ["import", "copy", "export"].includes(task.metadata?.operation) ? t("db_" + task.metadata.operation) : "",
            task.metadata?.phase === "scan" ? t("db_scan") : ""
          ]
            .filter(Boolean)
            .join(" · ")
        : task.liveOnly && task.kind === "update.check"
          ? t("update_check_task")
          : task.title || task.kind || t("unknown");
  function taskIcon(node, name) {
    const icon = node("i", "", "ki-outline ki-" + name);
    icon.setAttribute("aria-hidden", "true");
    return icon;
  }

  const categoryIcons = new Map([
    ["backup", "archive"],
    ["update", "rocket"],
    ["database", "data"],
    ["storage", "folder"],
    ["security", "shield-tick"],
    ["infrastructure", "cloud"]
  ]);
  function categoryIcon(node, item) {
    const icon = taskIcon(node, categoryIcons.get(item.category) || "element-11");
    icon.classList.add("tc-category");
    return icon;
  }

  function emptyState(node, text, running = true) {
    const state = node("div", "", "tc-empty");
    state.append(taskIcon(node, running ? "check-circle" : "folder"), node("span", text));
    return state;
  }

  function overview(node, t, compact = false) {
    const root = node("div", "", "tc-overview");
    const top = node("div", "", "tc-top");
    const title = node("h2", t("title"), "tc-title");
    const connection = node("span", t("connection_connecting"), "tc-connection");
    connection.setAttribute("role", "status");
    const refresh = node("button", "", "btn btn-sm tc-refresh");
    refresh.type = "button";
    refresh.title = t("refresh");
    refresh.setAttribute("aria-label", t("refresh"));
    refresh.append(taskIcon(node, "arrows-circle"), node("span", t("refresh")));
    top.append(title, connection, refresh);
    const metrics = node("div", "", "tc-metrics");
    const values = {};
    const buttons = [];
    for (const [key, name, label] of [
      ["running", "pulse", "status_running"],
      ["queued", "time", "status_queued"],
      ["blocked", "lock", "status_blocked"],
      ["stale", "timer", "stale"],
      ["failed24h", "cross-circle", "failed24h"]
    ]) {
      const metric = node("button", "", "tc-metric");
      metric.type = "button";
      metric.dataset.taskFilter = key;
      metric.setAttribute("aria-pressed", String(key === "running"));
      buttons.push({ metric, key, name, label });
      const value = node("strong", "—");
      if (!compact) value.dataset.taskCenterMetric = key;
      metric.append(taskIcon(node, name), value, node("span", t(label)));
      metrics.append(metric);
      values[key] = value;
    }
    root.append(top, metrics);
    return {
      root,
      refresh,
      metrics,
      bindMetrics(heading, select) {
        for (const { metric, key, name, label } of buttons) {
          metric.addEventListener("click", () => {
            for (const entry of buttons) entry.metric.setAttribute("aria-pressed", String(entry.key === key));
            heading.replaceChildren(taskIcon(node, name), node("span", t(key === "running" ? "running_tasks" : label)));
            select(key);
          });
        }
      },
      setConnection(state) {
        connection.dataset.state = state;
        connection.textContent = t("connection_" + state);
      },
      update(data) {
        for (const key of Object.keys(values)) values[key].textContent = String(Number(data[key]) || 0);
      }
    };
  }

  window.TaskCenterLive = Object.freeze({
    overview,
    taskIcon,
    categoryIcon,
    emptyState,
    acquire,
    refreshSummary,
    phaseLabel,
    progressView,
    renderProgress,
    actionMenu,
    rowList,
    taskTitle
  });
})();
