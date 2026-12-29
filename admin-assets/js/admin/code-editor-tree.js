"use strict";
window.createCodeEditorTree = ctx => {
  const {
    App,
    node,
    button,
    t,
    request,
    mutate,
    perform,
    base,
    alive,
    signal,
    tree,
    open,
    refresh,
    remove,
    rename,
    extract,
    download,
    enter,
    ready,
    notify
  } = ctx;
  const library = node("details", "", "mb-3");
  const records = node("div", "", "overflow-auto border rounded p-2 my-2");
  records.style.maxHeight = "310px";
  library.dataset.editorLibrary = "1";
  library.append(node("summary", t("file_library"), "fw-semibold py-2"), records);
  tree.after(library);
  const fileLinks = new Map();
  let selected;
  function highlight(name) {
    selected?.removeAttribute("aria-current");
    selected = fileLinks.get(name);
    selected?.setAttribute("aria-current", "true");
  }
  let generation = 0,
    recent = [],
    data;
  const menus = new Set();
  const remember = name => {
    recent = [name, ...recent.filter(n => n !== name)].slice(0, 15);
    if (library.open && data) renderLibrary();
  };
  function drawPaths(names, pinned) {
    records.append(node("h5", t(pinned ? "pinned" : "recent"), "fs-7 mt-3"));
    if (!names.length) records.append(node("span", t("empty"), "fs-8 text-muted"));
    for (const name of names) {
      const row = node("div", "", "d-flex align-items-center gap-1 min-w-0");
      const link = button(
        name,
        () => perform(() => open(name)),
        "btn btn-sm btn-link text-break text-start flex-grow-1"
      );
      link.dataset.editorShortcut = name;
      row.append(link);
      if (pinned) row.append(button(t("unpin"), () => perform(() => pin(name, false)), "btn btn-sm btn-light"));
      records.append(row);
    }
  }
  function renderLibrary() {
    records.replaceChildren();
    drawPaths(data.pinned, true);
    drawPaths(recent, false);
    records.append(node("h5", t("trash"), "fs-7 mt-3"), node("p", t("trash_help"), "text-muted fs-8"));
    if (!data.canDelete) records.append(node("p", t("trash_disabled"), "text-warning"));
    if (!data.trash.length) records.append(node("span", t("empty"), "fs-8 text-muted"));
    for (const file of data.trash) {
      const row = node("div", "", "border-bottom py-2 text-break");
      const restore = button(
        t("trash_restore"),
        () =>
          perform(async () => {
            const to = await App.prompt(t("trash_to"), file.path);
            if (!to || !alive() || !ready(to)) return;
            if (await mutate("restoreTrash", { id: file.id, to }, () => ready(to))) {
              await refresh();
              App.toast(t("trash_done", { path: to }));
            }
          }),
        "btn btn-sm btn-light-primary"
      );
      restore.dataset.editorTrash = file.path;
      row.append(
        node("div", file.path),
        node("div", t("trash_until", { time: App.formatDateTime(file.expiresAt), size: file.size }), "fs-8 text-muted"),
        restore
      );
      records.append(row);
    }
  }
  async function showLibrary() {
    const id = ++generation;
    records.replaceChildren();
    const next = await request(base + "/library", { signal });
    if (!alive() || id !== generation || !library.open) return;
    data = next;
    renderLibrary();
  }
  library.addEventListener(
    "toggle",
    () => {
      if (library.open) void showLibrary().catch(notify);
      else {
        generation++;
        records.replaceChildren();
        data = null;
      }
    },
    { signal }
  );
  async function pin(name, pinned) {
    if (!(await mutate("pin", { path: name, pinned })) || !alive()) return;
    if (!library.open) library.open = true;
    else await showLibrary();
    App.toast(t(pinned ? "pin_done" : "unpin_done"));
  }
  function append(host, entries, depth = 0) {
    if (!entries.length) host.append(node("p", t("empty"), "text-muted p-3"));
    for (const entry of entries) {
      const row = node("div", "", "editor-entry d-flex gap-1 align-items-center rounded min-w-0");
      row.style.paddingInlineStart = Math.min(depth, 6) * 9 + "px";
      const link = node("a", entry.name, "text-break flex-grow-1 min-w-0");
      link.href = "#";
      link.dataset.editorPath = entry.path;
      link.title = entry.path;
      const glyph = node("i", "", entry.directory ? "ki-outline ki-folder" : "ki-outline ki-document");
      glyph.setAttribute("aria-hidden", "true");
      link.prepend(glyph);
      if (!entry.directory) {
        fileLinks.set(entry.path, link);
        if (entry.path === ctx.active()?.path) highlight(entry.path);
      }
      link.addEventListener("click", event => {
        event.preventDefault();
        perform(() => (entry.directory ? enter(entry.path) : open(entry.path)));
      });
      let group;
      if (entry.directory) {
        group = node("div");
        group.hidden = true;
        let loaded = false;
        const expand = button(
          "▸",
          () =>
            perform(async () => {
              if (!loaded) {
                const list = await request(base + "?path=" + encodeURIComponent(entry.path), { signal });
                if (!alive() || !tree.contains(group)) return;
                append(group, list.entries, depth + 1);
                loaded = true;
              }
              group.hidden = !group.hidden;
              expand.textContent = group.hidden ? "▸" : "▾";
              expand.setAttribute("aria-expanded", String(!group.hidden));
            }),
          "btn btn-sm btn-light py-1 px-2"
        );
        expand.dataset.editorExpand = entry.path;
        expand.setAttribute("aria-label", t("expand_folder", { path: entry.path }));
        expand.setAttribute("aria-expanded", "false");
        row.append(expand);
      }
      const menu = App.actionMenu([
        ...(!entry.directory ? [{ label: t("pin"), action: () => perform(() => pin(entry.path, true)) }] : []),
        { label: t("rename"), action: () => perform(() => rename(entry)) },
        {
          label: t("copy"),
          action: () =>
            perform(async () => {
              const to = await App.prompt(t("destination"), entry.path + "-copy");
              if (!to || !alive()) return;
              if (await mutate("copy", { path: entry.path, to })) {
                await refresh();
                App.toast(t("saved"));
              }
            })
        },
        ...(!entry.directory ? [{ label: t("download"), action: () => download(entry.path) }] : []),
        ...(!entry.directory && entry.name.toLowerCase().endsWith(".zip")
          ? [{ label: t("extract"), action: () => perform(() => extract(entry)) }]
          : []),
        { divider: true },
        { label: t("delete"), danger: true, action: () => perform(() => remove(entry)) }
      ]);
      const toggle = menu.querySelector('[data-bs-toggle="dropdown"]');
      if (toggle) {
        toggle.title = t("file_actions") + " · " + entry.path;
        toggle.setAttribute("aria-label", toggle.title);
        toggle.classList.add("btn-icon");
        const dots = node("i", "", "ki-outline ki-dots-horizontal");
        dots.setAttribute("aria-hidden", "true");
        toggle.replaceChildren(dots);
      }
      if (toggle && window.bootstrap?.Dropdown) {
        const dropdown = new bootstrap.Dropdown(toggle, {
          boundary: "viewport",
          popperConfig: defaults => ({ ...defaults, strategy: "fixed" })
        });
        row.addEventListener("contextmenu", event => {
          if (event.shiftKey) return;
          event.preventDefault();
          if (toggle.getAttribute("aria-expanded") !== "true") toggle.click();
          menu.querySelector(".dropdown-item")?.focus();
        });
        menus.add(dropdown);
      }
      row.append(link, menu.element || menu);
      host.append(row);
      if (group) host.append(group);
    }
  }
  function cleanup() {
    menus.forEach(menu => menu.dispose());
    menus.clear();
    fileLinks.clear();
    selected = null;
  }
  return {
    remember,
    highlight,
    recent: () => recent,
    resume(names) {
      recent = [...new Set([...recent, ...(names || [])])].slice(0, 15);
    },
    reset() {
      recent = [];
      generation++;
      data = null;
      records.replaceChildren();
      library.open = false;
    },
    render(entries) {
      cleanup();
      tree.replaceChildren();
      append(tree, entries);
      if (library.open) void showLibrary().catch(notify);
    },
    cleanup
  };
};
