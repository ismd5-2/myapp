"use strict";
(() => {
  const t = (key, vars) => App.t(["release_progress", key].join("."), vars);
  const states = {
    waiting: ["secondary", "time"],
    running: ["primary", "arrows-circle"],
    done: ["success", "check-circle"],
    failed: ["danger", "cross-circle"],
    skipped: ["secondary", "minus-circle"],
    unknown: ["warning", "information-2"]
  };
  function node(tag, className = "", text = "") {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  }
  function orderedSteps(ids, label, { step, status, skip = [] }) {
    const current = ids.indexOf(step);
    return ids.map((id, index) => ({
      id,
      label: label(id),
      status: skip.includes(id)
        ? "skipped"
        : status === "done" || index < current
          ? "done"
          : index === current
            ? status
            : "waiting"
    }));
  }
  const productionActive = run =>
    ["queued", "in_progress", "waiting", "pending", "requested", "requested_unconfirmed"].includes(run?.status);

  // The release, recovery lock and GitHub history arrive independently. Only
  // present the target for confirmation when all three observations agree.
  function productionReadiness(data, production, now = Date.now()) {
    const { release, current, latest, ci, safety } = data;
    const { runtime, analysis, repository, repositoryId, remoteSha } = release || {};
    let expiresAt = Infinity;
    const fresh = time => {
      if (!Number.isFinite(time) || time > now + 5000 || now - time > 90000) return false;
      expiresAt = Math.min(expiresAt, time + 90001);
      return true;
    };
    const scopeFresh = fresh(Date.parse(runtime?.verifiedAt || release?.remoteObservedAt || release?.checkedAt));
    const scope =
      scopeFresh && ["UP_TO_DATE", "NO_APP_CHANGES", "UPDATE_AVAILABLE", "DRIFT", "BLOCKED"].includes(release?.state)
        ? release.state
        : "UNKNOWN";
    const runtimeOk =
      scopeFresh &&
      runtime?.state === "VERIFIED" &&
      !!runtime.verifiedAt &&
      /^[a-f0-9]{40}$/.test(runtime.deployedSha) &&
      runtime.deployedSha === current?.sha;
    const targetOk =
      fresh(Date.parse(release?.remoteObservedAt)) &&
      /^[a-f0-9]{40}$/.test(remoteSha) &&
      latest?.sha === remoteSha &&
      release.evaluatedSha === remoteSha &&
      analysis?.complete === true &&
      analysis.baselineSha === runtime?.deployedSha &&
      analysis.targetSha === remoteSha &&
      /^[a-f0-9]{64}$/.test(analysis.analysisHash);
    const ciOk = ci?.verified === true && !!remoteSha && ci.sha === remoteSha;
    const safetyOk = fresh(Date.parse(safety?.checkedAt)) && safety.blocker === null;
    const historyOk =
      fresh(production?.historyObservedAt * 1000) &&
      Array.isArray(production?.runs) &&
      !production.error &&
      !production.transportError;
    const sourceOk =
      !!repository &&
      Number.isSafeInteger(repositoryId) &&
      repositoryId > 0 &&
      repository === production?.repository &&
      repositoryId === production?.repositoryId;
    const busy = ["queued", "running"].includes(data.state?.status) || !!production?.runs?.some(productionActive);
    const ready =
      data.available === true &&
      scope === "UPDATE_AVAILABLE" &&
      runtimeOk &&
      targetOk &&
      ciOk &&
      safetyOk &&
      historyOk &&
      sourceOk &&
      !busy;
    // Ignore a routine refresh, but invalidate approval on a change to the
    // source profile, baseline, target or scope while the dialog is open.
    const approval = ready
      ? JSON.stringify([
          repositoryId,
          repository,
          release.generation,
          production.generation,
          runtime.deployedSha,
          remoteSha,
          analysis.analysisHash
        ])
      : null;
    return { scope, runtimeOk, targetOk, ciOk, safetyOk, historyOk, sourceOk, busy, approval, expiresAt };
  }

  function createProductionView({
    failedStatuses,
    warningStatuses,
    deploymentPhaseLabel,
    deploymentReason,
    productionStatusLabel,
    date
  }) {
    const hostSteps = [
      "checking_host",
      "building_image",
      "verified_backup_and_journal",
      "checkout_and_compose",
      "start_app",
      "start_manager",
      "provider_smoke_and_commit"
    ];
    const workflowStepState = step => {
      const outcome = step.conclusion || step.status;
      if (outcome === "success") return "done";
      if (["skipped", "cancelled", "neutral"].includes(outcome)) return "skipped";
      if (failedStatuses.has(outcome)) return "failed";
      if (outcome === "in_progress") return "running";
      return "waiting";
    };
    const hostStage = run =>
      hostSteps.includes(run.host?.phase)
        ? run.host.phase
        : run.journal?.findLast(event => hostSteps.includes(event.phase))?.phase;
    function productionProgress(run, status) {
      const verified = status === "deployed";
      const noChange = ["up_to_date", "no_app_changes"].includes(status);
      const failed = failedStatuses.has(status) || status === "cancelled";
      const warning = warningStatuses.has(status);
      const stage = hostStage(run);
      const hostFinished =
        verified || run.host?.phase === "post_verification_pending" || run.host?.phase === "deployed";
      const phaseState = hostFinished
        ? "done"
        : noChange
          ? "skipped"
          : failed
            ? "failed"
            : warning
              ? "unknown"
              : stage
                ? "running"
                : "waiting";
      const steps = orderedSteps(hostSteps, phase => t("host." + phase), {
        status: phaseState,
        step: stage,
        skip: noChange ? hostSteps.filter(id => id !== "checking_host") : []
      });
      const verification = (run.steps || []).find(
        step => step.name?.split(" / ").at(-1) === "Verify exact commit and tested PR evidence"
      );
      steps.unshift({
        id: "release-gate",
        label: deploymentPhaseLabel("deploy_verify_ci"),
        status: verification ? workflowStepState(verification) : stage || hostFinished || noChange ? "done" : "waiting"
      });
      const approval = steps.find(step => step.id === "checking_host");
      if (noChange) approval.status = "done";
      steps.push({
        id: "runtime",
        label: t("verify_runtime"),
        status:
          verified || (run.assessment?.activation === "verified" && run.assessment.observedSha === run.sha)
            ? "done"
            : noChange
              ? "skipped"
              : warning
                ? "unknown"
                : hostFinished && !failed
                  ? "running"
                  : "waiting"
      });
      const state =
        verified || noChange
          ? "done"
          : failed
            ? "failed"
            : warning
              ? "unknown"
              : run.status === "in_progress"
                ? "running"
                : "waiting";
      return { steps, status: state, summary: productionStatusLabel({ status }) };
    }
    function productionJournal(run) {
      const entries = (run.journal || [])
        .filter(entry => !entry.metrics)
        .map(event => {
          const message = Number.isInteger(event.buildStep)
            ? t("build_step", { step: event.buildStep, status: t("build." + event.status) })
            : [deploymentPhaseLabel(event.phase), deploymentReason(event.reason)].filter(Boolean).join(" · ");
          return message ? [event.at && date(event.at), message].filter(Boolean).join(" · ") : "";
        })
        .filter(Boolean);
      if (!entries.length || (run.host?.phase && run.journal?.at(-1)?.phase !== run.host.phase)) {
        const phase = deploymentPhaseLabel(run.host?.phase);
        if (phase) entries.push([phase, deploymentReason(run.host?.reason)].filter(Boolean).join(" · "));
      }
      return entries.join("\n");
    }
    return { productionProgress, productionJournal, hostStage };
  }
  function sourceRecovery(panel, recovery, currentSha, date) {
    panel.replaceChildren();
    panel.hidden = !recovery;
    if (!recovery) return;
    const label = key => App.t(["source_recovery", key].join("."));
    const state = recovery.stale ? "stale" : recovery.phase;
    const resolved = ["active", "rolled_back"].includes(state);
    const color = recovery.alert ? "danger" : resolved ? "success" : "warning";
    panel.className = "border rounded p-4 mb-4 bg-light-" + color;
    panel.setAttribute("role", recovery.alert ? "alert" : "status");
    const head = node("div", "d-flex flex-wrap align-items-center gap-3 mb-2");
    head.append(
      node("strong", "text-gray-900", label(state)),
      node("span", "badge bg-body text-gray-800", label("mode_" + recovery.mode)),
      node("span", "fs-8 text-gray-700", "#" + recovery.runId + " · " + recovery.attempt)
    );
    const fields = node("dl", "row g-3 mb-2");
    const shortSha = value => value?.slice(0, 8) || "—";
    const items = [
      ["serving", shortSha(currentSha)],
      [recovery.failure ? "failed" : "target", shortSha(recovery.targetSha)],
      ["baseline", shortSha(recovery.baselineSha)],
      ["attempts", recovery.attempts + " / 2"],
      ["observed", date(recovery.observedAt)]
    ];
    if (recovery.pendingSha) items.push(["pending", shortSha(recovery.pendingSha)]);
    if (recovery.nextCheck) items.push(["next_check", date(recovery.nextCheck)]);
    const explain = code => {
      const reason = code.split(":").pop();
      return [
        "main_sha_changed",
        "main_changed_before_activation",
        "public_recovery_source_ci_unverified",
        "github_ci_unavailable",
        "recovery_route_pending",
        "recovery_data_changed",
        "recovery_migration_incompatible",
        "recovery_attempts_exhausted"
      ].includes(reason)
        ? label(reason)
        : code;
    };
    if (recovery.failure)
      items.push([
        "original",
        explain(recovery.failure),
        [recovery.step, recovery.failure].filter(Boolean).join(" · ")
      ]);
    if (recovery.reason) items.push(["reason", explain(recovery.reason), recovery.reason]);
    for (const [key, value, code] of items) {
      const col = node("div", code ? "col-12 col-lg-4" : "col-6 col-lg-4");
      col.append(node("dt", "fs-8 text-gray-700", label(key)), node("dd", "fw-semibold text-break mb-0", value));
      if (code && code !== value) col.append(node("small", "text-break text-gray-700", code));
      fields.append(col);
    }
    panel.append(head, fields);
    if (!resolved)
      panel.append(
        node(
          "p",
          "mb-0 fs-7",
          label(
            recovery.alert || state === "needs_restore"
              ? "review"
              : recovery.mode === "observe"
                ? "observation"
                : "wait"
          )
        )
      );
  }

  function addToggleLabel(details, parent) {
    const label = node("span", "text-primary fs-7 fw-semibold");
    const update = () => (label.textContent = t(details.open ? "collapse" : "view"));
    update();
    details.addEventListener("toggle", update);
    parent.append(label);
  }
  function createTimeline(name, { compact = false } = {}) {
    const element = node(compact ? "details" : "section", "border rounded bg-body" + (compact ? "" : " p-4"));
    const header = node(
      compact ? "summary" : "div",
      "d-flex flex-wrap justify-content-between align-items-center gap-2" + (compact ? " cursor-pointer p-3" : "")
    );
    const title = node("span", "fw-bold fs-5");
    const statusBadge = node("span", "badge");
    statusBadge.setAttribute("role", "status");
    const percentLabel = node("span", "fs-3 fw-bolder");
    const status = node("span", "d-flex flex-wrap align-items-center gap-2");
    status.append(statusBadge, percentLabel);
    header.append(title, status);
    const notice = compact ? node("span", "w-100 fs-7 text-danger-emphasis text-break") : null;
    if (compact) {
      notice.hidden = true;
      addToggleLabel(element, status);
      header.append(notice);
    }
    const bar = node("div", "progress h-8px mt-3 mb-4");
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    const fill = node("div", "progress-bar");
    bar.append(fill);
    const list = node("ol", "list-unstyled row row-cols-1 row-cols-lg-2 g-2 mb-0");
    const body = node("div", compact ? "px-3 pb-3" : "");
    body.append(bar, list);
    element.append(header, body);
    let last;
    let wasActive;
    function render({ label = name, status, summary, steps, percent, active = false, message = "" }) {
      if (compact && active !== wasActive) {
        wasActive = active;
        element.open = active;
      }
      percent ??= Math.round(
        (100 * steps.filter(step => step.status === "done").length) /
          Math.max(1, steps.filter(step => step.status !== "skipped").length)
      );
      percent = status === "done" ? 100 : Math.max(0, Math.min(99, percent));
      const signature = JSON.stringify([label, status, summary, percent, steps, message]);
      if (signature === last) return percent;
      last = signature;
      const [tone] = states[status] || states.unknown;
      title.textContent = label;
      statusBadge.className = "badge text-wrap text-break text-start badge-light-" + tone;
      statusBadge.textContent = summary || t("states." + status);
      percentLabel.textContent = percent + "%";
      if (notice) {
        notice.textContent = message;
        notice.hidden = !message;
      }
      bar.setAttribute("aria-label", label);
      bar.setAttribute("aria-valuenow", percent);
      fill.className = "progress-bar bg-" + tone + (status === "running" ? " progress-bar-striped" : "");
      fill.style.width = percent + "%";
      list.replaceChildren(
        ...steps.map(step => {
          const [color, icon] = states[step.status] || states.unknown;
          const cell = node("li", "col");
          cell.dataset.releaseStep = step.id;
          cell.dataset.state = step.status;
          if (step.status === "running") cell.setAttribute("aria-current", "step");
          const line = node(
            "div",
            "d-flex align-items-center gap-2 rounded h-100 p-2 " +
              (step.status === "running" || step.status === "failed" ? "bg-light-" + color : "bg-light")
          );
          const mark = node("i", "ki-outline ki-" + icon + " fs-4 text-" + color);
          mark.setAttribute("aria-hidden", "true");
          const name = node("span", "flex-grow-1 text-break fw-semibold", step.label);
          const state = node("span", "badge badge-light-" + color, t("states." + step.status));
          line.append(mark, name, state);
          cell.append(line);
          return cell;
        })
      );
      return percent;
    }
    return { element, body, render };
  }
  function createLog(label) {
    const element = node("div", "rounded border bg-body");
    const toolbar = node("div", "d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2");
    toolbar.append(node("span", "fw-semibold", label));
    const latest = node("button", "btn btn-sm btn-light py-1 px-2", t("latest"));
    latest.type = "button";
    latest.disabled = true;
    toolbar.append(latest);
    const output = node("pre", "bg-light text-body fs-8 text-break overflow-auto rounded p-3 mx-2 mb-2");
    output.style.whiteSpace = "pre-wrap";
    output.style.maxHeight = "min(36vh, 20rem)";
    output.tabIndex = 0;
    output.setAttribute("aria-label", label);
    output.textContent = t("empty");
    element.append(toolbar, output);
    let text = "";
    const follow = () => (output.scrollTop = output.scrollHeight);
    latest.addEventListener("click", follow);
    const update = (value, append = false) => {
      const next = (append ? text + value : value).slice(-64000);
      if (next === text) return;
      const bottom = output.scrollHeight - output.scrollTop - output.clientHeight < 24;
      const top = output.scrollTop;
      text = next;
      output.textContent = text || t("empty");
      latest.disabled = !text;
      output.scrollTop = bottom ? output.scrollHeight : top;
    };
    return { element, output, follow, update };
  }
  function recoveryOverview({
    tab,
    vi,
    canReadUpdates,
    canReadBackups,
    canReadTasks,
    active,
    signal,
    refreshRelease,
    getOverview
  }) {
    const label = (key, vars) => App.t(["recovery_center", key].join("."), vars);
    const date = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
    const element = node("section", "card border mb-5");
    element.dataset.recoveryOverview = tab;
    const body = node("div", "card-body p-5");
    const head = node("div", "d-flex flex-wrap align-items-center gap-3 justify-content-between mb-4");
    const title = node("h3", "fs-4 mb-0", label("title"));
    const link = (text, params) => {
      const el = node("a", "fw-semibold text-break", text);
      el.href = "/admin?" + new URLSearchParams(params);
      return el;
    };
    head.append(title);
    if (canReadBackups || canReadUpdates) {
      const button = node("button", "btn btn-sm btn-light-primary", App.t("login_security.refresh"));
      button.type = "button";
      button.onclick = () => {
        void refresh();
        if (tab === "updates") void refreshRelease?.();
        else void readRelease();
      };
      head.append(button);
    }
    if (tab === "updates" && canReadBackups) head.append(link(label("backups"), { tab: "backups" }));
    if (tab === "backups" && canReadUpdates) head.append(link(label("updates"), { tab: "updates" }));
    const grid = node("div", "row g-4");
    const footer = node("div", "mt-4 text-muted fs-8 text-break");
    const next = node("div", "mt-3 fw-semibold text-break");
    next.setAttribute("role", "status");
    body.append(head, grid, next, footer);
    element.append(body);
    let summary,
      release,
      production,
      signature,
      loading = false,
      dirty = false,
      expiry;
    const connected = () => App.socket?.connected !== false;
    function render() {
      if (!active() || signal.aborted) return;
      const now = Date.now();
      const age = now - Date.parse(summary?.checkedAt);
      const current = connected() && age >= -5000 && age <= 90000;
      const runtime = release?.runtime;
      const latest = production?.runs?.[0];
      const issue = summary?.recovery;
      const releaseAge = now - Date.parse(release?.remoteObservedAt || release?.checkedAt || runtime?.verifiedAt);
      const freshRelease = connected() && releaseAge >= -5000 && releaseAge <= 90000;
      const stale =
        !connected() || !!production?.transportError || !!production?.error || (canReadUpdates && !freshRelease);
      const verified = summary?.verified;
      const key = JSON.stringify([
        summary,
        release?.remoteSha,
        release?.remoteObservedAt,
        runtime?.deployedSha,
        runtime?.verifiedAt,
        latest?.assessment?.activation,
        latest?.outcome,
        latest?.attempt,
        latest?.sha,
        latest?.runId,
        latest?.status,
        current,
        stale
      ]);
      if (signature === key) return;
      signature = key;
      const cell = (k, v, detail, params) => {
        const column = node("div", "col-12 col-sm-6 col-xl-4");
        column.dataset.recoveryMetric = k;
        const content = node("div", "bg-light rounded p-4 h-100");
        content.append(node("div", "fs-8 text-muted fw-semibold mb-2", label(k)));
        const value = v && params ? link(v, params) : node("div", "text-gray-900", v || label("unknown"));
        if (v) value.title = v;
        value.classList.add("d-block", "fs-6", "fw-bold", "text-break");
        content.append(value, node("div", "mt-1 fs-8 text-muted text-break", detail || ""));
        column.append(content);
        return column;
      };
      const cells = [];
      const sha = summary?.runtime?.sha || runtime?.deployedSha;
      const version = summary?.runtime?.version;
      // Updates already shows the running and target versions side by side.
      if (tab === "backups" || (summary?.runtime?.sha && summary.runtime.sha !== runtime?.deployedSha))
        cells.push(cell("runtime", sha?.slice(0, 12), version || date(runtime?.verifiedAt)));
      if (canReadUpdates) {
        if (tab === "backups")
          cells.push(
            cell("target", release?.remoteSha?.slice(0, 12), date(release?.remoteObservedAt), { tab: "updates" })
          );
        if (latest?.runId && latest.attempt)
          cells.push(
            cell("attempt", "#" + latest.runId + " · " + latest.attempt, latest.sha?.slice(0, 12), {
              tab: "updates",
              deployRun: latest.runId + "-" + latest.attempt
            })
          );
      }
      if (canReadBackups) {
        cells.push(
          cell("latest_local", summary?.latest, "", summary?.latest && { tab: "backups", backupId: summary.latest }),
          cell(
            "local_checked",
            verified?.id,
            date(verified?.checkedAt),
            verified && { tab: "backups", backupId: verified.id }
          )
        );
        if (tab === "backups" || summary?.offsite || summary?.lastCopy)
          cells.push(
            cell("offsite_copy", summary?.lastCopy?.id, date(summary?.lastCopy?.at)),
            cell("offsite_checked", summary?.offsite?.id, date(summary?.offsite?.checkedAt))
          );
      }
      grid.replaceChildren(...cells);
      const message = issue
        ? issue.status === "recovery_required"
          ? "rescue"
          : "in_progress"
        : summary?.dispatchHeld
          ? "dispatch_held"
          : stale || (canReadBackups && !current)
            ? "refresh_needed"
            : latest?.outcome === "recovery_required"
              ? "rescue"
              : latest?.assessment?.coordinator
                ? latest.assessment.activation === "verified"
                  ? "verified_pending"
                  : "unverified_pending"
                : canReadBackups && summary?.latest && summary.latest !== verified?.id
                  ? "verify_latest"
                  : "";
      next.classList.toggle("text-warning-emphasis", !!message);
      next.classList.toggle("d-none", !message);
      next.replaceChildren();
      if (message) next.append(document.createTextNode(label(message) + " "));
      if (summary?.dispatchHeld && canReadTasks) next.append(link(label("task"), { tab: "tasks" }));
      if (issue) {
        next.append(link(issue.id, { tab: "backups", recoveryId: issue.id }));
        if (issue.checkpoint)
          next.append(
            " · ",
            link(label("checkpoint") + " " + issue.checkpoint, { tab: "backups", backupId: issue.checkpoint })
          );
      }
      footer.textContent = canReadBackups ? label("as_of", { date: date(summary?.checkedAt) }) : "";
      footer.hidden = !canReadBackups;
      clearTimeout(expiry);
      const remaining = Math.min(current ? 90050 - age : Infinity, freshRelease ? 90050 - releaseAge : Infinity);
      if (Number.isFinite(remaining)) expiry = setTimeout(render, remaining);
    }
    let releaseVersion = 0;
    async function readRelease() {
      if (!canReadUpdates || tab !== "backups" || !active() || signal.aborted) return;
      const version = ++releaseVersion;
      try {
        const response = await App.request("/api/admin/system/updates", { signal });
        if (version !== releaseVersion || signal.aborted || !active()) return;
        const data = response?.data || response;
        release = data?.release;
        production = data?.production;
      } catch {
        if (version !== releaseVersion) return;
        release = null;
        production = null;
      }
      render();
    }
    async function refresh() {
      if (!canReadBackups || !active() || signal.aborted) return;
      if (loading) {
        dirty = true;
        return;
      }
      loading = true;
      try {
        const response = getOverview
          ? await getOverview()
          : await App.request("/api/admin/backups/overview", { signal });
        summary = response?.data || response;
      } catch {
        summary = null;
      } finally {
        loading = false;
        render();
        if (dirty) {
          dirty = false;
          void refresh();
        }
      }
    }
    function connect() {
      render();
      void refresh();
      void readRelease();
    }
    if (canReadBackups) App.socket?.on("backup:changed", refresh);
    App.socket?.on("connect", connect);
    App.socket?.on("disconnect", render);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(expiry);
        App.socket?.off("backup:changed", refresh);
        App.socket?.off("connect", connect);
        App.socket?.off("disconnect", render);
      },
      { once: true }
    );
    connect();
    return {
      element,
      refresh,
      update(data, snapshot) {
        release = data?.release;
        production = snapshot;
        render();
      }
    };
  }
  async function reviewPrune({ keep, offsite = false, request, active }) {
    if (!Number.isInteger(keep) || keep < 1 || keep > 365) throw Error(App.t("errors.validation"));
    if (!active() || !(await App.ensureRecentAuth()) || !active()) return null;
    const url = offsite ? "/api/admin/backups/offsite/prune" : "/api/admin/backups/prune";
    const issue = async body => {
      const result = await request(url, { method: "POST", body });
      return result?.data || result;
    };
    const plan = await issue({ keep, preview: true });
    if (!active()) return null;
    const label = (key, vars) => App.t(["recovery_center", key].join("."), vars);
    const retained = plan.retained.map(row => row.id + " · " + label("keep_" + row.reason));
    const text = [
      label(offsite ? "prune_offsite" : "prune_local"),
      label("prune_summary", { count: plan.items.length, size: (plan.bytes / 1024 ** 2).toFixed(2), keep }),
      label("replacement", { id: plan.replacement || label("unknown") }),
      ...plan.items.map(item => item.id),
      ...(retained.length ? [label("protected", { count: plan.retainedCount }), ...retained] : []),
      ...(plan.remaining ? [label("remaining", { count: plan.remaining })] : [])
    ].join("\n");
    if (!plan.items.length) {
      await App.alert(text);
      return null;
    }
    if (!(await App.confirm(text + "\n" + label("prune_confirm"))) || !active()) return null;
    return issue({ keep, approval: plan.approval, expiresAt: plan.expiresAt });
  }
  window.AdminReleaseProgress = {
    productionActive,
    productionReadiness,
    sourceRecovery,
    createTimeline,
    createProductionView,
    createLog,
    orderedSteps,
    addToggleLabel,
    recoveryOverview,
    reviewPrune
  };
})();
