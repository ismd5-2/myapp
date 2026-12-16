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
      return;
    }
    if (watchRequested) return;
    clearRetry();
    watchRequested = true;
    watchActive = false;
    const generation = ++watchGeneration;
    publish("onState", "connecting");
    try {
      socket.emit("task-center:watch", true, result => {
        if (generation !== watchGeneration) return;
        if (!subscribers.size || document.hidden) {
          releaseWatch();
          return;
        }
        if (result?.error) {
          watchRequested = false;
          watchActive = false;
          publish("onState", "offline");
          scheduleRetry();
          return;
        }
        watchActive = true;
        retryDelay = 10000;
        clearRetry();
        publish("onState", "online");
        publish("onSnapshot", result || {});
      });
    } catch (_) {
      watchRequested = false;
      watchActive = false;
      publish("onState", "offline");
      scheduleRetry();
    }
  }
  const onConnect = () => {
    watchRequested = false;
    watchActive = false;
    watchGeneration++;
    retryDelay = 10000;
    ensureWatch();
  };
  const onDisconnect = () => {
    clearRetry();
    watchRequested = false;
    watchActive = false;
    watchGeneration++;
    publish("onState", "offline");
  };
  const onChanged = change => {
    if (!subscribers.size) return;
    publish("onChanged", change || {});
  };
  const onClosed = () => {
    clearRetry();
    watchRequested = false;
    watchActive = false;
    watchGeneration++;
    publish("onState", "offline");
  };
  const onVisibility = () => {
    if (document.hidden) releaseWatch();
    else ensureWatch();
  };
  function attach() {
    if (attached) return;
    attached = true;
    socket?.on("connect", onConnect);
    socket?.on("disconnect", onDisconnect);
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
    const measured =
      task.progressMode === "determinate" && Number.isFinite(task.progress)
        ? Math.max(0, Math.min(100, task.progress))
        : null;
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
    if (percent !== null) value = value ? value + " · " + percent + "%" : percent + "%";
    if (terminal && value) value = t("progress_last") + " · " + value;
    if (!value && !phase && animated) value = t("status_" + task.status);
    return { phase, percent, value, animated };
  }
  function rowList(target, renderRow, renderEmpty) {
    const records = new Map();
    const focusSelector = "button, input, a, select, textarea";
    let empty = null;

    function reconcile(items, append = false) {
      if (!append) {
        const retained = new Set(items.map(item => item.id));
        for (const [id, record] of records) {
          if (retained.has(id)) continue;
          record.row.remove();
          records.delete(id);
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
            oldRow.replaceWith(row);
            if (next === oldRow) next = row;
          } else if (append) target.append(row);
          records.set(item.id, { row, signature });
        } else if (row.contains(document.activeElement)) focus = document.activeElement;
        if (!append && row !== next) target.insertBefore(row, next);
        if (focus && focus !== document.activeElement) focus.focus({ preventScroll: true });
        if (!append) next = row.nextElementSibling;
      }
      if (!records.size && !empty && renderEmpty) {
        empty = renderEmpty();
        target.append(empty);
      }
    }

    function remove(id) {
      records.get(id)?.row.remove();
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
  window.TaskCenterLive = Object.freeze({ acquire, phaseLabel, progressView, rowList, taskTitle });
})();
