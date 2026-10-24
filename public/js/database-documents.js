"use strict";

window.renderDatabaseDocuments = async (host, database, collection, isAlive, has) => {
  const t = key => App.t(["database_explorer", key].join("."));
  const el = (tag, value = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = value;
    node.className = cls;
    return node;
  };
  const endpoint = "/api/admin/core/database-explorer/";
  const get = async (path, data) => (await App.request(endpoint + path + "?" + new URLSearchParams(data))).data;
  const post = async (action, data) =>
    (await App.request(endpoint + "document/" + action, { method: "POST", body: data })).data;
  const scope = () => ({ database, collection });
  let disposed = false,
    generation = 0,
    cursor = "0",
    next = "0",
    busy = false,
    pending = false;
  let chosen = null,
    mode = "read",
    history = [];
  const live = () => !disposed && isAlive() && host.isConnected;
  const root = el("div", "", "card card-flush border border-gray-200 mt-5");
  root.dataset.dbDocuments = "1";
  const head = el("div", "", "card-header align-items-center flex-wrap gap-3");
  const title = el("h4", t("document_title") + " · " + collection, "card-title fw-bold fs-4 text-break");
  const controls = el("div", "", "d-flex flex-wrap align-items-center gap-2");
  const scopeTag = el("span", has("database.write") ? t("write_mode") : t("read_only"), "badge badge-light-primary");
  const refresh = el("button", t("refresh"), "btn btn-sm btn-light-primary");
  const deletedHistory = el("button", t("recently_deleted"), "btn btn-sm btn-light-warning");
  deletedHistory.hidden = !has("database.write") && !has("database.governance.request");
  const add = el("button", t("create_document"), "btn btn-sm btn-primary");
  add.hidden = !has("database.write");
  controls.append(scopeTag, refresh, deletedHistory, add);
  head.append(title, controls);
  const body = el("div", "", "card-body pt-0");
  const notice = el("p", t("document_warning"), "text-muted fs-8 mb-4");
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
  const detail = el("div", "", "border border-gray-200 rounded p-4 mt-5 d-none");
  const detailHeader = el("div", "", "d-flex justify-content-between align-items-center flex-wrap gap-3 mb-4");
  const detailTitle = el("h5", t("document_detail"), "fw-bold text-break mb-0");
  const close = el("button", t("close"), "btn btn-sm btn-light");
  detailHeader.append(detailTitle, close);
  const previewLabel = el("label", t("preview"), "form-label fw-semibold");
  const preview = el("pre", "", "bg-light rounded p-4 text-gray-800 small overflow-auto");
  preview.style.maxHeight = "320px";
  const form = el("div");
  detail.append(detailHeader, previewLabel, preview, form);
  body.append(notice, wrap, count, detail);
  root.append(head, body);
  host.replaceChildren(root);

  const clearDetail = () => {
    chosen = null;
    mode = "read";
    form.replaceChildren();
    preview.textContent = "";
    detail.classList.add("d-none");
  };
  const textArea = (value = "", rows = 5) => {
    const field = el("textarea", "", "form-control form-control-solid font-monospace");
    field.rows = rows;
    field.spellcheck = false;
    field.value = value;
    return field;
  };
  const field = (label, control) => {
    const box = el("div", "", "mb-4");
    box.append(el("label", label, "form-label fw-semibold"), control);
    return box;
  };
  const guarded = async (action, payload, confirmText) => {
    if (!live() || !has(action === "delete" ? "database.delete" : "database.write")) return;
    if (!(await App.ensureRecentAuth()) || !live()) return;
    if (!(await App.confirm(confirmText)) || !live()) return;
    try {
      await post(action, { ...scope(), ...payload });
      if (!live()) return;
      App.toast(t("saved"));
      clearDetail();
      await load(true);
    } catch (error) {
      if (live()) App.toast(error.message, true);
    }
  };
  const showHistory = async () => {
    if (!chosen || !live()) return;
    try {
      const response = await get("history", { ...scope(), id: chosen.id });
      if (!live()) return;
      history = response.items;
      const section = el("div", "", "mt-5");
      section.append(el("h6", t("history"), "fw-semibold"));
      if (!history.length) section.append(el("div", t("no_history"), "text-muted fs-8"));
      for (const item of history) {
        const line = el(
          "div",
          "",
          "d-flex align-items-center flex-wrap justify-content-between gap-2 py-2 border-bottom"
        );
        line.append(el("span", item.operation + " · " + new Date(item.createdAt).toLocaleString(), "fs-8 text-muted"));
        if (has("database.governance.request") && item.operation !== "create") {
          const requestApproval = el("button", App.t("database_governance.request"), "btn btn-sm btn-light-primary");
          requestApproval.addEventListener("click", () => {
            window.dispatchEvent(
              new CustomEvent("database:restore-request", {
                detail: { ...scope(), id: chosen.id, backupId: item._id, revision: chosen.revision }
              })
            );
          });
          line.append(requestApproval);
        }
        if (has("database.write") && item.operation !== "create") {
          const restore = el("button", t("restore"), "btn btn-sm btn-light-warning");
          restore.addEventListener("click", () =>
            guarded("restore", { id: chosen.id, revision: chosen.revision, backupId: item._id }, t("confirm_restore"))
          );
          line.append(restore);
        }
        section.append(line);
      }
      form.append(section);
    } catch (error) {
      if (live()) App.toast(error.message, true);
    }
  };
  const openDetail = async item => {
    chosen = item;
    mode = "read";
    detail.classList.remove("d-none");
    detailTitle.textContent = t("document_detail") + " · " + item.id;
    preview.textContent = JSON.stringify(item.document, null, 2);
    form.replaceChildren();
    if (!item.editable) form.append(el("p", t("too_large"), "text-warning"));
    if (item.editable && has("database.write")) {
      const patch = textArea('{"name": "new value"}');
      const unset = el("input", "", "form-control form-control-solid");
      unset.type = "text";
      unset.placeholder = t("unset_placeholder");
      const save = el("button", t("save_patch"), "btn btn-sm btn-primary");
      save.addEventListener("click", async () => {
        let set;
        try {
          set = JSON.parse(patch.value);
          if (!set || typeof set !== "object" || Array.isArray(set)) throw new Error(t("invalid_json"));
        } catch {
          App.toast(t("invalid_json"), true);
          return;
        }
        await guarded(
          "update",
          {
            id: item.id,
            revision: item.revision,
            set,
            unset: unset.value
              .split(",")
              .map(x => x.trim())
              .filter(Boolean)
          },
          t("confirm_update")
        );
      });
      form.append(
        el("p", t("patch_help"), "text-muted fs-8"),
        field(t("patch_json"), patch),
        field(t("unset_fields"), unset),
        save
      );
    }
    if (item.editable && has("database.delete")) {
      const remove = el("button", t("delete_document"), "btn btn-sm btn-light-danger ms-2");
      remove.addEventListener("click", async () => {
        if (!live()) return;
        const typed = await App.prompt(t("type_id_confirm"));
        if (typed !== item.id || !live()) return;
        await guarded("delete", { id: item.id, revision: item.revision }, t("confirm_delete"));
      });
      form.append(remove);
    }
    await showHistory();
  };
  const load = async (reset = false) => {
    if (!live()) return;
    if (reset) {
      generation++;
      next = "0";
      cursor = "0";
      rows.replaceChildren();
      count.textContent = "";
    }
    if (busy) {
      if (reset) pending = true;
      return;
    }
    if (!reset && next === null) return;
    busy = true;
    const epoch = generation,
      position = cursor;
    try {
      const result = await get("documents", { ...scope(), cursor: position, limit: "10" });
      if (!live() || epoch !== generation) return;
      for (const item of result.items) {
        const tr = el("tr");
        const id = el("td", "", "fw-semibold text-break");
        const open = el("a", item.id, "text-primary");
        open.href = "#";
        open.addEventListener("click", event => {
          event.preventDefault();
          void openDetail(item);
        });
        id.append(open);
        const summary = JSON.stringify(item.document);
        tr.append(
          id,
          el("td", summary.length > 140 ? summary.slice(0, 140) + "…" : summary, "fs-8 text-muted text-break")
        );
        const actions = el("td");
        const list = [{ label: t("view_document"), action: () => void openDetail(item) }];
        if (item.editable && has("database.write"))
          list.push({ label: t("edit_document"), action: () => void openDetail(item) });
        if (item.editable && has("database.delete"))
          list.push(
            { divider: true },
            {
              label: t("delete_document"),
              danger: true,
              action: () => void openDetail(item)
            }
          );
        actions.append(App.actionMenu(list, { label: t("actions") }));
        tr.append(actions);
        rows.append(tr);
      }
      next = result.nextCursor;
      if (next !== null) cursor = next;
      count.textContent = t("showing") + " " + rows.children.length + (next === null ? "" : " +");
      if (!rows.children.length) count.textContent = t("empty");
    } catch (error) {
      if (live() && epoch === generation) App.toast(error.message, true);
      throw error;
    } finally {
      busy = false;
      if (pending && live()) {
        pending = false;
        void load(true).catch(() => {});
      }
    }
  };
  deletedHistory.addEventListener("click", async () => {
    clearDetail();
    detailTitle.textContent = t("recently_deleted");
    preview.textContent = t("deleted_help");
    detail.classList.remove("d-none");
    const list = el("div", "", "d-flex flex-column gap-2");
    const more = el("button", t("load_more"), "btn btn-sm btn-light-primary mt-3");
    let offset = "0",
      loading = false;
    const loadDeleted = async () => {
      if (!live() || loading || offset === null) return;
      loading = true;
      more.disabled = true;
      try {
        const response = await get("recoverable", { ...scope(), cursor: offset, limit: "10" });
        if (!live()) return;
        for (const item of response.items) {
          const line = el("div", "", "d-flex gap-2 flex-wrap justify-content-between border-bottom py-2");
          line.append(el("code", item.documentId, "text-break"));
          if (has("database.governance.request")) {
            const requestApproval = el("button", App.t("database_governance.request"), "btn btn-sm btn-light-primary");
            requestApproval.addEventListener("click", () => {
              window.dispatchEvent(
                new CustomEvent("database:restore-request", {
                  detail: { ...scope(), id: item.documentId, backupId: item._id, revision: null }
                })
              );
            });
            line.append(requestApproval);
          }
          if (has("database.write")) {
            const restore = el("button", t("restore"), "btn btn-sm btn-light-warning");
            restore.addEventListener("click", () =>
              guarded("restore", { id: item.documentId, revision: null, backupId: item._id }, t("confirm_restore"))
            );
            line.append(restore);
          }
          list.append(line);
        }
        offset = response.nextCursor;
        if (!list.children.length) list.append(el("p", t("no_history"), "text-muted"));
        more.hidden = offset === null;
      } catch (error) {
        if (live()) App.toast(error.message, true);
      } finally {
        loading = false;
        more.disabled = false;
      }
    };
    more.addEventListener("click", () => void loadDeleted());
    form.append(list, more);
    await loadDeleted();
  });
  add.addEventListener("click", () => {
    clearDetail();
    mode = "create";
    detail.classList.remove("d-none");
    detailTitle.textContent = t("create_document");
    preview.textContent = t("create_help");
    const editor = textArea('{\n  "name": "example"\n}', 8);
    const create = el("button", t("create_document"), "btn btn-sm btn-primary");
    create.addEventListener("click", async () => {
      let document;
      try {
        document = JSON.parse(editor.value);
        if (!document || typeof document !== "object" || Array.isArray(document)) throw new Error();
      } catch {
        App.toast(t("invalid_json"), true);
        return;
      }
      await guarded("create", { document }, t("confirm_create"));
    });
    form.append(field(t("create_json"), editor), create);
  });
  close.addEventListener("click", clearDetail);
  refresh.addEventListener("click", () => {
    clearDetail();
    void load(true).catch(() => {});
  });
  const infinite = App.infiniteTable({
    target: rows,
    threshold: 0.8,
    hasMore: () => next !== null && live(),
    loadMore: () => load()
  });
  try {
    await load(true);
  } catch {
    /* Toast + explicit Refresh. */
  }
  return () => {
    disposed = true;
    generation++;
    infinite.destroy();
  };
};
