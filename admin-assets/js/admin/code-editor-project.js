"use strict";
window.createCodeEditorProject = ctx => {
  const {
    App,
    monaco,
    node,
    button,
    t,
    perform,
    active,
    current,
    changed,
    alive,
    request,
    mutate,
    base,
    signal,
    open,
    tabs,
    applyBatch,
    center
  } = ctx;
  const panel = node("details", "", "mt-4 mb-3");
  panel.dataset.editorProject = "1";
  const controls = node("div", "", "d-flex flex-wrap gap-2 mb-3");
  const state = node("p", "", "text-break text-muted fs-7");
  state.setAttribute("role", "status");
  state.dataset.projectState = "1";
  const results = node("div", "", "overflow-auto d-flex flex-wrap gap-2");
  results.style.maxHeight = "320px";
  panel.append(
    node("summary", t("project_title"), "fw-semibold py-3"),
    node("p", t("project_help"), "text-muted fs-7"),
    controls,
    state,
    results
  );
  const cancel = button(t("project_stop"), () => controller?.abort(), "btn btn-sm btn-light-danger");
  cancel.hidden = true;
  let controller;
  const actions = ["suggest", "definition", "references", "rename"];
  const task = action => perform(() => run(action));
  for (const action of actions) {
    const control = button(t("project_" + action), () => task(action), "btn btn-sm btn-light-primary");
    control.dataset.projectAction = action;
    controls.append(control);
  }
  controls.append(cancel);
  function attach(view) {
    const list = actions.map((action, i) =>
      view.addAction({
        id: "ismd5.project." + action,
        label: t("project_" + action),
        precondition: "editorTextFocus && (editorLangId == javascript || editorLangId == typescript)",
        contextMenuGroupId: "navigation",
        contextMenuOrder: 20 + i,
        run: () => task(action)
      })
    );
    return () => list.forEach(item => item.dispose());
  }
  async function visit(item) {
    const saved = await request(base + "/file?" + new URLSearchParams({ path: item.path }), { signal });
    if (!alive()) return;
    if (saved.revision !== item.revision) return App.toast(t("project_stale"), true);
    await open(item.path);
    const target = tabs.get(item.path);
    if (!alive()) return;
    if (!target || target.revision !== item.revision || target.model.getValue() !== target.saved)
      return App.toast(t("project_stale"), true);
    await open(item.path, item.line, item.column);
  }
  async function run(action) {
    const tab = active(),
      view = current();
    if (!tab || !/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(tab.path)) return App.toast(t("project_position"), true);
    if (changed()) return App.toast(t("save_all_first"), true);
    const version = tab.model.getVersionId(),
      { lineNumber: line, column } = view.getPosition();
    const data = { path: tab.path, revision: tab.revision, line, column, action };
    const same = () =>
      alive() &&
      active() === tab &&
      current() === view &&
      version === tab.model.getVersionId() &&
      tab.revision === data.revision &&
      !changed();
    if (action === "rename") {
      const next = await App.prompt(
        t("project_rename"),
        tab.model.getWordAtPosition({ lineNumber: line, column })?.word || ""
      );
      if (!next || !same()) return;
      data.next = next;
    }
    panel.open = true;
    results.replaceChildren();
    state.textContent = t("project_wait");
    cancel.hidden = false;
    controller = new AbortController();
    const scoped = controller.signal;
    try {
      const result =
        action === "rename"
          ? await mutate("project/rename", data, same, scoped)
          : await request(base + "/project", { method: "POST", body: data, signal: scoped });
      if (!alive() || scoped.aborted || !result) return;
      if (!same()) return App.toast(t("project_stale"), true);
      if (action === "rename") {
        cancel.hidden = true;
        return applyBatch(result);
      }
      center.project(result.diagnostics);
      state.textContent = [
        t("project_count", {
          count: result.scanned,
          total: result.totalFiles,
          ms: result.elapsed,
          mb: Math.ceil(result.heap / 1048576)
        }),
        result.partial ? t("project_partial") : "",
        result.total ? t("project_results", { count: result.items.length, total: result.total }) : t("empty")
      ]
        .filter(Boolean)
        .join(" · ");
      for (const item of result.items) {
        const link = item.path
          ? button(
              item.path + ":" + item.line + ":" + item.column,
              () => perform(() => visit(item)),
              "btn btn-sm btn-light text-start text-break"
            )
          : button(
              item.name,
              () => {
                if (!same()) return App.toast(t("project_stale"), true);
                const word = tab.model.getWordAtPosition({ lineNumber: line, column });
                const range = new monaco.Range(line, column - result.prefix.length, line, word?.endColumn ?? column);
                view.focus();
                view.pushUndoStop();
                view.executeEdits("suggestion", [{ range, text: item.name }]);
                view.pushUndoStop();
                results.replaceChildren();
              },
              "btn btn-sm btn-light text-break"
            );
        link.dataset.projectResult = item.path || item.name;
        results.append(link);
      }
      if (action === "definition" && result.items.length === 1) return visit(result.items[0]);
      panel.scrollIntoView({ block: "nearest" });
    } finally {
      if (state.textContent === t("project_wait")) state.textContent = scoped.aborted ? t("project_cancelled") : "";
      cancel.hidden = true;
      controller = null;
    }
  }
  signal.addEventListener("abort", () => controller?.abort(), { once: true });
  return { panel, attach };
};
