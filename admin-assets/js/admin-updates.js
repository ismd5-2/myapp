/** System update manager UI. Initial snapshot followed by incremental updates. */
window.renderSystemUpdates = (panel, vi, options = {}) => {
  const canWrite = options.canWrite === true;
  const canSetup = canWrite && options.canManageSecrets === true;
  const reads = new Set();
  let liveVersion = 0,
    metaVersion = 0,
    stateVersion = 0,
    logVersion = 0,
    watchGeneration = 0,
    actionBusy = false;
  const socket = window.App?.socket;
  let disposed = false;
  let state = {};
  let productionSnapshot = null;
  let setupSnapshot = null;
  let currentJobId = null;
  let selectedRun = new URLSearchParams(location.search).get("deployRun");
  if (!/^(?:\d{1,20}-\d{1,5}|request-[a-f0-9]{24})$/.test(selectedRun || "")) selectedRun = null;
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

  const header = node("div", "", "d-flex flex-wrap justify-content-between align-items-start gap-3 mb-5");
  const title = node("div");
  title.append(
    node("h2", App.t("frontend.admin_updates.update_management"), "fs-2 fw-bold mb-1"),
    node(
      "div",
      App.t("frontend.admin_updates.check_for_new_versions_follow_deployments_and_roll_back_to_a_rece"),
      "text-muted"
    )
  );
  const actions = node("div", "", "d-flex flex-wrap gap-2");
  const checkButton = node("button", App.t("frontend.admin_updates.check_for_updates"), "btn btn-sm btn-light-primary");
  checkButton.type = "button";
  const deployButton = node("button", App.t("frontend.admin_updates.deploy_update"), "btn btn-sm btn-primary");
  deployButton.type = "button";
  deployButton.dataset.releaseDeploy = "1";
  const deployBlockReason = node("div", "", "w-100 text-muted fs-7 d-none");
  deployBlockReason.setAttribute("aria-live", "polite");
  actions.append(checkButton, deployButton, deployBlockReason);
  header.append(title, actions);

  const ciCard = node("div", "", "card border mb-5");
  const ciBody = node("div", "", "card-body");
  const ciButtons = node("div", "", "d-flex flex-wrap gap-2 mt-4");
  const ciRun = node("button", App.t("frontend.admin_updates.run_full_ci"), "btn btn-sm btn-primary");
  const ciRefresh = node("button", App.t("frontend.admin_updates.refresh_ci_status"), "btn btn-sm btn-light-primary");
  ciRun.type = ciRefresh.type = "button";
  const ciLink = node("a", App.t("frontend.admin_updates.open_github_actions"), "btn btn-sm btn-light");
  ciLink.href = "";
  ciLink.hidden = true;
  ciLink.target = "_blank";
  ciLink.rel = "noopener noreferrer";
  const ciInfo = node("div", "", "text-gray-800 mt-3");
  ciInfo.setAttribute("aria-live", "polite");
  const ciErrors = node("div", "", "text-danger fs-7 mt-3 text-break");
  const ciHelp = node("div", "", "text-muted fs-7 mt-2 text-break");

  const ciJobs = node("div", "", "mt-4");
  ciJobs.dataset.ciJobs = "";
  const ciLive = node("div", "", "text-muted fs-7 mt-3");
  ciLive.dataset.ciLive = "";
  const ciDetails = node("details", "", "mt-4");
  ciDetails.append(node("summary", App.t("frontend.admin_updates.live_test_output"), "fw-semibold cursor-pointer"));
  const ciLog = node("pre", "", "bg-light rounded p-3 mt-3 fs-8 overflow-auto");
  ciLog.dataset.ciLog = "";
  ciLog.style.maxHeight = "420px";
  ciLog.style.whiteSpace = "pre-wrap";
  ciLog.style.wordBreak = "break-word";
  ciDetails.append(ciLog);
  const jobRows = new Map();
  let ciIdentity = "";
  const phaseLabels = {
    checks: App.t("frontend.admin_updates.phase_checks"),
    browser: App.t("frontend.admin_updates.phase_browser")
  };
  const ciNames = {
    "Full regression checks": App.t("frontend.admin_updates.ci_regression"),
    "Set up job": App.t("frontend.admin_updates.ci_setup"),
    "Initialize containers": App.t("frontend.admin_updates.ci_containers"),
    "Run actions/checkout@v4": App.t("frontend.admin_updates.ci_checkout"),
    "Validate release checkout": App.t("frontend.admin_updates.ci_identity"),
    "Run actions/setup-node@v4": App.t("frontend.admin_updates.ci_node"),
    "Install dependencies": App.t("frontend.admin_updates.ci_dependencies"),
    "Run full checks": phaseLabels.checks,
    "Run production public browser smoke": phaseLabels.browser,
    "Publish check output": App.t("frontend.admin_updates.ci_publish"),
    "Upload check output": App.t("frontend.admin_updates.ci_upload"),
    "Request verified release evidence": App.t("frontend.admin_updates.ci_evidence"),
    "Post Run actions/setup-node@v4": App.t("frontend.admin_updates.ci_cleanup"),
    "Post Run actions/checkout@v4": App.t("frontend.admin_updates.ci_cleanup"),
    "Stop containers": App.t("frontend.admin_updates.ci_stop"),
    "Complete job": App.t("frontend.admin_updates.ci_complete")
  };
  const patchCiProgress = data => {
    const id = [data?.sha, data?.runId, data?.attempt].join(":");
    if (ciIdentity !== id) {
      ciJobs.replaceChildren();
      jobRows.clear();
      ciLog.textContent = "";
      ciIdentity = id;
    }
    for (const job of (data?.jobs || []).slice(0, 3)) {
      let row = jobRows.get(job.id);
      if (!row) {
        row = {
          box: node("div", "", "border rounded p-3 mb-3"),
          title: node("div", "", "fw-bold mb-2"),
          steps: new Map()
        };
        row.box.append(row.title);
        ciJobs.append(row.box);
        jobRows.set(job.id, row);
      }
      row.title.textContent = ciNames[job.name] || job.name || "";
      for (const step of (job.steps || []).slice(0, 40)) {
        let value = row.steps.get(step.number);
        if (!value) {
          value = node("div", "", "d-flex align-items-start gap-2 py-2 border-top");
          value.icon = node("span", "", "fw-bold");
          value.labelNode = node("span", "", "flex-grow-1 text-break");
          value.time = node("span", "", "text-muted fs-8");
          value.append(value.icon, value.labelNode, value.time);
          row.box.append(value);
          row.steps.set(step.number, value);
        }
        const failed = ["failure", "timed_out", "cancelled", "startup_failure"].includes(step.conclusion);
        const running = step.status === "in_progress";
        value.icon.textContent = failed ? "✕" : step.conclusion === "success" ? "✓" : running ? "◉" : "○";
        value.icon.className = failed
          ? "text-danger"
          : step.conclusion === "success"
            ? "text-success"
            : running
              ? "text-primary"
              : "text-muted";
        value.labelNode.textContent =
          (ciNames[step.name] || step.name || "") +
          (step.conclusion === "skipped" ? " · " + App.t("frontend.admin_updates.skipped") : "");
        const start = Date.parse(step.startedAt);
        const end = Date.parse(step.finishedAt || data.checkedAt);
        value.time.textContent =
          Number.isFinite(start) && Number.isFinite(end) && end >= start ? Math.round((end - start) / 1000) + "s" : "";
      }
    }
    const beforeBottom = ciLog.scrollHeight - ciLog.scrollTop - ciLog.clientHeight < 24;
    const output = ["checks", "browser"]
      .filter(key => data?.live?.[key])
      .map(key => phaseLabels[key] + "\n" + data.live[key])
      .join("\n\n");
    if (ciLog.textContent !== output) ciLog.textContent = output;
    ciDetails.hidden = !output;
    if (ciDetails.open && beforeBottom) ciLog.scrollTop = ciLog.scrollHeight;
    ciLive.textContent = data?.jobDetailsUnavailable
      ? App.t("frontend.admin_updates.steps_unavailable")
      : data?.status === "completed"
        ? App.t("frontend.admin_updates.ci_finished")
        : socket?.connected
          ? App.t("frontend.admin_updates.live_connected")
          : App.t("frontend.admin_updates.live_reconnecting");
    if (data?.live?.receivedAt) ciLive.textContent += " · " + date(data.live.receivedAt);
  };
  ciButtons.append(ciRun, ciRefresh, ciLink);
  ciBody.append(
    node("h3", App.t("frontend.admin_updates.full_system_tests"), "fw-bold mb-2"),
    node(
      "div",
      App.t("frontend.admin_updates.test_the_running_release_with_github_actions_no_deployment"),
      "text-muted"
    ),
    ciInfo,
    ciErrors,
    ciHelp,
    ciJobs,
    ciLive,
    ciDetails,
    ciButtons
  );
  ciCard.append(ciBody);
  let ciSubmitting = false;
  const patchCi = data => {
    if (!active()) return;
    const previous = state.fullCi;
    if (
      previous?.sha === data?.sha &&
      previous?.runId &&
      ["queued", "in_progress", "waiting", "pending"].includes(previous.status) &&
      ["requested", "not_run"].includes(data?.status)
    )
      return;
    if (previous?.sha === data?.sha && Date.parse(previous?.checkedAt) > Date.parse(data?.checkedAt)) return;
    state.fullCi = data || null;
    patchCiProgress(data);
    const labels = {
      requested: App.t("frontend.admin_updates.requested_waiting_for_github"),
      queued: App.t("frontend.admin_updates.queued"),
      in_progress: App.t("frontend.admin_updates.running_tests"),
      waiting: App.t("frontend.admin_updates.waiting"),
      pending: App.t("frontend.admin_operations.pending"),
      not_run: App.t("frontend.admin_updates.no_full_ci_for_this_commit"),
      unknown: App.t("frontend.admin_updates.run_not_confirmed_refresh_status_or_check_github"),
      unavailable: App.t("frontend.admin_updates.github_ci_is_unavailable")
    };
    const conclusion = {
      success: "PASS",
      failure: "FAIL",
      cancelled: App.t("frontend.admin_operations.cancelled"),
      skipped: App.t("frontend.admin_updates.skipped"),
      timed_out: App.t("frontend.admin_updates.timed_out")
    };
    ciInfo.textContent =
      (data?.status === "completed"
        ? conclusion[data.conclusion] || App.t("frontend.admin_updates.unknown")
        : labels[data?.status] || App.t("frontend.admin_updates.loading_ci_status")) +
      (data?.sha ? " · " + short(data.sha) : "") +
      (data?.finishedAt ? " · " + date(data.finishedAt) : "");
    ciHelp.textContent =
      data?.reason && data.status !== "requested"
        ? operationError({ step: "read_full-ci", reason: data.reason, httpStatus: data.httpStatus })
        : App.t("frontend.admin_updates.full_ci_pass_is_a_test_result_release_certification_requires_serv");
    ciErrors.replaceChildren();
    // Trust the activated production repository, not an outdated CI payload.
    // No repository link is rendered before production settings load.
    const validRepository = value =>
      typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(value);
    const ciRepository = [
      setupSnapshot?.identity?.configuredName,
      productionSnapshot?.setup?.activeRepository,
      productionSnapshot?.repository,
      state.production?.setup?.activeRepository,
      state.production?.repository
    ].find(validRepository);
    const ciBase = ciRepository ? "https://github.com/" + ciRepository + "/actions/" : "";
    const ciRunUrl =
      ciBase && data?.url?.startsWith(ciBase) && /^runs\/\d+$/.test(data.url.slice(ciBase.length)) ? data.url : "";
    if (data?.status === "completed") {
      const reasons = {
        failure: App.t("frontend.admin_updates.failed"),
        timed_out: App.t("frontend.admin_updates.timed_out"),
        cancelled: App.t("frontend.admin_operations.cancelled"),
        action_required: App.t("frontend.admin_updates.action_required"),
        startup_failure: App.t("frontend.admin_updates.ci_failed_to_start")
      };
      for (const failure of (data.failures || []).slice(0, 10)) {
        const row = node("div", "", "mb-2");
        row.append(
          node(
            "div",
            [failure.job, failure.step].filter(Boolean).join(" → ") +
              " · " +
              (reasons[failure.conclusion] || App.t("frontend.admin_updates.failed"))
          )
        );
        if (
          ciRunUrl &&
          failure.url?.startsWith(ciRunUrl + "/") &&
          /^job\/\d+$/.test(failure.url.slice(ciRunUrl.length + 1))
        ) {
          const link = node("a", App.t("frontend.admin_updates.view_failure_log"));
          link.href = failure.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          row.append(link);
        }
        ciErrors.append(row);
      }
      if (data.failureDetailsUnavailable)
        ciErrors.append(
          node("div", App.t("frontend.admin_updates.failed_step_details_are_unavailable_open_ci_logs_for_the_detailed"))
        );
    }
    ciRun.disabled =
      !canWrite ||
      ciSubmitting ||
      state.available === false ||
      !data?.available ||
      ["requested", "queued", "in_progress", "waiting", "pending"].includes(data?.status);
    ciLink.href = ciRepository ? ciRunUrl || ciBase + "workflows/full-ci.yml" : "";
    ciLink.hidden = !ciRepository;
    ciLink.textContent = ciRunUrl
      ? App.t("frontend.admin_updates.view_ci_run_logs")
      : App.t("frontend.admin_updates.open_github_actions");
  };
  ciRun.addEventListener("click", async () => {
    if (ciSubmitting || disposed || ciRun.disabled) return;
    ciSubmitting = true;
    patchCi(state.fullCi);
    try {
      if (!canWrite || !(await App.ensureRecentAuth()) || !active()) return;
      const response = await request("/ci", { method: "POST", body: { confirm: "FULL_CI" } });
      const data = response?.data || response;
      if (!disposed) patchCi(data.fullCi);
      toast(
        data.started
          ? App.t("frontend.admin_updates.full_ci_requested")
          : App.t("frontend.admin_updates.full_ci_is_already_requested_or_running")
      );
    } catch (error) {
      toast(error.message || App.t("frontend.admin_updates.unable_to_request_full_ci"), true);
    } finally {
      ciSubmitting = false;
      if (!disposed) patchCi(state.fullCi);
    }
  });
  ciRefresh.addEventListener("click", async () => {
    ciRefresh.disabled = true;
    try {
      const version = liveVersion;
      const response = await request("/ci");
      if (active() && version === liveVersion) patchCi((response?.data || response).fullCi);
    } catch (error) {
      toast(error.message || App.t("frontend.admin_updates.unable_to_read_ci_status"), true);
    } finally {
      if (!disposed) ciRefresh.disabled = false;
    }
  });

  const unavailable = node("div", "", "alert alert-warning d-none mb-5");
  const summary = node("div", "", "row g-4 mb-5");

  const productionLabel = value => App.t(`update_management.labels.${value}`);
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

  const productionCard = node("div", "", "card border mb-5");
  const productionBody = node("div", "", "card-body");
  const filterRow = node("div", "", "d-flex flex-wrap gap-2 my-3");
  const historyFilter = (tag, field) => {
    const control = node(
      tag,
      "",
      tag === "select" ? "form-select form-select-sm w-auto mw-100" : "form-control form-control-sm w-auto mw-100"
    );
    control.setAttribute("aria-label", App.t(`update_management.release_scope.${field}`));
    filterRow.append(control);
    return control;
  };
  const statusFilter = historyFilter("select", "history_status");
  const sourceFilter = historyFilter("select", "history_source");
  for (const [select, values] of [
    [
      statusFilter,
      [
        "deployed",
        "no_app_changes",
        "failure",
        "cancelled",
        "rolled_back",
        "post_verification_pending",
        "scope_blocked"
      ]
    ],
    [sourceFilter, ["auto", "admin", "github"]]
  ]) {
    const any = node("option", select.getAttribute("aria-label"));
    any.value = "";
    select.append(any);
    for (const value of values) {
      const option = node("option", productionLabel(value));
      option.value = value;
      select.append(option);
    }
  }
  const shaFilter = historyFilter("input", "commit_filter");
  shaFilter.type = "search";
  shaFilter.maxLength = 40;
  shaFilter.placeholder = shaFilter.getAttribute("aria-label");
  const dateFilter = historyFilter("input", "history_date");
  dateFilter.type = "date";
  const productionRuns = node("div");
  const evidenceStatus = node("div", "", "mb-4");
  const productionNotice = node("div", "", "text-danger mb-3");
  productionNotice.setAttribute("role", "status");
  evidenceStatus.setAttribute("role", "status");
  productionBody.append(
    node("h3", productionLabel("deploy_production"), "fw-bold"),
    productionNotice,
    filterRow,
    productionRuns,
    evidenceStatus
  );
  const setupStatus = node("div", "", "text-muted mb-3");
  setupStatus.setAttribute("role", "status");
  const setupDetails = node("div", "", "mb-3");
  const setupCard = node("section", "", "card border mb-5");
  const setupBody = node("div", "", "card-body");
  const setupText = (key, vars) => App.t(`update_management.setup.${key}`, vars);
  const setupIdentity = node("div", "", "d-flex flex-column flex-sm-row flex-wrap gap-2 gap-sm-5 mb-3 text-break");
  const setupMismatch = node("div", "", "alert alert-warning py-3 mb-3 text-break");
  setupMismatch.hidden = true;
  const setupRepository = node("input", "", "form-control form-control-sm");
  setupRepository.type = "text";
  setupRepository.id = "production-update-repository";
  setupRepository.maxLength = 140;
  setupRepository.value = "";
  let repositoryEdited = false;
  const setupLabel = node("label", setupText("requested_repository"), "form-label");
  setupLabel.htmlFor = setupRepository.id;
  const setupStage = node("button", productionLabel("setup_repository"), "btn btn-sm btn-light-primary");
  const setupCheck = node("button", setupText("check"), "btn btn-sm btn-light-primary");
  const setupReplace = node("button", setupText("replace"), "btn btn-sm btn-light-warning");
  const setupActivate = node("button", productionLabel("activate_profile"), "btn btn-sm btn-primary");
  const setupRetry = node("button", setupText("retry"), "btn btn-sm btn-light-primary");
  const setupCancel = node("button", setupText("cancel"), "btn btn-sm btn-light-danger");
  const setupRefresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light");
  const setupUseCanonical = node("button", setupText("use_canonical"), "btn btn-sm btn-light-primary ms-sm-2");
  const setupReason = node("p", "", "text-muted mb-3 text-break");
  setupReason.id = "production-setup-activation-reason";
  setupActivate.setAttribute("aria-describedby", setupReason.id);
  for (const button of [
    setupStage,
    setupCheck,
    setupReplace,
    setupActivate,
    setupRetry,
    setupCancel,
    setupRefresh,
    setupUseCanonical
  ])
    button.type = "button";
  const setupButtons = node("div", "", "d-flex flex-wrap gap-2 my-3");
  if (canSetup) setupButtons.append(setupStage, setupCheck, setupRetry, setupActivate, setupCancel, setupReplace);
  setupButtons.append(setupRefresh);
  setupRepository.readOnly = !canSetup;
  setupBody.append(
    node("h3", setupText("title"), "fw-bold"),
    setupIdentity,
    setupMismatch,
    setupLabel,
    setupRepository,
    setupButtons,
    setupReason,
    setupStatus,
    setupDetails
  );
  setupCard.append(setupBody);
  setupCard.dataset.productionSetup = "1";
  productionCard.append(productionBody);
  const appCard = node("section", "", "card border mb-5");
  appCard.hidden = !canSetup;
  appCard.dataset.githubAppConfig = "1";
  const appBody = node("div", "", "card-body");
  const appText = (key, vars) => App.t(`update_management.app.${key}`, vars);
  const appInfo = node("div", "", "text-muted text-break mb-4");
  appInfo.setAttribute("role", "status");
  const appId = node("input", "", "form-control mb-3");
  const installationId = node("input", "", "form-control mb-3");
  const appPem = node("textarea", "", "form-control font-monospace mb-3");
  appPem.rows = 5;
  appPem.maxLength = 16384;
  appPem.autocomplete = "off";
  appPem.spellcheck = false;
  const appFile = node("input", "", "form-control mb-4");
  appFile.type = "file";
  appFile.accept = ".pem,.key";
  for (const [input, label, id] of [
    [appId, "app_id", "github-app-id"],
    [installationId, "installation_id", "github-installation-id"],
    [appPem, "private_key", "github-app-pem"],
    [appFile, "key_file", "github-app-file"]
  ]) {
    input.id = id;
    const fieldLabel = node("label", appText(label), "form-label");
    fieldLabel.htmlFor = id;
    appBody.append(fieldLabel, input);
  }
  appId.maxLength = installationId.maxLength = 16;
  appId.inputMode = installationId.inputMode = "numeric";
  appBody.prepend(node("h3", appText("title"), "fw-bold"), appInfo);
  const appButtons = node("div", "", "d-flex flex-wrap gap-2");
  const appActions = {};
  let appSnapshot = null;
  let appBusy = false;
  let appDirty = false;
  let appAttempt = null;
  const appControls = () => {
    for (const input of [appId, installationId, appPem, appFile]) input.disabled = appBusy || !!appSnapshot?.pending;
    for (const [action, button] of Object.entries(appActions))
      button.disabled =
        appBusy ||
        (!!appSnapshot?.pending && action !== "refresh" && action !== appSnapshot.pending.action) ||
        (action !== "refresh" && !appSnapshot) ||
        (["test", "apply"].includes(action) && !appSnapshot?.draft) ||
        (action === "apply" && !appSnapshot?.draft?.verifiedAt) ||
        (action === "restore" && !appSnapshot?.canRestore);
  };
  const renderApp = data => {
    appSnapshot = data;
    const value = data.draft || data.active || {};
    if (!appDirty) {
      appId.value = value.appId || "";
      installationId.value = value.installationId || "";
    }
    appInfo.textContent =
      appText(data.hasKey ? "configured" : "missing") +
      (value.keyFingerprint ? " · " + value.keyFingerprint : "") +
      (data.draft ? " · " + appText(data.draft.verifiedAt ? "verified" : "draft") : "") +
      (data.pending ? " · " + App.t("update_management.reasons.activation_reconcile_required") : "") +
      (value.permissions
        ? " · " +
          Object.entries(value.permissions)
            .map(([k, v]) => k + ": " + v)
            .join(", ")
        : "");
    appControls();
  };
  const readApp = async () => {
    if (!canSetup || appBusy) return;
    try {
      const response = await request("/github-app");
      if (active()) renderApp(response?.data || response);
    } catch (error) {
      if (active()) appInfo.textContent = error.message;
    }
  };
  for (const action of ["save", "test", "apply", "refresh", "restore"]) {
    const button = node(
      "button",
      appText(action),
      "btn btn-sm " +
        (action === "apply" ? "btn-primary" : action === "restore" ? "btn-light-danger" : "btn-light-primary")
    );
    button.type = "button";
    appActions[action] = button;
    button.dataset.githubAppAction = action;
    button.onclick = async () => {
      if (button.disabled || !active()) return;
      if (action === "refresh") {
        if (appDirty && !(await App.confirm(appText("confirm_refresh")))) return;
        if (!active()) return;
        appDirty = false;
        appPem.value = appFile.value = "";
        return readApp();
      }
      appBusy = true;
      appControls();
      try {
        if (["apply", "restore"].includes(action) && (!(await App.confirm(appText("confirm_" + action))) || !active()))
          return;
        if (!(await App.ensureRecentAuth()) || !active()) return;
        const body = { action, revision: appSnapshot.revision };
        if (action === "save")
          Object.assign(body, {
            appId: appId.value.trim(),
            installationId: installationId.value.trim(),
            privateKeyPem: appPem.value
          });
        const signature = JSON.stringify(body);
        body.operationId =
          appSnapshot.pending?.action === action
            ? appSnapshot.pending.operationId
            : appAttempt?.signature === signature
              ? appAttempt.operationId
              : crypto.randomUUID().replaceAll("-", "");
        appAttempt = { signature, operationId: body.operationId };
        const response = await request("/github-app", { method: "POST", body });
        if (!active()) return;
        appDirty = false;
        appPem.value = appFile.value = "";
        appAttempt = null;
        renderApp(response?.data || response);
        toast(appText("completed"));
      } catch (error) {
        toast(error.message, true);
        try {
          const response = await request("/github-app");
          if (active()) renderApp(response?.data || response);
        } catch {
          /* Keep the pending operation ID for a safe retry. */
        }
      } finally {
        appBusy = false;
        if (active()) appControls();
      }
    };
    appButtons.append(button);
  }
  for (const input of [appId, installationId, appPem])
    input.addEventListener("input", () => {
      appDirty = true;
    });
  appFile.onchange = async () => {
    const file = appFile.files?.[0];
    if (!file) return;
    if (file.size > 16384) {
      toast(appText("invalid_key_file"), true);
      appFile.value = "";
      return;
    }
    const content = await file.text();
    if (active() && !appBusy) {
      appPem.value = content;
      appDirty = true;
    }
  };
  appBody.append(node("p", appText("key_hint"), "text-muted fs-7"), appButtons);
  appCard.append(appBody);
  appControls();

  const profilesPanel = node("details", "", "mt-4");
  profilesPanel.hidden = !canSetup;
  const profilesInfo = node("div", "", "my-3 text-break");
  const profilesPreview = node("button", appText("profiles_preview"), "btn btn-sm btn-light-primary me-2");
  const profilesCleanup = node("button", appText("profiles_cleanup"), "btn btn-sm btn-light-danger");
  profilesPreview.type = profilesCleanup.type = "button";
  profilesPanel.append(
    node("summary", appText("profiles_title"), "fw-semibold cursor-pointer"),
    profilesInfo,
    profilesPreview,
    profilesCleanup
  );
  setupBody.append(profilesPanel);
  const runProfiles = async cleanup => {
    if (!active() || profilesPreview.disabled) return;
    profilesPreview.disabled = profilesCleanup.disabled = true;
    try {
      if (
        cleanup &&
        (!(await App.confirm(appText("confirm_cleanup"))) || !active() || !(await App.ensureRecentAuth()) || !active())
      )
        return;
      const response = await request(
        "/profiles",
        cleanup ? { method: "POST", body: { confirm: "PRODUCTION_PROFILE_CLEANUP" } } : {}
      );
      if (!active()) return;
      const data = response?.data || response;
      profilesInfo.replaceChildren(
        ...data.profiles.map(row => node("div", row.profile + " · " + appText(row.reason || "profile_unused")))
      );
      if (data.deferred) profilesInfo.append(node("div", App.t(`update_management.reasons.${data.deferred}`)));
      if (cleanup) toast(appText("cleanup_completed", { count: data.deleted }));
    } catch (error) {
      toast(error.message, true);
    } finally {
      if (active()) profilesPreview.disabled = profilesCleanup.disabled = false;
    }
  };
  profilesPreview.onclick = () => void runProfiles(false);
  profilesCleanup.onclick = () => void runProfiles(true);

  let setupBusy = false;
  let setupRead = null;
  let setupReadAgain = false;
  let setupTimer = null;
  let setupFreshTimer = null;
  let setupRetryAt = 0;
  let setupFailures = 0;
  let setupReadError = false;

  const productionActive = run =>
    ["queued", "in_progress", "waiting", "pending", "requested", "requested_unconfirmed"].includes(run?.status);
  const productionStatusLabel = run => {
    const status = run.outcome || run.conclusion || run.status || "pending";
    const key = `update_management.labels.${status}`;
    const label = productionLabel(status);
    return label === key ? String(status).replaceAll("_", " ") : label;
  };
  const deploymentStatus = run =>
    run.outcome || (run.conclusion === "success" ? "success_unverified" : run.conclusion) || run.status || "pending";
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
  const warningStatuses = new Set(["success_unverified", "post_verification_pending", "dispatch_not_found"]);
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
  const renderProductionRuns = runs => {
    runs = runs.filter(run => {
      const outcome = deploymentStatus(run);
      return (
        (!statusFilter.value || outcome === statusFilter.value) &&
        (!sourceFilter.value || run.source === sourceFilter.value) &&
        (!shaFilter.value || String(run.sha || "").startsWith(shaFilter.value.trim().toLowerCase())) &&
        (!dateFilter.value || String(run.startedAt || "").startsWith(dateFilter.value))
      );
    });
    const signature = JSON.stringify(runs);
    if (signature === productionRunSignature) return;
    productionRunSignature = signature;
    const focused = document.activeElement;
    const focusedRun = focused?.closest("[data-production-run]")?.dataset.productionRun;
    const previousSelection =
      selectedRun?.startsWith("request-") &&
      runs.find(run => run.runId && "request-" + run.correlation === selectedRun);
    if (previousSelection) selectRun(productionRunKey(previousSelection));
    productionRuns.replaceChildren();
    if (selectedRun && !runs.some(run => productionRunKey(run) === selectedRun))
      productionRuns.append(node("p", App.t("admin_p0.deployment_outside_history"), "text-muted mb-2"));
    for (const run of runs) {
      const key = productionRunKey(run);
      const entry = node("details", "", "border-bottom py-3");
      entry.dataset.productionRun = key;
      entry.open = key === (selectedRun || (runs[0] && productionRunKey(runs[0])));
      const elapsed = duration(run.startedAt, run.updatedAt);
      const status = deploymentStatus(run);
      const tone =
        status === "deployed"
          ? "text-success-emphasis"
          : failedStatuses.has(status)
            ? "text-danger-emphasis"
            : warningStatuses.has(status)
              ? "text-warning-emphasis"
              : "";
      const row = node("summary", "", "fw-semibold text-break cursor-pointer");
      const metadata = [productionLabel(run.source || "github"), short(run.sha), date(run.startedAt), elapsed];
      row.append(node("span", productionStatusLabel({ status }), tone), " · " + metadata.filter(Boolean).join(" · "));
      row.addEventListener("click", event => {
        event.preventDefault();
        const open = !entry.open;
        for (const sibling of productionRuns.querySelectorAll("details")) sibling.open = false;
        if (open) entry.open = true;
        selectRun(open ? key : null);
        productionRunSignature = undefined;
      });
      entry.append(row);
      const content = node("div", "", "mt-2 ps-4");
      const link = githubRunLink(run);
      if (link) content.append(link);
      if (
        options.canReadLogs &&
        status === "deployed" &&
        run.host?.baselineSha &&
        run.host?.runtime?.deployedSha === run.sha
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
        if (status === "post_verification_pending") {
          const reason = deploymentReason(run.host?.runtime?.reason || run.host?.reason);
          if (reason) content.append(node("div", reason, "text-warning-emphasis text-break"));
        }
      }
      for (const step of run.steps || []) {
        const result = step.conclusion || step.status || "pending";
        const style = failedStatuses.has(result)
          ? status === "deployed"
            ? "text-warning-emphasis"
            : "text-danger-emphasis"
          : "text-muted";
        content.append(
          node(
            "div",
            [deploymentStepLabel(step.name), productionStatusLabel(step), duration(step.startedAt, step.finishedAt)]
              .filter(Boolean)
              .join(" · "),
            style + " text-break"
          )
        );
      }
      if (!run.steps?.length && !run.jobsError)
        content.append(node("p", App.t("frontend.admin_updates.steps_unavailable"), "text-muted mb-0"));
      entry.append(content);
      productionRuns.append(entry);
      if (key === focusedRun)
        (focused.tagName === "A" && entry.open && link ? link : row).focus({ preventScroll: true });
    }
    if (!runs.length) productionRuns.append(node("p", productionLabel("no_deployment"), "text-muted"));
  };
  filterRow.addEventListener("input", () => {
    productionRunSignature = undefined;
    renderProductionRuns(productionSnapshot?.runs || []);
  });
  const renderProduction = data => {
    if (!active() || !data) return;
    productionSnapshot = data;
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
    renderProductionRuns((data.runs || []).slice(0, 7));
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
    patchCi(state.fullCi);
    updateControls();
    updateSetupControls();
  };

  const configPath = "/api/admin/system/updates/github/config";
  const eligibleStatus = [
    "validating",
    "provisioning",
    "dispatch_pending",
    "queued",
    "running",
    "verified_waiting_activation"
  ];
  const setupInProgress = () =>
    eligibleStatus.includes(setupSnapshot?.setup?.status) &&
    !setupSnapshot.setup.readBlocked &&
    setupSnapshot.setup.expiresAt * 1000 > Date.now();
  const expiredSetup = () =>
    setupSnapshot?.setup?.status !== "active" &&
    setupSnapshot?.setup?.status !== "idle" &&
    setupSnapshot?.setup?.expiresAt &&
    setupSnapshot.setup.expiresAt * 1000 <= Date.now();
  const staleSetup = () =>
    setupReadError ||
    !!setupSnapshot?.transportError ||
    !!setupSnapshot?.setup?.checkError ||
    Date.now() - (setupSnapshot?.observedAt || 0) >= 35000;
  const setupPhase = value => setupText("phase_" + value);
  const setupReasonText = value => App.t(`update_management.reasons.${value}`);
  const setupStepText = step => App.t(`update_management.steps.${step}`);
  const setupDate = seconds => (seconds ? date(new Date(seconds * 1000).toISOString()) : "—");
  const formatSetupTransport = error =>
    App.t("update_management.action_error", { ...error, step: App.t(error.step), reason: App.t(error.reason) });

  function updateSetupControls() {
    const wrapper = setupSnapshot || {};
    const setup = wrapper.setup || {};
    const canonical = wrapper.identity?.canonicalName;
    const repository = setupRepository.value.trim();
    const expired = expiredSetup();
    const stale = staleSetup();
    if (expired) setupStatus.textContent = [setupPhase("expired"), setup.repository, short(setup.sha)].join(" · ");
    const sameCandidate = setup.candidateId && setup.repository === repository;
    const interrupted =
      ["validating", "provisioning"].includes(setup.status) && Date.now() - setup.updatedAt * 1000 > 180000;
    const knownCandidate = setup.candidateId && !["active", "idle"].includes(setup.status);
    const releaseBusy =
      productionSnapshot?.repository === canonical &&
      (productionSnapshot?.runs?.some(productionActive) || productionActive(productionSnapshot?.evidence));
    let reason = "";
    if (!canSetup) reason = setupText("permission");
    else if (setupBusy) reason = setupText("busy");
    else if (knownCandidate) {
      if (expired) reason = setupReasonText("candidate_missing_or_expired");
      else if (!sameCandidate) reason = setupText("edited_input");
      else if (stale) reason = setupText("stale");
      else if (!canonical || canonical !== repository) reason = setupReasonText("repository_name_mismatch");
      else if (releaseBusy) reason = setupReasonText("operation_in_progress");
      else if (setup.activationReason) reason = setupReasonText(setup.activationReason);
      else if (!setup.canActivate) reason = setupReasonText("connection_evidence_unavailable");
    }
    setupStatus.classList.toggle("text-warning", knownCandidate && stale);
    setupActivate.disabled =
      !canSetup ||
      setupBusy ||
      !knownCandidate ||
      !!expired ||
      stale ||
      !sameCandidate ||
      !canonical ||
      canonical !== repository ||
      !!releaseBusy ||
      setup.canActivate !== true;
    setupReason.textContent = reason;
    setupStage.disabled =
      !canSetup ||
      setupBusy ||
      stale ||
      !setup.appConfigured ||
      !canonical ||
      canonical !== repository ||
      !!knownCandidate ||
      !!setup.activationPending;
    setupCheck.disabled = setupReplace.disabled = setupStage.disabled;
    setupRetry.hidden = !knownCandidate || !(setup.status === "failed" || expired || interrupted);
    setupRetry.disabled =
      !canSetup ||
      setupBusy ||
      !setup.appConfigured ||
      !sameCandidate ||
      canonical !== repository ||
      stale ||
      !!setup.activationPending;
    setupCancel.hidden = !knownCandidate || !!setup.activationPending;
    setupCancel.disabled = !canSetup || setupBusy;
    setupRefresh.disabled = !!setupRead || Date.now() < setupRetryAt;
  }

  function planSetupRead() {
    clearTimeout(setupTimer);
    clearTimeout(setupFreshTimer);
    if (!active() || document.hidden) return;
    const untilFreshness = (setupSnapshot?.observedAt || 0) + 35000 - Date.now();
    const untilExpiry = (setupSnapshot?.setup?.expiresAt || 0) * 1000 - Date.now();
    const deadlines = [
      untilFreshness,
      setupSnapshot?.setup?.status === "active" ? 0 : untilExpiry,
      setupRetryAt - Date.now()
    ].filter(value => value > 0);
    if (deadlines.length)
      setupFreshTimer = setTimeout(
        () => {
          updateSetupControls();
          planSetupRead();
        },
        Math.min(...deadlines) + 10
      );
    if (!setupInProgress() || setupRead) return;
    const delay = socket?.connected && !setupReadError ? 30000 : Math.min(28000, 15000 * 2 ** setupFailures);
    setupTimer = setTimeout(() => void readSetup(), Math.max(delay + Math.random() * 2000, setupRetryAt - Date.now()));
  }

  function renderSetup(data) {
    if (!active() || data?.version !== 2) return;
    const old = setupSnapshot;
    const setup = data.setup || {};
    if (
      old &&
      ((old.revision ?? -1) > (data.revision ?? -1) ||
        (old.revision === data.revision && old.observedAt > data.observedAt) ||
        (old.revision === data.revision && old.observedAt === data.observedAt && old.reportedAt > data.reportedAt))
    ) {
      if (data.transportError && data.revision === undefined) {
        setupReadError = true;
        updateSetupControls();
      }
      return;
    }
    setupSnapshot = data;
    setupReadError = !!data.transportError;
    const identity = data.identity || {};
    const suggested = identity.canonicalName;
    const configured = identity.configuredName;
    if (!repositoryEdited && document.activeElement !== setupRepository) {
      setupRepository.value =
        setup.repository && !["idle", "active"].includes(setup.status)
          ? setup.repository
          : suggested || configured || "";
    }
    setupIdentity.replaceChildren(
      node("span", setupText("active_repository", { repository: configured || "—" })),
      node(
        "span",
        setupText("active_profile", { profile: setup.activeProfile || productionLabel("legacy_credentials") })
      )
    );
    setupMismatch.hidden = identity.status !== "repository_moved";
    setupMismatch.replaceChildren(node("span", setupText("repository_moved", { repository: suggested || "—" })));
    if (canSetup && suggested) setupMismatch.append(setupUseCanonical);
    const phase = expiredSetup() ? "expired" : setup.status;
    setupStatus.textContent = [
      phase ? setupPhase(phase) : setupText("unavailable"),
      setup.repository && phase !== "idle" ? setup.repository : "",
      setup.sha && phase !== "idle" ? short(setup.sha) : ""
    ]
      .filter(Boolean)
      .join(" · ");
    setupDetails.replaceChildren();
    if (setup.updatedAt)
      setupDetails.append(node("p", setupText("updated_at", { date: setupDate(setup.updatedAt) }), "text-muted mb-2"));
    if (setup.expiresAt && !["active", "idle"].includes(setup.status))
      setupDetails.append(node("p", setupText("expires_at", { date: setupDate(setup.expiresAt) }), "text-muted mb-2"));
    if (data.observedAt)
      setupDetails.append(
        node("p", setupText("observed_at", { date: setupDate(data.observedAt / 1000) }), "text-muted mb-2")
      );
    const error = setup.checkError || setup.setupError || setup.check?.jobsError || identity.error;
    if (error) setupDetails.append(node("p", operationError(error), "text-danger text-break"));
    if (data.transportError)
      setupDetails.append(node("p", formatSetupTransport(data.transportError), "text-danger text-break"));
    if (data.setup && !setup.appConfigured)
      setupDetails.append(node("p", productionLabel("github_app_required"), "text-muted"));
    if (setup.check) {
      const elapsed =
        setup.check.startedAt && setup.check.updatedAt >= setup.check.startedAt
          ? App.t("admin_p0.elapsed_seconds", { seconds: setup.check.updatedAt - setup.check.startedAt })
          : "";
      const row = node(
        "div",
        [setupText("run_attempt", { attempt: setup.check.attempt }), elapsed].filter(Boolean).join(" · "),
        "fw-semibold"
      );
      const link = githubRunLink(setup.check);
      if (link) row.append(link);
      setupDetails.append(row);
      for (const step of setup.check.steps || []) {
        setupDetails.append(
          node("div", setupText("workflow_" + step.name) + " · " + productionStatusLabel(step), "text-break")
        );
      }
    }
    if (setup.timeline?.length) {
      const details = node("details", "", "mt-3");
      const events = node("ul", "", "ps-5 mb-0 text-break");
      for (const item of setup.timeline) {
        events.append(
          node(
            "li",
            [setupDate(item.at), setupPhase(item.phase), item.step && setupStepText(item.step)]
              .filter(Boolean)
              .join(" · ")
          )
        );
      }
      details.append(node("summary", setupText("timeline")), events);
      setupDetails.append(details);
    }
    updateSetupControls();
    patchCi(state.fullCi);
    planSetupRead();
  }

  async function readSetup(reconcile = false) {
    if (!active() || document.hidden || Date.now() < setupRetryAt) return;
    if (setupRead) {
      setupReadAgain ||= reconcile;
      return;
    }
    const controller = new AbortController();
    setupRead = controller;
    updateSetupControls();
    try {
      const response = await App.request(configPath, { signal: controller.signal });
      if (!active() || controller.signal.aborted) return;
      setupFailures = response?.data?.transportError ? Math.min(2, setupFailures + 1) : 0;
      renderSetup(response?.data || response);
    } catch (error) {
      if (!active() || controller.signal.aborted) return;
      setupReadError = true;
      setupFailures = Math.min(2, setupFailures + 1);
      if (error.status === 429) setupRetryAt = Date.now() + (error.retryAfterMs || 60000);
      if (!setupSnapshot) setupStatus.textContent = error.message;
    } finally {
      if (setupRead === controller) setupRead = null;
      if (active()) {
        updateSetupControls();
        planSetupRead();
        if (setupReadAgain) {
          setupReadAgain = false;
          void readSetup();
        }
      }
    }
  }

  const submitSetup = async (action, button) => {
    updateSetupControls();
    if (!canSetup || button.disabled || !active()) return;
    const setup = setupSnapshot?.setup;
    const fresh = ["stage", "check", "replace"].includes(action);
    const repository = action === "cancel" ? setup.repository : setupRepository.value.trim();
    const candidateId = setup.candidateId;
    setupBusy = true;
    updateSetupControls();
    try {
      const confirmation =
        action === "stage"
          ? productionLabel("confirm_setup")
          : action === "activate"
            ? productionLabel("confirm_activate")
            : setupText("confirm_" + action);
      if (
        !(await App.confirm(repository + "\n" + confirmation)) ||
        !active() ||
        !(await App.ensureRecentAuth()) ||
        !active()
      )
        return;
      if (!fresh && candidateId !== setupSnapshot?.setup?.candidateId) {
        toast(setupReasonText("candidate_changed"), true);
        return;
      }
      const requestId = fresh || action === "retry" ? crypto.randomUUID().replaceAll("-", "") : undefined;
      const response = await request("/setup", {
        method: "POST",
        body: {
          repository,
          action,
          candidateId,
          requestId,
          operationId: setup.operationId || undefined,
          confirm: "PRODUCTION_SETUP"
        }
      });
      if (!active()) return;
      repositoryEdited = false;
      renderSetup(response?.data || response);
      toast(action === "activate" ? productionLabel("profile_activated") : setupText("submitted_" + action));
    } catch (error) {
      toast(error.message, true);
    } finally {
      setupBusy = false;
      if (active()) {
        updateSetupControls();
        void readSetup(true);
      }
    }
  };
  setupRepository.addEventListener("input", () => {
    repositoryEdited = true;
    updateSetupControls();
  });
  setupUseCanonical.onclick = () => {
    setupRepository.value = setupSnapshot.identity.canonicalName;
    repositoryEdited = true;
    updateSetupControls();
  };
  setupRefresh.onclick = () => void readSetup();
  for (const [action, button] of [
    ["stage", setupStage],
    ["check", setupCheck],
    ["replace", setupReplace],
    ["activate", setupActivate],
    ["retry", setupRetry],
    ["cancel", setupCancel]
  ]) {
    button.dataset.setupAction = action;
    button.onclick = () => void submitSetup(action, button);
  }

  const progressCard = node("div", "", "card border mb-5");
  const progressBody = node("div", "", "card-body");
  progressCard.append(progressBody);

  const changesCard = node("div", "", "card border mb-5");
  const changesBody = node("div", "", "card-body");
  changesCard.append(changesBody);

  const versionsCard = node("div", "", "card border mb-5");
  const versionsBody = node("div", "", "card-body");
  versionsCard.append(versionsBody);

  const historyCard = node("div", "", "card border");
  const historyBody = node("div", "", "card-body");
  historyCard.append(historyBody);

  const economyCard = node("div", "", "card border mb-5");
  const economyBody = node("div", "", "card-body");
  const economyTitle = node("h3", App.t("frontend.admin_updates.ci.economy_title"), "fs-4 fw-bold");
  const economyHint = node("p", App.t("frontend.admin_updates.ci.economy_hint"), "text-muted");
  const economyControls = node("div", "", "d-flex flex-wrap gap-2 align-items-center mb-3");
  const budget = node("input", "", "form-control form-control-sm w-auto");
  budget.type = "number";
  budget.min = "0";
  budget.max = "999999";
  budget.placeholder = App.t("frontend.admin_updates.ci.reference_budget");
  budget.setAttribute("aria-label", budget.placeholder);
  const costRefresh = node("button", App.t("frontend.admin_updates.ci.measure_recent"), "btn btn-sm btn-light-primary");
  costRefresh.type = "button";
  const costResult = node("div", "", "mb-4");
  costResult.setAttribute("aria-live", "polite");
  const ciText = (key, params) => App.t(`frontend.admin_updates.ci.${key}`, params);
  const coordinator = node("section", "", "border rounded p-4 mb-4");
  const coordinatorHeader = node("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3");
  const coordinatorRefresh = node("button", ciText("read_coordinator"), "btn btn-sm btn-light-primary");
  coordinatorRefresh.type = "button";
  coordinatorHeader.append(node("h4", ciText("coordinator_title"), "fs-5 fw-bold mb-0"), coordinatorRefresh);
  const coordinatorResult = node("div", ciText("coordinator_loading"));
  coordinatorResult.setAttribute("aria-live", "polite");
  coordinatorResult.dataset.ciCoordinatorStatus = "";
  const coordinatorDetails = node("details", "", "mt-3");
  const coordinatorDiagnostics = node("div", "", "mt-2 small text-muted text-break");
  coordinatorDetails.hidden = true;
  coordinatorDetails.append(node("summary", ciText("coordinator_diagnostics"), "fw-semibold"), coordinatorDiagnostics);
  coordinator.append(coordinatorHeader, coordinatorResult, coordinatorDetails);

  let coordinatorRead = false,
    coordinatorTimer;
  function showCoordinatorStatus(key) {
    coordinatorResult.textContent = ciText(key);
    coordinatorDetails.hidden = true;
    coordinatorDiagnostics.replaceChildren();
  }

  async function loadCoordinator() {
    if (!active() || coordinatorRead) return;
    clearTimeout(coordinatorTimer);
    coordinatorRead = true;
    coordinatorRefresh.disabled = true;
    try {
      const response = await request("/ci/coordinator");
      if (!active()) return;
      const d = response?.data || response;
      if (!d.available) {
        const messages = { stale: "snapshot_expired", disabled: "coordinator_disabled" };
        showCoordinatorStatus(Object.hasOwn(messages, d.reason) ? messages[d.reason] : "snapshot_untrusted");
        return;
      }
      const fmt = value => (value == null ? ciText("unknown") : String(value));
      const state =
        d.schedulerHealth === "ok" && d.receiver === "active"
          ? ["coordinator_healthy", "badge-light-success"]
          : ["coordinator_attention", "badge-light-warning"];
      const pending = d.queue.filter(entry => !["finished", "expired", "stale"].includes(entry.phase)).length;
      const indicators = node("div", "", "d-flex flex-wrap align-items-center gap-3 mb-2");
      indicators.append(
        node("span", ciText(state[0]), "badge " + state[1]),
        node("span", ciText("coordinator_queue_active", { count: pending })),
        node("span", ciText("checked_at") + date(new Date(d.observedAt * 1000).toISOString()), "text-muted")
      );
      coordinatorResult.replaceChildren(indicators);
      if (d.scheduler?.quarantined > 0)
        coordinatorResult.append(
          node("div", ciText("coordinator_quarantine", { count: d.scheduler.quarantined }), "text-warning")
        );
      coordinatorDetails.hidden = false;
      coordinatorDiagnostics.replaceChildren(
        node(
          "div",
          ciText("coordinator_services", {
            receiver: d.receiver,
            scheduler: d.schedulerHealth,
            vm: d.vm ? [d.vm.state, d.vm.role].filter(Boolean).join(" / ") : ciText("unknown")
          })
        ),
        node(
          "div",
          ciText("coordinator_records", {
            spool: fmt(d.scheduler?.remaining),
            total: fmt(d.receipts?.total),
            pending: fmt(d.receipts?.pending),
            running: fmt(d.receipts?.running)
          })
        ),
        node("div", ciText("recent_recovery_plans") + fmt(d.recovery?.length))
      );
      const entries = node("ul", "", "mt-2 mb-0 ps-5");
      for (const e of d.queue)
        entries.append(
          node(
            "li",
            [e.role, "PR #" + e.pr, e.run + "/" + e.attempt, e.phase].join(" · ") +
              (d.observedAt - e.lastObservedAt > 300 ? ciText("old_observation") : "")
          )
        );
      for (const e of d.recovery || [])
        entries.append(
          node("li", [ciText("recommendation"), e.role, "PR #" + e.pr, e.run + "/" + e.attempt, e.category].join(" · "))
        );
      if (entries.childElementCount) coordinatorDiagnostics.append(entries);
    } catch {
      if (active()) showCoordinatorStatus("coordinator_unavailable");
    } finally {
      coordinatorRead = false;
      if (active()) {
        coordinatorRefresh.disabled = false;
        if (!document.hidden) coordinatorTimer = setTimeout(() => void loadCoordinator(), 60000);
      }
    }
  }
  coordinatorRefresh.addEventListener("click", () => void loadCoordinator());
  const modeInfo = node("div", "", "text-muted mb-4");
  modeInfo.append(
    node("div", App.t("frontend.admin_updates.ci.mode_economy")),
    node("div", App.t("frontend.admin_updates.ci.mode_standard")),
    node("div", App.t("frontend.admin_updates.ci.mode_full"))
  );
  const registryDetails = node("details", "", "border rounded p-4");
  const registryControls = node("div", "", "d-flex flex-wrap gap-2 mb-3");
  const priorityFilter = node("select", "", "form-select form-select-sm w-auto");
  priorityFilter.setAttribute("aria-label", App.t("frontend.admin_updates.ci.priority"));
  for (const value of ["", "P0", "P1", "P2"]) {
    const option = node("option", value || App.t("frontend.admin_updates.ci.all"));
    option.value = value;
    priorityFilter.append(option);
  }
  const registryQuery = node("input", "", "form-control form-control-sm w-auto");
  registryQuery.maxLength = 100;
  registryQuery.placeholder = App.t("frontend.admin_updates.ci.find_test_file");
  registryQuery.setAttribute("aria-label", registryQuery.placeholder);
  const registrySearch = node("button", App.t("frontend.admin_updates.ci.search"), "btn btn-sm btn-light-primary");
  registrySearch.type = "button";
  const registryResult = node("div", "", "table-responsive");
  const registryMeta = node("div", "", "text-muted mb-2");
  registryMeta.setAttribute("aria-live", "polite");
  const registryTable = node("table", "", "table table-sm align-middle");
  const registryHead = node("thead");
  const registryHeader = node("tr");
  for (const key of ["priority", "registry_file", "registry_suites"]) {
    const th = node(
      "th",
      key === "priority" ? App.t("frontend.admin_updates.ci.priority") : App.t(["table_presentation", key].join("."))
    );
    th.scope = "col";
    registryHeader.append(th);
  }
  registryHead.append(registryHeader);
  const registryRows = node("tbody");
  registryTable.append(registryHead, registryRows);
  registryResult.append(registryTable);
  let registryPager, registrySearchTimer;
  const registryFilters = () => ({ priority: priorityFilter.value, query: registryQuery.value.trim() });
  function loadRegistry() {
    if (registryPager) return registryPager.reload(registryFilters());
    registryPager = App.ui.dataTable({
      tableId: "admin.update-test-registry",
      target: registryRows,
      mode: "page",
      query: registryFilters(),
      isActive: active,
      fetchPage: async ({ page, limit, query, signal }) => {
        const response = await request("/ci/registry?" + new URLSearchParams({ ...query, page, limit }), { signal });
        const data = response?.data || response;
        return { items: data.entries, total: data.matched, recordsTotal: data.total, data };
      },
      append: (items, { target, result: { data } }) => {
        registryMeta.textContent =
          App.t("frontend.admin_updates.ci.files") +
          data.matched +
          "/" +
          data.total +
          " · P0 " +
          data.counts.P0 +
          " · P1 " +
          data.counts.P1 +
          " · P2 " +
          data.counts.P2 +
          App.t("frontend.admin_updates.ci.advisory_classification");
        for (const entry of items) {
          const row = node("tr");
          row.append(
            node("td", entry.priority, "fw-bold"),
            node("td", entry.file, "text-break"),
            node("td", (entry.suites || []).join(", ") || "—", "text-break text-muted")
          );
          target.append(row);
        }
      },
      onError: () => {
        if (active()) registryMeta.textContent = App.t("frontend.admin_updates.ci.registry_unavailable");
      }
    });
    return registryPager.ready;
  }
  registryDetails.addEventListener("toggle", () => {
    if (registryDetails.open && !registryPager) void loadRegistry();
  });
  registrySearch.addEventListener("click", () => {
    clearTimeout(registrySearchTimer);
    void loadRegistry();
  });
  registryQuery.addEventListener("input", () => {
    clearTimeout(registrySearchTimer);
    registrySearchTimer = setTimeout(loadRegistry, 300);
  });
  priorityFilter.addEventListener("change", () => void loadRegistry());
  costRefresh.addEventListener("click", async () => {
    if (!budget.checkValidity()) return budget.reportValidity();
    costRefresh.disabled = true;
    costResult.textContent = App.t("frontend.admin_updates.ci.data_loading");
    try {
      const response = await request("/ci/cost?budget=" + encodeURIComponent(budget.value || "0"));
      if (!active()) return;
      const data = response?.data || response;
      const fmt = value => Number(value || 0).toFixed(2);
      costResult.replaceChildren(
        node(
          "div",
          App.t("frontend.admin_updates.ci.hosted_minutes") + fmt(data.hostedMinutes) + " min",
          "fs-5 fw-bold"
        ),
        node(
          "div",
          "Self-hosted: " + fmt(data.selfHostedMinutes) + " min · Unknown: " + fmt(data.unknownMinutes) + " min"
        ),
        node(
          "div",
          App.t("frontend.admin_updates.ci.sample_counts") +
            data.sampleRuns +
            " / " +
            data.failed +
            " / " +
            data.unmeasured
        ),
        node("div", App.t("frontend.admin_updates.ci.checked_at") + date(data.checkedAt), "text-muted")
      );
      if (data.month?.available) {
        costResult.append(
          node(
            "div",
            App.t("frontend.admin_updates.ci.monthly_hosted_minutes") +
              fmt(data.month.hostedMinutes) +
              " · " +
              data.month.observedAttempts +
              App.t("frontend.admin_updates.ci.observed_attempts"),
            "fw-semibold mt-2"
          )
        );
        if (data.month.nearReferenceBudget)
          costResult.append(
            node("div", App.t("frontend.admin_updates.ci.monthly_budget_warning"), "text-warning fw-semibold")
          );
      } else
        costResult.append(node("div", App.t("frontend.admin_updates.ci.monthly_metrics_unavailable"), "text-muted"));
      costResult.append(
        node(
          "div",
          data.automaticSampling
            ? App.t("frontend.admin_updates.ci.automatic_sampling_enabled")
            : App.t("frontend.admin_updates.ci.automatic_sampling_disabled"),
          "text-muted"
        )
      );
      const messages = {
        sample_hosted_minutes_near_budget: App.t("frontend.admin_updates.ci.sample_budget_warning"),
        high_sample_failure_rate: App.t("frontend.admin_updates.ci.sample_failure_warning"),
        long_hosted_job: App.t("frontend.admin_updates.ci.long_job_warning")
      };
      for (const alert of data.alerts || [])
        costResult.append(node("div", messages[alert] || alert, "text-warning fw-semibold"));
      for (const row of data.workflows || [])
        costResult.append(
          node(
            "div",
            row.workflow + " · " + fmt(row.hostedSeconds / 60) + " min · " + row.failed + " failed",
            "text-break"
          )
        );
      const history = node("div", "", "mt-3");
      for (const row of (data.history || []).slice(0, 10)) {
        const line = node("div", "", "d-flex flex-wrap gap-2");
        const link = node("a", row.path + " #" + row.id + "/" + row.attempt, "text-break");
        if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(data.repository) && /^[1-9]\d{0,14}$/.test(String(row.id))) {
          link.href = "https://github.com/" + data.repository + "/actions/runs/" + row.id;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
        }
        line.append(link, node("span", row.conclusion || row.status, "text-muted"));
        history.append(line);
      }
      costResult.append(history);
    } catch {
      if (active()) costResult.textContent = App.t("frontend.admin_updates.ci.data_unavailable");
    } finally {
      if (active()) costRefresh.disabled = false;
    }
  });
  economyControls.append(budget, costRefresh);
  registryControls.append(priorityFilter, registryQuery, registrySearch);
  const costDetails = node("details", "", "border rounded p-4 mb-3");
  costDetails.append(node("summary", ciText("cost_details"), "fw-semibold"), economyHint, economyControls, costResult);
  registryDetails.append(
    node("summary", ciText("registry_title"), "fw-semibold mb-2"),
    modeInfo,
    registryControls,
    registryMeta,
    registryResult
  );
  economyBody.append(economyTitle, coordinator, costDetails, registryDetails);
  economyCard.append(economyBody);

  panel.replaceChildren(
    header,
    unavailable,
    summary,
    setupCard,
    appCard,
    productionCard,
    ciCard,
    economyCard,
    progressCard,
    changesCard,
    versionsCard,
    historyCard
  );

  void loadCoordinator();
  const summaryRefs = {};
  const makeSummaryCard = (key, label) => {
    const col = node("div", "", "col-md-6 col-xl-3");
    const card = node("div", "", "card border h-100");
    const body = node("div", "", "card-body p-4");
    const value = node("div", "—", "fs-3 fw-bold text-gray-900");
    const sub = node("div", "", "text-muted fs-8 mt-1 text-break");
    body.append(value, node("div", label, "text-muted fw-semibold fs-7 mt-1"), sub);
    card.append(body);
    col.append(card);
    summaryRefs[key] = { value, sub };
    return col;
  };

  const scopeText = (key, vars) => App.t(`update_management.release_scope.${key}`, vars);
  summary.append(
    makeSummaryCard("runtime", scopeText("runtime")),
    makeSummaryCard("remote", scopeText("remote")),
    makeSummaryCard("evaluated", scopeText("evaluated")),
    makeSummaryCard("verified", scopeText("verified"))
  );
  const scopeState = node("p", "", "fw-semibold mb-1");
  scopeState.setAttribute("role", "status");
  scopeState.dataset.releaseScopeStatus = "1";
  const scopeCounts = node("p", "", "text-muted");
  const scopeOpen = node("button", scopeText("details"), "btn btn-sm btn-light-primary mb-5");
  scopeOpen.type = "button";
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
  summary.after(scopeState, scopeCounts, scopeOpen, scopeDialog);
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

  const displayedScope = release => {
    if (!["UP_TO_DATE", "NO_APP_CHANGES", "UPDATE_AVAILABLE", "DRIFT", "BLOCKED"].includes(release?.state))
      return "UNKNOWN";
    const reference = release.runtime?.verifiedAt || release.remoteObservedAt || release.checkedAt;
    const age = Date.now() - Date.parse(reference);
    return Number.isFinite(age) && age >= -5000 && age <= 90000 ? release.state : "UNKNOWN";
  };

  const badge = (text, color) => node("span", text, "badge badge-light-" + color);

  const progressTitle = node("h3", App.t("frontend.admin_updates.deployment_status"), "fw-bold mb-4");
  const progressEmpty = node("div", App.t("frontend.admin_updates.no_update_job_has_run_yet"), "text-muted");
  const progressJob = node("div", "", "d-none");
  progressJob.dataset.updateProgress = "";
  const progressTop = node("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3");
  const progressName = node("div", "", "fw-bold text-gray-900");
  const progressBadge = badge("", "primary");
  progressTop.append(progressName, progressBadge);
  const progressWrap = node("div", "", "progress h-8px mt-4");
  const progressBar = node("div", "", "progress-bar bg-primary");
  progressWrap.append(progressBar);
  const progressMessage = node("div", "", "text-muted fs-7 mt-2");
  const progressStarted = node("div", "", "text-muted fs-8 mt-1 text-break");
  const progressDetails = document.createElement("details");
  progressDetails.className = "mt-4 d-none";
  const progressSummary = document.createElement("summary");
  progressSummary.className = "fw-semibold cursor-pointer";
  progressSummary.textContent = App.t("frontend.admin_updates.view_deployment_log");
  const progressLog = node("pre", "", "bg-light rounded p-4 mt-3 fs-8 overflow-auto");
  progressLog.style.maxHeight = "320px";
  progressDetails.append(progressSummary, progressLog);
  progressJob.append(progressTop, progressWrap, progressMessage, progressStarted, progressDetails);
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
  let versionsPager;
  const versionsWrap = node("div", "", "table-responsive");
  const versionsTable = document.createElement("table");
  versionsTable.className = "table table-row-bordered align-middle gy-3";
  versionsTable.style.tableLayout = "fixed";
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
    heading.style.width = index === 2 ? "40%" : [0, 4].includes(index) ? "20%" : "10%";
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

  const updateControls = () => {
    const ok = state.available !== false;
    unavailable.classList.toggle("d-none", ok);
    unavailable.textContent = ok
      ? ""
      : App.t("frontend.admin_updates.the_internal_updater_is_not_configured_or_cannot_reach_the_host");
    checkButton.disabled = !canWrite || actionBusy || !ok || isRunning(state);
    const releaseState = displayedScope(state.release);
    const blockedReason = !canWrite
      ? "updates.write"
      : actionBusy
        ? "frontend.admin_updates.waiting"
        : !ok
          ? "frontend.admin_updates.the_internal_updater_is_not_configured_or_cannot_reach_the_host"
          : releaseState !== "UPDATE_AVAILABLE"
            ? "update_management.release_scope." + releaseState
            : state.ci?.verified !== true || !!productionSnapshot?.transportError || !!productionSnapshot?.error
              ? "frontend.admin_updates.target_ci_not_verified"
              : isRunning(state) || productionSnapshot?.runs?.some(productionActive) === true
                ? "update_management.labels.already_running"
                : "";
    deployButton.disabled = Boolean(blockedReason);
    deployBlockReason.textContent = blockedReason
      ? blockedReason === "updates.write"
        ? App.t("frontend.admin_updates.deploy_permission_required")
        : App.t(blockedReason)
      : "";
    deployBlockReason.classList.toggle("d-none", releaseState !== "UPDATE_AVAILABLE" || !blockedReason);
    for (const button of versionsRows.querySelectorAll("[data-rollback]")) {
      button.disabled =
        !canWrite || actionBusy || isRunning(state) || productionSnapshot?.runs?.some(productionActive) === true;
    }
  };

  const patchSummary = data => {
    clearTimeout(scopeExpiry);
    const release = data.release;
    const analysis = release?.analysis;
    const runtime = release?.runtime;
    const displayed = displayedScope(release);
    const putSha = (key, value, extra) => {
      const ref = summaryRefs[key];
      ref.value.textContent = short(value);
      ref.value.title = value || "";
      ref.sub.textContent = extra || "";
    };
    putSha("runtime", runtime?.deployedSha, data.current?.sha === runtime?.deployedSha ? data.current?.version : "");
    putSha("remote", release?.remoteSha, date(release?.remoteObservedAt));
    putSha("evaluated", release?.evaluatedSha);
    summaryRefs.verified.value.textContent = date(runtime?.verifiedAt);
    scopeState.textContent = scopeText(displayed);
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
    row("ci", data.ci?.verified === true ? scopeText("ci_verified") : scopeText("ci_pending"));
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
    if (displayed !== "UNKNOWN") {
      const observed = Date.parse(runtime?.verifiedAt || release?.remoteObservedAt || release?.checkedAt);
      scopeExpiry = setTimeout(
        () => {
          if (!active()) return;
          scopeState.textContent = scopeText("UNKNOWN");
          updateControls();
        },
        Math.max(0, observed + 90001 - Date.now())
      );
    }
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
      if (
        !(await App.confirm(
          App.t("frontend.admin_updates.roll_back_source_to_a_data_backup_will_be_created_first_and_servi", {
            value: short(item.sha)
          })
        ))
      )
        return;
      if (!active() || !(await App.ensureRecentAuth()) || !active()) return;
      const response = await request("/rollback", { method: "POST", body: { commit: item.sha, confirm: "ROLLBACK" } });
      const result = response?.data || response;
      if (result?.started === false && result.reason === "already_on_target") {
        toast(App.t("frontend.admin_updates.rollback_already_running", { sha: short(item.sha) }));
      } else toast(App.t("frontend.admin_updates.rollback_started"));
    } catch (error) {
      toast(error.message || App.t("frontend.admin_updates.rollback_failed"), true);
    } finally {
      actionBusy = false;
      if (active()) updateControls();
    }
  };

  const patchVersions = (items, currentSha) => {
    const values = (Array.isArray(items) ? items : []).map(item => ({ ...item, current: item.sha === currentSha }));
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
              !canWrite || actionBusy || isRunning(state) || productionSnapshot?.runs?.some(productionActive) === true;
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
      progressLog.textContent = "";
      updateControls();
      return;
    }

    const changedJob = currentJobId !== job.id;
    currentJobId = job.id || null;
    if (changedJob) progressLog.textContent = "";

    progressEmpty.classList.add("d-none");
    progressJob.classList.remove("d-none");
    const rollback = job.action === "rollback";
    const unverified = rollback && job.status === "success" && (!job.target || job.runtimeSha !== job.target);
    const color = unverified
      ? "warning"
      : job.status === "success"
        ? "success"
        : job.status === "failed"
          ? "danger"
          : "primary";
    progressName.textContent =
      (job.action === "rollback" ? App.t("frontend.admin_updates.rollback") : App.t("frontend.admin_updates.deploy")) +
      " · " +
      short(job.target);
    progressBadge.className = "badge badge-light-" + color;
    progressBadge.textContent = unverified
      ? App.t("frontend.admin_updates.rollback_runtime_unverified")
      : job.status === "success"
        ? App.t("frontend.admin_updates.success")
        : job.status === "failed"
          ? App.t("frontend.admin_updates.failed")
          : App.t("frontend.admin_updates.running");

    const percent = Math.min(100, Math.max(0, Number(job.progress) || 0));
    progressBar.className = "progress-bar bg-" + color;
    progressBar.style.width = percent + "%";
    const rollbackMessages = new Map([
      ["creating_backup", App.t("frontend.admin_updates.rollback_creating_backup")],
      ["backup_completed", App.t("frontend.admin_updates.rollback_backup_ready")],
      ["rolling_back", App.t("frontend.admin_updates.rollback_applying")],
      ["rollback_runtime_unknown", App.t("frontend.admin_updates.rollback_runtime_unknown")],
      ["rollback_runtime_mismatch", App.t("frontend.admin_updates.rollback_runtime_mismatch")],
      ["completed", App.t("frontend.admin_updates.rollback_runtime_verified")]
    ]);
    progressMessage.textContent =
      (unverified
        ? App.t("frontend.admin_updates.rollback_runtime_unverified")
        : rollback
          ? rollbackMessages.get(job.message) ||
            (job.status === "failed" ? App.t("frontend.admin_updates.rollback_failed") : "")
          : job.message || "") +
      " · " +
      percent +
      "%";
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
    const wasAtBottom = progressLog.scrollHeight - progressLog.scrollTop - progressLog.clientHeight < 24;
    if (patch.mode === "append") progressLog.textContent += String(patch.text || "");
    else progressLog.textContent = String(patch.text || "");
    progressDetails.classList.toggle("d-none", !progressLog.textContent);
    if (progressDetails.open && wasAtBottom) progressLog.scrollTop = progressLog.scrollHeight;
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
    const { fullCi, state: ignoredState, history: ignoredHistory, ...meta } = data;
    metaVersion = ++liveVersion;
    state = { ...state, ...meta };
    patchSummary(state);
    patchChanges(state.changes);
    patchVersions(state.versions, state.current?.sha);
    patchCi(fullCi);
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
    if (data.production) renderProduction(data.production);
    updateControls();
  };

  checkButton.addEventListener("click", async () => {
    if (!active() || !canWrite || actionBusy) return;
    actionBusy = true;
    checkButton.disabled = true;
    try {
      const version = liveVersion;
      const response = await request("/check", { method: "POST", body: {} });
      applyMeta(response?.data || response, version);
      toast(App.t("frontend.admin_updates.update_check_completed"));
    } catch (error) {
      toast(error.message || App.t("frontend.admin_updates.update_check_failed"), true);
    } finally {
      actionBusy = false;
      if (active()) updateControls();
    }
  });

  deployButton.addEventListener("click", async () => {
    const sha = state.latest?.sha;
    if (!active() || !canWrite || actionBusy || deployButton.disabled || !/^[a-f0-9]{40}$/.test(sha || "")) return;
    actionBusy = true;
    updateControls();
    try {
      if (!(await App.confirm(App.t("update_management.confirm_deploy", { sha: short(sha) }))) || !active()) return;
      if (!(await App.ensureRecentAuth()) || !active()) return;
      const response = await request("/deploy", { method: "POST", body: { confirm: "DEPLOY", sha } });
      const result = response?.data || response;
      if (result.job) {
        const runs = (productionSnapshot?.runs || []).filter(run =>
          result.job.runId ? run.runId !== result.job.runId : run.correlation !== result.job.correlation
        );
        renderProduction({ ...productionSnapshot, runs: [result.job, ...runs] });
      }
      toast(productionLabel(result.started ? "requested" : result.reason || "up_to_date"));
    } catch (error) {
      toast(error.message || App.t("frontend.admin_updates.unable_to_start_deployment"), true);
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

  if (canSetup) void readApp();

  const onAppConfiguration = data => {
    if (!canSetup || !active() || data.revision === appSnapshot?.revision) return;
    if (appDirty) appInfo.textContent = appText("remote_changed");
    else void readApp();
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
  const onConnect = () => {
    subscribe();
    void readSetup(true);
  };
  const onDisconnect = () => {
    watchGeneration++;
    if (active()) patchCiProgress(state.fullCi);
    planSetupRead();
  };
  const onSetupVisibility = () => {
    if (document.hidden) {
      setupReadAgain = false;
      setupRead?.abort();
      clearTimeout(coordinatorTimer);
    } else {
      void readSetup(true);
      void loadCoordinator();
    }
    updateSetupControls();
    planSetupRead();
  };

  socket?.on("connect", onConnect);
  socket?.on("disconnect", onDisconnect);
  socket?.on("system:updates:meta", onMeta);
  socket?.on("system:updates:production", renderProduction);
  socket?.on("system:updates:setup", renderSetup);
  socket?.on("system:updates:github-app", onAppConfiguration);
  socket?.on("system:updates:state", onState);
  socket?.on("system:updates:log", onLog);
  socket?.on("system:updates:history", onHistory);
  document.addEventListener("visibilitychange", onSetupVisibility);

  const status = node("div", "", "mb-4 text-muted");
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
  updateSetupControls();
  ciRun.disabled = !canWrite;
  void load();
  void readSetup();
  subscribe();

  return () => {
    disposed = true;
    appPem.value = appFile.value = "";
    versionsPager?.destroy();
    registryPager?.destroy();
    clearTimeout(registrySearchTimer);
    watchGeneration++;
    for (const controller of reads) controller.abort();
    reads.clear();
    setupRead?.abort();
    clearTimeout(setupTimer);
    clearTimeout(setupFreshTimer);
    clearTimeout(scopeExpiry);
    scopePager?.destroy();
    scopeDialog.close();
    document.removeEventListener("visibilitychange", onSetupVisibility);
    clearTimeout(coordinatorTimer);
    socket?.emit("system:updates-watch", false);
    socket?.off("connect", onConnect);
    socket?.off("disconnect", onDisconnect);
    socket?.off("system:updates:meta", onMeta);
    socket?.off("system:updates:production", renderProduction);
    socket?.off("system:updates:setup", renderSetup);
    socket?.off("system:updates:github-app", onAppConfiguration);
    socket?.off("system:updates:state", onState);
    socket?.off("system:updates:log", onLog);
    socket?.off("system:updates:history", onHistory);
  };
};
