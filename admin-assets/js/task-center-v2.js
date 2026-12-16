"use strict";

window.renderUnifiedTaskCenterV2 = (panel, vi, options = {}) => {
  const App = window.App;
  const canDiscard = options.canDiscard === true;
  const github = options.github === true;
  const taskGroup = github ? "github" : "system";
  const focusedTask = options.focusedTask;
  const focusTask = focusedTask?.id || "";
  let ended = false;
  let pager = null;
  let summaryController = null;
  let insightController = null;
  let detailController = null;
  let sectionController = null;
  let opener = null;
  let openedTaskId = "";
  let insightGeneration = 0;
  let detailGeneration = 0;
  let detailSectionGeneration = 0;
  let liveState = "offline";
  let liveRelease = null;
  let searchTimer = null;
  let changeTimer = null;
  let fallbackTimer = null;
  let fallbackDelay = 5000;
  let eventCursor = null;
  let eventLoading = false;
  let eventItems = [];
  let currentDetail = null;
  let detailSection = "overview";
  let detailContent = null;
  let refreshDetailOnChange = false;
  let bulkBusy = false;
  const selected = new Set();
  const nativePending = new Set();
  const active = () => !ended && panel.isConnected;
  const t = (key, vars) => App.t(`frontend.task_center_v2.${key}`, vars);
  const node = (tag, text = "", className = "") => {
    const element = document.createElement(tag);
    if (text !== "") element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const date = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const ciEta = task =>
    !task.isTerminal && Date.parse(task.metadata?.ciEstimatedAt) > Date.now() ? date(task.metadata.ciEstimatedAt) : "";
  const statusText = status => t("status_" + String(status || "unknown"));
  const isDeploy = task => ["update.deploy.auto", "update.deploy.manual"].includes(task.kind);
  const deployReason = task => {
    const code = task.errorCode || task.blockedReason;
    if (!isDeploy(task) || !/^[a-z0-9_:-]{1,100}$/.test(code || "")) return "";
    const name = code.replace(":", "_");
    const label = App.t(`update_management.reasons.${name}`);
    return label === `update_management.reasons.${name}` ? "" : label;
  };
  const deployStale = task =>
    isDeploy(task) &&
    !task.isTerminal &&
    ["queued", "running", "waiting"].includes(task.status) &&
    Date.now() - Math.max(Date.parse(task.heartbeatAt) || 0, Date.parse(task.lastSeenAt || task.updatedAt) || 0) >=
      300000;
  const taskStatusText = task =>
    isDeploy(task) && task.nativeStatus === "recovery_coordinator_pending"
      ? App.t("recovery_center.coordinator_pending")
      : task.kind === "update.check" && task.status === "blocked" && task.isTerminal
        ? t("update_check_release_blocked")
        : statusText(task.status);
  const blockedReasonText = task => {
    if (isDeploy(task) && task.blockedReason) return deployReason(task) || task.blockedReason;
    if (task.kind !== "update.check" || !task.blockedReason) return task.blockedReason;
    const reason = App.t(`update_management.reasons.${task.blockedReason}`);
    return reason === `update_management.reasons.${task.blockedReason}` ? task.blockedReason : reason;
  };
  const categoryText = category => t("category_" + String(category || "other"));
  const setConnection = state => {
    connection.className =
      "bullet bullet-dot " +
      (state === "online" ? "bg-success" : state === "offline" ? "bg-danger" : "bg-warning") +
      " h-10px w-10px";
    connection.setAttribute("aria-label", t("connection_" + state));
  };
  const api = async (url, init = {}) => (await App.request(url, init)).data;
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
  const statusChoices = [
    "scheduled",
    "queued",
    "running",
    "waiting",
    "blocked",
    "retrying",
    "rolling_back",
    "success",
    "partial_success",
    "rolled_back",
    "failed",
    "timed_out",
    "interrupted",
    "cancelled",
    "unknown",
    "skipped"
  ];
  const categoryChoices = [
    "backup",
    "update",
    "database",
    "infrastructure",
    "storage",
    "security",
    "application",
    "other"
  ];

  const header = node("div", "", "d-flex flex-wrap justify-content-between align-items-start gap-3 mb-5");
  const heading = node("div", "", "me-auto");
  heading.append(node("h2", t("title"), "fs-2 fw-bold mb-1"), node("p", t("description"), "text-muted mb-0"));
  const headerActions = node("div", "", "d-flex flex-wrap align-items-center gap-3");
  const connection = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
  connection.setAttribute("role", "status");
  const refreshButton = node("button", t("refresh"), "btn btn-sm btn-light-primary");
  refreshButton.type = "button";
  refreshButton.addEventListener("click", () => void refresh());
  headerActions.append(refreshButton, connection);
  header.append(heading, headerActions);

  const metrics = node("div", "", "row g-3 mb-5");
  const metricValues = {};
  for (const [key, label] of [
    ["active", t("active")],
    ["stale", t("stale")],
    ["failed24h", t("failed24h")]
  ]) {
    const column = node("div", "", "col-4");
    const card = node("div", "", "card border h-100");
    const body = node("div", "", "card-body p-4");
    const value = node("div", "—", "fs-2x fw-bold text-gray-900");
    value.dataset.taskCenterMetric = key;
    body.append(value, node("div", label, "text-muted fw-semibold fs-7 mt-1"));
    card.append(body);
    column.append(card);
    metrics.append(column);
    metricValues[key] = value;
  }

  const runningCard = node("section", "", "card border mb-5");
  const runningHeader = node("div", "", "card-header border-0 pt-4");
  runningHeader.append(node("h3", t("running_tasks"), "card-title fw-bold mb-0"));
  const runningBody = node("div", "", "card-body pt-0");
  const runningViewport = node("div", "", "mh-350px overflow-auto");
  const runningList = node("div", "", "d-flex flex-column gap-3");
  runningList.dataset.taskCenterRunning = "1";
  runningViewport.append(runningList);
  runningBody.append(runningViewport);
  runningCard.append(runningHeader, runningBody);

  const toolbar = node("div", "", "card border mb-4");
  const toolbarBody = node("div", "", "card-body p-4");
  const filterRow = node("div", "", "row g-3 align-items-end");
  const searchColumn = node("div", "", "col-12 col-lg-5");
  const searchLabel = node("label", t("search"), "form-label fw-semibold");
  const search = node("input", "", "form-control form-control-sm");
  search.type = "search";
  const deploySource = new URLSearchParams(location.search).get("deploySource");
  if (!github && /^[1-9]\d{0,15}:[1-9]\d{0,15}:[1-9]\d{0,4}$/.test(deploySource || "")) search.value = deploySource;
  search.autocomplete = "off";
  search.maxLength = 80;
  search.setAttribute("aria-label", t("search"));
  searchLabel.htmlFor = "task-center-search-" + Math.random().toString(36).slice(2, 9);
  search.id = searchLabel.htmlFor;
  searchColumn.append(searchLabel, search);
  const statusColumn = node("div", "", "col-6 col-lg-2");
  const statusFilter = document.createElement("select");
  statusFilter.className = "form-select form-select-sm";
  statusFilter.setAttribute("aria-label", t("all_statuses"));
  const allStatus = node("option", t("all_statuses"));
  allStatus.value = "";
  statusFilter.append(allStatus);
  for (const value of statusChoices) {
    const option = node("option", statusText(value));
    option.value = value;
    statusFilter.append(option);
  }
  statusColumn.append(statusFilter);
  const categoryColumn = node("div", "", "col-6 col-lg-2");
  const categoryFilter = document.createElement("select");
  categoryFilter.className = "form-select form-select-sm";
  categoryFilter.setAttribute("aria-label", t("all_categories"));
  const allCategory = node("option", t("all_categories"));
  allCategory.value = "";
  categoryFilter.append(allCategory);
  for (const value of categoryChoices) {
    const option = node("option", categoryText(value));
    option.value = value;
    categoryFilter.append(option);
  }
  categoryColumn.append(categoryFilter);
  const archiveColumn = node("div", "", "col-6 col-lg-2");
  const archiveFilter = document.createElement("select");
  archiveFilter.className = "form-select form-select-sm";
  archiveFilter.setAttribute("aria-label", t("archive_filter"));
  for (const [value, label] of [
    ["false", t("active_tasks")],
    ["true", t("archived_tasks")]
  ]) {
    const option = node("option", label);
    option.value = value;
    archiveFilter.append(option);
  }
  archiveColumn.append(archiveFilter);
  filterRow.append(searchColumn, statusColumn, categoryColumn, archiveColumn);
  toolbarBody.append(filterRow);
  const bulkRow = node("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3 mt-4");
  const bulkHint = node("span", t("selection_help"), "text-muted fs-7");
  const bulkActions = node("div", "", "d-flex flex-wrap align-items-center gap-3 mw-100");
  const selectedCount = node("span", "0 " + t("selected"), "text-muted fs-7");
  const bulkButton = node("button", t("archive_selected"), "btn btn-sm btn-light-danger");
  bulkButton.type = "button";
  bulkButton.disabled = true;
  bulkButton.hidden = !canDiscard;
  const deleteSelected = node("button", t("delete_selected"), "btn btn-sm btn-light-danger");
  deleteSelected.type = "button";
  deleteSelected.dataset.taskRecordDeleteSelected = "";
  deleteSelected.hidden = !canDiscard;
  deleteSelected.disabled = true;
  const deleteFiltered = node("button", t("delete_filtered"), "btn btn-sm btn-light-danger");
  deleteFiltered.type = "button";
  deleteFiltered.hidden = !canDiscard;
  deleteFiltered.dataset.taskRecordDeleteFiltered = "";
  const selectPage = node("button", t("select_page"), "btn btn-sm btn-light-secondary");
  selectPage.type = "button";
  selectPage.hidden = !canDiscard;
  selectPage.addEventListener("click", () => {
    for (const input of panel.querySelectorAll("[data-task-record-selection]")) {
      selected.add(input.dataset.taskRecordSelection);
    }
    updateSelection();
  });
  bulkActions.append(selectedCount, selectPage, bulkButton, deleteSelected, deleteFiltered);
  bulkRow.append(bulkHint, bulkActions);
  toolbarBody.append(bulkRow);
  toolbar.append(toolbarBody);

  const restoreWarning = node("div", t("restore_boundary_warning"), "alert alert-warning mb-4");
  restoreWarning.dataset.taskCenterRestoreWarning = "";
  restoreWarning.setAttribute("role", "status");
  restoreWarning.hidden = true;
  const reviewDetails = node("div", "", "mt-2");
  restoreWarning.append(reviewDetails);
  const telemetryStatus = node("div", "", "text-muted fs-7 mb-2");
  telemetryStatus.setAttribute("role", "status");
  const listStatus = node("div", "", "text-muted fs-7 mb-3");
  listStatus.setAttribute("role", "status");
  const listCard = node("section", "", "card border shadow-sm");
  const listHeader = node("div", "", "card-header border-0 pt-5");
  const listTitle = node("div", "", "card-title flex-column align-items-start");
  listTitle.append(node("h3", t(github ? "tab_github" : "tasks_heading"), "fw-bold mb-0"));
  listHeader.append(listTitle);
  const listBody = node("div", "", "card-body pt-0");
  const list = node("div", "", "d-flex flex-column gap-3");
  list.dataset.taskCenterRows = "1";
  const pinned = node("div", "", "mb-3");
  pinned.hidden = true;
  listBody.append(pinned, list);
  listCard.append(listHeader, listBody);

  const insights = document.createElement("details");
  insights.className = "card border mt-5";
  const insightsSummary = node("summary", t("read_only_insights"), "card-header fw-semibold cursor-pointer");
  insightsSummary.setAttribute("role", "button");
  const insightsBody = node("div", "", "card-body");
  const insightButtons = node("div", "", "d-flex flex-wrap gap-2 mb-3");
  const insightPanel = node("div", "", "text-muted");
  insightsBody.append(insightButtons, insightPanel);
  insights.append(insightsSummary, insightsBody);
  const insightNames = [
    "coverage",
    "stuck",
    "analytics",
    ...(options.canLocks ? ["locks"] : []),
    ...(options.canSettings ? ["settings"] : [])
  ];
  for (const name of insightNames) {
    const button = node("button", t(name), "btn btn-sm btn-light-secondary");
    button.type = "button";
    button.dataset.taskCenterInsight = name;
    button.addEventListener("click", () => void loadInsight(name));
    insightButtons.append(button);
  }

  const dialog = document.createElement("dialog");
  dialog.className = "task-center-v2-dialog";
  dialog.style.width = "min(96vw, 860px)";
  dialog.style.maxWidth = "860px";
  dialog.style.maxHeight = "92vh";
  dialog.style.padding = "0";
  dialog.style.border = "0";
  dialog.style.borderRadius = "0.625rem";
  dialog.style.boxShadow = "0 1rem 3rem rgba(0,0,0,.25)";
  if (github) {
    dialog.dataset.taskCenterFullscreen = "1";
    Object.assign(dialog.style, {
      inset: "0",
      margin: "0",
      width: "100%",
      height: "100%",
      maxWidth: "none",
      maxHeight: "none",
      borderRadius: "0"
    });
  }
  dialog.setAttribute("aria-label", t("details"));
  dialog.addEventListener("click", event => {
    if (!github && event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    detailGeneration++;
    detailSectionGeneration++;
    detailController?.abort();
    detailController = null;
    sectionController?.abort();
    sectionController = null;
    currentDetail = null;
    eventCursor = null;
    eventItems = [];
    eventLoading = false;
    if (active()) {
      if (options.detailOnly) {
        options.restoreFocus?.(opener, openedTaskId);
        opener = null;
        openedTaskId = "";
        return;
      }
      updateTaskUrl(pinned.hidden ? "" : focusTask);
      const fallback = panel.querySelector('[data-task-center-view="' + CSS.escape(openedTaskId) + '"]');
      (opener?.isConnected ? opener : fallback || search).focus({ preventScroll: true });
    }
    opener = null;
    openedTaskId = "";
  });
  if (github) categoryColumn.hidden = true;
  panel.replaceChildren(
    header,
    restoreWarning,
    ...(github ? [] : [metrics, runningCard]),
    toolbar,
    telemetryStatus,
    listStatus,
    listCard,
    ...(github ? [] : [insights]),
    dialog
  );

  function updateSelection() {
    for (const input of panel.querySelectorAll("[data-task-record-selection]"))
      input.checked = selected.has(input.dataset.taskRecordSelection);
    selectedCount.textContent = selected.size + " " + t("selected");
    bulkButton.disabled = bulkBusy || selected.size === 0 || selected.size > 50;
    deleteSelected.disabled = bulkBusy || !selected.size;
    deleteFiltered.disabled = bulkBusy;
    bulkButton.title = selected.size > 50 ? t("selection_limit") : "";
  }
  function updateTaskUrl(id) {
    try {
      const url = new URL(location.href);
      if (id) url.searchParams.set("task", id);
      else url.searchParams.delete("task");
      history.replaceState(history.state, "", url);
    } catch {}
  }
  function renderProgress(row, item) {
    const { percent, value, animated } = window.TaskCenterLive.progressView(item, t);
    if (percent === null && !animated && !value) return;
    const wrapper = node("div", "", "mt-3");
    const color = statusColor(item.status);
    const progress = node("div", "", "progress h-8px bg-light-" + color);
    const bar = node("div", "", "progress-bar bg-" + color);
    const label = t("progress") + " · " + statusText(item.status);
    if (percent !== null) {
      bar.style.width = percent + "%";
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-valuenow", String(percent));
      bar.setAttribute("aria-valuemin", "0");
      bar.setAttribute("aria-valuemax", "100");
      bar.setAttribute("aria-label", label);
      progress.append(bar);
    } else if (animated) {
      bar.classList.add("progress-bar-striped", "progress-bar-animated");
      bar.style.width = "100%";
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-label", label);
      progress.append(bar);
    }
    if (progress.childNodes.length) wrapper.append(progress);
    if (value) wrapper.append(node("div", value, "text-muted fs-8 mt-1"));
    row.append(wrapper);
  }
  function renderTask(item, isRunningList = false) {
    const card = node("article", "", "border rounded task-center-v2-row " + (github ? "p-3" : "p-4"));
    if (isRunningList) card.dataset.taskCenterRunningRow = item.id;
    else card.dataset.taskCenterRow = item.id;
    if (focusTask && item.id === focusTask) card.classList.add("border-primary", "bg-light-primary");
    const top = node("div", "", "d-flex flex-wrap justify-content-between align-items-start gap-3");
    const main = node("div", "", "flex-grow-1 mw-100");
    main.style.minWidth = "0";
    const titleLine = node("div", "", "d-flex flex-wrap align-items-center gap-2 mb-1");
    titleLine.append(
      node("strong", window.TaskCenterLive.taskTitle(item, t), "text-gray-900 text-break"),
      node("span", categoryText(item.category), "badge badge-light-secondary"),
      node("span", taskStatusText(item), "badge badge-light-" + statusColor(item.status) + " text-wrap text-start")
    );
    const meta = node("div", "", "text-muted fs-7 text-break");
    const attempt = item.metadata?.runAttempt || item.attempt;
    const context = github
      ? [attempt && t("run_attempt", { number: attempt }), t("created") + ": " + date(item.createdAt)]
      : [
          t("kind") + ": " + (item.kind || "—"),
          t("source") + ": " + (item.source || item.sourceNamespace || "—"),
          t("created") + ": " + date(item.createdAt)
        ];
    meta.textContent = context.filter(Boolean).join(" · ");
    main.append(titleLine, meta);
    const actions = node("div", "", "d-flex flex-wrap align-items-center gap-2");
    if (canDiscard && (item.capabilities?.archive || item.capabilities?.delete)) {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "form-check-input mt-0";
      checkbox.dataset.taskRecordSelection = item.id;
      checkbox.setAttribute("aria-label", t("select_task") + " " + (item.title || item.id));
      checkbox.checked = selected.has(item.id);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selected.add(item.id);
        else selected.delete(item.id);
        updateSelection();
      });
      actions.append(checkbox);
    }
    const detailsButton = node("button", t(github ? "view_task" : "details"), "btn btn-sm btn-light-primary");
    detailsButton.type = "button";
    detailsButton.dataset.taskCenterView = item.id;
    detailsButton.addEventListener("click", () => void openTask(item.id, detailsButton));
    actions.append(detailsButton);
    nativeButtons(item, actions);
    deleteButton(item, actions);
    if (canDiscard && item.capabilities?.archive) {
      const archive = node("button", t("archive"), "btn btn-sm btn-light-danger");
      archive.type = "button";
      archive.addEventListener("click", () => void archiveOne(item.id, archive));
      actions.append(archive);
    }
    top.append(main, actions);
    card.append(top);
    renderProgress(card, item);
    const reason = deployReason(item);
    if (reason) card.append(node("div", reason, "text-danger fs-7 mt-2 text-break"));
    if (item.sourceNamespace === "github-actions" && Object.hasOwn(item.metadata || {}, "ciCurrentStep")) {
      const estimated = ciEta(item);
      const times = [
        item.startedAt && t("ci_started_at", { time: date(item.startedAt) }),
        estimated && t("ci_eta_at", { time: estimated })
      ].filter(Boolean);
      if (times.length) card.append(node("div", times.join(" · "), "text-muted fs-7 mt-2"));
    }
    const bottom = node("div", "", "d-flex flex-wrap justify-content-between gap-2 mt-2 fs-7");
    bottom.append(
      node("span", window.TaskCenterLive.progressView(item, t).phase, "text-muted text-break"),
      node(
        "span",
        item.stale || deployStale(item)
          ? t("stale_badge")
          : item.sourceNamespace === "github-actions"
            ? t("native_checked") + ": " + date(item.lastReconciledAt || item.lastSeenAt)
            : t("heartbeat") + ": " + date(item.heartbeatAt || item.lastSeenAt),
        item.stale || deployStale(item) ? "text-warning fw-semibold" : "text-muted"
      )
    );
    card.append(bottom);
    return card;
  }
  function statusColor(status) {
    return (
      {
        success: "success",
        partial_success: "warning",
        failed: "danger",
        blocked: "warning",
        scheduled: "warning",
        queued: "warning",
        waiting: "warning",
        timed_out: "danger",
        cancelled: "secondary",
        rolled_back: "info",
        rolling_back: "primary",
        running: "primary",
        retrying: "warning"
      }[status] || "secondary"
    );
  }
  function queryString(cursor, limit, selection = []) {
    const params = new URLSearchParams({ limit: String(limit), taskGroup });
    if (cursor) params.set("cursor", cursor);
    if (statusFilter.value) params.set("status", statusFilter.value);
    if (categoryFilter.value) params.set("category", categoryFilter.value);
    params.set("archived", archiveFilter.value);
    const query = search.value.trim();
    if (query.length >= 2) params.set("q", query);
    if (selection.length) params.set("selected", selection.join(","));
    return params.toString();
  }
  function validateSearch() {
    const query = search.value.trim();
    if (query && query.length < 2) {
      listStatus.textContent = t("search_minimum");
      return false;
    }
    if (query.length > 80) {
      listStatus.textContent = t("search_too_long");
      return false;
    }
    listStatus.textContent = "";
    return true;
  }
  function reloadList(resetSelection = false) {
    if (resetSelection) {
      selected.clear();
      updateSelection();
    }
    if (!validateSearch()) return Promise.resolve();
    const request = resetSelection ? pager?.reload() : pager?.refresh();
    return request?.catch(error => {
      if (active()) listStatus.textContent = error.message || t("load_error");
    });
  }
  async function refreshSummary() {
    summaryController?.abort();
    const controller = new AbortController();
    summaryController = controller;
    try {
      const data = await api("/api/admin/system/tasks/summary", { signal: controller.signal });
      if (!active() || controller.signal.aborted) return;
      for (const key of ["active", "stale", "failed24h"])
        metricValues[key].textContent = String(Number(data[key]) || 0);
      const dispatch = data.recoveryDispatch;
      restoreWarning.hidden = data.restoreReviewRequired !== true && !dispatch?.held;
      reviewDetails.replaceChildren();
      if (dispatch?.held) {
        reviewDetails.append(node("p", App.t("recovery_center.dispatch_held"), "fw-semibold mb-3"));
        if (dispatch.canRelease && dispatch.counts) {
          const counts = App.t("recovery_center.backlog", dispatch.counts);
          reviewDetails.append(node("p", counts, "text-break"));
          const resume = node("button", App.t("recovery_center.resume"), "btn btn-sm btn-warning");
          resume.type = "button";
          resume.dataset.resumeDispatch = "";
          resume.onclick = async () => {
            if (resume.disabled || !active()) return;
            resume.disabled = true;
            try {
              if (
                !(await App.confirm(counts + " " + App.t("recovery_center.resume_confirm"))) ||
                !active() ||
                !(await App.ensureRecentAuth()) ||
                !active()
              )
                return;
              await api("/api/admin/system/tasks/restore-resume", {
                method: "POST",
                body: {
                  confirmed: true,
                  reviewedExternal: true,
                  boundary: dispatch.boundary,
                  counts: dispatch.counts
                }
              });
              if (active()) App.toast(App.t("recovery_center.resumed"));
              if (active()) await refreshSummary();
            } catch (error) {
              if (active()) {
                App.toast(error.message, true);
                await refreshSummary();
              }
            } finally {
              resume.disabled = false;
            }
          };
          reviewDetails.append(resume);
        }
      }
      const review = data.restoreReview;
      if (review?.sources?.length) {
        const list = node("ul", "", "mb-2");
        for (const source of review.sources) {
          const state = t(source.checked ? "restore_review_checked" : "restore_review_pending");
          list.append(
            node("li", source.source + " · " + state + (source.lastErrorCode ? " · " + source.lastErrorCode : ""))
          );
        }
        reviewDetails.append(list);
        if (review.canAcknowledge) {
          const acknowledge = node("button", t("restore_review_acknowledge"), "btn btn-sm btn-light-warning");
          acknowledge.type = "button";
          acknowledge.addEventListener("click", async () => {
            if (!(await App.confirm(t("restore_review_confirm")))) return;
            if (!(await App.ensureRecentAuth()) || !active()) return;
            acknowledge.disabled = true;
            try {
              await api("/api/admin/system/tasks/restore-review", {
                method: "POST",
                body: { boundary: review.boundary, reviewed: true }
              });
              await refreshSummary();
            } catch (error) {
              if (active()) App.toast(error.message, true);
            } finally {
              acknowledge.disabled = false;
            }
          });
          reviewDetails.append(acknowledge);
        }
      }
      const journal = data.telemetry?.journal;
      telemetryStatus.replaceChildren();
      const technical = node("details", "", "mt-1");
      technical.append(node("summary", t("telemetry_details")));
      if (journal?.recording) {
        telemetryStatus.append(node("div", t("journal_recording"), "text-success"));
      } else if (journal?.ready && !journal.writeError) {
        telemetryStatus.append(node("div", t("journal_ready"), "text-muted"));
      }
      if (journal && (!journal.ready || journal.writeError)) {
        const unconfigured = journal.reason === "journal_not_configured";
        telemetryStatus.append(
          node(
            "div",
            t(journal.writeError ? "journal_write_failed" : unconfigured ? "journal_optional" : "journal_invalid"),
            unconfigured ? "text-muted" : "text-warning-emphasis"
          )
        );
        if (!unconfigured && (journal.writeError || journal.reason))
          technical.append(node("code", journal.writeError || journal.reason, "d-block text-break"));
      }
      for (const item of data.telemetry?.adapters || []) {
        const github = item.id === "github-actions";
        if (
          item.availability !== "degraded" &&
          !(
            github &&
            (item.available === false ||
              item.availability === "unavailable" ||
              item.reason === "github_ci_metadata_unavailable")
          )
        )
          continue;
        const message = t(github ? "github_sync_incomplete" : "reconcile_incomplete");
        const lastSuccess = item.lastSuccessAt ? date(item.lastSuccessAt) : t("sync_not_recorded");
        telemetryStatus.append(
          node("div", message + " · " + t("reconcile_last_success") + " " + lastSuccess, "text-warning-emphasis")
        );
        technical.append(node("code", [item.id, item.reason].filter(Boolean).join(" · "), "d-block text-break"));
      }
      if (technical.childElementCount > 1) telemetryStatus.append(technical);
    } catch (error) {
      if (active() && !controller.signal.aborted) telemetryStatus.textContent = error.message || t("load_error");
    }
  }
  async function refresh() {
    if (!active()) return;
    await Promise.all([refreshSummary(), reloadList(), runningPager?.refresh()]);
  }
  function scheduleFallback() {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
    if (!active() || liveState === "online" || document.hidden) return;
    const delay = fallbackDelay;
    fallbackTimer = setTimeout(async () => {
      fallbackTimer = null;
      if (!active() || liveState === "online" || document.hidden) return;
      await refresh();
      fallbackDelay = Math.min(60000, Math.round(fallbackDelay * 1.8));
      scheduleFallback();
    }, delay);
  }
  function unpinTask(id) {
    if (id !== focusTask || pinned.hidden || !active()) return;
    pinned.hidden = true;
    pinnedRows.reset();
    if (!dialog.open) updateTaskUrl("");
  }
  async function archiveOne(id, button = null) {
    if (!(await App.confirm(t("archive_confirm"))) || !active()) return false;
    if (button) button.disabled = true;
    try {
      await api("/api/admin/system/tasks/" + encodeURIComponent(id) + "/actions/archive", { method: "POST" });
      selected.delete(id);
      unpinTask(id);
      updateSelection();
      App.toast(t("archive_success"));
      await Promise.allSettled([refreshSummary(), pager?.refresh()]);
      return true;
    } catch (error) {
      if (active()) App.toast(error.message || t("action_error"), true);
      return false;
    } finally {
      if (button) button.disabled = false;
    }
  }
  function nativeButtons(item, target) {
    if (!item.capabilities?.manage) return;
    for (const verb of ["cancel", "retry"]) {
      const label = verb === "cancel" && item.capabilities.stopping ? "engine_stopping" : "native_" + verb;
      const button = node("button", t(label), "btn btn-sm btn-light-" + (verb === "cancel" ? "danger" : "primary"));
      button.type = "button";
      const available = item.capabilities?.[verb] === true;
      button.disabled = !available || nativePending.has(item.id);
      if (!available) {
        const wrapper = node("span", "", "d-inline-flex");
        wrapper.title = t(item.capabilities.reasons?.[verb] || "native_unavailable");
        button.setAttribute("aria-label", t("native_" + verb) + " · " + wrapper.title);
        wrapper.append(button);
        target.append(wrapper);
        continue;
      }
      button.addEventListener("click", async () => {
        if (!active() || nativePending.has(item.id)) return;
        nativePending.add(item.id);
        button.disabled = true;
        try {
          const key = item.sourceNamespace === "github-actions" ? "native_" : "engine_";
          const confirmKey =
            item.sourceNamespace === "backup-upload" ? "upload_cancel_confirm" : key + verb + "_confirm";
          if (!(await App.confirm(t(confirmKey))) || !active()) return;
          await api("/api/admin/system/tasks/" + encodeURIComponent(item.id) + "/actions/" + verb, { method: "POST" });
          if (!active()) return;
          App.toast(t(key + verb + "_requested"));
          nativePending.delete(item.id);
          await Promise.allSettled([refreshSummary(), pager?.refresh()]);
        } catch (error) {
          if (active()) App.toast(error.message || t("action_error"), true);
        } finally {
          nativePending.delete(item.id);
          button.disabled = false;
        }
      });
      target.append(button);
    }
  }
  function deleteButton(item, target) {
    if (!item.capabilities?.delete) return;
    const button = node("button", t("delete_record"), "btn btn-sm btn-light-danger");
    button.type = "button";
    button.dataset.taskRecordDelete = item.id;
    button.addEventListener("click", () => void deleteRecords([item.id], button));
    target.append(button);
  }
  async function deleteRecords(ids, button, filters) {
    if (bulkBusy || (!filters && !ids.length) || !active()) return;
    bulkBusy = true;
    button.disabled = true;
    updateSelection();
    const totals = { count: 0, pending: 0, unavailable: 0 };
    try {
      const scope = [
        t(github ? "tab_github" : "tasks_heading"),
        statusFilter.selectedOptions[0]?.textContent,
        ...(github ? [] : [categoryFilter.selectedOptions[0]?.textContent]),
        archiveFilter.selectedOptions[0]?.textContent,
        filters?.q
      ]
        .filter(Boolean)
        .join(" · ");
      const message = filters
        ? t("delete_filtered_confirm", { scope })
        : t("delete_confirm").replace("{count}", String(ids.length));
      if (!(await App.confirm(message)) || !active()) return;
      bulkHint.textContent = t("delete_progress", totals);
      let cursor = null;
      let index = 0;
      do {
        const body = filters
          ? { filters, cursor, confirmation: "DELETE_FILTERED_TASK_RECORDS" }
          : { ids: ids.slice(index, index + 50), confirmation: "DELETE_TASK_RECORDS" };
        const result = await api("/api/admin/system/tasks/delete-records", { method: "POST", body }).catch(
          async error => {
            if (error.status !== 429 || !error.retryAfterMs) throw error;
            await new Promise(resolve => setTimeout(resolve, error.retryAfterMs));
            if (!active()) return null;
            return api("/api/admin/system/tasks/delete-records", { method: "POST", body });
          }
        );
        if (!result || !active()) return;
        for (const item of result.results) {
          if (item.status === "not_available") continue;
          selected.delete(item.id);
          unpinTask(item.id);
          if (item.id === currentDetail?.task?.id) dialog.close();
        }
        totals.count += result.deleted + result.deferred;
        totals.pending += result.deferred;
        totals.unavailable += result.unavailable;
        bulkHint.textContent = t("delete_progress", totals);
        cursor = result.nextCursor;
        index += 50;
      } while (active() && (filters ? cursor : index < ids.length));
      if (active()) {
        App.toast(
          t("delete_result")
            .replace("{count}", totals.count)
            .replace("{pending}", totals.pending)
            .replace("{unavailable}", totals.unavailable)
        );
      }
    } catch (error) {
      if (active())
        App.toast(
          totals.count ? t("delete_partial", { count: totals.count }) : error.message || t("action_error"),
          true
        );
    } finally {
      bulkBusy = false;
      button.disabled = false;
      bulkHint.textContent = t("selection_help");
      updateSelection();
      if (active() && totals.count) await refresh();
    }
  }
  deleteSelected.addEventListener("click", () => void deleteRecords([...selected], deleteSelected));
  deleteFiltered.addEventListener("click", () => {
    if (!validateSearch()) return;
    const query = new URLSearchParams(queryString(null, 20));
    query.delete("limit");
    void deleteRecords([], deleteFiltered, Object.fromEntries(query));
  });
  bulkButton.addEventListener("click", async () => {
    if (bulkBusy) return;
    const ids = [...selected].slice(0, 50);
    if (
      !ids.length ||
      !(await App.confirm(t("bulk_archive_confirm").replace("{count}", String(ids.length)))) ||
      !active()
    )
      return;
    if (bulkBusy) return;
    bulkBusy = true;
    updateSelection();
    try {
      const review = await api("/api/admin/system/tasks/list?" + queryString(null, 1, ids));
      if (!active()) return;
      if (!Array.isArray(review.archiveEligible)) {
        App.toast(t("archive_selection_unverified"), true);
        return;
      }
      const allow = new Set(review.archiveEligible);
      if (ids.some(id => !allow.has(id))) {
        App.toast(t("archive_selection_changed"), true);
        await reloadList();
        return;
      }
      const result = await api("/api/admin/system/tasks/bulk-actions", {
        method: "POST",
        body: { action: "archive", ids }
      });
      selected.clear();
      updateSelection();
      App.toast(
        t("archive_result")
          .replace("{succeeded}", String(result.succeeded || 0))
          .replace("{failed}", String(result.failed || 0))
      );
      await Promise.allSettled([refreshSummary(), pager?.refresh()]);
    } catch (error) {
      if (active()) App.toast(error.message || t("action_error"), true);
    } finally {
      bulkBusy = false;
      updateSelection();
    }
  });
  function retainEligible(checked, eligible) {
    if (!Array.isArray(eligible)) return;
    const allowed = new Set(eligible);
    for (const id of checked) if (!allowed.has(id)) selected.delete(id);
    updateSelection();
  }

  function resetDialog() {
    detailSectionGeneration++;
    sectionController?.abort();
    sectionController = null;
    dialog.replaceChildren();
    eventCursor = null;
    eventItems = [];
    eventLoading = false;
    currentDetail = null;
    detailContent = null;
    detailSection = "overview";
  }
  function addField(listElement, label, value) {
    if (value == null || value === "") return;
    const term = node("dt", label, "col-sm-4 text-muted fw-semibold mb-2");
    const detail = node(
      "dd",
      typeof value === "object" ? JSON.stringify(value) : String(value),
      "col-sm-8 text-break mb-2"
    );
    listElement.append(term, detail);
  }
  function createDialogFrame(task, loading = false) {
    resetDialog();
    const frame = node("div", "", "bg-body");
    const header = node("div", "", "d-flex justify-content-between align-items-start gap-3 p-4 border-bottom");
    if (options.detailOnly) header.classList.add("sticky-top", "bg-body");
    const heading = node("div", "", "min-w-0");
    const dialogTitle = node(
      "h3",
      task.kind ? window.TaskCenterLive.taskTitle(task, t) : task.title || t("details"),
      "fs-3 fw-bold mb-1 text-break"
    );
    dialogTitle.id = "task-center-dialog-title-" + Math.random().toString(36).slice(2, 9);
    dialog.setAttribute("aria-labelledby", dialogTitle.id);
    dialog.removeAttribute("aria-label");
    heading.append(dialogTitle, node("div", task.id, "text-muted fs-8 text-break"));
    const close = node("button", t("close"), "btn btn-sm btn-light");
    close.type = "button";
    close.addEventListener("click", () => dialog.close());
    header.append(heading, close);
    const controls = node("div", "", "d-flex flex-wrap align-items-center gap-2 p-4 pb-0");
    const content = node("div", "", "p-4");
    detailContent = content;
    content.id = "task-center-detail-content-" + Math.random().toString(36).slice(2, 9);
    frame.append(header, controls);
    if (options.detailOnly) {
      const status = node("div", "", "px-4");
      status.dataset.taskDetailConnection = "";
      status.setAttribute("aria-live", "polite");
      frame.append(status);
    }
    frame.append(content);
    dialog.append(frame);
    close.focus({ preventScroll: true });
    if (loading) return { content };
    const sections = ["overview", "events", "steps", "relations"];
    const tabs = {};
    for (const name of sections) {
      const button = node("button", t(name), "btn btn-sm btn-light-secondary task-center-v2-tab");
      button.type = "button";
      button.setAttribute("aria-pressed", String(name === "overview"));
      button.setAttribute("aria-controls", content.id);
      if (["events", "steps"].includes(name) && !task.capabilities?.viewLogs) button.disabled = true;
      button.addEventListener("click", () => {
        for (const tab of Object.values(tabs)) {
          tab.classList.remove("active");
          tab.setAttribute("aria-pressed", "false");
        }
        button.classList.add("active");
        button.setAttribute("aria-pressed", "true");
        detailSection = name;
        void renderDetailSection(name, content, currentDetail.task);
      });
      controls.append(button);
      tabs[name] = button;
    }
    if (options.canDiagnostics) {
      const download = node("button", t("download_diagnostics"), "btn btn-sm btn-light-primary ms-auto");
      download.type = "button";
      download.addEventListener("click", () => void downloadDiagnostics(task.id, download));
      controls.append(download);
    }
    if (
      document.querySelector("[data-admin-root]")?.dataset.adminRole === "admin" &&
      task.sourceNamespace === "github-actions" &&
      /^[a-f0-9]{24}$/.test(task.id)
    ) {
      const studio = node("a", App.t("workflow_studio.open_run"), "btn btn-sm btn-light-primary");
      studio.href = "/admin?tab=core&coreTab=githubCenter&ciStudio=1&ciTask=" + task.id;
      controls.append(studio);
    }
    nativeButtons(task, controls);
    deleteButton(task, controls);
    if (canDiscard && task.capabilities?.archive) {
      const archive = node("button", t("archive"), "btn btn-sm btn-light-danger");
      archive.type = "button";
      archive.addEventListener("click", async () => {
        const archived = await archiveOne(task.id, archive);
        if (archived && active()) dialog.close();
      });
      controls.append(archive);
    }
    return { content, tabs };
  }
  function renderCiJobs(content, task, ci, overview) {
    if (ci.truncated) content.append(node("div", t("ci_progress_truncated"), "text-muted mb-2"));
    const jobs = overview ? ci.jobs.filter(job => ["running", "failed"].includes(job.status)) : ci.jobs;
    for (const job of jobs) {
      const section = node("section", "", "border rounded p-3 mt-3");
      section.append(
        node("h4", job.name || t("ci_job"), "fs-6 fw-bold text-break"),
        node("span", statusText(job.status), "badge badge-light-" + statusColor(job.status))
      );
      if (job.startedAt)
        section.append(node("div", t("ci_started_at", { time: date(job.startedAt) }), "text-muted fs-7 mt-1"));
      if (job.finishedAt)
        section.append(node("div", t("ci_finished_at", { time: date(job.finishedAt) }), "text-muted fs-7 mt-1"));
      const steps = overview ? job.steps.filter(step => step.status === job.status) : job.steps;
      for (const step of steps) {
        const row = node(
          "div",
          "",
          "d-flex flex-wrap justify-content-between align-items-start gap-2 border-top pt-2 mt-2"
        );
        const label = node("div", "", "text-break");
        label.append(node("div", step.name || t("ci_step_number", { number: step.number })));
        const times = [
          step.startedAt && t("ci_started_at", { time: date(step.startedAt) }),
          step.finishedAt && t("ci_finished_at", { time: date(step.finishedAt) })
        ].filter(Boolean);
        if (times.length) label.append(node("div", times.join(" · "), "text-muted fs-8"));
        row.append(label, node("span", statusText(step.status), "badge badge-light-" + statusColor(step.status)));
        section.append(row);
      }
      for (const message of job.errors) {
        const log = node("pre", message, "bg-light-danger text-danger rounded p-3 mt-2 mb-0 text-break");
        log.style.whiteSpace = "pre-wrap";
        section.append(log);
      }
      if (ci.repository && Number.isSafeInteger(job.id) && job.id > 0 && Number.isSafeInteger(task.metadata?.runId)) {
        const link = node("a", t("ci_open_job"), "d-inline-block mt-2");
        link.href = `https://github.com/${ci.repository}/actions/runs/${task.metadata.runId}/job/${job.id}`;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        section.append(link);
      }
      content.append(section);
    }
    if (!overview && !jobs.length) content.append(node("div", t("no_steps"), "text-muted"));
  }
  async function renderDetailSection(name, content, task, eventMode = "initial") {
    if (!active() || currentDetail?.task?.id !== task.id) return;
    if (name === "events" && eventLoading) return;
    eventLoading = name === "events";
    sectionController?.abort();
    const controller = new AbortController();
    sectionController = controller;
    const generation = ++detailSectionGeneration;
    const isCurrent = () =>
      active() &&
      !controller.signal.aborted &&
      generation === detailSectionGeneration &&
      currentDetail?.task?.id === task.id;
    if (eventMode === "initial") content.replaceChildren(node("div", t("loading"), "text-muted"));
    try {
      if (name === "overview") {
        const details = node("dl", "", "row mb-0");
        for (const [key, label, value] of [
          ["status", t("status_label"), taskStatusText(task)],
          ["kind", t("kind"), task.kind],
          ["category", t("category"), categoryText(task.category)],
          ["source", t("source"), task.source || task.sourceNamespace],
          ["nativeStatus", t("native_status"), task.nativeStatus],
          ["sourceId", t("native_id"), task.sourceId],
          ["nodeId", t("node"), task.nodeId],
          ["engine", t("engine"), task.engine],
          ["stage", t("stage"), window.TaskCenterLive.progressView(task, t).phase],
          ["correlationId", t("correlation"), task.correlationId],
          ["resource", t("resource"), task.resourceType ? task.resourceType + ": " + (task.resourceId || "") : ""],
          ["attempt", t("attempt"), task.attempt ? task.attempt + " / " + (task.maxAttempts || task.attempt) : ""],
          ["createdAt", t("created"), date(task.createdAt)],
          ["startedAt", t("started"), date(task.startedAt)],
          [
            "estimatedAt",
            t("ci_estimated_finish"),
            ciEta(task) || (currentDetail.ciProgress?.jobs && !task.isTerminal ? t("ci_eta_pending") : "")
          ],
          ["finishedAt", t("finished"), date(task.finishedAt)],
          ["heartbeatAt", t("heartbeat"), date(task.heartbeatAt || task.lastSeenAt)],
          ["errorCode", t("error_code"), task.errorCode],
          ["errorMessage", t("error"), task.errorMessage || (task.errorCode && deployReason(task)) || task.message],
          ["blockedReason", t("blocked_reason"), blockedReasonText(task)]
        ])
          addField(details, label, value);
        content.replaceChildren(details);
        if (deployStale(task)) content.append(node("div", t("deploy_stale"), "alert alert-warning"));
        renderProgress(content, task);
        const ci = currentDetail?.ciProgress;
        if (ci?.jobs) renderCiJobs(content, task, ci, true);
        else if (ci) {
          const summary = ci.unavailable
            ? t("ci_progress_unavailable")
            : t(ci.completeList ? "ci_progress_complete_list" : "ci_progress_observed", ci);
          content.append(node("div", summary, "text-muted mt-3"));
          for (const item of ci.running || [])
            content.append(
              node("div", t(item.step ? "ci_progress_job_step" : "ci_progress_job_running", item), "text-muted")
            );
        }
        if (isDeploy(task) && task.metadata?.activation) {
          const receipt = task.metadata;
          const status = receipt.workflowConclusion || "pending";
          const label = App.t(`update_management.labels.${status}`);
          content.append(
            node(
              "p",
              App.t("recovery_center.receipt", {
                workflow: label === "update_management.labels." + status ? status : label,
                activation: App.t(["recovery_center", receipt.activation].join(".")),
                at: receipt.observedAt ? date(receipt.observedAt) : ""
              }),
              "fw-semibold text-break my-2"
            )
          );
        }
        if (isDeploy(task) && task.nativeStatus === "recovery_coordinator_pending") {
          content.append(
            node(
              "p",
              task.metadata?.activation === "verified"
                ? App.t("recovery_center.verified_pending")
                : App.t("recovery_center.unverified_pending"),
              "text-warning-emphasis fw-semibold"
            )
          );
        }
        if (task.metadata && Object.keys(task.metadata).length) {
          content.append(node("h4", t("safe_metadata"), "fs-6 fw-bold mt-5"));
          const pre = node("pre", JSON.stringify(task.metadata, null, 2), "bg-light rounded p-3 text-wrap");
          pre.style.maxHeight = "240px";
          pre.style.overflow = "auto";
          content.append(pre);
        }
        if (
          options.canReadQueue &&
          task.sourceNamespace === "core-job" &&
          /^[a-f0-9]{24}$/i.test(task.sourceId || "")
        ) {
          const job = node("a", t("open_queue_job"), "btn btn-sm btn-light-primary mt-3");
          job.href = "/admin?tab=tasks&taskTab=queue&job=" + encodeURIComponent(task.sourceId);
          content.append(job);
        }
        if (task.result && Object.keys(task.result).length) {
          content.append(node("h4", t("result"), "fs-6 fw-bold mt-5"));
          const pre = node("pre", JSON.stringify(task.result, null, 2), "bg-light rounded p-3 text-wrap");
          pre.style.maxHeight = "240px";
          pre.style.overflow = "auto";
          content.append(pre);
        }
        if (currentDetail?.lock) {
          content.append(node("h4", t("lock"), "fs-6 fw-bold mt-5"));
          content.append(node("pre", JSON.stringify(currentDetail.lock, null, 2), "bg-light rounded p-3 text-wrap"));
        }
        return;
      }
      if (name === "events") {
        const params = new URLSearchParams({ limit: "50" });
        if (eventMode === "more" && eventCursor) params.set("cursor", eventCursor);
        const result = await api("/api/admin/system/tasks/" + encodeURIComponent(task.id) + "/events?" + params, {
          signal: controller.signal
        });
        if (!isCurrent()) return;
        const items = result.items || [];
        if (eventMode === "more") eventItems = eventItems.concat(items);
        else if (eventMode === "refresh" && eventItems.length && items.some(item => item.seq === eventItems[0].seq)) {
          const first = eventItems[0].seq;
          eventItems = items.filter(item => item.seq > first).concat(eventItems);
        } else {
          eventItems = items;
          eventCursor = result.nextCursor || null;
        }
        if (eventMode === "more") eventCursor = result.nextCursor || null;
        const host = node("div", "", "d-flex flex-column gap-3");
        for (const item of eventItems) host.append(renderTimelineEvent(item, task));
        if (eventCursor) {
          const more = node("button", t("load_more"), "btn btn-sm btn-light-primary align-self-start");
          more.type = "button";
          more.addEventListener("click", () => void renderDetailSection("events", content, task, "more"));
          host.append(more);
        } else if (!eventItems.length) host.append(node("div", t("no_events"), "text-muted"));
        const ci = currentDetail.ciProgress;
        if (ci?.jobs?.length) {
          host.append(node("h4", t("ci_jobs_heading"), "fs-6 fw-bold mt-3 mb-0"));
          renderCiJobs(host, task, ci, false);
        }
        content.replaceChildren(host);
        return;
      }
      if (name === "steps") {
        if (currentDetail.ciProgress?.jobs) {
          content.replaceChildren();
          renderCiJobs(content, task, currentDetail.ciProgress, false);
          return;
        }
        const result = await api("/api/admin/system/tasks/" + encodeURIComponent(task.id) + "/steps?limit=100", {
          signal: controller.signal
        });
        if (!isCurrent()) return;
        const host = node("div", "", "d-flex flex-column gap-2");
        for (const item of result.items || []) {
          const row = node("div", "", "border rounded p-3 d-flex flex-wrap justify-content-between gap-2");
          row.append(
            node("span", item.titleKey || item.stepKey, "fw-semibold text-break"),
            node("span", t("step_status_" + item.status), "badge badge-light-secondary")
          );
          if (item.errorCode) row.append(node("span", item.errorCode, "text-danger fs-7"));
          host.append(row);
        }
        if (!host.children.length) host.append(node("div", t("no_steps"), "text-muted"));
        content.replaceChildren(host);
        return;
      }
      const relations = await api("/api/admin/system/tasks/" + encodeURIComponent(task.id) + "/relations", {
        signal: controller.signal
      });
      if (!isCurrent()) return;
      const host = node("div", "", "d-flex flex-column gap-3");
      const groups = [
        ["parent", relations.parent ? [relations.parent] : []],
        ["children", relations.children || []],
        ["dependencies", relations.dependencies || []],
        ["related_attempts", relations.attempts || []]
      ];
      for (const [label, items] of groups) {
        if (!items.length) continue;
        const section = node("section", "", "border rounded p-3");
        section.append(node("h4", t(label), "fs-6 fw-bold mb-2"));
        for (const linked of items) {
          const line = node("div", "", "d-flex flex-wrap justify-content-between gap-2 py-1");
          const text = linked.title || linked.id;
          const link = node(
            "a",
            linked.attempt ? t("related_attempt", { number: linked.attempt, title: text }) : text,
            "link-primary text-break"
          );
          link.href = "/admin?tab=tasks&task=" + encodeURIComponent(linked.id);
          line.append(link, node("span", statusText(linked.status), "badge badge-light-secondary"));
          section.append(line);
        }
        host.append(section);
      }
      if (!host.children.length) host.append(node("p", t("no_relations"), "text-muted"));
      if (relations.truncated) host.append(node("div", t("relations_truncated"), "text-warning fs-7"));
      content.replaceChildren(host);
    } catch (error) {
      if (isCurrent() && eventMode !== "refresh")
        detailError(content, error, () => renderDetailSection(name, content, task, eventMode));
    } finally {
      if (name === "events" && generation === detailSectionGeneration) eventLoading = false;
    }
  }
  function renderTimelineEvent(item, task) {
    const row = node("article", "", "border rounded p-3");
    const type = String(item.type || "");
    const key = "event_" + type.replaceAll(".", "_");
    const translated = t(key);
    const recoveryPhase = type === "task.recovery_phase" && recoveryPhases.has(item.stage);
    const phase = window.TaskCenterLive.phaseLabel(item.stage, t, task.sourceNamespace);
    const label = recoveryPhase ? phase : translated.endsWith("." + key) ? t("event_generic") : translated;
    row.append(node("div", label + " · " + date(item.occurredAt || item.receivedAt), "fw-semibold fs-7"));
    if (phase && phase !== label && phase !== item.message)
      row.append(node("div", phase, "fw-semibold text-break mt-1"));
    const status = [item.previousStatus, item.nextStatus].filter(Boolean).map(statusText);
    if (status.length) row.append(node("div", status.join(" → "), "text-muted mt-1"));
    const progress = item.metadata?.progress;
    const measured = window.TaskCenterLive.progressView(
      {
        progress,
        progressMode: "determinate",
        progressCompleted: item.metadata?.completed,
        progressTotal: item.metadata?.total,
        progressUnit: item.metadata?.unit
      },
      t
    ).value;
    if (measured) row.append(node("div", measured, "text-muted fs-7 mt-1"));
    if (item.message && item.message !== type && item.message !== label && item.message !== phase) {
      if (item.message.length > 200 || item.message.includes("\n")) {
        const details = node("details", "", "mt-2");
        details.append(
          node("summary", t("event_log_details"), "text-primary"),
          node("pre", item.message, "text-wrap text-break mb-0 mt-2")
        );
        row.append(details);
      } else row.append(node("div", item.message, "text-muted text-break mt-1"));
    }
    if (type) {
      const details = node("details", "", "text-muted fs-8 mt-2");
      details.append(node("summary", t("event_technical_details")), node("code", type, "text-break"));
      row.append(details);
    }
    return row;
  }
  function detailError(content, error, retry) {
    const again = node("button", t("retry_loading"), "btn btn-sm btn-light-primary mt-2");
    again.type = "button";
    again.addEventListener("click", () => void retry());
    content.replaceChildren(node("div", error.message || t("detail_error"), "text-danger text-break"), again);
  }
  async function downloadDiagnostics(id, button) {
    button.disabled = true;
    try {
      const response = await fetch("/api/admin/system/tasks/" + encodeURIComponent(id) + "/diagnostics.zip", {
        credentials: "same-origin",
        signal: detailController?.signal
      });
      if (!response.ok) {
        if (
          response.status === 401 &&
          document.body?.dataset.appAuthenticated === "true" &&
          !location.pathname.startsWith("/auth/login")
        ) {
          sessionStorage.setItem("auth_session_replaced", "1");
          location.replace("/auth/login");
          return;
        }
        throw new Error(t("diagnostics_error"));
      }
      if (!(response.headers.get("content-type") || "").includes("application/zip"))
        throw new Error(t("diagnostics_error"));
      const blob = await response.blob();
      if (!active()) return;
      const url = URL.createObjectURL(blob);
      const link = node("a");
      link.href = url;
      link.download =
        "task-diagnostics-" +
        String(id)
          .replace(/[^a-f0-9]/gi, "")
          .slice(0, 24) +
        ".zip";
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (active() && error?.name !== "AbortError") App.toast(error.message || t("diagnostics_error"), true);
    } finally {
      button.disabled = false;
    }
  }
  async function openTask(id, button) {
    if (!active()) return;
    if (button) opener = button;
    openedTaskId = id;
    detailController?.abort();
    const controller = new AbortController();
    detailController = controller;
    const generation = ++detailGeneration;
    if (!options.detailOnly) updateTaskUrl(id);
    const { content } = createDialogFrame({ id }, true);
    content.append(node("div", t("loading"), "text-muted"));
    if (!dialog.open) dialog.showModal();
    try {
      const result = await api("/api/admin/system/tasks/" + encodeURIComponent(id) + "?nativeProgress=true", {
        signal: controller.signal
      });
      if (!active() || generation !== detailGeneration || controller.signal.aborted) return;
      const frame = createDialogFrame(result.task);
      currentDetail = result;
      frame.tabs.overview.classList.add("active");
      await renderDetailSection("overview", frame.content, result.task);
    } catch (error) {
      if (active() && generation === detailGeneration && !controller.signal.aborted)
        detailError(content, error, () => openTask(id));
    } finally {
      if (detailController === controller) detailController = null;
    }
  }
  async function refreshOpenDetail() {
    const task = currentDetail?.task;
    if (!dialog.open || !task || (options.detailOnly && task.isTerminal)) return;
    if (task.liveOnly) {
      try {
        await api("/api/admin/system/tasks/" + encodeURIComponent(task.id) + "?preview=true");
      } catch (error) {
        if (active() && currentDetail?.task?.id === task.id && error.status === 404) {
          if (!options.detailOnly) dialog.close();
          else {
            currentDetail.task = { ...task, isTerminal: true };
            const status = dialog.querySelector("[data-task-detail-connection]");
            status?.replaceChildren(node("p", t("live_check_finished"), "text-muted"));
          }
        }
      }
      return;
    }
    const content = detailContent;
    if (!github && !options.detailOnly) {
      if (detailSection === "events") void renderDetailSection("events", content, task, "refresh");
      return;
    }
    if (options.detailOnly && detailController) return;
    detailController?.abort();
    const controller = new AbortController();
    detailController = controller;
    try {
      const result = await api("/api/admin/system/tasks/" + encodeURIComponent(task.id) + "?nativeProgress=true", {
        signal: controller.signal
      });
      if (!active() || controller.signal.aborted || !dialog.open || detailContent !== content) return;
      if (result.ciProgress?.unavailable && currentDetail.ciProgress?.jobs)
        result.ciProgress = currentDetail.ciProgress;
      currentDetail = result;
      dialog.querySelector("[data-task-detail-connection]")?.replaceChildren();
      if (detailSection === "events") void renderDetailSection("events", content, result.task, "refresh");
      else if (["overview", "steps"].includes(detailSection))
        void renderDetailSection(detailSection, content, result.task);
    } catch (error) {
      if (options.detailOnly && active() && !controller.signal.aborted && dialog.open && detailContent === content) {
        const status = dialog.querySelector("[data-task-detail-connection]");
        if (status) {
          status.replaceChildren(node("span", error.message || t("load_error"), "text-danger"));
          const retry = node("button", t("refresh"), "btn btn-sm btn-light-primary ms-2");
          retry.type = "button";
          retry.addEventListener("click", () => void refreshOpenDetail());
          status.append(retry);
        }
      }
    } finally {
      if (detailController === controller) detailController = null;
    }
  }
  async function loadInsight(name) {
    if (!active()) return;
    insightController?.abort();
    const controller = new AbortController();
    insightController = controller;
    const generation = ++insightGeneration;
    insightPanel.replaceChildren(node("div", t("loading"), "text-muted"));
    const pathByName = {
      coverage: "/api/admin/system/tasks/coverage",
      stuck: "/api/admin/system/tasks/stuck?limit=50",
      analytics: "/api/admin/system/tasks/analytics",
      locks: "/api/admin/system/tasks/locks?limit=50&activeOnly=false",
      settings: "/api/admin/system/tasks/settings"
    };
    try {
      const data = await api(pathByName[name], { signal: controller.signal });
      if (!active() || generation !== insightGeneration || controller.signal.aborted) return;
      const host = node("div", "", "d-flex flex-column gap-3");
      if (name === "coverage") {
        host.append(
          node(
            "div",
            t("runtime_status") + ": " + (data.runtimeVerified ? t("runtime_verified") : t("runtime_unverified")),
            "fw-semibold"
          ),
          node(
            "div",
            t("records") + ": " + String(data.total || 0) + " · " + JSON.stringify(data.dispositionCounts || {}),
            "text-muted text-break"
          ),
          node("div", (data.limitations || []).join(" "), "text-muted fs-7 text-break")
        );
      } else if (name === "stuck") {
        host.append(node("div", t("stuck_read_only_note"), "text-muted fs-7"));
        for (const item of data.items || []) {
          const row = node("div", "", "border rounded p-3");
          row.append(
            node("div", (item.kind || item.id) + " · " + statusText(item.status), "fw-semibold"),
            node("div", (item.stage || "—") + " · " + (item.reason || ""), "text-muted fs-7 text-break")
          );
          host.append(row);
        }
        if (!(data.items || []).length) host.append(node("div", t("no_stuck"), "text-muted"));
      } else if (name === "analytics") {
        host.append(
          node("div", t("records") + ": " + String(data.total || 0), "fw-semibold"),
          node(
            "div",
            t("roots") +
              ": " +
              String(data.roots || 0) +
              " · " +
              t("children_count") +
              ": " +
              String(data.children || 0)
          ),
          node(
            "div",
            t("p50") + ": " + duration(data.durationMs?.p50) + " · " + t("p95") + ": " + duration(data.durationMs?.p95)
          ),
          node("div", data.methodology || "", "text-muted fs-7 text-break")
        );
      } else if (name === "settings") {
        const settingsForm = document.createElement("form");
        settingsForm.className = "d-flex flex-column gap-3";
        settingsForm.dataset.taskCenterSettings = "1";
        const settingsFields = node("div", "", "row g-3");
        const controls = new Map();
        const days = t("days");
        const addSelect = (key, labelKey, values, formatValue) => {
          const id = "task-center-setting-" + key + "-" + Math.random().toString(36).slice(2, 9);
          const label = node("label", t(labelKey), "form-label fw-semibold");
          label.htmlFor = id;
          const select = document.createElement("select");
          select.className = "form-select form-select-sm";
          select.id = id;
          select.name = key;
          select.required = true;
          select.setAttribute("aria-label", t(labelKey));
          for (const value of values) {
            const option = node("option", formatValue(value));
            option.value = String(value);
            option.selected = Number(data[key]) === value;
            select.append(option);
          }
          const column = node("div", "", "col-12 col-md-6");
          column.append(label, select);
          settingsFields.append(column);
          controls.set(key, select);
        };
        const retentionChoices = {
          successRetentionDays: [7, 14, 30, 60, 90],
          failedRetentionDays: [30, 60, 90, 180, 365],
          criticalRetentionDays: [90, 180, 365, -1],
          logRetentionDays: [7, 14, 30, 60, 90]
        };
        for (const [key, labelKey] of [
          ["successRetentionDays", "retention_success"],
          ["failedRetentionDays", "retention_failed"],
          ["criticalRetentionDays", "retention_critical"],
          ["logRetentionDays", "retention_logs"]
        ]) {
          addSelect(key, labelKey, retentionChoices[key], value =>
            value === -1 ? t("unlimited") : String(value) + " " + days
          );
        }
        const cooldownChoices = Array.from({ length: 15 }, (_, index) => (index + 1) * 900);
        addSelect("notificationCooldownSeconds", "notification_cooldown", cooldownChoices, value => {
          const minutes = value / 60;
          return minutes % 60 === 0 ? String(minutes / 60) + " " + t("hours") : String(minutes) + " " + t("minutes");
        });
        const delivery = node("label", "", "form-check form-switch");
        const deliveryToggle = document.createElement("input");
        deliveryToggle.type = "checkbox";
        deliveryToggle.className = "form-check-input";
        deliveryToggle.name = "notificationsEnabled";
        deliveryToggle.checked = data.notificationsEnabled === true;
        delivery.append(deliveryToggle, node("span", t("notification_in_app_toggle"), "form-check-label"));
        const saveStatus = node("div", "", "text-muted fs-7");
        saveStatus.setAttribute("role", "status");
        saveStatus.setAttribute("aria-live", "polite");
        const saveButton = node("button", t("save_settings"), "btn btn-sm btn-primary align-self-start");
        saveButton.type = "submit";
        settingsForm.append(settingsFields, delivery, saveButton, saveStatus);
        settingsForm.addEventListener("submit", async event => {
          event.preventDefault();
          if (!active() || generation !== insightGeneration) return;
          const payload = Object.fromEntries([...controls].map(([key, select]) => [key, Number(select.value)]));
          if (deliveryToggle.checked !== data.notificationsEnabled)
            payload.notificationsEnabled = deliveryToggle.checked;
          for (const control of settingsForm.elements) control.disabled = true;
          saveStatus.className = "text-muted fs-7";
          saveStatus.textContent = t("saving_settings");
          try {
            const saved = await api("/api/admin/system/tasks/settings", { method: "PUT", body: payload });
            if (!active() || generation !== insightGeneration) return;
            for (const [key, select] of controls) select.value = String(saved[key]);
            data.notificationsEnabled = deliveryToggle.checked = saved.notificationsEnabled === true;
            saveStatus.className = "text-success fs-7";
            saveStatus.textContent = t("settings_saved");
          } catch (error) {
            if (!active() || generation !== insightGeneration) return;
            saveStatus.className = "text-danger fs-7";
            saveStatus.textContent = error.message || t("settings_save_error");
          } finally {
            if (active() && generation === insightGeneration) {
              for (const control of settingsForm.elements) control.disabled = false;
            }
          }
        });
        const previewButton = node(
          "button",
          t("notification_preview_button"),
          "btn btn-sm btn-light-primary align-self-start"
        );
        previewButton.type = "button";
        previewButton.dataset.taskCenterNotificationPreview = "1";
        const previewPanel = node("div", "", "border rounded p-3");
        previewPanel.dataset.taskCenterNotificationPreviewResult = "1";
        previewPanel.hidden = true;
        previewPanel.setAttribute("role", "status");
        previewPanel.setAttribute("aria-live", "polite");
        previewButton.setAttribute("aria-expanded", "false");
        previewButton.setAttribute("aria-controls", "task-center-notification-preview-" + generation);
        previewPanel.id = "task-center-notification-preview-" + generation;
        previewButton.addEventListener("click", async () => {
          if (!active() || generation !== insightGeneration) return;
          previewButton.disabled = true;
          try {
            const sample = await api("/api/admin/system/tasks/notifications/preview", { signal: controller.signal });
            if (!active() || generation !== insightGeneration || controller.signal.aborted) return;
            if (
              sample?.previewOnly !== true ||
              sample.sent !== false ||
              sample.deliveryAvailable !== false ||
              sample.providerConfigured !== true
            )
              throw new Error(t("notification_preview_unsafe"));
            previewPanel.replaceChildren(
              node("div", t("notification_preview_title"), "fw-semibold"),
              node("div", t("notification_preview_body"), "text-muted"),
              node(
                "div",
                t("notification_preview_event") + ": " + statusText(sample.status) + " · " + String(sample.kind || ""),
                "text-muted fs-7"
              ),
              node("div", t("notification_preview_only"), "text-muted fs-7")
            );
            previewPanel.hidden = false;
            previewButton.setAttribute("aria-expanded", "true");
          } catch (error) {
            if (active() && generation === insightGeneration && !controller.signal.aborted) {
              previewPanel.replaceChildren(
                node("div", error.message || t("notification_preview_error"), "text-danger")
              );
              previewPanel.hidden = false;
              previewButton.setAttribute("aria-expanded", "true");
            }
          } finally {
            if (active() && generation === insightGeneration) previewButton.disabled = false;
          }
        });
        host.append(
          node("div", t("auto_purge_policy") + ": " + t("auto_purge_disabled"), "text-muted"),
          node("div", t("task_protections_locked"), "text-muted fs-7"),
          node("div", t("settings_policy_note"), "alert alert-info p-3 mb-0"),
          node("div", t("settings_notification_note"), "text-muted fs-7"),
          previewButton,
          previewPanel,
          settingsForm
        );
      } else {
        const locks = [...(data.locks || []), ...(data.jobs || [])];
        host.append(
          node("div", t("lock_read_only_note"), "text-muted fs-7"),
          node("div", t("lock_waiters_unavailable"), "alert alert-info p-3 mb-0"),
          node(
            "div",
            t("lock_records") + ": " + String(locks.length) + (data.truncated ? " · " + t("locks_truncated") : ""),
            "text-muted fs-7"
          )
        );
        for (const item of locks) {
          const row = node("div", "", "border rounded p-3");
          const state = ["active", "expired", "unknown"].includes(item.leaseState) ? item.leaseState : "unknown";
          const worker =
            item.workerId && item.workerId !== item.owner ? " · " + t("lock_worker") + ": " + item.workerId : "";
          const leaseDate = item.leaseUntil || item.expiresAt;
          row.append(
            node("div", t("lock_kind") + ": " + (item.kind || "—"), "fw-semibold text-break"),
            node(
              "div",
              t("lock_source") + ": " + (item.source || "—") + " · " + t("lock_id") + ": " + (item.id || "—"),
              "text-muted fs-7 text-break"
            ),
            node("div", t("lock_holder") + ": " + (item.owner || "—") + worker, "text-muted fs-7 text-break"),
            node(
              "div",
              t("lock_state") +
                ": " +
                t("lock_state_" + state) +
                (item.status ? " · " + t("lock_native_status") + ": " + item.status : ""),
              "text-muted fs-7 text-break"
            ),
            node("div", t("lock_node") + ": " + (item.nodeId || "—"), "text-muted fs-7 text-break"),
            node(
              "div",
              (item.lockedAt ? t("lock_locked_at") + ": " + date(item.lockedAt) + " · " : "") +
                t("lock_lease_until") +
                ": " +
                date(leaseDate),
              "text-muted fs-7 text-break"
            )
          );
          if (item.lastSlot != null)
            row.append(node("div", t("lock_last_slot") + ": " + String(item.lastSlot), "text-muted fs-7"));
          host.append(row);
        }
        if (!locks.length) host.append(node("div", t("no_locks"), "text-muted"));
      }
      insightPanel.replaceChildren(host);
    } catch (error) {
      if (active() && generation === insightGeneration && !controller.signal.aborted)
        insightPanel.replaceChildren(node("div", error.message || t("load_error"), "text-danger text-break"));
    }
  }
  function duration(value) {
    if (value == null || !Number.isFinite(Number(value))) return "—";
    const seconds = Math.max(0, Math.round(Number(value) / 1000));
    if (seconds < 60) return seconds + "s";
    return Math.floor(seconds / 60) + "m " + (seconds % 60) + "s";
  }
  function onChanged(change = {}) {
    if (!active()) return;
    refreshDetailOnChange ||= Boolean(change.refresh || change.id === currentDetail?.task?.id);
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      if (!active()) return;
      void refresh();
      if (refreshDetailOnChange) {
        refreshDetailOnChange = false;
        void refreshOpenDetail();
      }
    }, 250);
  }
  function onLiveState(state) {
    if (!active()) return;
    liveState = state;
    setConnection(state);
    if (state === "online") {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
      fallbackDelay = 5000;
    } else scheduleFallback();
  }
  function onLiveSnapshot() {
    if (!active()) return;
    liveState = "online";
    setConnection("online");
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
    fallbackDelay = 5000;
    void refresh();
    void refreshOpenDetail();
  }
  if (options.detailOnly) {
    dialog.dataset.taskCenterHeaderDetail = "1";
    panel.replaceChildren(dialog);
    return {
      open: openTask,
      refresh: refreshOpenDetail,
      destroy() {
        ended = true;
        detailController?.abort();
        sectionController?.abort();
        if (dialog.open) dialog.close();
        dialog.remove();
      }
    };
  }
  statusFilter.addEventListener("change", () => void reloadList(true));
  categoryFilter.addEventListener("change", () => void reloadList(true));
  archiveFilter.addEventListener("change", () => void reloadList(true));
  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void reloadList(true), 300);
  });
  const historyRows = window.TaskCenterLive.rowList(
    list,
    item => renderTask(item),
    () => node("div", t("no_tasks"), "text-muted py-8 text-center")
  );
  const runningRows = window.TaskCenterLive.rowList(
    runningList,
    item => renderTask(item, true),
    () => node("p", t("no_running_tasks"), "text-muted mb-0 py-3")
  );
  const pinnedRows = window.TaskCenterLive.rowList(pinned, item => renderTask(item));
  function renderHistoryRows(items, append) {
    historyRows.reconcile(
      items.filter(item => {
        if (!github || item.id !== focusTask || pinned.hidden) return true;
        pinnedRows.reconcile([item]);
        return false;
      }),
      append
    );
    if (append && focusTask && items.some(item => item.id === focusTask))
      historyRows.get(focusTask)?.scrollIntoView({ block: "center" });
  }
  const runningPager = github
    ? null
    : App.ui.remoteTable({
        target: runningList,
        scrollRoot: runningViewport,
        mode: "cursor",
        limit: 10,
        isActive: active,
        fetchPage: async ({ cursor, limit, signal }) => {
          const query = new URLSearchParams({ status: "running", limit: String(limit), taskGroup, live: "true" });
          if (cursor) query.set("cursor", cursor);
          const page = await api("/api/admin/system/tasks/list?" + query, { signal });
          return { ...page, items: [...(page.liveItems || []), ...page.items] };
        },
        append: items => runningRows.reconcile(items, true),
        reconcile: items => runningRows.reconcile(items),
        reset: runningRows.reset
      });
  pager = App.ui.remoteTable({
    target: list,
    mode: "cursor",
    limit: 20,
    isActive: active,
    fetchPage: async ({ cursor, limit, signal }) => {
      const selection = cursor || selected.size > 50 ? [] : [...selected];
      const result = await api("/api/admin/system/tasks/list?" + queryString(cursor, limit, selection), { signal });
      if (!signal.aborted && active())
        retainEligible(selection, [...(result.deleteEligible || []), ...(result.archiveEligible || [])]);
      return result;
    },
    append: items => renderHistoryRows(items, true),
    reconcile: items => renderHistoryRows(items, false),
    reset: historyRows.reset,
    onError: error => {
      if (active()) listStatus.textContent = error.message || t("load_error");
    }
  });
  liveRelease = window.TaskCenterLive?.acquire({
    onChanged,
    onState: onLiveState,
    onSnapshot: onLiveSnapshot
  });
  if (!liveRelease) {
    liveState = "offline";
    setConnection("offline");
    scheduleFallback();
  }
  void refreshSummary();
  if (focusTask && github) {
    pinned.hidden = false;
    pinnedRows.reconcile([focusedTask]);
  } else if (focusTask) void openTask(focusTask);

  return () => {
    ended = true;
    clearTimeout(searchTimer);
    clearTimeout(changeTimer);
    clearTimeout(fallbackTimer);
    summaryController?.abort();
    insightController?.abort();
    detailController?.abort();
    sectionController?.abort();
    insightGeneration++;
    detailGeneration++;
    detailSectionGeneration++;
    liveRelease?.();
    liveRelease = null;
    pager?.destroy();
    runningPager?.destroy();
    if (dialog.open) dialog.close();
    dialog.remove();
    panel.replaceChildren();
  };
};
