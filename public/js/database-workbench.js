"use strict";
window.renderDatabaseWorkbench = async (host, database, collection, isAlive, has) => {
  const t = key => App.t(["database_workbench", key].join("."));
  const el = (tag, text = "", className = "") => {
    const result = document.createElement(tag);
    result.className = className;
    result.textContent = text;
    return result;
  };
  const base = "/api/admin/core/database-explorer/workbench/";
  const request = async (path, body) =>
    (await App.request(base + path, { method: "POST", body: { database, collection, ...body } })).data;
  const listIndexes = async () =>
    (await App.request(base + "indexes?" + new URLSearchParams({ database, collection }))).data;
  const active = () => !disposed && isAlive() && host.isConnected;
  const root = el("div", "", "card card-flush border border-gray-200 mt-5");
  root.dataset.dbWorkbench = "1";
  const head = el("div", "", "card-header align-items-center");
  head.append(el("h4", t("title"), "card-title fw-bold fs-4"));
  const content = el("div", "", "card-body pt-0");
  const nav = el("div", "", "nav nav-tabs nav-line-tabs nav-line-tabs-2x fs-6 fw-semibold mb-6");
  const area = el("div");
  content.append(nav, area);
  root.append(head, content);
  host.append(root);
  let disposed = false,
    current = "",
    generation = 0,
    infinite = null;
  const modes = [
    ["query", "database.query.read"],
    ["aggregate", "database.query.read"],
    ["indexes", "database.index.read"]
  ].filter(([, grant]) => has(grant));
  const clear = () => {
    generation++;
    infinite?.destroy();
    infinite = null;
    area.replaceChildren();
  };
  const label = (name, control) => {
    const box = el("label", "", "d-flex flex-column gap-2 mb-3");
    box.append(el("span", name, "fw-semibold fs-7"), control);
    return box;
  };
  const input = (value = "", placeholder = "") => {
    const node = el("input", "", "form-control form-control-sm form-control-solid");
    node.value = value;
    node.placeholder = placeholder;
    return node;
  };
  const select = (entries, value) => {
    const node = el("select", "", "form-select form-select-sm form-select-solid");
    for (const [key, title] of entries) {
      const option = el("option", title);
      option.value = String(key);
      node.append(option);
    }
    if (value !== undefined) node.value = String(value);
    return node;
  };
  const btn = (name, cls = "btn-light-primary") => {
    const button = el("button", name, "btn btn-sm " + cls);
    button.type = "button";
    return button;
  };
  const notify = error => {
    if (active()) App.toast(error.message, true);
  };
  const opNames = ["eq", "ne", "gt", "gte", "lt", "lte", "in", "exists", "prefix"];
  const types = ["string", "number", "boolean", "objectId", "date"];
  function filters(host) {
    const list = el("div", "", "d-flex flex-column gap-2");
    const add = btn(t("add_condition"));
    const read = () =>
      [...list.children].map(row => {
        const [field, op, type, value] = row.querySelectorAll("input, select");
        let parsed = value.value;
        if (op.value === "in") {
          parsed = parsed
            .split(",")
            .map(x => x.trim())
            .filter(Boolean);
          if (type.value === "number") parsed = parsed.map(Number);
          else if (type.value === "boolean")
            parsed = parsed.map(x => (x === "true" ? true : x === "false" ? false : x));
        } else if (op.value === "exists" || type.value === "boolean") {
          if (!["true", "false"].includes(parsed)) throw Error(t("invalid_value"));
          parsed = parsed === "true";
        } else if (type.value === "number") {
          if (!parsed.trim() || !Number.isFinite(Number(parsed))) throw Error(t("invalid_value"));
          parsed = Number(parsed);
        }
        return { field: field.value.trim(), op: op.value, type: type.value, value: parsed };
      });
    const addRow = () => {
      if (list.children.length >= 4) return;
      const row = el("div", "", "row g-2 align-items-end");
      const field = input("", t("field_placeholder"));
      const op = select(opNames.map(x => [x, x]));
      const type = select(types.map(x => [x, x]));
      const value = input("", t("value_placeholder"));
      const remove = btn(t("remove_condition"), "btn-light-danger");
      remove.addEventListener("click", () => {
        row.remove();
        add.disabled = false;
      });
      for (const control of [field, op, type, value]) {
        const column = el("div", "", "col-6 col-lg-3");
        column.append(control);
        row.append(column);
      }
      const column = el("div", "", "col-12");
      column.append(remove);
      row.append(column);
      list.append(row);
      add.disabled = list.children.length >= 4;
    };
    add.addEventListener("click", addRow);
    host.append(el("div", t("conditions"), "fw-semibold fs-7 mb-2"), list, add);
    return read;
  }
  function resultsTable(title) {
    const card = el("div", "", "mt-5");
    const tableWrap = el("div", "", "table-responsive");
    const table = el("table", "", "table table-row-dashed align-middle gy-3 mb-0");
    const thead = el("thead");
    const tr = el("tr", "", "text-muted fs-7 fw-semibold");
    tr.append(el("th", "ID"), el("th", t("results")));
    thead.append(tr);
    const tbody = el("tbody");
    table.append(thead, tbody);
    tableWrap.append(table);
    const count = el("p", title, "text-muted fs-8 mt-3");
    card.append(tableWrap, count);
    return { card, tbody, count };
  }
  function queryView() {
    const parent = el("div");
    const read = filters(parent);
    const run = btn(t("execute"), "btn-primary");
    const table = resultsTable(t("ready"));
    const counters = { cursor: "0", next: null, rows: 0 };
    let running = false,
      signature = [],
      epoch = generation;
    const load = async () => {
      if (!active() || running || counters.next === null) return;
      running = true;
      try {
        const data = await request("query", { conditions: signature, cursor: counters.cursor, limit: 10 });
        if (!active() || epoch !== generation) return;
        for (const item of data.items) {
          const tr = el("tr");
          const text = JSON.stringify(item.document);
          tr.append(
            el("td", item.id, "fs-8 text-break"),
            el("td", text.length > 500 ? text.slice(0, 500) + "…" : text, "fs-8 text-break")
          );
          table.tbody.append(tr);
          counters.rows++;
        }
        counters.next = data.nextCursor;
        if (data.nextCursor !== null) counters.cursor = data.nextCursor;
        table.count.textContent = t("showing") + ": " + counters.rows;
      } catch (error) {
        notify(error);
        throw error;
      } finally {
        running = false;
      }
    };
    run.addEventListener("click", async () => {
      try {
        signature = read();
      } catch (error) {
        notify(error);
        return;
      }
      generation++;
      epoch = generation;
      infinite?.destroy();
      infinite = null;
      counters.cursor = "0";
      counters.next = "0";
      counters.rows = 0;
      table.tbody.replaceChildren();
      infinite = App.infiniteTable({
        target: table.tbody,
        hasMore: () => counters.next !== null && active(),
        loadMore: load
      });
      await load().catch(() => {});
    });
    parent.append(el("p", t("query_note"), "text-muted fs-8 mt-3"), run, table.card);
    area.append(parent);
  }
  function aggregateView() {
    const parent = el("div");
    const read = filters(parent);
    const row = el("div", "", "row g-3 mt-3");
    const group = input("", t("optional_group"));
    const metric = select(["count", "sum", "avg", "min", "max"].map(x => [x, x]));
    const metricField = input("", t("metric_field"));
    for (const [caption, control] of [
      [t("group_by"), group],
      [t("metric"), metric],
      [t("metric_field"), metricField]
    ]) {
      const column = el("div", "", "col-12 col-md-4");
      column.append(label(caption, control));
      row.append(column);
    }
    const output = el("pre", "", "bg-light rounded p-4 mt-4 text-break overflow-auto");
    const run = btn(t("execute_aggregate"), "btn-primary");
    run.addEventListener("click", async () => {
      let conditions;
      try {
        conditions = read();
      } catch (error) {
        notify(error);
        return;
      }
      const epoch = generation;
      run.disabled = true;
      try {
        const result = await request("aggregate", {
          conditions,
          groupBy: group.value.trim(),
          metric: metric.value,
          metricField: metricField.value.trim(),
          limit: 20
        });
        if (active() && epoch === generation) output.textContent = JSON.stringify(result.items, null, 2);
      } catch (error) {
        notify(error);
      } finally {
        run.disabled = false;
      }
    });
    parent.append(el("p", t("aggregate_note"), "text-muted fs-8 mt-3"), row, run, output);
    area.append(parent);
  }
  function indexView() {
    const parent = el("div");
    const intro = el("p", t("index_note"), "text-muted fs-8");
    const list = el("div", "", "table-responsive");
    const table = el("table", "", "table table-row-dashed gy-4 mb-4");
    const tbody = el("tbody");
    const heading = el("tr", "", "fs-7 text-muted");
    [t("index_name"), t("index_fields"), t("actions")].forEach(name => heading.append(el("th", name)));
    const thead = el("thead");
    thead.append(heading);
    table.append(thead, tbody);
    list.append(table);
    const field = input("", t("field_placeholder"));
    const direction = select(
      [
        [1, "ASC ↑"],
        [-1, "DESC ↓"]
      ],
      1
    );
    const create = btn(t("create_index"), "btn-primary");
    const builder = el("div", "", "row g-3 align-items-end");
    for (const control of [field, direction, create]) {
      const col = el("div", "", "col-12 col-md-4");
      col.append(control);
      builder.append(col);
    }
    const refresh = async () => {
      const epoch = generation;
      try {
        const data = await listIndexes();
        if (!active() || epoch !== generation) return;
        tbody.replaceChildren();
        for (const index of data.items) {
          const tr = el("tr");
          const key = index.fields.map(x => x.field + ":" + x.direction).join(", ");
          tr.append(el("td", index.name, "text-break fs-8"), el("td", key, "fs-8 text-break"));
          const actions = el("td");
          if (index.managed && has("database.index.write")) {
            const drop = btn(t("drop_index"), "btn-light-danger");
            drop.addEventListener("click", async () => {
              const typed = await App.prompt(t("type_index_name"));
              if (
                typed !== index.name ||
                !active() ||
                !(await App.ensureRecentAuth()) ||
                !(await App.confirm(t("confirm_drop")))
              )
                return;
              try {
                await request("index/drop", { name: index.name, confirm: index.name });
                if (active()) App.toast(t("index_success"));
                await refresh();
              } catch (error) {
                notify(error);
              }
            });
            actions.append(drop);
          } else actions.append(el("span", t("protected_index"), "text-muted fs-8"));
          tr.append(actions);
          tbody.append(tr);
        }
        if (data.truncated) parent.append(el("p", t("index_truncated"), "text-warning fs-8"));
      } catch (error) {
        notify(error);
      }
    };
    create.hidden = !has("database.index.write");
    field.disabled = !has("database.index.write");
    direction.disabled = !has("database.index.write");
    create.addEventListener("click", async () => {
      if (!active()) return;
      const keys = [{ field: field.value.trim(), direction: Number(direction.value) }];
      try {
        const preview = await request("index/preview", { keys });
        const typed = await App.prompt(t("type_index_name"));
        if (
          typed !== preview.name ||
          !active() ||
          !(await App.ensureRecentAuth()) ||
          !(await App.confirm(t("confirm_create")))
        )
          return;
        await request("index/create", { keys, confirm: preview.name });
        if (active()) App.toast(t("index_success"));
        await refresh();
      } catch (error) {
        notify(error);
      }
    });
    parent.append(intro, list, builder);
    area.append(parent);
    void refresh();
  }
  function activate(id) {
    if (!active() || id === current) return;
    current = id;
    clear();
    for (const link of nav.children) {
      link.classList.toggle("active", link.dataset.mode === id);
      link.setAttribute("aria-selected", String(link.dataset.mode === id));
    }
    if (id === "query") queryView();
    else if (id === "aggregate") aggregateView();
    else indexView();
  }
  for (const [id] of modes) {
    const link = el("a", t("tab_" + id), "nav-link");
    link.href = "#";
    link.role = "tab";
    link.dataset.mode = id;
    link.addEventListener("click", event => {
      event.preventDefault();
      activate(id);
    });
    nav.append(link);
  }
  if (modes.length) activate(modes[0][0]);
  return () => {
    disposed = true;
    clear();
  };
};
