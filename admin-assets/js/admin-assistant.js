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
  let workspace = null,
    chatController = null,
    streamId = "";
  const streamPreview = node("div", "", "card card-body border border-gray-200 mb-4");
  streamPreview.dataset.assistantStream = "output";
  streamPreview.style.whiteSpace = "pre-wrap";
  streamPreview.style.overflowWrap = "anywhere";
  let disposed = false,
    busy = false,
    chatAvailable = false,
    conversationId = "",
    generation = 0;
  const alive = () => !disposed && valid();
  const cleanup = () => {
    disposed = true;
    chatController?.abort();
    workspace?.dispose();
    generation++;
    patchGeneration++;
    App.socket?.off("admin:assistant:patches", syncPatches);
    App.socket?.off("connect", syncPatches);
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
  form.dataset.editModal = "admin.edit";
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
  transcript.dataset.assistantChat = "transcript";
  transcript.setAttribute("aria-live", "polite");
  const chatForm = node("form", "", "card card-body border border-gray-200");
  chatForm.dataset.assistantChat = "form";
  const message = node("textarea", "", "form-control mb-3");
  message.dataset.assistantChat = "message";
  message.rows = 3;
  message.maxLength = 4000;
  message.required = true;
  message.placeholder = t("prompt");
  message.setAttribute("aria-label", t("message"));
  const send = button("send", "btn btn-sm btn-primary align-self-start");
  send.dataset.assistantChat = "send";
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
      control.maxLength = { issueUrl: 177, title: 200, description: 8000, expected: 2000, actual: 2000 }[name];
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

  const repairCard = node("div", "", "border-top pt-4 mt-4");
  repairCard.hidden = true;
  repairCard.dataset.assistantRepair = "panel";
  repairCard.append(
    node("h4", t("patch_title")),
    node("p", t("patch_scope"), "text-muted fs-7"),
    node("p", t("repair_connection_hint"), "text-muted fs-7")
  );
  const repairPaths = node("textarea", "", "form-control form-control-sm mb-3");
  repairPaths.dataset.assistantRepairPaths = "";
  repairPaths.rows = 3;
  repairPaths.maxLength = 600;
  repairPaths.setAttribute("aria-label", t("patch_paths"));
  repairPaths.placeholder = t("patch_paths_hint");
  const repairTools = node("div", "", "d-flex flex-wrap gap-3 mb-3");
  const generatePatch = button("patch_generate", "btn btn-sm btn-primary");
  const applyPatch = button("patch_apply");
  const refreshPatch = button("patch_refresh");
  const patchHistory = node("select", "", "form-select form-select-sm w-auto mw-100");
  patchHistory.dataset.assistantRepairHistory = "";
  patchHistory.setAttribute("aria-label", t("patch_history"));
  const patchOutput = node("div", "", "fs-7");
  repairTools.append(generatePatch, patchHistory, refreshPatch, applyPatch);
  repairCard.append(repairPaths, repairTools, patchOutput);
  development.append(repairCard);
  let currentPatch = null,
    patchBusy = false,
    patchGeneration = 0;
  function showPatch(item) {
    currentPatch = item;
    patchHistory.value = item?._id || "";
    applyPatch.disabled = patchBusy || item?.status !== "proposed";
    patchOutput.replaceChildren();
    if (!item) return;
    patchOutput.append(node("p", t("patch_status_" + item.status) + " · " + item.baseSha, "fw-semibold"));
    if (item.summary) patchOutput.append(node("p", item.summary));
    if (item.result?.code)
      patchOutput.append(
        node(
          "p",
          item.result.code.startsWith("admin_ai.") ? App.t(item.result.code) : t("patch_result_" + item.result.code),
          "text-muted"
        )
      );
    if (item.result?.checks) patchOutput.append(node("p", t("patch_checks_" + item.result.checks)));
    if (
      /^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}\/(?:pull\/[1-9][0-9]*|compare\/main\.\.\.ai\/repair-[a-f0-9]{24})$/.test(
        item.result?.url || ""
      )
    ) {
      const link = node("a", t("patch_open"));
      link.href = item.result.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      patchOutput.append(link);
    }
    for (const file of item.files || []) {
      const detail = node("details", "", "border rounded p-3 mb-3");
      detail.append(node("summary", file.path, "fw-semibold"));
      for (const [label, content] of [
        ["patch_before", file.before],
        ["patch_after", file.content]
      ]) {
        const text = node("pre", content, "fs-7 mb-3");
        text.style.whiteSpace = "pre-wrap";
        text.style.overflowWrap = "anywhere";
        detail.append(node("h5", t(label), "mt-3"), text);
      }
      patchOutput.append(detail);
    }
  }
  async function syncPatches() {
    if (!alive() || patchBusy || !currentBrief) return;
    const seq = ++patchGeneration,
      briefId = currentBrief._id;
    try {
      const list = await request("/briefs/" + encodeURIComponent(briefId) + "/patches");
      if (!alive() || seq !== patchGeneration || currentBrief?._id !== briefId) return;
      const selected = currentPatch?._id || "";
      patchHistory.replaceChildren();
      const empty = node("option", t("patch_history"));
      empty.value = "";
      patchHistory.append(empty);
      for (const item of list) {
        const option = node("option", App.formatDateTime(item.createdAt) + " · " + t("patch_status_" + item.status));
        option.value = item._id;
        patchHistory.append(option);
      }
      patchHistory.value = selected;
      if (selected) {
        const item = await request("/patches/" + encodeURIComponent(selected));
        if (alive() && seq === patchGeneration && currentBrief?._id === briefId) showPatch(item);
      }
    } catch (error) {
      if (alive() && seq === patchGeneration) notice(error);
    }
  }
  async function repairAction(action) {
    if (patchBusy || !currentBrief) return;
    patchBusy = true;
    generatePatch.disabled = applyPatch.disabled = patchHistory.disabled = true;
    const briefId = currentBrief._id,
      patchId = currentPatch?._id,
      seq = ++patchGeneration;
    try {
      if (!(await App.ensureRecentAuth()) || !alive() || currentBrief?._id !== briefId || seq !== patchGeneration)
        return;
      let item;
      if (action === "generate") {
        if (!chatAvailable) {
          App.toast(t("not_configured"), true);
          return;
        }
        const values = repairPaths.value
          .split(/\r?\n/)
          .map(value => value.trim())
          .filter(Boolean);
        item = await request("/briefs/" + encodeURIComponent(briefId) + "/patches", {
          method: "POST",
          body: { paths: values, ...(workspace ? { profileId: workspace.requestData().profileId } : {}) }
        });
      } else {
        if (!currentPatch || currentPatch.status !== "proposed" || !(await App.confirm(t("patch_confirm")))) return;
        if (currentBrief?._id !== briefId || currentPatch?._id !== patchId || seq !== patchGeneration) return;
        item = await request("/patches/" + encodeURIComponent(patchId) + "/apply", {
          method: "POST",
          body: { confirmed: true }
        });
      }
      if (alive() && seq === patchGeneration && currentBrief?._id === briefId) {
        showPatch(item);
        App.toast(t(action === "generate" ? "patch_generated" : "patch_started"));
      }
    } catch (error) {
      if (alive()) notice(error);
    } finally {
      patchBusy = false;
      if (alive()) {
        generatePatch.disabled = patchHistory.disabled = false;
        applyPatch.disabled = currentPatch?.status !== "proposed";
        syncPatches();
      }
    }
  }
  generatePatch.addEventListener("click", () => repairAction("generate"));
  generatePatch.dataset.assistantRepairGenerate = "";
  applyPatch.dataset.assistantRepairApply = "";
  applyPatch.addEventListener("click", () => repairAction("apply"));
  refreshPatch.addEventListener("click", syncPatches);
  patchHistory.addEventListener("change", async () => {
    const id = patchHistory.value,
      seq = ++patchGeneration;
    if (!id) {
      showPatch(null);
      return;
    }
    try {
      const item = await request("/patches/" + encodeURIComponent(id));
      if (alive() && seq === patchGeneration) showPatch(item);
    } catch (error) {
      if (alive()) notice(error);
    }
  });
  App.socket?.on("admin:assistant:patches", syncPatches);
  App.socket?.on("connect", syncPatches);

  function showBrief(item) {
    if (currentBrief?._id !== item._id) {
      patchGeneration++;
      showPatch(null);
    }
    currentBrief = item;
    repairCard.hidden = false;
    syncPatches();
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
      patchGeneration++;
      repairCard.hidden = true;
      showPatch(null);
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
    const ready = workspace?.mode() === "builtin" || chatAvailable;
    send.disabled = value || !ready;
    newChat.disabled = value;
    threads.disabled = value;
    message.disabled = value || !ready;
    workspace?.setBusy(value);
    waiting.textContent = value ? t("thinking") : ready ? "" : t("manual_chat_hint");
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
    workspace?.resetBinding();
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
      if (alive() && currentGeneration === generation) {
        workspace?.selectContext(item.mode || "api", item.profile || "legacy", item.profileRevision || 0);
        item.messages.forEach(addMessage);
      }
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
    if (busy || (!chatAvailable && workspace?.mode() !== "builtin") || !message.value.trim()) return;
    const text = message.value.trim(),
      currentGeneration = ++generation;
    chatController = new AbortController();
    streamId = crypto.randomUUID();
    setBusy(true);
    streamPreview.textContent = "";
    try {
      const result = await request("/chat", {
        method: "POST",
        body: {
          message: text,
          conversationId: conversationId || undefined,
          requestId: streamId,
          ...workspace?.requestData()
        },
        signal: chatController.signal
      });
      if (!alive() || currentGeneration !== generation) return;
      conversationId = result.conversationId;
      streamPreview.remove();
      addMessage({ role: "user", content: text });
      addMessage({ role: "assistant", ...result });
      message.value = "";
      await loadHistory();
    } catch (error) {
      streamPreview.remove();
      if (error.name === "AbortError") {
        App.toast(t("cancelled"));
        loadHistory().catch(notice);
      } else notice(error);
    } finally {
      streamId = "";
      chatController = null;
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
    if (alive()) {
      workspace = await mountAssistantWorkspace({
        host,
        request,
        node,
        button,
        t,
        alive,
        notice,
        sections: { settingsCard, toolbar, status, snapshotCard, transcript, chatForm, operations, development },
        onAvailability: value => {
          chatAvailable = value;
          setBusy(busy);
        },
        onMode: () => setBusy(busy),
        onContextChange: () => {
          if (busy) return;
          generation++;
          conversationId = "";
          threads.value = "";
          transcript.replaceChildren();
        },
        onStop: () => chatController?.abort(),
        onText: data => {
          if (
            !alive() ||
            !streamId ||
            data?.requestId !== streamId ||
            typeof data.text !== "string" ||
            data.text.length > 24000
          )
            return;
          if (!streamPreview.isConnected) transcript.append(streamPreview);
          streamPreview.textContent = data.text;
        },
        onBrief: item => {
          showBrief(item);
          loadBriefs().catch(notice);
        },
        onPreview: previewAction
      });
      setBusy(busy);
    }
  } catch (error) {
    notice(error);
  }
  return cleanup;
};

async function mountAssistantWorkspace(ctx) {
  const { host, request, node, button, t, alive, notice, sections } = ctx;
  let initial;
  try {
    initial = await request("/profiles");
  } catch (error) {
    // An older backend can still use the existing OpenAI and operation panels.
    if (error.status !== 404 && error.name !== "SyntaxError") notice(error);
    return null;
  }
  if (!alive() || !Array.isArray(initial?.profiles)) return null;
  let info = initial,
    profileBusy = false,
    inspectionBusy = false,
    dirty = false,
    editing = "legacy",
    current = null,
    bindingMismatch = false;
  const uid = "assistant-" + crypto.randomUUID();
  const nav = node("ul", "", "nav nav-tabs nav-line-tabs nav-stretch fs-6 mb-5");
  nav.setAttribute("role", "tablist");
  nav.dataset.assistantWorkspace = "tabs";
  const content = node("div", "", "tab-content");
  const panes = {},
    links = {};
  function activate(id) {
    for (const name of Object.keys(panes)) {
      const active = name === id;
      panes[name].hidden = !active;
      panes[name].classList.toggle("active", active);
      panes[name].classList.toggle("show", active);
      links[name].classList.toggle("active", active);
      links[name].setAttribute("aria-selected", String(active));
      links[name].tabIndex = active ? 0 : -1;
    }
  }
  for (const id of ["overview", "chat", "tools", "briefs", "history", "connections"]) {
    const li = node("li", "", "nav-item"),
      link = node("a", t("tab_" + id), "nav-link px-3");
    link.href = "#" + uid + "-" + id;
    link.id = uid + "-link-" + id;
    link.dataset.bsToggle = "tab";
    link.dataset.assistantTab = id;
    link.setAttribute("role", "tab");
    link.setAttribute("aria-controls", uid + "-" + id);
    const pane = node("section", "", "tab-pane fade");
    pane.id = uid + "-" + id;
    pane.setAttribute("role", "tabpanel");
    pane.setAttribute("aria-labelledby", link.id);
    pane.tabIndex = 0;
    link.addEventListener("click", event => {
      event.preventDefault();
      window.bootstrap?.Tab.getOrCreateInstance(link).show();
      activate(id);
    });
    link.addEventListener("keydown", event => {
      if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const ids = Object.keys(panes),
        index = ids.indexOf(id);
      const next =
        event.key === "Home"
          ? ids[0]
          : event.key === "End"
            ? ids.at(-1)
            : ids[(index + (event.key === "ArrowRight" ? 1 : -1) + ids.length) % ids.length];
      links[next].click();
      links[next].focus();
    });
    li.append(link);
    nav.append(li);
    content.append(pane);
    panes[id] = pane;
    links[id] = link;
  }
  host.insertBefore(nav, sections.settingsCard);
  host.insertBefore(content, sections.settingsCard);
  panes.overview.append(sections.status, sections.snapshotCard);
  panes.chat.append(sections.toolbar, sections.transcript, sections.chatForm);
  panes.tools.append(sections.operations);
  panes.briefs.append(sections.development);
  panes.connections.append(sections.settingsCard);
  sections.settingsCard.hidden = true;
  activate("overview");

  const select = (label, values, attribute) => {
    const el = node("select", "", "form-select form-select-sm mw-100");
    el.setAttribute("aria-label", t(label));
    if (attribute) el.dataset[attribute[0]] = attribute[1];
    for (const [value, text] of values) {
      const option = node("option", text);
      option.value = value;
      el.append(option);
    }
    return el;
  };
  const checkbox = label => {
    const input = node("input", "", "form-check-input");
    input.type = "checkbox";
    const wrapper = node("label", "", "form-check d-flex align-items-center gap-2");
    wrapper.append(input, node("span", t(label)));
    return { input, wrapper };
  };
  const card = (parent, title) => {
    const item = node("div", "", "card card-body border border-gray-200 mb-5");
    item.append(node("h4", t(title), "mb-4"));
    parent.append(item);
    return item;
  };
  const pre = value => {
    const item = node("pre", value, "fs-7 mb-0");
    item.style.whiteSpace = "pre-wrap";
    item.style.overflowWrap = "anywhere";
    return item;
  };
  const download = (name, value) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
    const link = node("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const mode = select(
    "mode",
    [
      ["builtin", t("mode_builtin")],
      ["api", t("mode_api")]
    ],
    ["assistantMode", "select"]
  );
  const chatProfile = select("profile", [], ["assistantProfile", "chat"]);
  const stop = button("stop", "btn btn-sm btn-light-danger mt-3 align-self-start");
  stop.dataset.assistantStream = "stop";
  stop.hidden = true;
  stop.addEventListener("click", ctx.onStop);
  const chatControls = node("div", "", "row g-3 mb-4");
  const modeCol = node("div", "", "col-md-5"),
    profileCol = node("div", "", "col-md-7");
  modeCol.append(node("label", t("mode"), "form-label"), mode);
  profileCol.append(node("label", t("profile"), "form-label"), chatProfile);
  chatControls.append(modeCol, profileCol);
  const contextControls = node("div", "", "d-flex flex-wrap gap-4 mb-4");
  const contexts = {};
  for (const name of ["diagnostics", "logs", "knowledge"]) {
    const item = checkbox("context_" + name);
    item.input.checked = name !== "knowledge";
    contexts[name] = item.input;
    contextControls.append(item.wrapper);
  }
  const stream = checkbox("stream");
  stream.input.checked = true;
  contextControls.append(stream.wrapper);
  const modeHint = node("p", "", "text-muted fs-7");
  const templates = select("prompt_template", [
    ["", t("prompt_template")],
    ...["summary", "diagnose", "tests"].map(name => [name, t("template_" + name)])
  ]);
  templates.dataset.assistantChat = "template";
  templates.classList.add("mb-3");
  templates.addEventListener("change", async () => {
    if (!templates.value) return;
    const message = sections.chatForm.querySelector("textarea");
    if (message.value.trim() && !(await App.confirm(t("replace_draft")))) {
      templates.value = "";
      return;
    }
    message.value = t("template_text_" + templates.value);
    message.dispatchEvent(new Event("input", { bubbles: true }));
    templates.value = "";
    message.focus();
  });
  sections.chatForm.prepend(chatControls, modeHint, templates, contextControls);
  sections.chatForm.append(stop);
  const availability = () => {
    const selected = info.profiles.find(item => item.id === chatProfile.value);
    const available = selected?.enabled && selected.configured;
    profileCol.hidden = mode.value !== "api";
    contextControls.hidden = mode.value !== "api";
    stream.input.disabled = selected?.capabilities?.stream !== true;
    modeHint.textContent = t(
      bindingMismatch ? "context_changed" : mode.value === "builtin" ? "builtin_hint" : "api_context_hint"
    );
    ctx.onAvailability(Boolean(available && !bindingMismatch));
    ctx.onMode();
  };
  const changeContext = () => {
    bindingMismatch = false;
    ctx.onContextChange();
    availability();
  };
  mode.addEventListener("change", changeContext);
  chatProfile.addEventListener("change", changeContext);
  const onText = data => ctx.onText(data);
  App.socket?.on("admin:assistant:stream", onText);

  const profileCard = card(panes.connections, "profiles_title");
  profileCard.append(node("p", t("profiles_hint"), "text-muted"));
  if (info.defaultMissing) profileCard.append(node("p", t("default_missing"), "text-muted"));
  const editorSelect = select("profile", [], ["assistantProfile", "select"]);
  const newProfile = button("profile_new"),
    refreshProfiles = button("refresh");
  newProfile.dataset.assistantProfile = "new";
  const profileToolbar = node("div", "", "d-flex flex-wrap gap-3 mb-4");
  profileToolbar.append(editorSelect, newProfile, refreshProfiles);
  profileCard.append(profileToolbar);
  const editor = node("form", "", "row g-4");
  editor.dataset.editModal = "admin.edit";
  const controls = {};
  for (const name of [
    "name",
    "protocol",
    "jsonMode",
    "baseUrl",
    "model",
    "apiKey",
    "network",
    "authMode",
    "timeoutSeconds",
    "maxOutputTokens",
    "maxRepairTokens",
    "temperature",
    "dailyRequests",
    "dailyTokens",
    "inputPrice",
    "outputPrice"
  ]) {
    const group = node("label", "", "col-12 col-md-6 form-label mb-0");
    group.append(node("span", t("profile_" + name), "d-block mb-2"));
    let input;
    if (["protocol", "jsonMode", "network", "authMode"].includes(name))
      input = select(
        "profile_" + name,
        (name === "protocol"
          ? info.protocols
          : name === "jsonMode"
            ? ["schema", "object", "prompt"]
            : name === "network"
              ? ["public", "trusted"]
              : ["key", "none"]
        ).map(value => [value, t("option_" + value)])
      );
    else {
      input = node("input", "", "form-control form-control-sm");
      input.type =
        name === "apiKey"
          ? "password"
          : [
                "timeoutSeconds",
                "maxOutputTokens",
                "maxRepairTokens",
                "temperature",
                "dailyRequests",
                "dailyTokens",
                "inputPrice",
                "outputPrice"
              ].includes(name)
            ? "number"
            : "text";
      if (input.type === "number") {
        input.min = "0";
        input.step = ["temperature", "inputPrice", "outputPrice"].includes(name) ? "any" : "1";
      } else input.maxLength = { name: 80, model: 200, baseUrl: 1000, apiKey: 2048 }[name];
      if (name === "apiKey") {
        input.autocomplete = "new-password";
        input.placeholder = t("key_hint");
      } else if (input.type === "text") input.required = true;
    }
    input.dataset.assistantProfile = name;
    input.setAttribute("aria-label", t("profile_" + name));
    controls[name] = input;
    group.append(input);
    editor.append(group);
  }
  const isEnabled = checkbox("enabled"),
    editorAllowed = checkbox("editor_allowed"),
    clearKey = checkbox("clear_key");
  isEnabled.input.dataset.assistantProfile = "enabled";
  editorAllowed.input.dataset.assistantProfile = "editorAllowed";
  for (const name of ["protocol", "network", "baseUrl", "model", "authMode"]) {
    controls[name].addEventListener("input", () => {
      editorAllowed.input.checked = false;
    });
  }
  clearKey.input.dataset.assistantProfile = "clearKey";
  const footer = node("div", "", "col-12 d-flex flex-wrap align-items-center gap-4");
  const save = button("save", "btn btn-sm btn-primary"),
    probe = button("profile_probe"),
    makeDefault = button("profile_default"),
    remove = button("profile_delete", "btn btn-sm btn-light-danger");
  save.type = "submit";
  for (const [element, name] of [
    [save, "save"],
    [probe, "probe"],
    [makeDefault, "default"],
    [remove, "delete"]
  ])
    element.dataset.assistantProfile = name;
  footer.append(isEnabled.wrapper, editorAllowed.wrapper, clearKey.wrapper, save, probe, makeDefault, remove);
  const requestTarget = node("p", "", "col-12 text-muted fs-7 mb-0");
  const requestUrl = node("code");
  requestUrl.dataset.assistantProfile = "requestUrl";
  requestUrl.style.overflowWrap = "anywhere";
  requestUrl.style.whiteSpace = "normal";
  requestTarget.append(node("span", t("request_target") + " "), requestUrl);
  const showRequestTarget = () => {
    const base = controls.baseUrl.value.trim().replace(/\/+$/, ""),
      protocol = controls.protocol.value;
    const suffix = {
      responses: "/responses",
      chat_completions: "/chat/completions",
      anthropic: "/messages",
      ollama: "/api/chat"
    }[protocol];
    requestUrl.textContent =
      base +
      (protocol === "gemini"
        ? "/models/" + encodeURIComponent(controls.model.value.trim().replace(/^models\//, "")) + ":generateContent"
        : suffix || "");
  };
  editor.append(requestTarget);
  editor.addEventListener("input", showRequestTarget);
  editor.addEventListener("change", showRequestTarget);
  const profileStatus = node("p", "", "col-12 text-muted fs-7 mb-0");
  profileStatus.dataset.assistantProfile = "status";
  const probeOutput = node("div", "", "col-12");
  probeOutput.dataset.assistantProfile = "probeResults";
  editor.append(footer, profileStatus, probeOutput);
  profileCard.append(editor);
  function fill(profile) {
    editing = profile?.id || "";
    editorSelect.value = editing;
    for (const [name, input] of Object.entries(controls))
      input.value =
        name === "apiKey"
          ? ""
          : (profile?.[name] ??
            {
              protocol: "responses",
              jsonMode: "schema",
              baseUrl: "https://api.openai.com/v1",
              network: "public",
              authMode: "key",
              timeoutSeconds: 60,
              maxOutputTokens: 2200,
              maxRepairTokens: 8192,
              dailyRequests: 100,
              dailyTokens: 0
            }[name] ??
            "");
    for (const name of ["protocol", "baseUrl", "network", "authMode"]) controls[name].disabled = editing === "legacy";
    isEnabled.input.checked = profile?.enabled ?? true;
    editorAllowed.input.checked = profile?.editorAllowed === true;
    clearKey.input.checked = false;
    probe.disabled = !editing || !profile?.enabled || !profile?.configured;
    makeDefault.disabled = !editing || !profile?.enabled || info.defaultProfile === editing;
    remove.disabled = !editing || editing === "legacy" || info.defaultProfile === editing;
    profileStatus.textContent = profile
      ? [
          t(profile.keyError ? "key_unreadable" : profile.configured ? "configured" : "missing_key"),
          t("key_source_" + profile.keySource),
          profile.capabilities?.basis === "legacy_contract"
            ? t("legacy_capability")
            : t("capabilities") +
              ": " +
              ["chat", "tools", "json", "stream"]
                .map(
                  key =>
                    t("capability_" + key) +
                    " " +
                    t(
                      profile.capabilities?.[key] === true
                        ? "passed"
                        : profile.capabilities?.[key] === false
                          ? "not_supported"
                          : "not_checked"
                    )
                )
                .join(" · ")
        ].join(" · ")
      : t("profile_new_hint");
    showRequestTarget();
    probeOutput.replaceChildren();
    dirty = false;
  }
  function renderProfileChoices() {
    const previous = chatProfile.value;
    editorSelect.replaceChildren();
    chatProfile.replaceChildren();
    for (const profile of info.profiles) {
      const label = profile.name + (profile.id === info.defaultProfile ? " · " + t("default_badge") : "");
      for (const select of [editorSelect, chatProfile]) {
        const option = node("option", label);
        option.value = profile.id;
        select.append(option);
      }
    }
    chatProfile.value = info.profiles.some(item => item.id === previous) ? previous : info.defaultProfile;
    if (!dirty) fill(info.profiles.find(item => item.id === editing) || info.profiles[0]);
    availability();
  }
  async function loadProfiles() {
    const value = await request("/profiles");
    if (!alive()) return;
    info = value;
    renderProfileChoices();
  }
  editor.addEventListener("input", () => {
    dirty = true;
  });
  editor.addEventListener("change", () => {
    dirty = true;
  });
  controls.protocol.addEventListener("change", () => {
    if (editing) return;
    const protocol = controls.protocol.value;
    controls.baseUrl.value = {
      responses: "https://api.openai.com/v1",
      chat_completions: "https://api.openai.com/v1",
      anthropic: "https://api.anthropic.com/v1",
      gemini: "https://generativelanguage.googleapis.com/v1beta",
      ollama: "http://host.docker.internal:11434"
    }[protocol];
    controls.model.value = "";
    controls.network.value = protocol === "ollama" ? "trusted" : "public";
    controls.authMode.value = protocol === "ollama" ? "none" : "key";
  });
  editorSelect.addEventListener("change", async () => {
    if (dirty && !(await App.confirm(t("discard_profile")))) {
      editorSelect.value = editing;
      return;
    }
    fill(info.profiles.find(item => item.id === editorSelect.value));
  });
  newProfile.addEventListener("click", async () => {
    if (!dirty || (await App.confirm(t("discard_profile")))) fill(null);
  });
  refreshProfiles.addEventListener("click", async () => {
    if (!dirty || (await App.confirm(t("discard_profile")))) {
      dirty = false;
      loadProfiles().catch(notice);
    }
  });
  async function profileAction(action) {
    if (profileBusy || (action !== "save" && !editing)) return;
    if (action !== "save" && dirty) {
      App.toast(t("save_before_probe"), true);
      return;
    }
    if (action === "delete" && !(await App.confirm(t("profile_delete_confirm")))) return;
    profileBusy = true;
    const buttons = [save, probe, makeDefault, remove, newProfile, refreshProfiles];
    buttons.forEach(item => {
      item.disabled = true;
    });
    try {
      if (!(await App.ensureRecentAuth()) || !alive()) return;
      let value;
      if (action === "save") {
        const body = {};
        for (const [name, input] of Object.entries(controls))
          body[name] =
            input.type === "number"
              ? input.value === "" && ["temperature", "inputPrice", "outputPrice"].includes(name)
                ? null
                : Number(input.value)
              : input.value.trim();
        Object.assign(body, {
          enabled: isEnabled.input.checked,
          editorAllowed: editorAllowed.input.checked,
          clearKey: clearKey.input.checked
        });
        if (editing) body.revision = info.profiles.find(item => item.id === editing).revision;
        value = await request("/profiles" + (editing ? "/" + encodeURIComponent(editing) : ""), {
          method: editing ? "PUT" : "POST",
          body
        });
        editing = value.id;
        dirty = false;
        controls.apiKey.value = "";
      } else if (action === "delete") {
        await request("/profiles/" + encodeURIComponent(editing), {
          method: "DELETE",
          body: { revision: info.profiles.find(item => item.id === editing).revision }
        });
        editing = "legacy";
      } else
        value = await request(
          "/profiles/" + encodeURIComponent(editing) + "/" + (action === "default" ? "default" : "probe"),
          { method: "POST", body: {} }
        );
      if (!alive()) return;
      await loadProfiles();
      if (action === "probe") {
        for (const [name, result] of Object.entries(value.results))
          probeOutput.append(
            node(
              "p",
              t("capability_" + name) +
                ": " +
                t(result.ok ? "passed" : "not_supported") +
                (result.code ? " · " + App.t(result.code) : ""),
              result.ok ? "text-success" : "text-warning"
            )
          );
      }
      App.toast(t(action === "probe" ? "probe_complete" : "saved"));
    } catch (error) {
      notice(error);
    } finally {
      profileBusy = false;
      if (alive()) {
        save.disabled = newProfile.disabled = refreshProfiles.disabled = false;
        const profile = info.profiles.find(item => item.id === editing);
        probe.disabled = !profile?.enabled || !profile?.configured;
        makeDefault.disabled = !profile?.enabled || editing === info.defaultProfile;
        remove.disabled = !editing || editing === "legacy" || editing === info.defaultProfile;
      }
    }
  }
  editor.addEventListener("submit", event => {
    event.preventDefault();
    profileAction("save");
  });
  probe.addEventListener("click", () => profileAction("probe"));
  makeDefault.addEventListener("click", () => profileAction("default"));
  remove.addEventListener("click", () => profileAction("delete"));

  const overview = card(panes.overview, "inspection_title");
  panes.overview.prepend(overview);
  overview.append(node("p", t("builtin_hint"), "text-muted"));
  const inspectionControls = node("div", "", "d-flex flex-wrap gap-3 mb-4");
  const inspect = button("inspect", "btn btn-sm btn-primary"),
    exportReport = button("report_export"),
    createIncident = button("incident_create");
  inspect.dataset.assistantInspection = "capture";
  exportReport.dataset.assistantInspection = "export";
  createIncident.dataset.assistantInspection = "brief";
  exportReport.disabled = createIncident.disabled = true;
  inspectionControls.append(inspect, exportReport, createIncident);
  const inspectionOutput = node("div");
  inspectionOutput.dataset.assistantInspection = "output";
  inspectionOutput.append(node("p", t("capture_to_begin"), "text-muted"));
  overview.append(inspectionControls, inspectionOutput);
  const historyCard = card(panes.history, "inspection_history");
  const before = select("compare_before", [], ["assistantInspection", "before"]),
    after = select("compare_after", [], ["assistantInspection", "after"]);
  const compare = button("compare"),
    showInspection = button("inspection_open");
  compare.dataset.assistantInspection = "compare";
  const historyControls = node("div", "", "d-flex flex-wrap gap-3 mb-4");
  historyControls.append(before, after, compare, showInspection);
  const comparison = node("div");
  comparison.dataset.assistantInspection = "comparison";
  historyCard.append(historyControls, comparison);
  function showInspectionData(item) {
    current = item;
    inspectionOutput.replaceChildren();
    exportReport.disabled = createIncident.disabled = false;
    inspectionOutput.append(
      node("p", t("evidence_at") + " " + App.formatDateTime(item.evidence.collectedAt), "text-muted fs-7")
    );
    for (const finding of item.findings || []) {
      const findingCard = node("div", "", "border rounded p-4 mb-3");
      findingCard.append(
        node(
          "h5",
          App.t(finding.titleKey) +
            (finding.value === null
              ? ""
              : " · " +
                (["up", "down", "warning", "unknown", "not_configured", "unavailable"].includes(finding.value)
                  ? t("observed_" + finding.value)
                  : typeof finding.value === "boolean"
                    ? t(finding.value ? "observed_yes" : "observed_no")
                    : String(finding.value)))
        ),
        node("p", App.t(finding.hintKey), "text-muted mb-2"),
        node(
          "span",
          t("level_" + finding.level),
          "badge badge-light-" +
            ({ critical: "danger", warning: "warning", normal: "success" }[finding.level] || "secondary")
        )
      );
      if (["cache_rebuild", "cache_reconnect", "restart_tts"].includes(finding.action)) {
        const preview = button("preview");
        preview.addEventListener("click", () => ctx.onPreview(finding.action));
        findingCard.append(preview);
      }
      inspectionOutput.append(findingCard);
    }
    const op = item.evidence.operations;
    if (op) {
      const details = node("details", "", "border rounded p-3 mb-3");
      details.append(node("summary", t("operational_report"), "cursor-pointer fw-semibold"));
      for (const name of ["backup", "jobs", "addons", "providers", "ci"]) {
        const group = node("details", "", "mt-3");
        group.append(node("summary", t("report_" + name), "cursor-pointer"), pre(JSON.stringify(op[name], null, 2)));
        details.append(group);
      }
      details.append(node("p", t("ci_evidence_hint"), "text-muted fs-7 mt-3"));
      inspectionOutput.append(details);
    }
    if (item.groups?.length) {
      const errors = node("details", "", "border rounded p-3");
      errors.append(node("summary", t("error_groups"), "cursor-pointer fw-semibold"));
      for (const group of item.groups)
        errors.append(
          pre(
            [group.count + " × " + group.message, group.path, (group.requestIds || []).join(", ")]
              .filter(Boolean)
              .join("\n")
          )
        );
      inspectionOutput.append(errors);
    }
  }
  async function loadInspections() {
    const rows = await request("/inspections");
    if (!alive()) return;
    const previous = before.value,
      latest = after.value;
    for (const select of [before, after]) {
      select.replaceChildren();
      for (const row of rows) {
        const option = node("option", App.formatDateTime(row.createdAt));
        option.value = row._id;
        select.append(option);
      }
    }
    before.value = rows.some(row => row._id === previous) ? previous : rows[1]?._id || rows[0]?._id || "";
    after.value = rows.some(row => row._id === latest) ? latest : rows[0]?._id || "";
    compare.disabled = rows.length < 2;
    showInspection.disabled = !rows.length;
    if (!current && rows.length) {
      const item = await request("/inspections/" + rows[0]._id);
      if (alive()) showInspectionData(item);
    }
  }
  inspect.addEventListener("click", async () => {
    if (inspectionBusy) return;
    inspectionBusy = true;
    inspect.disabled = true;
    try {
      const item = await request("/inspections", { method: "POST", body: {} });
      if (!alive()) return;
      showInspectionData(item);
      after.value = "";
      await loadInspections();
      App.toast(t("inspection_complete"));
    } catch (error) {
      notice(error);
    } finally {
      inspectionBusy = false;
      if (alive()) inspect.disabled = false;
    }
  });
  showInspection.addEventListener("click", async () => {
    try {
      const item = await request("/inspections/" + after.value);
      if (alive()) {
        showInspectionData(item);
        activate("overview");
      }
    } catch (error) {
      notice(error);
    }
  });
  exportReport.addEventListener("click", () => {
    if (current) download("assistant-report-" + current._id + ".json", current);
  });
  createIncident.addEventListener("click", async () => {
    if (!current || createIncident.disabled) return;
    const title = await App.prompt(t("incident_title_prompt"), t("incident_title"));
    if (!title?.trim() || !alive()) return;
    createIncident.disabled = true;
    try {
      const item = await request("/inspections/" + current._id + "/brief", {
        method: "POST",
        body: { title: title.trim() }
      });
      if (alive()) {
        ctx.onBrief(item);
        activate("briefs");
        App.toast(t("brief_saved"));
      }
    } catch (error) {
      notice(error);
    } finally {
      if (alive()) createIncident.disabled = false;
    }
  });
  compare.addEventListener("click", async () => {
    if (!before.value || !after.value || compare.disabled) return;
    compare.disabled = true;
    try {
      const value = await request("/inspections/compare", {
        method: "POST",
        body: { before: before.value, after: after.value }
      });
      if (!alive()) return;
      comparison.replaceChildren(
        node("p", App.formatDateTime(value.beforeAt) + " → " + App.formatDateTime(value.afterAt), "text-muted")
      );
      if (!value.changes.length) comparison.append(node("p", t("no_changes")));
      for (const change of value.changes)
        comparison.append(
          pre(
            change.field +
              ": " +
              JSON.stringify(change.before) +
              " → " +
              JSON.stringify(change.after) +
              (change.delta === null ? "" : " (" + (change.delta > 0 ? "+" : "") + change.delta + ")")
          )
        );
    } catch (error) {
      notice(error);
    } finally {
      if (alive()) compare.disabled = false;
    }
  });

  const knowledge = card(panes.tools, "knowledge_title");
  panes.tools.prepend(knowledge);
  const searchForm = node("form", "", "d-flex flex-wrap gap-3 mb-4"),
    query = node("input", "", "form-control flex-grow-1");
  query.maxLength = 4000;
  query.required = true;
  query.placeholder = t("knowledge_prompt");
  query.setAttribute("aria-label", t("knowledge_title"));
  query.dataset.assistantKnowledge = "query";
  const search = button("search", "btn btn-sm btn-primary");
  search.type = "submit";
  const searchOutput = node("div");
  searchOutput.dataset.assistantKnowledge = "results";
  searchForm.append(query, search);
  knowledge.append(searchForm, searchOutput);
  searchForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (search.disabled || !query.value.trim()) return;
    search.disabled = true;
    try {
      const result = await request("/builtin/query", { method: "POST", body: { query: query.value.trim() } });
      if (!alive()) return;
      searchOutput.replaceChildren();
      for (const link of result.links || []) {
        const a = node("a", App.t(link.titleKey), "btn btn-sm btn-light-primary me-3 mb-3");
        a.href = link.href;
        searchOutput.append(a);
      }
      for (const doc of result.documents || []) {
        const entry = node("details", "", "border rounded p-3 mb-3");
        entry.open = true;
        entry.append(
          node("summary", doc.file + ":" + doc.line, "fw-semibold cursor-pointer"),
          pre(doc.excerpt),
          node("p", t("source_release") + " " + (doc.releaseSha || "—").slice(0, 12), "text-muted fs-7 mt-3")
        );
        searchOutput.append(entry);
      }
      if (!result.documents?.length) searchOutput.append(node("p", t("knowledge_empty"), "text-muted"));
    } catch (error) {
      notice(error);
    } finally {
      if (alive()) search.disabled = false;
    }
  });
  const guided = card(panes.tools, "guided_title");
  const flowsPending = request("/workflows")
    .then(flows => {
      if (alive())
        for (const flow of flows) {
          const item = node("details", "", "border rounded p-3 mb-3");
          item.append(node("summary", App.t(flow.titleKey), "fw-semibold cursor-pointer"));
          const list = node("ol", "", "ps-5 mt-3");
          for (const step of flow.steps) list.append(node("li", App.t(step.instructionKey), "mb-3"));
          const create = button("workflow_brief");
          create.dataset.assistantWorkflow = flow.topic;
          create.addEventListener("click", async () => {
            if (create.disabled) return;
            create.disabled = true;
            try {
              const brief = await request("/briefs", {
                method: "POST",
                body: {
                  kind: "bug",
                  title: App.t(flow.titleKey),
                  description: flow.steps.map(step => App.t(step.instructionKey)).join("\n"),
                  expected: t("incident_expected"),
                  actual: t("workflow_verification_hint")
                }
              });
              if (alive()) {
                ctx.onBrief(brief);
                activate("briefs");
                App.toast(t("brief_saved"));
              }
            } catch (error) {
              notice(error);
            } finally {
              if (alive()) create.disabled = false;
            }
          });
          item.append(list, node("p", t("workflow_verification_hint"), "text-muted fs-7"), create);
          guided.append(item);
        }
    })
    .catch(notice);

  const usageCard = card(panes.history, "usage_title"),
    usageReload = button("refresh"),
    usageOutput = node("div");
  usageOutput.dataset.assistantUsage = "output";
  usageReload.dataset.assistantUsage = "reload";
  usageCard.append(node("p", t("usage_hint"), "text-muted"), usageReload, usageOutput);
  async function loadUsage() {
    usageReload.disabled = true;
    try {
      const result = await request("/usage");
      if (!alive()) return;
      const groups = new Map();
      for (const row of result.rows) {
        const group = groups.get(row.profile) || {
          profile: row.profile,
          requests: 0,
          failures: 0,
          inputTokens: 0,
          outputTokens: 0,
          chargedTokens: 0,
          durationMs: 0,
          estimatedUsd: 0,
          pricedRequests: 0,
          unknownUsage: 0
        };
        for (const name of Object.keys(group)) if (name !== "profile") group[name] += Number(row[name]) || 0;
        groups.set(row.profile, group);
      }
      usageOutput.replaceChildren();
      if (!groups.size) usageOutput.append(node("p", t("usage_empty"), "text-muted mt-3"));
      for (const group of groups.values()) {
        const item = node("div", "", "border rounded p-4 mt-3");
        item.append(
          node("h5", info.profiles.find(profile => profile.id === group.profile)?.name || t("removed_profile"))
        );
        for (const name of ["requests", "failures", "inputTokens", "outputTokens", "chargedTokens", "unknownUsage"])
          item.append(node("p", t("usage_" + name) + ": " + group[name], "mb-2"));
        item.append(
          node(
            "p",
            t("usage_latency") + ": " + Math.round(group.durationMs / Math.max(1, group.requests)) + " ms",
            "mb-2"
          )
        );
        item.append(
          node(
            "p",
            t("usage_estimate") +
              ": " +
              (group.pricedRequests ? "$" + group.estimatedUsd.toFixed(6) : t("not_configured")),
            "text-muted mb-0"
          )
        );
        usageOutput.append(item);
      }
    } finally {
      if (alive()) usageReload.disabled = false;
    }
  }
  usageReload.addEventListener("click", () => loadUsage().catch(notice));
  const synchronize = () => {
    if (!alive()) return;
    if (!profileBusy) loadProfiles().catch(notice);
    if (!inspectionBusy) loadInspections().catch(notice);
    loadUsage().catch(notice);
  };
  const refreshUsage = () => {
    if (alive()) loadUsage().catch(notice);
  };
  const refreshInspections = () => {
    if (alive() && !inspectionBusy) loadInspections().catch(notice);
  };
  App.socket?.on("connect", synchronize);
  App.socket?.on("admin:assistant:profiles", synchronize);
  App.socket?.on("admin:assistant:usage", refreshUsage);
  App.socket?.on("admin:assistant:inspections", refreshInspections);
  renderProfileChoices();
  const selected = info.profiles.find(item => item.id === chatProfile.value);
  mode.value = selected?.enabled && selected.configured ? "api" : "builtin";
  availability();
  await Promise.allSettled([flowsPending, loadInspections().catch(notice), loadUsage().catch(notice)]);
  if (!alive()) {
    App.socket?.off("admin:assistant:stream", onText);
    App.socket?.off("connect", synchronize);
    App.socket?.off("admin:assistant:profiles", synchronize);
    App.socket?.off("admin:assistant:usage", refreshUsage);
    App.socket?.off("admin:assistant:inspections", refreshInspections);
    return null;
  }
  nav.dataset.assistantReady = "true";
  return {
    mode: () => mode.value,
    resetBinding() {
      bindingMismatch = false;
      availability();
    },
    selectContext(value, profileId, revision) {
      mode.value = value;
      if (value === "api") chatProfile.value = profileId;
      const profile = info.profiles.find(item => item.id === profileId);
      bindingMismatch = value === "api" && (!profile || profile.revision !== revision);
      availability();
    },
    requestData: () => ({
      mode: mode.value,
      profileId: chatProfile.value,
      context: Object.entries(contexts)
        .filter(([, value]) => value.checked)
        .map(([name]) => name),
      stream: stream.input.checked && !stream.input.disabled
    }),
    setBusy(value) {
      stop.hidden = !value;
      mode.disabled = chatProfile.disabled = templates.disabled = value;
    },
    dispose() {
      App.socket?.off("admin:assistant:stream", onText);
      App.socket?.off("connect", synchronize);
      App.socket?.off("admin:assistant:profiles", synchronize);
      App.socket?.off("admin:assistant:usage", refreshUsage);
      App.socket?.off("admin:assistant:inspections", refreshInspections);
    }
  };
}
