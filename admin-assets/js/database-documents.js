"use strict";

window.renderDatabaseDocuments = async (host, database, collection, isAlive, has, records = {}) => {
  const t = key => App.t(["database_explorer", key].join("."));
  const el = (tag, value = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = value;
    node.className = cls;
    return node;
  };
  const endpoint = "/api/admin/core/database-explorer/";
  const get = async (path, data, signal) =>
    (await App.request(endpoint + path + "?" + new URLSearchParams(data), { signal })).data;
  const post = async (action, data) =>
    (await App.request(endpoint + "document/" + action, { method: "POST", body: data })).data;
  const scope = () => ({ database, collection });
  let disposed = false,
    detailEpoch = 0,
    detailController = null,
    eligibilityController = null,
    dialog = null,
    mutationPending = false,
    chosen = null;
  const live = () => !disposed && isAlive() && host.isConnected;
  const root = el("div", "", "card card-flush border border-gray-200 mt-5");
  root.dataset.dbDocuments = "1";
  const head = el("div", "", "card-header align-items-center flex-wrap gap-3");
  const title = el("h4", t("documents"), "card-title fw-bold fs-4 text-break");
  const controls = el("div", "", "db-document-tools d-flex flex-wrap align-items-center gap-2");
  const refresh = el("button", "", "btn btn-sm btn-icon btn-light-primary");
  refresh.type = "button";
  refresh.title = t("refresh");
  refresh.setAttribute("aria-label", refresh.title);
  refresh.append(el("i", "", "ki-outline ki-arrows-circle fs-3"));
  const more = el("div");
  const add = el("button", t("create_document"), "btn btn-sm btn-primary");
  add.type = "button";
  add.dataset.dbAddDocument = "1";
  add.hidden = !has("database.write");
  controls.append(refresh, more, add);
  head.append(title, controls);
  function actions(canClear) {
    const items = [];
    if (has("database.write") || has("database.governance.request"))
      items.push({ label: t("recently_deleted"), action: openDeletedHistory });
    if (canClear) {
      if (items.length) items.push({ divider: true });
      items.push({ label: t("clear_all"), danger: true, action: clearCollection });
    }
    more.replaceChildren();
    more.hidden = !items.length;
    if (items.length) more.append(App.actionMenu(items, { label: t("actions") }));
  }
  const body = el("div", "", "card-body pt-0");
  const notice = el("p", t("document_warning"), "text-muted fs-8 mb-4");
  const clearNotice = el("p", "", "text-muted fs-8 mb-4");
  clearNotice.classList.add("d-none");
  const wrap = el("div", "", "table-responsive");
  const table = el("table", "", "table table-row-dashed align-middle gy-4 mb-0");
  const thead = el("thead");
  const heading = el("tr", "", "fw-semibold text-muted text-uppercase fs-7");
  [t("document_id"), t("preview"), t("actions")].forEach(name => heading.append(el("th", name)));
  thead.append(heading);
  const rows = el("tbody");
  table.append(thead, rows);
  wrap.append(table);
  const count = el("p", "", "text-muted fs-8 mt-3");
  const detail = el("aside", "", "offcanvas offcanvas-end bg-body shadow border-start p-5 overflow-auto");
  detail.setAttribute("aria-label", t("document_detail"));
  detail.style.width = "min(100vw, 38rem)";
  let drawer, opener;
  const detailHeader = el("div", "", "d-flex justify-content-between align-items-center flex-wrap gap-3 mb-4");
  const detailTitle = el("h5", t("document_detail"), "fw-bold text-break mb-0");
  const close = el("button", t("close"), "btn btn-sm btn-light");
  detailHeader.append(detailTitle, close);
  const previewLabel = el("label", t("preview"), "form-label fw-semibold");
  const preview = el("pre", "", "bg-light rounded p-4 text-gray-800 small overflow-auto");
  preview.style.maxHeight = "320px";
  const form = el("div");
  detail.dataset.dbDocumentDetail = "1";
  detail.tabIndex = -1;
  preview.style.flexShrink = "0";
  detail.append(detailHeader, previewLabel, preview, form);
  body.append(notice, clearNotice, wrap, count, detail);
  root.append(head, body);
  host.replaceChildren(root);

  const resetDetail = () => {
    detailEpoch++;
    detailController?.abort();
    detailController = null;
    chosen = null;
    form.replaceChildren();
    preview.textContent = "";
  };
  detail.addEventListener("hide.bs.offcanvas", resetDetail);
  detail.addEventListener("hidden.bs.offcanvas", () => {
    if (live() && opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  });
  const clearDetail = () => {
    if (drawer && detail.classList.contains("show")) drawer.hide();
    else resetDetail();
  };
  const button = (label, cls, handler) => {
    const node = el("button", label, "btn btn-sm " + cls);
    node.type = "button";
    if (handler) node.addEventListener("click", handler);
    return node;
  };
  const textArea = (value = "", rows = 5) => {
    const control = el("textarea", "", "form-control form-control-solid font-monospace");
    control.rows = rows;
    control.spellcheck = false;
    control.dataset.uiNative = "";
    control.value = value;
    return control;
  };
  const input = (type = "text") => {
    const control = el("input", "", "form-control form-control-solid");
    control.type = type;
    return control;
  };
  const select = entries => {
    const control = el("select", "", "form-select form-select-solid");
    control.dataset.uiNative = "";
    for (const [value, caption] of entries) control.add(new Option(caption, value));
    return control;
  };
  const field = (label, control) => {
    const box = el("div", "", "mb-3");
    const caption = el("label", label, "form-label fw-semibold");
    control.id ||= "db-field-" + crypto.randomUUID();
    caption.htmlFor = control.id;
    box.append(caption, control);
    return box;
  };
  const closeDialog = () => {
    if (dialog) App.editors.close(dialog.panel);
  };
  const openDialog = (title, trigger) => {
    closeDialog();
    const panel = el("div");
    panel.dataset.dbDocumentDialog = "1";
    root.append(panel);
    const current = {
      panel,
      cleanup: () => {},
      active: () => live() && dialog === current && panel.isConnected
    };
    dialog = current;
    const record = App.editors.open(panel, {
      record: true,
      title,
      trigger,
      onClose() {
        current.cleanup();
        panel.remove();
        if (dialog === current) dialog = null;
      }
    });
    if (!record) {
      panel.remove();
      dialog = null;
      return null;
    }
    return current;
  };
  const guarded = async (action, payload, confirmText, current = live, conflict) => {
    if (!current() || mutationPending || !has(action === "delete" ? "database.delete" : "database.write")) return;
    mutationPending = true;
    try {
      if (!(await App.ensureRecentAuth()) || !current()) return;
      if (!(await App.confirm(confirmText)) || !current()) return;
      await post(action, { ...scope(), ...payload });
      if (!live()) return;
      App.toast(t("saved"));
      if (current()) {
        closeDialog();
        clearDetail();
      }
      await afterChange(action);
    } catch (error) {
      if (current() && error.status === 409 && conflict) await conflict();
      else if (live()) App.toast(error.message, true);
    } finally {
      mutationPending = false;
    }
  };
  const openEditor = (item, trigger) => {
    if (!live() || !has("database.write") || (item && !item.editable)) return;
    const context = openDialog(t(item ? "edit_document" : "create_document"), trigger);
    if (!context) return;
    const { panel, active } = context;
    panel.append(el("code", database + "." + collection, "d-block text-break mb-3"));
    if (item) {
      panel.append(el("div", t("document_id") + " · " + item.id, "text-muted text-break mb-3"));
      const current = el("details", "", "mb-3");
      const snapshot = el("pre", JSON.stringify(item.document, null, 2), "bg-light rounded p-3 mt-2 overflow-auto");
      snapshot.style.maxHeight = "12rem";
      current.append(el("summary", t("preview"), "fw-semibold"), snapshot);
      panel.append(current);
    }
    const editor = el("form");
    const mode = select([
      ["fields", t("input_fields")],
      ["json", "JSON"]
    ]);
    mode.dataset.dbEditorMode = "1";
    const typed = el("div");
    const list = el("div");
    const json = el("div", "", "d-none");
    const jsonText = textArea("{}", 8);
    jsonText.dataset.dbEditorJson = "1";
    const jsonUnset = input();
    jsonUnset.placeholder = t("unset_placeholder");
    json.append(field(t(item ? "patch_json" : "create_json"), jsonText));
    if (item) json.append(field(t("unset_fields"), jsonUnset));
    const error = el("div", "", "text-danger mb-3");
    error.setAttribute("role", "alert");
    const save = el("button", t(item ? "save_patch" : "create_document"), "btn btn-primary");
    save.type = "submit";
    const keys = el("datalist");
    keys.id = "db-document-fields-" + crypto.randomUUID();
    if (item) for (const key of Object.keys(item.document)) if (key !== "_id") keys.append(new Option(key));
    const rows = new Map();
    const addRow = (name = "", value, unset = false) => {
      const row = el("div", "", "border rounded p-3 mb-3");
      row.dataset.dbEditorRow = "1";
      const grid = el("div", "", "row g-2");
      const key = input();
      key.value = name;
      key.dataset.dbEditorKey = "1";
      if (item) key.setAttribute("list", keys.id);
      const operation = select([
        ["set", t("field_set")],
        ["unset", t("field_unset")]
      ]);
      operation.value = unset ? "unset" : "set";
      operation.dataset.dbEditorOperation = "1";
      const type = select(
        ["text", "multiline", "number", "boolean", "null", "datetime", "objectid", "json"].map(type => [
          type,
          t("value_" + type)
        ])
      );
      type.dataset.dbEditorType = "1";
      if (value === null) type.value = "null";
      else if (typeof value === "boolean" || typeof value === "number") type.value = typeof value;
      else if (typeof value === "string" && value.includes("\n")) type.value = "multiline";
      else if (value && typeof value === "object") type.value = "json";
      const typeField = field(t("field_type"), type);
      const valueField = el("div", "", "pt-1");
      let control;
      const showValue = initial => {
        control = null;
        valueField.replaceChildren();
        typeField.classList.toggle("d-none", operation.value === "unset");
        if (operation.value === "unset" || type.value === "null") return;
        const kind = type.value;
        control =
          kind === "multiline" || kind === "json"
            ? textArea("", 3)
            : input(
                kind === "datetime"
                  ? "datetime-local"
                  : kind === "boolean"
                    ? "checkbox"
                    : kind === "number"
                      ? "number"
                      : "text"
              );
        control.dataset.dbEditorValue = "1";
        if (kind === "number") control.step = "any";
        if (kind === "boolean") {
          control.className = "form-check-input";
          control.checked = initial === true;
        } else if (initial !== undefined) {
          control.value = kind === "json" ? JSON.stringify(initial, null, 2) : String(initial);
        }
        valueField.append(field(t("field_value"), control));
      };
      let lastValue;
      type.addEventListener("change", () => showValue());
      operation.addEventListener("change", () => {
        if (operation.value === "unset") {
          lastValue = control?.type === "checkbox" ? control.checked : control?.value;
          showValue();
        } else {
          showValue();
          if (control?.type === "checkbox") control.checked = lastValue === true;
          else if (control && lastValue !== undefined) control.value = lastValue;
        }
      });
      const addColumn = box => {
        const column = el("div", "", "col-12 col-md");
        column.append(box);
        grid.append(column);
      };
      addColumn(field(t("field_name"), key));
      if (item) addColumn(field(t("field_operation"), operation));
      addColumn(typeField);
      row.append(
        grid,
        valueField,
        button(t("remove_field_row"), "btn-light-danger", () => {
          rows.delete(row);
          row.remove();
        })
      );
      list.append(row);
      showValue(value);
      rows.set(row, () => {
        if (!key.value.trim()) {
          if (control?.type === "checkbox" ? control.checked : control?.value) throw Error(t("invalid_field"));
          return null;
        }
        if (operation.value === "unset") return [key.value, undefined];
        if (type.value === "null") return [key.value, null];
        if (type.value === "boolean") return [key.value, control.checked];
        const raw = control.value;
        if (type.value === "number") {
          const number = Number(raw);
          if (!raw || !Number.isFinite(number) || (Number.isInteger(number) && !Number.isSafeInteger(number)))
            throw Error(t("invalid_field_value"));
          return [key.value, number];
        }
        if (type.value === "datetime") {
          const date = new Date(App.siteTime.parseInput(raw));
          if (Number.isNaN(date.getTime())) throw Error(t("invalid_field_value"));
          return [key.value, { $date: date.toISOString() }];
        }
        if (type.value === "objectid") {
          if (!/^[a-f\d]{24}$/i.test(raw)) throw Error(t("invalid_field_value"));
          return [key.value, { $oid: raw }];
        }
        if (type.value === "json") {
          try {
            return [key.value, JSON.parse(raw)];
          } catch {
            throw Error(t("invalid_json"));
          }
        }
        return [key.value, raw];
      });
      return key;
    };
    const readFields = () => {
      const entries = [...rows.values()].map(read => read()).filter(Boolean);
      if (entries.length !== new Set(entries.map(([key]) => key)).size) throw Error(t("duplicate_field"));
      return {
        set: Object.fromEntries(entries.filter(([, value]) => value !== undefined)),
        unset: entries.filter(([, value]) => value === undefined).map(([key]) => key)
      };
    };
    const readJson = () => {
      let set;
      try {
        set = JSON.parse(jsonText.value);
        if (!set || typeof set !== "object" || Array.isArray(set)) throw Error();
      } catch {
        throw Error(t("invalid_json"));
      }
      const unset = item
        ? jsonUnset.value
            .split(",")
            .map(key => key.trim())
            .filter(Boolean)
        : [];
      return { set, unset };
    };
    let currentMode = "fields";
    mode.addEventListener("change", () => {
      error.textContent = "";
      try {
        if (mode.value === "json") {
          const { set, unset } = readFields();
          jsonText.value = JSON.stringify(set, null, 2);
          jsonUnset.value = unset.join(", ");
        } else {
          const { set, unset } = readJson();
          if (Object.keys(set).some(key => !key.trim())) throw Error(t("invalid_field"));
          rows.clear();
          list.replaceChildren();
          for (const [key, value] of Object.entries(set)) addRow(key, value);
          for (const key of unset) addRow(key, undefined, true);
          if (!rows.size) addRow();
        }
        currentMode = mode.value;
        typed.classList.toggle("d-none", currentMode !== "fields");
        json.classList.toggle("d-none", currentMode !== "json");
      } catch (failure) {
        mode.value = currentMode;
        error.textContent = failure.message;
      }
    });
    typed.append(
      list,
      button(t("add_field_row"), "btn-light-primary", () => addRow().focus())
    );
    addRow();
    editor.append(
      el("p", t(item ? "patch_help" : "create_help"), "text-muted fs-7"),
      keys,
      field(t("input_mode"), mode),
      typed,
      json,
      error,
      save
    );
    editor.addEventListener("submit", async event => {
      event.preventDefault();
      if (save.disabled || !active()) return;
      error.textContent = "";
      try {
        const { set, unset } = currentMode === "fields" ? readFields() : readJson();
        if (item && !Object.keys(set).length && !unset.length) throw Error(t("no_field_changes"));
        save.disabled = true;
        await guarded(
          item ? "update" : "create",
          item ? { id: item.id, revision: item.revision, set, unset } : { document: set },
          t(item ? "confirm_update" : "confirm_create"),
          active
        );
      } catch (failure) {
        if (active()) error.textContent = failure.message;
      } finally {
        save.disabled = false;
      }
    });
    panel.append(editor);
  };
  const showHistory = async () => {
    if (!chosen || !live()) return;
    const current = chosen,
      epoch = detailEpoch;
    const controller = (detailController ||= new AbortController());
    try {
      const response = await get("history", { ...scope(), id: current.id }, controller.signal);
      if (!live() || detailEpoch !== epoch || controller.signal.aborted) return;
      const history = response.items;
      const section = el("div", "", "mt-5");
      section.append(el("h6", t("history"), "fw-semibold"));
      if (!history.length) section.append(el("div", t("no_history"), "text-muted fs-8"));
      for (const item of history) {
        const line = el(
          "div",
          "",
          "d-flex align-items-center flex-wrap justify-content-between gap-2 py-2 border-bottom"
        );
        line.append(el("span", item.operation + " · " + App.formatDateTime(item.createdAt), "fs-8 text-muted"));
        if (has("database.governance.request") && item.operation !== "create") {
          const requestApproval = el("button", App.t("database_governance.request"), "btn btn-sm btn-light-primary");
          requestApproval.addEventListener("click", () => {
            window.dispatchEvent(
              new CustomEvent("database:restore-request", {
                detail: { ...scope(), id: current.id, backupId: item._id, revision: current.revision }
              })
            );
          });
          line.append(requestApproval);
        }
        if (has("database.write") && item.operation !== "create") {
          const restore = el("button", t("restore"), "btn btn-sm btn-light-warning");
          restore.addEventListener("click", () =>
            guarded(
              "restore",
              { id: current.id, revision: current.revision, backupId: item._id },
              t("confirm_restore"),
              () => live() && detailEpoch === epoch
            )
          );
          line.append(restore);
        }
        if (item.operation !== "create") batches?.compare(line, current, item, history, controller.signal);
        section.append(line);
      }
      form.append(section);
    } catch (error) {
      if (live() && detailEpoch === epoch && error.name !== "AbortError") App.toast(error.message, true);
    }
  };
  const openDetail = (item, trigger) => {
    if (!live()) return;
    resetDetail();
    opener = trigger;
    chosen = item;
    drawer ||= new bootstrap.Offcanvas(detail, { scroll: true, backdrop: false });
    drawer.show();
    detail.scrollTop = 0;
    detailTitle.textContent = t("document_detail") + " · " + item.id;
    preview.textContent = JSON.stringify(item.document, null, 2);
    const copy = value => DatabaseRecords.copy(value, () => live() && chosen === item);
    form.append(
      button(App.t("database_records.copy_id"), "btn-light me-2", () => copy(item.id)),
      button(App.t("database_records.copy_json"), "btn-light me-2", () => copy(item.document))
    );
    if (!item.editable)
      form.append(
        el("p", t(item.readOnlyReason === "protected" ? "protected_collection" : "too_large"), "text-warning")
      );
    if (item.editable && has("database.write")) {
      const edit = button(t("edit_document"), "btn-light-primary", event => openEditor(item, event.currentTarget));
      edit.dataset.dbEditDocument = "1";
      form.append(edit);
    }
    if (item.editable && has("database.delete")) {
      const current = () => live() && chosen === item;
      form.append(
        button(t("delete_document"), "btn-light-danger ms-2", async () => {
          if (!current()) return;
          const typed = await App.prompt(t("type_id_confirm"));
          if (typed !== item.id || !current()) return;
          await guarded("delete", { id: item.id, revision: item.revision }, t("confirm_delete"), current);
        })
      );
    }
    detail.focus({ preventScroll: true });

    void showHistory();
  };
  records.open = async (item, trigger, current) => {
    resetDetail();
    const request = (detailController = new AbortController());
    try {
      const full = await get("document", { ...scope(), id: item.id }, request.signal);
      if (current() && !request.signal.aborted) openDetail(full, trigger);
    } catch (error) {
      if (current() && !request.signal.aborted) App.toast(error.message, true);
    }
  };
  function editCell(item, name, cell, cancel) {
    const type = item.cellTypes[name];
    const original = item.document[name];
    const active = () => live() && cell.isConnected && editor.isConnected;
    const editor = el("form", "", "d-flex flex-column gap-2 w-100");
    const control =
      type === "boolean"
        ? select([
            ["true", "true"],
            ["false", "false"]
          ])
        : type === "text" && original.includes("\n")
          ? textArea(original, 3)
          : input(type === "number" ? "number" : "text");
    if (type === "number") control.step = "any";
    control.value = String(original?.$numberLong ?? original?.$numberDecimal ?? original);
    control.dataset.dbCellInput = name;
    control.setAttribute("aria-label", name);
    const save = button(t("save_patch"), "btn-primary");
    save.type = "submit";
    const stop = button(App.t("database_records.cancel"), "btn-light", cancel);
    const message = el("div", "", "fs-8 text-danger text-break");
    message.setAttribute("role", "alert");
    editor.append(control, message, save, stop);
    cell.replaceChildren(editor);
    control.focus();
    editor.onkeydown = event => {
      if (event.key === "Escape" && !save.disabled) cancel();
    };
    const conflict = async () => {
      message.textContent = App.t("database_records.conflict");
      try {
        const latest = await get("document", { ...scope(), id: item.id });
        if (!active()) return;
        const value = Object.hasOwn(latest.document, name)
          ? JSON.stringify(latest.document[name])
          : App.t("database_records.missing");
        message.append(el("div", App.t("database_records.current") + " " + value));
        save.hidden = true;
        message.append(button(t("refresh"), "btn-light-primary mt-2", () => pager.refresh()));
      } catch (error) {
        if (active()) App.toast(error.message, true);
      }
    };
    editor.onsubmit = async event => {
      event.preventDefault();
      if (save.disabled || save.hidden || !active()) return;
      let value = control.value;
      if (type === "number") {
        if (
          !value ||
          !Number.isFinite(Number(value)) ||
          (Number.isInteger(Number(value)) && !Number.isSafeInteger(Number(value)))
        ) {
          message.textContent = t("invalid_field_value");
          return;
        }
        value = Number(value);
      } else if (type === "long") value = { $numberLong: value };
      else if (type === "decimal128") value = { $numberDecimal: value };
      else if (type === "boolean") value = value === "true";
      else if (type === "objectId") {
        if (!/^[a-f0-9]{24}$/i.test(value)) {
          message.textContent = t("invalid_field_value");
          return;
        }
        value = { $oid: value };
      } else if (type === "date") {
        const date = new Date(value);
        if (!Number.isFinite(date.getTime())) {
          message.textContent = t("invalid_field_value");
          return;
        }
        value = { $date: date.toISOString() };
      }
      save.disabled = true;
      try {
        await guarded(
          "update",
          { id: item.id, revision: item.revision, cell: name, set: { [name]: value } },
          t("confirm_update"),
          active,
          conflict
        );
      } finally {
        save.disabled = false;
      }
    };
  }
  table.dataset.dbDocumentsTable = "1";
  const batches = window.renderDatabaseBatches?.({
    host: body,
    before: wrap,
    live,
    el,
    button,
    has,
    scope: scope(),
    clearDetail,
    reload: () => afterChange("batch")
  });
  const grid = DatabaseRecords.grid({
    select: batches?.select,
    table,
    database,
    collection,
    active: live,
    open: openDetail,
    edit: has("database.write") ? editCell : null,
    onColumn: has("database.query.read") ? (field, action) => records.column?.(field, action) : null,
    actions(item) {
      const list = [];
      if (item.editable && has("database.write"))
        list.push({ label: t("edit_document"), action: () => openEditor(item) });
      if (item.editable && has("database.delete"))
        list.push({ divider: true }, { label: t("delete_document"), danger: true, action: () => openDetail(item) });
      return list;
    }
  });
  batches?.mount();
  const pager = App.ui.dataTable({
    tableId: "admin.database-documents",
    search: true,
    searchLabel: App.adminUI.tableText("search_document_id"),
    target: rows,
    mode: "cursor",
    isActive: live,
    fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
      get(
        "documents",
        { ...scope(), limit, q: query.q || "", ...(numbered ? { page } : { cursor: cursor || "0" }) },
        signal
      ),
    beforeRender: grid.reset,
    append: (items, { target }) => {
      DatabaseRecords.learn(records, items);
      grid.append(items, target);
    },
    onError: error => {
      if (live()) App.toast(error.message, true);
    }
  });
  const clearReason = reason => {
    const known = ["protected", "admin_only", "empty", "too_many", "too_large"];
    return t("clear_reason_" + (known.includes(reason) ? reason : "unavailable"));
  };
  const showClearAccess = review => {
    if (!live()) return;
    const granted = has("database.delete");
    actions(granted && review?.allowed === true);
    clearNotice.classList.toggle("d-none", granted && review?.allowed === true);
    clearNotice.textContent = !granted ? t("clear_reason_no_grant") : clearReason(review?.reason);
  };
  const refreshClearAccess = async () => {
    // Fetch permissions per selected collection. Never render a destructive control
    // optimistically: a protected system model must not show it for even a moment.
    eligibilityController?.abort();
    if (!has("database.delete")) {
      showClearAccess(null);
      return;
    }
    eligibilityController = new AbortController();
    const { signal } = eligibilityController;
    actions(false);
    clearNotice.classList.add("d-none");
    try {
      const review = await get("collection-clear/preview", { ...scope(), eligibilityOnly: "1" }, signal);
      if (!signal.aborted) showClearAccess(review);
    } catch (_) {
      // API errors are handled inline (not a second toast), so the operator
      // does not see duplicate "permission denied" notifications.
      if (!signal.aborted) showClearAccess(null);
    }
  };
  function afterChange(action) {
    if (!live()) return;
    records.changed?.();
    // Avoid a collection-wide eligibility count for each individual field edit.
    if (action !== "update") void refreshClearAccess();
    return pager.refresh();
  }
  void refreshClearAccess();

  async function clearCollection(event, clearAll) {
    if (!live() || !has("database.delete")) return;
    clearAll.disabled = true;
    try {
      const review = await get("collection-clear/preview", scope());
      if (!live()) return;
      if (!review.allowed) {
        showClearAccess(review);
        return;
      }
      const message = t("clear_preview")
        .replace("{database}", database)
        .replace("{collection}", collection)
        .replace("{count}", review.count.toLocaleString());
      if (!(await App.confirm(message)) || !live()) return;
      if (!(await App.ensureRecentAuth()) || !live()) return;
      const typed = await App.prompt(t("clear_type_collection").replace("{collection}", collection));
      if (typed !== collection || !live()) return;
      if (!(await App.confirm(t("clear_final_confirm"))) || !live()) return;
      const result = (
        await App.request(endpoint + "collection-clear/execute", {
          method: "POST",
          body: {
            ...scope(),
            confirmCollection: typed,
            expectedCount: review.count,
            receipt: review.receipt,
            cutoff: review.cutoff,
            backup: true
          }
        })
      ).data;
      if (!live()) return;
      App.toast(t("clear_success").replace("{count}", String(result.deletedCount)));
      const download = el("a", t("clear_download_backup"), "btn btn-sm btn-light-primary");
      download.href = endpoint + "collection-clear/backup/" + encodeURIComponent(result.backupId);
      download.download = "collection-clear-" + result.backupId + ".jsonl.gz";
      controls.querySelector("[data-collection-clear-backup]")?.remove();
      download.dataset.collectionClearBackup = "1";
      controls.append(download);
      clearDetail();
      await afterChange("clear");
    } catch (error) {
      if (live())
        App.toast(
          error.status === 409 ? [error.message, t("clear_recheck")].filter(Boolean).join(" ") : error.message,
          true
        );
    } finally {
      clearAll.disabled = false;
    }
  }

  function openDeletedHistory() {
    const context = openDialog(t("recently_deleted"), more.querySelector("button"));
    if (!context) return;
    const { panel, active } = context;
    panel.append(el("p", t("deleted_help"), "text-muted fs-7"));
    const scroll = el("div", "", "overflow-auto");
    scroll.tabIndex = 0;
    scroll.style.maxHeight = "55vh";
    scroll.setAttribute("aria-label", t("recently_deleted"));
    const list = el("div", "", "d-flex flex-column gap-2");
    list.dataset.dbRecoverable = "1";
    scroll.append(list);
    panel.append(scroll);
    const deletedPager = App.ui.remoteTable({
      target: list,
      scrollRoot: scroll,
      mode: "cursor",
      limit: 10,
      isActive: active,
      fetchPage: ({ cursor, limit, signal }) =>
        get("recoverable", { ...scope(), cursor: cursor || "0", limit }, signal),
      append: items => {
        for (const item of items) {
          const line = el("div", "", "d-flex gap-2 flex-wrap justify-content-between border-bottom py-2");
          const label = el("div", "", "text-break");
          label.append(el("code", item.documentId));
          if (item.createdAt) label.append(el("div", App.formatDateTime(item.createdAt), "text-muted fs-8"));
          line.append(label);
          if (has("database.governance.request")) {
            line.append(
              button(App.t("database_governance.request"), "btn-light-primary", () => {
                closeDialog();
                window.dispatchEvent(
                  new CustomEvent("database:restore-request", {
                    detail: { ...scope(), id: item.documentId, backupId: item._id, revision: null }
                  })
                );
              })
            );
          }
          if (has("database.write")) {
            line.append(
              button(t("restore"), "btn-light-warning", () =>
                guarded(
                  "restore",
                  { id: item.documentId, revision: null, backupId: item._id },
                  t("confirm_restore"),
                  active
                )
              )
            );
          }
          list.append(line);
        }
      },
      onEmpty: () => list.append(el("p", t("no_history"), "text-muted")),
      onError: error => {
        if (active()) App.toast(error.message, true);
      }
    });
    context.cleanup = () => deletedPager.destroy();
  }
  const profile = window.renderDatabaseProfile?.({ host: body, database, collection, records, live, el, button });
  add.addEventListener("click", () => openEditor(null, add));
  close.addEventListener("click", clearDetail);
  refresh.addEventListener("click", () => {
    closeDialog();
    clearDetail();
    void pager.reload();
    void refreshClearAccess();
  });
  return () => {
    disposed = true;
    eligibilityController?.abort();
    closeDialog();
    resetDetail();
    // Bootstrap still uses the element in its pending transition callbacks.
    if (drawer && detail.matches(".show, .showing, .hiding")) {
      detail.addEventListener("hidden.bs.offcanvas", () => drawer.dispose(), { once: true });
      drawer.hide();
    } else drawer?.dispose();
    profile?.();
    batches?.destroy();
    pager.destroy();
  };
};
