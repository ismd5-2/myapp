"use strict";
window.createCodeEditorProblems = ctx => {
  const { node, button, input, t, request, perform, base, alive, signal, App, tabs, open, compare, canReadCI, monaco } =
    ctx;
  const panel = node("details", "", "mb-3 border rounded px-3");
  panel.dataset.editorProblems = "1";
  const heading = node("summary", "", "fw-semibold py-3");
  const controls = node("div", "", "d-flex flex-wrap gap-2 mb-3");
  const list = node("div", "", "d-flex flex-column gap-2 overflow-auto mb-3");
  list.style.maxHeight = "300px";
  const summary = node("p", "", "text-muted text-break fs-7");
  summary.setAttribute("role", "status");
  const groups = new Map();
  const signals = new Map();
  let delayed,
    controller,
    cursor = null,
    folder = "";
  const filter = (name, names) => {
    const select = node("select", "", "form-select form-select-sm mw-100 w-auto");
    select.setAttribute("aria-label", t("problem_" + name));
    select.dataset.editorProblemFilter = name;
    for (const key of ["", ...names]) {
      const item = node("option", t("problem_" + (key || name)));
      item.value = key;
      select.append(item);
    }
    select.addEventListener("change", render);
    return select;
  };
  const source = filter("source", ["syntax", "editor", "project", "ci", "checks", "tests", "build", "push"]);
  const level = filter("severity", ["error", "warning", "info"]);
  const file = input("", "search");
  file.placeholder = t("problem_filter");
  file.dataset.editorProblemFilter = "path";
  file.setAttribute("aria-label", file.placeholder);
  file.classList.add("mw-100", "w-auto");
  file.addEventListener("input", render);
  const scope = input();
  scope.placeholder = t("search_folder");
  scope.setAttribute("aria-label", scope.placeholder);
  scope.classList.add("mw-100", "w-auto");
  const receipts = node("select", "", "form-select form-select-sm mw-100 w-auto");
  receipts.setAttribute("aria-label", t("problem_receipts"));
  const primary = node("option", t("problem_base"));
  primary.value = "";
  receipts.append(primary);
  const make = (key, fn) => {
    const control = button(t(key), () => perform(fn), "btn btn-sm btn-light-primary");
    control.dataset.editorProblemsAction = key;
    return control;
  };
  const next = make("problem_next", () => scan(true));
  const stop = button(t("cancel_search"), () => controller?.abort(), "btn btn-sm btn-light-danger");
  stop.hidden = next.hidden = true;
  const filters = node("div", "", "d-flex flex-wrap gap-2 mb-3");
  filters.append(source, level, file);
  controls.append(
    scope,
    make("problem_scan", () => scan(false)),
    next,
    receipts,
    make("problem_ci_load", report),
    stop
  );
  panel.append(heading, controls, filters, summary, list);
  function stale(item) {
    const tab = tabs.get(item.path);
    if (!tab) return item.stale;
    if (item.checked !== undefined) return tab.model.getValue() !== item.checked;
    return !item.revision || tab.revision !== item.revision || tab.model.getValue() !== tab.saved;
  }
  async function visit(item) {
    const tab = tabs.get(item.path);
    let original = item.checked;
    const saved = await request(base + "/file?" + new URLSearchParams({ path: item.path }), { signal }).catch(error => {
      if (error.status === 404) return null;
      throw error;
    });
    if (!alive()) return;
    const actual = tab?.model.getValue() ?? saved?.content;
    if (
      saved &&
      actual !== undefined &&
      (original !== undefined ? original === actual : item.revision === saved.revision && !stale(item))
    ) {
      await open(item.path);
      const target = tabs.get(item.path);
      if (target?.model.getValue() === actual) {
        await open(item.path, item.line, item.column);
        return;
      }
    }
    item.stale = true;
    render();
    if (original === undefined && item.receipt) {
      if (!(await App.ensureRecentAuth({ signal }))) return;
      original = (
        await request(base + "/diagnostics/checked?" + new URLSearchParams({ id: item.receipt, path: item.path }), {
          signal
        })
      ).content;
    }
    if (original === undefined) return App.toast(t("checked_expired"), true);
    if (alive()) compare(item.path, original, tabs.get(item.path)?.model.getValue() ?? actual ?? "");
  }
  function render() {
    if (!alive()) return;
    const seen = new Set();
    const rows = [];
    let duplicates = 0;
    for (const group of groups.values()) {
      for (const row of group) {
        const id = JSON.stringify([
          row.source,
          row.path,
          row.line,
          row.column,
          row.message,
          row.severity,
          row.revision
        ]);
        if (seen.has(id)) {
          duplicates++;
          continue;
        }
        seen.add(id);
        if (
          (source.value && row.source !== source.value) ||
          (level.value && level.value !== row.severity) ||
          (file.value && !row.path?.toLowerCase().includes(file.value.toLowerCase()))
        )
          continue;
        rows.push(row);
      }
    }
    heading.textContent = t("problem_title", { count: seen.size });
    const notes = [];
    for (const data of signals.values()) {
      duplicates += data.duplicates || 0;
      if (data.invalid) notes.push(t("problem_invalid", { count: data.invalid }));
      if (data.truncated) notes.push(t("problem_truncated"));
      if (data.skipped) notes.push(t("search_skipped", { count: data.skipped }));
      if (data.ciUnavailable) notes.push(t("problem_ci_unavailable"));
      if (data.expired) notes.push(t("checked_expired"));
      if (data.total !== undefined) notes.push(t("problem_scanned", { count: data.scanned, total: data.total }));
      if (data.sha) notes.push(data.sha);
    }
    if (duplicates) notes.push(t("problem_duplicates", { count: duplicates }));
    summary.textContent = notes.join(" · ");
    list.replaceChildren();
    if (!rows.length) list.append(node("span", t("empty"), "text-muted"));
    for (const item of rows) {
      const label = [
        t("problem_" + item.source),
        t("problem_" + item.severity),
        item.path && item.path + ":" + item.line + ":" + item.column,
        item.path && stale(item) && t("problem_stale"),
        item.message
      ]
        .filter(Boolean)
        .join(" · ");
      const el = item.path
        ? button(
            label,
            () => perform(() => visit(item)),
            "btn btn-sm text-start text-break btn-light-" + (item.severity === "error" ? "danger" : "warning")
          )
        : node("div", label, "text-break fs-7");
      el.dataset.editorProblem = item.path || "-";
      if (item.path) el.dataset.editorStale = stale(item) ? "1" : "0";
      list.append(el);
    }
  }
  function update() {
    clearTimeout(delayed);
    delayed = setTimeout(render, 220);
  }
  async function scan(more) {
    const from = more ? cursor : 0;
    if (!more) folder = scope.value.trim();
    controller = new AbortController();
    stop.hidden = false;
    try {
      const data = await request(base + "/diagnostics/draft?" + new URLSearchParams({ cursor: from, folder }), {
        signal: controller.signal
      });
      if (!alive() || controller.signal.aborted) return;
      if (!more) groups.delete("draft");
      const checked = new Map(data.checked.map(item => [item.path, item.content]));
      groups.set("draft", [
        ...(groups.get("draft") || []),
        ...data.items.map(row => ({ ...row, checked: checked.get(row.path) }))
      ]);
      signals.set("draft", {
        total: data.total,
        scanned: data.scanned,
        skipped: data.skipped,
        invalid: data.invalid,
        truncated: data.truncated
      });
      cursor = data.cursor;
      next.hidden = cursor === null;
      render();
    } finally {
      stop.hidden = true;
      controller = null;
    }
  }
  async function report() {
    const q = new URLSearchParams();
    if (receipts.value) q.set("id", receipts.value);
    if (canReadCI) q.set("ci", "1");
    const data = await request(base + "/diagnostics/report?" + q, { signal });
    if (!alive()) return;
    groups.set("report", data.items);
    signals.set("report", data);
    render();
  }
  async function recent() {
    const data = await request(base + "/publication/history", { signal });
    if (!alive()) return;
    receipts.replaceChildren(primary);
    for (const item of data) {
      if (!item.id) continue;
      const option = node("option", [item.mode, item.id, (item.sha || item.baseSha || "").slice(0, 10)].join(" · "));
      option.value = item.id;
      receipts.append(option);
    }
    if (data.length) receipts.selectedIndex = 1;
  }
  panel.addEventListener(
    "toggle",
    () => {
      if (panel.open) void recent().catch(ctx.notify);
    },
    { signal }
  );
  const observer = monaco.editor.onDidChangeMarkers(uris => {
    for (const uri of uris) {
      if (uri.authority !== "workspace") continue;
      const path = uri.path.slice(1),
        tab = tabs.get(path);
      const markers = monaco.editor
        .getModelMarkers({ resource: uri })
        .filter(marker => marker.owner !== "server" && marker.severity >= monaco.MarkerSeverity.Warning);
      if (!tab || !markers.length) {
        groups.delete("monaco:" + path);
        continue;
      }
      const checked = tab.model.getValue();
      groups.set(
        "monaco:" + path,
        markers.map(marker => ({
          path,
          source: "editor",
          line: marker.startLineNumber,
          column: marker.startColumn,
          checked,
          severity: marker.severity >= monaco.MarkerSeverity.Error ? "error" : "warning",
          message: /token|password|private key|secret|bearer|api[_-]?key/i.test(marker.message)
            ? "[redacted]"
            : marker.message.split("\n")[0].slice(0, 220)
        }))
      );
    }
    update();
  });
  signal.addEventListener(
    "abort",
    () => {
      observer.dispose();
      controller?.abort();
      clearTimeout(delayed);
    },
    { once: true }
  );
  render();
  return {
    panel,
    update,
    set(path, checked, diagnostics) {
      groups.set(
        "server:" + path,
        diagnostics.map(row => ({ ...row, source: "syntax", severity: "error", path, checked }))
      );
      update();
    },
    project(rows) {
      groups.set("project", rows);
      update();
    },
    reset() {
      groups.clear();
      signals.clear();
      next.hidden = true;
      render();
    }
  };
};
