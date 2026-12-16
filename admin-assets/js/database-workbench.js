"use strict";
window.renderDatabaseWorkbench = async (host, database, collection, isAlive, has, records = {}) => {
  const t = (key, vars) => App.t(["database_workbench", key].join("."), vars);
  const el = (tag, text = "", className = "") => {
    const result = document.createElement(tag);
    result.className = className;
    result.textContent = text;
    return result;
  };
  const base = "/api/admin/core/database-explorer/workbench/";
  const request = async (path, body, options = {}) =>
    (await App.request(base + path, { method: "POST", body: { database, collection, ...body }, ...options })).data;
  const listIndexes = async () =>
    (await App.request(base + "indexes?" + new URLSearchParams({ database, collection }))).data;
  const active = () => !disposed && isAlive() && host.isConnected;
  const root = el("div", "", "card card-flush border border-gray-200 mt-5");
  root.dataset.dbWorkbench = "1";
  const head = el("div", "", "card-header align-items-center");
  head.append(el("h4", t("title"), "card-title fw-bold fs-4"));
  const content = el("div", "", "card-body pt-0");
  const nav = el(
    "div",
    "",
    "nav nav-tabs flex-nowrap overflow-auto text-nowrap nav-line-tabs nav-line-tabs-2x fs-6 fw-semibold mb-6"
  );
  nav.dataset.uiTablist = "1";
  nav.setAttribute("aria-label", t("title"));
  const area = el("div");
  content.append(nav, area);
  root.append(head, content);
  host.append(root);
  let disposed = false,
    current = "",
    generation = 0,
    infinite = null,
    advisorInput = null,
    labQuery = null,
    closeTrends = null,
    closeQuery = null;
  const libraryText = (key, vars) => App.t(["database_library", key].join("."), vars);
  const periods = ["today", "last24h", "last7d", "last30d"];
  const clock = () => ({ at: Date.now(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const suggestions = el("datalist");
  suggestions.id = "db-fields-" + crypto.randomUUID();
  root.append(suggestions);
  function suggest(control) {
    control.setAttribute("list", suggestions.id);
    control.onfocus = () => {
      suggestions.replaceChildren();
      for (const [name, type] of records.hints || []) suggestions.append(new Option(type, name));
    };
  }
  const modes = [
    ["query", "database.query.read"],
    ["aggregate", "database.query.read"],
    ["indexes", "database.index.read"],
    ["advisor", "database.performance.read"]
  ].filter(([, grant]) => has(grant));
  const clear = () => {
    generation++;
    closeQuery?.();
    closeQuery = null;
    closeTrends?.();
    closeTrends = null;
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
  const opNames = ["eq", "ne", "gt", "gte", "lt", "lte", "in", "exists", "prefix", "is_null", "is_missing"];
  const types = ["string", "number", "boolean", "objectId", "date", "long", "decimal128"];
  function filters(host, initial = [], shortcuts = {}) {
    const form = el("div");
    function group(depth, source) {
      const box = el("div", "", depth ? "border rounded p-3" : "");
      const list = el("div", "", "d-flex flex-column gap-3 mb-3");
      const join = select(
        [
          ["and", t("join_and")],
          ["or", t("join_or")]
        ],
        source.join || "and"
      );
      const items = new Map();
      const actions = el("div", "", "d-flex flex-wrap gap-2");
      const add = btn(t("add_condition"));
      actions.append(add);
      function mount(node, read) {
        const remove = btn(t("remove_condition"), "btn-light-danger");
        remove.addEventListener("click", () => {
          items.delete(node);
          node.remove();
        });
        node.append(remove);
        list.append(node);
        items.set(node, read);
      }
      function addCondition(item = {}) {
        const row = el("div", "", "row g-2 align-items-start px-2");
        row.dataset.queryCondition = "1";
        const field = input(item.field || "", t("field_placeholder"));
        const op = select(
          [
            ...opNames.map(x => [x, x === "is_null" || x === "is_missing" ? t(x) : x]),
            ...periods.map(x => [x, libraryText(x)])
          ],
          item.op
        );
        const type = select(
          types.map(x => [x, x]),
          item.type
        );
        const value = input(
          Array.isArray(item.value) ? item.value.join(",") : String(item.value ?? ""),
          t("value_placeholder")
        );
        suggest(field);
        if (item.parameter) {
          value.placeholder = libraryText("parameter", { name: item.parameter });
          value.dataset.parameter = item.parameter;
        }
        field.addEventListener("change", () => {
          const suggested = records.hints?.get(field.value);
          if (types.includes(suggested) && !type.disabled) type.value = suggested;
        });
        const presence = () => op.value === "is_null" || op.value === "is_missing" || periods.includes(op.value);
        function update() {
          if (periods.includes(op.value)) type.value = "date";
          if (op.value === "exists") type.value = "boolean";
          if (op.value === "prefix") type.value = "string";
          type.disabled = presence() || op.value === "exists" || op.value === "prefix";
          value.disabled = presence();
        }
        op.addEventListener("change", update);
        update();
        for (const [caption, control] of [
          [t("field"), field],
          [t("operator"), op],
          [t("type"), type],
          [t("value"), value]
        ]) {
          const column = el("div", "", "col-6 col-lg-3");
          column.append(label(caption, control));
          row.append(column);
        }
        mount(row, () => {
          const rule = { field: field.value.trim(), op: op.value };
          if (!rule.field) throw Error(t("invalid_value"));
          if (presence()) return rule;
          if (item.parameter && !value.value) throw Error(libraryText("parameter", { name: item.parameter }));
          function parse(raw) {
            if (type.value === "boolean") {
              if (!["true", "false"].includes(raw)) throw Error(t("invalid_value"));
              return raw === "true";
            }
            if (type.value === "number") {
              if (!raw.trim() || !Number.isFinite(Number(raw))) throw Error(t("invalid_value"));
              return Number(raw);
            }
            return raw;
          }
          const parsed = op.value === "in" ? value.value.split(",").map(x => parse(x.trim())) : parse(value.value);
          return { ...rule, type: type.value, value: parsed };
        });
      }
      function addGroup(item) {
        const nested = group(depth + 1, item);
        nested.box.dataset.queryGroup = "1";
        mount(nested.box, nested.read);
      }
      function insert(item) {
        if (form.querySelectorAll("[data-query-condition]").length >= 12) notify(Error(t("filter_limit")));
        else addCondition(item);
      }
      add.addEventListener("click", () => insert());
      if (!depth)
        shortcuts.filter = field => {
          insert({ field, type: records.hints?.get(field) });
          list.lastElementChild?.querySelectorAll("input")[1]?.focus();
        };
      if (depth < 2) {
        const groupButton = btn(t("add_group"), "btn-light-secondary");
        groupButton.addEventListener("click", () => {
          if (form.querySelectorAll("[data-query-group]").length >= 6) notify(Error(t("filter_limit")));
          else addGroup({ join: "and", conditions: [] });
        });
        actions.append(groupButton);
      }
      for (const item of source.conditions) {
        if (item.join) addGroup(item);
        else addCondition(item);
      }
      box.prepend(label(t("match_rules"), join), list, actions);
      return {
        box,
        read() {
          const conditions = [...items.values()].map(read => read());
          if (depth && !conditions.length) throw Error(t("empty_group"));
          return { join: join.value, conditions };
        }
      };
    }
    const root = group(0, Array.isArray(initial) ? { join: "and", conditions: initial } : initial);
    form.append(root.box);
    host.append(form);
    return () => {
      const result = root.read();
      return result.conditions.length ? result : [];
    };
  }
  function queryForm(host, initial = {}, shortcuts = {}) {
    const readConditions = filters(host, initial.conditions, shortcuts);
    const fields = input(initial.fields?.join(", ") || "", t("fields_example"));
    const order = input(
      initial.sort?.map(key => (key.direction === -1 ? "-" : "") + key.field).join(", ") || "",
      t("order_example")
    );
    suggest(fields);
    suggest(order);
    fields.dataset.queryFields = "";
    order.dataset.queryOrder = "";
    shortcuts.sort = (field, action) => {
      order.value = (action === "descending" ? "-" : "") + field;
    };
    const row = el("div", "", "row g-3 mt-2");
    for (const [caption, control] of [
      [t("result_fields"), fields],
      [t("result_order"), order]
    ]) {
      const column = el("div", "", "col-12 col-md-6");
      column.append(label(caption, control));
      row.append(column);
    }
    host.append(row);
    const names = control => (control.value.trim() ? control.value.split(",").map(value => value.trim()) : []);
    return () => {
      const result = { conditions: readConditions() };
      const projection = names(fields);
      const sort = names(order).map(key => ({
        field: key.replace(/^[-−]/, ""),
        direction: /^[-−]/.test(key) ? -1 : 1
      }));
      if (projection.length) result.fields = projection;
      if (sort.length) result.sort = sort;
      return result;
    };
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
  const shortcuts = {};
  if (has("database.query.read")) {
    records.column = (field, action) => {
      if (!active()) return;
      activate("query");
      root.scrollIntoView({ block: "start" });
      if (action === "filter") shortcuts.filter(field);
      else {
        shortcuts.sort(field, action);
        shortcuts.run();
      }
    };
    records.changed = () => {
      if (active() && current === "query") void infinite?.refresh();
    };
  }
  function queryView() {
    const parent = el("div");
    const form = el("div");
    let read = queryForm(form, {}, shortcuts);
    let templateId;
    const selected = el("div", "", "fs-7 text-primary fw-semibold text-break mb-2");
    parent.append(selected, form);
    const run = btn(t("execute"), "btn-primary");
    const table = resultsTable(t("ready"));
    const results = table.tbody.closest("table");
    results.tHead.rows[0].append(el("th", App.t("database_explorer.actions")));
    const grid = DatabaseRecords.grid({
      database,
      collection,
      table: results,
      query: true,
      active,
      onColumn: records.column,
      open(item, trigger) {
        const valid = () => active() && trigger.isConnected && current === "query";
        if (records.open) return records.open(item, trigger, valid);
        const panel = el("div");
        panel.append(el("pre", JSON.stringify(item.document, null, 2), "bg-light p-4 overflow-auto"));
        parent.append(panel);
        App.editors.open(panel, { title: item.id, trigger, record: true, onClose: () => panel.remove() });
      }
    });
    table.card.hidden = true;
    shortcuts.run = () => run.click();
    run.dataset.runQuery = "";
    const library = window.DatabaseQueryLibrary({
      database,
      collection,
      has,
      el,
      btn,
      active,
      request,
      base,
      notify,
      read: () => read(),
      use(template) {
        generation++;
        infinite?.destroy();
        infinite = null;
        table.card.hidden = true;
        grid.reset();
        table.tbody.replaceChildren();
        records.querySpec = null;
        templateId = template.id;
        selected.textContent = template.name || new Date(template.updatedAt).toLocaleString();
        form.replaceChildren();
        read = queryForm(form, template.query, shortcuts);
        selected.scrollIntoView({ block: "center" });
        form.querySelector("[data-parameter]")?.focus({ preventScroll: true });
      }
    });
    closeQuery = library.destroy;
    const exportButton = btn(libraryText("export"), "btn-light-success");
    exportButton.dataset.exportQuery = "";
    exportButton.disabled = true;
    if (has("database.export")) grid.toolbar.append(exportButton);
    exportButton.onclick = () => {
      const query = records.querySpec;
      void window.downloadDatabaseQuery({
        query,
        request,
        notify,
        button: exportButton,
        active: () => active() && current === "query" && records.querySpec === query
      });
    };
    const actions = el("div", "", "d-flex flex-wrap gap-2");
    actions.append(run);
    if (has("database.performance.read")) {
      const explain = btn(t("explain_query"), "btn-light-secondary");
      explain.dataset.queryExplain = "1";
      explain.addEventListener("click", () => {
        try {
          const query = read();
          if (Array.isArray(query.conditions) && !query.conditions.length) throw Error(t("add_condition"));
          advisorInput = query;
          activate("advisor");
        } catch (error) {
          notify(error);
        }
      });
      actions.append(explain);
    }
    let epoch = generation;
    run.addEventListener("click", async () => {
      let query;
      try {
        query = { ...read(), clock: clock(), pagination: "keyset", ...(templateId ? { templateId } : {}) };
      } catch (error) {
        notify(error);
        return;
      }
      generation++;
      epoch = generation;
      infinite?.destroy();
      infinite = null;
      table.tbody.replaceChildren();
      exportButton.disabled = true;
      records.querySpec = null;
      table.card.hidden = false;
      infinite = App.ui.dataTable({
        tableId: "admin.database-query",
        target: table.tbody,
        mode: "cursor",
        search: true,
        searchLabel: App.adminUI.tableText("search_document_id"),
        isActive: () => active() && epoch === generation,
        fetchPage: ({ page, cursor, limit, query: filters, signal, numbered }) =>
          request(
            "query",
            {
              ...query,
              remember: true,
              limit,
              q: filters.q || "",
              ...(numbered ? { page } : { cursor: cursor || "0" })
            },
            { signal }
          ),
        beforeRender: grid.reset,
        append: (items, { target, result, query: filters }) => {
          DatabaseRecords.learn(records, items);
          grid.append(items, target);
          records.querySpec = { ...query, q: filters.q || "" };
          labQuery = records.querySpec;
          exportButton.disabled = !items.length;
          const note = result.capped
            ? App.adminUI.tableText("query_result_cap")
            : result.nextCursor
              ? libraryText("more")
              : libraryText("complete");
          table.count.textContent =
            libraryText("timing", { count: items.length, ms: result.elapsedMs || 0 }) + " · " + note;
        },
        onError: notify
      });
      await infinite.ready.catch(() => {});
    });
    parent.append(el("p", t("query_note"), "text-muted fs-8 mt-3"), actions, library.box, table.card);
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
    [t("index_name"), t("index_fields"), t("index_size"), t("actions")].forEach(name => heading.append(el("th", name)));
    const thead = el("thead");
    thead.append(heading);
    table.append(thead, tbody);
    list.append(table);
    const builder = el("div", "", "border rounded p-3");
    const keyRows = el("div", "", "d-flex flex-column gap-3 mb-3");
    const actions = el("div", "", "d-flex flex-wrap gap-2");
    const add = btn(t("index_add_field"), "btn-light-secondary");
    const previewButton = btn(t("index_preview"), "btn-primary");
    add.dataset.indexAdd = previewButton.dataset.indexPreviewButton = "1";
    const create = btn(t("create_index"), "btn-warning");
    const review = el("div", "", "mt-4");
    review.dataset.indexPreview = "1";
    review.setAttribute("aria-live", "polite");
    create.hidden = true;
    let revision = 0;
    let plan = null;
    let busy = false;
    const canWrite = has("database.index.write");
    const lab = window.DatabaseTrends?.lab({ el, btn, has, active, host: parent, query: labQuery, request, clock });
    closeTrends = lab?.reset;
    function invalidate() {
      revision++;
      lab?.reset();
      plan = null;
      create.hidden = true;
      review.replaceChildren();
    }
    function updateRows() {
      const rows = [...keyRows.children];
      add.disabled = rows.length >= 3;
      rows.forEach((row, i) => {
        row.querySelector("[data-index-up]").disabled = i === 0;
        row.querySelector("[data-index-down]").disabled = i === rows.length - 1;
        row.querySelector("[data-index-remove]").disabled = rows.length === 1;
      });
    }
    function addKey() {
      if (keyRows.children.length >= 3) return;
      const row = el("div", "", "row g-2 align-items-end");
      row.dataset.indexKey = "1";
      const field = input("", t("field_placeholder"));
      const direction = select(
        [
          [1, t("ascending")],
          [-1, t("descending")]
        ],
        1
      );
      for (const [caption, control] of [
        [t("field"), field],
        [t("index_order"), direction]
      ]) {
        const column = el("div", "", "col-6 col-lg-4");
        column.append(label(caption, control));
        row.append(column);
      }
      const commands = el("div", "", "col-12 col-lg-4 d-flex flex-wrap gap-2 pb-3");
      const up = btn(t("index_move_up"), "btn-light-secondary");
      const down = btn(t("index_move_down"), "btn-light-secondary");
      const remove = btn(t("index_remove_field"), "btn-light-danger");
      up.dataset.indexUp = down.dataset.indexDown = remove.dataset.indexRemove = "1";
      up.addEventListener("click", () => {
        if (row.previousElementSibling) keyRows.insertBefore(row, row.previousElementSibling);
        updateRows();
        invalidate();
      });
      down.addEventListener("click", () => {
        if (row.nextElementSibling) keyRows.insertBefore(row.nextElementSibling, row);
        updateRows();
        invalidate();
      });
      remove.addEventListener("click", () => {
        row.remove();
        updateRows();
        invalidate();
      });
      commands.append(up, down, remove);
      row.append(commands);
      keyRows.append(row);
      updateRows();
      invalidate();
    }
    function flags(index) {
      return [
        index.unique && t("index_unique"),
        index.sparse && t("index_sparse"),
        index.hidden && t("index_hidden"),
        index.partial && t("index_partial"),
        (index.ttl || (index.expires !== null && index.expires !== undefined)) && t("index_ttl"),
        index.collation
      ]
        .filter(Boolean)
        .join(" · ");
    }
    function showReview(result) {
      const formatCount = value => (value === null ? t("index_unknown") : new Intl.NumberFormat().format(value));
      const proposedKeys = result.fields.map(key => key.field + (key.direction === 1 ? " ↑" : " ↓")).join(", ");
      review.replaceChildren(
        el("h5", t("index_preview"), "fs-6"),
        el(
          "p",
          t("index_target", { namespace: result.namespace.database + "." + result.namespace.collection }),
          "text-break mb-2"
        ),
        el("code", result.name, "text-break"),
        el("p", proposedKeys, "text-break my-2"),
        el(
          "p",
          t("index_estimate", {
            count: formatCount(result.estimatedDocuments),
            max: formatCount(result.maximumDocuments)
          }),
          "fs-7"
        ),
        el("p", t("index_preview_" + result.status), result.status === "ready" ? "fs-7" : "fs-7 text-warning")
      );
      if (result.matches.length) {
        const matches = el("ul", "", "fs-7 text-break");
        for (const existing of result.matches) {
          const detail = flags(existing);
          matches.append(
            el("li", existing.name + " · " + t("index_relation_" + existing.relation) + (detail ? " · " + detail : ""))
          );
        }
        review.append(matches);
      } else review.append(el("p", t("index_no_matches"), "fs-7"));
      if (result.truncated) review.append(el("p", t("index_truncated"), "fs-7 text-warning"));
      review.append(el("p", t("index_prefix_note"), "fs-7 text-muted"));
    }
    add.addEventListener("click", addKey);
    builder.addEventListener("input", invalidate);
    builder.addEventListener("change", invalidate);
    actions.append(add, previewButton, create);
    builder.append(keyRows, actions, review);
    builder.hidden = !canWrite;
    if (canWrite) addKey();
    const truncated = el("p", t("index_truncated"), "text-warning fs-8");
    truncated.hidden = true;
    const epoch = generation;
    const drawIndexes = (items, { target }) => {
      const bytes = new Intl.NumberFormat(undefined, { style: "unit", unit: "byte" });
      for (const index of items) {
        const tr = el("tr");
        const key = index.fields.map(x => x.field + ":" + x.direction).join(", ");
        const keys = el("td", key, "fs-8 text-break");
        const properties = flags(index);
        if (properties) keys.append(el("div", properties, "text-muted"));
        tr.append(
          el("td", index.name, "text-break fs-8"),
          keys,
          el("td", Number.isSafeInteger(index.sizeBytes) ? bytes.format(index.sizeBytes) : t("index_unknown"), "fs-8")
        );
        const actions = el("td");
        if (index.managed && has("database.index.write")) {
          const drop = btn(t("drop_index"), "btn-light-danger");
          drop.addEventListener("click", async () => {
            const currentIndex = () => active() && epoch === generation && drop.isConnected;
            if (!currentIndex() || drop.disabled) return;
            drop.disabled = true;
            try {
              const typed = await App.prompt(t("type_index_name"));
              if (
                typed !== index.name ||
                !currentIndex() ||
                !(await App.ensureRecentAuth()) ||
                !currentIndex() ||
                !(await App.confirm(t("confirm_drop"))) ||
                !currentIndex()
              )
                return;
              const outcome = await request("index/drop", {
                name: index.name,
                confirm: index.name,
                revision: index.revision
              });
              if (currentIndex()) {
                if (window.DatabaseTrends) await window.DatabaseTrends.outcome(outcome);
                else App.toast(t("index_success"));
                invalidate();
                await refresh();
              }
            } catch (error) {
              notify(error);
            } finally {
              drop.disabled = false;
            }
          });
          actions.append(drop);
          lab?.button(actions, { operation: "drop", name: index.name, revision: index.revision });
        } else actions.append(el("span", t("protected_index"), "text-muted fs-8"));
        tr.append(actions);
        target.append(tr);
      }
    };
    const refresh = async () => {
      try {
        const data = await listIndexes();
        if (!active() || epoch !== generation) return;
        lab?.configure(data.labConfigured);
        truncated.hidden = !data.truncated;
        await infinite.setItems(data.items);
      } catch (error) {
        notify(error);
      }
    };
    previewButton.addEventListener("click", async () => {
      if (!active() || busy) return;
      invalidate();
      const selectedRevision = revision;
      const selectedGeneration = generation;
      const keys = [...keyRows.children].map(row => ({
        field: row.querySelector("input").value.trim(),
        direction: Number(row.querySelector("select").value)
      }));
      busy = previewButton.disabled = true;
      try {
        const result = await request("index/preview", { keys });
        if (!active() || generation !== selectedGeneration || revision !== selectedRevision) return;
        showReview(result);
        plan = { result, keys, generation: selectedGeneration };
        create.hidden = result.status !== "ready";
        if (!create.hidden)
          lab?.button(review, { operation: "create", keys, name: result.name, revision: result.revision });
      } catch (error) {
        notify(error);
      } finally {
        busy = previewButton.disabled = false;
      }
    });
    create.addEventListener("click", async () => {
      const confirmed = plan;
      const currentPlan = () => active() && plan === confirmed && generation === confirmed.generation;
      if (busy || !confirmed || !currentPlan() || confirmed.result.status !== "ready") return;
      busy = create.disabled = true;
      try {
        const typed = await App.prompt(t("type_index_name"));
        if (
          typed !== confirmed.result.name ||
          !currentPlan() ||
          !(await App.ensureRecentAuth()) ||
          !currentPlan() ||
          !(await App.confirm(t("confirm_create"))) ||
          !currentPlan()
        )
          return;
        const outcome = await request("index/create", {
          keys: confirmed.keys,
          confirm: confirmed.result.name,
          revision: confirmed.result.revision
        });
        if (active() && generation === confirmed.generation) {
          if (window.DatabaseTrends) await window.DatabaseTrends.outcome(outcome);
          else App.toast(t("index_success"));
          invalidate();
          await refresh();
        }
      } catch (error) {
        notify(error);
      } finally {
        busy = create.disabled = false;
      }
    });
    parent.append(intro, list, truncated, builder);
    area.append(parent);
    infinite = App.ui.snapshotTable({
      tableId: "admin.database-indexes",
      target: tbody,
      isActive: () => active() && epoch === generation,
      searchText: index => [index.name, ...index.fields.map(key => key.field)].join(" "),
      append: drawIndexes,
      onError: notify
    });
    void refresh();
  }
  function advisorView() {
    const tr = key => App.t(["database_advisor", key].join("."));
    const baseAdvisor = "/api/admin/core/database-explorer/advisor/";
    const box = el("div", "", "row g-5");
    const planner = el("div", "", "col-12");
    const intro = el("p", tr("explain_note"), "text-muted fs-8");
    planner.append(intro);
    const selectedQuery = advisorInput;
    advisorInput = null;
    const read = queryForm(planner, selectedQuery || {});
    const run = btn(tr("analyze"), "btn-primary mt-4");
    const details = el("div", "", "mt-5");
    run.addEventListener("click", async () => {
      let query;
      try {
        query = read();
        if (Array.isArray(query.conditions) && !query.conditions.length) throw Error(tr("conditions_required"));
      } catch (error) {
        notify(error);
        return;
      }
      const epoch = generation;
      run.disabled = true;
      try {
        const response = await App.request(baseAdvisor + "explain", {
          method: "POST",
          body: { database, collection, ...query, clock: clock() }
        });
        const report = response.data;
        if (!active() || epoch !== generation) return;
        labQuery = query;
        details.replaceChildren();
        const plan = report.plan;
        const status = el("div", "", "d-flex flex-wrap gap-2 mb-4");
        status.append(
          el(
            "span",
            plan.collectionScan ? tr("collection_scan") : tr("no_collection_scan"),
            plan.collectionScan ? "badge badge-light-warning" : "badge badge-light-success"
          )
        );
        if (plan.indexScan) status.append(el("span", tr("index_scan"), "badge badge-light-primary"));
        details.append(status);
        const row = el("div", "", "row g-3");
        for (const [caption, value] of [
          [tr("stages"), plan.stages.join(" → ") || tr("unknown")],
          [tr("used_indexes"), plan.indexes.join(", ") || tr("unknown")],
          [tr("suggested_fields"), report.advice.candidate?.map(x => x.field + " ↑").join(", ") || tr("none")]
        ]) {
          const column = el("div", "", "col-12 col-lg-4");
          const card = el("div", "", "border rounded p-4 h-100");
          card.append(el("div", caption, "fs-8 text-muted mb-2"), el("div", value, "fw-semibold text-break"));
          column.append(card);
          row.append(column);
        }
        details.append(row);
        const notes = el("ul", "", "mt-4 fs-8");
        for (const code of report.advice.codes) notes.append(el("li", tr("advice_" + code)));
        details.append(notes, el("p", tr("heuristic_warning"), "text-muted fs-8"));
      } catch (error) {
        notify(error);
      } finally {
        run.disabled = false;
      }
    });
    planner.append(run, details);
    box.append(planner);

    const usageSection = el("div", "", "col-12");
    usageSection.dataset.dbIndexUsage = "";
    usageSection.append(el("h5", tr("usage_title"), "fw-bold fs-5"));
    usageSection.append(el("p", tr("usage_note"), "text-muted fs-8"));
    const scroll = el("div", "", "table-responsive");
    const table = el("table", "", "table table-row-dashed align-middle gy-3 mb-0");
    const heading = el("tr", "", "fw-semibold text-muted fs-8");
    [tr("index"), tr("fields"), tr("accesses"), tr("since")].forEach(x => heading.append(el("th", x)));
    const thead = el("thead");
    const tbody = el("tbody");
    thead.append(heading);
    table.append(thead, tbody);
    scroll.append(table);
    const loading = el("p", "", "text-muted fs-8 mt-3");
    const refresh = btn(tr("refresh"));
    usageSection.append(refresh, scroll, loading);
    box.append(usageSection);
    area.append(box);
    const appendUsage = (items, { result, target }) => {
      for (const index of items) {
        const row = el("tr");
        row.append(
          el("td", index.name, "text-break fs-8"),
          el("td", index.fields.map(x => x.field + ":" + x.direction).join(", "), "text-break fs-8"),
          el("td", index.accesses === null ? tr("unavailable") : String(index.accesses), "fs-8"),
          el("td", index.since ? new Date(index.since).toLocaleString() : tr("unavailable"), "fs-8")
        );
        target.append(row);
      }
      loading.textContent = result.usageStatus === "available" ? tr("usage_scope") : tr("usage_unavailable");
      if (result.truncated) loading.textContent += " · " + tr("truncated");
    };
    const reset = () => {
      if (infinite) {
        void infinite.refresh();
        return;
      }
      infinite = App.ui.dataTable({
        tableId: "admin.database-index-usage",
        target: tbody,
        mode: "cursor",
        search: true,
        isActive: active,
        fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
          App.request(
            baseAdvisor +
              "usage?" +
              new URLSearchParams({
                database,
                collection,
                limit,
                cursor: numbered ? String((page - 1) * limit) : cursor || "0",
                q: query.q || ""
              }),
            { signal }
          ).then(response => response.data),
        append: appendUsage,
        onError: notify
      });
      void infinite.ready.catch(() => {});
    };
    refresh.addEventListener("click", reset);
    reset();
    const epoch = generation;
    void infinite.ready
      .catch(() => {})
      .then(() => {
        if (!active() || epoch !== generation) return;
        closeTrends = window.DatabaseTrends?.mount({
          host: box,
          el,
          btn,
          database,
          collection,
          active: () => active() && epoch === generation
        });
      });
    if (selectedQuery) run.click();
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
    else if (id === "advisor") advisorView();
    else indexView();
  }
  for (const [id] of modes) {
    const link = el("a", t("tab_" + id), "nav-link flex-shrink-0");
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
