"use strict";

// The DataTable owns paging. These views only redraw the data already returned by its current read.
window.DatabaseRecords = (() => {
  const t = (name, vars) => App.t(["database_records", name].join("."), vars);
  const el = (tag, text = "", classes = "") => {
    const node = document.createElement(tag);
    node.className = classes;
    node.textContent = text;
    return node;
  };
  function button(text, action, classes = "btn btn-sm btn-light") {
    const node = el("button", text, classes);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }
  function preferences(...scope) {
    const account = document.querySelector("[data-admin-root]")?.dataset.adminUserId;
    const key = "db-view:" + JSON.stringify([account, ...scope]);
    return {
      read() {
        try {
          return account && JSON.parse(localStorage.getItem(key));
        } catch {
          return null;
        }
      },
      write(value) {
        if (!account) return;
        try {
          localStorage.setItem(key, JSON.stringify(value));
        } catch {
          App.toast(t("preferences_error"), true);
        }
      }
    };
  }

  function copy(value, active) {
    return App.copyText(() => (typeof value === "string" && value ? value : JSON.stringify(value, null, 2)), {
      isActive: active
    });
  }

  function tree(name, value, active) {
    if (!value || typeof value !== "object") {
      const leaf = el("div", "", "text-break mb-1");
      leaf.append(
        el("span", name + "  ", "text-gray-600"),
        button(JSON.stringify(value), () => copy(value, active), "btn btn-link btn-sm p-0 text-break text-start")
      );
      return leaf;
    }
    const branch = el("details");
    const list = el("div", "", "border-start ps-4 ms-2");
    const keys = Object.keys(value);
    const count = Array.isArray(value) ? "[" + keys.length + "]" : "{" + keys.length + "}";
    branch.append(el("summary", name + " " + count, "cursor-pointer py-1 fw-semibold text-break"), list);
    let index = 0;
    function expand() {
      const stop = Math.min(index + 50, keys.length);
      for (; index < stop; index++) {
        const key = keys[index];
        list.append(tree(key, value[key], active));
      }
      if (index < keys.length) {
        const more = button(App.t("database_explorer.load_more"), () => {
          more.remove();
          expand();
        });
        list.append(more);
      }
    }
    branch.addEventListener("toggle", () => {
      if (branch.open && !index) expand();
    });
    return branch;
  }

  function grid({ database, collection, table, query = false, active, open, edit, actions, onColumn, select }) {
    const store = preferences(database, collection, query ? "results" : "documents");
    const saved = store.read();
    const names = new Set();
    const items = new Map();
    const order = Array.isArray(saved?.order) ? [...new Set(saved.order.filter(k => typeof k === "string"))] : [];
    const known = new Set(order);
    const hidden = new Set(Array.isArray(saved?.hidden) ? saved.hidden : []);
    const widths = new Map(
      Object.entries(saved?.widths || {}).filter(([, width]) => Number.isInteger(width) && width >= 96 && width <= 640)
    );
    const toolbar = el("div", "", "d-flex align-items-center gap-3 flex-wrap mb-3");
    const view = el("select", "", "form-select form-select-sm form-select-solid w-auto");
    view.dataset.uiNative = "";
    view.dataset.dbView = "";
    view.setAttribute("aria-label", t("view"));
    for (const name of ["table", "json", "tree"]) view.add(new Option(t(name), name));
    if (["table", "json", "tree"].includes(saved?.mode)) view.value = saved.mode;
    const options = el("details", "", "mb-3");
    options.dataset.dbColumns = "";
    const controls = el("div", "", "d-flex align-items-center flex-wrap gap-2 mt-3");
    const search = el("input", "", "form-control form-control-sm form-control-solid mw-250px");
    search.type = "search";
    search.dataset.dbColumnSearch = "";
    search.placeholder = t("search_columns");
    search.setAttribute("aria-label", search.placeholder);
    search.oninput = settings;
    const resetColumns = button(t("reset_columns"), () => {
      order.length = 0;
      known.clear();
      for (const name of names) {
        order.push(name);
        known.add(name);
      }
      hidden.clear();
      widths.clear();
      search.value = "";
      start = 0;
      save();
      draw();
      settings();
    });
    resetColumns.dataset.dbResetColumns = "";
    controls.append(search, resetColumns);
    const fields = el("div", "", "border rounded p-3 overflow-auto mt-2");
    fields.style.maxHeight = "18rem";
    options.append(el("summary", t("columns"), "cursor-pointer text-primary fw-semibold fs-7"), controls, fields);
    const showColumns = button(
      t("show_columns"),
      () => {
        for (const name of names) hidden.delete(name);
        save();
        draw();
        settings();
      },
      "btn btn-sm btn-light-primary"
    );
    showColumns.dataset.dbShowColumns = "";
    const heading = el("div", "", "d-flex align-items-center");
    table.tHead.rows[0].cells[1].replaceChildren(heading);
    const stride = 24;
    let start = 0;
    let visible = [];
    const previous = button("‹", () => {
      start -= stride;
      draw();
    });
    const next = button("›", () => {
      start += stride;
      draw();
    });
    previous.setAttribute("aria-label", t("previous"));
    next.setAttribute("aria-label", t("next"));
    const range = el("span", "", "text-muted fs-7");
    const windows = el("div", "", "d-inline-flex gap-2 align-items-center");
    windows.append(previous, range, next);
    toolbar.append(view, windows, showColumns);
    table.parentElement.before(toolbar, options);
    function save() {
      // Persist display metadata only. Never save values or search text with column preferences.
      store.write({ mode: view.value, order, hidden: [...hidden], widths: Object.fromEntries(widths) });
    }
    function width(name) {
      return widths.get(name) ?? 168;
    }
    function size(node, name) {
      node.style.width = width(name) + "px";
      node.classList.add("flex-shrink-0", "px-2", "border-start");
    }
    function move(name, destination) {
      const from = order.indexOf(name);
      if (from < 0 || destination < 0 || destination >= order.length) return;
      order.splice(from, 1);
      order.splice(destination, 0, name);
      save();
      draw();
      settings();
    }
    const ordered = () => order.filter(name => names.has(name));
    function settings() {
      fields.replaceChildren();
      if (!options.open) return;
      const list = ordered();
      const term = search.value.trim().toLowerCase();
      for (const [index, name] of list.entries()) {
        if (term && !name.toLowerCase().includes(term)) continue;
        const line = el("div", "", "d-flex align-items-center flex-wrap py-1 gap-2");
        const label = el("label", "", "d-flex align-items-center gap-2 flex-grow-1 text-break");
        const box = el("input", "", "form-check-input flex-shrink-0");
        box.type = "checkbox";
        box.checked = !hidden.has(name);
        box.onchange = () => {
          if (box.checked) hidden.delete(name);
          else hidden.add(name);
          save();
          draw();
        };
        label.append(box, el("span", name));
        const resize = el("input", "", "form-control form-control-sm w-80px");
        resize.type = "number";
        resize.min = "96";
        resize.max = "640";
        resize.value = String(width(name));
        resize.setAttribute("aria-label", t("width") + " " + name);
        resize.onchange = () => {
          if (!resize.value || !resize.checkValidity()) {
            resize.value = String(width(name));
            return;
          }
          widths.set(name, resize.valueAsNumber);
          save();
          draw();
        };
        line.append(label, resize);
        for (const [offset, caption] of [
          [-1, "←"],
          [1, "→"]
        ]) {
          const adjacent = list[index + offset];
          const shift = button(caption, () => move(name, order.indexOf(adjacent)));
          shift.disabled = adjacent === undefined;
          shift.setAttribute("aria-label", t(offset === -1 ? "left" : "right") + " " + name);
          line.append(shift);
        }
        fields.append(line);
      }
      if (!fields.childElementCount) {
        const empty = el("div", t("no_columns"), "fs-7 text-muted");
        empty.setAttribute("role", "status");
        fields.append(empty);
      }
    }
    let dragged;
    function handleResize(cell, name) {
      const handle = el("span", "", "border-end border-gray-400 flex-shrink-0 h-20px");
      handle.style.cssText = "width:8px; cursor:col-resize; touch-action:none";
      handle.title = t("width") + " " + name;
      handle.onpointerdown = event => {
        if (event.button !== 0) return;
        event.preventDefault();
        cell.draggable = false;
        handle.setPointerCapture(event.pointerId);
        const original = width(name);
        const targets = [
          cell,
          ...[...table.querySelectorAll("[data-db-field]")].filter(node => node.dataset.dbField === name)
        ];
        handle.onpointermove = move => {
          const pixels = Math.min(640, Math.max(96, Math.round(original + move.clientX - event.clientX)));
          widths.set(name, pixels);
          for (const node of targets) node.style.width = pixels + "px";
        };
        handle.onlostpointercapture = () => {
          cell.draggable = true;
          handle.onpointermove = handle.onlostpointercapture = null;
          save();
          settings();
        };
      };
      cell.append(handle);
    }
    function header(name) {
      const cell = el("div", "", "d-flex align-items-center justify-content-between gap-1");
      size(cell, name);
      const label = el("span", name, "text-truncate");
      label.title = name;
      cell.draggable = true;
      cell.dataset.dbColumn = name;
      cell.ondragstart = event => {
        dragged = name;
        event.dataTransfer.setData("text/plain", name);
      };
      cell.ondragend = () => {
        dragged = undefined;
      };
      cell.ondragover = event => {
        if (dragged !== undefined) event.preventDefault();
      };
      cell.ondrop = event => {
        event.preventDefault();
        if (dragged !== undefined) move(dragged, order.indexOf(name));
        dragged = undefined;
      };
      cell.append(label);
      if (
        onColumn &&
        /^[a-zA-Z_][a-zA-Z0-9_-]{0,49}$/.test(name) &&
        !/pass(word)?|token|secret|(?:api|access)[_-]?key|authorization|cookie|session|otp|credential|private[_-]?key|^(?:constructor|prototype|__proto__)$/i.test(
          name
        )
      ) {
        const menu = App.actionMenu(
          ["filter", "ascending", "descending"].map(action => ({
            label: t(action),
            action: () => onColumn(name, action)
          })),
          { label: "⋮", fixed: true, toggleClass: "btn btn-icon btn-sm btn-light h-25px w-25px" }
        );
        menu.firstChild.setAttribute("aria-label", t("field_options") + " " + name);
        cell.append(menu);
      }
      handleResize(cell, name);
      return cell;
    }
    function showValue(name, item) {
      const cell = el("div", "", "d-flex align-items-center gap-2");
      cell.dataset.dbField = name;
      size(cell, name);
      if (!Object.hasOwn(item.document, name)) {
        cell.append(el("span", "—", "text-gray-500"));
        cell.title = t("missing");
        return cell;
      }
      const value = item.document[name];
      const text = typeof value === "string" ? value : JSON.stringify(value);
      const label = button(
        text.slice(0, 500) || '""',
        () => copy(value, active),
        "btn btn-link btn-sm p-0 text-truncate text-start flex-grow-1 text-gray-800"
      );
      label.title = t("copy_field") + " · " + name;
      label.dataset.dbCopyField = name;
      cell.append(label);
      if (edit && item.editable && item.cellTypes && Object.hasOwn(item.cellTypes, name)) {
        const pencil = button(
          "",
          () => edit(item, name, cell, () => cell.replaceWith(showValue(name, item))),
          "btn btn-sm btn-icon btn-active-light-primary h-25px w-25px flex-shrink-0"
        );
        pencil.append(el("i", "", "ki-outline ki-pencil fs-6"));
        pencil.setAttribute("aria-label", t("edit_cell") + " " + name);
        pencil.dataset.dbEditCell = name;
        cell.append(pencil);
      }
      return cell;
    }
    function render(cell, item) {
      const line = el("div", "", "d-flex align-items-center fs-7");
      if (view.value === "table") {
        const existing = new Map(
          [...cell.querySelectorAll("[data-db-field]")].map(node => [node.dataset.dbField, node])
        );
        for (const name of visible) {
          const node = existing.get(name) || showValue(name, item);
          node.style.width = width(name) + "px";
          line.append(node);
        }
        if (!line.childElementCount) line.append(el("span", "—", "text-muted"));
      } else if (view.value === "json") {
        const json = el("code", JSON.stringify(item.document, null, 2), "d-block bg-light p-3 rounded overflow-auto");
        json.style.cssText = "white-space: pre; max-height: 15rem; width: min(65vw,36rem)";
        line.append(json);
      } else {
        const branch = tree(t("record"), item.document, active);
        branch.classList.add("font-monospace");
        branch.style.width = "min(65vw,36rem)";
        line.append(branch);
      }
      cell.replaceChildren(line);
    }
    function draw() {
      options.hidden = view.value !== "table" || !names.size;
      heading.replaceChildren();
      if (view.value !== "table") heading.textContent = t(view.value);
      const enabled = ordered().filter(name => !hidden.has(name));
      showColumns.hidden = options.hidden || enabled.length > 0;
      if (start >= enabled.length || start < 0) start = 0;
      visible = enabled.slice(start, start + stride);
      windows.classList.toggle("d-none", view.value !== "table" || enabled.length <= stride);
      range.textContent = start + 1 + "–" + (start + visible.length) + " / " + enabled.length;
      previous.disabled = !start;
      next.disabled = start + stride >= enabled.length;
      if (view.value === "table") for (const name of visible) heading.append(header(name));
      for (const row of table.tBodies[0].rows) {
        const item = items.get(row.dataset.dbRecord);
        if (item) render(row.cells[1], item);
      }
    }
    function append(page, target) {
      let changed = false;
      for (const item of page) {
        items.set(item.id, item);
        for (const name of Object.keys(item.document)) {
          if (name === "_id" || names.has(name)) continue;
          names.add(name);
          if (!known.has(name)) {
            order.push(name);
            known.add(name);
          }
          changed = true;
        }
      }
      if (changed && view.value === "table") {
        draw();
        settings();
      }
      for (const item of page) {
        const row = el("tr");
        row.dataset.dbRecord = item.id;
        const id = el("td", "", "fw-semibold text-break");
        const link = el("a", item.id, "text-primary d-block");
        link.href = "#";
        link.style.cssText = "max-width:10rem;min-width:3rem;width:max-content;overflow-wrap:anywhere";
        link.onclick = event => {
          event.preventDefault();
          open(item, link);
        };
        if (select && item.editable) id.append(select(item));
        id.append(link);
        const values = el("td");
        render(values, item);
        const menu = el("td");
        const entries = [
          { label: App.t("database_explorer.view_document"), action: () => open(item, link) },
          { label: t("copy_id"), action: () => copy(item.id, active) },
          { label: t("copy_json"), action: () => copy(item.document, active) },
          ...(actions?.(item) || [])
        ];
        menu.append(App.actionMenu(entries, { label: App.t("database_explorer.actions"), fixed: true }));
        row.append(id, values, menu);
        target.append(row);
      }
    }
    view.onchange = () => {
      save();
      draw();
      settings();
    };
    options.ontoggle = settings;
    function reset() {
      items.clear();
      start = 0;
      names.clear();
      fields.replaceChildren();
      draw();
    }
    reset();
    return { append, reset, toolbar };
  }

  function learn(records, items) {
    const hints = (records.hints ||= new Map());
    for (const item of items) {
      for (const [field, value] of Object.entries(item.document)) {
        if (hints.size >= 250) break;
        if (value == null || value === "[REDACTED]" || !/^[a-zA-Z_][a-zA-Z0-9_-]{0,49}$/.test(field)) continue;
        const exact = item.cellTypes?.[field];
        const type =
          field === "_id" && item.id.startsWith('{"$oid"')
            ? "objectId"
            : exact === "text"
              ? "string"
              : exact || (value?.$numberLong ? "long" : value?.$numberDecimal ? "decimal128" : typeof value);
        if (
          ["number", "boolean", "string", "long", "decimal128", "objectId", "date"].includes(type) &&
          !hints.has(field)
        )
          hints.set(field, type);
      }
    }
  }
  return { grid, tree, copy, preferences, learn };
})();
