"use strict";
(() => {
  const devices = ["mobile", "tablet", "desktop"];
  const group = item => item && (item.kind === "grid" || item.kind === "flex");
  const ruleAt = (item, device) =>
    Object.assign({}, ...devices.slice(0, devices.indexOf(device) + 1).map(k => item.responsive[k]));
  function requireMove(value) {
    if (!value) throw new Error("builder_invalid");
  }
  function inspect(builder) {
    const map = new Map();
    function walk(list, parent, depth, locked) {
      requireMove(depth <= 24);
      for (const item of list) {
        requireMove(map.size < 2000 && !map.has(item.id));
        const entry = { item, list, parent, depth, locked: !!(locked || item.locked || item.link) };
        map.set(item.id, entry);
        if (item.children.length) walk(item.children, entry, depth + 1, entry.locked);
      }
    }
    walk(builder.roots, null, 1, false);
    return map;
  }
  const components = () =>
    typeof module === "object" && module.exports
      ? require("./studio-blocks").components
      : window.StudioBlocks.components;
  function apply(current, op) {
    const copy = structuredClone(current);
    const map = inspect(copy),
      entry = map.get(op.id),
      item = entry?.item;
    requireMove(current.state === "active" && (!op.id || entry));
    if (op.action === "detach") {
      requireMove(item?.link && !entry.parent?.locked);
      delete item.link;
    } else if (op.action === "lock") {
      requireMove(item && !item.link && !entry.parent?.locked);
      item.locked = !item.locked;
    } else if (op.action === "add") {
      requireMove(!entry?.locked);
      (group(item) ? item.children : copy.roots).push(op.item);
    } else {
      requireMove(item && !entry.locked);
      if (op.action === "style") components().style(item, op.source);
      else if (op.action === "move") {
        const target = map.get(op.target);
        requireMove(target && target !== entry && ["before", "after", "inside"].includes(op.where));
        const inside = op.where === "inside",
          parent = inside ? target : target.parent;
        requireMove(!parent?.locked && (!inside || group(target.item)));
        for (let p = parent; p; p = p.parent) requireMove(p !== entry);
        entry.list.splice(entry.list.indexOf(item), 1);
        if (inside) target.item.children.push(item);
        else target.list.splice(target.list.indexOf(target.item) + (op.where === "after" ? 1 : 0), 0, item);
      } else if (op.action === "remove") {
        entry.list.splice(entry.list.indexOf(item), 1);
      } else if (op.action === "edit") {
        if (op.key === "name") item.name = op.value;
        else if (op.key === "tone") {
          if (op.value) item.props.tone = op.value;
          else delete item.props.tone;
        } else {
          requireMove(!group(item) && item.kind === op.key);
          item.props[op.key] = op.value;
        }
      } else if (op.action === "rule") {
        requireMove(devices.includes(op.device) && ["columns", "hidden", "gap", "direction"].includes(op.key));
        const rule = (item.responsive[op.device] ||= {});
        if (op.value === undefined) delete rule[op.key];
        else rule[op.key] = op.value;
        if (!Object.keys(rule).length) delete item.responsive[op.device];
      } else requireMove(false);
    }
    inspect(copy);
    return copy;
  }
  if (typeof module === "object" && module.exports) {
    module.exports = { apply, inspect, ruleAt };
    return;
  }

  function mount({ box, read, write, canWrite, preview, memo, library }) {
    const t = key => App.t(["studio_pro", "builder_" + key].join(".")),
      tree = window.StudioBlocks.tree;
    const el = (tag, cls = "", label = "") => {
      const node = document.createElement(tag);
      node.className = cls;
      node.textContent = label;
      return node;
    };
    const button = (key, fn, disabled = false, style = "light-primary") => {
      const b = el("button", "btn btn-sm btn-" + style, t(key));
      b.type = "button";
      b.dataset.builderCommand = key;
      b.disabled = disabled;
      b.onclick = fn;
      return b;
    };
    const bar = el("div", "d-flex align-items-center flex-wrap gap-2 mb-3");
    const add = el("div", "d-flex flex-wrap gap-2 mb-3");
    const canvas = el("div", "studio-structure-canvas border rounded p-2");
    canvas.dataset.builderCanvas = "1";
    const layers = el("details", "border rounded p-3 mb-3");
    const list = el("div", "studio-structure-layers mt-2");
    layers.append(el("summary", "fw-bold", t("layers")), list);
    const props = el("div", "card card-bordered p-4 mt-3");
    const status = el("p", "text-muted fs-7 my-2", t("help"));
    status.setAttribute("role", "status");
    box.dataset.studioBuilder = "1";
    box.append(bar, add, layers, canvas, status, props);
    const shelf = el("details", "card card-bordered p-3 mb-3");
    const actions = el("div", "d-flex gap-2 flex-wrap mt-2"),
      catalog = el("div", "d-flex flex-wrap gap-2 mt-3");
    const chooser = el("select", "form-select form-select-sm mw-100");
    let records = [];
    const ct = key => App.t(["studio_pro", "component_" + key].join("."));
    const action = (key, fn, disabled = false) => {
      const btn = el("button", "btn btn-sm btn-light-primary");
      btn.type = "button";
      btn.disabled = disabled;
      btn.onclick = () => library.run(fn);
      btn.textContent = ct(key);
      btn.dataset.component = key;
      return btn;
    };
    const selected = () => entryFor(active);
    const load = async () => {
      const rows = await library.request("/components");
      if (!box.isConnected) return;
      records = rows;
      chooser.replaceChildren(new Option(ct("pick"), ""));
      for (const record of records)
        chooser.add(new Option(record.name + " · v" + record.version, record.id + "." + record.version));
      chooser.value = library.cache.version || "";
      refreshComponents();
    };
    function refreshComponents() {
      if (!library || !canWrite) return;
      const clipboard = library.cache.clipboard;
      const entry = selected(),
        item = entry?.item;
      const row = records.find(x => x.id + "." + x.version === chooser.value);
      const latest = row && records.find(x => x.id === row.id);
      const fetchBlock = () => library.request("/components/" + row.id + "/" + row.version);
      const paste = (record, linked = false) => {
        if (!box.isConnected) return;
        const block = window.StudioBlocks.components.instantiate(record, linked);
        commit({ action: "add", item: block, id: group(item) && !entry.locked ? item.id : null });
      };
      const copy = () => window.StudioBlocks.components.instantiate({ block: item });
      const save = async (revise = false) => {
        const name = revise ? row.name : (await App.prompt(ct("name"), title(item)))?.trim();
        if (!name || !box.isConnected) return;
        if (revise && !(await App.confirm(ct("confirm_revision") + " " + name + " · v" + (latest.version + 1)))) return;
        const result = await library.request("/components", {
          ...(revise ? { id: row.id, version: latest.version } : { name }),
          block: copy()
        });
        if (!box.isConnected) return;
        library.cache.version = result.id + "." + result.version;
        await load();
        App.toast(ct("saved"));
      };
      actions.replaceChildren(
        action(
          "copy",
          () => {
            library.cache.clipboard = copy();
            refreshComponents();
            App.toast(ct("copied"));
          },
          !item
        ),
        action("paste", () => paste({ block: clipboard }), !clipboard),
        action(
          "style",
          () => commit({ action: "style", id: active, source: clipboard }),
          !item || !clipboard || entry?.locked
        ),
        action("save", () => save(), !item)
      );
      if (item?.link)
        actions.append(action("detach", () => commit({ action: "detach", id: active }), !!entry.parent?.locked));
      catalog.replaceChildren(chooser, action("reload", load));
      if (row)
        catalog.append(
          action("insert", async () => paste(await fetchBlock())),
          action("link", async () => paste(await fetchBlock(), true)),
          action("revise", () => save(true), !item || row.version !== latest.version),
          action("apply", async () => library.apply(await fetchBlock())),
          action(
            "archive",
            async () => {
              if (window.StudioBlocks.components.affected(library.project(), row.id, true).length)
                throw new Error(ct("used"));
              if (!(await App.confirm(ct("archive_ask") + " " + row.name))) return;
              await library.request("/components", { id: row.id, version: latest.version, archive: true });
              library.cache.version = "";
              await load();
            },
            row.version !== latest.version
          )
        );
    }
    if (library && canWrite) {
      chooser.setAttribute("aria-label", ct("pick"));
      chooser.dataset.componentPicker = "1";
      chooser.onchange = () => {
        library.cache.version = chooser.value;
        refreshComponents();
      };
      shelf.dataset.components = "1";
      shelf.append(el("summary", "fw-bold", ct("title")), actions, catalog);
      shelf.ontoggle = () => {
        if (shelf.open) library.run(load);
      };
      layers.before(shelf);
    }
    const limits = new Map(),
      closed = new Set(),
      batch = 32;
    let active = memo.id,
      device = memo.device || "mobile",
      origin = null;
    const current = () => read()?.builder;
    const title = item => item.name || t(item.kind);
    const feedback = key => {
      status.textContent = t(key);
    };
    const entryFor = id => inspect(current()).get(id);
    function reveal(entry) {
      for (let e = entry; e; e = e.parent) {
        const key = e.parent?.item.id;
        closed.delete(key);
        const start = e.list.indexOf(e.item) + 1;
        limits.set(key, Math.max(limits.get(key) || batch, Math.ceil(start / batch) * batch));
      }
    }
    const focusActive = () =>
      Array.from(canvas.querySelectorAll("[data-builder-select]"))
        .find(b => b.dataset.builderSelect === active)
        ?.focus({ preventScroll: true });
    function commit(op, continuous = false) {
      if (!canWrite || !box.isConnected) return false;
      try {
        const next = apply(current(), op);
        const html = tree.render(next);
        if (new Blob([html]).size > 16 * 1024 ** 2) {
          feedback("size");
          return false;
        }
        write(next, html, continuous);
        if (op.item) active = op.item.id;
        else if (op.id) active = op.id;
        origin = null;
        if (op.action === "move" || op.action === "add") reveal(entryFor(active));
        paint(continuous);
        feedback("updated");
        return true;
      } catch {
        feedback("invalid");
        return false;
      }
    }
    function select(id, focus = false) {
      active = id;
      reveal(entryFor(id));
      paint();
      if (focus) {
        focusActive();
        canvas.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest", behavior: "instant" });
      }
    }
    const move = (id, target, where) => commit({ action: "move", id, target, where });
    function shortcut(event, id) {
      if (!canWrite || !event.altKey || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key))
        return;
      event.preventDefault();
      event.stopPropagation();
      const { item, list, parent } = entryFor(id),
        index = list.indexOf(item);
      const destination = {
        ArrowUp: [list[index - 1], "before"],
        ArrowDown: [list[index + 1], "after"],
        ArrowRight: [list[index - 1], "inside"],
        ArrowLeft: [parent?.item, "after"]
      }[event.key];
      if (destination[0] && move(id, destination[0].id, destination[1])) focusActive();
      else feedback("invalid");
    }
    function dragHandle(id, locked) {
      const handle = button("drag", null, locked, "light");
      handle.textContent = "⠿";
      handle.title = t("drag");
      handle.setAttribute("aria-label", t("drag"));
      handle.dataset.builderDrag = id;
      handle.onpointerdown = e => {
        if (!e.isPrimary || e.button !== 0 || handle.disabled) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        let over = null,
          where;
        const reset = () => {
          if (over) delete over.dataset.drop;
          over = null;
          handle.onpointerup = handle.onpointermove = handle.onlostpointercapture = handle.onpointercancel = null;
        };
        const track = event => {
          if (over) delete over.dataset.drop;
          over = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-builder-row]");
          if (!over || !canvas.contains(over) || id === over.dataset.builderRow) {
            over = null;
            return;
          }
          const rect = over.getBoundingClientRect(),
            pos = (event.clientY - rect.top) / rect.height;
          where =
            over.dataset.container === "true" && pos > 0.24 && pos < 0.76 ? "inside" : pos < 0.5 ? "before" : "after";
          over.dataset.drop = where;
          const bounds = canvas.getBoundingClientRect();
          if (event.clientY < bounds.top + 16) canvas.scrollTop -= 14;
          else if (event.clientY > bounds.bottom - 16) canvas.scrollTop += 14;
        };
        handle.onpointermove = track;
        handle.onpointercancel = handle.onlostpointercapture = reset;
        handle.onpointerup = event => {
          track(event);
          const target = over?.dataset.builderRow;
          reset();
          if (target) move(id, target, where);
          else select(id);
        };
      };
      return handle;
    }
    function draw(items, host, owner, depth, hiddenParent, map) {
      const limit = limits.get(owner) || batch;
      for (const item of items.slice(0, limit)) {
        const id = item.id,
          branch = group(item),
          locked = map.get(id).locked,
          collapsed = closed.has(id) || (depth >= 3 && !limits.has(id));
        const label = (locked ? "🔒 " : "") + title(item) + (branch ? " (" + item.children.length + ")" : "");
        const layer = button("choose", () => select(id, true), false, id === active ? "primary" : "light");
        layer.textContent = label;
        layer.style.marginInlineStart = Math.min(depth, 8) * 0.7 + "rem";
        layer.dataset.builderLayer = id;
        layer.setAttribute("aria-pressed", String(id === active));
        const lane = el("div", "d-flex align-items-center gap-1");
        layer.classList.add("flex-grow-1");
        lane.append(layer);
        list.append(lane);
        const card = el(
          "section",
          "studio-structure-block rounded border p-2" + (id === active ? " border-primary" : "")
        );
        const row = el("div", "d-flex align-items-center gap-1");
        row.dataset.builderRow = id;
        row.dataset.container = String(branch);
        const rule = ruleAt(item, device),
          hidden = hiddenParent || rule.hidden;
        if (hidden) {
          row.classList.add("opacity-50");
          row.title = t("hidden");
        }
        const choose = button("choose", () => select(id, true), false, id === active ? "primary" : "light");
        choose.textContent = label;
        choose.dataset.builderSelect = id;
        choose.setAttribute("aria-pressed", String(id === active));
        choose.classList.add("flex-grow-1", "text-truncate", "text-start");
        choose.onkeydown = e => shortcut(e, id);
        if (canWrite) row.append(dragHandle(id, locked));
        row.append(choose);
        card.append(row);
        if (branch) {
          const expand = button(
            collapsed ? "expand" : "collapse",
            () => {
              if (collapsed) {
                closed.delete(id);
                limits.set(id, limits.get(id) || batch);
              } else closed.add(id);
              paint();
            },
            false,
            "light"
          );
          expand.dataset.builderExpand = id;
          expand.textContent = collapsed ? "+" : "−";
          expand.setAttribute("aria-expanded", String(!collapsed));
          expand.setAttribute("aria-label", t(collapsed ? "expand" : "collapse"));
          row.append(expand);
          const fold = expand.cloneNode(true);
          delete fold.dataset.builderExpand;
          fold.dataset.builderFold = id;
          fold.onclick = expand.onclick;
          lane.append(fold);
          if (!collapsed) {
            const children = el("div", "studio-structure-children mt-2");
            children.style.gap = (rule.gap ?? 2) * 0.25 + "rem";
            children.style.display = item.kind;
            if (item.kind === "grid")
              children.style.gridTemplateColumns = "repeat(" + (rule.columns || 1) + ",minmax(8rem,1fr))";
            else {
              children.style.flexDirection = rule.direction || "row";
              children.style.flexWrap = "wrap";
            }
            card.append(children);
            draw(item.children, children, id, depth + 1, hidden, map);
          }
        } else {
          const sample = (item.props[item.kind] || "").slice(0, 180);
          const summary = el("div", "studio-structure-caption fs-7 text-muted mt-2", sample);
          card.append(summary);
        }
        host.append(card);
      }
      if (items.length > limit) {
        const more = () => {
          limits.set(owner, limit + batch);
          paint();
        };
        for (const parent of [host, list]) {
          const b = button("more", more);
          b.dataset.builderMore = owner || "";
          b.textContent += " · " + (items.length - limit);
          parent.append(b);
        }
      }
    }

    function properties(entry) {
      props.replaceChildren();
      props.hidden = !entry;
      if (!entry) return;
      const { item, locked, parent } = entry,
        id = item.id,
        branch = group(item);
      const disabled = !canWrite || locked;
      if (item.link) props.append(el("p", "text-primary fs-7", ct("pinned") + " · v" + item.link.version));
      const actions = el("div", "d-flex flex-wrap gap-2 mb-3");
      if (canWrite) {
        actions.append(
          button(item.locked ? "unlock" : "lock", () => commit({ action: "lock", id }), !!parent?.locked || !!item.link)
        );
        if (!origin)
          actions.append(
            button(
              "move",
              () => {
                origin = id;
                paint();
                feedback("target");
              },
              locked
            )
          );
        else {
          for (const where of ["before", "after", "inside"])
            if (where !== "inside" || branch)
              actions.append(
                button(
                  where,
                  () => move(origin, id, where),
                  origin === id || (where === "inside" ? locked : !!parent?.locked)
                )
              );
          actions.append(
            button("cancel", () => {
              origin = null;
              paint();
              feedback("help");
            })
          );
        }
        actions.append(
          button(
            "remove",
            async () => {
              if ((await App.confirm(t("remove_ask"))) && box.isConnected && id === active)
                commit({ action: "remove", id });
            },
            locked,
            "light-danger"
          )
        );
      }
      props.append(el("h4", "fs-6", t("properties") + " · " + t(item.kind)), actions);
      function field(key, control) {
        const label = el("label", "d-flex flex-column gap-1 mb-3 min-w-0", t(key));
        control.dataset.builderField = key;
        control.disabled = disabled;
        label.append(control);
        props.append(label);
      }
      for (const key of branch ? ["name"] : ["name", item.kind]) {
        const name = key === "name";
        const input = el(name ? "input" : "textarea", "form-control form-control-sm");
        input.value = name ? item.name || "" : item.props[key];
        if (name) input.maxLength = 100;
        else input.rows = 4;
        input.oninput = () => {
          if (!commit({ id, action: "edit", key, value: input.value }, true))
            input.value = name ? entryFor(id).item.name || "" : entryFor(id).item.props[key];
        };
        field(key, input);
      }
      const choice = (key, options, initial, fn) => {
        const select = el("select", "form-select form-select-sm");
        select.add(new Option(t(key === "tone" ? "plain" : "inherit"), ""));
        for (const value of options)
          select.add(new Option(typeof value === "number" ? String(value) : t(value), String(value)));
        select.value = String(initial ?? "");
        select.onchange = () => fn(select.value);
        field(key, select);
      };
      choice("tone", ["primary", "success"], item.props.tone, value =>
        commit({ action: "edit", id, key: "tone", value })
      );
      props.append(el("h5", "fs-7 mt-2", t("device") + " · " + t(device)));
      const rule = item.responsive[device] || {};
      const set = (key, value) => commit({ action: "rule", id, device, key, value });
      choice("visibility", ["shown", "hidden"], rule.hidden === undefined ? "" : rule.hidden ? "hidden" : "shown", v =>
        set("hidden", v ? v === "hidden" : undefined)
      );
      if (branch) {
        const count = (key, start, length) =>
          choice(
            key,
            Array.from({ length }, (_, i) => i + start),
            rule[key],
            v => set(key, v === "" ? undefined : Number(v))
          );
        if (item.kind === "grid") count("columns", 1, 12);
        else choice("direction", ["row", "column"], rule.direction, v => set("direction", v || undefined));
        count("gap", 0, 11);
      }
    }
    function paint(continuous = false) {
      const data = current(),
        map = inspect(data),
        entry = map.get(active);
      if (active && !entry) active = null;
      if (origin && !map.has(origin)) origin = null;
      memo.id = active;
      memo.device = device;
      if (!continuous) {
        bar.replaceChildren();
        add.replaceChildren();
        for (const key of devices) {
          const b = button(
            key,
            () => {
              device = key;
              paint();
            },
            false,
            key === device ? "primary" : "light"
          );
          b.setAttribute("aria-pressed", String(key === device));
          bar.append(b);
        }
        bar.append(button("preview", preview));
        if (canWrite) {
          add.append(
            button(
              "root",
              () => {
                active = null;
                paint();
              },
              false,
              active ? "light" : "primary"
            )
          );
          const parent = group(entry?.item) ? entry : null;
          for (const kind of ["grid", "flex", "text", "html"])
            add.append(
              button(
                "add_" + kind,
                () => {
                  const item = tree.node(
                    kind,
                    crypto.randomUUID(),
                    group({ kind }) ? {} : { [kind]: kind === "text" ? t("text") : "<p>{{siteName}}</p>" }
                  );
                  commit({ action: "add", item, id: parent?.item.id });
                },
                !!parent?.locked
              )
            );
        }
        properties(entry);
        refreshComponents();
      }
      const scroll = canvas.scrollTop,
        offset = list.scrollTop;
      list.replaceChildren();
      canvas.replaceChildren();
      draw(data.roots, canvas, null, 0, false, map);
      canvas.scrollTop = scroll;
      list.scrollTop = offset;
      if (!data.roots.length) canvas.append(el("div", "text-muted p-4", t("empty")));
    }
    if (active && entryFor(active)) reveal(entryFor(active));
    paint();
  }
  window.StudioBuilder = { mount };
})();
