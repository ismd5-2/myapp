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
    disposed = false,
    activeEditor;
  const heading = el("div", "", "cf-heading d-flex flex-wrap align-items-center gap-3 mb-5");
  const tabs = el("nav", "", "nav nav-line-tabs nav-line-tabs-2x gap-1 gap-sm-4 mb-5 flex-wrap");
  tabs.setAttribute("aria-label", t("title"));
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
      await work(event);
    } catch (error) {
      if (!disposed && error?.name !== "AbortError") App.toast(errorText(error), true);
    } finally {
      if (control instanceof HTMLButtonElement) control.disabled = false;
    }
  };
  const button = (key, work, primary = false) => {
    const item = el("button", t(key), "btn btn-sm " + (primary ? "btn-primary text-white" : "btn-light-primary"));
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
  const taskLink = item =>
    item.jobId && has("jobs.read") ? "/admin?tab=tasks&taskTab=queue&job=" + encodeURIComponent(item.jobId) : "";
  const summary = entries => {
    const list = el("dl", "", "row g-2");
    for (const [key, value] of entries) {
      list.append(el("dt", t(key), "col-12 col-md-4"), el("dd", display(value), "col-12 col-md-8 text-break"));
    }
    return list;
  };

  function zoneSummary(entries) {
    const list = el("dl", "", "cf-zone-summary mb-5");
    for (const [key, value] of entries) {
      const group = el("div", "", "border rounded p-4");
      const term = el("dt", t(key), "text-muted fs-7 fw-semibold mb-1");
      const detail = el("dd", display(value), "text-break text-gray-900 fs-5 fw-semibold mb-0");
      group.append(term, detail);
      list.append(group);
    }
    return list;
  }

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

  function editor(title, trigger, review, apply, record) {
    activeEditor?.dispose();
    const version = generation;
    const zoneId = selected?.id;
    const content = el("div");
    const values = el("fieldset", "", "row g-4");
    const details = el("div");
    const status = el("p", "", "text-danger mb-0 mt-3");
    status.setAttribute("role", "alert");
    const actions = el("div", "", "d-flex flex-wrap gap-3 mt-5");
    let plan;
    let pending = false;
    let view;
    const current = () =>
      activeEditor === view && view.element.isConnected && isCurrent(version) && selected?.id === zoneId;
    const showStep = next => {
      plan = next;
      values.classList.toggle("d-none", Boolean(next));
      details.hidden = !next;
      details.replaceChildren(...(next?.content || []));
      nextButton.hidden = Boolean(next);
      back.hidden = applyButton.hidden = !next;
      status.classList.add("d-none");
      status.textContent = "";
      if (next) details.focus();
    };
    const run = async (work, onSuccess, onError) => {
      if (pending || !current()) return;
      if (record && !plan && Array.from(values.elements).some(control => !control.reportValidity())) return;
      pending = true;
      const writing = record && plan;
      if (writing) body.inert = true;
      if (record) values.disabled = true;
      content.setAttribute("aria-busy", "true");
      for (const control of actions.children) control.disabled = true;
      if (record && !plan) {
        cancel.disabled = false;
        cancel.focus({ preventScroll: true });
      }
      status.classList.add("d-none");
      status.textContent = "";
      try {
        const result = await work();
        if (writing && isCurrent(version)) body.inert = false;
        if (current()) await onSuccess(result);
      } catch (error) {
        if (current()) {
          onError?.(error);
          status.classList.remove("d-none");
          status.textContent = errorText(error);
          App.toast(errorText(error), true);
        }
      } finally {
        pending = false;
        if (writing && isCurrent(version)) body.inert = false;
        values.disabled = false;
        content.removeAttribute("aria-busy");
        for (const control of actions.children) control.disabled = false;
      }
    };
    const nextButton = button("preview", () => run(() => review(zoneId), showStep), true);
    const back = button("review_back", () => {
      showStep(null);
      values.querySelector("input:not([readonly]), select, textarea")?.focus();
    });
    const applyButton = button(
      "apply_plan",
      () =>
        run(
          () => apply(plan.data, zoneId),
          async finish => {
            view.dispose();
            await finish?.();
            if (!trigger?.isConnected && isCurrent(version)) {
              const next = record && body.querySelector('[data-dns-edit="' + CSS.escape(record.id) + '"]');
              (next || body.querySelector("button"))?.focus({ preventScroll: true });
            }
          },
          error => {
            if (error.status === 409) showStep(null);
          }
        ),
      true
    );
    const cancel = button("cancel", () => view.dispose());
    actions.append(nextButton, back, applyButton, cancel);
    details.tabIndex = -1;
    content.append(values, details, status, actions);
    const onClose = () => {
      content.querySelectorAll('input[type="password"]').forEach(control => (control.value = ""));
      if (activeEditor === view) activeEditor = null;
      content.remove();
    };
    if (record) {
      view = inlineEditor(record, trigger, content, onClose);
      content.addEventListener("keydown", event => {
        if (event.key === "Escape" && !event.isComposing && !cancel.disabled) {
          event.stopPropagation();
          cancel.click();
        }
      });
    } else {
      body.append(content);
      view = App.editors.open(content, {
        title: [t(title), display(selected?.name)].filter(value => value !== "—").join(" · "),
        record: true,
        trigger,
        onClose
      });
    }
    activeEditor = view;
    showStep(null);
    queueMicrotask(() => {
      if (current())
        values.querySelector("input:not([readonly]):not([type=file]), select, textarea, input[type=file]")?.focus();
    });
    return values;
  }

  function clear() {
    activeEditor?.dispose();
    body.inert = false;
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
      picker.classList.add("mw-350px", "flex-grow-1", "w-auto");
      picker.setAttribute("aria-label", t("zone"));
      picker.addEventListener(
        "change",
        action(async () => {
          selected = zones.find(zone => zone.id === picker.value);
          await render();
        })
      );
      heading.append(el("span", t("zone"), "fw-semibold text-muted"), picker, button("refresh", load));
    }
    if (fullAdmin) heading.append(button("connect", event => zoneEditor(null, event.currentTarget), true));
  }

  function zoneEditor(zone, trigger) {
    const controls = {};
    const box = editor(
      zone ? "credentials" : "connect",
      trigger,
      () => {
        const payload = {
          id: controls.id.value.trim(),
          revision: zone?.revision || 0,
          dnsEnabled: controls.dnsEnabled.checked,
          cacheEnabled: controls.cacheEnabled.checked
        };
        for (const key of ["readToken", "dnsToken", "cacheToken"]) {
          if (controls[key].value.trim()) payload[key] = controls[key].value.trim();
        }
        if (!/^[a-f0-9]{32}$/.test(payload.id)) throw new Error(t("invalid"));
        return {
          data: payload,
          content: [
            summary([
              ["zone_id", payload.id],
              ["dnsEnabled", state(payload.dnsEnabled ? "enabled" : "read_only")],
              ["cacheEnabled", state(payload.cacheEnabled ? "enabled" : "read_only")]
            ])
          ]
        };
      },
      async payload => {
        const item = await request("/zones", { method: "PUT", body: payload });
        return async () => {
          selected = item;
          App.toast(t("saved"));
          await load();
        };
      }
    );
    controls.id = label("zone_id", input("text", zone?.id || ""), box);
    controls.id.readOnly = Boolean(zone);
    for (const key of ["readToken", "dnsToken", "cacheToken"]) {
      controls[key] = label(key, input("password"), box);
      controls[key].autocomplete = "new-password";
      const stored = { readToken: zone?.hasReader, dnsToken: zone?.hasDnsToken, cacheToken: zone?.hasCacheToken };
      controls[key].placeholder = t(stored[key] ? "token_configured" : "token_missing");
    }
    controls.dnsEnabled = label("dnsEnabled", check(zone?.dnsEnabled), box);
    controls.cacheEnabled = label("cacheEnabled", check(zone?.cacheEnabled), box);
  }

  function makeTable({ id, columns, filters = {}, fetchPage, row }) {
    const wrap = el("div", "", "table-responsive");
    const grid = el("table", "", "table table-row-dashed align-middle gy-3");
    if (id === "admin.cloudflare-dns") wrap.classList.add("cf-dns-table");
    const head = grid.createTHead().insertRow();
    for (const key of columns) head.append(el("th", t(key), "text-nowrap"));
    const target = grid.createTBody();
    wrap.append(grid);
    body.append(wrap);
    const version = generation;
    table = App.ui.dataTable({
      tableId: id,
      mode: "page",
      search: id === "admin.cloudflare-dns",
      target,
      query: filters,
      isActive: () => isCurrent(version),
      fetchPage,
      beforeRender: () => {
        if (activeEditor?.row) activeEditor.dispose(false);
      },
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

  function recordValue(record) {
    if (record.type === "CAA" && record.data) return [record.data.flags, record.data.tag, record.data.value].join(" ");
    return record.content ?? JSON.stringify(record.data);
  }

  function formatRecord(record) {
    return [
      record.type,
      record.name,
      recordValue(record),
      record.priority != null ? t("priority") + " " + record.priority : "",
      t("ttl") + " " + (record.ttl === 1 ? t("automatic") : record.ttl),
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

  function recordPlan(title, trigger, input, record) {
    return editor(
      title,
      trigger,
      async id => {
        const plan = await request("/zones/" + id + "/preview", { method: "POST", body: input() });
        const content = [changeSummary(plan)];
        if (plan.details?.nginxOperation)
          content.push(
            summary(
              ["name", "host", "instance", "upstream", "certificate"].map((key, index) => [
                key,
                plan.details[["hostname", "host", "instance", "upstream", "tlsProfile"][index]]
              ])
            )
          );
        const confirmation = plan.details?.confirmation;
        const control = confirmation
          ? label("confirmation", document.createElement("input"), content[0], "d-block")
          : null;
        if (control) {
          control.className = "form-control";
          control.placeholder = confirmation;
        }
        return { content, data: { plan, control } };
      },
      async ({ plan, control }, id) => {
        if (control && control.value.trim() !== plan.details.confirmation) throw new Error(t("confirmation"));
        const result = await request("/zones/" + id + "/operations/" + plan.id, {
          method: "POST",
          body: { confirmed: true, hostname: control?.value.trim() || "" }
        });
        return async () => {
          App.toast(state(result.state), ["failed", "unknown"].includes(result.state));
          if (["site", "import"].includes(plan.action) || result.state === "unknown") {
            tab = "history";
            await render();
          } else await table?.refresh();
        };
      },
      record
    );
  }

  function changeSummary(plan) {
    const content = el("div", "", "cf-dns-summary");
    const after = ["saved", "ready"].includes(plan.state) ? plan.after : plan.desired;
    for (const [key, records] of [
      ["before", plan.before],
      ["after", after]
    ]) {
      const block = el("div", "", "rounded p-3 mb-3 " + (key === "after" ? "bg-light-primary" : "bg-light"));
      block.append(
        el("h3", t(key), "fs-6"),
        el("pre", (records || []).map(formatRecord).join("\n") || "—", "text-wrap text-break bg-transparent m-0 p-0")
      );
      content.append(block);
    }
    return content;
  }

  function proxyBadge(record) {
    return el(
      "span",
      t(record.proxied ? "proxied" : "dns_only"),
      "badge " + (record.proxied ? "badge-light-warning" : "badge-light")
    );
  }

  function inlineEditor(record, trigger, content, onClose) {
    // DataTables copies the cells into a new row in paged mode. Use the live trigger.
    const row = trigger.closest("tr");
    const cells = Array.from(row.cells);
    const cell = el("td", "", "cf-dns-editor");
    cell.colSpan = cells.length;
    const header = el("div", "", "d-flex flex-wrap gap-3 align-items-center mb-3");
    header.append(
      el("span", record.type, "badge badge-light-primary"),
      el("strong", record.name, "text-break text-gray-900"),
      proxyBadge(record)
    );
    content.prepend(header);
    cell.append(content);
    row.replaceChildren(cell);
    return {
      element: content,
      row,
      dispose(restoreFocus = true) {
        onClose();
        row.replaceChildren(...cells);
        if (restoreFocus) trigger.focus({ preventScroll: true });
      }
    };
  }

  function editRecord(record, trigger) {
    const box = recordPlan(
      "edit",
      trigger,
      () => {
        const payload = { type: record.type, name: name.value.trim(), ttl: ttl.value || 1 };
        if (priority) payload.priority = priority.value;
        if (flags) payload.data = { flags: flags.value, tag: tag.value.trim(), value: value.value };
        else payload.content = value.value;
        return { action: "edit", recordId: record.id, record: payload };
      },
      record
    );
    const name = label("name", input("text", record.name), box, "col-12 col-lg-4");
    name.required = true;
    const long = ["TXT", "CAA"].includes(record.type);
    const value = label(
      "value",
      long ? textarea(record.data?.value ?? record.content) : input("text", record.content),
      box,
      "col-12 col-lg-5"
    );
    value.required = true;
    if (long) {
      value.rows = 2;
      value.dataset.uiAutosize = "";
    }
    const ttl = label(
      "ttl",
      input("number", record.proxied || record.ttl === 1 ? "" : record.ttl),
      box,
      "col-12 col-sm-6 col-lg-3"
    );
    ttl.placeholder = t("automatic");
    ttl.disabled = Boolean(record.proxied);
    ttl.min = "60";
    ttl.max = "86400";
    if (!ttl.disabled) ttl.after(el("span", t("ttl_hint"), "form-text d-block"));
    let priority, flags, tag;
    if (record.type === "MX") {
      priority = label("priority", input("number", record.priority ?? 10), box, "col-12 col-sm-6 col-lg-3");
      priority.required = true;
      priority.min = "0";
      priority.max = "65535";
    }
    if (record.type === "CAA") {
      flags = label("flags", input("number", record.data?.flags ?? 0), box, "col-6 col-lg-3");
      flags.required = true;
      flags.min = "0";
      flags.max = "255";
      tag = label("tag", input("text", record.data?.tag || "issue"), box, "col-6 col-lg-3");
      tag.required = true;
      tag.maxLength = 15;
    }
  }

  function recordEditor(subdomain, trigger) {
    let site = null;
    const box = recordPlan(subdomain ? "subdomain" : "add", trigger, () => {
      if (mode?.value === "site" && !site) throw new Error(t("site_configuration"));
      return {
        action: mode?.value === "site" ? "site" : "create",
        site: mode?.value === "site" ? site() : undefined,
        record: {
          type: type.value,
          name: name.value.trim(),
          content: content.value,
          ttl: ttl.value,
          proxied: proxy.checked,
          priority: priority.value,
          data: { flags: flags.value, tag: caaTag.value.trim(), value: content.value }
        }
      };
    });
    const type = label("type", select((subdomain ? types.slice(0, 3) : types).map(type => [type, type])), box);
    const name = label("name", input("text"), box);
    const content = label("value", textarea(), box);
    const ttl = label("ttl", input("number", "1"), box);
    const proxy = label("proxied", check(false), box);
    const priority = label("priority", input("number", "10"), box);
    const flags = label("flags", input("number", "0"), box);
    const caaTag = label("tag", input("text", "issue"), box);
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
      proxy.closest("label").hidden = !types.slice(0, 3).includes(type.value);
      if (proxy.closest("label").hidden) proxy.checked = false;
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
  }

  async function exportDns() {
    const name = selected.name;
    const version = generation;
    const data = await request(scoped("/export"));
    if (!isCurrent(version)) return;
    const href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const download = el("a");
    download.href = href;
    download.download = "dns-" + name + ".json";
    download.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  function importDns(trigger) {
    let snapshot;
    const selectedRows = [];
    const box = recordPlan("import", trigger, () => {
      const records = selectedRows.filter(row => row.control.checked).map(row => row.item);
      if (snapshot?.zone !== selected.id || !records.length || records.length > 25)
        throw new Error(t("import_selection"));
      return { action: "import", zone: snapshot.zone, records };
    });
    const file = label("import_file", input("file"), box, "col-12");
    file.accept = ".json,application/json";
    const description = el("p", t("import_help"), "col-12");
    const list = el("div", "", "col-12");
    box.append(description, list);
    file.addEventListener(
      "change",
      action(async () => {
        const current = file.files[0];
        list.replaceChildren();
        selectedRows.length = 0;
        snapshot = undefined;
        if (!current) return;
        if (current.size > 10 * 1024 * 1024) throw new Error(t("invalid"));
        let data;
        try {
          data = JSON.parse(await current.text());
        } catch {
          throw new Error(t("invalid"));
        }
        if (!file.isConnected || file.files[0] !== current) return;
        if (
          data?.version !== 1 ||
          data.zone !== selected.id ||
          !Array.isArray(data.records) ||
          data.records.length > 2000
        )
          throw new Error(t("import_selection"));
        if (
          data.records.some(
            item =>
              !item ||
              typeof item !== "object" ||
              !types.includes(item.type) ||
              typeof item.name !== "string" ||
              (item.change && !["upsert", "delete"].includes(item.change))
          )
        )
          throw new Error(t("invalid"));
        snapshot = data;
        for (const record of data.records) {
          const item = { ...record, change: record.change || "upsert" };
          const control = check(false);
          const row = el("label", "", "d-flex gap-2 align-items-start py-2 border-bottom");
          row.append(control, el("span", t(item.change) + " · " + formatRecord(item).slice(0, 240), "text-break"));
          selectedRows.push({ control, item });
          list.append(row);
        }
      })
    );
  }

  function detailsDialog(title, trigger, content) {
    activeEditor?.dispose();
    body.append(content);
    const modal = App.editors.open(content, {
      title: t(title),
      record: true,
      trigger,
      onClose: () => {
        if (activeEditor === modal) activeEditor = null;
        content.remove();
      }
    });
    activeEditor = modal;
  }

  async function dnsDetails(path, item, version, trigger) {
    const data = await request(path + "/" + item.id + "/diagnostics", { signal: aborter.signal });
    if (!isCurrent(version)) return;
    const report = el("div");
    report.append(
      summary([
        ["name", data.record.name],
        ["value", formatRecord(data.record)],
        ["time", App.formatDateTime(data.checkedAt)],
        ["dnssec", data.dnssec.value || state(data.dnssec.state)],
        ["tls", data.tls.value || state(data.tls.state)]
      ])
    );
    for (const [key, results] of [
      ["authoritative_dns", data.authoritative],
      ["public_dns", data.recursive]
    ]) {
      report.append(el("h3", t(key), "fs-6"));
      report.append(
        results.length
          ? el(
              "pre",
              results
                .map(
                  r => r.server + " · " + data.type + " · " + (r.answers ? JSON.stringify(r.answers) : state(r.state))
                )
                .join("\n"),
              "text-wrap text-break"
            )
          : el("p", t("unavailable"), "text-muted")
      );
    }
    if (data.web)
      report.append(
        summary([
          ["https_status", data.web.status || state(data.web.state)],
          ["certificate_expires", data.web.certificateExpires],
          ["ray", data.web.ray]
        ])
      );
    if (navigator.clipboard?.writeText)
      report.append(
        button("copy_result", async () => {
          const text = report.cloneNode(true);
          text.lastElementChild.remove();
          const lines = [...text.querySelectorAll("dt, dd, h3, pre, p")].map(node => node.textContent);
          await navigator.clipboard.writeText(lines.join("\n"));
          App.toast(t("copied"));
        })
      );
    detailsDialog("check_dns", trigger, report);
  }

  function showDns(version) {
    const canWrite = fullAdmin && selected.dnsEnabled;
    const tools = el("div", "", "cf-dns-tools d-flex align-items-center flex-wrap gap-2 mb-4");
    tools.append(el("h3", t("records"), "fs-5 mb-0 me-auto"));
    if (canWrite) {
      tools.append(
        button("add", event => recordEditor(false, event.currentTarget), true),
        button("subdomain", event => recordEditor(true, event.currentTarget))
      );
      const files = App.actionMenu(
        [
          { label: t("import"), action: () => importDns(files.querySelector(".dropdown-toggle")) },
          { label: t("export"), action: action(exportDns) }
        ],
        { label: t("files") }
      );
      tools.append(files);
    } else {
      tools.append(el("span", t("read_only"), "badge badge-light"));
      if (fullAdmin) tools.append(button("export", exportDns));
    }
    const controls = el("div", "", "cf-dns-filters d-flex flex-wrap gap-2 mb-4");
    const recordType = select([["", t("all_types")], ...types.map(type => [type, type])]);
    const proxy = select([
      ["", t("all_status")],
      ["true", t("proxied")],
      ["false", t("dns_only")]
    ]);
    for (const [control, key] of [
      [recordType, "type"],
      [proxy, "proxy"]
    ]) {
      control.classList.add("form-select-sm", "w-auto");
      control.setAttribute("aria-label", t(key));
      controls.append(control);
    }
    body.append(tools, controls);
    const path = scoped("/records");
    const handle = makeTable({
      id: "admin.cloudflare-dns",
      columns: ["type", "name", "value", "ttl", "proxy", "actions"],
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
        const buttons = el("div", "", "d-flex gap-2 align-items-center");
        const supported = types.includes(item.type);
        const actions = [];
        if (supported) {
          actions.push({
            label: t("check_dns"),
            action: action(event =>
              dnsDetails(path, item, version, event.currentTarget.closest(".dropdown").querySelector("button"))
            )
          });
        }
        if (canWrite && supported) {
          const edit = button("edit_row", event => editRecord(item, event.currentTarget));
          edit.dataset.dnsEdit = item.id;
          edit.setAttribute("aria-label", t("edit") + " " + item.name + " " + item.type);
          buttons.append(edit);
          if (item.proxiable && types.slice(0, 3).includes(item.type))
            actions.push({
              label: t(item.proxied ? "disable_proxy" : "enable_proxy"),
              action: action(() => preview({ action: "proxy", recordId: item.id, enabled: !item.proxied }))
            });
          actions.push(
            { divider: true },
            { label: t("delete"), danger: true, action: action(() => preview({ action: "delete", recordId: item.id })) }
          );
        }
        if (actions.length) {
          const menu = App.actionMenu(actions, { label: t("actions"), fixed: true });
          buttons.append(menu);
        }
        const value = el("div", display(recordValue(item)), "cf-dns-value font-monospace");
        if (item.priority != null)
          value.append(el("span", t("priority") + " " + item.priority, "d-block text-muted fs-8 mt-1"));
        const ttl = el("span", item.ttl === 1 ? t("automatic") : display(item.ttl));
        ttl.prepend(el("span", t("ttl") + " ", "cf-dns-label text-muted"));
        return tr([
          el("span", item.type, "badge badge-light-primary"),
          el("span", item.name, "fw-semibold text-gray-900"),
          value,
          ttl,
          proxyBadge(item),
          actions.length ? buttons : "—"
        ]);
      }
    });
    const search = body.querySelector('input[type="search"]');
    if (search) {
      search.classList.remove("mb-3", "mw-350px");
      controls.prepend(search);
    }
    for (const control of [recordType, proxy])
      control.addEventListener(
        "change",
        action(() => handle.reload())
      );
    return handle.ready;
  }

  function historyDetails(item, trigger) {
    const report = changeSummary(item);
    const task = taskLink(item);
    const nginx = item.progress?.nginx;
    report.append(
      summary([
        ["status", state(item.state)],
        ["time", App.formatDateTime(item.updatedAt || item.createdAt)],
        ...(nginx ? [["nginx_status", state(nginx)]] : []),
        ...(item.error ? [["last_error", state(item.error)]] : [])
      ])
    );
    if (item.action === "purge") {
      const accepted = item.progress?.accepted || 0;
      const urls = item.details?.urls || [];
      report.append(
        summary([
          ["accepted", accepted + " / " + urls.length],
          ["content_status", t("content_unverified")]
        ])
      );
      const batches = item.progress?.observations || [];
      if (batches.length)
        report.append(
          el(
            "pre",
            batches
              .map((batch, i) => i + 1 + " · " + batch.count + " · " + App.formatDateTime(batch.acceptedAt))
              .join("\n"),
            "text-wrap"
          )
        );
      if (accepted && has("cloudflare.cache.purge")) {
        const controls = el("div", "", "row g-3");
        const url = label("verify_url", select(urls.slice(0, accepted).map(url => [url, url])), controls, "col-12");
        const etag = label("expected_etag", input("text"), controls, "col-12");
        const result = el("div", "", "col-12");
        result.setAttribute("aria-live", "polite");
        const path = scoped("/operations/" + encodeURIComponent(item.id) + "/verify-cache");
        controls.append(
          button("verify_cache", async () => {
            result.replaceChildren();
            const expected = etag.value.trim();
            const data = await request(path, { method: "POST", body: { url: url.value, etag: expected } });
            if (!report.isConnected) return;
            result.replaceChildren(
              summary([
                ["content_status", state(data.contentVerification)],
                ["https_status", data.status || state(data.state)],
                ["expected_etag", expected],
                ["observed_etag", data.etag],
                ["cache_header", data.cacheStatus],
                ["time", App.formatDateTime(data.checkedAt)]
              ])
            );
          }),
          result
        );
        report.append(controls);
      }
    }
    if (item.action === "import" && item.state === "saved") {
      const output = el("pre", "", "text-wrap text-break mt-3");
      output.setAttribute("aria-live", "polite");
      const path = scoped("/operations/" + encodeURIComponent(item.id) + "/verify-dns");
      report.append(
        button("public_dns", async () => {
          const data = await request(path);
          if (report.isConnected)
            output.textContent = [
              App.formatDateTime(data.checkedAt),
              ...data.rows.map(row =>
                [row.name, row.type, state(row.state), row.answers ? JSON.stringify(row.answers) : ""]
                  .filter(Boolean)
                  .join(" · ")
              )
            ].join("\n");
        }),
        output
      );
    }
    if (task) report.append(link("task", task));
    detailsDialog("details", trigger, report);
  }

  function showHistory(version) {
    const path = scoped("/history");
    const stateFilter = select([
      ["", t("all_status")],
      ...["saved", "ready", "queued", "running", "failed", "unknown"].map(key => [key, t(key)])
    ]);
    const filters = el("div", "", "row g-3 mb-4");
    label("status", stateFilter, filters, "col-12 col-md-4");
    const operation = label(
      "operation",
      select([
        ["", t("all_operations")],
        ...["create", "edit", "proxy", "delete", "restore", "site", "purge", "import"].map(key => [key, t(key)])
      ]),
      filters,
      "col-12 col-md-4"
    );
    const hostname = label("name", input("search"), filters, "col-12 col-md-4");
    const actor = label("actor", input("search"), filters, "col-12 col-md-4");
    const from = label("date_from", input("date"), filters, "col-6 col-md-4");
    const until = label("date_until", input("date"), filters, "col-6 col-md-4");
    filters.append(button("apply_filters", () => handle.reload()));
    body.append(filters);
    const handle = makeTable({
      id: "admin.cloudflare-history",
      columns: ["time", "actor", "operation", "status", "actions"],
      fetchPage: ({ page, limit, signal }) =>
        request(
          path +
            "?" +
            new URLSearchParams({
              page,
              perPage: limit,
              state: stateFilter.value,
              action: operation.value,
              hostname: hostname.value,
              actor: actor.value,
              from: from.value,
              until: until.value
            }),
          { signal }
        ),
      row: item => {
        const actions = [
          {
            label: t("details"),
            action: event =>
              historyDetails(item, event?.currentTarget?.closest(".dropdown")?.querySelector(".dropdown-toggle"))
          }
        ];
        const task = taskLink(item);
        if (task) actions.push({ label: t("task"), href: task });
        const dnsOperation = ["create", "edit", "proxy", "delete", "restore", "import"].includes(item.action);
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
        zoneSummary([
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
      zoneSummary([
        ["zone", data.name],
        ["status", overview.status || state(data.overview.state)],
        ["plan", overview.plan],
        ["setup", overview.setup],
        ["dnsEnabled", state(data.dnsEnabled ? "enabled" : "read_only")],
        ["cacheEnabled", state(data.cacheEnabled ? "enabled" : "read_only")]
      ])
    );
    if (overview.checkedAt)
      body.append(el("p", t("time") + " · " + App.formatDateTime(overview.checkedAt), "text-muted fs-7"));
    if (data.overview.state !== "confirmed") body.append(el("p", state(data.overview.state), "text-muted"));
    const controls = el("div", "", "d-flex flex-wrap gap-3");
    controls.append(
      button("dns", () => {
        tab = "dns";
        return render();
      })
    );
    controls.append(
      button("check_connection", async event => {
        const trigger = event.currentTarget;
        const checked = await request(scoped("/connection"), { signal: aborter.signal });
        if (!isCurrent(version)) return;
        detailsDialog(
          "check_connection",
          trigger,
          summary([
            ["zone", data.name],
            ["time", App.formatDateTime(checked.checkedAt)],
            ["status", state(checked.overview.state)],
            ["dns_read", state(checked.dnsRead.state)],
            ["dnsToken", state(checked.dnsToken.state)],
            ["dnsEnabled", state(checked.dnsWrite.state)],
            ["cacheEnabled", state(checked.cache.state)]
          ])
        );
      })
    );
    if (fullAdmin) controls.append(button("credentials", event => zoneEditor(data, event.currentTarget)));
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
