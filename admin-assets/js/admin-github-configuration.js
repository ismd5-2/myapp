"use strict";

window.renderGithubConfiguration = (host, { vi, has, onActivated }) => {
  const canSetup = has("updates.write") && has("secrets.write");
  const socket = App.socket;
  let disposed = false;
  let setupSnapshot = null;
  let productionSnapshot = null;
  const active = () => !disposed && host.isConnected;
  const request = (path, options) => App.request("/api/admin/system/updates" + path, options);
  const toast = (...args) => {
    if (active()) App.toast(...args);
  };
  const node = (tag, text = "", cls = "") => {
    const element = document.createElement(tag);
    element.textContent = text;
    if (cls) element.className = cls;
    return element;
  };
  const short = value => String(value || "").slice(0, 8) || "—";
  const date = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");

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
  const setupStatus = node("div", "", "text-muted mb-3");
  setupStatus.setAttribute("role", "status");
  const setupDetails = node("div", "", "mb-3");
  const observerInfo = node("div", "", "mb-3 text-muted text-break");
  observerInfo.hidden = true;
  observerInfo.setAttribute("role", "status");
  let observerRead, observerKey;
  async function readObserver(key) {
    if (!has("updates.read") || !active() || key === observerKey) return;
    observerKey = key;
    observerRead?.abort();
    const controller = new AbortController();
    observerRead = controller;
    const set = (text, cls = "text-muted") => {
      if (!active() || controller.signal.aborted) return;
      observerInfo.textContent = text;
      observerInfo.className = "mb-3 text-break " + cls;
      observerInfo.hidden = !text;
    };
    const observerText = (name, vars) => App.t(`frontend.admin_updates.ci.${name}`, vars);
    try {
      const response = await request("/ci/coordinator", { signal: controller.signal });
      const state = response?.data || response;
      if (state.available && state.provider === "github_actions") {
        set(observerText("hosted_observer_connected") + " · " + state.context.repository);
      } else if (state.observerSync === "applied" && state.context && state.observerDesired) {
        const revision = value => [value.sourceRevision, value.appRevision || "—"].join(" / ");
        set(
          observerText("observer_revisions", {
            desired: revision(state.observerDesired),
            applied: revision(state.context),
            time: date(new Date(state.context.verifiedAt * 1000).toISOString())
          })
        );
      } else if (state.observerDesired?.available) {
        set(
          observerText("observer_sync_pending") +
            " " +
            observerText("observer_desired", {
              repository: state.observerDesired.repository,
              revision: state.observerDesired.sourceRevision,
              app: state.observerDesired.appId
            }),
          "text-warning"
        );
      } else if (state.reason === "observer_context_unavailable")
        set(observerText("observer_context_unavailable"), "text-warning");
      else if (state.reason === "stale" && !observerInfo.hidden) set(observerText("snapshot_expired"), "text-warning");
      else set("");
    } catch {
      if (!observerInfo.hidden) set(observerText("coordinator_unavailable"), "text-warning");
    }
  }

  const setupCard = node("section", "", "card border mb-5");
  const setupBody = node("div", "", "card-body");
  const setupText = (key, vars) => App.t(`update_management.setup.${key}`, vars);
  const setupIdentity = node("div", "", "d-flex flex-column flex-sm-row flex-wrap gap-2 gap-sm-5 mb-3 text-break");
  const setupMismatch = node("div", "", "alert alert-warning py-3 mb-3 text-break");
  setupMismatch.hidden = true;
  const setupRepository = node("input", "", "form-control form-control-sm");
  setupRepository.type = "text";
  setupRepository.id = "github-center-repository";
  setupRepository.maxLength = 140;
  setupRepository.value = "";
  let repositoryEdited = false;
  const setupLabel = node("label", setupText("requested_repository"), "form-label");
  setupLabel.htmlFor = setupRepository.id;
  const repositoryCatalog = node("details", "", "border rounded p-3 mb-3");
  repositoryCatalog.dataset.repositoryCatalog = "1";
  const catalogText = key => setupText("catalog_" + key);
  const catalogConnection = node("select", "", "form-select form-select-sm w-auto");
  catalogConnection.setAttribute("aria-label", catalogText("connection"));
  for (const value of canSetup ? ["active", "draft"] : ["active"]) {
    const option = node("option", catalogText(value));
    option.value = value;
    catalogConnection.append(option);
  }
  catalogConnection.value = "active";
  const catalogFilter = node("input", "", "form-control form-control-sm");
  catalogFilter.type = "search";
  catalogFilter.placeholder = catalogText("search");
  catalogFilter.setAttribute("aria-label", catalogText("search"));
  const catalogVisibility = node("select", "", "form-select form-select-sm w-auto");
  catalogVisibility.setAttribute("aria-label", catalogText("visibility"));
  for (const value of ["all", "public", "private"]) {
    const option = node("option", catalogText(value));
    option.value = value;
    catalogVisibility.append(option);
  }
  catalogVisibility.value = "all";
  const catalogList = node("div", "", "d-grid gap-2 my-2");
  const catalogStatus = node("div", "", "text-muted small text-break");
  catalogStatus.setAttribute("role", "status");
  const catalogEvidence = node("div", "", "small my-2 text-break");
  const sourceCurrent = node("div", "", "small mt-3 text-break");
  const sourceDraft = node("div", "", "small mt-3 text-break");
  if (canSetup) {
    sourceCurrent.setAttribute("role", "status");
    sourceDraft.setAttribute("role", "status");
  }
  const catalogButtons = node("div", "", "d-flex flex-wrap gap-2 mt-2");
  const catalogPrevious = node("button", catalogText("previous"), "btn btn-sm btn-light");
  const catalogNext = node("button", catalogText("next"), "btn btn-sm btn-light");
  const catalogReload = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light");
  catalogButtons.append(catalogPrevious, catalogNext, catalogReload);
  const catalogToolbar = node("div", "", "d-flex flex-wrap gap-2 my-2");
  catalogToolbar.append(catalogConnection, catalogVisibility, catalogFilter);
  repositoryCatalog.append(
    node("summary", catalogText("title"), "fw-semibold"),
    catalogToolbar,
    catalogStatus,
    catalogList,
    catalogButtons,
    catalogEvidence
  );
  if (canSetup) repositoryCatalog.append(sourceCurrent, sourceDraft);
  let catalogPage = null;
  let catalogRead = null;

  let sourceState = null;
  let sourceReader = null;
  let sourceBusy = false;
  let sourceAttempt = null;

  function renderSourceApproval(container, approval) {
    const status = approval?.status;
    if (!["missing", "invalid", "unavailable", "mismatch", "expired", "verified"].includes(status)) return;
    container.append(
      node(
        "div",
        catalogText("source_approval_" + status),
        status === "verified" ? "text-muted mt-2" : "text-warning mt-2"
      )
    );
  }

  function renderCurrentSource() {
    sourceCurrent.replaceChildren();
    const current = sourceState?.current;
    if (!current) return;
    sourceCurrent.append(
      node("div", catalogText("current_source"), "fw-semibold"),
      node(
        "div",
        [
          current.repository,
          current.visibility && catalogText(current.visibility),
          catalogText("current_" + current.status)
        ]
          .filter(Boolean)
          .join(" · ")
      )
    );
    if (current.mainSha)
      sourceCurrent.append(
        node(
          "div",
          catalogText("current_main") +
            " " +
            short(current.mainSha) +
            " · " +
            date(new Date(current.checkedAt * 1000).toISOString()),
          "text-muted"
        )
      );
    if (current.connectionSha)
      sourceCurrent.append(
        node(
          "div",
          catalogText("current_connection") +
            " " +
            short(current.connectionSha) +
            " · #" +
            current.runId +
            "/" +
            current.attempt,
          "text-muted"
        )
      );
    if (current.failure) sourceCurrent.append(node("div", operationError(current.failure), "text-danger"));
    if (["unverified", "verified", "stale"].includes(current.status)) {
      const verify = node("button", catalogText("verify_current"), "btn btn-sm btn-light-primary mt-2");
      verify.type = "button";
      verify.disabled = sourceBusy;
      verify.onclick = () => changeSourceDraft({ action: "verify-current" }, verify);
      sourceCurrent.append(verify);
    }
    const previous = sourceState.previous;
    if (previous) {
      const evidence = [
        previous.repository,
        previous.connectionSha && short(previous.connectionSha) + " · #" + previous.runId + "/" + previous.attempt,
        catalogText("previous_" + previous.status)
      ].filter(Boolean);
      if (previous.expiresAt)
        evidence.push(
          catalogText("previous_retained_until") + " " + date(new Date(previous.expiresAt * 1000).toISOString())
        );
      sourceCurrent.append(
        node("div", catalogText("previous_source"), "fw-semibold mt-3"),
        node("div", evidence.join(" · "), "text-break")
      );
      if (previous.failure) sourceCurrent.append(node("div", operationError(previous.failure), "text-danger"));
    }
  }

  function renderSourceDraft() {
    renderCurrentSource();
    sourceDraft.replaceChildren();
    const draft = sourceState?.draft;
    if (!draft) return;
    const label = [
      catalogText("saved_draft"),
      draft.repository.repository,
      catalogText(draft.repository.visibility),
      short(draft.mainSha),
      draft.stale ? catalogText("draft_stale") : ""
    ]
      .filter(Boolean)
      .join(" · ");
    sourceDraft.append(node("div", label, "fw-semibold"));
    const review = node("button", catalogText("review_draft"), "btn btn-sm btn-light-primary mt-2 me-2");
    review.type = "button";
    review.disabled = sourceBusy;
    review.onclick = () => {
      catalogConnection.value = draft.source;
      catalogPage = null;
      return loadCatalog(1, draft.repository.repositoryId);
    };
    const discard = node("button", catalogText("discard_draft"), "btn btn-sm btn-light mt-2");
    discard.type = "button";
    discard.disabled = sourceBusy;
    discard.onclick = () => changeSourceDraft({ action: "discard" }, discard);
    sourceDraft.append(review, discard);
    if (sourceState.current?.status === "verified" && !draft.stale) {
      const prepare = node("button", catalogText("prepare_transition"), "btn btn-sm btn-light-primary mt-2 ms-2");
      prepare.type = "button";
      prepare.disabled = sourceBusy;
      prepare.onclick = () => changeSourceDraft({ action: "prepare-transition" }, prepare);
      sourceDraft.append(prepare);
    } else {
      sourceDraft.append(node("div", catalogText("transition_prerequisites"), "text-muted mt-2"));
    }
    const transition = sourceState.transition;
    if (!transition) return;
    const notes = [
      catalogText("transition_runtime") + " " + short(transition.runtimeSha),
      catalogText("transition_target") + " " + short(transition.targetSha),
      catalogText("transition_" + transition.history),
      catalogText(transition.githubChecksPassed ? "transition_checks_passed" : "transition_checks_failed"),
      date(new Date(transition.checkedAt * 1000).toISOString())
    ];
    if (transition.stale) notes.push(catalogText("transition_stale"));
    sourceDraft.append(
      node("div", notes.join(" · "), "text-break mt-2"),
      node("div", catalogText("transition_pending"), "text-muted")
    );
    if (!transition.stale && transition.githubChecksPassed && ["identical", "ancestor"].includes(transition.history)) {
      const connect = node("button", catalogText("check_destination"), "btn btn-sm btn-light-primary mt-2");
      connect.type = "button";
      connect.disabled = sourceBusy;
      connect.onclick = () => changeSourceDraft({ action: "check-destination" }, connect);
      sourceDraft.append(connect);
    }
    if (!transition.stale) renderSourceApproval(sourceDraft, transition.sourceApproval);
    if (transition.connectionCheckedAt) {
      sourceDraft.append(
        node(
          "div",
          catalogText(
            transition.gitSshRequired && !transition.gitSsh ? "destination_github_checked" : "destination_checked_at"
          ) +
            " · " +
            date(new Date(transition.connectionCheckedAt * 1000).toISOString()),
          transition.stale ? "text-warning mt-2" : "text-muted mt-2"
        )
      );
      if (!transition.stale && transition.releasePolicyReason) {
        sourceDraft.append(
          node(
            "div",
            catalogText("release_policy_blocked") +
              " " +
              App.t(`update_management.reasons.${transition.releasePolicyReason}`),
            "text-warning text-break mt-2"
          )
        );
      }
      if (!transition.stale && transition.gitSsh) {
        sourceDraft.append(node("div", catalogText("destination_ssh_verified"), "text-muted mt-2"));
      }
      if (transition.canCheckActions === true) {
        const check = transition.actions;
        const states = ["queued", "unconfirmed", "running", "verified", "unverified", "failed"];
        if (states.includes(check?.status)) {
          const detail = node(
            "div",
            catalogText("actions_" + check.status) + (check.runId ? " · #" + check.runId + "/" + check.attempt : ""),
            ["unconfirmed", "unverified", "failed"].includes(check.status) ? "text-warning mt-2" : "text-muted mt-2"
          );
          const repository = draft.repository.repository;
          const link = githubRunLink({
            repository,
            runId: check.runId,
            url: "https://github.com/" + repository + "/actions/runs/" + check.runId
          });
          if (link) detail.append(link);
          sourceDraft.append(detail);
        }
        const actions = node(
          "button",
          catalogText(check ? "refresh_actions" : "check_actions"),
          "btn btn-sm btn-light-primary mt-2 me-2"
        );
        actions.type = "button";
        actions.disabled = sourceBusy;
        actions.onclick = () => changeSourceDraft({ action: "check-actions" }, actions);
        sourceDraft.append(actions);
      }
      if (transition.canStage === true && !transition.stale && !transition.releasePolicyReason) {
        const restore = Number.isSafeInteger(transition.restoreRevision);
        const stage = node(
          "button",
          restore ? setupText("restore") : catalogText("stage_verified"),
          "btn btn-sm btn-light-primary mt-2"
        );
        stage.type = "button";
        stage.disabled = sourceBusy || setupBusy;
        stage.onclick = () => submitSetup(restore ? "restore" : "stage", stage, sourceState);
        sourceDraft.append(stage);
      }
    }
  }

  async function readSourceDraft() {
    if (!canSetup || sourceBusy) return;
    sourceReader?.abort();
    const controller = new AbortController();
    sourceReader = controller;
    try {
      const response = await request("/repository-source", { signal: controller.signal });
      if (active() && !controller.signal.aborted) {
        sourceState = response?.data || response;
        renderSourceDraft();
      }
    } catch (error) {
      if (active() && !controller.signal.aborted)
        sourceDraft.replaceChildren(node("div", error.message, "text-danger"));
    } finally {
      if (sourceReader === controller) sourceReader = null;
    }
  }

  async function changeSourceDraft(input, button) {
    if (!canSetup || sourceBusy || !active()) return;
    sourceBusy = true;
    button.disabled = true;
    sourceReader?.abort();
    try {
      if (input.action === "discard" && !(await App.confirm(catalogText("confirm_discard")))) return;
      if (!(await App.ensureRecentAuth()) || !active()) return;
      if (!Number.isSafeInteger(sourceState?.revision)) {
        const response = await request("/repository-source");
        if (!active()) return;
        sourceState = response?.data || response;
      }
      const body = { ...input, revision: sourceState.revision };
      const signature = JSON.stringify(body);
      if (sourceAttempt?.signature !== signature)
        sourceAttempt = { signature, operationId: crypto.randomUUID().replaceAll("-", "") };
      const response = await request("/repository-source", {
        method: "POST",
        body: { ...body, operationId: sourceAttempt.operationId }
      });
      if (!active()) return;
      sourceState = response?.data || response;
      sourceAttempt = null;
      const result = {
        save: "saved",
        discard: "discarded",
        "verify-current": "current_verified",
        "prepare-transition": "transition_recorded",
        "check-destination": "destination_recorded",
        "check-actions": "actions_updated"
      };
      toast(catalogText(result[input.action]));
    } catch (error) {
      toast(error.message, true);
      if (error.status === 409) sourceState = null;
    } finally {
      sourceBusy = false;
      if (active()) {
        button.disabled = false;
        renderSourceDraft();
        if (!sourceState) void readSourceDraft();
      }
    }
  }

  function renderCatalog() {
    catalogList.replaceChildren();
    const search = catalogFilter.value.trim().toLowerCase();
    const visibility = catalogVisibility.value;
    for (const repository of catalogPage?.repositories || []) {
      if (visibility !== "all" && repository.visibility !== visibility) continue;
      if (!repository.repository.toLowerCase().includes(search)) continue;
      const button = node("button", repository.repository, "btn btn-sm btn-light text-start text-break");
      button.type = "button";
      button.append(node("span", " · " + catalogText(repository.visibility), "text-muted"));
      button.dataset.repositoryId = repository.repositoryId;
      button.onclick = () => loadCatalog(1, repository.repositoryId);
      catalogList.append(button);
    }
    if (catalogPage && !catalogList.children.length)
      catalogList.append(node("div", catalogText("empty"), "text-muted small"));
    catalogPrevious.disabled = !!catalogRead || !(catalogPage?.page > 1);
    catalogNext.disabled = !!catalogRead || !catalogPage?.hasNext;
  }

  let appSelection;
  async function loadCatalog(page, repositoryId) {
    if (appBusy) return;
    const revision = appSnapshot?.revision;
    appSelection = null;
    catalogRead?.abort();
    const controller = new AbortController();
    catalogRead = controller;
    const source = catalogConnection.value;
    if (repositoryId && source === "draft" && !appSnapshot?.active?.repositoryId && appSnapshot?.draft)
      appSelection = { revision, repositoryId: Number(repositoryId), ready: false };
    appControls();
    if (!repositoryId) catalogPage = null;
    const query = new URLSearchParams({ source, page: String(page) });
    if (repositoryId) query.set("repositoryId", repositoryId);
    catalogEvidence.replaceChildren();
    catalogStatus.textContent = catalogText("loading");
    renderCatalog();
    try {
      const response = await request("/repositories?" + query, { signal: controller.signal });
      if (!active() || controller.signal.aborted || (source === "draft" && revision !== appSnapshot?.revision)) return;
      const data = response?.data || response;
      if (!repositoryId) {
        catalogPage = data;
        catalogStatus.textContent =
          catalogText("page") + " " + data.page + " · " + catalogText("installation") + " #" + data.installationId;
        return;
      }
      const repository = data.repository;
      catalogStatus.textContent = catalogText("checked");
      if (source !== "active" || repository.repository !== setupSnapshot?.identity?.canonicalName)
        catalogEvidence.append(node("div", catalogText("candidate"), "text-muted"));
      catalogEvidence.append(
        node("strong", repository.repository + " · " + catalogText(repository.visibility)),
        node("div", "#" + repository.repositoryId + " · " + repository.owner + " #" + repository.ownerId),
        node("div", catalogText("branch") + " " + repository.defaultBranch + " · " + short(data.mainSha))
      );
      if (repository.blocker) {
        catalogEvidence.append(node("div", setupReasonText(repository.blocker), "text-danger"));
        return;
      }
      if (
        appSelection &&
        data.source === source &&
        data.installationId === appSnapshot?.draft?.installationId &&
        Number(repository.repositoryId) === appSelection.repositoryId &&
        Number.isSafeInteger(appSelection.repositoryId) &&
        appSelection.repositoryId > 0
      )
        appSelection.ready = true;
      for (const [key, passed] of Object.entries(data.checks || {})) {
        catalogEvidence.append(
          node("div", catalogText(key) + " · " + catalogText(passed ? "pass" : "fail"), passed ? "" : "text-warning")
        );
      }
      renderSourceApproval(catalogEvidence, data.sourceApproval);
      if (canSetup && data.selection) {
        const save = node("button", catalogText("save_draft"), "btn btn-sm btn-light-primary mt-2 me-2");
        save.type = "button";
        save.onclick = () =>
          changeSourceDraft(
            { action: "save", source, repositoryId: repository.repositoryId, selection: data.selection },
            save
          );
        catalogEvidence.append(save);
      }
      if (
        canSetup &&
        source === "active" &&
        data.checks?.protectedMain &&
        data.checks.deployWorkflow &&
        data.checks.connectionWorkflow &&
        (repository.visibility !== "public" || data.checks.publicEnvironment) &&
        repository.repository === setupSnapshot?.identity?.canonicalName
      ) {
        const use = node("button", catalogText("use"), "btn btn-sm btn-light-primary mt-2");
        use.type = "button";
        use.onclick = () => {
          repositoryEdited = true;
          setupRepository.value = repository.repository;
          updateSetupControls();
        };
        catalogEvidence.append(use);
      }
    } catch (error) {
      if (active() && !controller.signal.aborted) catalogStatus.textContent = error.message;
    } finally {
      if (catalogRead === controller) {
        catalogRead = null;
        if (active()) {
          renderCatalog();
          appControls();
        }
      }
    }
  }

  repositoryCatalog.ontoggle = () => {
    if (repositoryCatalog.open) {
      if (!catalogPage && !catalogRead) void loadCatalog(1);
      void readSourceDraft();
    }
    if (!repositoryCatalog.open) catalogRead?.abort();
  };
  catalogConnection.onchange = () => loadCatalog(1);
  catalogFilter.oninput = catalogVisibility.onchange = renderCatalog;
  catalogPrevious.onclick = () => loadCatalog(catalogPage.page - 1);
  catalogNext.onclick = () => loadCatalog(catalogPage.page + 1);
  catalogReload.onclick = () => loadCatalog(catalogPage?.page || 1);

  const setupStage = node("button", productionLabel("setup_repository"), "btn btn-sm btn-light-primary");
  const setupCheck = node("button", setupText("check"), "btn btn-sm btn-light-primary");
  const setupReplace = node("button", setupText("replace"), "btn btn-sm btn-light-warning");
  const setupActivate = node("button", productionLabel("activate_profile"), "btn btn-sm btn-primary");
  const setupRestore = node("button", setupText("restore"), "btn btn-sm btn-light-warning");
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
    setupRestore,
    setupActivate,
    setupRetry,
    setupCancel,
    setupRefresh,
    setupUseCanonical
  ])
    button.type = "button";
  const setupButtons = node("div", "", "d-flex flex-wrap gap-2 my-3");
  if (canSetup)
    setupButtons.append(setupStage, setupCheck, setupRetry, setupActivate, setupCancel, setupReplace, setupRestore);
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
    observerInfo,
    setupDetails,
    repositoryCatalog
  );
  setupCard.append(setupBody);
  setupCard.dataset.productionSetup = "1";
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
  let appRead;
  let appBusy = false;
  let appDirty = false;
  let appAttempt = null;
  const appControls = () => {
    const selection = appSelection?.revision === appSnapshot?.revision ? appSelection : null;
    catalogConnection.disabled = appBusy;
    for (const input of [appId, installationId, appPem, appFile]) input.disabled = appBusy || !!appSnapshot?.pending;
    for (const [action, button] of Object.entries(appActions))
      button.disabled =
        appBusy ||
        (!!appSnapshot?.pending && action !== "refresh" && action !== appSnapshot.pending.action) ||
        (action !== "refresh" && !appSnapshot) ||
        (["test", "apply"].includes(action) && !appSnapshot?.draft) ||
        (["test", "apply"].includes(action) && selection && !selection.ready) ||
        (action === "apply" &&
          (!appSnapshot?.draft?.verifiedAt ||
            (selection && selection.repositoryId !== Number(appSnapshot.draft.repositoryId)))) ||
        (action === "restore" && !appSnapshot?.canRestore);
  };
  const renderApp = data => {
    if (!data || (appSnapshot && data.revision < appSnapshot.revision)) return;
    if (appSelection && appSelection.revision !== data.revision) appSelection = null;
    appSnapshot = data;
    const value = data.draft || data.active || {};
    if (!appDirty) {
      appId.value = value.appId || "";
      installationId.value = value.installationId || "";
    }
    appInfo.textContent =
      appText(data.hasKey ? "configured" : "missing") +
      (value.repository ? " · " + value.repository : "") +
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
    appRead?.abort();
    const controller = new AbortController();
    appRead = controller;
    try {
      const response = await request("/github-app", { signal: controller.signal });
      if (active() && !controller.signal.aborted) renderApp(response?.data || response);
    } catch (error) {
      if (active() && !controller.signal.aborted) appInfo.textContent = error.message;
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
      appRead?.abort();
      appControls();
      try {
        if (["apply", "restore"].includes(action) && (!(await App.confirm(appText("confirm_" + action))) || !active()))
          return;
        if (!(await App.ensureRecentAuth()) || !active()) return;
        const body = { action, revision: appSnapshot.revision };
        if (
          action === "test" &&
          appSelection?.ready &&
          appSelection.revision === appSnapshot.revision &&
          catalogConnection.value === "draft"
        )
          body.repositoryId = appSelection.repositoryId;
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
        if (["apply", "restore"].includes(action)) void readObserver("app-" + appSnapshot.revision);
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
  let setupAttempt = null;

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
    !(
      setupSnapshot?.setup?.activationPending &&
      setupSnapshot.setup.canActivate &&
      setupSnapshot.setup.activationReason === "activation_reconcile_required"
    ) &&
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
    const running = run =>
      ["queued", "in_progress", "waiting", "pending", "requested", "requested_unconfirmed"].includes(run?.status);
    const releaseBusy =
      productionSnapshot?.repository === canonical &&
      (productionSnapshot?.runs?.some(running) || running(productionSnapshot?.evidence));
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
    if (!reason && setup.canDirectSetup === false && !knownCandidate)
      reason = setupReasonText("source_transition_requires_check");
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
      setup.canDirectSetup === false ||
      setupBusy ||
      stale ||
      !setup.appConfigured ||
      !canonical ||
      canonical !== repository ||
      !!knownCandidate ||
      !!setup.activationPending;
    setupCheck.disabled = setupReplace.disabled = setupStage.disabled;
    setupRestore.hidden = !setup.restorableProfile || setup.restorableProfile.expiresAt * 1000 <= Date.now();
    setupRestore.disabled =
      setupRestore.hidden || setupStage.disabled || setup.restorableProfile?.repository !== repository || !!releaseBusy;
    setupRetry.hidden = !knownCandidate || !(setup.status === "failed" || expired || interrupted);
    setupRetry.disabled =
      !canSetup ||
      setup.canDirectSetup === false ||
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
      (setupSnapshot?.setup?.restorableProfile?.expiresAt || 0) * 1000 - Date.now(),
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
    const repositoryLabel = node("span");
    if (/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(configured || "")) {
      repositoryLabel.append(node("span", setupText("active_repository", { repository: "" })));
      const link = node("a", configured);
      link.href = "https://github.com/" + configured;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      repositoryLabel.append(link);
    } else repositoryLabel.textContent = setupText("active_repository", { repository: "—" });
    setupIdentity.replaceChildren(
      repositoryLabel,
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

  const submitSetup = async (action, button, verifiedSource = null) => {
    updateSetupControls();
    if (!canSetup || setupBusy || button.disabled || !active()) return;
    if (verifiedSource && (sourceBusy || verifiedSource.transition?.canStage !== true)) return;
    const setup = setupSnapshot?.setup || {};
    const fresh = ["stage", "check", "replace", "restore"].includes(action);
    const repository = verifiedSource
      ? verifiedSource.draft.repository.repository
      : action === "cancel"
        ? setup.repository
        : setupRepository.value.trim();
    const sourceRevision = verifiedSource?.revision;
    const candidateId = setup.candidateId;
    const restoreRevision =
      action === "restore"
        ? (verifiedSource?.transition?.restoreRevision ?? setup.restorableProfile?.revision)
        : undefined;
    if (action === "restore" && !Number.isSafeInteger(restoreRevision)) return;
    setupBusy = true;
    updateSetupControls();
    try {
      const confirmation =
        action === "stage"
          ? productionLabel("confirm_setup")
          : action === "activate"
            ? setup.restore
              ? setupText("confirm_activate_restore")
              : productionLabel("confirm_activate")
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
      if (verifiedSource && (sourceBusy || sourceState !== verifiedSource)) {
        toast(setupReasonText("source_selection_changed"), true);
        return;
      }
      let requestId;
      if (action === "restore" || verifiedSource) {
        const signature = JSON.stringify([action, repository, restoreRevision, sourceRevision]);
        if (setupAttempt?.signature !== signature)
          setupAttempt = { signature, requestId: crypto.randomUUID().replaceAll("-", "") };
        requestId = setupAttempt.requestId;
      } else if (fresh || action === "retry") requestId = crypto.randomUUID().replaceAll("-", "");
      const response = await request("/setup", {
        method: "POST",
        body: {
          repository,
          action,
          candidateId,
          requestId,
          restoreRevision,
          sourceRevision,
          operationId: setup.operationId || undefined,
          confirm: "PRODUCTION_SETUP"
        }
      });
      if (!active()) return;
      setupAttempt = null;
      repositoryEdited = false;
      renderSetup(response?.data || response);
      toast(action === "activate" ? productionLabel("profile_activated") : setupText("submitted_" + action));
      if (action === "activate") {
        onActivated();
        if (repositoryCatalog.open) void readSourceDraft();
      }
    } catch (error) {
      toast(error.message, true);
    } finally {
      setupBusy = false;
      if (active()) {
        updateSetupControls();
        void readSetup(true);
        if (["activate", "restore"].includes(action)) void readObserver(Symbol());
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
  setupRefresh.onclick = () => {
    void readSetup();
    void readObserver(Symbol());
  };
  for (const [action, button] of [
    ["stage", setupStage],
    ["check", setupCheck],
    ["replace", setupReplace],
    ["restore", setupRestore],
    ["activate", setupActivate],
    ["retry", setupRetry],
    ["cancel", setupCancel]
  ]) {
    button.dataset.setupAction = action;
    button.onclick = () => void submitSetup(action, button);
  }

  const onAppConfiguration = data => {
    if (!canSetup || !active() || data?.revision === appSnapshot?.revision) return;
    if (repositoryCatalog.open) {
      void loadCatalog(1);
      void readSourceDraft();
    } else catalogPage = null;
    if (appDirty) appInfo.textContent = appText("remote_changed");
    else void readApp();
    void readSetup(true);
  };
  const onProduction = data => {
    if (!active() || !data) return;
    productionSnapshot = data;
    updateSetupControls();
  };
  const onConnect = () => {
    if (socket?.connected) socket.emit("system:updates-watch", true, data => onProduction(data?.production));
    void readSetup(true);
    void readApp();
    void readObserver(Symbol());
  };
  const onVisibility = () => {
    if (document.hidden) {
      setupReadAgain = false;
      setupRead?.abort();
    } else void readSetup(true);
    planSetupRead();
  };

  host.append(setupCard);
  if (canSetup) host.append(appCard);
  updateSetupControls();
  onConnect();
  socket?.on("connect", onConnect);
  socket?.on("disconnect", planSetupRead);
  socket?.on("system:updates:setup", renderSetup);
  socket?.on("system:updates:production", onProduction);
  socket?.on("system:updates:github-app", onAppConfiguration);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    disposed = true;
    appRead?.abort();
    catalogRead?.abort();
    sourceReader?.abort();
    appAttempt = null;
    appPem.value = appFile.value = "";
    setupRead?.abort();
    observerRead?.abort();
    clearTimeout(setupTimer);
    clearTimeout(setupFreshTimer);
    socket?.emit("system:updates-watch", false);
    socket?.off("connect", onConnect);
    socket?.off("disconnect", planSetupRead);
    socket?.off("system:updates:setup", renderSetup);
    socket?.off("system:updates:production", onProduction);
    socket?.off("system:updates:github-app", onAppConfiguration);
    document.removeEventListener("visibilitychange", onVisibility);
  };
};
