"use strict";

window.renderGithubCenter = (host, { has }) => {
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
  // GitHub Center owns repository configuration only. Release history,
  // Full CI, updates and deployment remain in Update Management.
  const config = node("details", "", "mb-5");
  const configBody = node("div", "", "mt-3");
  const configured = node("div", "", "fw-semibold text-break mb-2");
  const appState = node("div", "", "text-muted mb-3");
  const configLabel = node("label", text("config_repository"), "form-label");
  const configInput = node("input", "", "form-control form-control-sm");
  configInput.type = "text";
  configInput.autocomplete = "off";
  configInput.autocapitalize = "off";
  configInput.spellcheck = false;
  configInput.maxLength = 140;
  configInput.id = "github-center-repository";
  configInput.value = "";
  configLabel.htmlFor = configInput.id;
  const configField = node("div", "", "mb-3");
  configField.append(configLabel, configInput);
  const configActions = node("div", "", "d-flex flex-wrap gap-2 mb-3");
  const configRefresh = node("button", text("config_refresh"), "btn btn-sm btn-light");
  const configStage = node("button", text("config_stage"), "btn btn-sm btn-light-primary");
  const configActivate = node("button", text("config_activate"), "btn btn-sm btn-primary");
  for (const button of [configRefresh, configStage, configActivate]) button.type = "button";
  configActions.append(configRefresh, configStage, configActivate);
  const configStatus = node("div", "", "text-muted text-break");
  configStatus.setAttribute("role", "status");
  const updates = node("a", App.t("frontend.admin_updates.update_management"), "d-inline-block mt-3");
  updates.href = "/admin?tab=updates";
  const canConfigure = has("updates.write") && has("secrets.write");
  configInput.readOnly = !canConfigure;
  configStage.hidden = configActivate.hidden = !canConfigure;
  configBody.append(configured, appState, configField, configActions, configStatus, updates);
  config.append(node("summary", text("production"), "fw-semibold py-3"), configBody);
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
  host.append(card, config, compare, hooks);
  let controller,
    viewController,
    compareController,
    hookController,
    repository = "",
    section = "branches",
    page = 1,
    disposed = false,
    configController,
    configData,
    configBusy = false,
    configEdited = false,
    actionPending = false;
  const visible = () => !disposed && host.isConnected;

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
  const validRepository = value =>
    typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(value);
  const setupText = (key, vars) => App.t(`update_management.setup.${key}`, vars);
  const setupReasonText = reason => App.t(`update_management.reasons.${reason}`);
  let configFreshnessTimer;
  const updateConfigControls = () => {
    const setup = configData?.setup || {};
    const repository = configInput.value.trim();
    const fresh =
      Date.now() - (configData?.observedAt || 0) < 35000 && !configData?.transportError && !setup.checkError;
    const canonical = configData?.identity?.canonicalName;
    const pending = setup.candidateId && !["active", "idle"].includes(setup.status);
    configRefresh.disabled = configBusy;
    configStage.disabled =
      configBusy ||
      !canConfigure ||
      !setup.appConfigured ||
      !validRepository(repository) ||
      !fresh ||
      repository !== canonical ||
      !!pending ||
      setup.activationPending === true;
    configActivate.disabled =
      configBusy ||
      !canConfigure ||
      !fresh ||
      !setup.canActivate ||
      setup.expiresAt * 1000 <= Date.now() ||
      repository !== canonical ||
      repository !== setup.repository;
    clearTimeout(configFreshnessTimer);
    if (fresh) {
      const next = Math.min(
        configData.observedAt + 35000,
        setup.expiresAt * 1000 > Date.now() ? setup.expiresAt * 1000 : Infinity
      );
      configFreshnessTimer = setTimeout(updateConfigControls, next - Date.now() + 10);
    }
  };
  const renderConfiguration = data => {
    if (!visible() || data?.version !== 2) return;
    if (
      configData &&
      ((configData.revision ?? -1) > (data.revision ?? -1) ||
        (configData.revision === data.revision && configData.observedAt > data.observedAt))
    )
      return;
    configData = data;
    const setup = data.setup || {};
    const active = data.identity?.configuredName;
    const canonical = data.identity?.canonicalName;
    configured.replaceChildren(node("span", text("config_active") + ": "));
    if (validRepository(active)) {
      const link = node("a", active);
      link.href = "https://github.com/" + active;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      configured.append(link);
    } else configured.append(node("span", text("config_unknown")));
    appState.textContent = setup.appConfigured ? text("config_connected") : text("config_missing");
    if (!configEdited && document.activeElement !== configInput) {
      configInput.value =
        validRepository(setup.repository) && !["active", "idle"].includes(setup.status)
          ? setup.repository
          : canonical || active || "";
    }
    const message = [];
    if (data.identity?.status === "repository_moved")
      message.push(setupText("repository_moved", { repository: canonical }));
    if (setup.status) message.push(setupText("phase_" + setup.status));
    if (setup.activationReason && setup.candidateId && !["active", "idle"].includes(setup.status))
      message.push(setupReasonText(setup.activationReason));
    const error = setup.setupError || setup.checkError || data.transportError;
    if (error?.reason) message.push(data.transportError ? App.t(error.reason) : setupReasonText(error.reason));
    configStatus.textContent = message.join(" · ");
    configStatus.classList.toggle("text-danger", Boolean(error));
    updateConfigControls();
  };
  async function loadConfiguration() {
    configController?.abort();
    configController = new AbortController();
    const { signal } = configController;
    configStatus.textContent = text("loading");
    try {
      const result = (await App.request(browse + "/config", { signal })).data;
      if (visible() && !signal.aborted) renderConfiguration(result);
    } catch (error) {
      if (visible() && !signal.aborted) configStatus.textContent = error.message;
    }
  }
  async function submitConfiguration(action) {
    if (!canConfigure || configBusy || !visible()) return;
    updateConfigControls();
    if ((action === "stage" ? configStage : configActivate).disabled) return;
    const repository = configInput.value.trim();
    const setup = configData?.setup || {};
    configBusy = true;
    updateConfigControls();
    try {
      if (
        !(await App.confirm(
          repository + "\n" + text(action === "stage" ? "config_confirm_stage" : "config_confirm_activate")
        )) ||
        !visible() ||
        !(await App.ensureRecentAuth()) ||
        !visible()
      )
        return;
      const result = (
        await App.request("/api/admin/system/updates/setup", {
          method: "POST",
          body: {
            action,
            repository,
            confirm: "PRODUCTION_SETUP",
            candidateId: action === "activate" ? setup.candidateId : undefined,
            requestId: action === "stage" ? crypto.randomUUID().replaceAll("-", "") : undefined
          }
        })
      ).data;
      if (!visible()) return;
      configEdited = false;
      renderConfiguration(result);
      if (action === "activate" && visible()) await render(true);
    } catch (error) {
      if (visible()) configStatus.textContent = error.message;
    } finally {
      configBusy = false;
      updateConfigControls();
      if (visible()) void loadConfiguration();
    }
  }
  configInput.addEventListener("input", () => {
    configEdited = true;
    updateConfigControls();
  });
  configRefresh.onclick = () => void loadConfiguration();
  configStage.onclick = () => void submitConfiguration("stage");
  configActivate.onclick = () => void submitConfiguration("activate");
  config.addEventListener("toggle", () => {
    if (config.open && visible()) void loadConfiguration();
    else {
      configController?.abort();
      clearTimeout(configFreshnessTimer);
    }
  });
  void render(true);
  return () => {
    disposed = true;
    controller?.abort();
    viewController?.abort();
    compareController?.abort();
    hookController?.abort();
    configController?.abort();
    clearTimeout(configFreshnessTimer);
  };
};
