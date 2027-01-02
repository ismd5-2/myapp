"use strict";

window.createCodeEditorPublication = ({
  App,
  alive,
  base,
  button,
  loadIdentity,
  mutate,
  node,
  notify,
  publicationHost,
  request,
  signal,
  t,
  workspace,
  changed,
  changesForRelease,
  showDiffReview,
  preview
}) => {
  let publicationPending;
  const releaseText = key => App.t(["release_progress", key].join("."));
  const logPhases = receipt => [
    "runner",
    "checks",
    ...(receipt.liveProgress ? ["tests"] : []),
    ...(receipt.mode === "check"
      ? []
      : receipt.mode === "apply"
        ? ["build", ...(receipt.liveProgress ? ["rollout"] : [])]
        : ["push"])
  ];
  const phaseLabel = (phase, receipt) =>
    t("release_phase_" + (phase === "checks" && receipt.liveProgress ? "static" : phase));
  const completed = new Set([
    "checked",
    "applied",
    "deployed",
    "published",
    "review_required",
    "review_merged",
    "review_closed"
  ]);
  const previousReceipts = new Set();
  let publicationDisplay,
    publicationVersion = 0;
  function createPublicationDisplay(id) {
    const ui = window.AdminReleaseProgress;
    const timeline = ui.createTimeline(undefined, { compact: true });
    const details = node("div", "", "text-muted d-flex flex-wrap align-items-center gap-2 my-3");
    const connection = node("div", "", "text-muted fs-8 mb-2");
    connection.setAttribute("role", "status");
    const controls = node("div", "", "nav nav-pills flex-wrap gap-1 mb-2");
    const logHost = node("div");
    timeline.body.append(details, connection, controls, logHost);
    publicationHost.replaceChildren(timeline.element);
    const views = new Map();
    let selected = "journal",
      manual = false,
      renderedReceipt,
      renderedPhases;
    const select = (phase, jump = false) => {
      selected = phase;
      for (const [key, { control }] of views) {
        control.classList.toggle("active", key === phase);
        control.setAttribute("aria-pressed", String(key === phase));
      }
      const view = views.get(phase);
      if (view && logHost.firstChild !== view.log.element) {
        logHost.replaceChildren(view.log.element);
        if (jump) view.log.follow();
      }
    };
    const render = data => {
      const { logs, ...receipt } = data;
      const signature = JSON.stringify(receipt);
      const stateChanged = signature !== renderedReceipt;
      renderedReceipt = signature;
      if (stateChanged) {
        const mode = receipt.mode || "push";
        const phases = [
          ...(mode === "push" ? ["github_app", "source_base"] : []),
          "preparing",
          "runner",
          "checks",
          ...(receipt.liveProgress ? ["tests"] : []),
          ...(mode === "apply"
            ? ["build", ...(receipt.liveProgress ? ["rollout"] : [])]
            : mode === "push"
              ? ["pushing", "create_pr", "ci", "merge", "deploy"]
              : [])
        ];
        const status = completed.has(receipt.status)
          ? "done"
          : receipt.status === "failed"
            ? "failed"
            : receipt.status === "unknown"
              ? "unknown"
              : receipt.status === "queued"
                ? "waiting"
                : "running";
        const skip =
          receipt.tests === "skipped" ? ["runner", "checks", "tests"] : receipt.unitTestsSkipped ? ["tests"] : [];
        if (mode === "apply" && receipt.status === "checked") skip.push("build", "rollout");
        if (receipt.status.startsWith("review_")) skip.push("ci", "merge", "deploy");
        if (receipt.status === "published") skip.push("deploy");
        const step = receipt.step || (status === "failed" || status === "running" ? phases[0] : null);
        timeline.render({
          label: t(mode === "apply" ? "apply_release" : mode === "check" ? "check_release" : "publish"),
          summary: t(
            mode === "apply" && receipt.status === "checked" ? "release_pending_only" : "release_" + receipt.status
          ),
          active: status === "running" || receipt.status === "queued",
          status,
          message:
            receipt.code === "publish_protected_path"
              ? t("release_publish_protected_path", { path: receipt.blockedPath })
              : receipt.pendingFiles?.length
                ? t("release_pending_files", { count: receipt.pendingFiles.length })
                : "",
          steps: ui.orderedSteps(phases, phase => phaseLabel(phase, receipt), { step, status, skip })
        });
        connection.textContent = ["done", "failed"].includes(status)
          ? ""
          : releaseText(receipt.code === "connection" || !App.socket?.connected ? "reconnecting" : "live");
        const wanted = ["journal", ...logPhases(receipt).filter(phase => !skip.includes(phase))];
        for (const phase of wanted) {
          if (views.has(phase)) {
            if (phase === "checks") views.get(phase).control.textContent = phaseLabel(phase, receipt);
            continue;
          }
          const label = phase === "journal" ? releaseText("journal") : phaseLabel(phase, receipt);
          const control = button(
            label,
            () => {
              manual = true;
              select(phase, true);
            },
            "btn btn-sm nav-link px-2 py-1"
          );
          control.dataset.editorReleaseLog = phase;
          const log = ui.createLog(label);
          views.set(phase, { control, log });
        }
        const signature = wanted.join(",");
        if (signature !== renderedPhases) {
          renderedPhases = signature;
          controls.replaceChildren(...wanted.map(phase => views.get(phase).control));
        }
        const observed = (receipt.events || []).map(event => {
          const stage = event.phase
            ? App.t(`update_management.steps.${event.phase}`)
            : event.step
              ? phaseLabel(event.step, receipt)
              : "";
          return [App.formatDateTime(event.at), t("release_" + event.status), stage].filter(Boolean).join(" · ");
        });
        if (receipt.createdAt)
          observed.unshift([App.formatDateTime(receipt.createdAt), t("release_queued")].join(" · "));
        if (!observed.length || !receipt.events?.length) {
          observed.push(
            [t("release_" + receipt.status), receipt.step && phaseLabel(receipt.step, receipt)]
              .filter(Boolean)
              .join(" · ")
          );
        }
        views.get("journal").log.update(observed.join("\n"));
        const runningLog = step === "pushing" ? "push" : step;
        select(
          !manual && status === "running" && wanted.includes(runningLog)
            ? runningLog
            : wanted.includes(selected)
              ? selected
              : "journal",
          true
        );
        renderPublicationDetails(details, receipt);
      }
      if (logs)
        for (const [phase, log] of Object.entries(logs)) {
          if (!Array.isArray(log?.lines)) continue;
          const text = log.lines.join("\n");
          views.get(phase)?.log.update(log.truncated ? t("release_log_truncated") + "\n" + text : text);
        }
    };
    return {
      id,
      render,
      reconnecting: () => {
        if (connection.textContent) connection.textContent = releaseText("reconnecting");
      },
      connected: () => {
        if (connection.textContent) connection.textContent = releaseText("live");
      }
    };
  }
  function renderPublication(data) {
    if (!alive() || !publicationHost) return;
    if (!data?.status || !data.id) {
      if (data?.status === "unchanged") App.toast(t("release_unchanged"));
      return;
    }
    if (publicationDisplay?.id !== data.id) {
      if (publicationDisplay) previousReceipts.add(publicationDisplay.id);
      publicationDisplay = createPublicationDisplay(data.id);
    }
    publicationDisplay.render(data);
  }
  function renderPublicationDetails(host, data) {
    host.replaceChildren();
    if (data.code && data.code !== "publish_protected_path")
      host.append(node("span", t("release_" + data.code), "text-warning-emphasis"));
    if (data.failure?.reason) {
      const label = (group, code) => {
        if (!/^[a-z0-9_.-]{1,95}$/.test(code || "")) return "";
        const key = `update_management.${group}.${code}`;
        const translated = App.t(key);
        return translated === key ? code : translated;
      };
      host.append(
        node(
          "div",
          App.t("update_management.action_error", {
            step: label("steps", data.failure.step),
            reason: label("reasons", data.failure.reason),
            http:
              Number.isInteger(data.failure.httpStatus) && data.failure.httpStatus > 0
                ? " (HTTP " + data.failure.httpStatus + ")"
                : ""
          }),
          "text-break"
        )
      );
      const settings = node("a", App.t("update_management.app.open_settings"), "btn btn-sm btn-light-primary mt-2");
      settings.href = "/admin?tab=core&coreTab=githubCenter&githubConfig=1";
      host.append(settings);
    }
    if (data.repository && data.branch) host.append(node("span", data.repository + " · " + data.branch, "text-break"));
    if (Array.isArray(data.pendingFiles) && data.pendingFiles.length) {
      const pending = node("details", "", "w-100");
      pending.append(node("summary", t("release_pending_files", { count: data.pendingFiles.length })));
      for (const filename of data.pendingFiles) pending.append(node("div", filename, "fs-7 text-break"));
      host.append(pending);
    }
    if (data.tests) host.append(node("span", t("release_tests_" + data.tests)));
    if (data.retryable) host.append(node("span", t("release_resume_pr")));
    if (Number.isInteger(data.exitStatus))
      host.append(node("span", t("release_exit_status", { code: data.exitStatus })));
    if (data.id) host.append(node("code", t("release_receipt", { id: data.id }), "text-break"));
    if (data.sha) host.append(node("code", data.sha.slice(0, 12)));
    if (data.mergeSha) host.append(node("code", data.mergeSha.slice(0, 12)));
    for (const [key, value] of [
      ["pull_request", data.url],
      ["ci_link", data.ciUrl]
    ]) {
      if (!value || !/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}\//.test(value))
        continue;
      const link = node("a", t(key), "me-3");
      link.href = value;
      link.target = "_blank";
      link.rel = "noopener";
      host.append(link);
    }
  }
  function appendReceiptLogs(host, receipt) {
    const phases = logPhases(receipt);
    for (const phase of phases) {
      const detail = node("details", "", "my-2");
      const output = node("pre", "", "text-break bg-light rounded p-3 mb-1");
      output.style.whiteSpace = "pre-wrap";
      const more = button(t("release_log_more"), () => page().catch(notify), "btn btn-sm btn-light");
      more.hidden = true;
      let offset = 0;
      let pending = false;
      async function page() {
        if (pending || offset === null) return;
        pending = true;
        more.disabled = true;
        try {
          const data = await request(
            base + "/publication/log?" + new URLSearchParams({ id: receipt.id, phase, offset }),
            {
              signal: signal.signal
            }
          );
          if (!alive()) return;
          if (offset === 0) output.textContent = data.truncated ? t("release_log_truncated") + "\n" : "";
          output.textContent += data.lines.length ? data.lines.join("\n") + "\n" : t("release_log_empty");
          offset = data.lines.length ? data.next : 0;
          more.hidden = offset === null || !data.lines.length;
        } finally {
          pending = false;
          more.disabled = false;
        }
      }
      detail.append(node("summary", phaseLabel(phase, receipt), "cursor-pointer fw-semibold"), output, more);
      detail.addEventListener("toggle", () => {
        if (detail.open && offset === 0) page().catch(notify);
      });
      host.append(detail);
    }
  }
  function loadPublication() {
    if (!publicationPending) {
      const version = publicationVersion;
      publicationPending = request(base + "/publication", { signal: signal.signal })
        .then(data => {
          if (version === publicationVersion) renderPublication(data);
          return data;
        })
        .finally(() => {
          publicationPending = null;
        });
    }
    return publicationPending;
  }
  function onPublication(data) {
    if ((data.workspace || "") !== workspace) return;
    if (previousReceipts.has(data?.id)) return;
    publicationVersion++;
    renderPublication(data);
    if (["deployed", "published", "applied", "review_merged"].includes(data?.status)) loadIdentity().catch(() => {});
  }
  function onPublicationConnect() {
    publicationDisplay?.connected();
    loadPublication().catch(notify);
    loadIdentity().catch(() => {});
  }
  function onPublicationDisconnect() {
    publicationDisplay?.reconnecting();
  }
  async function submitPublication(action, payload) {
    const version = publicationVersion;
    const data = await mutate(action, payload);
    if (data && (version === publicationVersion || publicationDisplay?.id !== data.id)) {
      publicationVersion++;
      renderPublication(data);
    }
  }
  async function checkRelease() {
    const changes = await changesForRelease();
    if (!changes) return;
    await submitPublication("check-release", {
      revision: changes.revision,
      ...(changes.selected ? { selected: changes.selected } : {})
    });
  }
  async function reviewRelease({ files, baseSha, runtimeSha, revision, retry, selected }, target) {
    const summary = node("div", "", "text-start text-break");
    const reads = new AbortController();
    const disposeDiffs = [];
    summary.append(
      node(
        "p",
        t("release_workspace_versions", {
          base: baseSha?.slice(0, 12) || "—",
          runtime: runtimeSha?.slice(0, 12) || "—",
          count: files.length
        })
      )
    );
    if (target) summary.append(node("p", target.repository + " · " + target.branch, "fw-semibold"));
    if (selected) summary.append(node("p", t("partial_review"), "fw-semibold text-warning"));
    for (const file of files)
      showDiffReview(
        summary,
        t("change_" + file.action) + " · " + file.path,
        () => request(base + "/git/diff?" + new URLSearchParams({ path: file.path }), { signal: reads.signal }),
        reads,
        disposeDiffs
      );
    const options = {
      title: t(target ? "publish" : "apply_release_title"),
      html: summary,
      showCancelButton: true,
      confirmButtonText: t(target ? "publish" : "apply_release"),
      cancelButtonText: t("apply_cancel")
    };
    if (target) {
      const resume = retry?.repository === target.repository;
      const details = node("div", "", "mt-4");
      if (resume) details.append(node("p", t("release_commit_locked"), "text-muted"));
      if (!resume || retry.commitMessage) {
        const message = node("input", "", "form-control");
        message.type = "text";
        message.id = "code-editor-commit-message";
        message.name = "commitMessage";
        message.required = !resume;
        message.readOnly = resume;
        message.value = resume ? retry.commitMessage : "";
        const messageLabel = node("label", t("release_commit_message"), "form-label");
        messageLabel.htmlFor = message.id;
        const description = node("textarea", "", "form-control");
        description.id = "code-editor-commit-description";
        description.name = "commitDescription";
        description.rows = 4;
        description.readOnly = resume;
        description.value = resume ? retry.commitDescription || "" : "";
        const descriptionLabel = node("label", t("release_commit_description"), "form-label mt-3");
        descriptionLabel.htmlFor = description.id;
        details.append(messageLabel, message, descriptionLabel, description);
        if (!resume)
          options.preConfirm = () => {
            const commitMessage = message.value.trim();
            const commitDescription = description.value.trim();
            if (!commitMessage || [...commitMessage].length > 120 || [...commitDescription].length > 4000) {
              window.Swal.showValidationMessage(t("release_publish_commit_details"));
              (!commitMessage || [...commitMessage].length > 120 ? message : description).focus();
              return false;
            }
            return { commitMessage, commitDescription };
          };
      }
      summary.append(details);
    } else {
      const previewStatus = preview.status;
      if (previewStatus.revision) {
        summary.append(
          node(
            "p",
            t(previewStatus.releaseRevision === revision ? "preview_review_match" : "preview_review_stale", {
              preview: previewStatus.revision.slice(0, 12),
              release: revision?.slice(0, 12)
            }),
            "text-muted"
          )
        );
        if (previewStatus.pending?.length) {
          summary.append(node("p", t("preview_review_pending"), "fw-semibold"));
          for (const file of previewStatus.pending) summary.append(node("div", file, "fs-7"));
        }
      }
      summary.append(node("p", t("apply_required_tests"), "text-muted mt-3 mb-0"));
    }
    try {
      return await window.Swal.fire(options);
    } finally {
      reads.abort();
      disposeDiffs.forEach(dispose => dispose());
    }
  }
  async function showPublicationHistory() {
    const entries = await request(base + "/publication/history", { signal: signal.signal });
    if (!alive()) return;
    const list = node("div", "", "text-start text-break");
    for (const entry of entries) {
      const labels = [
        t("release_" + entry.status),
        entry.runtimeSha || entry.mergeSha || entry.sha,
        App.formatDateTime(entry.updatedAt)
      ].filter(Boolean);
      const detail = node("details", "", "my-2");
      detail.append(node("summary", labels.join(" · ")));
      if (entry.id) detail.append(node("code", t("release_receipt", { id: entry.id }), "d-block"));
      for (const filename of entry.files || []) detail.append(node("div", filename, "fs-7"));
      if (entry.id) appendReceiptLogs(detail, entry);
      if (["applied", "deployed"].includes(entry.status) && /^[a-f0-9]{40}$/.test(entry.baseSha || "")) {
        const link = node("a", t("release_open_rollback"), "btn btn-sm btn-light my-2");
        link.href = "/admin?tab=updates&rollbackSha=" + entry.baseSha;
        detail.append(link);
      }
      list.append(detail);
    }
    if (!entries.length) list.append(node("p", t("empty")));
    await window.Swal.fire({ title: t("publication_history"), html: list });
  }
  async function applyRelease() {
    const changes = await changesForRelease(true);
    if (!changes) return;
    const selection = await reviewRelease(changes);
    if (!selection?.isConfirmed || !alive()) return;
    if (changed()) {
      App.toast(t("save_all_first"), true);
      return;
    }
    await submitPublication("apply", { revision: changes.revision, runTests: true });
  }
  async function publish() {
    const changes = await changesForRelease();
    if (!changes) return;
    const target = await request(base + "/publication/target", { signal: signal.signal });
    if (!alive()) return;
    const selection = await reviewRelease(changes, target);
    if (!selection?.isConfirmed || !alive()) return;
    if (changed()) {
      App.toast(t("save_all_first"), true);
      return;
    }
    await submitPublication("publish", {
      revision: changes.revision,
      repository: target.repository,
      ...(changes.selected ? { selected: changes.selected } : {}),
      ...selection.value
    });
  }

  return {
    loadPublication,
    checkRelease,
    showPublicationHistory,
    publish,
    applyRelease,
    subscribe() {
      App.socket?.on("code-editor:publication", onPublication);
      App.socket?.on("connect", onPublicationConnect);
      App.socket?.on("disconnect", onPublicationDisconnect);
    },
    cleanup() {
      App.socket?.off("code-editor:publication", onPublication);
      App.socket?.off("connect", onPublicationConnect);
      App.socket?.off("disconnect", onPublicationDisconnect);
    }
  };
};
