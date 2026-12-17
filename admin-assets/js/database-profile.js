"use strict";

window.renderDatabaseProfile = ({ host, database, collection, records, live, el, button }) => {
  const t = (key, params) => App.t(["database_profile", key].join("."), params);
  const endpoint = "/api/admin/core/database-explorer/profile";
  const scope = { database, collection };
  const box = el("details", "", "border-top mt-5 pt-4");
  box.dataset.dbProfile = "";
  const body = el("div", "", "mt-4");
  const header = el("summary", t("title"), "fw-semibold cursor-pointer text-primary");
  box.append(header, body);
  host.append(box);
  const controls = el("div", "", "d-flex flex-wrap align-items-end gap-3");
  function select(key) {
    const label = el("label", "", "d-flex flex-column gap-2 fs-7 fw-semibold mw-100");
    const input = el("select", "", "form-select form-select-sm form-select-solid mw-100");
    input.dataset.uiNative = "";
    input.dataset.dbProfileField = key;
    label.append(el("span", t(key)), input);
    controls.append(label);
    return input;
  }
  const limit = select("size");
  for (const n of [10, 50, 100, 250, 500]) limit.add(new Option(String(n), String(n), n === 100, n === 100));
  const previous = select("compare");
  previous.style.width = "min(16rem,100%)";
  const start = button(t("sample"), "btn-light-primary", sample);
  start.dataset.dbSample = "";
  const cancel = button(App.t("database_records.cancel"), "btn-light", abort);
  cancel.hidden = true;
  const output = el("div", "", "mt-4");
  controls.append(start, cancel);
  body.append(el("p", t("note"), "fs-8 text-muted"), controls, output);
  let pending, table;
  function abort() {
    pending?.abort();
    pending = null;
    cancel.hidden = true;
    start.disabled = false;
  }
  function begin() {
    abort();
    pending = new AbortController();
    cancel.hidden = false;
    start.disabled = true;
    return pending.signal;
  }
  async function loadHistory(selected) {
    const signal = begin();
    previous.replaceChildren(new Option(t("none"), ""));
    try {
      const { items } = (await App.request(endpoint + "/history?" + new URLSearchParams(scope), { signal })).data;
      if (signal.aborted || !live()) return;
      for (const item of items) {
        const label = new Date(item.measuredAt).toLocaleString() + " · " + item.summary.sampled;
        previous.add(new Option(label, item._id, false, item._id === selected));
      }
    } catch (error) {
      if (!signal.aborted && live()) App.toast(error.message, true);
    } finally {
      if (!signal.aborted) abort();
    }
  }
  function report(data) {
    table?.destroy();
    output.replaceChildren();
    const summary = el("div", "", "d-flex flex-wrap gap-2 align-items-center mb-3");
    summary.append(
      el("span", t("count", { count: data.sampled, limit: data.limit }), "badge badge-light-primary"),
      el("span", new Date(data.measuredAt).toLocaleString(), "fs-8 text-muted"),
      el(
        "span",
        t("reason_" + data.reason),
        data.reason === "complete" ? "badge badge-light-success" : "fs-8 text-warning"
      )
    );
    output.append(summary);
    if (data.truncated) output.append(el("p", t("partial"), "text-warning fs-8"));
    if (data.previousAt)
      output.append(
        el(
          "p",
          t("prior", { date: new Date(data.previousAt).toLocaleString(), count: data.previousSampled }),
          "fs-8 text-muted"
        )
      );
    output.append(el("p", data.model ? t("model", { name: data.model }) : t("no_model"), "fs-8 text-muted"));
    const indexNote = el("details", "", "mb-4");
    indexNote.append(
      el("summary", t("indexes") + " · " + t("index_" + data.indexStatus), "cursor-pointer text-muted fs-7")
    );
    for (const index of data.indexes)
      indexNote.append(
        el(
          "div",
          index.name + " · " + index.fields.map(v => v.field + " (" + v.direction + ")").join(", "),
          "fs-8 text-break my-1"
        )
      );
    output.append(indexNote);
    if (!data.fields.length) return;
    const wrap = el("div", "", "table-responsive");
    const grid = el("table", "", "table table-row-dashed align-middle gy-3 fs-7");
    const headings = grid.createTHead().insertRow();
    for (const key of ["field", "types", "present", "nulls", "missing", "model_ref", "indexes", "delta"])
      headings.append(el("th", t(key), "text-nowrap text-muted fw-semibold"));
    const rows = grid.createTBody();
    wrap.append(grid);
    output.append(wrap);
    const format = types =>
      Object.entries(types)
        .map(([name, count]) => name + " × " + count)
        .join(", ") || "—";
    const hints = (records.hints ||= new Map());
    for (const field of data.fields) {
      const key = field.path.replaceAll("[]", "");
      const types = Object.keys(field.types).filter(type => type !== "Null");
      const hint = {
        Double: "number",
        Int32: "number",
        Long: "long",
        Decimal128: "decimal128",
        Date: "date",
        Boolean: "boolean",
        String: "string",
        ObjectId: "objectId"
      }[types[0]];
      if (types.length === 1 && hint) hints.set(key, hint);
    }
    table = App.ui.snapshotTable({
      tableId: "admin.database-profile",
      target: rows,
      items: data.fields,
      isActive: () => live() && grid.isConnected,
      searchText: item => [item.path, ...Object.keys(item.types), item.ref, ...item.indexedBy].join(" "),
      append(items, { target }) {
        for (const item of items) {
          const row = el("tr");
          row.dataset.dbPath = item.path;
          const types = el("td", format(item.types), "text-nowrap");
          if (item.mismatch.length)
            types.append(el("div", t("mismatch", { types: item.mismatch.join(", ") }), "text-warning fs-8"));
          const delta = el("td", item.difference ? t(item.difference) : "—", "text-nowrap");
          if (item.previous)
            delta.append(
              el("div", format(item.previous.types) + " · " + item.previous.percent + "%", "fs-8 text-muted")
            );
          row.append(
            el("td", item.path, "font-monospace text-nowrap"),
            types,
            el("td", item.present + " (" + item.percent + "%)", "text-nowrap"),
            el("td", item.nulls),
            el("td", item.missing ?? "—"),
            el("td", [item.expected, item.ref].filter(Boolean).join(" → ") || "—", "text-nowrap"),
            el("td", item.indexedBy.join(", ") || "—", "text-break"),
            delta
          );
          target.append(row);
        }
      },
      onError: error => {
        if (live()) App.toast(error.message, true);
      }
    });
    void table.ready.catch(() => {});
  }
  async function sample() {
    const signal = begin();
    try {
      const data = (
        await App.request(endpoint, {
          method: "POST",
          body: { ...scope, limit: Number(limit.value), ...(previous.value ? { previousId: previous.value } : {}) },
          signal
        })
      ).data;
      if (!live() || signal.aborted) return;
      report(data);
      await loadHistory(data.id);
    } catch (error) {
      if (!signal.aborted && live()) App.toast(error.message, true);
    } finally {
      if (!signal.aborted) abort();
    }
  }
  box.ontoggle = () => {
    if (box.open && live()) void loadHistory(previous.value);
    else abort();
  };
  return () => {
    abort();
    table?.destroy();
    box.remove();
  };
};
