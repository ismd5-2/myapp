"use strict";
window.redisKeyEditor = (host, ctx) => {
  const { t, n, call, has, fmt, hint, pre, button, row, input, select, menu, badge, field, valid, post, refresh } = ctx;
  let generation = 0;
  function replace(...children) {
    if (!valid()) return;
    generation++;
    host.replaceChildren(...children);
    host.scrollIntoView({ block: "nearest" });
  }
  const title = label => n("h3", label, "fs-5 fw-bold text-break mb-0");
  function expiry(value) {
    return value === -1 ? t("forever") : value > 0 ? fmt(value) : "—";
  }
  function ttlControl(defaultValue = "keep") {
    const units = select(
      ["keep", "persist", "second", "minute", "hour", "day", "until"].map(key => [key, t(key)]),
      t("ttl")
    );
    units.value = defaultValue;
    const amount = input("number", 1, t("duration"));
    amount.min = "1";
    amount.step = "1";
    const date = input("datetime-local", "", "");
    date.setAttribute("aria-label", t("until"));
    const change = () => {
      date.hidden = units.value !== "until";
      amount.hidden = ["keep", "persist", "until"].includes(units.value);
    };
    change();
    units.onchange = change;
    const area = n("div", "", "d-flex flex-column gap-2");
    area.append(n("label", t("ttl"), "form-label mb-0"), units, amount, date);
    return {
      area,
      read() {
        if (units.value === "until") {
          const native = document.createElement("input");
          native.type = "datetime-local";
          native.value = date.value;
          if (!native.value || !Number.isFinite(Date.parse(native.value)) || Date.parse(native.value) <= Date.now())
            throw new Error(t("invalid_ttl"));
          return { at: Date.parse(native.value) };
        }
        if (amount.hidden) return units.value;
        if (!Number.isSafeInteger(amount.valueAsNumber) || amount.valueAsNumber < 1) throw new Error(t("invalid_ttl"));
        return {
          ms: amount.valueAsNumber * { second: 1000, minute: 60000, hour: 3600000, day: 86400000 }[units.value]
        };
      }
    };
  }
  function showTTL(ttl) {
    if (typeof ttl === "string") return t(ttl);
    return ttl.at ? fmt(ttl.at) : ctx.duration(ttl.ms);
  }
  async function preview(body) {
    const version = generation;
    const plan = await call("preview", body);
    if (!valid() || version !== generation) return;
    const previous = [...host.childNodes],
      panel = n("div", "", "d-flex flex-column gap-3");
    panel.dataset.redisPreview = plan.id;
    panel.append(
      title(t("preview")),
      hint(t("preview_note", { count: plan.items.length, connection: ctx.connection }))
    );
    for (const item of plan.items) {
      panel.append(
        row(
          badge(t(item.action), ["invalidate", "delete", "reset"].includes(item.action) ? "danger" : "warning"),
          n("span", item.key + (item.to ? " → " + item.to : ""), "text-break fw-semibold")
        )
      );
      if (item.action !== "delete" && item.action !== "invalidate" && item.action !== "reset")
        panel.append(hint(t("ttl") + " · " + expiry(item.expiry) + " → " + showTTL(item.ttl)));
      if (item.oldValue !== undefined)
        panel.append(n("div", t("before"), "text-danger fw-semibold"), pre(item.oldValue));
      if (item.newValue !== undefined)
        panel.append(n("div", t("after"), "text-success fw-semibold"), pre(item.newValue));
    }
    let consumed = false;
    const apply = button(
      t("apply"),
      async () => {
        if (consumed || !panel.isConnected) return;
        consumed = true;
        try {
          const result = await call("apply", { id: plan.id });
          if (!valid() || !panel.isConnected) return;
          const failed = result.results.filter(r => r.outcome !== "applied");
          if (!failed.length) {
            App.toast(t("saved"));
            refresh();
            return;
          }
          replace(
            title(t("partial_write")),
            pre(result.results.map(r => r.key + " · " + t(r.outcome)).join("\n")),
            button(t("refresh"), refresh)
          );
        } catch (e) {
          if (valid() && panel.isConnected)
            replace(n("div", e.message, "alert alert-warning"), hint(t("recheck")), button(t("refresh"), refresh));
        }
      },
      "primary",
      "apply"
    );
    panel.append(
      row(
        button(
          t("back"),
          () => {
            if (!consumed) replace(...previous);
          },
          "light"
        ),
        apply
      )
    );
    replace(panel);
  }
  function text(value, label, lines = 1) {
    const el = n("textarea", "", "form-control form-control-sm font-monospace");
    el.value = value;
    el.rows = lines;
    el.setAttribute("aria-label", label);
    el.placeholder = label;
    el.spellcheck = false;
    return el;
  }
  function valueForm(type, value, writable) {
    const el = n("div", "", "d-flex flex-column gap-3");
    if (type === "string") {
      const area = text(value ?? "", t("value"), 7);
      area.readOnly = !writable;
      const format = select(
        [
          ["text", t("text")],
          ["json", "JSON"]
        ],
        t("format")
      );
      const parse = () => {
        try {
          return JSON.parse(area.value);
        } catch {
          throw new Error(t("invalid_json"));
        }
      };
      const pretty = button(
        t("pretty"),
        () => {
          area.value = JSON.stringify(parse(), null, 2);
          format.value = "json";
        },
        "light"
      );
      el.append(row(format, pretty), area);
      return {
        el,
        read() {
          if (format.value === "json") parse();
          return area.value;
        }
      };
    }
    const pairs = type === "hash" || type === "zset";
    const rows = n("div", "", "d-flex flex-column gap-3");
    const values = [];
    function render() {
      rows.replaceChildren();
      values.forEach((entry, index) => {
        const group = n("div", "", "border rounded p-3 d-flex gap-2 flex-column");
        const label = n("span", "#" + (index + 1), "fw-semibold text-muted");
        const actions = row(label);
        if (writable) {
          const move = by => {
            values.splice(index, 1);
            values.splice(index + by, 0, entry);
            render();
          };
          if (type === "list" && index) actions.append(button(t("up"), () => move(-1), "link"));
          if (type === "list" && index < values.length - 1) actions.append(button(t("down"), () => move(1), "link"));
          actions.append(
            button(
              t("remove"),
              () => {
                values.splice(index, 1);
                render();
              },
              "link text-danger"
            )
          );
        }
        const controls = n("div", "", "row g-2");
        for (const control of entry)
          controls.append(field(control.getAttribute("aria-label"), control, pairs ? "col-12 col-md-6" : "col-12"));
        group.append(actions, controls);
        rows.append(group);
      });
    }
    function add(v) {
      const first = text(
        (pairs ? v?.[0] : v) ?? "",
        t(type === "hash" ? "field" : type === "list" ? "value" : "member")
      );
      const entry = [first];
      if (pairs)
        entry.push(type === "hash" ? text(v?.[1] ?? "", t("value")) : input("number", v?.[1] ?? 0, t("score")));
      for (const control of entry) control.readOnly = !writable;
      values.push(entry);
    }
    if (value) value.forEach(add);
    else add();
    render();
    el.append(hint(t(type + "_hint")), rows);
    if (writable)
      el.append(
        button(t("add"), () => {
          if (values.length >= 200) throw new Error(t("too_large"));
          add();
          render();
        })
      );
    return {
      el,
      read() {
        if (!values.length) throw new Error(t("empty_collection"));
        return values.map(([a, b]) => {
          if (!pairs) return a.value;
          if (type === "zset" && !Number.isFinite(b.valueAsNumber)) throw new Error(t("invalid_score"));
          return [a.value, type === "zset" ? b.valueAsNumber : b.value];
        });
      }
    };
  }
  async function exportData(keys) {
    const data = await call("export", { keys });
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
    const link = n("a");
    link.href = url;
    link.download = "redis-" + ctx.connection + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function importData() {
    const file = input("file");
    file.accept = ".json,application/json";
    replace(
      title(t("import")),
      hint(t("import_note")),
      file,
      button(
        t("preview"),
        async () => {
          const source = file.files[0];
          if (!source || source.size > 85000) throw new Error(t("import_note"));
          let data;
          try {
            data = JSON.parse(await source.text());
          } catch {
            throw new Error(t("invalid_json"));
          }
          if (!Array.isArray(data.items)) throw new Error(t("import_note"));
          if (file.isConnected) await preview({ action: "import", items: data.items });
        },
        "primary"
      )
    );
  }
  function create() {
    const key = input("text", ctx.profile.prefix + ":data:", t("key"));
    const type = select(
      ["string", "hash", "list", "set", "zset"].map(v => [v, v]),
      t("type")
    );
    const ttl = ttlControl("hour"),
      body = n("div");
    let value;
    type.onchange = () => {
      value = valueForm(type.value, null, true);
      body.replaceChildren(value.el);
    };
    type.onchange();
    replace(
      title(t("create")),
      field(t("key"), key, "w-100"),
      field(t("type"), type, "w-100"),
      body,
      ttl.area,
      button(
        t("preview"),
        () => preview({ action: "create", key: key.value, type: type.value, value: value.read(), ttl: ttl.read() }),
        "primary",
        "preview"
      )
    );
  }
  function ttlMany(keys) {
    const ttl = ttlControl("hour");
    replace(
      title(t("picked", { count: keys.length })),
      ttl.area,
      button(t("preview"), () => preview({ action: "ttl", keys, ttl: ttl.read() }), "primary")
    );
  }
  async function open(key, options = {}) {
    replace(hint(t("loading")));
    const version = generation;
    let state;
    try {
      state = await call("detail", { key, ...options });
    } catch (e) {
      if (valid() && version === generation)
        replace(
          n("div", e.message, "alert alert-warning"),
          button(t("retry"), () => open(key))
        );
      return;
    }
    if (!valid() || generation !== version) return;
    const { kind, type, stamp, value } = state;
    const head = row(badge(type, "info"), title(key));
    const summary = hint(t("expiry") + " · " + expiry(state.expiry));
    const plan = (action, extra = {}) => preview({ key, stamp, action, ...extra });
    if (kind === "cache") {
      const controls = row();
      if (has("cache.write") && has("redis.delete"))
        controls.append(button(t("invalidate"), () => plan("invalidate"), "light-danger"));
      if (has("cache.write"))
        controls.append(
          button(t("rebuild"), async () => {
            const path = "/api/admin/core/cache/rebuild",
              namespace = state.namespace;
            const result = await post(path + "/preview", { namespace });
            if (
              !valid() ||
              !controls.isConnected ||
              !(await App.confirm(t("rebuild_confirm", { namespace, node: result.node }))) ||
              !valid() ||
              !controls.isConnected
            )
              return;
            const done = await post(path, {
              namespace,
              planId: result.id,
              revision: result.revision,
              background: result.background
            });
            replace(title(t("rebuild")), pre(done.result || done), button(t("refresh"), refresh));
          })
        );
      replace(
        head,
        summary,
        hint(t("cache_note")),
        badge(state.namespace + " / " + state.id, "primary"),
        controls,
        title(t("source")),
        pre(value.source),
        title(t("local")),
        pre(value.local),
        title(t("shared")),
        pre(value.cached)
      );
      return;
    }
    if (kind === "limit") {
      replace(head, summary, title(t("counter") + " · " + value), hint(t("limit_note")));
      if (has("redis.delete") && has("security.write"))
        host.append(button(t("reset"), () => plan("reset"), "light-danger"));
      return;
    }
    if (type === "stream") {
      const groups = select(
        [
          ["", t("groups_stream")],
          ...value.groups.map(g => [g.name, g.name + " · " + g.consumers + " / " + g.pending])
        ],
        t("groups_stream")
      );
      groups.value = options.group || "";
      groups.onchange = () => open(key, { group: groups.value });
      replace(head, summary, hint(t("stream_note")), groups);
      if (options.group) host.append(title(t("pending")), pre(value.pending));
      host.append(title(t("events")), pre(value.events));
      if (state.next) host.append(button(t("more"), () => open(key, { cursor: state.next, group: groups.value })));
      if (options.cursor) host.append(button(t("first"), () => open(key)));
      return;
    }
    const writable = has("redis.write"),
      form = valueForm(type, value, writable),
      ttl = ttlControl();
    const actions = row();
    if (writable)
      actions.append(
        button(t("preview"), () => plan("edit", { type, value: form.read(), ttl: ttl.read() }), "primary", "preview")
      );
    const target = action => {
      const to = input("text", key, t("destination"));
      const previous = [...host.childNodes];
      replace(
        head.cloneNode(true),
        title(t(action)),
        field(t("destination"), to, "w-100"),
        row(
          button(t("back"), () => replace(...previous)),
          button(t("preview"), () => plan(action, { to: to.value }), "primary")
        )
      );
    };
    actions.append(
      menu([
        writable && [t("copy"), () => target("copy")],
        writable && has("redis.delete") && [t("rename"), () => target("rename")],
        writable && [
          t("backup"),
          async () => {
            await call("backup", { key, stamp });
            App.toast(t("backup_done"));
          }
        ],
        [t("export"), () => exportData([key])],
        has("redis.delete") && [t("delete"), () => plan("delete"), true]
      ])
    );
    replace(head, summary, form.el, ...(writable ? [ttl.area] : []), actions);
  }
  return { create, open, preview, ttlMany, exportData, importData };
};
