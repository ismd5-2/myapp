"use strict";

/** Full CI controls in Advanced System → GitHub. */
window.renderAdminFullCi = (panel, { vi, canWrite }) => {
  const socket = App.socket;
  const endpoint = "/api/admin/system/updates/ci";
  let disposed = false;
  let current = null;
  let read;
  let liveVersion = 0;
  let watchGeneration = 0;
  const active = () => !disposed && panel.isConnected;
  const toast = (...args) => {
    if (active()) App.toast(...args);
  };

  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const short = value => String(value || "").slice(0, 8) || "—";
  const date = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");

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

  const ciCard = node("div", "", "card border mb-5");
  const ciBody = node("div", "", "card-body");
  const ciButtons = node("div", "", "d-flex flex-wrap gap-2 mt-4");
  const ciRun = node("button", App.t("frontend.admin_updates.run_full_ci"), "btn btn-sm btn-primary");
  const ciRefresh = node("button", App.t("frontend.admin_updates.refresh_ci_status"), "btn btn-sm btn-light-primary");
  const ciRetry = node("button", App.t("frontend.admin_updates.ci_retry_failed"), "btn btn-sm btn-primary");
  ciRun.type = ciRetry.type = ciRefresh.type = "button";
  const retryDescription = node("div", "", "text-muted fs-7 mt-2 text-break");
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
    "Plan Full CI": App.t("frontend.admin_updates.ci_plan"),
    "Full CI / release": App.t("frontend.admin_updates.ci_release_suite"),
    "Full CI / integration": App.t("frontend.admin_updates.ci_integration_suite"),
    "Full CI / browser": App.t("frontend.admin_updates.ci_browser_suite"),
    "Full CI / production-smoke": phaseLabels.browser,
    "Reuse verified result": App.t("frontend.admin_updates.ci_reused"),
    "Execute checks": App.t("frontend.admin_updates.ci_execute"),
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
    for (const job of (data?.jobs || []).slice(0, 12)) {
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
      const aggregate = job.name === "Full regression checks" && data.jobs.some(item => item.name === "Plan Full CI");
      const label = aggregate ? App.t("frontend.admin_updates.ci_result") : ciNames[job.name] || job.name || "";
      const reused = job.steps?.some(step => step.name === "Reuse verified result" && step.conclusion === "success");
      row.title.textContent =
        label +
        (reused
          ? " · " + App.t("frontend.admin_updates.ci_reused")
          : job.conclusion === "success"
            ? " · PASS"
            : job.conclusion === "failure"
              ? " · FAIL"
              : job.conclusion === "skipped"
                ? " · " + App.t("frontend.admin_updates.skipped")
                : "");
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
  ciButtons.append(ciRun, ciRetry, ciRefresh, ciLink);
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
    retryDescription,
    ciButtons
  );
  ciCard.append(ciBody);
  panel.append(ciCard);
  let ciSubmitting = false;
  const patchCi = data => {
    if (!active()) return;
    const previous = current;
    if (
      previous?.sha === data?.sha &&
      previous?.runId &&
      ["queued", "in_progress", "waiting", "pending"].includes(previous.status) &&
      ["requested", "not_run"].includes(data?.status)
    )
      return;
    if (previous?.sha === data?.sha && Date.parse(previous?.checkedAt) > Date.parse(data?.checkedAt)) return;
    current = data || null;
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
    const ciRepository = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(data?.repository || "")
      ? data.repository
      : "";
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
            [ciNames[failure.job] || failure.job, ciNames[failure.step] || failure.step].filter(Boolean).join(" → ") +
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
      !data?.available ||
      ["requested", "queued", "in_progress", "waiting", "pending"].includes(data?.status);
    const retry = retryTarget(data);
    ciRetry.hidden = !canWrite || !retry;
    ciRetry.disabled = ciRun.disabled || !retry;
    ciRun.className = "btn btn-sm " + (ciRetry.hidden ? "btn-primary" : "btn-light");
    retryDescription.textContent =
      !ciRetry.hidden && data.previousFailure
        ? App.t("frontend.admin_updates.ci_retry_previous", { sha: short(data.previousFailure.sha) })
        : "";
    ciLink.href = ciRepository ? ciRunUrl || ciBase + "workflows/full-ci.yml" : "";
    ciLink.hidden = !ciRepository;
    ciLink.textContent = ciRunUrl
      ? App.t("frontend.admin_updates.view_ci_run_logs")
      : App.t("frontend.admin_updates.open_github_actions");
  };
  function retryTarget(data) {
    if (data?.retryable) return { runId: data.runId, attempt: data.attempt };
    if (data?.previousFailure) {
      const { runId, attempt } = data.previousFailure;
      return { runId, attempt };
    }
    return null;
  }

  async function submit(retry = null) {
    if (!active() || ciRun.disabled || (retry && ciRetry.disabled)) return;
    ciSubmitting = true;
    patchCi(current);
    try {
      if (!(await App.ensureRecentAuth()) || !active()) return;
      const body = { confirm: "FULL_CI" };
      if (retry) body.retry = retry;
      const { data } = await App.request(endpoint, { method: "POST", body });
      if (!active()) return;
      patchCi(data.fullCi);
      toast(
        App.t(
          data.started
            ? "frontend.admin_updates.full_ci_requested"
            : "frontend.admin_updates.full_ci_is_already_requested_or_running"
        )
      );
    } catch (error) {
      toast(error.message || App.t("frontend.admin_updates.unable_to_request_full_ci"), true);
    } finally {
      ciSubmitting = false;
      if (active()) patchCi(current);
    }
  }

  async function refresh() {
    read?.abort();
    const controller = new AbortController();
    read = controller;
    const { signal } = controller;
    const version = liveVersion;
    ciRefresh.disabled = true;
    try {
      const { data } = await App.request(endpoint, { signal });
      if (version === liveVersion) patchCi(data.fullCi);
    } catch (error) {
      if (!signal.aborted) toast(error.message || App.t("frontend.admin_updates.unable_to_read_ci_status"), true);
    } finally {
      if (read === controller && active()) ciRefresh.disabled = false;
    }
  }

  function onMeta(data) {
    if (!active() || !data?.fullCi) return;
    liveVersion++;
    patchCi(data.fullCi);
  }
  function subscribe() {
    if (!active() || !socket?.connected) return;
    const generation = ++watchGeneration;
    const version = liveVersion;
    socket.emit("system:updates-watch", true, data => {
      if (generation === watchGeneration && version === liveVersion && !data?.error) onMeta(data);
    });
  }
  function disconnect() {
    watchGeneration++;
    if (active()) patchCiProgress(current);
  }

  ciRun.addEventListener("click", () => submit());
  ciRetry.addEventListener("click", () => submit(retryTarget(current)));
  ciRefresh.addEventListener("click", refresh);
  socket?.on("system:updates:meta", onMeta);
  socket?.on("connect", subscribe);
  socket?.on("disconnect", disconnect);
  patchCi(null);
  subscribe();
  void refresh();
  return () => {
    disposed = true;
    read?.abort();
    socket?.off("system:updates:meta", onMeta);
    socket?.off("connect", subscribe);
    socket?.off("disconnect", disconnect);
    if (socket?.connected) socket.emit("system:updates-watch", false);
  };
};

window.renderGithubCenter = (host, { vi, has, loadScript }) => {
  const text = (key, values) => App.t(["github_center", key].join("."), values);
  const node = (tag, label = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = label;
    el.className = cls;
    return el;
  };
  const browse = "/api/admin/system/updates/github";
  const sections = ["branches", "commits", "pulls", "issues", "workflows", "runs", "tags", "releases"];
  const card = node("div", "", "card mb-6");
  const content = node("div", "", "card-body");
  const controls = node("div", "", "d-flex flex-wrap gap-3 align-items-center mb-4");
  const identity = node("p", "", "fw-semibold text-break");
  const data = node("ul", "", "list-group list-group-flush");
  const status = node("p", "", "text-muted mt-3");
  status.setAttribute("role", "status");
  const picker = node("div", "", "d-flex flex-wrap gap-2 mb-4");
  picker.setAttribute("role", "group");
  picker.setAttribute("aria-label", text("title"));
  const filter = node("input", "", "form-control form-control-sm mw-250px");
  filter.type = "search";
  filter.placeholder = text("filter_loaded");
  filter.setAttribute("aria-label", text("filter_loaded"));
  const reload = node("button", text("reload"), "btn btn-sm btn-light");
  reload.type = "button";
  const tabs = sections.map(kind => {
    const button = node("button", text(kind), "btn btn-sm btn-light");
    button.type = "button";
    button.dataset.githubSection = kind;
    button.onclick = () => {
      if (kind === section) return;
      section = kind;
      void render(true);
    };
    picker.append(button);
    return button;
  });
  const more = node("button", text("more"), "btn btn-sm btn-light mt-3");
  more.type = "button";
  more.hidden = true;
  const create = node("button", text("create_issue"), "btn btn-sm btn-light-primary");
  create.type = "button";
  create.hidden = true;
  controls.append(filter, reload, create);
  if (has("layout.code")) {
    const editor = node("a", text("editor"), "btn btn-sm btn-light");
    editor.href = "/admin?tab=core&coreTab=codeEditor";
    controls.append(editor);
  }
  content.append(identity, picker, controls, data, status, more);
  card.append(content);
  const config = node("details", "", "card mb-5 p-5");
  const configBody = node("div", "", "mt-3");
  config.id = "github-configuration";
  config.append(node("summary", text("configuration"), "fw-semibold cursor-pointer"), configBody);
  const hooks = node("details", "", "mb-5");
  const hookHost = node("div", "", "mt-3");
  hooks.append(node("summary", text("webhooks"), "fw-semibold py-3"), hookHost);
  const compare = node("details", "", "card mb-5 p-5");
  const form = node("form", "", "d-flex flex-wrap gap-3 align-items-end mt-3");
  function refField(key) {
    const label = node("label", text(key), "fw-semibold");
    const input = node("input", "", "form-control form-control-sm mt-1");
    input.required = true;
    input.maxLength = 140;
    input.autocapitalize = "off";
    input.spellcheck = false;
    label.append(input);
    form.append(label);
    return input;
  }
  const baseRef = refField("base_ref");
  const headRef = refField("head_ref");
  const compareButton = node("button", text("compare_submit"), "btn btn-sm btn-primary");
  compareButton.type = "submit";
  form.append(compareButton);
  const compareOutput = node("div", "", "mt-3");
  compareOutput.setAttribute("aria-live", "polite");
  compare.append(node("summary", text("compare_refs"), "fw-semibold cursor-pointer"), form, compareOutput);
  const fullCi = node("div");
  host.append(fullCi, card, config, compare, hooks);
  const disposeFullCi = window.renderAdminFullCi(fullCi, { vi, canWrite: has("updates.write") });
  let controller,
    viewController,
    compareController,
    hookController,
    repository = "",
    section = "branches",
    page = 1,
    disposed = false,
    disposeConfiguration,
    actionPending = false;
  const visible = () => !disposed && host.isConnected;

  let disposeStudio;
  if (has("*") && loadScript) {
    const studio = node("section", "", "card p-5 mb-5");
    const open = node("button", App.t("workflow_studio.title"), "btn btn-primary align-self-start");
    open.type = "button";
    studio.append(open);
    host.prepend(studio);
    open.onclick = async () => {
      if (!visible() || open.disabled) return;
      open.disabled = true;
      try {
        // The page translation selector follows literal paths, including lazy dependencies.
        await Promise.all([
          loadScript("/api/admin/assets/js/workflow-studio.js"),
          loadScript("/api/admin/assets/js/workflow-edits.js"),
          loadScript("/api/admin/assets/js/task-center-live.js")
        ]);
        if (!visible()) return;
        disposeStudio = await window.renderWorkflowStudio(studio, { has, vi, visible, fullCi });
        if (!visible()) disposeStudio?.();
      } catch (error) {
        if (visible()) {
          studio.replaceChildren(open);
          open.disabled = false;
          App.toast(error.message, true);
        }
      }
    };
    if (new URLSearchParams(location.search).get("ciStudio") === "1") void open.onclick();
  }
  function external(url, label) {
    if (!repository || typeof url !== "string" || !url.startsWith("https://github.com/" + repository + "/"))
      return node("span", label, "text-break");
    const link = node("a", label, "text-break");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  }
  function appendFiles(parent, files) {
    for (const file of files) {
      const detail = node("details", "", "border-top py-2");
      const name = file.previous ? file.previous + " → " + file.name : file.name;
      detail.append(
        node("summary", name + " · " + file.status + " · +" + file.additions + " −" + file.deletions, "text-break")
      );
      detail.append(
        file.patch
          ? node("pre", file.patch, "bg-light p-3 mb-2 overflow-auto mh-300px")
          : node("p", text("patch_unavailable"), "text-muted")
      );
      if (file.shortened) detail.append(node("p", text("patch_limited"), "text-muted"));
      parent.append(detail);
    }
  }
  async function getDetail(params, signal) {
    return (await App.request(browse + "/details?" + new URLSearchParams(params), { signal })).data;
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (!visible() || compareButton.disabled) return;
    compareController?.abort();
    compareController = new AbortController();
    const { signal } = compareController;
    compareButton.disabled = true;
    compareOutput.textContent = text("loading");
    try {
      const result = await getDetail(
        { kind: "compare", base: baseRef.value.trim(), head: headRef.value.trim() },
        signal
      );
      if (!visible() || signal.aborted) return;
      compareOutput.replaceChildren(
        node("p", text("compare_counts", { ahead: result.ahead, behind: result.behind }), "fw-semibold"),
        external(result.url, text("open_github"))
      );
      if (result.commits.length) {
        const commits = node("ul", "", "ps-6 mt-2");
        for (const row of result.commits) {
          const li = node("li");
          li.append(external(row.url, row.sha.slice(0, 8) + " · " + row.title));
          commits.append(li);
        }
        compareOutput.append(commits);
      }
      appendFiles(compareOutput, result.files);
      if (result.limited) compareOutput.append(node("p", text("compare_limited"), "text-muted mt-2"));
    } catch (error) {
      if (visible() && !signal.aborted) compareOutput.textContent = error.message;
    } finally {
      if (!signal.aborted) compareButton.disabled = false;
    }
  };
  function pullFiles(number, signal) {
    const panel = node("details", "", "w-100");
    const meta = node("div", "", "d-flex flex-wrap gap-3 mb-2");
    const files = node("div");
    const status = node("p", "", "text-muted mb-2");
    status.setAttribute("role", "status");
    const reload = node("button", text("reload"), "btn btn-sm btn-light");
    const more = node("button", text("more"), "btn btn-sm btn-light");
    reload.type = more.type = "button";
    more.hidden = true;
    panel.append(node("summary", text("pull_files"), "cursor-pointer fw-semibold"), meta, files, status, reload, more);
    let page = 1;
    let revision = "";
    async function load(reset) {
      if (reload.disabled || signal.aborted || !visible()) return;
      if (reset) {
        revision = "";
        page = 1;
        files.replaceChildren();
        meta.replaceChildren();
      }
      reload.disabled = more.disabled = true;
      status.textContent = text("loading");
      try {
        const result = await getDetail({ kind: "pull", number, page, revision }, signal);
        if (!visible() || signal.aborted) return;
        if (page === 1) {
          meta.append(
            node("code", result.base.slice(0, 8) + " → " + result.head.slice(0, 8)),
            node("span", text("file_count", { count: result.total })),
            external(result.url, text("open_github"))
          );
        }
        appendFiles(files, result.files);
        status.textContent = files.childElementCount ? "" : text("empty");
        revision = result.revision;
        more.hidden = !result.next;
        page++;
      } catch (error) {
        if (visible() && !signal.aborted) status.textContent = error.message;
        more.hidden = true;
      } finally {
        reload.disabled = more.disabled = false;
      }
    }
    panel.ontoggle = () => {
      if (panel.open && !revision) void load(false);
    };
    reload.onclick = () => void load(true);
    more.onclick = () => void load(false);
    return panel;
  }

  async function renderHooks() {
    hookController?.abort();
    hookController = new AbortController();
    const signal = hookController.signal;
    hookHost.replaceChildren();
    try {
      const data = (await App.request(browse + "/webhooks", { signal })).data;
      if (!visible() || signal.aborted) return;
      hookHost.append(
        node("div", data.configured ? text("webhooks_ready") : text("webhooks_missing"), "fw-semibold"),
        node("code", location.origin + "/api/integrations/github/webhook", "d-block text-break mb-3")
      );
      if (has("updates.write") && has("secrets.write")) {
        const edit = node("button", text("webhook_secret"), "btn btn-sm btn-light-primary mb-3");
        edit.type = "button";
        edit.onclick = async () => {
          if (edit.disabled || !visible()) return;
          edit.disabled = true;
          try {
            if (!(await App.ensureRecentAuth()) || !visible()) return;
            const answer = await window.Swal.fire({
              title: text("webhook_secret"),
              input: "password",
              inputAttributes: { autocomplete: "off", maxlength: 255 },
              showCancelButton: true
            });
            if (!answer.isConfirmed || !answer.value || !visible()) return;
            await App.request(browse + "/webhooks", { method: "POST", body: { secret: answer.value } });
            if (visible()) await renderHooks();
          } catch (error) {
            if (visible()) App.toast(error.message, true);
          } finally {
            edit.disabled = false;
          }
        };
        hookHost.append(edit);
      }
      const latest = node("ul", "", "ps-6 mb-0");
      for (const item of data.deliveries)
        latest.append(
          node(
            "li",
            [item.event, item.action, item.number ? "#" + item.number : "", App.formatDateTime(item.receivedAt)]
              .filter(Boolean)
              .join(" · ")
          )
        );
      if (latest.children.length) hookHost.append(latest);
      else hookHost.append(node("p", text("empty"), "text-muted"));
    } catch (error) {
      if (visible() && !signal.aborted) hookHost.textContent = error.message;
    }
  }
  hooks.addEventListener("toggle", () => {
    if (hooks.open && visible()) void renderHooks();
  });
  async function sendAction(input) {
    if (!(await App.ensureRecentAuth()) || !visible()) return;
    await App.request(browse + "/actions", { method: "POST", body: input });
    if (visible()) {
      App.toast(text("action_done"));
      await render(true);
    }
  }
  function rowControl(key, act) {
    const button = node("button", text(key), "btn btn-sm btn-light");
    button.type = "button";
    button.onclick = async () => {
      if (actionPending || !visible()) return;
      actionPending = true;
      button.disabled = true;
      try {
        const input = await act();
        if (input && visible()) await sendAction(input);
      } catch (error) {
        if (visible()) App.toast(error.message, true);
      } finally {
        actionPending = false;
        button.disabled = false;
      }
    };
    return button;
  }
  function actionsFor(kind, row, repository) {
    const commands = node("div", "", "d-flex flex-wrap gap-2 align-items-center");
    if (!has("updates.write")) return commands;
    if (kind === "branches" && row.sha) {
      commands.append(
        rowControl("new_branch", async () => {
          const branch = await App.prompt(text("new_branch_prompt") + "\n" + repository + " · " + row.title, "work/");
          return branch?.trim()
            ? { action: "branch_create", base: row.title, branch: branch.trim(), sha: row.sha }
            : null;
        })
      );
      if (row.title !== "main")
        commands.append(
          rowControl("draft_pr", async () => {
            const title = await App.prompt(text("draft_pr") + "\n" + repository + " · " + row.title + " → main", "");
            return title?.trim() ? { action: "draft_pr", head: row.title, title: title.trim() } : null;
          })
        );
    }
    if (kind === "issues" && row.number > 0) {
      const state = row.status === "closed" ? "issue_reopen" : "issue_close";
      commands.append(
        rowControl(state, async () => {
          return (await App.confirm(text(state) + " #" + row.number + " · " + repository + "?"))
            ? { action: state, number: row.number }
            : null;
        }),
        rowControl("issue_comment", async () => {
          const body = await App.prompt(text("issue_comment") + " #" + row.number + " · " + repository, "");
          return body?.trim() ? { action: "issue_comment", number: row.number, body: body.trim() } : null;
        })
      );
    }
    if (kind === "runs" && row.controllable && row.runId > 0) {
      const option = ["failure", "timed_out"].includes(row.status)
        ? "run_rerun_failed"
        : ["queued", "in_progress", "waiting", "pending"].includes(row.status)
          ? "run_cancel"
          : null;
      if (option) {
        commands.append(
          rowControl(option, async () => {
            return (await App.confirm(text(option) + " · " + row.title + " · #" + row.runId + "?"))
              ? { action: option, runId: row.runId }
              : null;
          })
        );
      }
    }
    return commands;
  }
  function runJobs(runId, repository, signal) {
    const panel = node("details", "", "w-100");
    const output = node("div", "", "py-2");
    panel.append(node("summary", text("run_jobs"), "cursor-pointer fw-semibold"), output);
    let loaded = false;
    panel.addEventListener("toggle", async () => {
      if (!panel.open || loaded || signal.aborted || !visible()) return;
      loaded = true;
      try {
        const result = (await App.request(browse + "/run/" + runId, { signal })).data;
        if (!visible() || signal.aborted || !panel.isConnected) return;
        for (const job of result.jobs) {
          const item = node("div", "", "border-top py-2");
          const name = job.name + (job.status ? " · " + job.status : "");
          if (job.url.startsWith("https://github.com/" + repository + "/actions/runs/")) {
            const link = node("a", name, "text-break");
            link.href = job.url;
            link.target = "_blank";
            link.rel = "noopener";
            item.append(link);
          } else item.append(node("span", name, "text-break"));
          const steps = node("ul", "", "ps-6 mt-1 mb-0");
          for (const step of job.steps)
            steps.append(node("li", step.name + (step.status ? " · " + step.status : ""), "text-break"));
          if (steps.children.length) item.append(steps);
          output.append(item);
        }
        if (!result.jobs.length) output.textContent = text("empty");
        if (result.total > result.jobs.length) {
          const link = node("a", text("all_jobs"), "text-break");
          link.href = "https://github.com/" + repository + "/actions/runs/" + runId;
          link.target = "_blank";
          link.rel = "noopener";
          output.append(link);
        }
      } catch (error) {
        if (visible() && !signal.aborted) output.textContent = error.message;
        loaded = false;
      }
    });
    return panel;
  }
  function filterRows() {
    const query = filter.value.trim().toLocaleLowerCase();
    let matches = 0;
    for (const row of data.children) {
      row.hidden = !row.dataset.search.includes(query);
      row.classList.toggle("d-flex", !row.hidden);
      if (!row.hidden) matches++;
    }
    if (data.children.length) status.textContent = matches ? "" : text("empty");
  }
  async function render(reset) {
    if (reset) {
      controller?.abort();
      viewController?.abort();
      viewController = new AbortController();
      data.replaceChildren();
      filter.value = "";
      page = 1;
    }
    const request = new AbortController();
    controller = request;
    const kind = section;
    for (const tab of tabs) {
      const active = tab.dataset.githubSection === section;
      tab.classList.toggle("btn-light", !active);
      tab.classList.toggle("btn-primary", active);
      tab.setAttribute("aria-pressed", String(active));
    }
    create.hidden = kind !== "issues" || !has("updates.write");
    more.disabled = true;
    more.hidden = true;
    status.textContent = text("loading");
    try {
      const result = (await App.request(browse + "?" + new URLSearchParams({ kind, page }), { signal: request.signal }))
        .data;
      if (!visible() || request.signal.aborted) return;
      repository = result.repository;
      if (!baseRef.value) baseRef.value = result.branch;
      identity.textContent = repository + " · " + result.branch;
      for (const row of result.rows) {
        const item = node("li", "", "list-group-item px-0 d-flex flex-wrap gap-2 justify-content-between");
        const title = row.number ? "#" + row.number + " " + row.title : row.title;
        item.dataset.search = (title + " " + row.status).toLocaleLowerCase();
        item.append(external(row.url, title));
        if (row.status) item.append(node("code", row.status, "text-muted"));
        const commands = actionsFor(kind, row, result.repository);
        if (kind === "branches" && row.title !== result.branch) {
          const show = node("button", text("compare_refs"), "btn btn-sm btn-light");
          show.type = "button";
          show.onclick = () => {
            headRef.value = row.title;
            compare.open = true;
            compareButton.focus();
          };
          commands.append(show);
        }
        if (commands.children.length) item.append(commands);
        if (kind === "runs" && row.runId > 0) item.append(runJobs(row.runId, repository, viewController.signal));
        if (kind === "pulls" && row.number > 0) item.append(pullFiles(row.number, viewController.signal));
        data.append(item);
      }
      status.textContent = data.children.length ? "" : text("empty");
      filterRows();
      more.hidden = !result.next;
      page++;
    } catch (error) {
      if (visible() && !request.signal.aborted) {
        status.textContent = error.message;
        more.hidden = false;
      }
    } finally {
      if (controller === request) more.disabled = false;
    }
  }
  reload.onclick = () => void render(true);
  filter.oninput = filterRows;
  more.onclick = () => void render(false);
  create.onclick = async () => {
    if (create.disabled || !visible()) return;
    create.disabled = true;
    try {
      const title = await App.prompt(text("issue_title"), "");
      if (typeof title !== "string" || !title.trim() || !visible() || !(await App.ensureRecentAuth())) return;
      await App.request(browse + "/issues", { method: "POST", body: { title: title.trim() } });
      if (visible()) {
        App.toast(text("action_done"));
        await render(true);
      }
    } catch (error) {
      if (visible()) App.toast(error.message, true);
    } finally {
      create.disabled = false;
    }
  };
  function openConfiguration() {
    if (!config.open || !visible() || disposeConfiguration) return;
    disposeConfiguration = window.renderGithubConfiguration(configBody, {
      vi,
      has,
      onActivated: () => void render(true)
    });
  }
  config.addEventListener("toggle", openConfiguration);
  if (new URLSearchParams(location.search).get("githubConfig") === "1") {
    config.open = true;
    openConfiguration();
  }
  void render(true);
  return () => {
    disposed = true;
    controller?.abort();
    viewController?.abort();
    compareController?.abort();
    hookController?.abort();
    disposeFullCi();
    disposeStudio?.();
    disposeConfiguration?.();
  };
};
