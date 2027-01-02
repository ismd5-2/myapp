/** System update manager UI. Initial snapshot followed by incremental updates. */
window.renderSystemUpdates = (panel, vi, options = {}) => {
  const canWrite = options.canWrite === true;
  const reads = new Set();
  let liveVersion = 0,
    metaVersion = 0,
    stateVersion = 0,
    logVersion = 0,
    productionVersion = 0,
    watchGeneration = 0,
    actionBusy = false;
  const socket = window.App?.socket;
  const progressUI = window.AdminReleaseProgress;
  const progressText = (key, vars) => App.t(["release_progress", key].join("."), vars);
  let disposed = false;
  let state = {};
  let productionSnapshot = null;
  let setupSnapshot = null;
  let currentJobId = null;
  let selectedRun = new URLSearchParams(location.search).get("deployRun");
  if (!/^(?:\d{1,20}-\d{1,5}|request-[a-f0-9]{24})$/.test(selectedRun || "")) selectedRun = null;
  let closedProductionRun;
  const rollbackSha = new URLSearchParams(location.search).get("rollbackSha");
  let productionRunSignature;

  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const short = value => String(value || "").slice(0, 8) || "—";
  const date = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const isRunning = data => ["queued", "running"].includes(data?.state?.status);
  const active = () => !disposed && panel.isConnected;
  const request = async (path, options = {}) => {
    if (!active()) throw new DOMException("View disposed", "AbortError");
    if (options.method && options.method !== "GET") return App.request("/api/admin/system/updates" + path, options);
    const controller = new AbortController();
    reads.add(controller);
    try {
      return await App.request("/api/admin/system/updates" + path, { ...options, signal: controller.signal });
    } finally {
      reads.delete(controller);
    }
  };
  const toast = (...args) => {
    if (active()) App.toast(...args);
  };

  const scopeText = (key, vars) => App.t(`update_management.release_scope.${key}`, vars);
  const productionLabel = value => App.t(`update_management.labels.${value}`);
  const dashboard = (key, vars) => App.t(`update_management.production.${key}`, vars);
  const icon = (name, cls = "fs-3") => {
    const mark = node("i", "", "ki-outline ki-" + name + " " + cls);
    mark.setAttribute("aria-hidden", "true");
    return mark;
  };
  const header = node("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3 mb-5");
  const githubConfiguration = node("a", App.t("github_center.configuration"), "btn btn-sm btn-light");
  githubConfiguration.prepend(icon("setting-2"));
  githubConfiguration.href = "/admin?tab=core&coreTab=githubCenter&githubConfig=1";
  header.append(
    node("h2", App.t("frontend.admin_updates.update_management"), "fs-2 fw-bold mb-0"),
    githubConfiguration
  );

  const checkButton = node("button", App.t("frontend.admin_updates.check_for_updates"), "btn btn-sm btn-light-primary");
  checkButton.type = "button";
  checkButton.prepend(icon("arrows-circle"));
  checkButton.dataset.releaseCheck = "1";
  const deployButton = node("button", dashboard("deploy"), "btn btn-sm btn-primary");
  deployButton.type = "button";
  deployButton.prepend(icon("rocket"));
  deployButton.dataset.releaseDeploy = "1";
  const deployBlockReason = node("div", "", "fs-7 fw-semibold text-break");
  deployBlockReason.setAttribute("role", "status");
  deployBlockReason.id = "production-admission";
  deployButton.setAttribute("aria-describedby", deployBlockReason.id);

  function operationError(failure = {}) {
    const label = (kind, key) => {
      if (!/^[a-z0-9_.-]{1,95}$/.test(key || "")) return "";
      const path = `update_management.${kind}.${key}`;
      // Keep the safe diagnostic code if this host is ahead of the translation bundle.
      const translated =
        kind === "steps" ? App.t(`update_management.steps.${key}`) : App.t(`update_management.reasons.${key}`);
      return translated === path ? key.replaceAll("_", " ") : translated;
    };
    return App.t("update_management.action_error", {
      step: label("steps", failure.step || "host_agent"),
      reason: label("reasons", failure.reason || "host_operation_failed"),
      http: failure.httpStatus ? " (HTTP " + failure.httpStatus + ")" : ""
    });
  }

  const productionCard = node("section", "", "card border mb-5 release-dashboard");
  const productionBody = node("div", "", "card-body p-4 p-md-6");
  const productionHead = node("div", "", "d-flex flex-wrap gap-3 align-items-center justify-content-between mb-5");
  const identity = node("div", "", "mw-100");
  const repositoryName = node("div", "", "text-muted fs-7 text-break mt-1");
  const scopeState = node("div", "", "badge text-wrap text-start");
  scopeState.dataset.releaseScopeStatus = "1";
  scopeState.setAttribute("role", "status");
  identity.append(node("h3", productionLabel("deploy_production"), "fw-bold mb-0"), repositoryName);
  productionHead.append(identity, scopeState);
  const summary = node("div", "", "release-overview");
  const comparisonPanel = node("div");
  const versions = node("div", "", "release-endpoints");
  const scopeCounts = node("div", "", "fw-semibold text-gray-800 text-break fs-7 my-3");
  const scopeOpen = node("button", scopeText("details"), "btn btn-sm btn-link text-primary text-wrap text-start py-1");
  scopeOpen.append(icon("arrow-right", "fs-5 ms-1"));
  scopeOpen.type = "button";
  const impactLine = node("div", "", "text-break fs-7 text-muted mb-3");
  const scopeLinks = node("div", "", "d-flex flex-wrap align-items-center gap-3");
  scopeLinks.append(scopeOpen);
  comparisonPanel.append(versions, scopeCounts, impactLine, scopeLinks);
  const checks = node("div", "", "release-checks");
  checks.append(node("h4", dashboard("checks"), "fs-6 fw-bold mb-3"));
  const checkValues = {};
  for (const key of ["runtime", "scope", "ci", "safety", "history"]) {
    const row = node("div", "", "d-flex align-items-baseline justify-content-between gap-3 fs-7 py-1");
    row.dataset.releaseCheckItem = key;
    const value = node("span", "", "fw-semibold text-end text-break");
    row.append(node("span", dashboard(key), "text-gray-700"), value);
    checks.append(row);
    checkValues[key] = value;
  }
  summary.append(comparisonPanel, checks);
  const footer = node("div", "", "release-actions border-top pt-4 mt-4");
  const actions = node("div", "", "d-flex gap-2 flex-wrap");
  actions.append(checkButton, deployButton);
  footer.append(deployBlockReason, actions);
  productionBody.append(productionHead, summary, footer);
  productionCard.append(productionBody);

  const runsCard = node("section", "", "card border mb-5 release-dashboard");
  const runsBody = node("div", "", "card-body p-4 p-md-6");
  const runsHeading = node("div", "", "d-flex flex-wrap gap-2 align-items-center justify-content-between");
  const productionLive = node("div", "", "fs-7 text-muted");
  productionLive.setAttribute("role", "status");
  const activeRuns = node("div", "", "release-active");
  const runCount = node("span", "", "badge badge-light-primary");
  runCount.dataset.productionCount = "";
  runCount.setAttribute("aria-live", "polite");
  const runsTitle = node("h3", dashboard("runs"), "fw-bold mb-0 d-flex flex-wrap align-items-center gap-3");
  runsTitle.append(runCount);
  const observed = node("span", "", "text-muted fs-7");
  runsHeading.append(runsTitle, observed);
  const filterRow = node("div", "", "release-filters my-4");
  const historyFilter = (tag, name, label) => {
    const wrap = node("div");
    const control = node(tag, "", tag === "select" ? "form-select form-select-sm" : "form-control form-control-sm");
    control.dataset.productionFilter = name;
    control.setAttribute("aria-label", label);
    control.id = "production-filter-" + name;
    const caption = node("label", label, "form-label fs-8 text-muted mb-1");
    caption.htmlFor = control.id;
    wrap.append(caption, control);
    filterRow.append(wrap);
    return control;
  };
  const shaFilter = historyFilter("input", "sha", dashboard("search"));
  shaFilter.type = "search";
  shaFilter.maxLength = 40;
  shaFilter.placeholder = dashboard("search_hint");
  const statusFilter = historyFilter("select", "status", scopeText("history_status"));
  const sourceFilter = historyFilter("select", "source", scopeText("history_source"));
  for (const [select, values] of [
    [
      statusFilter,
      [
        "deployed",
        "no_app_changes",
        "up_to_date",
        "failure",
        "cancelled",
        "timed_out",
        "action_required",
        "startup_failure",
        "stale",
        "skipped",
        "rolled_back",
        "rollback_unverified",
        "recovery_required",
        "success_unverified",
        "post_verification_pending",
        "recovery_coordinator_pending",
        "scope_blocked",
        "dispatch_not_found"
      ]
    ],
    [sourceFilter, ["auto", "admin", "github"]]
  ]) {
    for (const value of ["", ...values]) {
      const option = node("option", value ? productionLabel(value) : App.t("recovery_center.origin_all"));
      option.value = value;
      select.append(option);
    }
  }
  const dateFilter = historyFilter("input", "date", scopeText("history_date"));
  dateFilter.type = "date";
  dateFilter.placeholder = "YYYY-MM-DD";
  const resetFilters = node("button", App.t("recovery_center.reset"), "btn btn-sm btn-light");
  resetFilters.type = "button";
  resetFilters.dataset.productionReset = "";
  filterRow.append(resetFilters);
  const productionRuns = node("div");
  const recoveryPanel = node("section");
  recoveryPanel.hidden = true;
  const evidenceStatus = node("div");
  const productionNotice = node("div", "", "text-danger text-break");
  productionNotice.setAttribute("role", "status");
  evidenceStatus.setAttribute("role", "status");
  runsBody.append(
    productionNotice,
    recoveryPanel,
    productionLive,
    activeRuns,
    runsHeading,
    filterRow,
    productionRuns,
    evidenceStatus
  );
  runsCard.append(runsBody);

  const { productionActive, productionReadiness } = progressUI;
  const productionStatusLabel = run => {
    const status = run.outcome || run.conclusion || run.status || "pending";
    const key = `update_management.labels.${status}`;
    const label = productionLabel(status);
    return label === key ? String(status).replaceAll("_", " ") : label;
  };
  const deploymentStatus = run =>
    run.assessment?.outcome ||
    run.outcome ||
    (run.conclusion === "success" ? "success_unverified" : run.conclusion) ||
    run.status ||
    "pending";
  const failedStatuses = new Set([
    "failure",
    "timed_out",
    "startup_failure",
    "action_required",
    "stale",
    "rolled_back",
    "recovery_required",
    "scope_blocked"
  ]);
  const warningStatuses = new Set([
    "success_unverified",
    "post_verification_pending",
    "recovery_coordinator_pending",
    "rollback_unverified",
    "dispatch_not_found"
  ]);
  const deploymentStepKeys = new Map([
    ["Run actions/checkout@v4", "deploy_checkout"],
    ["Verify exact commit and tested PR evidence", "deploy_verify_ci"],
    ["Verify approved AWS target before SSH", "deploy_verify_aws_target"],
    ["Stage optional new-owner CI credential over pinned SSH stdin", "deploy_prepare_runner_credential"],
    ["Deploy verified commit", "deploy_verified_commit"],
    ["Remove staged host credential", "deploy_remove_runner_credential"]
  ]);
  const deploymentPhaseLabel = phase => {
    const key = `update_management.steps.${phase}`;
    const label = App.t(`update_management.steps.${phase}`);
    return label === key ? "" : label;
  };
  const deploymentStepLabel = name => {
    const key = deploymentStepKeys.get(name?.split(" / ").at(-1));
    return key ? deploymentPhaseLabel(key) || name : name;
  };
  const deploymentReason = value => {
    if (typeof value !== "string" || !/^[a-z0-9_-]{1,95}(?::[a-z0-9_-]{1,50})?$/.test(value)) return "";
    const base = value.split(":")[0];
    for (const code of new Set([value.replace(":", "_"), base])) {
      const key = `update_management.reasons.${code}`;
      const label = App.t(`update_management.reasons.${code}`);
      if (label !== key) return label;
    }
    return "";
  };
  const githubRunLink = run => {
    if (
      !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(run?.repository || "") ||
      !/^[1-9][0-9]*$/.test(run.runId || "") ||
      run.url !== "https://github.com/" + run.repository + "/actions/runs/" + run.runId
    )
      return null;
    const a = node("a", productionLabel("open_run"), "ms-2");
    a.href = run.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  };
  const productionRunKey = run => (run.runId ? run.runId + "-" + run.attempt : "request-" + run.correlation);
  const { productionProgress, productionJournal, hostStage } = progressUI.createProductionView({
    failedStatuses,
    warningStatuses,
    deploymentPhaseLabel,
    deploymentReason,
    productionStatusLabel,
    date
  });
  const productionLogs = new Map();
  const duration = (startedAt, finishedAt) => {
    const elapsed = Date.parse(finishedAt) - Date.parse(startedAt);
    return Number.isFinite(elapsed) && elapsed >= 0
      ? App.t("admin_p0.elapsed_seconds", { seconds: Math.round(elapsed / 1000) })
      : "";
  };
  const selectRun = key => {
    selectedRun = key;
    const url = new URL(location.href);
    if (key) url.searchParams.set("deployRun", key);
    else url.searchParams.delete("deployRun");
    history.replaceState(history.state, "", url);
  };
  const renderProductionRuns = all => {
    const term = shaFilter.value.trim().toLowerCase();
    const matches = run =>
      (!statusFilter.value || deploymentStatus(run) === statusFilter.value) &&
      (!sourceFilter.value || run.source === sourceFilter.value) &&
      (!term ||
        (term.startsWith("#")
          ? !!run.runId && String(run.runId) === term.slice(1)
          : String(run.sha || "").startsWith(term))) &&
      (!dateFilter.value || (run.startedAt && App.siteTime.localInput(run.startedAt).startsWith(dateFilter.value)));
    const running = all.filter(productionActive);
    const completed = all.filter(run => !productionActive(run));
    const filtered = completed.filter(matches);
    const runs = [...running, ...filtered];
    resetFilters.disabled = !(statusFilter.value || sourceFilter.value || shaFilter.value || dateFilter.value);
    runCount.textContent = filtered.length + " / " + completed.length;
    const liveKeys = new Set(all.map(productionRunKey));
    for (const key of productionLogs.keys()) if (!liveKeys.has(key)) productionLogs.delete(key);
    const confirmation =
      selectedRun?.startsWith("request-") && all.find(run => run.runId && "request-" + run.correlation === selectedRun);
    if (confirmation) selectRun(productionRunKey(confirmation));
    const signature = JSON.stringify([
      [...liveKeys],
      selectedRun,
      runs.map(({ journal, ...run }) => [run, hostStage({ host: run.host, journal })])
    ]);
    for (const run of runs) productionLogs.get(productionRunKey(run))?.update(productionJournal(run));
    if (signature === productionRunSignature) return;
    productionRunSignature = signature;
    const focused = document.activeElement;
    const focusedRun = focused?.closest("[data-production-run]")?.dataset.productionRun;
    const expanded = new Set(
      [...runsBody.querySelectorAll("[data-production-run]:has(details[open])")].map(row => row.dataset.productionRun)
    );
    activeRuns.replaceChildren();
    productionRuns.replaceChildren();
    const hiddenSelection = selectedRun && !runs.some(run => productionRunKey(run) === selectedRun);
    if (selectedRun && !liveKeys.has(selectedRun))
      productionRuns.append(node("p", App.t("admin_p0.deployment_outside_history"), "text-muted mb-2"));
    else if (hiddenSelection) productionRuns.append(node("p", dashboard("filtered_selection"), "text-muted mb-2"));
    for (const run of runs) {
      const key = productionRunKey(run);
      const live = productionActive(run);
      const parent = live ? activeRuns : productionRuns;
      const entry = node("details", "", "release-run");
      entry.dataset.productionRun = key;
      entry.open = key === selectedRun || (live && key !== closedProductionRun);
      const elapsed = live ? "" : duration(run.startedAt, run.updatedAt);
      const status = deploymentStatus(run);
      const color =
        status === "deployed"
          ? "success"
          : failedStatuses.has(status)
            ? "danger"
            : warningStatuses.has(status)
              ? "warning"
              : live
                ? "primary"
                : "secondary";
      const timeline = progressUI.createTimeline(productionLabel("deploy_production"));
      const progress = productionProgress(run, status);
      const percent = timeline.render(progress);
      const row = node("summary", "", "release-run-summary fw-semibold text-break cursor-pointer");
      const result = node("span", progress.summary, "badge text-wrap text-start badge-light-" + color);
      if (["success", "danger", "warning"].includes(color)) result.classList.add("text-" + color + "-emphasis");
      const info = node("span", "", "d-flex flex-wrap align-items-center gap-2");
      if (run.runId) info.append(node("span", "#" + run.runId + " · " + run.attempt, "text-gray-900 fw-bold"));
      info.append(node("span", short(run.sha), "font-monospace text-primary"), result);
      const meta = node("span", "", "fs-7 text-muted");
      meta.textContent = [productionLabel(run.source || "github"), date(run.startedAt), elapsed]
        .filter(Boolean)
        .join(" · ");
      const description = node("span");
      description.append(info, meta);
      const current = live && progress.steps.find(step => step.status === "running");
      if (current) description.append(node("span", current.label, "d-block text-primary fs-7"));
      const toggle = node("span", "", "d-flex align-items-center gap-3");
      toggle.append(node("span", percent + "%", "fw-bold"));
      progressUI.addToggleLabel(entry, toggle);
      row.append(description, toggle);
      row.addEventListener("click", event => {
        event.preventDefault();
        const open = !entry.open;
        if (!live) for (const sibling of productionRuns.querySelectorAll(":scope > details")) sibling.open = false;
        entry.open = open;
        if (live) closedProductionRun = open ? null : key;
        if (open || selectedRun === key) selectRun(open ? key : null);
        productionRunSignature = undefined;
      });
      entry.append(row);
      const content = node("div", "", "mt-2");
      content.append(timeline.element);
      const link = githubRunLink(run);
      if (link) {
        link.className = "btn btn-sm btn-light-primary me-2 my-2";
        link.prepend(icon("github"));
        content.append(link);
      }
      const assessment = run.assessment;
      const centerText = (key, vars) => App.t(["recovery_center", key].join("."), vars);
      if (assessment) {
        const line = node("p", "", "my-3 text-break fw-semibold");
        line.dataset.activation = assessment.activation;
        line.textContent = centerText("receipt", {
          workflow: productionStatusLabel({ status: run.conclusion || run.status }),
          activation: centerText(assessment.activation),
          at: date(assessment.observedAt || run.updatedAt)
        });
        content.append(line);
        if (assessment.bound) {
          const receipt = node("div", "", "release-receipt");
          for (const [key, value] of [
            ["before", run.host?.baselineSha],
            ["target", run.sha],
            ["observed_sha", assessment.observedSha]
          ]) {
            const field = node("div");
            field.append(
              node("span", dashboard(key), "fs-8 text-muted"),
              node("div", value || "—", "font-monospace fs-7 text-break user-select-all")
            );
            receipt.append(field);
          }
          content.append(receipt);
        }
        if (assessment.coordinator)
          content.append(
            node(
              "p",
              centerText(assessment.activation === "verified" ? "verified_pending" : "unverified_pending"),
              "text-warning-emphasis"
            )
          );
      }
      if (
        options.canReadTasks &&
        [run.repositoryId, run.runId, run.attempt].every(id => Number.isSafeInteger(id) && id > 0)
      ) {
        const task = node("a", centerText("task"), "btn btn-sm btn-light-primary me-2 my-1");
        task.href =
          "/admin?" +
          new URLSearchParams({ tab: "tasks", deploySource: [run.repositoryId, run.runId, run.attempt].join(":") });
        content.append(task);
      }
      if (options.canReadBackups && assessment?.backupId) {
        const checkpoint = node(
          "a",
          centerText("checkpoint") + " · " + assessment.backupId,
          "btn btn-sm btn-light me-2 my-1 text-break"
        );
        checkpoint.href = "/admin?" + new URLSearchParams({ tab: "backups", backupId: assessment.backupId });
        content.append(checkpoint);
      }
      if (
        options.canReadLogs &&
        assessment?.activation === "verified" &&
        run.host?.baselineSha &&
        assessment.observedSha === run.sha
      ) {
        const compare = node("a", App.t("admin_journal_v2.compare"), "btn btn-sm btn-light ms-2");
        compare.href =
          "/admin?" +
          new URLSearchParams({
            tab: "logs",
            compare: "1",
            beforeSha: run.host.baselineSha,
            afterSha: run.sha,
            deployedAt: run.host.finishedAt || run.updatedAt
          });
        content.append(compare);
      }
      if (run.error) content.append(node("div", operationError(run.error), "text-warning-emphasis text-break"));
      if (run.jobsError) content.append(node("div", operationError(run.jobsError), "text-warning-emphasis text-break"));
      const phase = status === "deployed" ? "deployed" : run.host?.phase;
      const phaseLabel = phase && deploymentPhaseLabel(phase);
      const hostFailed = phase === "deployment_failed" || failedStatuses.has(phase);
      if (hostFailed || failedStatuses.has(status)) {
        const failedStep = run.steps?.find(step => failedStatuses.has(step.conclusion));
        const step = failedStep?.name
          ? deploymentStepLabel(failedStep.name)
          : phaseLabel || productionLabel("deploy_production");
        const reason =
          (hostFailed && deploymentReason(run.host?.reason)) || productionLabel("deploy_failure_details_unavailable");
        content.append(
          node(
            "div",
            App.t("update_management.deploy_failure_detail", { step, reason }),
            "text-danger-emphasis text-break"
          )
        );
      } else {
        if (phaseLabel && (phase !== status || status === "deployed"))
          content.append(node("div", phaseLabel, "text-muted text-break"));
        if (status === "recovery_coordinator_pending") {
          const reason = deploymentReason(run.host?.recoveryCoordinator?.reason);
          content.append(
            node(
              "div",
              reason || App.t("update_management.reasons.recovery_coordinator_sync_failed"),
              "text-warning-emphasis text-break"
            )
          );
        }
        if (status === "post_verification_pending") {
          const reason = deploymentReason(run.host?.runtime?.reason || run.host?.reason);
          if (reason) content.append(node("div", reason, "text-warning-emphasis text-break"));
        }
      }
      const workflow = node("details", "", "my-3");
      workflow.open = expanded.has(key);
      workflow.append(node("summary", progressText("workflow_steps"), "cursor-pointer fw-semibold"));
      for (const step of run.steps || []) {
        const result = step.conclusion || step.status || "pending";
        const style = failedStatuses.has(result)
          ? status === "deployed"
            ? "text-warning-emphasis"
            : "text-danger-emphasis"
          : "text-muted";
        workflow.append(
          node(
            "div",
            [deploymentStepLabel(step.name), productionStatusLabel(step), duration(step.startedAt, step.finishedAt)]
              .filter(Boolean)
              .join(" · "),
            style + " text-break"
          )
        );
      }
      if (run.steps?.length) content.append(workflow);
      if (!run.steps?.length && !run.jobsError)
        content.append(node("p", App.t("frontend.admin_updates.steps_unavailable"), "text-muted mb-0"));
      let log = productionLogs.get(key);
      if (!log) {
        log = progressUI.createLog(progressText("journal"));
        productionLogs.set(key, log);
      }
      const journal = node("div", "", "mt-3");
      journal.append(log.element);
      content.append(journal);
      entry.append(content);
      parent.append(entry);
      log.update(productionJournal(run));
      if (key === focusedRun) {
        const target = !entry.open
          ? row
          : log.element.contains(focused)
            ? focused
            : focused.tagName === "A"
              ? [...content.querySelectorAll("a")].find(a => a.href === focused.href)
              : focused.matches("details details > summary")
                ? workflow.firstChild
                : row;
        (target?.isConnected ? target : row).focus({ preventScroll: true });
      }
    }
    if (!filtered.length && !hiddenSelection) {
      const message = completed.length ? dashboard("no_match") : dashboard("no_history");
      productionRuns.append(node("p", message, "text-muted py-4 text-center mb-0"));
    }
  };
  const filterHistory = () => renderProductionRuns(productionSnapshot?.runs || []);
  shaFilter.addEventListener("input", filterHistory);
  dateFilter.addEventListener("change", filterHistory);
  resetFilters.onclick = () => {
    shaFilter.value = statusFilter.value = sourceFilter.value = dateFilter.value = "";
    dateFilter._flatpickr?.clear(false);
    window.jQuery?.([statusFilter, sourceFilter]).trigger("change.select2");
    filterHistory();
    shaFilter.focus();
  };
  const renderProduction = data => {
    if (!active() || !data) return;
    productionSnapshot = data;
    progressUI.sourceRecovery(
      recoveryPanel,
      data.recovery,
      state?.release?.runtime?.deployedSha || state?.current?.sha,
      date
    );
    overview?.update(state, productionSnapshot);
    showCandidates();
    productionNotice.textContent = data.transportError
      ? App.t("update_management.action_error", {
          ...data.transportError,
          step: App.t(`update_management.steps.${data.transportError.step.replace(/^update_management\.steps\./, "")}`),
          reason: App.t(
            `update_management.reasons.${data.transportError.reason.replace(/^update_management\.reasons\./, "")}`
          )
        })
      : data.error
        ? operationError(data.error)
        : "";
    observed.textContent = data.historyObservedAt
      ? dashboard("observed", { at: date(data.historyObservedAt * 1000) })
      : "";
    renderProductionRuns(data.runs || []);
    evidenceStatus.replaceChildren();
    if (data.fullCiRun) {
      const evidence = data.evidence;
      const description = data.evidenceError
        ? operationError(data.evidenceError)
        : evidence
          ? productionStatusLabel(evidence)
          : productionLabel("evidence_pending");
      const row = node("div", "Release Evidence · " + description, "mt-3 fw-semibold text-break");
      const link = githubRunLink(evidence);
      if (link) row.append(link);
      evidenceStatus.append(row);
      for (const step of evidence?.steps || []) {
        evidenceStatus.append(node("div", step.name + " · " + productionStatusLabel(step), "text-muted text-break"));
      }
    }
    updateControls();
  };

  function renderSetup(data) {
    if (!active() || data?.version !== 2 || !data.identity?.configuredName) return;
    if (
      setupSnapshot &&
      (data.revision < setupSnapshot.revision ||
        (data.revision === setupSnapshot.revision && data.observedAt < setupSnapshot.observedAt))
    )
      return;
    setupSnapshot = data;
  }

  async function readSetup() {
    try {
      const response = await request("/github/config");
      renderSetup(response?.data || response);
    } catch {
      // The production snapshot supplies the repository if configuration is temporarily unavailable.
    }
  }

  const progressCard = node("div", "", "card border mb-5");
  const progressBody = node("div", "", "card-body");
  progressCard.append(progressBody);

  const changesCard = node("div", "", "card border mb-5");
  const changesBody = node("div", "", "card-body");
  changesCard.append(changesBody);

  const versionsCard = node("div", "", "card border mb-5");
  const versionsBody = node("div", "", "card-body");
  const rollbackSelection = node("div", "", "mb-3 text-break");
  versionsCard.append(versionsBody);

  const historyCard = node("div", "", "card border");
  const historyBody = node("div", "", "card-body");
  historyCard.append(historyBody);

  const ci = window.createUpdatesCi({ active, date, deploymentReason, node, request });

  const overviewController = new AbortController();
  const overview = progressUI.recoveryOverview?.({
    tab: "updates",
    vi,
    canReadUpdates: true,
    refreshRelease: load,
    canReadBackups: options.canReadBackups,
    canReadTasks: options.canReadTasks,
    active,
    signal: overviewController.signal
  });
  const rc = (key, vars) => App.t(["release_center", key].join("."), vars);
  const plugins = [];
  const enhance = el => {
    if (window.jQuery?.fn?.select2) {
      const obj = window.jQuery(el).select2({ minimumResultsForSearch: 10, width: "100%" });
      plugins.push(() => obj.select2("destroy"));
    }
  };
  const releaseCenter = window.createUpdatesCenter({
    active,
    canWrite,
    date,
    node,
    currentRun: () => productionSnapshot?.runs?.find(productionActive),
    progressText,
    rc,
    request,
    short,
    socket,
    toast,
    enhance,
    plugins
  });

  panel.replaceChildren(
    header,
    productionCard,
    runsCard,
    ...(overview ? [overview.element] : []),
    releaseCenter.center,
    changesCard,
    progressCard,
    versionsCard,
    historyCard,
    ci.economyCard
  );
  for (const input of [statusFilter, sourceFilter]) {
    if (window.jQuery?.fn?.select2) {
      enhance(input);
      const select = window.jQuery(input);
      select.on("change.production", filterHistory);
      plugins.push(() => select.off(".production"));
    } else input.onchange = filterHistory;
  }
  if (window.flatpickr) {
    const picker = window.flatpickr(dateFilter, {
      dateFormat: "Y-m-d",
      locale: vi && window.flatpickr.l10ns?.vi ? "vi" : "default"
    });
    plugins.push(() => picker.destroy());
  }
  void ci.loadCoordinator();
  const summaryRefs = {};
  for (const key of ["runtime", "target"]) {
    const block = node("div", "", "release-endpoint");
    const value = node("span", "—", "fs-4 fw-bold text-gray-900 text-break");
    const commit = node("span", "", "fs-7 font-monospace text-break");
    const time = node("div", "", "fs-8 text-muted mt-1 text-break");
    const label = node("div", App.t(`recovery_center.${key}`), "d-flex align-items-center fs-7 fw-semibold gap-2 mb-2");
    label.prepend(icon(key === "runtime" ? "cloud" : "github", "fs-4"));
    const line = node("div", "", "d-flex flex-wrap gap-2 align-items-baseline");
    line.append(value, commit);
    block.append(label, line, time);
    summaryRefs[key] = { value, commit, time };
    versions.append(block);
  }
  const scopeDialog = node("dialog", "", "rounded border bg-body text-body p-5 overflow-auto");
  scopeDialog.setAttribute("aria-label", scopeText("details"));
  scopeDialog.classList.add("w-75", "mw-650px");
  const scopeDetail = node("div");
  const scopeFiles = node("div");
  const closeScope = node("button", scopeText("close"), "btn btn-sm btn-light mt-3");
  closeScope.type = "button";
  scopeDialog.append(scopeDetail, scopeFiles, closeScope);
  closeScope.onclick = () => scopeDialog.close();
  scopeOpen.onclick = () => {
    scopeDialog.showModal();
    updateScopeFiles(state.release?.analysis);
  };
  scopeDialog.addEventListener("close", () => updateScopeFiles(null));
  productionCard.after(scopeDialog);
  let scopeExpiry;
  let scopePager = null;
  let scopeHash = "";
  function updateScopeFiles(analysis) {
    const hash = scopeDialog.open && /^[a-f0-9]{64}$/.test(analysis?.analysisHash || "") ? analysis.analysisHash : "";
    if (hash === scopeHash) return;
    scopeHash = hash;
    scopePager?.destroy();
    scopePager = null;
    scopeFiles.replaceChildren();
    if (!hash || analysis.fileCount === 0) return;
    const wrap = node("div", "", "table-responsive");
    const table = node("table", "", "table table-row-bordered gy-2");
    const head = node("thead");
    const headings = node("tr");
    for (const key of ["path", "change", "scope"]) {
      const th = node("th", scopeText(key));
      th.scope = "col";
      headings.append(th);
    }
    head.append(headings);
    const body = node("tbody");
    table.append(head, body);
    wrap.append(table);
    scopeFiles.append(wrap);
    scopePager = App.ui.dataTable({
      tableId: "admin.update-scope-files",
      target: body,
      mode: "page",
      search: true,
      isActive: () => active() && scopeDialog.open && scopeHash === hash,
      fetchPage: async ({ page, limit, query, signal }) => {
        const response = await request(
          "/scope/files?" +
            new URLSearchParams({
              analysis: hash,
              page,
              limit,
              q: query.q || ""
            }),
          { signal }
        );
        const result = response?.data || response;
        if (result?.analysisHash !== hash || result.offset !== (page - 1) * limit)
          throw new Error(scopeText("scope_page_unavailable"));
        return { items: result.files, total: result.total };
      },
      append: (items, { target }) => {
        for (const file of items) {
          const row = node("tr");
          row.append(node("td", file.path, "text-break"), node("td", file.change), node("td", scopeText(file.scope)));
          target.append(row);
        }
      }
    });
  }

  const badge = (text, color) => node("span", text, "badge badge-light-" + color);

  const progressTitle = node("h3", App.t("frontend.admin_updates.deployment_status"), "fw-bold mb-4");
  const progressEmpty = node("div", App.t("frontend.admin_updates.no_update_job_has_run_yet"), "text-muted");
  const progressJob = node("div", "", "d-none");
  progressJob.dataset.updateProgress = "";
  const jobTimeline = progressUI.createTimeline();
  const progressMessage = node("div", "", "text-muted fs-7 mt-2");
  const progressStarted = node("div", "", "text-muted fs-8 mt-1 text-break");
  const progressDetails = document.createElement("details");
  progressDetails.className = "mt-4 d-none";
  const progressSummary = document.createElement("summary");
  progressSummary.className = "fw-semibold cursor-pointer";
  progressSummary.textContent = App.t("frontend.admin_updates.view_deployment_log");
  const progressLog = progressUI.createLog(progressText("journal"));
  progressDetails.append(progressSummary, progressLog.element);
  progressDetails.addEventListener("toggle", () => {
    if (progressDetails.open) progressLog.follow();
  });
  progressJob.append(jobTimeline.element, progressMessage, progressStarted, progressDetails);
  progressBody.append(progressTitle, progressEmpty, progressJob);

  const changesTitle = node("h3", App.t("frontend.admin_updates.what_s_new"), "fw-bold mb-4");
  const changeSummary = node("div", "", "mb-4 text-break");
  changeSummary.dataset.updateChangeSummary = "1";
  const commitDetails = document.createElement("details");
  commitDetails.append(
    node("summary", App.t("frontend.admin_updates.commit_details"), "fw-semibold cursor-pointer mb-3")
  );
  const changesList = node("div", "", "d-flex flex-column gap-3");
  commitDetails.append(changesList);
  changesBody.append(changesTitle, changeSummary, commitDetails);

  versionsBody.append(
    node("h3", App.t("frontend.admin_updates.recent_versions"), "fw-bold mb-1"),
    node(
      "div",
      App.t("frontend.admin_updates.only_recent_commits_from_the_main_branch_can_be_rolled_back"),
      "text-muted fs-7 mb-4"
    )
  );
  versionsBody.append(rollbackSelection);
  let versionsPager;
  const versionsWrap = node("div", "", "table-responsive");
  const versionsTable = document.createElement("table");
  versionsTable.className = "table table-row-bordered align-middle gy-3";
  const versionsHead = document.createElement("thead");
  const versionsHeadRow = document.createElement("tr");
  for (const [index, label] of [
    App.t("frontend.admin_updates.version"),
    "Commit",
    App.t("frontend.admin_updates.subject"),
    App.t("login_security.time"),
    ""
  ].entries()) {
    const compact = [1, 3].includes(index) ? " d-none d-sm-table-cell" : "";
    const heading = node("th", label, "fw-bold text-muted" + compact);
    versionsHeadRow.append(heading);
  }
  versionsHead.append(versionsHeadRow);
  const versionsRows = document.createElement("tbody");
  versionsTable.append(versionsHead, versionsRows);
  versionsWrap.append(versionsTable);
  versionsBody.append(versionsWrap);

  const historyTitle = node("h3", App.t("frontend.admin_updates.deployment_history"), "fw-bold mb-4");
  const historyEmpty = node("div", App.t("frontend.admin_updates.no_managed_deployment_history_yet"), "text-muted");
  const historyList = node("div", "", "d-flex flex-column gap-3");
  const historyItems = new Map();
  historyBody.append(historyTitle, historyEmpty, historyList);

  const centerLabel = (key, vars) => App.t(["recovery_center", key].join("."), vars);
  const countsText = counts => (counts ? centerLabel("impact", counts) : centerLabel("impact_unknown"));
  const knownDeployments = () =>
    new Set((productionSnapshot?.runs || []).filter(run => run.assessment?.eligibleHistory).map(run => run.sha));
  const matchReceipt = node("div", "", "mb-3 d-flex flex-wrap align-items-center gap-2");
  versionsBody.prepend(matchReceipt);
  const recoveryBlocked = () => Boolean(state.safety?.blocker);
  function deploymentHint(check) {
    if (state.available === undefined) return rc("loading");
    if (state.available === false)
      return App.t("frontend.admin_updates.the_internal_updater_is_not_configured_or_cannot_reach_the_host");
    if (!canWrite) return App.t("frontend.admin_updates.deploy_permission_required");
    if (actionBusy) return App.t("frontend.admin_updates.waiting");
    if (check.busy) return productionLabel("already_running");
    if (recoveryBlocked()) return centerLabel(state.safety.blocker);
    if (check.scope === "UP_TO_DATE" || check.scope === "NO_APP_CHANGES") return dashboard("no_action");
    if (check.scope !== "UPDATE_AVAILABLE") {
      const reason = check.scope === state.release?.state && deploymentReason(state.release.reason);
      return reason || centerLabel("refresh_needed");
    }
    if (!check.historyOk) return dashboard("history_unknown");
    if (!check.sourceOk || !check.runtimeOk || !check.targetOk) return dashboard("changed");
    if (!check.safetyOk) return dashboard("safety_unknown");
    if (!check.ciOk) return App.t("frontend.admin_updates.target_ci_not_verified");
    return dashboard("ready");
  }
  const updateControls = () => {
    const check = productionReadiness(state, productionSnapshot);
    clearTimeout(scopeExpiry);
    if (Number.isFinite(check.expiresAt))
      scopeExpiry = setTimeout(updateControls, Math.max(0, check.expiresAt - Date.now()));
    const tone = {
      UP_TO_DATE: "success",
      NO_APP_CHANGES: "success",
      UPDATE_AVAILABLE: "primary",
      DRIFT: "danger",
      BLOCKED: "danger"
    };
    scopeState.className = "badge text-wrap text-start badge-light-" + (tone[check.scope] || "warning");
    scopeState.textContent = state.available === undefined ? rc("loading") : scopeText(check.scope);
    const putCheck = (key, valid, value, fallback = scopeText("ci_pending")) => {
      const field = checkValues[key];
      const style = valid ? "text-success-emphasis" : "text-warning-emphasis";
      if (field.textContent === (valid ? value : fallback) && field.classList.contains(style)) return;
      field.className = "fw-semibold text-end text-break " + style;
      field.replaceChildren(icon(valid ? "check-circle" : "information-2", "fs-5 me-1"), valid ? value : fallback);
    };
    const nodes = Object.values(state.release?.runtime?.nodes || {});
    const healthy = nodes.filter(item => item.healthy).length;
    putCheck(
      "runtime",
      check.runtimeOk,
      nodes.length ? dashboard("nodes", { healthy, total: nodes.length }) : scopeText("healthy")
    );
    putCheck("scope", check.targetOk, short(state.release?.evaluatedSha));
    putCheck("ci", check.ciOk && check.targetOk, scopeText("ci_verified"));
    putCheck(
      "safety",
      check.safetyOk,
      dashboard("clear"),
      recoveryBlocked() ? dashboard("locked") : centerLabel("unknown")
    );
    putCheck(
      "history",
      check.historyOk && check.sourceOk && !check.busy,
      dashboard("idle"),
      check.busy ? productionLabel("in_progress") : centerLabel("unknown")
    );
    checkButton.disabled = !canWrite || actionBusy || state.available !== true || isRunning(state);
    deployButton.disabled = !canWrite || actionBusy || !check.approval;
    const hint = deploymentHint(check);
    if (hint !== deployBlockReason.textContent) deployBlockReason.textContent = hint;
    deployBlockReason.classList.toggle("text-success-emphasis", !deployButton.disabled);
    deployBlockReason.classList.toggle("text-muted", deployButton.disabled);
    patchProductionConnection(check.historyOk);
    for (const button of versionsBody.querySelectorAll("[data-rollback]")) {
      button.disabled =
        !canWrite ||
        actionBusy ||
        recoveryBlocked() ||
        isRunning(state) ||
        productionSnapshot?.runs?.some(productionActive) === true;
    }
  };

  const patchSummary = data => {
    const release = data.release;
    const analysis = release?.analysis;
    const runtime = release?.runtime;
    const free = data.safety?.backupFreeBytes;
    const impact =
      data.impact?.targetSha === data.latest?.sha && data.impact?.baselineSha === data.current?.sha
        ? data.impact
        : null;
    impactLine.textContent = [
      countsText(impact?.counts),
      Number.isSafeInteger(free) ? centerLabel("space", { gb: (free / 1024 ** 3).toFixed(1) }) : ""
    ]
      .filter(Boolean)
      .join(" ");
    impactLine.classList.toggle("release-migration", impact?.counts?.migration > 0);
    const putSha = (key, sha, commit, at) => {
      const ref = summaryRefs[key];
      const version = sha && sha === commit?.sha ? commit.version : "";
      ref.value.textContent = version ? "v" + version : short(sha);
      ref.commit.textContent = version ? short(sha) : "";
      ref.commit.parentElement.title = sha || "";
      ref.time.textContent = date(at);
    };
    putSha("runtime", runtime?.deployedSha, data.current, runtime?.verifiedAt);
    putSha("target", release?.remoteSha, data.latest, release?.remoteObservedAt);
    repositoryName.textContent = release?.repository ? release.repository + " / main" : "";
    scopeCounts.textContent = scopeText("counts", {
      ahead: analysis?.ahead ?? "—",
      behind: analysis?.behind ?? "—",
      runtime: analysis?.runtimeFileCount ?? "—"
    });

    const details = node("dl");
    const row = (key, value) => {
      details.append(node("dt", scopeText(key)), node("dd", value || "—", "text-break"));
    };
    row("repository", release?.repository ? release.repository + " / main" : "");
    row("baseline", analysis?.baselineSha);
    row("remote", release?.remoteSha);
    row("evaluated", release?.evaluatedSha);
    row("observed", date(release?.remoteObservedAt));
    row("policy", analysis?.policyVersion);
    row("reason", release?.reason && (deploymentReason(release.reason) || scopeText("reason_unavailable")));
    row("actions", analysis?.requiredActions?.map(action => scopeText(action)).join(", "));
    row(
      "ci",
      data.ci?.verified === true && data.ci.sha === release?.remoteSha && data.ci.sha
        ? scopeText("ci_verified")
        : scopeText("ci_pending")
    );
    const nodes = Object.entries(runtime?.nodes || {});
    if (nodes.length)
      row(
        "fleet",
        nodes
          .map(
            ([id, item]) =>
              id + " · " + short(item.observedSha) + " · " + scopeText(item.healthy ? "healthy" : "unhealthy")
          )
          .join(", ")
      );
    const countLabels = Object.entries(analysis?.counts || []).map(([kind, count]) => scopeText(kind) + " · " + count);
    row("scope", countLabels.join(", "));
    const repository = release?.repository;
    const ciLink =
      data.ci?.sha === release?.remoteSha &&
      release?.remoteSha &&
      githubRunLink({
        repository,
        runId: data.ci.url?.split("/").pop(),
        url: data.ci.url
      });
    scopeLinks.querySelector("a")?.remove();
    if (ciLink) {
      ciLink.className = "btn btn-sm btn-link text-primary py-1";
      ciLink.textContent = dashboard("open_ci");
      ciLink.prepend(icon("github", "fs-5"));
      scopeLinks.append(ciLink);
    }
    const link =
      /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repository || "") &&
      /^[a-f0-9]{40}$/.test(analysis?.baselineSha || "") &&
      /^[a-f0-9]{40}$/.test(analysis?.targetSha || "")
        ? node("a", scopeText("open_github"))
        : null;
    if (link) {
      link.href = "https://github.com/" + repository + "/compare/" + analysis.baselineSha + "..." + analysis.targetSha;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    scopeDetail.replaceChildren(details, ...(link ? [link] : []));
    updateScopeFiles(analysis);
  };

  const renderChangeSummary = (target, summary, sha) => {
    target.replaceChildren();
    if (!summary || summary.targetSha !== sha || summary.source === "unavailable") {
      target.append(node("p", App.t("frontend.admin_updates.change_summary_unavailable"), "text-muted mb-0"));
      return;
    }
    const range = [
      summary.fromVersion || short(summary.baselineSha),
      summary.toVersion || short(summary.targetSha)
    ].join(" → ");
    target.append(node("div", range, "fw-semibold mb-2 text-break"));
    target.append(
      node("div", short(summary.baselineSha) + " → " + short(summary.targetSha), "font-monospace text-muted fs-8 mb-3")
    );
    const values = Array.isArray(summary.items)
      ? summary.items.filter(item => typeof item === "string").slice(0, 12)
      : [];
    if (!values.length) {
      target.append(
        node(
          "p",
          summary.source === "none"
            ? App.t("frontend.admin_updates.no_new_commits")
            : App.t("frontend.admin_updates.change_summary_unavailable"),
          "text-muted mb-0"
        )
      );
      return;
    }
    const list = node("ul", "", "ps-5 mb-2");
    for (const text of values) list.append(node("li", text, "mb-2 text-break"));
    target.append(list);
    target.append(
      node(
        "div",
        summary.source === "changelog"
          ? App.t("frontend.admin_updates.change_summary_source_changelog")
          : App.t("frontend.admin_updates.change_summary_source_commits"),
        "text-muted fs-8"
      )
    );
    if (summary.truncated)
      target.append(node("div", App.t("frontend.admin_updates.change_summary_truncated"), "text-muted fs-8"));
  };

  const patchChanges = items => {
    renderChangeSummary(changeSummary, state.changeSummary, state.latest?.sha);
    commitDetails.classList.toggle("d-none", !items?.length);
    changesList.replaceChildren();
    const values = Array.isArray(items) ? items : [];
    for (const item of values) {
      const row = node("div", "", "d-flex justify-content-between gap-3 border-bottom pb-3");
      const left = node("div");
      left.append(
        node("div", item.subject || "—", "fw-semibold text-gray-900"),
        node("div", short(item.sha), "text-muted fs-8")
      );
      row.append(left, node("div", date(item.date), "text-muted fs-8 text-end"));
      changesList.append(row);
    }
  };

  const rollback = async item => {
    if (!active() || !canWrite || actionBusy) return;
    actionBusy = true;
    updateControls();
    try {
      const responseCheck = await request("/rollback/" + item.sha + "/check");
      const check = responseCheck?.data || responseCheck;
      if (!active()) return;
      if (
        !check?.eligible ||
        check.target !== item.sha ||
        (check.baselineSha && check.baselineSha !== state.current?.sha)
      ) {
        const reason =
          check?.blocker === "rollback_migration_incompatible"
            ? App.t("update_management.reasons.rollback_migration_incompatible")
            : App.t("update_management.reasons.rollback_context_changed");
        toast(reason + " " + centerLabel("patch_first"), true);
        return;
      }
      if (
        !(await App.confirm(
          App.t("frontend.admin_updates.roll_back_source_to_a_data_backup_will_be_created_first_and_servi", {
            value: short(item.sha)
          }) +
            " " +
            countsText(check.counts) +
            " " +
            centerLabel(check.migration === "compatible" ? "migration_ok" : "migration_pending") +
            " " +
            centerLabel("keep_database")
        ))
      )
        return;
      if (!active() || !(await App.ensureRecentAuth()) || !active()) return;
      if (recoveryBlocked() || (check.baselineSha && check.baselineSha !== state.current?.sha)) {
        toast(App.t("update_management.reasons.rollback_context_changed"), true);
        return;
      }
      const response = await request("/rollback", {
        method: "POST",
        body: {
          commit: item.sha,
          confirm: "ROLLBACK",
          ...(check.baselineSha ? { baselineSha: check.baselineSha } : {})
        }
      });
      const result = response?.data || response;
      if (result?.started === false && result.reason === "already_on_target") {
        toast(App.t("frontend.admin_updates.rollback_already_running", { sha: short(item.sha) }));
      } else toast(App.t("frontend.admin_updates.rollback_started"));
    } catch (error) {
      toast(error.message || App.t("frontend.admin_updates.rollback_failed"), true);
      if (active() && (!error.status || error.status === 409 || error.status >= 500)) await load();
    } finally {
      actionBusy = false;
      if (active()) updateControls();
    }
  };

  function showCandidates() {
    const known = knownDeployments();
    const matches = (state.versions || []).filter(item => item.sha !== state.current?.sha && known.has(item.sha));
    matchReceipt.replaceChildren(
      node("span", centerLabel(matches.length ? "past_releases" : "no_candidate"), "text-muted fs-7")
    );
    for (const item of matches) {
      const reference = node(
        "a",
        (item.version || "") + " · " + short(item.sha),
        "badge badge-light-success text-break"
      );
      reference.href = "/admin?" + new URLSearchParams({ tab: "updates", rollbackSha: item.sha });
      matchReceipt.append(reference);
    }
  }
  const patchVersions = (items, currentSha) => {
    showCandidates();
    const values = (Array.isArray(items) ? items : []).map(item => ({ ...item, current: item.sha === currentSha }));
    if (/^[a-f0-9]{40}$/.test(rollbackSha || "")) {
      const candidate = values.find(item => item.sha === rollbackSha && !item.current);
      rollbackSelection.replaceChildren(
        node("p", App.t("code_editor.release_rollback_target", { sha: rollbackSha }), "mb-2 text-break")
      );
      if (candidate && canWrite) {
        const button = node("button", App.t("frontend.admin_updates.rollback"), "btn btn-sm btn-light-warning");
        button.type = "button";
        button.dataset.rollback = candidate.sha;
        button.onclick = () => void rollback(candidate);
        button.disabled =
          actionBusy ||
          recoveryBlocked() ||
          isRunning(state) ||
          productionSnapshot?.runs?.some(productionActive) === true;
        rollbackSelection.append(button);
      } else if (!candidate) {
        rollbackSelection.append(node("p", App.t("code_editor.release_rollback_unavailable"), "text-muted"));
      }
    }
    if (versionsPager) {
      void versionsPager.setItems(values);
      return;
    }
    versionsPager = App.ui.snapshotTable({
      tableId: "admin.update-versions",
      target: versionsRows,
      items: values,
      isActive: active,
      searchText: item => [item.version, item.sha, item.subject, date(item.date)].join(" "),
      append: (items, { target }) => {
        for (const item of items) {
          const tr = document.createElement("tr");
          const version = node("td", item.version || "—", "fw-semibold text-break");
          version.append(
            node("span", short(item.sha), "d-block font-monospace fs-8 text-muted text-break"),
            node("span", date(item.date), "d-block d-sm-none fs-8 text-muted")
          );
          tr.append(
            version,
            node("td", short(item.sha), "d-none d-sm-table-cell font-monospace fs-8"),
            node("td", item.subject || "—", "text-break"),
            node("td", date(item.date), "d-none d-sm-table-cell text-muted fs-8")
          );
          const details = document.createElement("details");
          details.className = "mt-2";
          details.dataset.versionChanges = item.sha;
          const open = node(
            "summary",
            App.t("frontend.admin_updates.view_changes"),
            "text-primary cursor-pointer fs-7"
          );
          const content = node("div", "", "mt-3 fs-7");
          renderChangeSummary(content, item.changeSummary, item.sha);
          details.append(open, content);
          tr.children[2].append(details);
          const action = document.createElement("td");
          if (item.current) {
            action.append(badge(App.t("frontend.admin_updates.current"), "success"));
          } else {
            const button = node(
              "button",
              App.t("frontend.admin_updates.rollback"),
              "btn btn-sm btn-light-warning text-wrap text-break mw-100 px-2"
            );
            button.type = "button";
            button.dataset.rollback = item.sha;
            button.disabled =
              !canWrite ||
              actionBusy ||
              recoveryBlocked() ||
              isRunning(state) ||
              productionSnapshot?.runs?.some(productionActive) === true;
            button.addEventListener("click", () => rollback(item));
            action.append(button);
          }
          tr.append(action);
          target.append(tr);
        }
      }
    });
  };

  const patchProgress = job => {
    if (!active()) return;
    state.state = job || null;
    if (!job) {
      currentJobId = null;
      progressEmpty.classList.remove("d-none");
      progressJob.classList.add("d-none");
      progressDetails.classList.add("d-none");
      progressLog.update("");
      updateControls();
      return;
    }

    const changedJob = currentJobId !== job.id;
    currentJobId = job.id || null;
    if (changedJob) {
      progressLog.update("");
      progressDetails.classList.add("d-none");
      progressDetails.open = ["queued", "running"].includes(job.status);
    }

    progressEmpty.classList.add("d-none");
    progressJob.classList.remove("d-none");
    const rollback = job.action === "rollback";
    const unverified = rollback && job.status === "success" && (!job.target || job.runtimeSha !== job.target);
    const name =
      (job.action === "rollback" ? App.t("frontend.admin_updates.rollback") : App.t("frontend.admin_updates.deploy")) +
      " · " +
      short(job.target);
    const status = unverified
      ? "unknown"
      : job.status === "success"
        ? "done"
        : job.status === "failed"
          ? "failed"
          : job.status === "queued"
            ? "waiting"
            : "running";
    const phases = [...(rollback ? ["backup"] : []), "apply", "verify_runtime"];
    const stage =
      status === "waiting"
        ? null
        : unverified || job.message === "rollback_runtime_mismatch"
          ? "verify_runtime"
          : rollback && !job.backupId
            ? "backup"
            : "apply";
    jobTimeline.render({
      label: name,
      status,
      summary: unverified ? App.t("frontend.admin_updates.rollback_runtime_unverified") : undefined,
      steps: progressUI.orderedSteps(phases, phase => progressText(phase), { step: stage, status }),
      percent: status === "running" || status === "waiting" ? Number(job.progress) || 0 : undefined
    });
    const rollbackMessages = new Map([
      ["creating_backup", App.t("frontend.admin_updates.rollback_creating_backup")],
      ["backup_completed", App.t("frontend.admin_updates.rollback_backup_ready")],
      ["rolling_back", App.t("frontend.admin_updates.rollback_applying")],
      ["rollback_runtime_unknown", App.t("frontend.admin_updates.rollback_runtime_unknown")],
      ["rollback_runtime_mismatch", App.t("frontend.admin_updates.rollback_runtime_mismatch")],
      ["completed", App.t("frontend.admin_updates.rollback_runtime_verified")]
    ]);
    progressMessage.textContent = unverified
      ? App.t("frontend.admin_updates.rollback_runtime_unverified")
      : rollback
        ? rollbackMessages.get(job.message) ||
          deploymentReason(job.message) ||
          (job.status === "failed" ? App.t("frontend.admin_updates.rollback_failed") : "")
        : job.message || "";
    if (rollback && !unverified && job.status === "success" && /^[a-f0-9]{40}$/.test(job.runtimeSha || ""))
      progressMessage.textContent += " · " + short(job.runtimeSha);
    progressStarted.textContent =
      App.t("frontend.admin_updates.started") +
      date(job.startedAt) +
      (job.backupId ? " · Backup: " + job.backupId : "");
    updateControls();
  };

  const patchLog = patch => {
    if (!active()) return;
    if (!patch || !patch.jobId || patch.jobId !== currentJobId) return;
    progressLog.update(String(patch.text || ""), patch.mode === "append");
    progressDetails.classList.toggle("d-none", !patch.text && patch.mode !== "append");
  };

  const makeHistoryRow = item => {
    const color = item.status === "success" ? "success" : "danger";
    const row = node("div", "", "border rounded p-4");
    row.dataset.updateHistoryId = String(item.id || "");
    const top = node("div", "", "d-flex flex-wrap justify-content-between gap-3");
    top.append(
      node(
        "div",
        (item.action === "rollback"
          ? App.t("frontend.admin_updates.rollback")
          : App.t("frontend.admin_updates.deploy")) +
          " · " +
          short(item.fromCommit) +
          " → " +
          short(item.toCommit),
        "fw-semibold text-gray-900"
      ),
      badge(
        item.status === "success" ? App.t("frontend.admin_updates.success") : App.t("frontend.admin_updates.failed"),
        color
      )
    );
    row.append(top);
    row.append(
      node(
        "div",
        date(item.finishedAt) +
          (item.durationMs ? " · " + Math.round(item.durationMs / 1000) + "s" : "") +
          (item.backupId ? " · Backup: " + item.backupId : ""),
        "text-muted fs-8 mt-2 text-break"
      )
    );
    return row;
  };

  const prependHistory = items => {
    if (!active()) return;
    for (const item of Array.isArray(items) ? items : []) {
      if (item?.id && !historyItems.has(String(item.id))) historyItems.set(String(item.id), item);
    }
    const retained = [...historyItems.values()]
      .sort(
        (a, b) =>
          String(b.finishedAt || "").localeCompare(String(a.finishedAt || "")) ||
          String(b.id).localeCompare(String(a.id))
      )
      .slice(0, 30);
    historyItems.clear();
    for (const item of retained) historyItems.set(String(item.id), item);
    historyList.replaceChildren(...retained.map(makeHistoryRow));
    historyEmpty.classList.toggle("d-none", retained.length > 0);
  };

  const applyMeta = (data, version = liveVersion) => {
    if (!active() || !data || metaVersion > version) return;
    const { state: ignoredState, history: ignoredHistory, production: ignoredProduction, ...meta } = data;
    metaVersion = ++liveVersion;
    state = { state: state.state, ...meta };
    overview?.update(state, productionSnapshot);
    patchSummary(state);
    patchChanges(state.changes);
    patchVersions(state.versions, state.current?.sha);
    updateControls();
  };

  const applySnapshot = (data, version) => {
    if (!active() || !data) return;
    applyMeta(data, version);
    if (stateVersion <= version) {
      stateVersion = ++liveVersion;
      patchProgress(data.state);
    }
    if (logVersion <= version) {
      logVersion = ++liveVersion;
      patchLog({ jobId: data.state?.id, mode: "replace", text: String(data.state?.log || "") });
    }
    prependHistory(data.history);
    if (data.production && productionVersion <= version) onProduction(data.production);
    updateControls();
  };

  checkButton.addEventListener("click", async () => {
    if (!active() || !canWrite || actionBusy) return;
    actionBusy = true;
    updateControls();
    checkButton.setAttribute("aria-busy", "true");
    try {
      const version = liveVersion;
      const response = await request("/check", { method: "POST", body: {} });
      applySnapshot(response?.data || response, version);
      toast(App.t("frontend.admin_updates.update_check_completed"));
    } catch (error) {
      toast(error.message || App.t("frontend.admin_updates.update_check_failed"), true);
    } finally {
      checkButton.removeAttribute("aria-busy");
      actionBusy = false;
      if (active()) updateControls();
    }
  });

  deployButton.addEventListener("click", async () => {
    if (!active() || !canWrite || actionBusy || deployButton.disabled) return;
    const { approval } = productionReadiness(state, productionSnapshot);
    if (!approval) return updateControls();
    const sha = state.latest.sha;
    const review = [
      App.t("update_management.confirm_deploy", {
        sha,
        repository: state.release.repository,
        baseline: short(state.current.sha)
      }),
      impactLine.textContent,
      dashboard("maintenance"),
      centerLabel("repeat_checks")
    ].join("\n");
    const stillValid = () => {
      if (!active()) return false;
      if (approval === productionReadiness(state, productionSnapshot).approval) return true;
      toast(dashboard("changed"), true);
      return false;
    };
    actionBusy = true;
    updateControls();
    try {
      if (!(await App.confirm(review, { signal: overviewController.signal, waitForClose: true })) || !stillValid())
        return;
      if (!(await App.ensureRecentAuth()) || !stillValid()) return;
      const response = await request("/deploy", { method: "POST", body: { confirm: "DEPLOY", sha } });
      if (!active()) return;
      const result = response?.data || response;
      const job = result.job;
      if (
        job &&
        job.repository === productionSnapshot?.repository &&
        job.repositoryId === productionSnapshot.repositoryId
      ) {
        // A matching workflow may already have replaced the pending request.
        const runs = productionSnapshot.runs;
        const observed = runs.find(
          run =>
            run.sha === job.sha &&
            run.repositoryId === job.repositoryId &&
            (job.runId
              ? run.runId === job.runId && run.attempt === job.attempt
              : job.correlation && run.correlation === job.correlation)
        );
        selectRun(productionRunKey(observed || job));
        if (!observed) onProduction({ ...productionSnapshot, runs: [job, ...runs] });
        else renderProductionRuns(runs);
      }
      toast(productionLabel(result.started ? "requested" : result.reason || "up_to_date"));
    } catch (error) {
      toast(error.message || App.t("frontend.admin_updates.unable_to_start_deployment"), true);
      if (active() && (!error.status || error.status === 409 || error.status >= 500)) await load();
    } finally {
      actionBusy = false;
      if (active()) updateControls();
    }
  });

  const subscribe = () => {
    if (disposed || !socket?.connected) return;
    const generation = ++watchGeneration,
      version = liveVersion;
    socket.emit("system:updates-watch", true, result => {
      if (!active() || generation !== watchGeneration || result?.error) return;
      applySnapshot(result, version);
    });
  };

  const onMeta = data => {
    if (active()) {
      applyMeta(data);
    }
  };
  const onState = job => {
    if (active()) {
      stateVersion = ++liveVersion;
      patchProgress(job);
    }
  };
  const onLog = patch => {
    if (active()) {
      logVersion = ++liveVersion;
      patchLog(patch);
    }
  };
  const onHistory = items => {
    if (active()) {
      liveVersion++;
      prependHistory(items);
    }
  };
  const onProduction = data => {
    if (!active()) return;
    productionVersion = ++liveVersion;
    renderProduction(data);
  };
  const onConnect = () => {
    patchProductionConnection();
    subscribe();
    void readSetup();
  };
  const onDisconnect = () => {
    watchGeneration++;
    patchProductionConnection();
  };
  function patchProductionConnection(historyOk = productionReadiness(state, productionSnapshot).historyOk) {
    productionLive.textContent = productionSnapshot?.runs?.some(productionActive)
      ? progressText(socket?.connected && historyOk ? "live" : "reconnecting")
      : "";
  }
  const onVisibility = () => {
    if (document.hidden) ci.pause();
    else {
      updateControls();
      void ci.loadCoordinator();
    }
  };

  socket?.on("connect", onConnect);
  socket?.on("disconnect", onDisconnect);
  socket?.on("system:updates:meta", onMeta);
  socket?.on("system:updates:production", onProduction);
  socket?.on("system:updates:setup", renderSetup);
  socket?.on("system:updates:state", onState);
  socket?.on("system:updates:log", onLog);
  socket?.on("system:updates:history", onHistory);
  document.addEventListener("visibilitychange", onVisibility);

  const status = node("div", "", "text-muted");
  status.dataset.updatesStatus = "1";
  panel.prepend(status);
  let loadGeneration = 0;
  async function load() {
    const generation = ++loadGeneration,
      version = liveVersion;
    try {
      const response = await request("");
      if (!active() || generation !== loadGeneration) return;
      status.replaceChildren();
      applySnapshot(response?.data || response, version);
    } catch (error) {
      if (!active() || error.name === "AbortError" || generation !== loadGeneration) return;
      const retry = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
      retry.type = "button";
      retry.onclick = load;
      status.replaceChildren(node("span", error.message, "text-break me-3"), retry);
    }
  }
  updateControls();
  void load();
  void readSetup();
  subscribe();

  return () => {
    disposed = true;
    releaseCenter.cleanup();
    ci.cleanup();
    plugins.reverse().forEach(remove => remove());
    overviewController.abort();
    versionsPager?.destroy();
    watchGeneration++;
    for (const controller of reads) controller.abort();
    reads.clear();
    clearTimeout(scopeExpiry);
    scopePager?.destroy();
    scopeDialog.close();
    document.removeEventListener("visibilitychange", onVisibility);
    socket?.emit("system:updates-watch", false);
    socket?.off("connect", onConnect);
    socket?.off("disconnect", onDisconnect);
    socket?.off("system:updates:meta", onMeta);
    socket?.off("system:updates:production", onProduction);
    socket?.off("system:updates:setup", renderSetup);
    socket?.off("system:updates:state", onState);
    socket?.off("system:updates:log", onLog);
    socket?.off("system:updates:history", onHistory);
  };
};
