"use strict";
window.createCodeEditorAssistant = ctx => {
  const { App, node, button, t, perform, active, current, changed, alive, request, mutate, base, signal, applyBatch } =
    ctx;
  const panel = node("details", "", "mb-3");
  panel.dataset.editorAssistant = "1";
  const controls = node("div", "", "d-flex gap-2 flex-wrap align-items-center");
  const task = node("select", "", "form-select form-select-sm w-auto mw-100");
  task.setAttribute("aria-label", t("ai_title"));
  for (const name of ["explain", "debug", "optimize", "tests"]) {
    const option = node("option", t("ai_" + name));
    option.value = name;
    task.append(option);
  }
  let running;
  const review = button(t("ai_review"), () => perform(start), "btn btn-sm btn-light-primary");
  review.dataset.editorAi = "review";
  const cancel = button(t("ai_abort"), () => running?.abort(), "btn btn-sm btn-light-danger");
  cancel.dataset.editorAi = "cancel";
  cancel.hidden = true;
  controls.append(task, review, cancel);
  const status = node("p", "", "text-muted fs-7 mt-2");
  status.setAttribute("role", "status");
  panel.append(
    node("summary", t("ai_title"), "py-3 fw-semibold"),
    node("p", t("ai_help"), "text-muted fs-7"),
    controls,
    status
  );
  const code = (text, styles = "") => {
    const area = node("pre", text, "p-3 rounded text-start fs-7 overflow-auto " + styles);
    area.style.whiteSpace = "pre-wrap";
    area.style.overflowWrap = "anywhere";
    area.style.maxHeight = "210px";
    return area;
  };
  function confirm(review, filename) {
    const content = node("div", "", "text-start text-break");
    content.dataset.editorAiReview = "1";
    content.append(
      node("div", review.provider + " · " + review.model + " · " + review.endpoint, "fw-semibold"),
      node(
        "p",
        review.estimate == null
          ? t("ai_unpriced")
          : t("ai_price", { price: review.estimate.toFixed(6), tokens: review.maxTokens }),
        "text-muted fs-7"
      ),
      node("strong", filename),
      code(review.text, "bg-light")
    );
    const prompt = node("details", "", "mb-3");
    prompt.append(node("summary", t("ai_prompt")), code(review.instructions));
    content.append(prompt, node("p", t("ai_permission"), "fs-7"));
    return window.Swal.fire({
      titleText: t("ai_review"),
      html: content,
      showCancelButton: true,
      focusCancel: true,
      confirmButtonText: t("ai_send"),
      cancelButtonText: t("apply_cancel")
    });
  }
  async function choose(result) {
    const summary = node("div", "", "text-start text-break");
    summary.dataset.editorAiResponse = "1";
    summary.append(node("p", result.summary));
    if (result.hunks.length) summary.append(node("p", t("ai_choose"), "text-muted fs-7"));
    const boxes = result.hunks.map(hunk => {
      const block = node("div", "", "border rounded p-3 mb-2");
      const label = node("label", "", "form-check mb-2");
      const checkbox = node("input", "", "form-check-input");
      checkbox.type = "checkbox";
      checkbox.dataset.editorAiHunk = String(hunk.id);
      label.append(checkbox, node("span", t("ai_part", { number: hunk.id + 1 }), "form-check-label"));
      block.append(label);
      if (hunk.before) block.append(code("− " + hunk.before, "bg-light-danger"));
      if (hunk.after) block.append(code("+ " + hunk.after, "bg-light-success"));
      summary.append(block);
      return checkbox;
    });
    const decision = await window.Swal.fire({
      titleText: t("ai_result"),
      html: summary,
      showCancelButton: true,
      showConfirmButton: boxes.length > 0,
      focusCancel: true,
      confirmButtonText: t("ai_compare"),
      cancelButtonText: t("apply_cancel"),
      preConfirm: () => {
        const selected = boxes.flatMap((el, index) => (el.checked ? [index] : []));
        if (selected.length) return selected;
        window.Swal.showValidationMessage(t("ai_choose"));
        return false;
      }
    });
    return decision.isConfirmed ? decision.value : null;
  }
  async function start() {
    const tab = active(),
      view = current(),
      selection = view.getSelection();
    if (!tab || !selection || selection.isEmpty()) return App.toast(t("ai_selection"), true);
    if (changed()) return App.toast(t("save_all_first"), true);
    const version = tab.model.getVersionId(),
      revision = tab.revision;
    const text = tab.model.getValueInRange(selection);
    const data = {
      path: tab.path,
      revision,
      enabled: true,
      task: task.value,
      language: document.documentElement.lang === "vi" ? "vi" : "en",
      start: tab.model.getOffsetAt(selection.getStartPosition()),
      end: tab.model.getOffsetAt(selection.getEndPosition())
    };
    running = new AbortController();
    const local = running.signal;
    const same = () =>
      alive() &&
      !local.aborted &&
      tab === active() &&
      version === tab.model.getVersionId() &&
      revision === tab.revision &&
      !changed();
    let id;
    try {
      const ready = await mutate("assistant/review", data, same, local);
      if (!ready) return;
      id = ready.id;
      if (!same() || ready.text !== text) return App.toast(t("project_stale"), true);
      const decision = await confirm(ready, tab.path);
      if (!decision.isConfirmed || !same()) return;
      cancel.hidden = false;
      status.textContent = t("ai_busy");
      const reply = await mutate("assistant/send", { id, approved: true }, same, local);
      status.textContent = "";
      cancel.hidden = true;
      if (!reply) return;
      id = reply.id;
      if (!same()) return;
      const selected = await choose(reply);
      if (!selected || !same()) return;
      const batch = await mutate("assistant/select", { id, selected }, same, local);
      if (batch && same()) {
        id = null;
        await applyBatch(batch);
      }
    } finally {
      cancel.hidden = true;
      status.textContent = local.aborted ? t("ai_cancelled") : "";
      running = null;
      if (id && alive())
        void request(base + "/assistant/reject", { method: "POST", body: { id }, signal }).catch(() => {});
    }
  }
  signal.addEventListener(
    "abort",
    () => {
      running?.abort();
      if (window.Swal?.getHtmlContainer?.()?.querySelector("[data-editor-ai-review],[data-editor-ai-response]"))
        window.Swal.close();
    },
    { once: true }
  );
  return panel;
};
