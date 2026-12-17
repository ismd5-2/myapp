"use strict";
window.DatabaseTrends = (() => {
  const t = (key, vars) => App.t(["database_trends", key].join("."), vars);
  const number = value =>
    value == null ? t("unknown") : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
  const stamp = at => (at ? new Date(at).toLocaleString() : t("unknown"));
  const bytes = value =>
    value == null ? t("unknown") : new Intl.NumberFormat(undefined, { style: "unit", unit: "byte" }).format(value);
  function mount({ host, el, btn, database, collection, active }) {
    const panel = el("section", "", "col-12");
    panel.dataset.dbTrends = "";
    const header = el("div", "", "d-flex flex-wrap gap-3 align-items-center justify-content-between mb-4");
    const refresh = btn(t("refresh"));
    refresh.dataset.dbTrendRetry = "";
    const status = el("div", "", "fs-7 text-muted");
    status.setAttribute("aria-live", "polite");
    header.append(el("h5", t("title"), "fw-bold mb-0"), refresh);
    const info = el("div");
    const tabs = el("nav", "", "nav nav-tabs nav-line-tabs mb-4");
    tabs.setAttribute("aria-label", t("title"));
    const chart = el("div");
    const slow = el("div", "", "mt-5");
    const scroll = el("div", "", "table-responsive");
    const table = el("table", "", "table table-row-dashed align-middle gy-3");
    const head = el("thead"),
      cols = el("tr", "", "fs-7 text-muted");
    for (const key of ["index", "accesses", "nodes", "review"]) cols.append(el("th", t(key)));
    head.append(cols);
    const body = el("tbody");
    table.append(head, body);
    scroll.append(table);
    info.append(tabs, chart, scroll, slow);
    info.hidden = true;
    panel.append(header, status, info);
    host.append(panel);
    let generation = 0,
      request,
      grid,
      report,
      selected = 7;
    const alive = () => active() && panel.isConnected;
    function renderRows(items, { target }) {
      for (const index of items) {
        const row = el("tr");
        const parts = el("td", "", "fs-8 text-break");
        for (const part of index.parts) {
          parts.append(
            el("div", part.node + " · " + number(part.accesses) + " · " + t("intervals", { count: part.intervals }))
          );
          if (part.resets.length) {
            const list = el("details", "", "text-warning");
            list.append(
              el("summary", t("resets", { count: part.resetCount, shown: part.resets.length })),
              el("div", part.resets.map(stamp).join(" · "))
            );
            parts.append(list);
          }
        }
        if (!index.parts.length) parts.textContent = t("unknown");
        const notes = el("td", "", "fs-8 text-break");
        if (index.duplicates.length)
          notes.append(el("div", t("duplicate", { names: index.duplicates.join(", ") }), "text-warning"));
        if (index.rare) notes.append(el("div", t("rare"), "text-warning"));
        if (!index.complete) notes.append(el("div", t("incomplete"), "text-muted"));
        if (!notes.children.length) notes.textContent = "—";
        row.append(
          el("td", index.name, "fw-semibold fs-8 text-break"),
          el("td", number(index.accesses), "fs-7"),
          parts,
          notes
        );
        target.append(row);
      }
    }
    function render() {
      if (!alive() || !report) return;
      const period = report.windows.find(item => item.days === selected);
      const storage = period.storage;
      for (const link of tabs.children) {
        const current = Number(link.dataset.days) === selected;
        link.classList.toggle("active", current);
        link.setAttribute("aria-selected", String(current));
      }
      chart.replaceChildren();
      const band = el("div", "", "row g-3 mb-4");
      const add = (key, value, note) => {
        const col = el("div", "", "col-12 col-xl-4");
        const card = el("div", "", "border border-gray-300 rounded h-100 p-4 text-break");
        card.append(
          el("div", t(key), "fs-8 text-gray-600"),
          el("div", value, "fw-bold fs-5 my-2"),
          el("div", note, "fs-8 text-muted")
        );
        col.append(card);
        band.append(col);
      };
      add(
        "observed",
        t("hours", { have: period.validHours, total: period.hours }),
        period.first ? stamp(period.first) + " – " + stamp(period.last) : t("waiting")
      );
      add("storage", bytes(storage.bytes), t("growth", { amount: bytes(storage.change) }));
      add(
        "forecast",
        bytes(storage.forecast7d),
        storage.perDay == null
          ? t("no_forecast")
          : t("rate", { amount: bytes(storage.perDay), first: stamp(storage.first), last: stamp(storage.last) })
      );
      chart.append(band);
      if (storage.unusual)
        chart.append(
          el(
            "p",
            t("unusual", { recent: bytes(storage.recentDailyChange), baseline: bytes(storage.baselineDailyChange) }),
            "fs-7 text-warning"
          )
        );
      if (period.issues.length) {
        const issues = el("details", "", "mb-4 fs-7");
        issues.dataset.dbTrendIssues = "";
        issues.append(el("summary", t("gaps", { count: period.issues.length }), "text-warning cursor-pointer"));
        const list = el("ul", "", "mt-2");
        for (const issue of period.issues)
          list.append(el("li", stamp(issue.from) + " – " + stamp(issue.until) + " · " + t(issue.reason)));
        issues.append(list);
        chart.append(issues);
      }
      chart.append(el("p", t("scope"), "fs-8 text-muted"));
      if (!grid)
        grid = App.ui.snapshotTable({
          tableId: "admin.database-index-trends",
          target: body,
          isActive: alive,
          searchText: item => [item.name, ...item.duplicates, ...item.parts.map(p => p.node)].join(" "),
          items: period.items,
          append: renderRows,
          onError: error => {
            if (alive()) App.toast(error.message, true);
          }
        });
      else void grid.setItems(period.items, { q: "" });
      slow.replaceChildren(
        el("h6", t("slow"), "fw-bold"),
        el("p", t("shape_note", { threshold: report.slow.thresholdMs }), "text-muted fs-8")
      );
      if (!report.slow.items.length)
        slow.append(el("p", t(report.slow.available ? "no_slow" : "unavailable"), "text-muted fs-7"));
      for (const shape of report.slow.items) {
        const item = el("div", "", "border-top py-3 fs-7 text-break");
        item.append(
          el("code", [shape.command, ...shape.operators, shape.id].join(" · ")),
          el(
            "div",
            t("timing", { maximum: number(shape.maxMs), p95: number(shape.p95Ms), count: shape.samples }),
            "mt-1"
          ),
          el("span", stamp(shape.first) + " – " + stamp(shape.last), "fs-8 text-muted")
        );
        slow.append(item);
      }
    }
    for (const days of [7, 30]) {
      const link = el("a", t("days", { days }), "nav-link");
      link.dataset.days = String(days);
      link.href = "#";
      link.role = "tab";
      link.onclick = event => {
        event.preventDefault();
        if (days !== selected) {
          selected = days;
          render();
        }
      };
      tabs.append(link);
    }
    async function load() {
      if (!alive()) return;
      const current = ++generation;
      request?.abort();
      request = new AbortController();
      refresh.disabled = true;
      status.textContent = t("loading");
      try {
        const result = await App.request(
          "/api/admin/core/database-explorer/advisor/trends?" + new URLSearchParams({ database, collection }),
          { signal: request.signal }
        );
        if (current !== generation || !alive()) return;
        report = result.data;
        status.textContent = "";
        info.hidden = false;
        render();
      } catch (error) {
        if (current === generation && alive()) {
          status.textContent = t("retry");
          info.hidden = true;
        }
      } finally {
        if (current === generation) refresh.disabled = false;
      }
    }
    refresh.onclick = load;
    void load();
    return () => {
      generation++;
      request?.abort();
      grid?.destroy();
      panel.remove();
    };
  }

  function lab({ el, btn, has, active, host, query, request, clock }) {
    if (
      ![
        "database.performance.read",
        "database.index.read",
        "database.index.write",
        "database.query.read",
        "database.export"
      ].every(has)
    )
      return null;
    const root = el("section", "", "border rounded p-4 mt-4 text-break");
    root.dataset.dbLab = "";
    const note = el("p", t("loading"), "text-muted fs-7");
    const result = el("div");
    result.setAttribute("aria-live", "polite");
    root.append(el("h5", t("lab"), "fw-bold"), note, result);
    host.append(root);
    let controller,
      enabled = false,
      epoch = 0;
    const reset = () => {
      epoch++;
      controller?.abort();
      result.replaceChildren();
    };
    function configure(ready) {
      const available = query?.conditions && !query.q && (query.conditions.conditions || query.conditions).length;
      enabled = !!(ready && available);
      note.textContent = t(!ready ? "lab_disabled" : !available ? "lab_query" : "lab_note");
    }
    function button(holder, change) {
      if (!enabled) return;
      const run = btn(t(change.operation === "drop" ? "try_drop" : "try_create"), "btn-light-primary");
      run.dataset.dbRehearse = change.operation;
      holder.append(run);
      run.onclick = async () => {
        reset();
        const current = epoch;
        const alive = () => active() && current === epoch && run.isConnected;
        run.disabled = true;
        try {
          if (
            !(await App.confirm(t("lab_confirm", { name: change.name }))) ||
            !alive() ||
            !(await App.ensureRecentAuth()) ||
            !alive()
          )
            return;
          controller = new AbortController();
          const { conditions, sort, fields } = query;
          result.append(el("p", t("loading"), "text-muted fs-7"));
          const report = await request(
            "index/rehearse",
            { ...change, query: { conditions, sort, fields, clock: clock() } },
            { signal: controller.signal }
          );
          if (!alive()) return;
          const cards = el("div", "", "row g-3");
          for (const key of ["before", "after"]) {
            const data = report[key];
            const col = el("div", "", "col-12 col-xl-6");
            const card = el("div", "", "bg-light rounded p-3 h-100 fs-7");
            card.append(
              el("h6", t(key)),
              el("div", data.stages.join(" → ")),
              el("div", data.indexes.join(", ") || "—", "text-gray-700"),
              el(
                "div",
                t("scans", { docs: number(data.documents), keys: number(data.keys), rows: number(data.returned) })
              ),
              el(
                "strong",
                t("elapsed", { client: number(data.elapsedMs), server: number(data.serverMs), runs: data.runs })
              )
            );
            col.append(card);
            cards.append(col);
          }
          cards.dataset.dbLabResult = "";
          result.replaceChildren(
            el(
              "p",
              t("lab_result", { name: report.name, count: number(report.documents), size: bytes(report.bytes) }),
              "fs-7"
            ),
            cards
          );
        } catch (error) {
          if (alive()) result.replaceChildren(el("p", error.message, "text-danger fs-7"));
        } finally {
          run.disabled = false;
        }
      };
    }
    return { button, configure, reset };
  }
  function outcome(report) {
    if (report?.verified === false || report?.status === "review_required") return App.alert(t("review_required"));
    if (report?.auditRecorded === false) return App.alert(t("audit_required"));
    App.toast(App.t(["database_workbench", "index_success"].join(".")));
  }
  return { mount, lab, outcome };
})();
