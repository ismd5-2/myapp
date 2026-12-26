"use strict";
window.renderEgress = (host, active, tableShell) => {
  const t = (key, vars) => App.t("egress." + key, vars);
  const el = (tag, text = "", cls = "") => {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = text;
    return node;
  };
  const box = cls => el("div", "", cls);
  const date = value => (value ? App.formatDateTime(new Date(value).toISOString()) : "—");
  const size = value =>
    value < 1024
      ? value + " B"
      : value < 1048576
        ? (value / 1024).toFixed(1) + " KiB"
        : (value / 1048576).toFixed(2) + " MiB";
  const row = "d-flex flex-wrap align-items-center gap-3";
  const panel = box("d-flex flex-column gap-5 min-w-0");
  const nav = el("nav", "", "nav nav-tabs nav-line-tabs flex-wrap mb-5");
  nav.setAttribute("aria-label", t("title"));
  const tabs = ["overview", "profiles", "groups", "rules", "events"];
  const actions = box(row + " mb-5 justify-content-between");
  const stamp = el("span", "", "text-gray-600 fs-7");
  const controller = new AbortController();
  const alive = () => active() && !controller.signal.aborted;
  let tab = "overview",
    state,
    editing = false,
    busy = false,
    again = false,
    timer,
    chart,
    pager;
  const error = err => {
    if (alive()) App.toast(err.message || t("unavailable"), true);
  };
  function button(key, fn, kind = "light-primary") {
    const b = el("button", t(key), "btn btn-sm btn-" + kind + " text-wrap");
    b.type = "button";
    b.onclick = fn;
    b.dataset.egress = key;
    return b;
  }
  function select(items, selected, multiple = false) {
    const field = el("select", "", "form-select form-select-solid");
    field.multiple = multiple;
    field.dataset.control = "select2";
    for (const [key, label] of items) {
      const on = multiple ? selected.includes(key) : key === selected;
      field.append(new Option(label, key, on, on));
    }
    return field;
  }
  function input(value = "", type = "text") {
    const control = el("input", "", "form-control form-control-solid");
    control.type = type;
    control.value = value;
    control.autocomplete = type === "password" ? "new-password" : "off";
    return control;
  }
  function field(grid, key, control, width = "col-md-6") {
    const wrap = el("label", "", "d-flex flex-column gap-2 fw-semibold min-w-0 " + width);
    wrap.append(el("span", t(key), "fs-7 text-gray-700"), control);
    grid.append(wrap);
    return control;
  }
  function card(title, desc) {
    const block = box("card card-flush border border-gray-200 min-w-0");
    const body = box("card-body p-4 p-md-7 min-w-0");
    body.append(el("h3", t(title), "fs-4 fw-bold text-gray-900 mb-2 text-break"));
    if (desc) body.append(el("p", t(desc), "text-gray-600 fs-7 mb-5 text-break"));
    block.append(body);
    panel.append(block);
    return body;
  }
  function status(p) {
    const h = state.health[p.id];
    const [key, cls] = !p.enabled
      ? ["disabled", "secondary"]
      : !h
        ? ["pending", "warning"]
        : h.ok
          ? ["online", "success"]
          : ["offline", "danger"];
    return el("span", t(key), "badge badge-light-" + cls);
  }
  function targetName(id) {
    return id === "direct"
      ? t("direct")
      : [...state.profiles, ...state.groups].find(p => p.id === id)?.name || t("removed");
  }
  function scopeName(scope) {
    return scope.startsWith("addon:") ? t("addon") + " · " + scope.slice(6) : t(scope);
  }
  function table(parent, kind, labels, items, render) {
    const shell = tableShell(labels.map(k => t(k)));
    parent.append(shell.wrap);
    pager = App.ui.snapshotTable({
      tableId: "admin.egress-" + kind,
      target: shell.body,
      items,
      isActive: () => alive() && shell.body.isConnected,
      searchText: item =>
        [
          item.name,
          item.type,
          item.ip,
          state.health[item.id]?.ip,
          item.host,
          item.scope,
          item.code,
          item.id && targetName(item.id),
          item.strategy
        ]
          .filter(Boolean)
          .join(" "),
      emptyLabel: t("empty"),
      onError: error,
      append: (rows, { target }) => {
        for (const item of rows) {
          const tr = el("tr");
          for (const value of render(item)) {
            const td = el("td", "", "text-break");
            if (value instanceof Node) td.append(value);
            else td.textContent = value ?? "—";
            tr.append(td);
          }
          target.append(tr);
        }
      }
    });
  }
  function clear() {
    pager?.destroy();
    pager = null;
    chart?.destroy();
    chart = null;
    App.ui.unmount(panel);
    panel.replaceChildren();
  }
  async function api(path = "", body) {
    return (
      await App.request("/api/admin/egress" + path, {
        signal: controller.signal,
        ...(body ? { method: "POST", body } : {})
      })
    ).data;
  }
  async function load() {
    if (!alive() || editing) return;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    refresh.disabled = true;
    try {
      const response = await api();
      if (!alive() || editing) return;
      state = response;
      stamp.textContent = t("updated") + " · " + date(Date.now());
      paint();
    } catch (e) {
      if (!state && alive()) {
        clear();
        card("unavailable", "retryHint").append(button("refresh", load));
      }
      error(e);
    } finally {
      busy = false;
      refresh.disabled = false;
      if (again) {
        again = false;
        schedule();
      }
    }
  }
  async function mutate(action, values, path = "") {
    if (busy || !alive()) return;
    busy = true;
    refresh.disabled = true;
    try {
      const result = await api(path, { action, row: values, revision: state.revision });
      if (!alive()) return;
      if (path && !result.ok) App.toast(App.t(result.code), true);
      else App.toast(path ? t("tested") + " · " + result.ip + " · " + result.ms + " ms" : t("saved"));
      editing = false;
      again = true;
    } catch (e) {
      error(e);
    } finally {
      busy = false;
      refresh.disabled = false;
      if (again && !editing) {
        again = false;
        await load();
      }
    }
  }
  function remove(item) {
    return async () => {
      if (await App.confirm(t("confirmDelete", { name: item.name }))) await mutate("delete", { id: item.id });
    };
  }
  function overview() {
    const events = state.events;
    const total = key => events.reduce((sum, event) => sum + (event[key] || 0), 0);
    const online = state.profiles.filter(p => p.enabled && state.health[p.id]?.ok).length;
    const grid = box("row g-4");
    panel.append(grid);
    for (const [key, value, color] of [
      ["online", online + " / " + state.profiles.length, "success"],
      [
        "success",
        events.length ? Math.round((events.filter(e => e.ok).length * 100) / events.length) + "%" : "—",
        "primary"
      ],
      ["upload", size(total("up")), "info"],
      ["download", size(total("down")), "primary"]
    ]) {
      const col = box("col-6 col-xl-3"),
        tile = box("card h-100 border border-gray-200 p-5");
      tile.append(
        el("div", t(key), "text-gray-600 fs-7 mb-2"),
        el("strong", value, "text-" + color + " fs-2 text-break")
      );
      col.append(tile);
      grid.append(col);
    }
    const graph = card("traffic", "sample");
    if (events.length && window.ApexCharts) {
      const plot = box("min-w-0");
      graph.append(plot);
      const series = ["up", "down"].map((key, i) => ({
        name: t(i ? "download" : "upload"),
        data: events
          .slice(0, 40)
          .reverse()
          .map(e => [e.at, e[key]])
      }));
      chart = new window.ApexCharts(plot, {
        chart: {
          type: "area",
          height: 230,
          toolbar: { show: false },
          animations: { enabled: false },
          foreColor: "var(--bs-gray-600)"
        },
        colors: ["#7239ea", "#009ef7"],
        dataLabels: { enabled: false },
        stroke: { width: 2 },
        fill: { type: "gradient", gradient: { opacityFrom: 0.38, opacityTo: 0.04 } },
        series,
        xaxis: { type: "datetime", labels: { datetimeUTC: false } },
        yaxis: { labels: { formatter: size } }
      });
      chart.render().catch(error);
    } else graph.append(el("p", events.length ? t("events") + " · " + events.length : t("empty"), "text-muted"));
    const health = card("profiles", "isolation");
    for (const p of state.profiles) {
      const h = state.health[p.id],
        line = box(row + " border-bottom py-3");
      line.append(
        el("span", p.name, "fw-bold me-auto text-break"),
        status(p),
        el(
          "span",
          p.enabled && h ? (h.ok ? h.ip + " · " + h.ms + " ms" : App.t(h.code)) : "—",
          "text-gray-700 fs-7 text-break"
        )
      );
      health.append(line);
    }
    health.append(
      button(
        "add",
        () => {
          tab = "profiles";
          edit("profile");
        },
        "primary"
      )
    );
  }
  function listProfiles() {
    const section = card("profiles", "probeNotice");
    section.append(button("add", () => edit("profile"), "primary"));
    table(section, "profiles", ["name", "state", "exit", "lastCheck", "actions"], state.profiles, p => {
      const h = state.health[p.id],
        a = box("d-flex flex-column gap-1"),
        info = box("d-flex flex-column gap-1");
      a.append(
        el("strong", p.name),
        el("small", p.type.toUpperCase() + (p.host ? " · " + p.host + ":" + p.port : ""), "text-muted")
      );
      info.append(el("span", h?.ip || "—"));
      if (h?.ok) info.append(el("small", h.ms + " ms", "text-muted"));
      if (h?.code) info.append(el("small", App.t(h.code), "text-danger"));
      if (h?.expires) info.append(el("small", t("expires") + " " + date(h.expires)));
      if (h?.rotateAt) info.append(el("small", t("rotateAt") + " " + date(h.rotateAt)));
      const menu = [{ label: t("edit"), action: () => edit("profile", p) }];
      if (p.enabled) {
        menu.push({ label: t("test"), action: () => mutate("test", {}, "/" + p.id + "/test") });
        if (p.type === "tmproxy")
          menu.push({
            label: t("rotate"),
            action: async () => {
              if (await App.confirm(t("confirmRotate"))) await mutate("rotate", {}, "/" + p.id + "/rotate");
            }
          });
      }
      menu.push(
        { label: t(p.enabled ? "disable" : "enable"), action: () => mutate("profile", { ...p, enabled: !p.enabled }) },
        { divider: true },
        { label: t("delete"), danger: true, action: remove(p) }
      );
      return [a, status(p), info, date(h?.at), App.actionMenu(menu, { label: t("actions") })];
    });
  }
  function groups() {
    const section = card("groups", "groupHint");
    section.append(button("addGroup", () => edit("group"), "primary"));
    table(section, "groups", ["name", "strategy", "members", "actions"], state.groups, g => {
      const menu = box(row);
      menu.append(
        button("edit", () => edit("group", g)),
        button("delete", remove(g), "light-danger")
      );
      return [g.name, t(g.strategy), g.members.map(targetName).join(" → "), menu];
    });
  }
  function rules() {
    const section = card("rules", "routeHint");
    const selected = [...state.scopes, ...Object.keys(state.rules).filter(k => k.startsWith("addon:"))];
    const choose = [
      ["inherit", t("inherit")],
      ["direct", t("direct")],
      ...[...state.profiles, ...state.groups].map(p => [p.id, p.name])
    ];
    for (const key of [...selected, "custom"]) {
      const current = state.rules[key];
      const grid = box("row align-items-end g-3 py-4 border-bottom");
      const id = key === "custom" ? input() : null;
      if (id) field(grid, "addonId", id, "col-lg-3");
      else grid.append(el("div", scopeName(key), "col-lg-3 fw-bold text-break pb-3"));
      const target = field(grid, "connection", select(choose, current?.target || "inherit"), "col-lg-4");
      const mode = field(
        grid,
        "failure",
        select(
          ["strict", "failover", "direct"].map(k => [k, t(k === "direct" ? "allowDirect" : k)]),
          current?.mode || "strict"
        ),
        "col-lg-3"
      );
      const end = box("col-lg-2");
      end.append(
        button("save", async () => {
          const scope = id ? "addon:" + id.value.trim() : key;
          if ((mode.value === "direct" || target.value === "direct") && !(await App.confirm(t("confirmDirect"))))
            return;
          await mutate("rule", { scope, target: target.value, mode: mode.value });
        })
      );
      grid.append(end);
      section.append(grid);
    }
    section.addEventListener("change", () => {
      editing = true;
    });
    section.addEventListener("input", () => {
      editing = true;
    });
  }
  function events() {
    const section = card("events", "sample");
    table(section, "events", ["time", "service", "connection", "result", "traffic"], state.events, e => [
      date(e.at),
      scopeName(e.scope),
      targetName(e.id),
      el(
        "span",
        (typeof e.code === "string" ? App.t(e.code) : e.code || "—") + " · " + e.ms + " ms",
        e.ok ? "text-success" : "text-danger"
      ),
      "↑ " + size(e.up) + " ↓ " + size(e.down)
    ]);
  }
  function edit(kind, item = {}) {
    editing = true;
    clear();
    const group = kind === "group";
    const body = card(item.id ? "edit" : group ? "addGroup" : "add", group ? "groupHint" : "secretHint");
    const form = el("form", "", "row g-4"),
      extra = box("row g-4 mx-0 px-0 mt-0");
    const name = field(form, "name", input(item.name));
    name.required = true;
    name.maxLength = 60;
    let read;
    if (group) {
      const strategy = field(
        form,
        "strategy",
        select(
          ["priority", "roundRobin", "latency"].map(k => [k, t(k)]),
          item.strategy
        )
      );
      const members = item.members || [];
      const ordered = [...members, ...state.profiles.map(p => p.id).filter(id => !members.includes(id))];
      const selected = field(
        form,
        "members",
        select(
          ordered.map(id => [id, targetName(id)]),
          members,
          true
        ),
        "col-12"
      );
      selected.required = true;
      read = async () => ({ strategy: strategy.value, members: Array.from(selected.selectedOptions, o => o.value) });
    } else {
      const type = field(
        form,
        "type",
        select(
          ["http", "https", "socks5", "tmproxy", "wireguard", "openvpn"].map(key => [key, t(key)]),
          item.type || "http"
        )
      );
      type.disabled = !!item.id;
      const enabled = field(
        form,
        "state",
        select(
          [
            ["no", t("disabled")],
            ["yes", t("enable")]
          ],
          item.enabled ? "yes" : "no"
        )
      );
      const rebuild = () => {
        App.ui.unmount(extra);
        extra.replaceChildren();
        const k = type.value,
          tm = k === "tmproxy",
          vpn = ["wireguard", "openvpn"].includes(k);
        const fields = {};
        const add = (key, control) => (fields[key] = field(extra, key, control));
        if (tm) {
          add("apiKey", input("", "password"));
          add(
            "protocol",
            select(
              [
                ["socks5", "SOCKS5"],
                ["http", "HTTP"]
              ],
              item.protocol
            )
          );
          add("location", input(item.location || 0, "number"));
          add("isp", input(item.isp || 0, "number"));
          add(
            "auto",
            select(
              [
                ["no", t("disabled")],
                ["yes", t("enable")]
              ],
              item.auto ? "yes" : "no"
            )
          );
        } else {
          if (vpn) {
            const file = add("conf", input("", "file"));
            file.accept = k === "wireguard" ? ".conf" : ".ovpn";
            file.required = !item.id;
            extra.append(el("p", t("vpnHint"), "col-12 text-gray-600 fs-7"));
          } else {
            add("host", input(item.host)).required = true;
            const port = add("port", input(item.port, "number"));
            port.min = 1;
            port.max = 65535;
            port.required = true;
          }
          if (k !== "wireguard") {
            add("username", input(item.username));
            add("password", input("", "password"));
            if (item.id && !vpn)
              add(
                "clearAuth",
                select(
                  [
                    ["no", t("keep")],
                    ["yes", t("clearAuth")]
                  ],
                  "no"
                )
              );
          }
        }
        read = async () => {
          const values = { type: k, enabled: enabled.value === "yes" };
          for (const [key, c] of Object.entries(fields)) {
            if (key === "conf") {
              const file = c.files[0];
              if (file && file.size > 65536) throw new Error(t("badVpn"));
              if (file) values.conf = await file.text();
            } else
              values[key] =
                c.type === "number"
                  ? Number(c.value)
                  : ["auto", "clearAuth"].includes(key)
                    ? c.value === "yes"
                    : c.value;
          }
          return values;
        };
        if (extra.isConnected) App.ui.mount(extra);
      };
      type.onchange = rebuild;
      rebuild();
    }
    const footer = box(row + " col-12");
    const save = button("save", null, "primary");
    save.type = "submit";
    footer.append(
      save,
      button("cancel", () => {
        editing = false;
        paint();
      })
    );
    form.append(extra, footer);
    body.append(form);
    form.onsubmit = async e => {
      e.preventDefault();
      save.disabled = true;
      try {
        await mutate(kind, { ...(await read()), id: item.id, name: name.value.trim() });
      } catch (e) {
        error(e);
      } finally {
        save.disabled = false;
      }
    };
    App.ui.mount(panel);
    name.focus();
  }
  function paint() {
    clear();
    for (const entry of nav.children) {
      entry.classList.toggle("active", entry.dataset.egress === tab);
      entry.setAttribute("aria-current", entry.dataset.egress === tab ? "page" : "false");
    }
    ({ overview, profiles: listProfiles, groups, rules, events })[tab]();
    App.ui.mount(panel);
  }
  async function leave() {
    if (editing && !(await App.confirm(t("discard")))) return false;
    editing = false;
    return true;
  }
  function schedule() {
    if (
      !alive() ||
      editing ||
      document.hidden ||
      panel.querySelector("input:focus,select:focus,.menu.show,.dropdown-menu.show")
    )
      return;
    clearTimeout(timer);
    timer = setTimeout(load, 350);
  }
  for (const key of tabs) {
    const b = button(key, async () => {
      if (state && (await leave())) {
        tab = key;
        paint();
      }
    });
    b.className = "nav-link text-nowrap px-3 py-3 border-0 bg-transparent fw-semibold";
    nav.append(b);
  }
  const refresh = button("refresh", async () => {
    if (await leave()) await load();
  });
  actions.append(stamp, refresh);
  host.replaceChildren(nav, actions, panel);
  stamp.textContent = t("loading");
  const socket = App.socket;
  socket?.on("connect", schedule);
  socket?.on("egress:changed", schedule);
  document.addEventListener("visibilitychange", schedule);
  void load();
  return () => {
    controller.abort();
    clearTimeout(timer);
    socket?.off("connect", schedule);
    socket?.off("egress:changed", schedule);
    document.removeEventListener("visibilitychange", schedule);
    clear();
  };
};
