"use strict";
window.databaseJobControls = ({
  box,
  host,
  scope,
  kind,
  el,
  button,
  has,
  live,
  summary,
  render,
  can = () => true,
  onUpdated
}) => {
  const t = (key, args) => App.t(["database_batches", key].join("."), args);
  const base = "/api/admin/core/database-explorer/";
  const commands = el("div", "", "d-flex align-items-center flex-wrap gap-2 mt-4");
  const selector = el("select", "", "form-select form-select-sm form-select-solid mw-100");
  selector.dataset.uiNative = "";
  selector.dataset.dbJobList = "";
  selector.style.width = "min(100%,28rem)";
  selector.setAttribute("aria-label", t("jobs"));
  const refresh = button(t("refresh"), "btn-light", () => sync());
  const older = button(t("older"), "btn-light", () => list(cursor));
  const detail = el("div", "", "mt-4");
  const note = el("span", "", "text-muted fs-8 text-break");
  note.setAttribute("role", "status");
  older.hidden = true;
  commands.append(selector, refresh, older, note);
  host.append(commands, detail);
  let busy = false,
    shown = "",
    snapshot = null,
    cursor = null,
    disposed = false,
    timer;
  let itemsRequest, detailRequest;
  const active = () => !disposed && live();
  const ready = () => active() && box.open;
  function failure(error) {
    if (error.name !== "AbortError" && active()) {
      note.textContent = error.message;
      App.toast(error.message, true);
    }
  }
  const get = async (path, data, signal) =>
    (await App.request(base + path + "?" + new URLSearchParams(data), { signal })).data;
  function label(job) {
    return (
      summary(job) +
      " · " +
      t("status_" + job.status) +
      " · " +
      new Date(job.createdAt).toLocaleString() +
      " · " +
      job.id.slice(-6)
    );
  }
  function remember(job) {
    let item = Array.from(selector.options).find(option => option.value === job.id);
    if (!item) {
      item = new Option("", job.id);
      selector.add(item, 1);
    }
    item.textContent = label(job);
    selector.value = job.id;
  }
  function clean() {
    snapshot?.destroy?.();
    snapshot = null;
    detail.replaceChildren();
  }
  async function list(before = "") {
    if (!ready()) return;
    itemsRequest?.abort();
    const { signal } = (itemsRequest = new AbortController());
    try {
      const data = await get("jobs", { kind, ...scope, ...(before ? { before } : {}) }, signal);
      if (signal.aborted || !ready()) return;
      if (!before) {
        const previous = Array.from(selector.options).find(option => option.value === shown);
        selector.replaceChildren(new Option(t(data.items.length ? "jobs" : "empty"), ""));
        if (shown && previous && !data.items.some(job => job.id === shown)) selector.add(previous);
      }
      for (const item of data.items)
        if (!Array.from(selector.options).some(option => option.value === item.id))
          selector.add(new Option(label(item), item.id));
      cursor = data.nextCursor;
      older.hidden = !cursor;
      selector.value = shown;
    } catch (error) {
      failure(error);
    }
  }
  function show(job) {
    if (!active()) return;
    clean();
    note.textContent = "";
    shown = job.id;
    remember(job);
    detail.dataset.dbJobStatus = job.status;
    const bar = el("div", "", "d-flex align-items-center flex-wrap gap-3 mb-2");
    const tag = el("span", t("status_" + job.status), "badge badge-light-primary");
    const name = el("strong", summary(job), "text-break");
    bar.append(name, tag);
    detail.append(
      bar,
      el(
        "div",
        t("identifier") + " " + job.id + " · " + t("valid") + " " + new Date(job.validUntil).toLocaleString(),
        "fs-8 text-muted text-break"
      )
    );
    const line = el(
      "div",
      job.counting
        ? t("counting", { done: job.processed, skipped: job.skipped })
        : t("counts", { all: job.total, done: job.applied, skipped: job.skipped, waiting: job.total - job.processed }),
      "fw-semibold fs-7 mt-3"
    );
    line.setAttribute("role", "status");
    detail.append(line);
    const meter = el("progress", "", "w-100 my-2");
    meter.max = Math.max(1, job.total);
    if (!job.counting) meter.value = job.processed;
    meter.setAttribute("aria-label", t("progress"));
    detail.append(meter);
    if (job.review) detail.append(el("p", t(job.approved ? "approved" : "review"), "fs-8 text-muted mb-2"));
    if (job.error) detail.append(el("p", t("error_" + job.error), "text-danger fs-7"));
    if (job.command) detail.append(el("p", t("stopping"), "fs-7 text-warning"));
    const actions = el("div", "", "d-flex align-items-center flex-wrap gap-2 mb-3");
    detail.append(actions);
    const action = (key, cls) => {
      const btn = button(t(key), cls, () =>
        submit(
          "jobs/" + key,
          { id: job.id, digest: job.digest },
          t(key) + " · " + scope.database + " / " + scope.collection + " · " + summary(job) + " · " + job.id
        )
      );
      btn.dataset.dbJobAction = key;
      actions.append(btn);
    };
    const valid = new Date(job.validUntil) > new Date();
    if (!job.owner && job.status === "pending" && valid && has("database.governance.approve")) {
      action("approve", "btn-light-success");
      action("reject", "btn-light-danger");
    }
    if (job.owner && !job.command) {
      const allowed = can(job) && (!job.review || has("database.governance.execute"));
      if (valid && allowed && job.eligible !== 0 && ["preview", "approved"].includes(job.status))
        action("execute", "btn-primary");
      if (valid && allowed && ["failed", "paused"].includes(job.status)) action("resume", "btn-primary");
      if (allowed && ["queued", "running"].includes(job.status)) action("pause", "btn-light-warning");
      if (can(job) && ["preview", "pending", "approved", "queued", "running", "paused", "failed"].includes(job.status))
        action("cancel", "btn-light-danger");
    }
    snapshot = render(job, detail, actions);
    onUpdated?.(job);
  }
  async function open(id) {
    detailRequest?.abort();
    if (id !== shown) {
      clean();
      shown = id;
      delete detail.dataset.dbJobStatus;
    }
    if (!id || !ready() || busy) return;
    const { signal } = (detailRequest = new AbortController());
    try {
      const job = await get("jobs/detail", { id }, signal);
      if (!signal.aborted && ready() && !busy && id === shown) show(job);
    } catch (error) {
      if (!signal.aborted) {
        clean();
        failure(error);
      }
    }
  }
  function sync() {
    if (!ready() || busy) return;
    note.textContent = "";
    void list();
    if (shown) void open(shown);
  }
  async function submit(path, body, confirm) {
    if (busy || !active()) return;
    busy = true;
    selector.disabled = true;
    try {
      if (!(await App.ensureRecentAuth()) || !active()) return;
      if (confirm && (!(await App.confirm(confirm)) || !active())) return;
      note.textContent = t("working");
      detailRequest?.abort();
      itemsRequest?.abort();
      const job = (await App.request(base + path, { method: "POST", body })).data;
      if (!active()) return;
      box.open = true;
      show(job);
      void list();
      if (["running", "queued"].includes(job.status)) changed({ kind });
      return job;
    } catch (error) {
      failure(error);
    } finally {
      busy = false;
      selector.disabled = false;
    }
  }
  function changed(event) {
    if (!ready() || event?.kind !== kind || timer) return;
    timer = setTimeout(() => {
      timer = null;
      sync();
    }, 400);
  }
  function toggle() {
    if (box.open) sync();
    else {
      itemsRequest?.abort();
      detailRequest?.abort();
      clean();
    }
  }
  selector.onchange = () => open(selector.value);
  box.addEventListener("toggle", toggle);
  App.socket?.on("database:job", changed);
  App.socket?.on("database:review", changed);
  App.socket?.on("connect", sync);
  if (box.open) sync();
  return {
    submit,
    show,
    sync,
    destroy() {
      disposed = true;
      clearTimeout(timer);
      box.removeEventListener("toggle", toggle);
      itemsRequest?.abort();
      detailRequest?.abort();
      App.socket?.off("database:job", changed);
      App.socket?.off("database:review", changed);
      App.socket?.off("connect", sync);
      clean();
    }
  };
};

window.renderDatabaseBatches = ({ host, before, scope, el, button, live, has, clearDetail, reload }) => {
  const t = (key, args) => App.t(["database_batches", key].join("."), args);
  const kind = "database.documents.batch";
  const write = has("database.write");
  const request = has("database.governance.request");
  const box = el("details", "", "mb-4 border border-gray-200 rounded p-4");
  box.dataset.dbBatches = "";
  const badge = el("span", "", "badge badge-light-primary ms-2");
  const heading = el("summary", t("title"), "fw-semibold cursor-pointer text-primary");
  heading.append(badge);
  const body = el("div", "", "mt-3");
  box.append(heading, body);
  const mount = () => {
    if (write || has("database.governance.approve")) host.insertBefore(box, before);
  };
  const selected = new Map();
  const all = button(t("all"), "btn-light", () =>
    host.querySelectorAll("[data-db-mark]:not(:checked)").forEach(input => {
      if (selected.size < 500) input.click();
    })
  );
  const reset = button(t("clear"), "btn-light", clear);
  const create = button(t("preview"), "btn-light-primary", preview);
  create.dataset.dbBatchPreview = "";
  all.dataset.dbMarkPage = "";
  function count() {
    badge.textContent = t("selected", { count: selected.size });
    create.disabled = !selected.size;
    reset.disabled = !selected.size;
  }
  function clear() {
    selected.clear();
    for (const input of host.querySelectorAll("[data-db-mark]")) input.checked = false;
    count();
  }
  function select(item) {
    const input = el("input", "", "form-check-input me-2 mb-2 cursor-pointer");
    input.type = "checkbox";
    input.dataset.dbMark = "";
    input.checked = selected.has(item.id);
    input.setAttribute("aria-label", t("select") + " " + item.id);
    input.onchange = () => {
      if (input.checked) {
        if (selected.size >= 500) {
          input.checked = false;
          App.toast(t("limit"), true);
          return;
        }
        selected.set(item.id, { id: item.id, revision: item.revision });
      } else selected.delete(item.id);
      count();
    };
    return input;
  }
  const fields = el("div", "", "d-flex flex-wrap align-items-end gap-3 mt-3");
  const input = (key, values) => {
    const label = el("label", "", "d-flex flex-column mw-100 gap-1 fs-7 fw-semibold");
    const control = el(
      values ? "select" : "input",
      "",
      values ? "form-select form-select-sm form-select-solid" : "form-control form-control-sm form-control-solid"
    );
    control.dataset.dbBatchInput = key;
    if (values) {
      control.dataset.uiNative = "";
      for (const value of values) control.add(new Option(t(value), value));
    } else control.maxLength = key === "value" ? 2000 : 50;
    label.append(el("span", t(key)), control);
    fields.append(label);
    return control;
  };
  const op = input("operation", ["add", "set", ...(request ? ["rename", "unset"] : [])]);
  const field = input("field");
  const to = input("to");
  const type = input("type", ["string", "number", "boolean", "date", "long", "decimal", "objectId", "null"]);
  const value = input("value");
  function visibility() {
    const simple = op.value === "add" || op.value === "set";
    to.parentElement.classList.toggle("d-none", op.value !== "rename");
    type.parentElement.classList.toggle("d-none", !simple);
    value.parentElement.classList.toggle("d-none", !simple || type.value === "null");
  }
  op.onchange = visibility;
  type.onchange = visibility;
  visibility();
  count();
  if (write) {
    const tools = el("div", "", "d-flex flex-wrap align-items-center gap-2");
    tools.append(all, reset);
    fields.append(create);
    body.append(el("p", t("note"), "text-muted fs-8"), tools, fields);
  }
  function parse() {
    const text = value.value;
    switch (type.value) {
      case "date":
        return { $date: new Date(text).toISOString() };
      case "long":
        return { $numberLong: text };
      case "decimal":
        return { $numberDecimal: text };
      case "objectId":
        return { $oid: text };
      case "null":
        return null;
      case "boolean":
        if (["true", "false"].includes(text)) return text === "true";
        break;
      case "number":
        if (text.trim() && Number.isFinite(Number(text))) return Number(text);
        break;
      default:
        return text;
    }
    throw Error(t("invalid"));
  }
  async function propose(data) {
    const plan = await controls.submit(
      "batch/preview",
      { ...scope, ...data },
      t("propose") + " · " + scope.collection + " · " + t(data.op)
    );
    if (plan) {
      clearDetail();
      if (data.op !== "restore" && data.op !== "rollback") clear();
      box.scrollIntoView({ block: "nearest" });
    }
  }
  function preview() {
    try {
      const change = { op: op.value, field: field.value.trim(), items: [...selected.values()] };
      if (op.value === "rename") change.to = to.value.trim();
      if (["set", "add"].includes(op.value)) change.value = parse();
      return propose(change);
    } catch {
      App.toast(t("invalid"), true);
    }
  }
  const refreshed = new Set();
  function render(job, panel, actions) {
    if (
      write &&
      request &&
      job.owner &&
      job.applied &&
      ["completed", "partial", "cancelled", "failed", "paused"].includes(job.status)
    ) {
      const undo = button(t("rollback"), "btn-light-warning", () => propose({ op: "rollback", sourceId: job.id }));
      undo.dataset.dbUndo = "";
      actions.append(undo);
    }
    panel.append(
      el("p", t("eligible", { count: job.eligible, excluded: job.total - job.eligible }), "fs-8 text-muted")
    );
    const wrap = el("div", "", "table-responsive");
    const grid = el("table", "", "table table-row-dashed align-middle gy-3 fs-7");
    grid.dataset.dbBatchRows = "";
    const row = grid.createTHead().insertRow();
    for (const key of ["id", "before", "after", "result"]) row.append(el("th", t(key), "text-nowrap text-muted"));
    const target = grid.createTBody();
    wrap.append(grid);
    panel.append(wrap);
    const content = values =>
      Object.entries(values || {})
        .map(([name, value]) => name + " = " + value)
        .join("\n") || "—";
    const table = App.ui.snapshotTable({
      tableId: "admin.database-batch",
      target,
      items: job.rows,
      isActive: () => live() && grid.isConnected,
      searchText: item => [item.id, content(item.before), content(item.after), t("row_" + item.state)].join(" "),
      append(items, { target }) {
        for (const item of items) {
          const row = target.insertRow();
          row.append(
            el("td", item.id, "text-break"),
            el("td", content(item.before), "font-monospace text-break"),
            el("td", content(item.after), "font-monospace text-break"),
            el("td", t("row_" + item.state), "text-nowrap")
          );
        }
      },
      onError: error => {
        if (live()) App.toast(error.message, true);
      }
    });
    void table.ready.catch(() => {});
    return table;
  }
  const controls = window.databaseJobControls({
    box,
    host: body,
    scope,
    kind,
    el,
    button,
    live,
    has,
    render,
    summary: job => [t(job.op), job.field, job.to].filter(Boolean).join(" · "),
    can: job => write && (!job.review || request),
    onUpdated(job) {
      if (
        job.owner &&
        job.applied &&
        ["completed", "partial", "cancelled"].includes(job.status) &&
        !refreshed.has(job.id)
      ) {
        refreshed.add(job.id);
        void reload();
      }
    }
  });
  function compare(line, current, snapshot, history, signal) {
    const compare = button(t("compare"), "btn-light", () => {
      pane.classList.toggle("d-none");
      if (!pane.classList.contains("d-none")) void load();
    });
    compare.dataset.dbCompare = "";
    const pane = el("div", "", "w-100 d-none");
    const other = el("select", "", "form-select form-select-sm form-select-solid mw-100");
    other.dataset.uiNative = "";
    other.setAttribute("aria-label", t("versus"));
    other.add(new Option(t("current"), ""));
    for (const item of history)
      if (item._id !== snapshot._id && item.operation !== "create")
        other.add(new Option(new Date(item.createdAt).toLocaleString() + " · " + item._id.slice(-6), item._id));
    const list = el("div", "", "my-3");
    pane.append(other, list);
    line.append(compare, pane);
    let version = 0;
    async function load() {
      const epoch = ++version;
      list.replaceChildren(el("p", t("working")));
      try {
        const params = { ...scope, id: current.id, left: snapshot._id, right: other.value };
        const data = (
          await App.request("/api/admin/core/database-explorer/batch/diff?" + new URLSearchParams(params), { signal })
        ).data;
        if (!live() || signal.aborted || version !== epoch) return;
        list.replaceChildren();
        const restore = button(t("restore"), "btn-light-primary", () =>
          propose({
            op: "restore",
            items: [{ id: current.id, revision: current.revision, backupId: snapshot._id }],
            fields: [...names]
          })
        );
        restore.disabled = true;
        const names = new Set();
        const allowed = write && request && !other.value && current.editable;
        for (const field of data.fields) {
          const label = el("label", "", "d-flex gap-3 align-items-center mb-2 fs-7 text-break");
          const check = el("input", "", "form-check-input flex-shrink-0");
          check.type = "checkbox";
          check.onchange = () => {
            if (check.checked && names.size === 20) {
              check.checked = false;
              App.toast(t("max_fields"), true);
              return;
            }
            if (check.checked) names.add(field.name);
            else names.delete(field.name);
            restore.disabled = !names.size;
          };
          if (allowed) label.append(check);
          label.append(el("span", field.name + " · " + (field.left ?? "—") + " → " + (field.right ?? "—")));
          list.append(label);
        }
        if (!data.fields.length) list.append(el("p", t("identical"), "text-muted fs-8"));
        if (data.truncated) list.append(el("p", t("truncated"), "text-warning fs-8"));
        if (allowed && data.fields.length) list.append(restore);
      } catch (error) {
        if (live() && !signal.aborted && epoch === version) list.textContent = error.message;
      }
    }
    other.onchange = load;
  }
  return { mount, select: write ? select : null, compare, destroy: controls.destroy };
};
