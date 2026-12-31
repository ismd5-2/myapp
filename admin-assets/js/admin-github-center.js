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

  const ciCard = node("details", "", "gh-ci border-top");
  const ciBody = node("div", "", "px-5 pb-5");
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
  const ciInfo = node("span");
  ciInfo.setAttribute("aria-live", "polite");
  const ciErrors = node("div", "", "text-danger fs-7 mt-3 text-break");
  const ciHelp = node("div", "", "text-muted fs-7 mt-2 text-break");

  const ciJobs = node("div", "", "mt-4");
  ciJobs.dataset.ciJobs = "";
  const ciLive = node("span", "", "gh-muted fs-7");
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
  const summary = node("summary", "", "cursor-pointer px-5 py-3");
  summary.append(node("strong", App.t("frontend.admin_updates.full_system_tests")), ciInfo, ciLive);
  ciButtons.append(ciRun, ciRetry, ciRefresh, ciLink);
  ciBody.append(
    node(
      "div",
      App.t("frontend.admin_updates.test_the_running_release_with_github_actions_no_deployment"),
      "text-muted"
    ),
    ciErrors,
    ciHelp,
    ciJobs,
    ciDetails,
    retryDescription,
    ciButtons
  );
  ciCard.append(summary, ciBody);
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
    const tone =
      data?.status === "completed"
        ? { success: "success", failure: "danger", timed_out: "danger", cancelled: "warning" }[data.conclusion]
        : data?.status === "unavailable"
          ? "warning"
          : "primary";
    ciInfo.className = "badge text-wrap text-start badge-light-" + (tone || "secondary");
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
      if (!signal.aborted && version === liveVersion) patchCi(data.fullCi);
    } catch (error) {
      if (!signal.aborted && version === liveVersion) {
        if (!current) patchCi({ status: "unavailable" });
        toast(error.message || App.t("frontend.admin_updates.unable_to_read_ci_status"), true);
      }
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
  const icons = {
    branches: "arrow-mix",
    commits: "code",
    pulls: "arrow-up-right",
    issues: "information-2",
    workflows: "abstract-26",
    runs: "rocket",
    tags: "price-tag",
    releases: "package"
  };
  const canWrite = has("updates.write");
  const icon = (name, cls = "fs-4") => {
    const el = node("i", "", "ki-outline ki-" + name + " " + cls);
    el.setAttribute("aria-hidden", "true");
    return el;
  };
  function button(label, action, glyph, style = "light") {
    const el = node("button", label, "btn btn-sm btn-" + style);
    el.type = "button";
    if (glyph) el.prepend(icon(glyph));
    el.onclick = action;
    return el;
  }
  const params = new URLSearchParams(location.search);
  let repository = "",
    repositoryId,
    branch = "",
    section = "branches",
    disposed = false,
    actionPending = false,
    viewController,
    compareController,
    hookController,
    disposeConfiguration,
    loadingConfig = false,
    disposeStudio;
  const visible = () => !disposed && host.isConnected;
  const sheet = node("link");
  sheet.rel = "stylesheet";
  sheet.href = "/api/admin/assets/css/github-center.css";
  const overview = node("section", "", "card gh-overview mb-5");
  const heading = node("div", "", "gh-heading p-5");
  const identity = node("div", "", "gh-identity");
  const repoName = node("h3", text("loading"), "fs-3 fw-bold text-break mb-1");
  const repoMeta = node("div", "", "d-flex flex-wrap gap-2 align-items-center gh-muted fs-7");
  const repoLabel = node("div", "", "min-w-0");
  repoLabel.append(repoName, repoMeta);
  identity.append(icon("github", "text-gray-900 fs-3x"), repoLabel);
  const tools = node("div", "", "gh-tools d-flex flex-wrap gap-2");
  const fullCi = node("div");
  heading.append(identity, tools);
  overview.append(heading, fullCi);
  const studio = node("section", "", "card p-5 mb-5");
  studio.hidden = true;
  const card = node("section", "", "card gh-browser mb-6");
  const content = node("div", "", "px-5 pb-5");
  content.id = "github-results";
  content.setAttribute("role", "tabpanel");
  const controls = node("div", "", "gh-controls d-flex flex-wrap gap-2 align-items-center py-4");
  const data = node("ul", "", "gh-items list-unstyled mb-0");
  const status = node("div", "", "gh-message gh-muted text-break");
  status.setAttribute("role", "status");
  const picker = node("div", "", "gh-tabs nav nav-tabs nav-line-tabs nav-line-tabs-2x flex-nowrap mx-5");
  picker.setAttribute("role", "tablist");
  picker.setAttribute("aria-label", text("title"));
  const tabs = sections.map((kind, index) => {
    const item = node("div", "", "nav-item");
    item.setAttribute("role", "presentation");
    const tab = node("button", text(kind), "nav-link text-nowrap fw-semibold fs-6");
    tab.type = "button";
    tab.id = "github-tab-" + kind;
    tab.dataset.githubSection = kind;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", content.id);
    tab.onclick = () => {
      if (kind === section) return;
      section = kind;
      void showSection();
    };
    tab.onkeydown = event => {
      const last = sections.length - 1;
      const target = {
        ArrowLeft: index ? index - 1 : last,
        ArrowRight: index === last ? 0 : index + 1,
        Home: 0,
        End: last
      }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      tabs[target].focus();
      tabs[target].click();
    };
    item.append(tab);
    picker.append(item);
    return tab;
  });
  const search = node("div", "", "gh-search");
  const filter = node("input", "", "form-control form-control-solid form-control-sm");
  filter.type = "search";
  filter.placeholder = text("filter_loaded");
  filter.setAttribute("aria-label", text("filter_loaded"));
  search.append(icon("magnifier"), filter);
  const count = node("span", "", "gh-muted fs-7 fw-semibold me-auto");
  count.setAttribute("aria-live", "polite");
  const facets = node("div", "", "gh-filters");
  facets.setAttribute("role", "group");
  facets.setAttribute("aria-label", text("filter_state"));
  const clear = button(text("clear"), resetFilters, null, "link");
  const reload = button(text("reload"), () => showSection(true), "arrows-circle");
  const more = button(text("more"), () => loadPage(), null, "light-primary");
  more.hidden = true;
  const create = button(text("create_issue"), () => createIssue(), "plus", "primary");
  create.hidden = true;
  const footer = node("div", "", "text-center");
  footer.append(status, more);
  controls.append(search, count, clear, reload, create);
  content.append(controls, facets, data, footer);
  card.append(picker, content);

  function toolPanel(key) {
    const panel = node("details", "", "card gh-tool mb-5 p-5");
    panel.hidden = true;
    panel.append(node("summary", text(key), "fw-bold fs-5 cursor-pointer"));
    panel.addEventListener("toggle", () => {
      panel.hidden = !panel.open;
    });
    return panel;
  }
  function openPanel(panel) {
    panel.hidden = false;
    panel.open = true;
    panel.firstElementChild.focus();
    panel.scrollIntoView({ block: "nearest" });
  }
  const config = toolPanel("configuration");
  const configBody = node("div", "", "mt-3");
  config.id = "github-configuration";
  config.append(configBody);
  const hooks = toolPanel("webhooks");
  const hookHost = node("div", "", "mt-3");
  hooks.append(hookHost);
  const compare = toolPanel("compare_refs");
  const form = node("form", "", "gh-compare mt-3");
  function refField(key) {
    const label = node("label", text(key), "fw-semibold min-w-0");
    const input = node("input", "", "form-control form-control-sm mt-1");
    input.required = true;
    input.maxLength = 140;
    input.autocapitalize = "off";
    input.spellcheck = false;
    input.oninput = clearComparison;
    label.append(input);
    return { label, input };
  }
  const { label: baseLabel, input: baseRef } = refField("base_ref");
  const { label: headLabel, input: headRef } = refField("head_ref");
  const swap = button(
    "",
    () => {
      clearComparison();
      [baseRef.value, headRef.value] = [headRef.value, baseRef.value];
      compareButton.focus();
    },
    "arrow-right-left",
    "icon btn-light-primary"
  );
  swap.setAttribute("aria-label", text("swap"));
  swap.title = text("swap");
  const compareButton = node("button", text("compare_submit"), "btn btn-sm btn-primary");
  compareButton.type = "submit";
  form.append(baseLabel, swap, headLabel, compareButton);
  const compareOutput = node("div", "", "mt-3");
  compareOutput.setAttribute("aria-live", "polite");
  compare.append(form, compareOutput);
  host.append(sheet, studio, overview, config, compare, hooks, card);
  let disposeFullCi = window.renderAdminFullCi(fullCi, { vi, canWrite });

  if (has("*") && loadScript) {
    const open = button(
      App.t("workflow_studio.title"),
      async () => {
        if (!visible() || open.disabled) return;
        if (disposeStudio) return studio.scrollIntoView({ block: "start" });
        open.disabled = true;
        try {
          await Promise.all([
            loadScript("/api/admin/assets/js/workflow-studio.js"),
            loadScript("/api/admin/assets/js/workflow-edits.js"),
            loadScript("/api/admin/assets/js/task-center-live.js")
          ]);
          if (!visible()) return;
          studio.hidden = false;
          disposeStudio = await window.renderWorkflowStudio(studio, { has, vi, visible, fullCi });
          if (!visible()) disposeStudio?.();
          else studio.scrollIntoView({ block: "start" });
        } catch (error) {
          if (visible()) {
            studio.hidden = true;
            App.toast(error.message, true);
          }
        } finally {
          open.disabled = false;
        }
      },
      "abstract-26",
      "primary"
    );
    tools.append(open);
    if (params.get("ciStudio") === "1") void open.onclick();
  }
  const menu = [
    { label: text("configuration"), action: () => openPanel(config) },
    { label: text("webhooks"), action: () => openPanel(hooks) }
  ];
  if (has("layout.code")) menu.push({ label: text("editor"), href: "/admin?tab=core&coreTab=codeEditor" });
  tools.append(
    button(text("compare_refs"), () => openComparison(), "arrow-right-left", "light-primary"),
    App.actionMenu(menu, { label: text("tools"), toggleClass: "btn btn-sm btn-light dropdown-toggle", fixed: true })
  );
  function clearComparison() {
    compareController?.abort();
    compareOutput.replaceChildren();
    compareButton.disabled = false;
  }
  function openComparison(ref) {
    if (ref) {
      clearComparison();
      baseRef.value = branch;
      headRef.value = ref;
    }
    openPanel(compare);
    (ref ? compareButton : headRef).focus();
  }
  function external(url, label) {
    if (
      !repository ||
      typeof url !== "string" ||
      (url !== "https://github.com/" + repository && !url.startsWith("https://github.com/" + repository + "/"))
    )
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
      const summary = node("summary", name + " · " + file.status + " ", "cursor-pointer text-break py-2");
      summary.append(
        node("span", "+" + file.additions, "text-success"),
        " ",
        node("span", "−" + file.deletions, "text-danger")
      );
      detail.append(summary);
      if (file.patch) {
        const patch = node("pre", "", "bg-light p-3 mb-2 overflow-auto text-gray-800");
        detail.append(patch);
        detail.ontoggle = () => {
          if (!detail.open || patch.childElementCount) return;
          for (const line of file.patch.split("\n")) {
            const cls = line.startsWith("+") ? "gh-add" : line.startsWith("-") ? "gh-remove" : "";
            patch.append(node("span", line + "\n", cls));
          }
        };
      } else detail.append(node("p", text("patch_unavailable"), "text-muted"));
      if (file.shortened) detail.append(node("p", text("patch_limited"), "text-muted"));
      parent.append(detail);
    }
  }
  async function getDetail(params, signal) {
    const { data } = await App.request(browse + "/details?" + new URLSearchParams(params), { signal });
    if (repositoryId !== undefined && data.repositoryId !== undefined && data.repositoryId !== repositoryId)
      throw Error(text("source_changed"));
    return data;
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
    const panel = node("details", "", "gh-detail");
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
        more.textContent = text("more");
        more.hidden = !result.next;
        page++;
      } catch (error) {
        if (visible() && !signal.aborted) status.textContent = error.message;
        more.hidden = page === 1 || error.status === 409;
        more.textContent = text("retry");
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
    hookHost.textContent = text("loading");
    try {
      const data = (await App.request(browse + "/webhooks", { signal })).data;
      if (!visible() || signal.aborted) return;
      hookHost.replaceChildren(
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
      if (visible() && !signal.aborted)
        hookHost.replaceChildren(
          node("p", error.message, "text-danger text-break"),
          button(text("retry"), renderHooks)
        );
    }
  }
  hooks.addEventListener("toggle", () => {
    if (hooks.open && visible()) void renderHooks();
    else hookController?.abort();
  });
  async function write(signal, path, prompt) {
    if (actionPending || signal.aborted || !visible()) return;
    actionPending = true;
    try {
      const body = await prompt();
      if (!body || signal.aborted || !visible()) return;
      if (!(await App.ensureRecentAuth()) || signal.aborted || !visible()) return;
      await App.request(browse + path, { method: "POST", body });
      // A completed write can affect multiple sections, even if the user has switched tabs.
      if (!visible()) return;
      App.toast(text("action_done"));
      invalidateLists();
      await showSection(true);
    } catch (error) {
      if (visible() && !signal.aborted) App.toast(error.message, true);
    } finally {
      actionPending = false;
    }
  }
  function createIssue() {
    return write(viewController.signal, "/issues", async () => {
      const title = (await App.prompt(text("issue_title") + "\n" + repository, ""))?.trim();
      return title ? { title } : null;
    });
  }
  function actionsFor(kind, row, signal) {
    const commands = [];
    const add = (key, prompt, danger = false) => {
      if (canWrite) commands.push({ label: text(key), action: () => write(signal, "/actions", prompt), danger });
    };
    const ref = kind === "commits" ? row.sha : ["branches", "tags"].includes(kind) ? row.title : null;
    if (ref && ref !== branch && ref.length <= 140)
      commands.push({ label: text("compare_submit"), action: () => openComparison(ref) });
    if (kind === "branches" && row.sha) {
      add("new_branch", async () => {
        const name = (
          await App.prompt(text("new_branch_prompt") + "\n" + repository + " · " + row.title, "work/")
        )?.trim();
        return name ? { action: "branch_create", base: row.title, branch: name, sha: row.sha } : null;
      });
      if (row.title !== branch)
        add("draft_pr", async () => {
          const title = (
            await App.prompt(text("draft_pr") + "\n" + repository + " · " + row.title + " → " + branch, "")
          )?.trim();
          return title ? { action: "draft_pr", head: row.title, title } : null;
        });
    }
    if (kind === "issues" && row.number > 0) {
      const state = row.status === "closed" ? "issue_reopen" : "issue_close";
      add("issue_comment", async () => {
        const body = (await App.prompt(text("issue_comment") + " #" + row.number + " · " + repository, ""))?.trim();
        return body ? { action: "issue_comment", number: row.number, body } : null;
      });
      add(
        state,
        async () =>
          (await App.confirm(text(state) + " #" + row.number + " · " + repository + "?"))
            ? { action: state, number: row.number }
            : null,
        state === "issue_close"
      );
    }
    if (kind === "runs" && row.controllable && row.runId > 0 && row.attempt > 0 && row.sha) {
      const option = ["failure", "timed_out"].includes(row.status)
        ? "run_rerun_failed"
        : ["queued", "in_progress", "waiting", "pending"].includes(row.status)
          ? "run_cancel"
          : null;
      if (option)
        add(
          option,
          async () => {
            const target = [
              repository,
              row.title,
              "#" + row.runId,
              text("attempt", { number: row.attempt }),
              row.sha.slice(0, 12)
            ].join(" · ");
            return (await App.confirm(text(option) + "\n" + target + "?"))
              ? { action: option, runId: row.runId, runAttempt: row.attempt, runSha: row.sha }
              : null;
          },
          option === "run_cancel"
        );
    }
    if (!commands.length) return null;
    if (commands.length > 2) return App.actionMenu(commands, { label: text("actions"), fixed: true });
    const group = node("div", "", "gh-actions d-flex flex-wrap gap-2");
    for (const entry of commands)
      group.append(button(entry.label, entry.action, null, entry.danger ? "light-danger" : "light-primary"));
    return group;
  }

  const tones = {
    open: "success",
    draft: "secondary",
    closed: "secondary",
    merged: "info",
    active: "success",
    disabled_manually: "secondary",
    disabled_inactivity: "secondary",
    published: "success",
    prerelease: "info",
    success: "success",
    failure: "danger",
    timed_out: "danger",
    cancelled: "secondary",
    skipped: "secondary",
    queued: "warning",
    waiting: "warning",
    pending: "warning",
    in_progress: "primary",
    action_required: "warning"
  };
  const stateLabel = key => (Object.hasOwn(tones, key) ? text("state." + key) : key);
  function badge(key) {
    const tone = Object.hasOwn(tones, key) ? tones[key] : "secondary";
    return node("span", stateLabel(key), "badge badge-light-" + tone + " text-wrap text-break");
  }

  function runJobs(row, signal) {
    const panel = node("details", "", "gh-detail");
    const output = node("div", "", "py-2");
    const reload = button(text("reload"), load, "arrows-circle");
    panel.append(node("summary", text("run_jobs"), "cursor-pointer fw-semibold"), output, reload);
    let loaded = false;
    async function load() {
      if (reload.disabled || signal.aborted || !visible()) return;
      reload.disabled = true;
      output.textContent = text("loading");
      try {
        const result = (await App.request(browse + "/run/" + row.runId, { signal })).data;
        if (!visible() || signal.aborted) return;
        if (
          result.repositoryId !== repositoryId ||
          result.runId !== row.runId ||
          (row.attempt && result.attempt !== row.attempt) ||
          (row.sha && result.sha !== row.sha)
        )
          throw Error(text("run_changed"));
        loaded = true;
        output.replaceChildren();
        for (const job of result.jobs) {
          const item = node("div", "", "border-top py-3");
          item.append(external(job.url, job.name));
          if (job.status) item.append(" ", badge(job.status));
          const steps = node("ol", "", "ps-6 mt-2 mb-0");
          for (const step of job.steps) {
            const entry = node("li", step.name, "text-break py-1");
            if (step.status) entry.append(" ", badge(step.status));
            steps.append(entry);
          }
          if (steps.children.length) item.append(steps);
          output.append(item);
        }
        if (!result.jobs.length) output.textContent = text("empty");
        if (result.total > result.jobs.length) output.append(external(result.url, text("all_jobs")));
      } catch (error) {
        if (visible() && !signal.aborted) output.textContent = error.message;
        loaded = false;
      } finally {
        reload.disabled = false;
      }
    }
    panel.ontoggle = () => {
      if (panel.open && !loaded) void load();
    };
    return panel;
  }
  // Only store list responses in this mount. Expanded jobs, diffs and pending requests belong to the active view.
  const views = new Map();
  let view;
  function invalidateLists() {
    for (const entry of views.values()) entry.loadedAt = 0;
  }
  function resetSource() {
    views.clear();
    repository = branch = baseRef.value = headRef.value = "";
    repositoryId = undefined;
    clearComparison();
    repoName.textContent = text("loading");
    repoMeta.replaceChildren();
  }
  function showRepository(result) {
    repository = result.repository;
    repositoryId = result.repositoryId;
    branch = result.branch;
    if (!baseRef.value) baseRef.value = branch;
    const link = external("https://github.com/" + repository, repository);
    link.append(icon("arrow-up-right", "fs-5 ms-1"));
    repoName.replaceChildren(link);
    const ref = node("span", branch, "fw-semibold text-break");
    ref.prepend(icon("arrow-mix", "me-1"));
    repoMeta.replaceChildren(ref);
    if (["public", "private"].includes(result.visibility))
      repoMeta.append(node("span", text(result.visibility), "badge badge-light"));
  }
  function renderRow(row) {
    const { signal } = viewController;
    const item = node("li", "", "gh-item");
    const main = node("div", "", "gh-row");
    const title = node("div", "", "min-w-0");
    const name = node("div", "", "gh-title fw-semibold");
    const meta = node("div", "", "gh-meta gh-muted fs-7");
    const number = row.number || row.runId;
    const label = (number ? "#" + number + " " : "") + row.title;
    const state = ["branches", "commits", "tags"].includes(section) ? "" : row.status || "";
    name.append(external(row.url, label));
    if (state) name.append(badge(state));
    if (section === "branches" && row.title === branch)
      name.append(node("span", text("default_branch"), "badge badge-light-primary"));
    if (row.ref && row.ref !== row.title) meta.append(node("span", row.ref, "text-break"));
    if (row.workflowPath) meta.append(node("span", row.workflowPath, "text-break"));
    if (row.attempt) meta.append(node("span", text("attempt", { number: row.attempt })));
    if (row.sha) {
      const copy = button(
        row.sha.slice(0, 10),
        () => App.copyText(row.sha, { signal }),
        "copy",
        "link font-monospace p-0"
      );
      copy.title = text("copy_sha") + " · " + row.sha;
      copy.setAttribute("aria-label", copy.title);
      meta.append(copy);
    } else if (!state && row.status) meta.append(node("code", row.status));
    if (Number.isFinite(Date.parse(row.updatedAt))) {
      const time = node("time", App.formatDateTime(row.updatedAt, vi ? "vi-VN" : "en-US"));
      time.dateTime = row.updatedAt;
      meta.append(time);
    }
    title.append(name, meta);
    main.append(icon(icons[section], "fs-2 text-gray-500"), title);
    const commands = actionsFor(section, row, signal);
    if (commands) main.append(commands);
    item.append(main);
    if (section === "runs" && row.runId > 0) item.append(runJobs(row, signal));
    if (section === "pulls" && row.number > 0) item.append(pullFiles(row.number, signal));
    item.dataset.state = state;
    item.dataset.search = [label, row.status, stateLabel(state), row.ref, row.sha, row.workflowPath]
      .join(" ")
      .toLocaleLowerCase();
    return item;
  }
  function resetFilters() {
    filter.value = view.query = view.state = "";
    filterRows();
    filter.focus();
  }
  function renderFacets() {
    const totals = new Map();
    for (const item of data.children) {
      const key = item.dataset.state;
      if (key) totals.set(key, (totals.get(key) || 0) + 1);
    }
    if (view.state && !totals.has(view.state)) totals.set(view.state, 0);
    facets.replaceChildren();
    if (!totals.size) return;
    for (const [key, total] of [["", data.children.length], ...totals]) {
      const label = key ? stateLabel(key) : text("all");
      const toggle = button(
        label,
        () => {
          view.state = key;
          filterRows();
        },
        null,
        "light"
      );
      toggle.dataset.githubState = key;
      toggle.append(node("span", String(total), "ms-2"));
      facets.append(toggle);
    }
  }
  function filterRows() {
    const query = view.query.trim().toLocaleLowerCase();
    let matches = 0;
    for (const row of data.children) {
      row.hidden = (!!view.state && row.dataset.state !== view.state) || !row.dataset.search.includes(query);
      if (!row.hidden) matches++;
    }
    for (const el of facets.children) {
      const selected = el.dataset.githubState === view.state;
      el.setAttribute("aria-pressed", String(selected));
      el.classList.toggle("btn-primary", selected);
      el.classList.toggle("btn-light", !selected);
    }
    const total = data.children.length;
    count.textContent = total ? text("matches", { matches, total }) : "";
    clear.hidden = !view.state && !view.query;
    status.classList.toggle("text-danger", !!view.error);
    status.textContent = view.loading
      ? text("loading")
      : view.error || (matches ? "" : total ? text("no_match") : view.next ? text("empty_page") : text("empty"));
    more.textContent = text(view.error ? "retry" : "more");
    more.hidden = view.loading || (!view.next && !view.error);
    reload.disabled = view.loading;
    create.hidden = section !== "issues" || !canWrite || view.page === 1;
    content.setAttribute("aria-busy", String(view.loading));
  }
  function showSection(force = false) {
    viewController?.abort();
    if (view?.rows.size > 75) {
      view.rows.clear();
      view.loadedAt = 0;
    }
    viewController = new AbortController();
    for (const tab of tabs) {
      const active = tab.dataset.githubSection === section;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active) content.setAttribute("aria-labelledby", tab.id);
    }
    const saved = views.get(section);
    filter.value = saved?.query || "";
    data.replaceChildren();
    facets.replaceChildren();
    if (!force && saved && Date.now() - saved.loadedAt < 30000) {
      view = saved;
      view.loading = false;
      data.append(...Array.from(view.rows.values(), renderRow));
      renderFacets();
      filterRows();
      return;
    }
    view = { query: filter.value, state: saved?.state || "", rows: new Map(), page: 1, loadedAt: 0 };
    views.set(section, view);
    return loadPage();
  }
  async function loadPage() {
    if (!visible() || view.loading) return;
    const { signal } = viewController;
    const { page } = view;
    view.loading = true;
    view.error = "";
    filterRows();
    try {
      const params = new URLSearchParams({ kind: section, page });
      const { data: result } = await App.request(browse + "?" + params, { signal });
      if (!visible() || signal.aborted) return;
      if (repository && (repository !== result.repository || repositoryId !== result.repositoryId)) {
        resetSource();
        if (page !== 1) return showSection(true);
        filter.value = view.query = view.state = "";
        views.set(section, view);
      }
      if (page === 1) {
        showRepository(result);
        view.loadedAt = Date.now();
      }
      const fresh = [];
      for (const row of result.rows) {
        // GitHub pages can overlap after pushes or a new run while paging.
        const key = row.runId || row.number || row.workflowId || row.url || row.title;
        if (view.rows.has(key)) continue;
        fresh.push(renderRow(row));
        view.rows.set(key, row);
      }
      data.append(...fresh);
      view.next = result.next;
      view.page++;
      renderFacets();
    } catch (error) {
      if (visible() && !signal.aborted) {
        view.error = error.message || text("load_failed");
        if (page === 1 && !repository) repoName.textContent = text("title");
      }
    } finally {
      if (visible() && !signal.aborted) {
        view.loading = false;
        filterRows();
      }
    }
  }
  filter.oninput = () => {
    view.query = filter.value;
    filterRows();
  };

  async function openConfiguration() {
    if (!config.open || !visible() || loadingConfig || disposeConfiguration) return;
    loadingConfig = true;
    configBody.textContent = text("loading");
    try {
      if (loadScript) await loadScript("/api/admin/assets/js/admin-github-configuration.js");
      if (!visible() || !config.open) return;
      configBody.replaceChildren();
      disposeConfiguration = window.renderGithubConfiguration(configBody, {
        vi,
        has,
        onActivated: () => {
          resetSource();
          disposeFullCi();
          fullCi.replaceChildren();
          disposeFullCi = window.renderAdminFullCi(fullCi, { vi, canWrite });
          void showSection(true);
        }
      });
    } catch (error) {
      if (visible())
        configBody.replaceChildren(
          node("p", error.message, "text-danger text-break"),
          button(text("retry"), openConfiguration)
        );
    } finally {
      loadingConfig = false;
    }
  }
  config.addEventListener("toggle", openConfiguration);
  if (params.get("githubConfig") === "1") {
    config.hidden = false;
    config.open = true;
    void openConfiguration();
  }
  void showSection();
  return () => {
    disposed = true;
    views.clear();
    viewController?.abort();
    compareController?.abort();
    hookController?.abort();
    disposeFullCi();
    disposeStudio?.();
    disposeConfiguration?.();
  };
};
