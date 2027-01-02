"use strict";
window.renderEgress = (host, active, tableShell) => {
  const t = (key, vars) => App.t(`egress.${key}`, vars);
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
  function status(p, h) {
    const [key, cls] = !p.enabled
      ? h?.autoDisabled
        ? ["autoDisabled", "warning"]
        : ["disabled", "secondary"]
      : !h
        ? ["pending", "warning"]
        : h.ok
          ? ["online", "success"]
          : ["offline", "danger"];
    return el("span", t(key), "badge badge-light-" + cls);
  }
  function scopeName({ scope, label }) {
    if (scope.startsWith("addon:")) return (label || t("addon")) + " · " + scope.slice(6);
    return label || t(scope);
  }
  const filters = {};
  const cleanups = [];
  function table(parent, kind, labels, render) {
    const shell = tableShell(labels.map(k => t(k)));
    parent.append(shell.wrap);
    const options = {
      tableId: "admin.egress-" + kind,
      target: shell.body,
      search: true,
      query: filters[kind],
      isActive: () => alive() && shell.body.isConnected,
      emptyLabel: t("empty"),
      onError: error,
      append: (rows, { target, result }) => {
        for (const item of rows) {
          const tr = el("tr");
          for (const value of render(item, result?.revision)) {
            const td = el("td", "", "text-break");
            if (value instanceof Node) td.append(value);
            else td.textContent = value ?? "—";
            tr.append(td);
          }
          target.append(tr);
        }
      }
    };
    if (kind === "events") {
      pager = App.ui.snapshotTable({
        ...options,
        items: state.events,
        searchText: e => [e.name, e.id, e.scope, scopeName(e), e.code].join(" ")
      });
      return;
    }
    pager = App.ui.dataTable({
      ...options,
      mode: "page",
      searchLabel: t(kind + "Search"),
      fetchPage: async ({ page, limit, query, signal }) => {
        const params = new URLSearchParams({ ...query, page, limit });
        const result = await api("/" + kind + "?" + params, null, signal);
        if (!signal.aborted) filters[kind] = query;
        return result;
      }
    });
  }
  function pickTargets(container, selected, multiple) {
    const fixed = multiple
      ? []
      : [
          ["inherit", t("inherit")],
          ["direct", t("direct")]
        ];
    const entries = selected.filter(([id]) => !fixed.some(([v]) => id === v));
    const fieldNode = field(
      container,
      multiple ? "members" : "connection",
      select([...fixed, ...entries], multiple ? entries.map(([id]) => id) : selected[0][0], multiple),
      "col-12"
    );
    fieldNode.required = true;
    const $ = window.jQuery;
    const lifetime = new AbortController();
    cleanups.push(() => lifetime.abort());
    const lookup = (q, page, signal) =>
      api(
        "/choices?" + new URLSearchParams({ q, page, limit: 25, members: multiple ? "1" : "0" }),
        null,
        AbortSignal.any([lifetime.signal, signal])
      );
    if ($?.fn?.select2) {
      delete fieldNode.dataset.control;
      fieldNode.dataset.uiNative = "";
      $(fieldNode).select2({
        width: "100%",
        selectionCssClass: "form-select",
        ajax: {
          delay: 250,
          transport(params, success, failure) {
            const ctrl = new AbortController();
            const page = params.data.page || 1;
            const q = (params.data.term || "").trim();
            lookup(q, page, ctrl.signal)
              .then(data => {
                if (ctrl.signal.aborted || lifetime.signal.aborted) return;
                const results = data.items.map(({ id, name }) => ({ id, text: name }));
                if (!q && page === 1) results.unshift(...fixed.map(([id, text]) => ({ id, text })));
                success({ results, pagination: { more: page * 25 < data.total } });
              })
              .catch(err => {
                if (!ctrl.signal.aborted && !lifetime.signal.aborted) failure(err);
              });
            return { abort: () => ctrl.abort() };
          }
        }
      });
      cleanups.push(() => $(fieldNode).select2("destroy"));
    } else {
      const search = input("", "search");
      search.placeholder = t("profilesSearch");
      search.setAttribute("aria-label", search.placeholder);
      let page = 0,
        pending;
      const more = button("more", () => void refill(false));
      async function refill(reset) {
        pending?.abort();
        const ctrl = (pending = new AbortController());
        const next = reset ? 1 : page + 1;
        try {
          const data = await lookup(search.value.trim(), next, ctrl.signal);
          if (lifetime.signal.aborted || ctrl.signal.aborted) return;
          if (reset)
            for (const option of Array.from(fieldNode.options))
              if (!option.selected && !fixed.some(([id]) => id === option.value)) option.remove();
          const seen = new Set(Array.from(fieldNode.options, o => o.value));
          for (const item of data.items) if (!seen.has(item.id)) fieldNode.append(new Option(item.name, item.id));
          page = next;
          more.hidden = page * 25 >= data.total;
        } catch (err) {
          if (!ctrl.signal.aborted && !lifetime.signal.aborted) error(err);
        }
      }
      search.onchange = () => void refill(true);
      fieldNode.before(search);
      fieldNode.after(more);
      void refill(true);
    }
    return fieldNode;
  }
  function clear() {
    for (const cleanup of cleanups.splice(0)) cleanup();
    pager?.destroy();
    pager = null;
    chart?.destroy();
    chart = null;
    App.ui.unmount(panel);
    panel.replaceChildren();
  }
  async function api(path = "", body, signal = controller.signal) {
    return (
      await App.request("/api/admin/egress" + path, {
        signal,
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
      const checks = panel.querySelector('[data-egress="checkBatch"]');
      if (checks) checks.disabled = !state.enabled;
      if (pager && tab !== "events") await pager.refresh();
      else paint();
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
  async function mutate(action, values, path = "", revision = state.revision) {
    if (busy || !alive()) return;
    busy = true;
    refresh.disabled = true;
    try {
      const result = await api(path, { action, row: values, revision });
      if (!alive()) return;
      if (action === "checks") App.toast(t("queued"));
      else if (path && !result.ok) App.toast(App.t(result.code), true);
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
  function remove(item, revision) {
    return async () => {
      if (await App.confirm(t("confirmDelete", { name: item.name })))
        await mutate("delete", { id: item.id }, "", revision);
    };
  }
  function closeEditor() {
    editing = false;
    paint();
  }
  function settings() {
    editing = true;
    clear();
    const body = card("capacity", "capacityHint");
    const form = el("form", "", "row g-4");
    const maximum = field(form, "maximum", input(state.maxActiveVpn ?? state.activeVpn, "number"));
    maximum.min = String(state.activeVpn);
    maximum.required = true;
    const unlimited = input("", "checkbox");
    unlimited.className = "form-check-input";
    unlimited.checked = state.maxActiveVpn === null;
    unlimited.onchange = () => {
      maximum.disabled = unlimited.checked;
    };
    unlimited.onchange();
    field(form, "unlimited", unlimited);
    const footer = box(row + " col-12");
    const save = button("save", null, "primary");
    save.type = "submit";
    footer.append(save, button("cancel", closeEditor));
    form.append(footer);
    form.onsubmit = async e => {
      e.preventDefault();
      if (unlimited.checked && state.maxActiveVpn !== null && !(await App.confirm(t("confirmUnlimited")))) return;
      await mutate("settings", { maxActiveVpn: unlimited.checked ? null : maximum.valueAsNumber });
    };
    body.append(form);
    App.ui.mount(panel);
  }
  function overview() {
    const events = state.events;
    const total = key => events.reduce((sum, event) => sum + (event[key] || 0), 0);
    const online = state.online;
    const grid = box("row g-4");
    panel.append(grid);
    for (const [key, value, color] of [
      ["online", online + " / " + state.total, "success"],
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
    const capacity = card("capacity", "capacityHint");
    const line = box(row);
    line.append(
      el(
        "strong",
        t("vpnUsage", { active: state.activeVpn, limit: state.maxActiveVpn ?? t("unlimited") }),
        "fs-4 text-break me-auto"
      ),
      button("setLimit", settings)
    );
    capacity.append(line);
    const suspended = button(
      "viewDisabled",
      () => {
        tab = "profiles";
        filters.profiles = { status: "suspended" };
        paint();
      },
      "light-warning"
    );
    suspended.textContent = t("suspendedCount", { count: state.autoDisabled });
    if (state.autoDisabled) capacity.append(suspended);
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
        status(p, h),
        el(
          "span",
          p.enabled && h ? (h.ok ? h.ip + " · " + h.ms + " ms" : App.t(h.code)) : "—",
          "text-gray-700 fs-7 text-break"
        )
      );
      health.append(line);
    }
    if (state.total > state.profiles.length)
      health.append(
        button("viewAll", () => {
          tab = "profiles";
          delete filters.profiles;
          paint();
        })
      );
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
    const controls = box(row + " mb-4");
    const filter = select(
      ["all", "enabled", "disabled", "suspended", "pending", "online", "offline"].map(key => [
        key,
        t(key === "suspended" ? "autoDisabled" : key)
      ]),
      filters.profiles?.status || "all"
    );
    filter.setAttribute("aria-label", t("state"));
    filter.className += " w-auto mw-100";
    filter.onchange = () => {
      if (pager) void pager.reload({ status: filter.value });
    };
    const checks = button("checkBatch", async () => {
      if (await App.confirm(t("confirmBatch", { count: state.enabled }))) await mutate("checks", {}, "/checks");
    });
    checks.disabled = !state.enabled;
    controls.append(
      button("add", () => edit("profile"), "primary"),
      checks,
      filter
    );
    section.append(controls);
    table(section, "profiles", ["name", "state", "exit", "lastCheck", "actions"], (p, revision) => {
      const h = p.health,
        a = box("d-flex flex-column gap-1"),
        info = box("d-flex flex-column gap-1");
      a.append(
        el("strong", p.name),
        el("small", p.type.toUpperCase() + (p.host ? " · " + p.host + ":" + p.port : ""), "text-muted")
      );
      info.append(el("span", h?.ip || "—"));
      if (h?.ok) info.append(el("small", h.ms + " ms", "text-muted"));
      if (h?.code) info.append(el("small", App.t(h.code), "text-danger"));
      if (h?.failures) info.append(el("small", t("failureCount", { count: h.failures }), "text-muted"));
      if (h?.expires) info.append(el("small", t("expires") + " " + date(h.expires)));
      if (h?.rotateAt) info.append(el("small", t("rotateAt") + " " + date(h.rotateAt)));
      const menu = [{ label: t("edit"), action: () => edit("profile", p, revision) }];
      if (p.enabled) {
        menu.push({ label: t("test"), action: () => mutate("test", {}, "/" + p.id + "/test", revision) });
        if (p.type === "tmproxy")
          menu.push({
            label: t("rotate"),
            action: async () => {
              if (await App.confirm(t("confirmRotate"))) await mutate("rotate", {}, "/" + p.id + "/rotate", revision);
            }
          });
      }
      menu.push(
        {
          label: t(p.enabled ? "disable" : "enable"),
          action: () => mutate("profile", { ...p, health: undefined, enabled: !p.enabled }, "", revision)
        },
        { divider: true },
        { label: t("delete"), danger: true, action: remove(p, revision) }
      );
      return [a, status(p, h), info, date(h?.at), App.actionMenu(menu, { label: t("actions") })];
    });
  }
  function groups() {
    const section = card("groups", "groupHint");
    section.append(button("addGroup", () => edit("group"), "primary"));
    table(section, "groups", ["name", "strategy", "members", "actions"], (g, revision) => {
      const menu = box(row);
      menu.append(
        button("edit", async () => {
          try {
            const details = await api("/groups/" + g.id);
            if (alive() && menu.isConnected && !editing) edit("group", details.item, details.revision);
          } catch (err) {
            error(err);
          }
        }),
        button("delete", remove(g, revision), "light-danger")
      );
      const names = g.memberNames.join(" → ");
      return [
        g.name,
        t(g.strategy),
        g.memberCount > g.memberNames.length ? names + " … (" + g.memberCount + ")" : names,
        menu
      ];
    });
  }
  function rules() {
    const section = card("rules", "routeHint");
    const manual = button("addRule", () => editRule({}, state.revision));
    manual.classList.add("mb-4");
    section.append(manual);
    table(section, "rules", ["service", "connection", "failure", "actions"], (item, revision) => [
      scopeName(item),
      item.name || (["direct", "inherit"].includes(item.target) ? t(item.target) : t("removed")),
      ["inherit", "direct"].includes(item.target) ? "—" : t(item.mode === "direct" ? "allowDirect" : item.mode),
      button("edit", () => editRule(item, revision))
    ]);
  }
  function editRule(item, revision) {
    editing = true;
    clear();
    const body = card(item.scope ? "edit" : "addRule", "routeHint");
    const form = el("form", "", "row g-4");
    body.append(form);
    const id = item.scope ? null : field(form, "addonId", input());
    if (id) {
      id.required = true;
      id.maxLength = 63;
    } else form.append(el("strong", scopeName(item), "col-12 text-break"));
    if (item.scope === "facebook") form.append(el("p", t("facebookHint"), "col-12 text-gray-600 fs-7 mb-0"));
    const target = pickTargets(form, [[item.target || "inherit", item.name || t("removed")]], false);
    const mode = field(
      form,
      "failure",
      select(
        ["strict", "failover", "direct"].map(k => [k, t(k === "direct" ? "allowDirect" : k)]),
        item.mode || "strict"
      )
    );
    const footer = box(row + " col-12");
    const save = button("save", null, "primary");
    save.type = "submit";
    footer.append(save, button("cancel", closeEditor));
    form.append(footer);
    form.onsubmit = async e => {
      e.preventDefault();
      const scope = id ? "addon:" + id.value.trim() : item.scope;
      if ((mode.value === "direct" || target.value === "direct") && !(await App.confirm(t("confirmDirect")))) return;
      await mutate("rule", { scope, target: target.value, mode: mode.value }, "", revision);
    };
    App.ui.mount(panel);
  }
  function events() {
    const section = card("events", "sample");
    table(section, "events", ["time", "service", "connection", "result", "traffic"], e => [
      date(e.at),
      scopeName(e),
      e.id === "direct" ? t("direct") : e.name || t("removed"),
      el(
        "span",
        (typeof e.code === "string" ? App.t(e.code) : e.code || "—") + " · " + e.ms + " ms",
        e.ok ? "text-success" : "text-danger"
      ),
      "↑ " + size(e.up) + " ↓ " + size(e.down)
    ]);
  }
  function edit(kind, item = {}, revision = state.revision) {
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
      const selected = pickTargets(
        form,
        members.map((id, i) => [id, item.memberNames[i]]),
        true
      );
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
        await mutate(kind, { ...(await read()), id: item.id, name: name.value.trim() }, "", revision);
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
  const addonsChanged = () => {
    if (tab === "rules") schedule();
  };
  socket?.on("connect", schedule);
  socket?.on("egress:changed", schedule);
  socket?.on("addons:registry-changed", addonsChanged);
  document.addEventListener("visibilitychange", schedule);
  void load();
  return () => {
    controller.abort();
    clearTimeout(timer);
    socket?.off("connect", schedule);
    socket?.off("egress:changed", schedule);
    socket?.off("addons:registry-changed", addonsChanged);
    document.removeEventListener("visibilitychange", schedule);
    clear();
  };
};
