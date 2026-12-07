"use strict";

window.mountCloudflareManager = (root, { has }) => {
  const t = key => App.t(["cloudflare_manager", key].join("."));
  const el = (tag, text = "", classes = "") => {
    const item = document.createElement(tag);
    item.textContent = text;
    item.className = classes;
    return item;
  };
  const base = "/api/admin/cloudflare-manager";
  const types = ["A", "AAAA", "CNAME", "MX", "TXT", "CAA"];
  let zones,
    selected,
    tab = "overview",
    generation = 0,
    table,
    aborter,
    disposed = false;
  const heading = el("div", "", "d-flex flex-wrap align-items-center gap-3 mb-5");
  const tabs = el("div", "", "nav nav-tabs mb-5 flex-wrap");
  const body = el("div");
  root.append(heading, tabs, body);
  const fullAdmin = has("*");
  const request = async (path, options = {}) => (await App.request(base + path, options)).data;
  const scoped = path => "/zones/" + encodeURIComponent(selected.id) + path;
  const isCurrent = version => version === generation && !disposed;
  const errorText = error => error?.message || t("provider_error");
  const action = work => async event => {
    const control = event?.currentTarget;
    if (control instanceof HTMLButtonElement) control.disabled = true;
    try {
      await work();
    } catch (error) {
      if (!disposed && error?.name !== "AbortError") App.toast(errorText(error), true);
    } finally {
      if (control instanceof HTMLButtonElement && control.isConnected) control.disabled = false;
    }
  };
  const button = (key, work, primary = false) => {
    const item = el("button", t(key), "btn btn-sm " + (primary ? "btn-primary" : "btn-light-primary"));
    item.type = "button";
    item.addEventListener("click", action(work));
    return item;
  };
  const link = (key, href) => {
    const item = el("a", t(key), "btn btn-sm btn-light-primary");
    item.href = href;
    return item;
  };
  const label = (key, control, parent, classes = "col-12 col-sm-6") => {
    const wrapper = el("label", "", classes);
    wrapper.append(el("span", t(key), "form-label d-block"), control);
    parent.append(wrapper);
    return control;
  };
  const input = (type, value = "") => {
    const item = el("input", "", "form-control");
    item.type = type;
    item.value = value;
    return item;
  };
  const select = (entries, value) => {
    const item = el("select", "", "form-select");
    for (const [key, text] of entries) item.append(new Option(text, key));
    if (value != null) item.value = value;
    return item;
  };
  const textarea = value => {
    const item = el("textarea", "", "form-control");
    item.rows = 5;
    item.value = value || "";
    return item;
  };
  const check = checked => {
    const item = el("input", "", "form-check-input");
    item.type = "checkbox";
    item.checked = checked === true;
    return item;
  };
  const state = item => t(item || "unavailable");
  const display = value => (value === undefined || value === null || value === "" ? "—" : String(value));
  const summary = entries => {
    const list = el("dl", "", "row g-2");
    for (const [key, value] of entries) {
      list.append(el("dt", t(key), "col-12 col-md-4"), el("dd", display(value), "col-12 col-md-8 text-break"));
    }
    return list;
  };

  function form(title, submit) {
    body.querySelector("[data-cloudflare-editor]")?.remove();
    const card = el("section", "", "card card-flush border mb-5");
    card.dataset.cloudflareEditor = "";
    const content = el("div", "", "card-body");
    const values = el("div", "", "row g-4");
    const actions = el("div", "", "d-flex flex-wrap gap-3 mt-5");
    actions.append(
      button("preview", submit, true),
      button("cancel", () => card.remove())
    );
    content.append(el("h3", t(title), "fs-5 mb-4"), values, actions);
    card.append(content);
    body.prepend(card);
    return values;
  }

  function clear() {
    aborter?.abort();
    aborter = new AbortController();
    table?.destroy();
    table = null;
    body.replaceChildren();
    return ++generation;
  }

  function renderHeading() {
    heading.replaceChildren();
    if (zones.length) {
      const picker = select(
        zones.map(zone => [zone.id, zone.name]),
        selected?.id
      );
      picker.classList.add("mw-350px");
      picker.setAttribute("aria-label", t("zone"));
      picker.addEventListener(
        "change",
        action(async () => {
          selected = zones.find(zone => zone.id === picker.value);
          await render();
        })
      );
      heading.append(picker, button("refresh", load));
    }
    if (fullAdmin) heading.append(button("connect", () => zoneEditor(null), true));
  }

  function zoneEditor(zone) {
    const controls = {};
    const box = form("credentials", async () => {
      const payload = {
        id: controls.id.value.trim(),
        revision: zone?.revision || 0,
        dnsEnabled: controls.dnsEnabled.checked,
        cacheEnabled: controls.cacheEnabled.checked
      };
      for (const key of ["readToken", "dnsToken", "cacheToken"]) {
        if (controls[key].value.trim()) payload[key] = controls[key].value.trim();
      }
      if (!(await App.confirm(t("apply_settings")))) return;
      const item = await request("/zones", { method: "PUT", body: payload });
      for (const key of ["readToken", "dnsToken", "cacheToken"]) controls[key].value = "";
      selected = item;
      App.toast(t("saved"));
      await load();
    });
    controls.id = label("zone_id", input("text", zone?.id || ""), box);
    controls.id.readOnly = Boolean(zone);
    for (const key of ["readToken", "dnsToken", "cacheToken"]) {
      controls[key] = label(key, input("password"), box);
      controls[key].autocomplete = "new-password";
    }
    controls.dnsEnabled = label("dnsEnabled", check(zone?.dnsEnabled), box);
    controls.cacheEnabled = label("cacheEnabled", check(zone?.cacheEnabled), box);
  }

  function makeTable({ id, columns, filters = {}, fetchPage, row }) {
    const wrap = el("div", "", "table-responsive");
    const grid = el("table", "", "table table-row-dashed align-middle gy-3");
    const head = grid.createTHead().insertRow();
    for (const key of columns) head.append(el("th", t(key), "text-nowrap"));
    const target = grid.createTBody();
    wrap.append(grid);
    body.append(wrap);
    const version = generation;
    table = App.ui.dataTable({
      tableId: id,
      mode: "offset",
      search: id === "admin.cloudflare-dns",
      target,
      query: filters,
      isActive: () => isCurrent(version),
      fetchPage,
      append: (rows, context) => rows.forEach(item => context.target.append(row(item))),
      onError: error => App.toast(errorText(error), true)
    });
    return table;
  }

  function tr(values) {
    const row = el("tr");
    for (const value of values) {
      const cell = el("td", "", "text-break");
      if (value instanceof Node) cell.append(value);
      else cell.textContent = display(value);
      row.append(cell);
    }
    return row;
  }

  async function commit(plan, id) {
    const content = [
      t("before") + "\n" + plan.before.map(formatRecord).join("\n"),
      t("after") + "\n" + plan.desired.map(formatRecord).join("\n")
    ];
    if (plan.details?.urls) content.push(...plan.details.urls);
    if (plan.details?.nonProxied?.length) content.push(t("unverified") + " · " + plan.details.nonProxied.join(", "));
    if (plan.details?.defense) content.push(t("proxy_warning"));
    if (plan.details?.nginxOperation)
      content.push(
        t("site_plan") +
          " · " +
          [
            plan.details.hostname,
            plan.details.host,
            plan.details.instance,
            plan.details.upstream,
            plan.details.tlsProfile
          ].join(" · ")
      );
    const confirmed = await App.confirm(content.join("\n\n"));
    if (!confirmed || id !== selected?.id || disposed) return;
    const hostname = plan.details?.confirmation ? await App.prompt(t("confirmation"), "") : "";
    if (hostname === null || id !== selected?.id || disposed) return;
    const result = await request("/zones/" + id + "/operations/" + plan.id, {
      method: "POST",
      body: { confirmed: true, hostname: hostname.trim() }
    });
    App.toast(state(result.state), ["failed", "unknown"].includes(result.state));
    if (id === selected?.id && !disposed) {
      tab = ["purge", "site"].includes(plan.action) ? "history" : tab;
      await render();
    }
  }

  function formatRecord(record) {
    return [
      record.type,
      record.name,
      record.content || JSON.stringify(record.data || {}),
      record.priority,
      record.ttl,
      typeof record.proxied === "boolean" ? t(record.proxied ? "proxied" : "dns_only") : ""
    ]
      .filter(value => value !== undefined && value !== "")
      .join(" · ");
  }

  async function preview(input) {
    const id = selected.id;
    const data = await request(scoped("/preview"), { method: "POST", body: input });
    if (id === selected?.id && !disposed) await commit(data, id);
  }

  async function siteFields(box) {
    const selectedHost = label("host", select([]), box);
    const selectedInstance = label("instance", select([]), box);
    const upstream = label("upstream", select([]), box);
    const profile = label("certificate", select([]), box);
    const current = () => selectedHost.isConnected && !disposed;
    const fill = (control, entries) =>
      control.replaceChildren(...entries.map(([key, label]) => new Option(label, key)));
    const loadProfile = async () => {
      if (!selectedHost.value || !selectedInstance.value) {
        fill(upstream, []);
        fill(profile, []);
        return;
      }
      const host = selectedHost.value;
      const instance = selectedInstance.value;
      const data = await request("/nginx/hosts/" + host + "/instances/" + instance);
      if (!current() || selectedHost.value !== host || selectedInstance.value !== instance) return;
      fill(
        upstream,
        data.upstreams.map(value => [value, value])
      );
      fill(profile, data.ports.includes(443) ? data.tlsProfiles.map(value => [value, value]) : []);
    };
    const loadInstances = async () => {
      const host = selectedHost.value;
      if (!host) return;
      const data = await request("/nginx/hosts/" + host);
      if (!current() || selectedHost.value !== host) return;
      fill(
        selectedInstance,
        (data.instances || []).filter(item => item.state === "active").map(item => [item.id, item.id])
      );
      await loadProfile();
    };
    selectedHost.addEventListener("change", action(loadInstances));
    selectedInstance.addEventListener("change", action(loadProfile));
    const list = await request("/nginx/hosts");
    if (current()) {
      fill(
        selectedHost,
        (list.items || []).map(item => [item.id, item.name || item.id])
      );
      await loadInstances();
    }
    return () => ({
      host: selectedHost.value,
      instance: selectedInstance.value,
      upstream: upstream.value,
      tlsProfile: profile.value
    });
  }

  function recordEditor(record, subdomain) {
    let site = null;
    const box = form(record ? "edit" : subdomain ? "subdomain" : "add", () =>
      preview({
        action: record ? "edit" : mode?.value === "site" ? "site" : "create",
        ...(record ? { recordId: record.id } : {}),
        site: mode?.value === "site" ? site?.() || {} : undefined,
        record: {
          type: type.value,
          name: name.value.trim(),
          content: content.value,
          ttl: ttl.value,
          proxied: proxy.checked,
          priority: priority.value,
          data: { flags: flags.value, tag: caaTag.value.trim(), value: content.value }
        }
      })
    );
    const type = label(
      "type",
      select(
        (subdomain ? types.slice(0, 3) : types).map(type => [type, type]),
        record?.type
      ),
      box
    );
    type.disabled = Boolean(record);
    const name = label("name", input("text", record?.name || ""), box);
    const content = label("value", textarea(record?.data?.value ?? record?.content), box);
    const ttl = label("ttl", input("number", String(record?.ttl ?? 1)), box);
    const proxy = label("proxied", check(record?.proxied), box);
    const priority = label("priority", input("number", String(record?.priority ?? 10)), box);
    const flags = label("flags", input("number", String(record?.data?.flags ?? 0)), box);
    const caaTag = label("tag", input("text", record?.data?.tag || "issue"), box);
    const configuredSite = subdomain && has("nginx.config.write") && has("nginx.config.read") && has("nginx.read");
    const mode = configuredSite
      ? label(
          "setup",
          select([
            ["dns", t("dns_only_setup")],
            ["site", t("site_setup")]
          ]),
          box
        )
      : null;
    const infra = el("div", "", "row g-4 mx-0 p-0");
    box.append(infra);
    const sync = () => {
      proxy.closest("label").hidden = !types.slice(0, 3).includes(type.value) || record?.proxiable === false;
      if (proxy.closest("label").hidden) proxy.checked = false;
      proxy.disabled = Boolean(record);
      ttl.disabled = proxy.checked;
      if (proxy.checked) ttl.value = 1;
      priority.closest("label").hidden = type.value !== "MX";
      flags.closest("label").hidden = caaTag.closest("label").hidden = type.value !== "CAA";
    };
    mode?.addEventListener(
      "change",
      action(async () => {
        infra.replaceChildren();
        site = mode.value === "site" ? await siteFields(infra) : null;
      })
    );
    type.addEventListener("change", sync);
    proxy.addEventListener("change", sync);
    sync();
    name.focus();
  }

  function showDns(version) {
    const controls = el("div", "", "d-flex flex-wrap gap-3 mb-4");
    const recordType = select([["", t("all_types")], ...types.map(type => [type, type])]);
    const proxy = select([
      ["", t("all_status")],
      ["true", t("proxied")],
      ["false", t("dns_only")]
    ]);
    recordType.classList.add("w-auto");
    proxy.classList.add("w-auto");
    recordType.setAttribute("aria-label", t("type"));
    proxy.setAttribute("aria-label", t("proxy"));
    controls.append(recordType, proxy);
    const canWrite = fullAdmin && selected.dnsEnabled;
    if (canWrite)
      controls.append(
        button("subdomain", () => recordEditor(null, true), true),
        button("add", () => recordEditor(null, false))
      );
    body.append(controls);
    const path = scoped("/records");
    const handle = makeTable({
      id: "admin.cloudflare-dns",
      columns: ["name", "type", "value", "ttl", "priority", "proxy", "actions"],
      fetchPage: ({ page, limit, query, signal }) =>
        request(
          path +
            "?" +
            new URLSearchParams({
              page,
              perPage: limit,
              query: query.q || "",
              type: recordType.value,
              proxied: proxy.value
            }),
          { signal }
        ),
      row: item => {
        const actions = [
          {
            label: t("check_dns"),
            action: action(async () => {
              const observed = await request(path + "/" + item.id + "/observe");
              if (isCurrent(version)) App.toast(state(observed.state));
            })
          }
        ];
        if (canWrite && types.includes(item.type)) {
          actions.unshift({ label: t("edit"), action: () => recordEditor(item, false) });
          if (item.proxiable && types.slice(0, 3).includes(item.type))
            actions.splice(1, 0, {
              label: t(item.proxied ? "disable_proxy" : "enable_proxy"),
              action: action(() => preview({ action: "proxy", recordId: item.id, enabled: !item.proxied }))
            });
          actions.push(
            { divider: true },
            { label: t("delete"), danger: true, action: action(() => preview({ action: "delete", recordId: item.id })) }
          );
        }
        return tr([
          item.name,
          item.type,
          item.content ?? JSON.stringify(item.data),
          item.ttl === 1 ? "Auto" : item.ttl,
          item.priority,
          t(item.proxied ? "proxied" : "dns_only"),
          App.actionMenu(actions, { label: t("actions") })
        ]);
      }
    });
    for (const control of [recordType, proxy])
      control.addEventListener(
        "change",
        action(() => handle.reload())
      );
    return handle.ready;
  }

  function showHistory(version) {
    const path = scoped("/history");
    const stateFilter = select([
      ["", t("all_status")],
      ...["saved", "ready", "queued", "running", "failed", "unknown"].map(key => [key, t(key)])
    ]);
    stateFilter.classList.add("w-auto", "mb-4");
    stateFilter.setAttribute("aria-label", t("status"));
    body.append(stateFilter);
    const handle = makeTable({
      id: "admin.cloudflare-history",
      columns: ["time", "actor", "operation", "status", "actions"],
      fetchPage: ({ page, limit, signal }) =>
        request(path + "?" + new URLSearchParams({ page, perPage: limit, state: stateFilter.value }), { signal }),
      row: item => {
        const actions = [
          {
            label: t("details"),
            action: action(async () => {
              const oldValues = (item.before || []).map(formatRecord).join("\n");
              const newValues = (item.after || []).map(formatRecord).join("\n");
              const urls = (item.details?.urls || []).join("\n");
              await App.alert(
                [
                  t("before") + "\n" + oldValues,
                  t("after") + "\n" + newValues,
                  item.action === "purge"
                    ? t("accepted") +
                      " " +
                      (item.progress?.accepted || 0) +
                      "\n" +
                      urls +
                      "\n" +
                      t("content_unverified")
                    : "",
                  item.error ? t(item.error) : "",
                  item.jobId ? t("task") + " " + item.jobId : ""
                ]
                  .filter(Boolean)
                  .join("\n\n")
              );
            })
          }
        ];
        if (item.jobId && has("system.read")) actions.push({ label: t("task"), href: "/admin?tab=tasks" });
        const dnsOperation = ["create", "edit", "proxy", "delete", "restore"].includes(item.action);
        if (fullAdmin && selected.dnsEnabled && dnsOperation && item.state === "saved")
          actions.push({
            label: t("restore"),
            action: action(() => preview({ action: "restore", operation: item.id }))
          });
        if (fullAdmin && dnsOperation && ["running", "unknown"].includes(item.state))
          actions.push({
            label: t("reconcile"),
            action: action(async () => {
              const result = await request(scoped("/operations/" + item.id + "/reconcile"), {
                method: "POST",
                body: {}
              });
              if (isCurrent(version)) {
                App.toast(state(result.state), result.state === "unknown");
                await handle.reload();
              }
            })
          });
        return tr([
          App.formatDateTime(item.createdAt),
          item.actor,
          t(item.action),
          state(item.state),
          App.actionMenu(actions, { label: t("actions") })
        ]);
      }
    });
    stateFilter.addEventListener(
      "change",
      action(() => handle.reload())
    );
    return handle.ready;
  }

  async function render() {
    const version = clear();
    tabs.replaceChildren();
    if (!selected) {
      body.append(el("p", t("no_zone"), "text-muted"));
      return;
    }
    for (const id of ["overview", "dns", "security", "cache", "history"]) {
      const item = button(id, () => {
        tab = id;
        return render();
      });
      item.className = "nav-link" + (tab === id ? " active" : "");
      item.setAttribute("aria-current", tab === id ? "page" : "false");
      tabs.append(item);
    }
    if (tab === "dns") return showDns(version);
    if (tab === "history") return showHistory(version);
    if (tab === "cache") {
      if (!selected.cacheEnabled || !has("cloudflare.cache.purge")) {
        body.append(el("p", t("cache_disabled"), "text-muted"));
        return;
      }
      const box = form("purge", () =>
        preview({
          action: "purge",
          urls: urls.value
            .split(/\r?\n/)
            .map(url => url.trim())
            .filter(Boolean)
        })
      );
      const urls = label("urls", textarea(), box, "col-12");
      return;
    }
    const data = await request(scoped(""), { signal: aborter.signal });
    if (!isCurrent(version)) return;
    if (tab === "security") {
      const { tls, attack, waf, desired } = data.security;
      body.append(
        summary([
          ["tls", tls.value || state(tls.state)],
          ["attack", attack.value || state(attack.state)],
          ["waf", waf.value ? waf.value.rules + " · " + waf.value.version : state(waf.state)]
        ])
      );
      if (has("security.read")) body.append(link("defense", "/admin?tab=defense"));
      for (const record of desired) {
        body.append(
          summary([
            ["name", record.site],
            ["desired", record.desired],
            ["observed", record.verified],
            ["status", record.state],
            ["time", record.checkedAt ? App.formatDateTime(record.checkedAt) : "—"]
          ])
        );
      }
      return;
    }
    const overview = data.overview.value || data.overview.lastRead || {};
    body.append(
      summary([
        ["zone", data.name],
        ["status", overview.status || state(data.overview.state)],
        ["plan", overview.plan],
        ["setup", overview.setup],
        ["time", overview.checkedAt ? App.formatDateTime(overview.checkedAt) : "—"],
        ["dnsEnabled", state(data.dnsEnabled ? "enabled" : "read_only")],
        ["cacheEnabled", state(data.cacheEnabled ? "enabled" : "read_only")]
      ])
    );
    if (data.overview.state !== "confirmed") body.append(el("p", state(data.overview.state), "text-muted"));
    const controls = el("div", "", "d-flex flex-wrap gap-3");
    controls.append(
      button("dns", () => {
        tab = "dns";
        return render();
      })
    );
    if (fullAdmin) controls.append(button("credentials", () => zoneEditor(data)));
    if (has("backups.read")) controls.append(link("r2", "/admin?tab=backups"));
    body.append(controls);
  }
  async function load() {
    const requested = ++generation;
    const data = await request("/zones");
    if (!isCurrent(requested)) return;
    zones = data.items;
    selected = zones.find(item => selected?.id === item.id) || zones[0];
    renderHeading();
    await render();
  }
  void action(load)();
  return () => {
    disposed = true;
    clear();
  };
};
