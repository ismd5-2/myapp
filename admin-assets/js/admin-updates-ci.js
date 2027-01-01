"use strict";

window.createUpdatesCi = ({ active, date, deploymentReason, node, request }) => {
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
        const messages = {
          stale: "snapshot_expired",
          disabled: "coordinator_disabled",
          observer_sync_pending: "observer_sync_pending",
          observer_context_unavailable: "observer_context_unavailable"
        };
        showCoordinatorStatus(Object.hasOwn(messages, d.reason) ? messages[d.reason] : "coordinator_unavailable");
        if (d.observerDesired?.available)
          coordinatorResult.append(
            node(
              "div",
              ciText("observer_desired", {
                repository: d.observerDesired.repository,
                revision: d.observerDesired.sourceRevision,
                app: d.observerDesired.appId
              }),
              "mt-2 text-break"
            )
          );
        if (d.observerReason || d.observerDesired?.reason)
          coordinatorResult.append(
            node(
              "div",
              deploymentReason(d.observerReason || d.observerDesired.reason) ||
                d.observerReason ||
                d.observerDesired.reason,
              "mt-2 text-warning text-break"
            )
          );
        return;
      }
      if (d.provider === "github_actions" && d.schema === 3) {
        const running = d.runs.filter(run => run.status !== "completed").length;
        const failed = d.runs.filter(run =>
          ["failure", "timed_out", "startup_failure", "action_required"].includes(run.conclusion)
        ).length;
        coordinatorResult.replaceChildren(
          node("div", ciText("hosted_observer_connected"), "badge badge-light-success mb-2"),
          node(
            "div",
            ciText("observer_repository", {
              repository: d.context.repository,
              visibility: ciText("observer_" + d.context.visibility),
              app: d.context.appId
            }),
            "text-break"
          ),
          node("div", ciText("hosted_observer_sample", { count: d.runs.length, running, failed })),
          node("div", ciText("checked_at") + date(new Date(d.observedAt * 1000).toISOString()), "text-muted")
        );
        coordinatorDetails.hidden = false;
        coordinatorDiagnostics.replaceChildren(node("div", ciText("observation_only")));
        if (d.truncated) coordinatorDiagnostics.append(node("div", ciText("hosted_observer_truncated"), "text-muted"));
        for (const run of d.runs) {
          const outcome = run.conclusion || run.status;
          coordinatorDiagnostics.append(
            node(
              "div",
              [run.path.split("/").pop(), run.id + "/" + run.attempt, outcome, run.sha.slice(0, 7)].join(" · ")
            )
          );
        }
        return;
      }
      const fmt = value => (value == null ? ciText("unknown") : String(value));
      const state =
        d.schedulerHealth === "ok" && d.receiver === "active" && (d.schema === 1 || d.schedulerWaiting)
          ? ["coordinator_healthy", "badge-light-success"]
          : ["coordinator_attention", "badge-light-warning"];
      const pending =
        d.schema === 2
          ? fmt(d.receipts?.pending)
          : d.queue.filter(entry => !["finished", "expired", "stale"].includes(entry.phase)).length;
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
      if (d.schema === 2) {
        const when = timestamp => (timestamp ? date(new Date(timestamp * 1000).toISOString()) : ciText("unknown"));
        const revision = value => `${fmt(value.sourceRevision)} / ${fmt(value.appRevision)}`;
        coordinatorResult.append(
          node(
            "div",
            ciText("observer_repository", {
              repository: d.context.repository,
              visibility: ciText("observer_" + d.context.visibility),
              app: d.context.appId
            }),
            "text-break"
          )
        );
        if (d.schedulerWaiting) coordinatorResult.append(node("div", ciText("observer_waiting")));
        coordinatorDiagnostics.append(
          node(
            "div",
            ciText("observer_revisions", {
              desired: revision(d.observerDesired),
              applied: revision(d.context),
              time: when(d.context.verifiedAt)
            })
          ),
          node(
            "div",
            ciText("observer_runtime", { sha: fmt(d.scheduler.runtimeSha), success: when(d.scheduler.lastSuccessAt) })
          ),
          node("div", ciText("observer_timer", { active: d.timer.active, sub: d.timer.sub, file: d.timer.fileState })),
          node(
            "div",
            ciText("observer_service", {
              active: d.schedulerUnit.active,
              result: d.schedulerUnit.result,
              exit: fmt(d.schedulerUnit.exit)
            })
          )
        );
        if (d.scheduler.reasonCode)
          coordinatorDiagnostics.append(
            node(
              "div",
              ciText("observer_failure", {
                stage: d.scheduler.stage,
                reason: deploymentReason(d.scheduler.reasonCode) || d.scheduler.reasonCode
              }),
              "text-warning"
            )
          );
      }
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

  const pause = () => clearTimeout(coordinatorTimer);
  return {
    economyCard,
    loadCoordinator,
    pause,
    cleanup() {
      pause();
      registryPager?.destroy();
      clearTimeout(registrySearchTimer);
    }
  };
};
