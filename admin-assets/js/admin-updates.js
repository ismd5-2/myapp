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
  const productionRuns = node("div");
  const evidenceStatus = node("div", "", "mb-4");
  const productionNotice = node("div", "", "text-danger mb-3");
  productionNotice.setAttribute("role", "status");
  evidenceStatus.setAttribute("role", "status");
  productionBody.append(
    node("h3", productionLabel("deploy_production"), "fw-bold"),
    productionNotice,
    productionRuns,
    evidenceStatus
  );
  const setupStatus = node("div", "", "text-muted mb-3");
  setupStatus.setAttribute("role", "status");
  const setupDetails = node("div", "", "mb-3");
  const setupRepository = node("input", "", "form-control form-control-sm");
  setupRepository.type = "text";
  setupRepository.id = "production-update-repository";
  setupRepository.maxLength = 140;
  setupRepository.value = "";
  let repositoryEdited = false;
  setupRepository.addEventListener("input", () => {
    repositoryEdited = true;
  });
  const setupLabel = node("label", productionLabel("repository"), "form-label");
  setupLabel.htmlFor = setupRepository.id;
  const setupStage = node("button", productionLabel("setup_repository"), "btn btn-sm btn-light-primary");
  const setupActivate = node("button", productionLabel("activate_profile"), "btn btn-sm btn-primary");
  setupStage.type = setupActivate.type = "button";
  const setupButtons = node("div", "", "d-flex flex-wrap gap-2 mt-3");
  setupButtons.append(setupStage, setupActivate);
  setupButtons.classList.toggle("d-none", !canSetup);
  setupRepository.readOnly = !canSetup;
  productionBody.append(setupLabel, setupRepository, setupButtons, setupStatus, setupDetails);
  productionCard.append(productionBody);
  let setupBusy = false;

  const productionActive = run =>
    ["queued", "in_progress", "waiting", "pending", "requested", "requested_unconfirmed"].includes(run?.status);
  const productionStatusLabel = run => {
    const status = run.outcome || run.conclusion || run.status || "pending";
    const key = `update_management.labels.${status}`;
    const label = productionLabel(status);
    return label === key ? String(status).replaceAll("_", " ") : label;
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
      const row = node(
        "summary",
        [
          productionStatusLabel(run),
          productionLabel(run.source || "github"),
          short(run.sha),
          date(run.startedAt),
          elapsed
        ]
          .filter(Boolean)
          .join(" · "),
        "fw-semibold text-break cursor-pointer"
      );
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
      if (run.error) content.append(node("div", operationError(run.error), "text-danger"));
      if (run.jobsError) content.append(node("div", operationError(run.jobsError), "text-danger"));
      if (run.host?.phase) {
        const label = `update_management.steps.${run.host.phase}`;
        const phase = App.t(label);
        content.append(node("div", phase === label ? run.host.phase : phase, "text-muted text-break"));
      }
      if (/^[a-zA-Z0-9_.:-]{1,120}$/.test(run.host?.reason || ""))
        content.append(node("div", productionLabel("host_error") + " · " + run.host.reason, "text-danger text-break"));
      for (const step of run.steps || []) {
        const result = step.conclusion || step.status || "pending";
        const style = ["failure", "timed_out", "startup_failure"].includes(result) ? "text-danger" : "text-muted";
        content.append(
          node(
            "div",
            [step.name, productionStatusLabel(step), duration(step.startedAt, step.finishedAt)]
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
    const setup = data.setup || {};
    if (setup.repository && !repositoryEdited && document.activeElement !== setupRepository)
      setupRepository.value = setup.repository;
    setupStage.disabled = setupBusy || !canSetup || !setup.appConfigured;
    setupActivate.disabled = setupBusy || !canSetup || setup.check?.conclusion !== "success";
    setupStatus.textContent = setup.appConfigured
      ? [
          setup.activeProfile || productionLabel("legacy_credentials"),
          setup.candidate && setup.status === "checking" ? productionLabel("checking_profile") : ""
        ]
          .filter(Boolean)
          .join(" · ")
      : productionLabel("github_app_required");
    setupDetails.replaceChildren();
    const setupError = setup.setupError || setup.checkError || setup.check?.jobsError;
    if (setupError) setupDetails.append(node("div", operationError(setupError), "text-danger"));
    if (setup.serverKeyFingerprint) {
      setupDetails.append(node("div", "SERVER_SSH_KEY · " + setup.serverKeyFingerprint, "text-muted text-break"));
    }
    if (setup.deployKeyFingerprint) {
      setupDetails.append(
        node("div", productionLabel("deploy_key") + " · " + setup.deployKeyFingerprint, "text-muted text-break")
      );
    }
    if (setup.check) {
      const row = node("div", productionStatusLabel(setup.check), "fw-semibold");
      const link = githubRunLink(setup.check);
      if (link) row.append(link);
      setupDetails.append(row);
      for (const step of setup.check.steps || []) {
        setupDetails.append(node("div", step.name + " · " + productionStatusLabel(step), "text-break"));
      }
    }
    // Production settings and CI status can arrive in either order.
    patchCi(state.fullCi);
    updateControls();
  };
  const submitSetup = async action => {
    if (!canSetup || setupBusy || !active()) return;
    const repository = setupRepository.value.trim();
    setupBusy = true;
    setupStage.disabled = setupActivate.disabled = true;
    try {
      if (
        !(await App.confirm(productionLabel(action === "stage" ? "confirm_setup" : "confirm_activate"))) ||
        !active() ||
        !(await App.ensureRecentAuth()) ||
        !active()
      )
        return;
      const response = await request("/setup", {
        method: "POST",
        body: { repository, action, confirm: "PRODUCTION_SETUP" }
      });
      const setup = response?.data || response;
      repositoryEdited = false;
      renderProduction({ ...productionSnapshot, setup });
      toast(productionLabel(action === "stage" ? "checking_profile" : "profile_activated"));
    } catch (error) {
      toast(error.message, true);
      setupStatus.textContent = error.message;
      return;
    } finally {
      setupBusy = false;
      setupStage.disabled = !productionSnapshot?.setup?.appConfigured;
      setupActivate.disabled = productionSnapshot?.setup?.check?.conclusion !== "success";
    }
  };
  setupStage.addEventListener("click", () => submitSetup("stage"));
  setupActivate.addEventListener("click", () => submitSetup("activate"));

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
  const economyTitle = node("h3", vi ? "Trung tâm tối ưu CI" : "CI Economy Center", "fs-4 fw-bold");
  const economyHint = node(
    "p",
    vi
      ? "Số phút quan sát từ job, không phải số phút tính phí hay hạn mức tháng. Không tự động bỏ kiểm thử bắt buộc."
      : "Observed job minutes, not billed minutes or monthly usage. Mandatory tests are never bypassed.",
    "text-muted"
  );
  const economyControls = node("div", "", "d-flex flex-wrap gap-2 align-items-center mb-3");
  const budget = node("input", "", "form-control form-control-sm w-auto");
  budget.type = "number";
  budget.min = "0";
  budget.max = "999999";
  budget.placeholder = vi ? "Ngưỡng phút tham chiếu" : "Reference minute budget";
  budget.setAttribute("aria-label", budget.placeholder);
  const costRefresh = node(
    "button",
    vi ? "Đo mẫu CI gần đây" : "Measure recent CI sample",
    "btn btn-sm btn-light-primary"
  );
  costRefresh.type = "button";
  const costResult = node("div", "", "mb-4");
  costResult.setAttribute("aria-live", "polite");
  const coordinator = node("div", "", "border rounded p-3 mb-4");
  const coordinatorRefresh = node(
    "button",
    vi ? "Đọc trạng thái điều phối" : "Read coordinator status",
    "btn btn-sm btn-light-primary mb-2"
  );
  coordinatorRefresh.type = "button";
  const coordinatorResult = node("div", vi ? "Chưa đọc snapshot VPS3." : "VPS3 snapshot not loaded.");
  coordinatorResult.setAttribute("aria-live", "polite");
  coordinatorResult.dataset.ciCoordinatorStatus = "";
  coordinator.append(
    node("h4", vi ? "Điều phối CI cách ly" : "Isolated CI coordinator", "fs-5 fw-bold"),
    coordinatorRefresh,
    coordinatorResult
  );
  coordinatorRefresh.addEventListener("click", async () => {
    coordinatorRefresh.disabled = true;
    coordinatorResult.textContent = vi ? "Đang đọc…" : "Reading…";
    try {
      const response = await request("/ci/coordinator");
      if (!active()) return;
      const d = response?.data || response;
      if (!d.available) {
        const messages = {
          stale: vi ? "Snapshot điều phối đã hết hạn." : "Coordinator snapshot expired.",
          disabled: vi ? "Theo dõi điều phối CI đang tắt." : "CI coordinator monitoring is disabled."
        };
        coordinatorResult.textContent = Object.hasOwn(messages, d.reason)
          ? messages[d.reason]
          : vi
            ? "Không có snapshot điều phối đáng tin cậy."
            : "No trusted coordinator snapshot is available.";
        return;
      }
      const unknown = vi ? "Chưa biết" : "Unknown";
      const fmt = n => (n == null ? unknown : String(n));
      coordinatorResult.replaceChildren(
        node("div", (vi ? "Snapshot: " : "Snapshot: ") + date(new Date(d.observedAt * 1000).toISOString())),
        node("div", "KVM: " + (d.vm ? d.vm.state + " / " + (d.vm.role || "—") : unknown)),
        node(
          "div",
          "Receiver: " +
            d.receiver +
            " · Scheduler: " +
            d.schedulerHealth +
            " · Spool: " +
            fmt(d.scheduler?.remaining) +
            " · Quarantine: " +
            fmt(d.scheduler?.quarantined)
        ),
        node(
          "div",
          "Receipts: " +
            fmt(d.receipts?.total) +
            " · Pending: " +
            fmt(d.receipts?.pending) +
            " · Running: " +
            fmt(d.receipts?.running)
        ),
        node(
          "div",
          (vi ? "Hàng đợi: " : "Queue: ") +
            d.queue.length +
            " · " +
            (vi ? "Phương án phục hồi gần đây: " : "Recent recovery plans: ") +
            fmt(d.recovery?.length)
        ),
        node(
          "div",
          vi
            ? "Chỉ quan sát, không cấp quyền merge/deploy; không phải số phút tính phí."
            : "Observation only; no merge/deploy authority or billing evidence.",
          "text-muted"
        )
      );
      for (const e of d.queue)
        coordinatorResult.append(
          node(
            "div",
            e.role +
              " · PR #" +
              e.pr +
              " · " +
              e.run +
              "/" +
              e.attempt +
              " · " +
              e.phase +
              (d.observedAt - e.lastObservedAt > 300 ? (vi ? " (quan sát cũ)" : " (old observation)") : ""),
            "text-break"
          )
        );
      for (const e of d.recovery || [])
        coordinatorResult.append(
          node(
            "div",
            e.role +
              " · PR #" +
              e.pr +
              " · " +
              e.run +
              "/" +
              e.attempt +
              " · " +
              e.category +
              " · " +
              (vi ? "Đề xuất" : "Recommendation"),
            "text-break text-muted"
          )
        );
    } catch {
      if (active())
        coordinatorResult.textContent = vi ? "Không đọc được trạng thái điều phối." : "Coordinator status unavailable.";
    } finally {
      if (active()) coordinatorRefresh.disabled = false;
    }
  });
  const modeInfo = node("div", "", "text-muted mb-4");
  modeInfo.append(
    node(
      "div",
      vi ? "Economy: kiểm thử theo phạm vi + mọi gate bắt buộc." : "Economy: targeted checks + all mandatory gates."
    ),
    node(
      "div",
      vi ? "Standard: nhãn ci-standard, thêm toàn bộ Unit Test." : "Standard: ci-standard label, adds all unit tests."
    ),
    node(
      "div",
      vi
        ? "Full: nhãn full-ci-required và chạy Full CI đúng SHA; dùng nút Full CI hiện có cho bản main."
        : "Full: full-ci-required label and exact-SHA Full CI; use existing Full CI action for main."
    )
  );
  const registryHeading = node("h4", vi ? "Danh mục kiểm thử" : "Test Registry", "fs-5 fw-bold");
  const registryControls = node("div", "", "d-flex flex-wrap gap-2 mb-3");
  const priorityFilter = node("select", "", "form-select form-select-sm w-auto");
  priorityFilter.setAttribute("aria-label", vi ? "Ưu tiên" : "Priority");
  for (const value of ["", "P0", "P1", "P2"]) {
    const option = node("option", value || (vi ? "Tất cả" : "All"));
    option.value = value;
    priorityFilter.append(option);
  }
  const registryQuery = node("input", "", "form-control form-control-sm w-auto");
  registryQuery.maxLength = 100;
  registryQuery.placeholder = vi ? "Tìm file test" : "Find test file";
  registryQuery.setAttribute("aria-label", registryQuery.placeholder);
  const registrySearch = node("button", vi ? "Tìm" : "Search", "btn btn-sm btn-light-primary");
  const registryPrev = node("button", vi ? "Trang trước" : "Previous", "btn btn-sm btn-light");
  const registryNext = node("button", vi ? "Trang sau" : "Next", "btn btn-sm btn-light");
  for (const btn of [registrySearch, registryPrev, registryNext]) btn.type = "button";
  const registryResult = node("div", "", "table-responsive");
  const registryMeta = node("div", "", "text-muted mb-2");
  registryMeta.setAttribute("aria-live", "polite");
  let registryPage = 1,
    registryGeneration = 0;
  async function loadRegistry(page = 1) {
    const generation = ++registryGeneration;
    registrySearch.disabled = registryPrev.disabled = registryNext.disabled = true;
    try {
      const params = new URLSearchParams({
        priority: priorityFilter.value,
        query: registryQuery.value,
        page: String(page)
      });
      const response = await request("/ci/registry?" + params);
      if (!active() || generation !== registryGeneration) return;
      const data = response?.data || response;
      registryPage = data.page;
      registryMeta.textContent =
        (vi ? "Số file: " : "Files: ") +
        data.matched +
        "/" +
        data.total +
        " · P0 " +
        data.counts.P0 +
        " · P1 " +
        data.counts.P1 +
        " · P2 " +
        data.counts.P2 +
        (vi ? " · Phân loại tham khảo, không thay đổi gate." : " · Advisory classification only.");
      const table = node("table", "", "table table-sm align-middle");
      const body = node("tbody");
      for (const entry of data.entries || []) {
        const tr = node("tr");
        tr.append(
          node("td", entry.priority, "fw-bold"),
          node("td", entry.file, "text-break"),
          node("td", (entry.suites || []).join(", ") || "—", "text-break text-muted")
        );
        body.append(tr);
      }
      table.append(body);
      registryResult.replaceChildren(table);
      registryPrev.disabled = page <= 1;
      registryNext.disabled = page * data.pageSize >= data.matched;
    } catch {
      if (active() && generation === registryGeneration)
        registryMeta.textContent = vi ? "Không tải được danh mục." : "Registry unavailable.";
    } finally {
      if (active() && generation === registryGeneration) registrySearch.disabled = false;
    }
  }
  registrySearch.addEventListener("click", () => loadRegistry(1));
  priorityFilter.addEventListener("change", () => loadRegistry(1));
  registryPrev.addEventListener("click", () => loadRegistry(Math.max(1, registryPage - 1)));
  registryNext.addEventListener("click", () => loadRegistry(registryPage + 1));
  costRefresh.addEventListener("click", async () => {
    if (!budget.checkValidity()) return budget.reportValidity();
    costRefresh.disabled = true;
    costResult.textContent = vi ? "Đang đọc dữ liệu…" : "Reading data…";
    try {
      const response = await request("/ci/cost?budget=" + encodeURIComponent(budget.value || "0"));
      if (!active()) return;
      const data = response?.data || response;
      const fmt = value => Number(value || 0).toFixed(2);
      costResult.replaceChildren(
        node(
          "div",
          (vi ? "GitHub-hosted (ước tính): " : "GitHub-hosted (observed): ") + fmt(data.hostedMinutes) + " min",
          "fs-5 fw-bold"
        ),
        node(
          "div",
          "Self-hosted: " + fmt(data.selfHostedMinutes) + " min · Unknown: " + fmt(data.unknownMinutes) + " min"
        ),
        node(
          "div",
          (vi ? "Mẫu / lỗi / thiếu dữ liệu: " : "Sample / failures / unmeasured: ") +
            data.sampleRuns +
            " / " +
            data.failed +
            " / " +
            data.unmeasured
        ),
        node("div", (vi ? "Thời điểm: " : "Checked: ") + date(data.checkedAt), "text-muted")
      );
      if (data.month?.available) {
        costResult.append(
          node(
            "div",
            (vi ? "Tháng UTC — phút hosted đã ghi nhận: " : "UTC month — observed hosted minutes: ") +
              fmt(data.month.hostedMinutes) +
              " · " +
              data.month.observedAttempts +
              (vi ? " lượt đã đo (không đầy đủ)" : " observed attempts (incomplete)"),
            "fw-semibold mt-2"
          )
        );
        if (data.month.nearReferenceBudget)
          costResult.append(
            node(
              "div",
              vi
                ? "Số phút đã ghi nhận gần ngưỡng tham chiếu tháng."
                : "Recorded minutes are near the monthly reference budget.",
              "text-warning fw-semibold"
            )
          );
      } else
        costResult.append(
          node("div", vi ? "Chưa có thống kê tháng lưu trữ." : "Persistent month metrics unavailable.", "text-muted")
        );
      costResult.append(
        node(
          "div",
          data.automaticSampling
            ? vi
              ? "Thu mẫu tự động: bật (tối đa một attempt mỗi 5 phút)."
              : "Automatic sampling: enabled (one attempt per five minutes at most)."
            : vi
              ? "Thu mẫu tự động: tắt; chỉ ghi nhận khi đo thủ công."
              : "Automatic sampling: disabled; measurements are recorded on request.",
          "text-muted"
        )
      );
      const messages = {
        sample_hosted_minutes_near_budget: vi
          ? "Mẫu đã gần ngưỡng phút tham chiếu."
          : "Sample is near the reference minute budget.",
        high_sample_failure_rate: vi ? "Tỷ lệ lỗi cao trong mẫu." : "High failure rate in sample.",
        long_hosted_job: vi ? "Có job hosted kéo dài hơn 15 phút." : "A hosted job exceeds 15 minutes."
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
      if (active())
        costResult.textContent = vi
          ? "Không đọc được dữ liệu CI; kiểm tra kết nối GitHub/host."
          : "CI data unavailable; check GitHub/host connection.";
    } finally {
      if (active()) costRefresh.disabled = false;
    }
  });
  economyControls.append(budget, costRefresh);
  registryControls.append(priorityFilter, registryQuery, registrySearch, registryPrev, registryNext);
  economyBody.append(
    economyTitle,
    economyHint,
    economyControls,
    costResult,
    coordinator,
    modeInfo,
    registryHeading,
    registryControls,
    registryMeta,
    registryResult
  );
  economyCard.append(economyBody);

  panel.replaceChildren(
    header,
    unavailable,
    summary,
    productionCard,
    ciCard,
    economyCard,
    progressCard,
    changesCard,
    versionsCard,
    historyCard
  );

  loadRegistry(1);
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

  summary.append(
    makeSummaryCard("current", App.t("frontend.admin_updates.current_version")),
    makeSummaryCard("latest", App.t("frontend.admin_updates.latest_version")),
    makeSummaryCard("behind", App.t("frontend.admin_updates.commits_behind")),
    makeSummaryCard("checked", App.t("frontend.admin_updates.last_checked"))
  );

  const badge = (text, color) => node("span", text, "badge badge-light-" + color);

  const progressTitle = node("h3", App.t("frontend.admin_updates.deployment_status"), "fw-bold mb-4");
  const progressEmpty = node("div", App.t("frontend.admin_updates.no_update_job_has_run_yet"), "text-muted");
  const progressJob = node("div", "", "d-none");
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
  const changesList = node("div", "", "d-flex flex-column gap-3");
  const changesEmpty = node("div", App.t("frontend.admin_updates.no_new_commits"), "text-muted d-none");
  changesBody.append(changesTitle, changesEmpty, changesList);

  versionsBody.append(
    node("h3", App.t("frontend.admin_updates.recent_versions"), "fw-bold mb-1"),
    node(
      "div",
      App.t("frontend.admin_updates.only_recent_commits_from_the_main_branch_can_be_rolled_back"),
      "text-muted fs-7 mb-4"
    )
  );
  const versionsEmpty = node("div", App.t("frontend.admin_updates.no_version_data"), "text-muted d-none");
  const versionsWrap = node("div", "", "table-responsive");
  const versionsTable = document.createElement("table");
  versionsTable.className = "table table-row-bordered align-middle gy-3";
  const versionsHead = document.createElement("thead");
  const versionsHeadRow = document.createElement("tr");
  for (const label of [
    App.t("frontend.admin_updates.version"),
    "Commit",
    App.t("frontend.admin_updates.subject"),
    App.t("login_security.time"),
    ""
  ])
    versionsHeadRow.append(node("th", label, "fw-bold text-muted"));
  versionsHead.append(versionsHeadRow);
  const versionsRows = document.createElement("tbody");
  versionsTable.append(versionsHead, versionsRows);
  versionsWrap.append(versionsTable);
  versionsBody.append(versionsEmpty, versionsWrap);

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
    const blockedReason = !canWrite
      ? "updates.write"
      : actionBusy
        ? "frontend.admin_updates.waiting"
        : !ok
          ? "frontend.admin_updates.the_internal_updater_is_not_configured_or_cannot_reach_the_host"
          : !state.updateAvailable
            ? "frontend.admin_updates.up_to_date"
            : state.ci?.verified === false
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
    deployBlockReason.classList.toggle("d-none", !state.updateAvailable || !blockedReason);
    deployButton.classList.toggle("d-none", !state.updateAvailable);
    for (const button of versionsRows.querySelectorAll("[data-rollback]")) {
      button.disabled =
        !canWrite || actionBusy || isRunning(state) || productionSnapshot?.runs?.some(productionActive) === true;
    }
  };

  const patchSummary = data => {
    const current = data.current || {};
    const latest = data.latest || {};
    const runtime = panel.closest("[data-admin-root]")?.dataset.release;
    summaryRefs.current.value.textContent = current.version || data.packageVersion || "—";
    summaryRefs.current.sub.textContent = short(/^[a-f0-9]{12}$/i.test(runtime || "") ? runtime : current.sha);
    summaryRefs.latest.value.textContent = latest.version || "—";
    summaryRefs.latest.sub.textContent = short(latest.sha);
    summaryRefs.behind.value.textContent = String(data.behind || 0);
    summaryRefs.behind.sub.textContent = data.updateAvailable
      ? App.t("frontend.admin_updates.update_available")
      : App.t("frontend.admin_updates.up_to_date");
    summaryRefs.checked.value.textContent = date(data.checkedAt);
    summaryRefs.checked.sub.textContent = "";
  };

  const patchChanges = items => {
    changesList.replaceChildren();
    const values = Array.isArray(items) ? items : [];
    changesEmpty.classList.toggle("d-none", values.length > 0);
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
      await request("/rollback", { method: "POST", body: { commit: item.sha, confirm: "ROLLBACK" } });
      toast(App.t("frontend.admin_updates.rollback_started"));
    } catch (error) {
      toast(error.message || App.t("frontend.admin_updates.rollback_failed"), true);
    } finally {
      actionBusy = false;
      if (active()) updateControls();
    }
  };

  const patchVersions = (items, currentSha) => {
    versionsRows.replaceChildren();
    const values = Array.isArray(items) ? items : [];
    versionsEmpty.classList.toggle("d-none", values.length > 0);
    versionsWrap.classList.toggle("d-none", values.length === 0);

    for (const item of values) {
      const tr = document.createElement("tr");
      tr.append(
        node("td", item.version || "—", "fw-semibold"),
        node("td", short(item.sha), "font-monospace fs-8"),
        node("td", item.subject || "—"),
        node("td", date(item.date), "text-muted fs-8")
      );
      const action = document.createElement("td");
      if (item.sha === currentSha) {
        action.append(badge(App.t("frontend.admin_updates.current"), "success"));
      } else {
        const button = node("button", App.t("frontend.admin_updates.rollback"), "btn btn-sm btn-light-warning");
        button.type = "button";
        button.dataset.rollback = item.sha;
        button.disabled =
          !canWrite || actionBusy || isRunning(state) || productionSnapshot?.runs?.some(productionActive) === true;
        button.addEventListener("click", () => rollback(item));
        action.append(button);
      }
      tr.append(action);
      versionsRows.append(tr);
    }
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
    const color = job.status === "success" ? "success" : job.status === "failed" ? "danger" : "primary";
    progressName.textContent =
      (job.action === "rollback" ? App.t("frontend.admin_updates.rollback") : App.t("frontend.admin_updates.deploy")) +
      " · " +
      short(job.target);
    progressBadge.className = "badge badge-light-" + color;
    progressBadge.textContent =
      job.status === "success"
        ? App.t("frontend.admin_updates.success")
        : job.status === "failed"
          ? App.t("frontend.admin_updates.failed")
          : App.t("frontend.admin_updates.running");

    const percent = Math.min(100, Math.max(0, Number(job.progress) || 0));
    progressBar.className = "progress-bar bg-" + color;
    progressBar.style.width = percent + "%";
    progressMessage.textContent = (job.message || "") + " · " + percent + "%";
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
    if (!active() || !canWrite || actionBusy || !/^[a-f0-9]{40}$/.test(sha || "")) return;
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
  const onConnect = () => subscribe();
  const onDisconnect = () => {
    watchGeneration++;
    if (active()) patchCiProgress(state.fullCi);
  };

  socket?.on("connect", onConnect);
  socket?.on("disconnect", onDisconnect);
  socket?.on("system:updates:meta", onMeta);
  socket?.on("system:updates:production", renderProduction);
  socket?.on("system:updates:state", onState);
  socket?.on("system:updates:log", onLog);
  socket?.on("system:updates:history", onHistory);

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
  ciRun.disabled = !canWrite;
  void load();
  subscribe();

  return () => {
    disposed = true;
    watchGeneration++;
    for (const controller of reads) controller.abort();
    reads.clear();
    socket?.emit("system:updates-watch", false);
    socket?.off("connect", onConnect);
    socket?.off("disconnect", onDisconnect);
    socket?.off("system:updates:meta", onMeta);
    socket?.off("system:updates:production", renderProduction);
    socket?.off("system:updates:state", onState);
    socket?.off("system:updates:log", onLog);
    socket?.off("system:updates:history", onHistory);
  };
};
