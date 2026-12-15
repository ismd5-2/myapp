"use strict";

window.DatabaseQueryLibrary = ({ database, collection, has, el, btn, active, read, use, request, base, notify }) => {
  const tr = (key, vars) => App.t(["database_library", key].join("."), vars);
  const box = el("details", "", "my-4 border rounded p-4");
  box.dataset.dbLibrary = "";
  const types = el("select", "", "form-select form-select-sm form-select-solid w-auto mw-100");
  types.dataset.uiNative = "";
  types.setAttribute("aria-label", tr("library"));
  for (const name of ["all", "favorites", "mine", "shared", "history"]) types.add(new Option(tr(name), name));
  const list = el("div", "", "mt-2");
  const more = btn(App.t("database_explorer.load_more"), "btn-light");
  const save = btn(tr("save"), "btn-light-primary");
  save.dataset.dbSaveQuery = "";
  const refresh = btn(App.t("database_explorer.refresh"), "btn-light");
  const controls = el("div", "", "d-flex flex-wrap align-items-center gap-2 mt-3");
  controls.append(types, refresh, save);
  box.append(
    el("summary", tr("library"), "cursor-pointer text-primary fw-semibold"),
    controls,
    el("p", tr("privacy"), "text-muted fs-8 mt-3"),
    list,
    more
  );
  let cursor,
    controller,
    busy = false;
  const live = () => active() && box.isConnected;
  async function get(path, params) {
    controller?.abort();
    const next = (controller = new AbortController());
    try {
      const result = await App.request(
        base + "library" + path + "?" + new URLSearchParams({ database, collection, ...params }),
        { signal: next.signal }
      );
      if (live() && !next.signal.aborted) return result.data;
    } catch (error) {
      if (live() && !next.signal.aborted) notify(error);
    }
  }
  async function open(row) {
    const value = await get("/open", { id: row.id });
    if (value) {
      use(value);
      box.open = false;
    }
  }
  async function apply(action, row) {
    if (busy || !live()) return;
    busy = true;
    try {
      const body = row ? { id: row.id } : read();
      if (["save", "copy", "rename"].includes(action)) {
        const name = await App.prompt(tr("name"), row?.name || "");
        if (!name?.trim() || !live()) return;
        body.name = name.trim();
      }
      if (action === "favorite") body.favorite = !row.favorite;
      if (action === "share") body.shared = !row.shared;
      if (
        ["share", "delete"].includes(action) &&
        !(await App.confirm(
          tr(action === "delete" ? "delete_confirm" : row.shared ? "private_confirm" : "share_confirm")
        ))
      )
        return;
      if (!live() || !(await App.ensureRecentAuth()) || !live()) return;
      await request("library/" + action, body);
      if (!live()) return;
      App.toast(tr("saved"));
      if (action === "save" || action === "copy") types.value = "mine";
      await reload();
    } catch (error) {
      if (live()) notify(error);
    } finally {
      busy = false;
    }
  }
  function entry(row) {
    const history = row.kind === "history";
    const line = el("div", "", "d-flex gap-3 align-items-center justify-content-between py-2 border-bottom");
    line.dataset.dbTemplate = row.id;
    const link = btn(
      (row.favorite ? "★ " : "") + (row.name || new Date(row.updatedAt).toLocaleString()),
      "btn-link text-start text-break text-wrap p-0"
    );
    link.onclick = () => open(row);
    const info = el("div", "", "min-w-0");
    info.append(link, el("div", tr(history ? "history" : row.shared ? "shared" : "personal"), "fs-8 text-muted"));
    const action = (name, label = name) => ({ label: tr(label), action: () => apply(name, row) });
    const menu = [{ label: tr("open"), action: () => open(row) }, action("copy")];
    if (!history) {
      menu.push(action("favorite", row.favorite ? "unfavorite" : "favorite"));
      if (row.mine) {
        menu.push(action("rename"));
        if (has("database.query.share") || row.shared) menu.push(action("share", row.shared ? "unshare" : "share"));
      }
    }
    if (row.mine) menu.push({ divider: true }, { ...action("delete"), danger: true });
    line.append(info, App.actionMenu(menu, { label: App.t("database_explorer.actions"), fixed: true }));
    return line;
  }
  async function reload(append = false) {
    more.hidden = true;
    if (!append) list.replaceChildren();
    const data = await get("", { kind: types.value, ...(append ? { before: cursor } : {}) });
    if (!data) return;
    cursor = data.nextCursor;
    for (const item of data.items) list.append(entry(item));
    if (!list.childElementCount) list.append(el("p", tr("empty"), "text-muted fs-7"));
    more.hidden = !cursor;
  }
  box.ontoggle = () => {
    if (box.open) void reload();
    else controller?.abort();
  };
  refresh.onclick = types.onchange = () => reload();
  more.onclick = () => reload(true);
  save.onclick = () => apply("save");
  return { box, destroy: () => controller?.abort() };
};

window.downloadDatabaseQuery = async ({ query, request, active, notify, button }) => {
  if (!query || button.disabled) return;
  button.disabled = true;
  try {
    if (!(await App.ensureRecentAuth()) || !active()) return;
    const result = await request("export", query);
    if (!active()) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(result.items)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "query-" + Date.now() + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    App.toast(App.t("database_library.downloaded", { count: result.items.length }));
  } catch (error) {
    if (active()) notify(error);
  } finally {
    button.disabled = false;
  }
};
