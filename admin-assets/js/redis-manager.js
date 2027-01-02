"use strict";
window.mountRedisManager = (host, base) => {
  const { node: n, request, active, tableShell, has, bytes, badge, field } = base;
  const t = (key, vars) => App.t(`redis_manager.${key}`, vars);
  const api = "/api/admin/core/operations/redis-manager";
  const root = n("div", "", "d-flex flex-column gap-5");
  root.dataset.redisManager = "1";
  const heading = n("div", "", "d-flex align-items-center justify-content-between flex-wrap gap-3");
  const nav = n("div", "", "nav nav-tabs nav-line-tabs flex-wrap gap-4");
  const page = n("div", "", "d-flex flex-column gap-4");
  root.append(heading, nav, page);
  host.append(root);
  const controllers = new Set();
  let generation = 0,
    destroyed = false,
    connection = "main",
    profile,
    tab = "keys",
    cleanup = [];
  const alive = () => !destroyed && active() && root.isConnected;
  function dispose() {
    generation++;
    for (const c of controllers) c.abort();
    controllers.clear();
    for (const fn of cleanup.splice(0)) fn();
    App.ui.unmount?.(page);
    page.replaceChildren();
  }
  function error(e) {
    if (alive() && e.name !== "AbortError") App.toast(e.message, true);
  }
  async function fetchData(path, options = {}) {
    const c = new AbortController(),
      version = generation;
    controllers.add(c);
    try {
      if (!alive()) throw new DOMException("", "AbortError");
      const result = await request(path, { ...options, signal: c.signal });
      if (version !== generation || !alive()) throw new DOMException("", "AbortError");
      return result;
    } finally {
      controllers.delete(c);
    }
  }
  const post = (path, body) => fetchData(path, { method: "POST", body });
  const call = (op, data = {}) => post(api + "/" + op, { ...data, connection });
  const row = (...children) => {
    const el = n("div", "", "d-flex align-items-center flex-wrap gap-3");
    el.append(...children);
    return el;
  };
  function box(title) {
    const el = n("section", "", "card card-flush border border-gray-200 p-5 d-flex flex-column gap-4");
    if (title) el.append(n("h3", title, "fs-5 mb-0"));
    return el;
  }
  function input(type = "text", value = "", label = "") {
    const el = n("input", "", "form-control form-control-sm");
    el.type = type;
    el.value = value;
    if (label) {
      el.placeholder = label;
      el.setAttribute("aria-label", label);
    }
    return el;
  }
  function select(items, label) {
    const el = n("select", "", "form-select form-select-sm");
    el.setAttribute("aria-label", label);
    for (const [key, text] of items) el.add(new Option(text, key));
    return el;
  }
  function button(label, action, color = "light-primary", key) {
    const b = n("button", label, "btn btn-sm text-wrap btn-" + color);
    b.type = "button";
    if (key) b.dataset.redisAction = key;
    b.addEventListener("click", async () => {
      if (!alive() || b.disabled) return;
      b.disabled = true;
      try {
        await action();
      } catch (e) {
        error(e);
      } finally {
        b.disabled = false;
      }
    });
    return b;
  }
  const menu = (items, label = t("actions")) =>
    App.actionMenu(
      items.filter(Boolean).map(([text, action, danger]) => ({
        label: text,
        danger,
        action: () => Promise.resolve().then(action).catch(error)
      })),
      { label, fixed: true }
    );
  function table(parent, tableId, labels, items, draw, searchText) {
    const { wrap, body } = tableShell(labels);
    parent.append(wrap);
    const version = generation;
    const pager = App.ui.snapshotTable({
      tableId,
      target: body,
      items,
      searchText,
      isActive: () => alive() && version === generation,
      append: (rows, { target }) =>
        rows.forEach(item => {
          const tr = n("tr");
          for (const child of draw(item)) {
            const cell = n("td", "", "text-break");
            cell.append(child instanceof Node ? child : document.createTextNode(String(child ?? "—")));
            tr.append(cell);
          }
          target.append(tr);
        }),
      onError: error
    });
    cleanup.push(() => pager.destroy());
    return pager;
  }
  function duration(ms) {
    if (ms === -1) return t("forever");
    if (ms < 0) return t("gone");
    if (ms < 1000) return ms + " ms";
    const [unit, size] =
      ms >= 86400000
        ? ["day", 86400000]
        : ms >= 3600000
          ? ["hour", 3600000]
          : ms >= 60000
            ? ["minute", 60000]
            : ["second", 1000];
    return +(ms / size).toFixed(1) + " " + t(unit);
  }
  const hint = text => n("div", text, "fs-7 text-muted text-break");
  const pre = value =>
    n(
      "pre",
      typeof value === "string" ? value : JSON.stringify(value, null, 2),
      "bg-light p-3 text-gray-800 text-break text-wrap overflow-auto mh-300px mb-0"
    );
  let filters = { prefix: "", type: "", ttl: "", min: "", pins: false };
  const pins = () => {
    try {
      const ids = JSON.parse(localStorage.getItem("qit.redis.pins") || "[]");
      return Array.isArray(ids) ? ids : [];
    } catch {
      return [];
    }
  };
  const common = {
    ...base,
    t,
    n,
    box,
    row,
    button,
    input,
    select,
    post,
    call,
    table,
    menu,
    hint,
    pre,
    duration,
    error,
    show,
    dispose: fn => cleanup.push(fn)
  };
  function context() {
    const version = generation;
    return {
      ...common,
      profile,
      connection,
      tab,
      refresh: () => show(tab),
      valid: () => alive() && version === generation
    };
  }
  function openKeys(prefix) {
    filters = { prefix, type: "", ttl: "", min: "", pins: false };
    show("keys");
  }
  function show(id) {
    if (!alive()) return;
    dispose();
    tab = id;
    for (const b of nav.children) {
      b.classList.toggle("active", b.dataset.id === tab);
      b.setAttribute("aria-pressed", String(b.dataset.id === tab));
    }
    const ctx = context();
    const work = id === "keys" ? browse(ctx) : window.redisOperations(page, { ...ctx, openKeys });
    Promise.resolve(work).catch(e => {
      if (ctx.valid())
        page.replaceChildren(
          n("div", e.message, "alert alert-warning"),
          button(t("retry"), () => show(tab))
        );
    });
  }
  async function browse(ctx) {
    const choose = has("redis.inspect"),
      write = choose && has("redis.write"),
      bulk = has("redis.bulk") && choose;
    const header = box(),
      tools = row(),
      layout = n("div", "", "row g-5");
    const left = n("div", "", choose ? "col-12 col-xl-6" : "col-12"),
      right = n("div", "", "col-12 col-xl-6");
    const browser = box(),
      editor = box(),
      results = n("div"),
      totals = hint(""),
      extra = n("div"),
      bulkBar = row();
    const tree = n("details"),
      groups = n("div", "", "d-flex flex-column align-items-start gap-2 mt-3");
    tree.append(n("summary", t("tree"), "fw-semibold"), groups);
    const prefix = input("search", filters.prefix, t("prefix")),
      type = select(
        [["", t("all")], ...["string", "hash", "list", "set", "zset", "stream"].map(k => [k, k])],
        t("type")
      );
    const ttl = select(
      [
        ["", t("all")],
        ["short", t("soon")],
        ["forever", t("forever")]
      ],
      t("ttl")
    );
    const min = input("number", filters.min, t("min"));
    min.min = "0";
    type.value = filters.type;
    ttl.value = filters.ttl;
    const form = n("form", "", "row g-3 align-items-end");
    const search = button(t("search"), () => refresh(), "primary", "search");
    const searchCol = n("div", "", "col-12 col-lg-2");
    searchCol.append(search);
    form.append(
      field(t("prefix"), prefix, "col-12 col-md-6 col-lg-4"),
      field(t("type"), type, "col-6 col-md-3 col-lg-2"),
      field(t("ttl"), ttl, "col-6 col-md-3 col-lg-2"),
      field(t("min"), min, "col-6 col-md-3 col-lg-2"),
      searchCol
    );
    form.addEventListener("submit", e => {
      e.preventDefault();
      search.click();
    });
    header.append(form);
    page.append(header, layout);
    const all = [],
      selected = new Set();
    const detail = window.redisKeyEditor(editor, { ...ctx, refresh: () => show("keys") });
    if (write)
      tools.append(
        button(t("create"), () => detail.create(), "primary", "create"),
        button(t("import"), () => detail.importData())
      );
    const favorite = button(t("pins"), () => {
      filters.pins = !filters.pins;
      render();
    });
    tools.append(favorite);
    const more = button(t("more"), () => load(), "light", "more");
    const options = n("details");
    options.append(n("summary", t("analysis"), "fw-semibold"), extra);
    browser.append(tools, tree, options, totals, bulkBar, results, more);
    left.append(browser);
    layout.append(left);
    if (choose) {
      editor.append(hint(t("choose")));
      right.append(editor);
      layout.append(right);
    }
    const toggle = ref => {
      const ids = new Set(pins());
      if (ids.has(ref)) ids.delete(ref);
      else ids.add(ref);
      localStorage.setItem("qit.redis.pins", JSON.stringify([...ids].slice(-100)));
      render();
    };
    function bulkActions() {
      bulkBar.replaceChildren();
      if (!selected.size) return;
      const keys = [...selected];
      bulkBar.append(
        badge(t("picked", { count: keys.length }), "primary"),
        button(t("export"), () => detail.exportData(keys))
      );
      if (write) bulkBar.append(button(t("ttl"), () => detail.ttlMany(keys)));
      if (has("redis.delete"))
        bulkBar.append(button(t("delete"), () => detail.preview({ action: "delete", keys }), "light-danger"));
      bulkBar.append(
        button(
          t("clear"),
          () => {
            selected.clear();
            render();
          },
          "light"
        )
      );
    }
    const tableId = "admin.redis-inventory";
    const pager = table(
      results,
      tableId,
      [t("key"), t("type"), t("ttl"), t("size")],
      [],
      item => {
        const label = n("div", "", "d-flex flex-column align-items-start gap-1 text-break");
        if (choose && item.key) {
          const open = button(item.label, () => detail.open(item.key), "link", "open");
          open.classList.add("text-start", "text-break", "p-0");
          label.append(open);
        } else label.append(n("span", item.label));
        const line = row();
        if (item.key && item.kind === "data" && item.type !== "stream" && bulk) {
          const cb = input("checkbox");
          cb.className = "form-check-input";
          cb.checked = selected.has(item.key);
          cb.setAttribute("aria-label", t("pick") + " " + item.label);
          cb.onchange = () => {
            if (cb.checked && selected.size >= 25) {
              cb.checked = false;
              App.toast(t("batch_limit"), true);
              return;
            }
            if (cb.checked) selected.add(item.key);
            else selected.delete(item.key);
            bulkActions();
          };
          line.append(cb);
        }
        if (item.key) {
          const pin = button(pins().includes(item.ref) ? "★" : "☆", () => toggle(item.ref), "link");
          pin.setAttribute("aria-label", t("pin") + " " + item.label);
          line.append(pin);
        }
        if (item.kind !== "data") line.append(badge(t(item.kind), item.kind === "protected" ? "warning" : "primary"));
        if (line.childNodes.length) label.append(line);
        return [
          label,
          badge(item.type, "info"),
          duration(item.ttlMs),
          item.memoryBytes === null ? "—" : bytes(item.memoryBytes)
        ];
      },
      item => [item.label, item.key, item.type].join(" ")
    );
    let cursor = null,
      round = 0,
      busy = false;
    function render() {
      const favorites = new Set(pins());
      favorite.setAttribute("aria-pressed", String(filters.pins));
      favorite.classList.toggle("active", filters.pins);
      const filtered = all.filter(
        x =>
          (!filters.pins || favorites.has(x.ref)) &&
          (!filters.min || x.memoryBytes >= Number(filters.min) * 1024) &&
          (!filters.ttl || (filters.ttl === "short" ? x.ttlMs >= 0 && x.ttlMs <= 300000 : x.ttlMs === -1))
      );
      totals.textContent =
        t("sample", { count: all.length, shown: filtered.length }) + " · " + (cursor ? t("partial") : t("complete"));
      pager.setItems(filtered);
      more.hidden = !cursor;
      groups.replaceChildren();
      extra.replaceChildren();
      const sizes = new Map(),
        folders = new Map();
      for (const item of all) {
        if (!item.key) continue;
        const parts = item.key.split(":");
        if (parts.length > 1) {
          const group = parts.slice(0, Math.min(2, parts.length - 1)).join(":") + ":";
          sizes.set(group, (sizes.get(group) || 0) + (item.memoryBytes || 0));
          let parent = folders;
          for (const part of parts.slice(0, -1).slice(0, 6)) {
            if (!parent.has(part)) parent.set(part, new Map());
            parent = parent.get(part);
          }
        }
      }
      function treeLevel(parent, map, path) {
        for (const [part, children] of map) {
          const next = path + part + ":";
          const folder = n("details", "", "ms-3 text-break");
          folder.append(
            n("summary", next, "text-break"),
            button(t("browse"), () => openKeys(next), "link")
          );
          folder.addEventListener("toggle", () => {
            if (folder.open && folder.children.length === 2) treeLevel(folder, children, next);
          });
          parent.append(folder);
        }
      }
      treeLevel(groups, folders, "");
      extra.append(hint(t("approx")), n("h4", t("largest"), "fs-6 mt-4"));
      for (const item of all
        .filter(x => x.memoryBytes !== null)
        .sort((a, b) => b.memoryBytes - a.memoryBytes)
        .slice(0, 10))
        extra.append(n("div", item.label + " · " + bytes(item.memoryBytes), "text-break"));
      extra.append(n("h4", t("groups"), "fs-6 mt-4"));
      for (const [group, size] of [...sizes].sort((a, b) => b[1] - a[1]).slice(0, 15))
        extra.append(n("div", group + " · " + bytes(size), "text-break"));
    }
    async function load() {
      if (busy) return;
      busy = true;
      more.disabled = true;
      search.disabled = true;
      totals.textContent = t("loading");
      const id = ++round;
      try {
        const data = await call("browse", { prefix: filters.prefix, type: filters.type, cursor });
        if (id !== round || !ctx.valid()) return;
        cursor = data.nextCursor;
        all.push(...data.items);
        render();
      } catch (e) {
        if (ctx.valid()) {
          totals.textContent = e.message;
          more.hidden = !cursor;
          error(e);
        }
      } finally {
        busy = false;
        more.disabled = false;
        search.disabled = false;
      }
    }
    function refresh() {
      if (busy) return;
      filters = { prefix: prefix.value, type: type.value, ttl: ttl.value, min: min.value, pins: filters.pins };
      all.length = 0;
      cursor = null;
      selected.clear();
      bulkActions();
      render();
      return load();
    }
    more.hidden = true;
    await load();
  }
  async function start() {
    profile = await fetchData(api);
    if (!profile.connections.length) {
      page.append(n("div", t("offline"), "alert alert-warning"));
      return;
    }
    const connections = select(
      profile.connections.map(id => [id, id]),
      t("connection")
    );
    connections.classList.add("w-auto");
    connection = connections.value;
    heading.append(
      row(
        badge(t("connection"), "primary"),
        profile.connections.length > 1 ? connections : n("span", connection, "fw-bold"),
        hint(t("safe"))
      ),
      button(t("refresh"), () => show(tab))
    );
    connections.onchange = () => {
      connection = connections.value;
      updateTabs();
      filters = { prefix: "", type: "", min: "", ttl: "", pins: false };
      show("keys");
    };
    function updateTabs() {
      for (const b of nav.children)
        b.hidden = connection !== "main" && ["cleanup", "integrations"].includes(b.dataset.id);
    }
    for (const id of [
      "keys",
      "monitor",
      "integrations",
      "journal",
      ...(has("redis.console") ? ["console"] : []),
      ...(profile.admin ? ["cleanup"] : [])
    ]) {
      const b = button(t(id), () => show(id));
      b.className = "nav-link fw-semibold px-2";
      b.dataset.id = id;
      nav.append(b);
    }
    updateTabs();
    show("keys");
  }
  start().catch(e => {
    if (alive())
      page.append(
        n("div", e.message, "alert alert-warning"),
        button(t("retry"), () => start())
      );
  });
  return () => {
    destroyed = true;
    dispose();
    root.remove();
  };
};
