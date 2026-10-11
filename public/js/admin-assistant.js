"use strict";
window.renderAdminAssistant = async (host, valid = () => host.isConnected) => {
  const t = key => App.t(`admin_ai.${key}`);
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const button = (key, cls = "btn btn-sm btn-light-primary") => {
    const el = node("button", t(key), cls);
    el.type = "button";
    return el;
  };
  const request = async (path, options) => (await App.request("/api/admin/core/assistant" + path, options)).data;
  let disposed = false,
    busy = false,
    chatAvailable = false,
    conversationId = "",
    generation = 0;
  const alive = () => !disposed && valid();
  const cleanup = () => {
    disposed = true;
    generation++;
    App.socket?.off("admin:assistant:actions", syncActions);
    App.socket?.off("connect", syncActions);
    App.socket?.off("admin:assistant:briefs", syncBriefs);
    App.socket?.off("connect", syncBriefs);
  };
  host.replaceChildren();
  host.append(node("h3", t("title"), "fw-bold mb-3"), node("p", t("scope_hint"), "text-muted mb-5"));
  const settingsCard = node("details", "", "card border border-gray-200 mb-5");
  settingsCard.append(node("summary", t("settings"), "card-header py-4 fw-semibold cursor-pointer"));
  const form = node("form", "", "card-body");
  const grid = node("div", "", "row g-4");
  const field = (key, control) => {
    const col = node("div", "", "col-md-6");
    col.append(node("label", t(key), "form-label"), control);
    grid.append(col);
    control.setAttribute("aria-label", t(key));
    return control;
  };
  const model = field("model", node("input", "", "form-control form-control-sm"));
  model.maxLength = 100;
  const key = field("api_key", node("input", "", "form-control form-control-sm"));
  key.type = "password";
  key.autocomplete = "new-password";
  key.maxLength = 512;
  key.placeholder = t("key_hint");
  const enabled = node("input", "", "form-check-input");
  enabled.type = "checkbox";
  const enabledLabel = node("label", "", "form-check form-switch d-flex gap-3 my-4");
  enabledLabel.append(enabled, node("span", t("enabled")));
  const clear = node("input", "", "form-check-input");
  clear.type = "checkbox";
  const clearLabel = node("label", "", "form-check d-flex gap-3 my-4");
  clearLabel.append(clear, node("span", t("clear_key")));
  const save = button("save", "btn btn-sm btn-primary");
  save.type = "submit";
  const configured = node("p", "", "text-muted fs-7 mb-3");
  form.append(grid, enabledLabel, clearLabel, configured, save);
  settingsCard.append(form);
  host.append(settingsCard);
  const toolbar = node("div", "", "d-flex flex-wrap align-items-center gap-3 mb-4");
  const refresh = button("refresh");
  const newChat = button("new_chat");
  const threads = node("select", "", "form-select form-select-sm w-auto mw-100");
  threads.setAttribute("aria-label", t("history"));
  toolbar.append(refresh, newChat, threads);
  host.append(toolbar);
  const status = node("div", "", "text-muted fs-7 mb-4");
  host.append(status);
  const snapshotCard = node("details", "", "card border border-gray-200 mb-5");
  snapshotCard.append(node("summary", t("evidence"), "card-header py-4 fw-semibold cursor-pointer"));
  const evidenceText = node("pre", "", "card-body fs-7 mb-0");
  evidenceText.style.whiteSpace = "pre-wrap";
  evidenceText.style.overflowWrap = "anywhere";
  snapshotCard.append(evidenceText);
  host.append(snapshotCard);
  const transcript = node("div", "", "d-flex flex-column gap-4 mb-5");
  transcript.setAttribute("aria-live", "polite");
  const chatForm = node("form", "", "card card-body border border-gray-200");
  const message = node("textarea", "", "form-control mb-3");
  message.rows = 3;
  message.maxLength = 4000;
  message.required = true;
  message.placeholder = t("prompt");
  message.setAttribute("aria-label", t("message"));
  const send = button("send", "btn btn-sm btn-primary align-self-start");
  send.type = "submit";
  const waiting = node("span", "", "text-muted fs-7 mt-3");
  waiting.setAttribute("role", "status");
  chatForm.append(message, send, waiting);
  host.append(transcript, chatForm);
  const operations = node("div", "", "card card-body border border-gray-200 mt-5");
  operations.append(node("h4", t("operations")), node("p", t("operations_hint"), "text-muted"));
  const controls = node("div", "", "d-flex flex-wrap gap-3 mb-4");
  const choice = node("select", "", "form-select form-select-sm w-auto mw-100");
  choice.setAttribute("aria-label", t("operations"));
  for (const action of ["cache_rebuild", "cache_reconnect", "restart_tts"]) {
    const option = node("option", t(action));
    option.value = action;
    choice.append(option);
  }
  const prepare = button("preview"),
    reloadActions = button("action_history");
  controls.append(choice, prepare, reloadActions);
  const actionList = node("div", "", "d-flex flex-column gap-3");
  operations.append(controls, actionList);
  host.append(operations);
  const development = node("section", "", "card card-body border border-gray-200 mt-5");
  development.append(node("h4", t("development")), node("p", t("development_hint"), "text-muted"));
  const briefForm = node("form");
  briefForm.dataset.assistantBrief = "form";
  const briefFields = {};
  for (const name of ["issueUrl", "title", "kind", "description", "expected", "actual"]) {
    const group = node("div", "", "mb-3");
    const control = node(
      name === "kind" ? "select" : ["description", "expected", "actual"].includes(name) ? "textarea" : "input",
      "",
      "form-control form-control-sm"
    );
    control.name = name;
    control.setAttribute("aria-label", t("brief_" + name));
    if (name === "kind") {
      for (const value of ["bug", "enhancement"]) {
        const option = node("option", t("brief_" + value));
        option.value = value;
        control.append(option);
      }
    } else {
      control.maxLength = { issueUrl: 150, title: 200, description: 8000, expected: 2000, actual: 2000 }[name];
      control.required = name === "title" || name === "description";
      if (control.tagName === "TEXTAREA") control.rows = name === "description" ? 4 : 2;
    }
    const label = node("label", t("brief_" + name), "form-label d-block");
    label.append(control);
    group.append(label);
    briefForm.append(group);
    briefFields[name] = control;
  }
  const createBrief = button("brief_create", "btn btn-sm btn-primary");
  createBrief.type = "submit";
  briefForm.append(createBrief);
  const briefControls = node("div", "", "d-flex flex-wrap gap-3 my-4");
  const briefHistory = node("select", "", "form-select form-select-sm w-auto mw-100");
  briefHistory.dataset.assistantBrief = "history";
  briefHistory.setAttribute("aria-label", t("brief_history"));
  const exportBrief = button("brief_export");
  exportBrief.disabled = true;
  briefControls.append(briefHistory, exportBrief);
  const briefOutput = node("div");
  briefOutput.dataset.assistantBrief = "output";
  development.append(briefForm, briefControls, briefOutput);
  host.append(development);
  let currentBrief = null,
    briefBusy = false,
    briefGeneration = 0,
    briefListGeneration = 0;

  const progressForm = node("form", "", "border-top pt-4 mt-4");
  progressForm.dataset.assistantProgress = "form";
  progressForm.hidden = true;
  const progressFields = {};
  for (const name of ["step", "status", "releaseSha", "note"]) {
    const control = node(
      name === "step" || name === "status" ? "select" : name === "note" ? "textarea" : "input",
      "",
      "form-control form-control-sm"
    );
    control.name = name;
    control.setAttribute("aria-label", t("progress_" + name));
    if (name === "step" || name === "status") {
      const values =
        name === "step"
          ? ["review", "reproduce", "patch", "test", "rollback", "ci", "deploy", "verify"]
          : ["pending", "in_progress", "blocked", "reported_complete"];
      for (const value of values) {
        const option = node("option", t(name === "step" ? "brief_step_" + value : "progress_status_" + value));
        option.value = value;
        control.append(option);
      }
    } else {
      control.maxLength = name === "note" ? 4000 : 40;
      control.required = name === "note";
      if (name === "note") control.rows = 3;
      else control.pattern = "[a-f0-9]{40}";
    }
    const label = node("label", t("progress_" + name), "form-label d-block mb-3");
    label.append(control);
    progressForm.append(label);
    progressFields[name] = control;
  }
  const saveProgress = button("progress_save", "btn btn-sm btn-primary");
  saveProgress.type = "submit";
  progressForm.append(node("p", t("progress_hint"), "text-muted fs-7"), saveProgress);
  development.append(progressForm);
  progressFields.status.addEventListener("change", () => {
    progressFields.releaseSha.required = progressFields.status.value === "reported_complete";
  });
  progressForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (briefBusy || !currentBrief) return;
    briefBusy = true;
    saveProgress.disabled = true;
    createBrief.disabled = true;
    briefHistory.disabled = true;
    const seq = ++briefGeneration,
      id = currentBrief._id;
    const body = {
      revision: currentBrief.revision || 0,
      ...Object.fromEntries(Object.entries(progressFields).map(([name, control]) => [name, control.value.trim()]))
    };
    if (!body.releaseSha) delete body.releaseSha;
    try {
      const item = await request("/briefs/" + encodeURIComponent(id) + "/progress", { method: "POST", body });
      if (!alive() || seq !== briefGeneration) return;
      showBrief(item);
      progressFields.note.value = "";
      App.toast(t("progress_saved"));
    } catch (error) {
      notice(error);
      // Refresh on conflicts without replacing the unsaved evidence input.
      try {
        const item = await request("/briefs/" + encodeURIComponent(id));
        if (alive() && seq === briefGeneration) showBrief(item);
      } catch (refreshError) {
        notice(refreshError);
      }
    } finally {
      briefBusy = false;
      if (alive()) {
        saveProgress.disabled = false;
        createBrief.disabled = false;
        briefHistory.disabled = false;
        syncBriefs();
      }
    }
  });
  function showBrief(item) {
    currentBrief = item;
    progressForm.hidden = false;
    briefHistory.value = item._id;
    exportBrief.disabled = false;
    briefOutput.replaceChildren();
    briefOutput.append(node("h5", item.source.title), node("p", t("brief_pending"), "text-muted"));
    for (const name of ["issueUrl", "description", "expected", "actual"]) {
      if (!item.source[name]) continue;
      const text = node("p", t("brief_" + name) + ": " + item.source[name]);
      text.style.whiteSpace = "pre-wrap";
      text.style.overflowWrap = "anywhere";
      briefOutput.append(text);
    }
    briefOutput.append(
      node("p", t("brief_baseline") + " " + App.formatDateTime(item.baseline.capturedAt), "text-muted")
    );
    const baseline = node("pre", JSON.stringify(item.baseline.release, null, 2), "fs-7");
    baseline.style.whiteSpace = "pre-wrap";
    baseline.style.overflowWrap = "anywhere";
    briefOutput.append(baseline);
    const steps = node("ol", "", "ps-5");

    for (const step of item.workflow) {
      const latest = (item.progress || []).filter(entry => entry.step === step).at(-1);
      steps.append(
        node("li", t("brief_step_" + step) + " · " + t("progress_status_" + (latest?.status || "pending")), "mb-2")
      );
    }

    briefOutput.append(steps);
    for (const entry of item.progress || []) {
      const text = node(
        "p",
        t("brief_step_" + entry.step) +
          " · " +
          t("progress_status_" + entry.status) +
          "\n" +
          App.formatDateTime(entry.recordedAt) +
          "\n" +
          (entry.releaseSha || "") +
          "\n" +
          entry.note,
        "border rounded p-3 fs-7"
      );
      text.style.whiteSpace = "pre-wrap";
      text.style.overflowWrap = "anywhere";
      briefOutput.append(text);
    }
  }
  async function loadBriefs() {
    const seq = ++briefListGeneration;
    const items = await request("/briefs");
    if (!alive() || seq !== briefListGeneration) return;
    const selected = currentBrief?._id || "";
    briefHistory.replaceChildren();
    const empty = node("option", t("brief_history"));
    empty.value = "";
    briefHistory.append(empty);
    for (const item of items) {
      const option = node("option", item.source.title);
      option.value = item._id;
      briefHistory.append(option);
    }
    briefHistory.value = selected;
  }
  function syncBriefs() {
    if (!alive() || briefBusy) return;
    loadBriefs().catch(notice);
    if (currentBrief) {
      const id = currentBrief._id,
        seq = ++briefGeneration;
      request("/briefs/" + encodeURIComponent(id))
        .then(item => {
          if (alive() && !briefBusy && seq === briefGeneration && currentBrief?._id === id) showBrief(item);
        })
        .catch(notice);
    }
  }
  App.socket?.on("admin:assistant:briefs", syncBriefs);
  App.socket?.on("connect", syncBriefs);
  briefForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (briefBusy) return;
    briefBusy = true;
    createBrief.disabled = true;
    briefHistory.disabled = true;
    const seq = ++briefGeneration;
    try {
      const body = Object.fromEntries(
        Object.entries(briefFields).map(([name, control]) => [name, control.value.trim()])
      );
      const item = await request("/briefs", { method: "POST", body });
      if (!alive() || seq !== briefGeneration) return;
      showBrief(item);
      App.toast(t("brief_saved"));
    } catch (error) {
      notice(error);
    } finally {
      briefBusy = false;
      if (alive()) {
        createBrief.disabled = false;
        briefHistory.disabled = false;
        loadBriefs().catch(notice);
      }
    }
  });
  briefHistory.addEventListener("change", async () => {
    if (briefBusy) return;
    const value = briefHistory.value,
      seq = ++briefGeneration;
    if (!value) {
      currentBrief = null;
      progressForm.hidden = true;
      exportBrief.disabled = true;
      briefOutput.replaceChildren();
      return;
    }
    exportBrief.disabled = true;
    try {
      const item = await request("/briefs/" + encodeURIComponent(value));
      if (alive() && seq === briefGeneration) showBrief(item);
    } catch (error) {
      notice(error);
    }
  });
  exportBrief.addEventListener("click", () => {
    if (!currentBrief || !alive()) return;
    const content = {
      ...currentBrief,
      workflow: currentBrief.workflow.map(step => ({
        step,
        status: (currentBrief.progress || []).filter(entry => entry.step === step).at(-1)?.status || "pending",
        verification: "administrator_supplied",
        instructions: t("brief_step_" + step)
      })),
      notice: t("brief_pending")
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "development-" + currentBrief._id + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  let actionBusy = false,
    listGeneration = 0;
  async function loadActions() {
    const seq = ++listGeneration;
    const items = await request("/actions");
    if (!alive() || seq !== listGeneration) return;
    actionList.replaceChildren();
    for (const item of items) {
      const card = node("details", "", "border rounded p-3");
      card.append(node("summary", t(item.action) + " · " + t("action_" + item.status), "fw-semibold cursor-pointer"));
      card.append(node("p", t("impact_" + item.action), "text-muted mt-3"));
      const data = node("pre", JSON.stringify({ preview: item.preview, result: item.result }, null, 2), "fs-7");
      data.style.whiteSpace = "pre-wrap";
      data.style.overflowWrap = "anywhere";
      card.append(data);
      if (item.status === "unknown") card.append(node("p", t("unknown_hint"), "text-muted"));
      if (item.status === "prepared" && new Date(item.expiresAt).getTime() > Date.now()) {
        card.open = true;
        const confirm = button("execute", "btn btn-sm btn-warning");
        confirm.disabled = actionBusy;
        confirm.addEventListener("click", async () => {
          if (actionBusy) return;
          actionBusy = true;
          confirm.disabled = true;
          try {
            const accepted = await App.confirm(
              t("confirm_action") +
                "\n" +
                t(item.action) +
                "\n" +
                t("impact_" + item.action) +
                "\n" +
                JSON.stringify(item.preview, null, 2)
            );
            if (!accepted || !alive()) return;
            const result = await request("/actions/" + encodeURIComponent(item._id) + "/execute", {
              method: "POST",
              body: { confirmed: true }
            });
            if (alive()) App.toast(t("action_" + result.status), result.status !== "succeeded");
          } catch (error) {
            notice(error);
          } finally {
            actionBusy = false;
            if (alive()) loadActions().catch(notice);
          }
        });
        card.append(confirm);
      }
      actionList.append(card);
    }
  }
  async function previewAction(action) {
    if (actionBusy) return;
    actionBusy = true;
    prepare.disabled = true;
    try {
      await request("/actions/preview", { method: "POST", body: { action } });
      if (alive()) App.toast(t("preview_ready"));
    } catch (error) {
      notice(error);
    } finally {
      actionBusy = false;
      if (alive()) {
        prepare.disabled = false;
        await loadActions().catch(notice);
      }
    }
  }
  function syncActions() {
    if (alive() && !actionBusy) loadActions().catch(notice);
  }
  prepare.addEventListener("click", () => previewAction(choice.value));
  reloadActions.addEventListener("click", syncActions);
  App.socket?.on("admin:assistant:actions", syncActions);
  App.socket?.on("connect", syncActions);
  const addMessage = item => {
    const card = node("div", "", "card border border-gray-200");
    const body = node("div", "", "card-body p-4");
    body.append(node("div", t(item.role === "user" ? "you" : "assistant"), "fw-bold mb-2"));
    const text = node("div", item.content);
    text.style.whiteSpace = "pre-wrap";
    text.style.overflowWrap = "anywhere";
    body.append(text);
    if (item.evidenceAt)
      body.append(node("div", t("evidence_at") + " " + App.formatDateTime(item.evidenceAt), "text-muted fs-7 mt-3"));
    if (item.usage)
      body.append(
        node("div", t("tokens") + ": " + (item.usage.inputTokens + item.usage.outputTokens), "text-muted fs-7")
      );
    for (const proposal of item.proposals || []) {
      body.append(node("p", proposal.reason, "text-muted mt-3"));
      const proposed = button("preview");
      proposed.textContent = t("preview") + ": " + t(proposal.action);
      proposed.addEventListener("click", () => previewAction(proposal.action));
      body.append(proposed);
    }
    card.append(body);
    transcript.append(card);
  };
  function setBusy(value) {
    busy = value;
    send.disabled = value || !chatAvailable;
    newChat.disabled = value;
    threads.disabled = value;
    message.disabled = value || !chatAvailable;
    waiting.textContent = value ? t("thinking") : chatAvailable ? "" : t("manual_chat_hint");
  }
  async function loadHistory() {
    const items = await request("/conversations");
    if (!alive()) return;
    threads.replaceChildren();
    const empty = node("option", t("new_chat"));
    empty.value = "";
    threads.append(empty);
    for (const item of items) {
      const option = node("option", item.title || t("history"));
      option.value = item._id;
      threads.append(option);
    }
    threads.value = conversationId;
  }
  async function loadSnapshot() {
    refresh.disabled = true;
    try {
      const evidence = await request("/snapshot");
      if (!alive()) return;
      status.textContent = t("evidence_at") + " " + App.formatDateTime(evidence.collectedAt);
      evidenceText.textContent = JSON.stringify(evidence, null, 2);
    } finally {
      if (alive()) refresh.disabled = false;
    }
  }
  const notice = error => {
    if (alive()) App.toast(error.message, true);
  };
  refresh.addEventListener("click", () => loadSnapshot().catch(notice));
  newChat.addEventListener("click", () => {
    if (busy) return;
    generation++;
    conversationId = "";
    threads.value = "";
    transcript.replaceChildren();
    message.focus();
  });
  threads.addEventListener("change", async () => {
    if (busy) return;
    const currentGeneration = ++generation;
    const value = threads.value;
    conversationId = value;
    transcript.replaceChildren();
    if (!value) return;
    try {
      const item = await request("/conversations/" + encodeURIComponent(value));
      if (alive() && currentGeneration === generation) item.messages.forEach(addMessage);
    } catch (error) {
      notice(error);
    }
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    try {
      const result = await request("/settings", {
        method: "PUT",
        body: { enabled: enabled.checked, model: model.value.trim(), apiKey: key.value, clearKey: clear.checked }
      });
      if (!alive()) return;
      key.value = "";
      clear.checked = false;
      configured.textContent = t(result.configured ? "configured" : "missing_key");
      chatAvailable = result.enabled && result.configured;
      setBusy(busy);
      App.toast(t("saved"));
    } catch (error) {
      notice(error);
    } finally {
      if (alive()) save.disabled = false;
    }
  });
  chatForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy || !chatAvailable || !message.value.trim()) return;
    const text = message.value.trim(),
      currentGeneration = ++generation;
    setBusy(true);
    try {
      const result = await request("/chat", {
        method: "POST",
        body: { message: text, conversationId: conversationId || undefined }
      });
      if (!alive() || currentGeneration !== generation) return;
      conversationId = result.conversationId;
      addMessage({ role: "user", content: text });
      addMessage({ role: "assistant", ...result });
      message.value = "";
      await loadHistory();
    } catch (error) {
      notice(error);
    } finally {
      if (alive()) setBusy(false);
    }
  });
  try {
    const result = await request("/settings");
    if (!alive()) return cleanup;
    model.value = result.model;
    enabled.checked = result.enabled;
    chatAvailable = result.enabled && result.configured;
    setBusy(busy);
    configured.textContent = t(result.configured ? "configured" : "missing_key");
    await loadHistory();
    if (alive()) await loadSnapshot();
    if (alive()) await loadActions();
    if (alive()) await loadBriefs();
  } catch (error) {
    notice(error);
  }
  return cleanup;
};
