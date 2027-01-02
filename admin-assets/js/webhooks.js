"use strict";
window.renderWebhooks = async (host, vi, has, isActive = () => true) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (path = "", options) => (await App.request("/api/admin/core/webhooks" + path, options)).data;
  const writable = has("webhooks.write");
  let destroyed = false,
    optionGeneration = 0,
    endpointInfinite = null,
    deliveryInfinite = null,
    editing = null;
  const t = (key, vars) => App.t(`frontend.webhooks.${key}`, vars);
  const date = value => App.formatDateTime(value, vi ? "vi-VN" : "en-US");
  const number = new Intl.NumberFormat(vi ? "vi-VN" : "en-US");
  const root = node("div", "", "webhook-dashboard");
  host.append(root);
  const live = () => !destroyed && root.isConnected && isActive();
  const report = error => {
    if (live() && error?.name !== "AbortError") App.toast(error.message, true);
  };
  const button = (label, action, cls = "btn-light-primary", icon = "") => {
    const el = node("button", label, "btn btn-sm " + cls);
    el.type = "button";
    el.onclick = action;
    if (icon) {
      const glyph = node("i", "", "ki-outline ki-" + icon);
      glyph.setAttribute("aria-hidden", "true");
      el.prepend(glyph);
    }
    return el;
  };
  const states = {
    delivered: [t("delivered"), "success"],
    failed: [App.t("frontend.admin_updates.failed"), "danger"],
    retry: [t("retry"), "warning"],
    running: [t("running"), "primary"],
    queued: [t("queued"), "info"],
    cancelled: [App.t("frontend.admin_operations.cancelled"), "secondary"]
  };
  const badge = status => node("span", states[status][0], "badge badge-light-" + states[status][1]);
  const overview = node("section", "", "wh-overview");
  const overviewHeader = node("div", "", "admin-view-heading");
  const total = node("h3", t("last_day"), "fs-5 me-auto mb-0");
  const stamp = node("span", "", "text-muted fs-8");
  const reload = button(App.t("login_security.refresh"), () => refresh(), "btn-light", "arrows-circle");
  overviewHeader.append(total, stamp, reload);
  const distribution = node("div", "", "wh-distribution");
  distribution.setAttribute("aria-hidden", "true");
  const metrics = node("div", "", "wh-metrics");
  const counters = {};
  for (const [status, [label]] of Object.entries(states)) {
    const metric = button("", () => showHistory(null, status), "wh-metric");
    const count = node("strong", "—");
    const segment = node("span");
    metric.dataset.status = segment.dataset.status = status;
    metric.title = t("filter_day", { status: label });
    metric.setAttribute("aria-controls", "webhook-history");
    metric.append(node("span", label), count);
    distribution.append(segment);
    metrics.append(metric);
    counters[status] = { count, segment };
  }
  overview.append(overviewHeader, distribution, metrics);
  root.append(overview);
  const trends = node("details", "", "wh-trends");
  const chart = node("div", "", "wh-bars");
  const caption = node("div", t("trend_hint"), "fs-7 text-muted my-3");
  const range = node("div", "", "d-flex gap-2 align-items-center flex-wrap mt-3");
  const readout = node("div", "", "fs-7 fw-semibold mt-3");
  readout.setAttribute("aria-live", "polite");
  let trendDays = 7,
    trendRequest;
  trends.append(node("summary", t("trends"), "fw-semibold cursor-pointer"), range, caption, chart, readout);
  overview.append(trends);
  for (const days of [7, 30]) {
    const btn = button(
      t("days", { days }),
      () => {
        trendDays = days;
        void loadTrends();
      },
      "btn-light"
    );
    btn.dataset.days = days;
    range.append(btn);
  }
  range.append(node("span", t("success_rate"), "wh-key wh-rate"), node("span", t("latency"), "wh-key wh-latency"));
  async function loadTrends() {
    if (!trends.open || !live()) return;
    trendRequest?.abort();
    const controller = (trendRequest = new AbortController());
    for (const btn of range.querySelectorAll("button")) {
      const active = Number(btn.dataset.days) === trendDays;
      btn.classList.toggle("btn-light", !active);
      btn.classList.toggle("btn-primary", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    readout.textContent = t("loading");
    chart.replaceChildren();
    try {
      const { days } = await request("/trends?days=" + trendDays, { signal: controller.signal });
      if (controller.signal.aborted || !live()) return;
      const peak = Math.max(1, ...days.map(row => row.latency || 0));
      const selected = days.findLast(row => row.total) || days.at(-1);
      for (const day of days) {
        const rate = day.total ? Math.round((day.delivered / day.total) * 1000) / 10 : null;
        const info =
          day.date +
          " · " +
          (rate === null
            ? t("no_samples")
            : number.format(rate) +
              "% (" +
              day.delivered +
              "/" +
              day.total +
              ") · " +
              (day.latency == null ? "—" : number.format(day.latency) + " ms"));
        const entry = node("button", "", "wh-day");
        entry.type = "button";
        entry.setAttribute("aria-label", info);
        entry.title = info;
        const bars = node("span", "", "wh-pair");
        for (const [key, height] of [
          ["rate", rate],
          ["latency", day.latency === null ? null : (day.latency * 100) / peak]
        ]) {
          const bar = node("span", "", "wh-" + key);
          if (height != null) bar.style.height = Math.max(2, height) + "%";
          bars.append(bar);
        }
        entry.append(bars, node("span", day.date.slice(-2), "fs-8"));
        entry.onfocus =
          entry.onmouseenter =
          entry.onclick =
            () => {
              chart.querySelector(".is-selected")?.classList.remove("is-selected");
              entry.classList.add("is-selected");
              readout.textContent = info;
            };
        chart.append(entry);
        if (day === selected) entry.onclick();
      }
    } catch (error) {
      if (live() && !controller.signal.aborted) readout.textContent = t("summary_unavailable");
    }
  }
  trends.ontoggle = () => (trends.open ? void loadTrends() : trendRequest?.abort());
  async function loadSummary() {
    try {
      const { counts, asOf } = await request("/summary");
      if (!live()) return;
      const sum = Object.values(counts).reduce((a, b) => a + b, 0);
      total.textContent = t("volume", { total: number.format(sum) });
      stamp.textContent = t("as_of", { date: date(asOf) });
      for (const [status, { count, segment }] of Object.entries(counters)) {
        count.textContent = number.format(counts[status]);
        segment.style.flexGrow = counts[status];
      }
    } catch (error) {
      if (!live()) return;
      total.textContent = t("last_day");
      stamp.textContent = t("summary_unavailable");
      for (const { count, segment } of Object.values(counters)) {
        count.textContent = "—";
        segment.style.flexGrow = 0;
      }
      report(error);
    }
  }

  const form = node("form", "", "wh-editor");
  form.hidden = true;
  const grid = node("div", "", "row g-4");
  const controls = {};
  for (const [key, label, type, value] of [
    ["name", App.t("frontend.webhooks.endpoint_name"), "text", ""],
    ["url", "URL (HTTP/HTTPS)", "url", ""],
    ["events", App.t("frontend.webhooks.events"), "text", ""],
    ["timeoutSeconds", App.t("frontend.webhooks.timeout_1_30_seconds"), "number", "10"],
    ["maxAttempts", App.t("frontend.webhooks.maximum_attempts_1_10"), "number", "5"]
  ]) {
    const col = node("div", "", key === "events" ? "col-12" : "col-md-6");
    const control = node("input", "", "form-control");
    control.type = type;
    control.defaultValue = value;
    control.required = true;
    control.id = "webhook-" + key;
    if (key === "name" || key === "url") control.maxLength = key === "url" ? 2048 : 100;
    if (type === "number") {
      control.min = 1;
      control.max = key === "timeoutSeconds" ? 30 : 10;
    }
    const labelNode = node("label", label, "form-label");
    labelNode.htmlFor = control.id;
    col.append(labelNode, control);
    if (key === "events") {
      control.dataset.uiTags = "csv";
      control.placeholder = t("add_events");
      control.autocomplete = "off";
    }
    if (key === "url" || key === "events") {
      const hint = node("div", t(key + "_hint"), "text-muted fs-7 mt-2");
      hint.id = control.id + "-hint";
      control.setAttribute("aria-describedby", hint.id);
      col.append(hint);
    }
    grid.append(col);
    controls[key] = control;
  }
  const eventName = /^[a-z][a-z0-9_.:-]{2,140}$/i;
  const known = node("datalist");
  known.id = "webhook-known-events";
  const enabledLabel = node("label", "", "form-check form-switch form-check-custom mt-5");
  const enabled = node("input", "", "form-check-input me-3");
  enabled.type = "checkbox";
  enabled.defaultChecked = true;
  enabledLabel.append(enabled, node("span", t("enable_endpoint"), "form-check-label"));
  const save = node("button", t("create_endpoint"), "btn btn-sm btn-primary");
  save.type = "submit";
  const actions = node("div", "", "d-flex gap-2 justify-content-end mt-5");
  actions.append(
    button(App.t("common.close"), () => App.editors.close(form), "btn-light"),
    save
  );
  const advanced = node("details", "", "wh-advanced border rounded p-4 mt-4");
  advanced.append(node("summary", t("advanced"), "fw-semibold cursor-pointer"));
  const fields = {};
  function field(key, kind, hint, example = "") {
    const wrap = node("div", "", "mt-4");
    const label = node("label", t(key), "form-label");
    const input = node(kind === "number" ? "input" : kind, "", kind === "select" ? "form-select" : "form-control");
    fields[key] = input;
    input.id = label.htmlFor = "webhook-" + key;
    input.dataset.uiNative = "true";
    if (kind === "textarea") {
      input.rows = 3;
      input.maxLength = 4096;
      input.spellcheck = false;
      input.placeholder = example;
      input.classList.add("font-monospace", "fs-7");
    }
    if (kind === "number") {
      input.type = "number";
      input.min = key === "probeMinutes" ? 1 : 0;
      input.max = key === "probeMinutes" ? 1440 : 50;
      input.required = true;
    }
    wrap.append(label, input);
    if (hint) {
      const help = node("div", t(hint), "fs-7 text-muted mt-2");
      input.setAttribute("aria-describedby", (help.id = input.id + "-hint"));
      wrap.append(help);
    }
    advanced.append(wrap);
    return wrap;
  }
  const presets = {
    n8n: { event: "{{event}}", eventId: "{{id}}", timestamp: "{{createdAt}}", data: "{{data}}" },
    make: { id: "{{id}}", type: "{{event}}", payload: "{{data}}" },
    discord: { content: "{{event}} · {{id}}", allowed_mentions: { parse: [] } },
    mcp: {
      jsonrpc: "2.0",
      method: "notifications/webhook",
      params: { id: "{{id}}", event: "{{event}}", data: "{{data}}" }
    }
  };
  field("preset", "select", "preset_hint");
  for (const [value, label] of [
    ["", t("manual")],
    ["n8n", "n8n"],
    ["make", "Make"],
    ["discord", "Discord"],
    ["mcp", t("mcp_bridge")]
  ])
    fields.preset.add(new Option(label, value));
  field("template", "textarea", "template_hint", '{"order":"{{data.id}}","event":"{{event}}"}');
  field("headers", "textarea", "headers_hint", '{"X-Team":"ops"}');
  field("conditions", "textarea", "conditions_hint", '[{"field":"data.total","op":"gt","value":100}]');
  const limits = node("div", "", "row g-3");
  for (const key of ["alertAfter", "pauseAfter", "probeMinutes"]) {
    const wrap = field(key, "number");
    wrap.className = "col-md-4";
    limits.append(wrap);
  }
  advanced.append(limits, node("div", t("limits_hint"), "text-muted fs-7 mt-3"));
  const json = value => (value == null ? "" : JSON.stringify(value, null, 2));
  let lastPreset = "";
  fields.preset.onchange = async () => {
    const selected = fields.preset.value;
    if (fields.template.value.trim() && !(await App.confirm(t("replace_template")))) {
      fields.preset.value = lastPreset;
      return;
    }
    lastPreset = selected;
    fields.template.value = json(presets[selected]);
  };
  function loadAdvanced(config = {}) {
    advanced.open = false;
    lastPreset = fields.preset.value = config.preset || "";
    fields.template.value = json(config.template);
    fields.conditions.value = json(config.conditions?.length ? config.conditions : null);
    fields.headers.value = json(Object.keys(config.headers || {}).length ? config.headers : null);
    for (const key of ["alertAfter", "pauseAfter", "probeMinutes"])
      fields[key].value = config[key] ?? (key === "probeMinutes" ? 5 : 0);
  }
  function readAdvanced() {
    const config = { preset: fields.preset.value };
    for (const key of ["alertAfter", "pauseAfter", "probeMinutes"]) config[key] = Number(fields[key].value);
    if (config.pauseAfter && config.alertAfter > config.pauseAfter) throw new Error(t("limit_error"));
    for (const key of ["headers", "template", "conditions"]) {
      const input = fields[key];
      if (!input.value.trim()) continue;
      try {
        const value = JSON.parse(input.value);
        if (!value || typeof value !== "object" || Array.isArray(value) !== (key === "conditions")) throw new Error();
        config[key] = value;
      } catch {
        advanced.open = true;
        input.focus();
        throw new Error(t("bad_json", { field: t(key) }));
      }
    }
    return config;
  }
  advanced.addEventListener(
    "invalid",
    () => {
      advanced.open = true;
    },
    true
  );
  form.append(grid, known, enabledLabel, advanced, actions);
  if (writable) root.append(form);
  let suggestions;
  async function loadEvents() {
    try {
      suggestions ||= request("/events");
      const { events } = await suggestions;
      if (!live()) return;
      const names = events.filter(name => eventName.test(name));
      if (controls.events.__tagify) controls.events.__tagify.whitelist = names;
      else {
        known.replaceChildren(...names.map(name => new Option(name, name)));
        controls.events.setAttribute("list", known.id);
      }
    } catch (error) {
      suggestions = null;
      report(error);
    }
  }
  // Rapid refocus can reopen Tagify before its delayed hide finishes. Rebind
  // the bundled widget's own listeners so a tap commits the entire suggestion.
  function bindSuggestions() {
    const tags = controls.events.__tagify;
    if (live() && !form.hidden && tags?.DOM.dropdown.isConnected) tags.dropdown.events.binding.call(tags);
  }
  function closeSuggestions() {
    const tags = controls.events.__tagify;
    tags?.off("dropdown:show", bindSuggestions);
    tags?.dropdown.hide();
  }
  function openEditor(item) {
    if (!writable || save.disabled) return;
    editing = item?._id;
    form.reset();
    loadAdvanced(item?.automation);
    if (item) {
      for (const [key, control] of Object.entries(controls))
        control.value = key === "events" ? item.events.join(",") : item[key];
      enabled.checked = item.enabled;
    }
    save.textContent = editing ? App.t("addons.public_note_save") : t("create_endpoint");
    form.hidden = false;
    App.editors.open(form, {
      record: true,
      title: editing ? t("edit_endpoint") : t("create_endpoint"),
      onClose() {
        closeSuggestions();
        form.hidden = true;
        editing = null;
        form.reset();
      }
    });
    App.adminUI.refresh(form);
    const tags = controls.events.__tagify;
    if (tags) {
      tags.on("dropdown:show", bindSuggestions);
      tags.settings.dropdown.caseSensitive = true;
      tags.DOM.input.setAttribute("aria-label", t("events"));
      tags.DOM.input.setAttribute("aria-describedby", controls.events.getAttribute("aria-describedby"));
      tags.loadOriginalValues(controls.events.value);
    }
    controls.name.focus();
    void loadEvents();
  }
  async function secretNotice(secret) {
    await App.alert(t("save_this_signing_secret_now_it_is_shown_only_once") + secret);
  }
  async function mutate(path, options, message) {
    if (!live()) return;
    try {
      const result = await request(path, options);
      if (!live()) return;
      App.toast(message);
      if (result?.secret) await secretNotice(result.secret);
      await refresh(!path.startsWith("/deliveries/") && !path.endsWith("/test"));
      return result;
    } catch (error) {
      report(error);
    }
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!writable || save.disabled || !form.checkValidity()) return;
    const events = [
      ...new Set(
        controls.events.value
          .split(",")
          .map(value => value.trim())
          .filter(Boolean)
      )
    ];
    if (!events.length || events.length > 50 || events.some(name => !eventName.test(name))) {
      App.toast(t("invalid_events"), true);
      return;
    }
    const body = {
      name: controls.name.value.trim(),
      url: controls.url.value.trim(),
      events,
      timeoutSeconds: Number(controls.timeoutSeconds.value),
      maxAttempts: Number(controls.maxAttempts.value),
      enabled: enabled.checked
    };
    try {
      body.automation = readAdvanced();
    } catch (error) {
      advanced.open = true;
      report(error);
      return;
    }
    let url;
    try {
      url = new URL(body.url);
    } catch {
      // Use the same guidance for malformed URLs and unsupported components.
    }
    if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      App.toast(t("url_hint"), true);
      controls.url.focus();
      return;
    }
    if (body.automation.preset && url.protocol !== "https:") {
      App.toast(t("https_only"), true);
      return;
    }
    save.disabled = true;
    try {
      const result = await request(editing ? "/" + editing : "", { method: editing ? "PATCH" : "POST", body });
      if (!live()) return;
      App.editors.close(form);
      App.toast(t("endpoint_saved"));
      if (result.secret) await secretNotice(result.secret);
      await refresh();
    } catch (error) {
      report(error);
    } finally {
      save.disabled = false;
    }
  });
  function section(title, headers, kind) {
    const panel = node("section", "", "wh-section wh-" + kind);
    const heading = node("h3", title, "fs-4 mb-0 me-auto");
    heading.tabIndex = -1;
    heading.id = "webhook-" + kind;
    const bar = node("div", "", "admin-view-heading w-100");
    bar.append(heading);
    const wrap = node("div", "", "table-responsive w-100");
    const table = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
    table.setAttribute("aria-labelledby", heading.id);
    const tr = table.createTHead().insertRow();
    for (const label of headers) {
      const header = node("th", label);
      header.scope = "col";
      tr.append(header);
    }
    const body = table.createTBody();
    wrap.append(table);
    panel.append(bar, wrap);
    root.append(panel);
    return { bar, body, heading };
  }
  const endpointTable = section(
    t("registered_endpoints"),
    [t("endpoint"), t("events"), App.t("login_security.state"), App.t("login_security.actions")],
    "endpoints"
  );
  endpointTable.bar.append(button(t("delivery_history"), focusHistory, "btn-light-primary", "arrow-down"));
  if (writable) {
    const create = button(t("create_endpoint"), () => openEditor(), "btn-primary", "plus");
    create.id = "webhook-create";
    create.setAttribute("aria-haspopup", "dialog");
    endpointTable.bar.append(create);
  }
  const deliveryTable = section(
    t("delivery_history"),
    [
      t("event_endpoint"),
      App.t("login_security.state"),
      "HTTP",
      t("attempts"),
      t("time"),
      App.t("login_security.actions")
    ],
    "history"
  );
  const toolbar = node("div", "", "wh-filters");
  function filter(key, label, options) {
    const field = node("div");
    const text = node("label", label, "visually-hidden");
    const select = node("select", "", "form-select form-select-sm");
    select.id = text.htmlFor = "webhook-filter-" + key;
    for (const [value, name] of options) select.append(new Option(name, value));
    field.append(text, select);
    toolbar.append(field);
    return select;
  }
  const endpointFilter = filter("endpoint", t("endpoint"), [["", t("all_endpoints")]]);
  const status = filter("status", App.t("login_security.state"), [
    ["", App.t("frontend.core_platform.all_statuses")],
    ...Object.entries(states).map(([key, [label]]) => [key, label])
  ]);
  const period = filter("period", t("time"), [
    ["", t("all_time")],
    ["24h", t("last_day")]
  ]);
  deliveryTable.bar.append(button(t("clear"), () => showHistory(), "btn-light"));
  deliveryTable.bar.after(toolbar);
  const selectedRows = new Set();
  const batch = button(
    "",
    async () => {
      const ids = Array.from(selectedRows);
      if (!ids.length || !(await App.confirm(t("batch_confirm", { count: ids.length })))) return;
      batch.disabled = true;
      try {
        const result = await request("/deliveries/replay", {
          method: "POST",
          body: { ids, confirm: true, batchId: crypto.randomUUID() }
        });
        if (!live()) return;
        clearSelected();
        App.toast(
          t("batch_result", { count: result.queued.length, skipped: result.skipped.length }),
          Boolean(result.skipped.length)
        );
        await refresh(false);
      } catch (error) {
        report(error);
      } finally {
        batch.disabled = false;
      }
    },
    "btn-primary"
  );
  batch.id = "webhook-batch";
  function updateSelected() {
    batch.hidden = !selectedRows.size;
    batch.textContent = t("batch", { count: selectedRows.size });
  }
  function clearSelected() {
    selectedRows.clear();
    deliveryTable.body.querySelectorAll(".wh-pick").forEach(box => {
      box.checked = false;
    });
    updateSelected();
  }
  if (writable) {
    deliveryTable.bar.append(batch);
    updateSelected();
  }
  function checkbox(item) {
    const box = node("input", "", "wh-pick form-check-input me-2");
    box.type = "checkbox";
    box.checked = selectedRows.has(item._id);
    box.setAttribute("aria-label", t("pick", { id: item._id }));
    box.onchange = () => {
      if (box.checked && selectedRows.size >= 10) {
        box.checked = false;
        App.toast(t("batch_limit"), true);
        return;
      }
      if (box.checked) selectedRows.add(item._id);
      else selectedRows.delete(item._id);
      updateSelected();
    };
    return box;
  }

  // Search on demand instead of fetching the whole endpoint inventory.
  const $ = window.jQuery;
  const remote = Boolean($?.fn.select2);
  const lookup = async term => {
    const query = new URLSearchParams({ search: term.trim(), limit: "20" });
    return request("/options?" + query.toString());
  };
  function selectEndpoint(item) {
    const id = item?._id || "";
    if (item) {
      const option = Array.from(endpointFilter.options).find(option => option.value === id);
      if (!option) endpointFilter.append(new Option(item.name, id));
      else if (option.text !== item.name) option.replaceWith(new Option(item.name, id));
    }
    endpointFilter.value = id;
    if (remote) $(endpointFilter).trigger("change.select2");
  }
  let fallbackSearch;
  if (remote) {
    endpointFilter.dataset.uiNative = "";
    $(endpointFilter)
      .select2({
        width: "100%",
        selectionCssClass: "form-select form-select-sm",
        language: {
          searching: () => App.t("ui_forms.searching"),
          errorLoading: () => t("lookup_error"),
          noResults: () => App.t("ui_forms.no_results")
        },
        ajax: {
          delay: 250,
          transport(params, success, failure) {
            if (!live()) return;
            const version = ++optionGeneration;
            const term = (params.data.term || "").trim();
            lookup(term)
              .then(({ items }) => {
                if (!live() || version !== optionGeneration) return;
                const results = items.map(item => ({ id: item._id, text: item.name }));
                if (!term) results.unshift({ id: "", text: t("all_endpoints") });
                success({ results });
              })
              .catch(error => {
                if (live() && version === optionGeneration) failure(error);
              });
            return {
              abort: () => {
                optionGeneration += 1;
              }
            };
          }
        }
      })
      .on("select2:select.webhooks", () => applyFilters());
    $(endpointFilter).data("select2").$selection.attr("aria-label", t("find_endpoint"));
  } else {
    fallbackSearch = node("input", "", "form-control form-control-sm mb-2");
    fallbackSearch.type = "search";
    fallbackSearch.maxLength = 100;
    fallbackSearch.placeholder = t("find_endpoint");
    fallbackSearch.setAttribute("aria-label", fallbackSearch.placeholder);
    endpointFilter.before(fallbackSearch);
    fallbackSearch.onchange = () => loadOptions();
    fallbackSearch.onkeydown = event => {
      if (event.key === "Enter") {
        event.preventDefault();
        void loadOptions();
      }
    };
  }
  async function loadOptions() {
    if (remote) return;
    const version = ++optionGeneration;
    try {
      const { items } = await lookup(fallbackSearch.value);
      if (!live() || version !== optionGeneration) return;
      const selected = { _id: endpointFilter.value, name: endpointFilter.selectedOptions[0]?.textContent };
      endpointFilter.replaceChildren(
        new Option(t("all_endpoints"), ""),
        ...items.map(item => new Option(item.name, item._id))
      );
      if (selected._id) selectEndpoint(selected);
    } catch (error) {
      if (version === optionGeneration) report(error);
    }
  }
  const deliveryFilters = () => ({ status: status.value, endpoint: endpointFilter.value, period: period.value });
  function applyFilters() {
    clearSelected();
    if (live()) void deliveryInfinite.reload(deliveryFilters());
  }
  function showHistory(item, state) {
    clearSelected();
    selectEndpoint(item);
    status.value = state || "";
    period.value = state ? "24h" : "";
    if (fallbackSearch) {
      fallbackSearch.value = "";
      void loadOptions();
    }
    void deliveryInfinite.reload({ ...deliveryFilters(), q: "" });
    focusHistory();
  }
  function focusHistory() {
    deliveryTable.heading.focus({ preventScroll: true });
    deliveryTable.heading.scrollIntoView({ block: "start" });
  }
  for (const field of [endpointFilter, status, period]) field.addEventListener("change", applyFilters);

  function openReceiver(item) {
    const path = "/api/integrations/webhooks/" + item._id;
    const current = item.inboundAction || "off";
    const choices = node("div", "", "d-flex flex-wrap gap-2");
    const panel = node("div", "", "wh-detail");
    panel.append(
      node("strong", item.name, "text-break"),
      identifier("POST", location.origin + path),
      node("p", t("inbound_hint"), "text-muted mb-0"),
      node("pre", '{"id":"order-123","data":{"total":120}}'),
      node("p", t("signature_hint"), "text-muted mb-0"),
      node("div", t("current_action", { mode: t("mode_" + current) }), "fw-semibold"),
      choices
    );
    for (const action of ["notify", "forward", "off"]) {
      if (current === "off" && action === "off") continue;
      const label = action === current ? t("rotate_inbound") : t("mode_" + action);
      choices.append(
        button(
          label,
          async () => {
            if (!(await App.confirm(t("inbound_confirm", { mode: t("mode_" + action) })))) return;
            App.editors.close(panel);
            await mutate("/" + item._id + "/inbound", { method: "POST", body: { action } }, t("updated"));
          },
          action === "off" ? "btn-light-danger" : "btn-light-primary"
        )
      );
    }
    root.append(panel);
    App.editors.open(panel, {
      record: true,
      title: t("incoming"),
      onClose() {
        panel.remove();
      }
    });
    receiverPanel = panel;
  }
  let receiverPanel;
  function endpointRow(item) {
    const row = node("tr");
    const identity = node("td");
    const seeHistory = () => showHistory(item);
    const history = button(item.name, seeHistory, "btn-link p-0 text-start fw-bold text-break");
    history.title = t("delivery_history");
    history.setAttribute("aria-label", t("history_for", { name: item.name }));
    identity.append(history, node("div", item.url, "text-muted fs-7 text-break"));
    const events = node("td");
    const tags = node("div", "", "d-flex flex-wrap gap-1");
    const tag = value => node("span", value, "badge badge-light text-break fw-semibold");
    tags.append(...item.events.slice(0, 2).map(tag));
    events.append(tags);
    if (item.events.length > 2) {
      const more = node("details", "", "mt-1");
      more.append(node("summary", t("more_events", { total: item.events.length - 2 }), "fs-8"));
      const rest = tags.cloneNode(false);
      rest.append(...item.events.slice(2).map(tag));
      more.append(rest);
      events.append(more);
    }
    const statusCell = node("td");
    statusCell.append(
      node(
        "span",
        item.enabled ? App.t("activity.enabled") : App.t("activity.disabled"),
        "badge badge-light-" + (item.enabled ? "success" : "secondary")
      )
    );
    if (item.automation?.preset) identity.append(node("span", item.automation.preset, "badge badge-light mt-2"));
    if (item.inboundAction && item.inboundAction !== "off")
      identity.append(node("span", t("incoming"), "badge badge-light-info mt-2 ms-1"));
    if (item.pausedUntil && item.enabled) {
      statusCell.replaceChildren(
        node("span", t("paused"), "badge badge-light-warning"),
        node("div", t("probe_at", { time: date(item.pausedUntil) }), "text-muted fs-7 mt-1")
      );
    }
    if (item.failureCount)
      statusCell.append(node("div", t("streak", { count: item.failureCount }), "fs-7 text-danger mt-1"));
    const actionCell = node("td");
    if (!writable) actionCell.append(button(t("history"), seeHistory));
    else
      actionCell.append(
        App.actionMenu(
          [
            { label: t("delivery_history"), action: seeHistory },
            { label: App.t("admin.edit"), action: () => openEditor(item) },
            { label: t("incoming"), action: () => openReceiver(item) },
            {
              label: t("test"),
              disabled: !item.enabled || Boolean(item.pausedUntil),
              action: async () => {
                if (item.enabled && (await mutate("/" + item._id + "/test", { method: "POST" }, t("test_queued"))))
                  seeHistory();
              }
            },
            {
              label: item.enabled ? App.t("frontend.admin.disable") : App.t("frontend.admin.enable"),
              action: async () => {
                if (item.enabled && !(await App.confirm(t("confirm_disable", { name: item.name })))) return;
                await mutate("/" + item._id, { method: "PATCH", body: { enabled: !item.enabled } }, t("updated"));
              }
            },
            {
              label: t("rotate_signing_secret"),
              action: async () => {
                if (await App.confirm(t("rotate_signing_secret_update_the_receiver_secret_to_continue_veri")))
                  await mutate("/" + item._id + "/rotate", { method: "POST" }, t("signing_secret_rotated"));
              }
            },
            ...(has("trash.write")
              ? [
                  { divider: true },
                  {
                    label: App.t("frontend.trash.move_webhook"),
                    danger: true,
                    action: async () => {
                      if (await App.confirm(App.t("frontend.trash.confirm_move_webhook")))
                        await mutate("/" + item._id, { method: "DELETE" }, App.t("frontend.trash.moved_to_trash"));
                    }
                  }
                ]
              : [])
          ],
          { label: App.t("login_security.actions"), fixed: true }
        )
      );
    row.append(identity, events, statusCell, actionCell);
    return row;
  }
  const detail = node("div", "", "wh-detail");
  detail.hidden = true;
  root.append(detail);
  let detailRequest;
  function identifier(label, value) {
    const line = node("div", "", "d-flex flex-wrap align-items-center gap-2");
    line.append(
      node("span", label, "text-muted fs-7"),
      node("code", value, "text-break"),
      button(t("copy"), () => App.copyText(value, { isActive: live }), "btn-light py-1")
    );
    return line;
  }
  async function openDetail(id) {
    detailRequest?.abort();
    const controller = new AbortController();
    detailRequest = controller;
    detail.hidden = false;
    detail.replaceChildren(node("p", t("loading"), "text-muted"));
    App.editors.open(detail, {
      record: true,
      title: t("delivery_details"),
      onClose() {
        detailRequest?.abort();
        detail.replaceChildren();
        detail.hidden = true;
      }
    });
    try {
      const item = await request("/deliveries/" + id, { signal: controller.signal });
      if (!live() || controller.signal.aborted) return;
      const title = node("div", "", "d-flex flex-wrap align-items-center gap-2");
      title.append(badge(item.status), node("strong", item.event, "fs-5 text-break"));
      detail.replaceChildren(
        title,
        node("div", item.endpointName + " · " + item.url, "text-break text-muted"),
        identifier(t("delivery_id"), item._id),
        identifier(t("event_id"), item.eventId)
      );
      if (item.lastError) detail.append(node("div", item.lastError, "text-danger text-break"));
      detail.append(node("h4", t("attempts"), "fs-5 mt-3 mb-0"));
      if (!item.history.length) detail.append(node("div", t("no_attempts"), "text-muted"));
      for (const entry of [...item.history].reverse()) {
        const attempt = node("details", "", "border rounded p-3");
        const code = entry.statusCode ? "HTTP " + entry.statusCode : t("no_response");
        attempt.append(
          node("summary", "#" + entry.attempt + " · " + code + " · " + entry.durationMs + " ms · " + date(entry.at))
        );
        if (entry.error) attempt.append(node("div", entry.error, "text-danger text-break mt-2"));
        attempt.append(node("pre", entry.response || t("empty_response"), "mb-0 mt-2"));
        attempt.open = entry.attempt === item.attempts;
        detail.append(attempt);
      }
      const payload = node("details");
      let body = item.body;
      try {
        body = JSON.stringify(JSON.parse(body), null, 2);
      } catch {
        // Retain the original text for legacy records.
      }
      payload.append(node("summary", t("payload")), node("pre", body, "mt-3 mb-0"));
      detail.append(payload);
    } catch (error) {
      if (!live() || controller.signal.aborted) return;
      report(error);
      detail.replaceChildren(button(App.t("table_presentation.retry"), () => openDetail(id)));
    }
  }
  function deliveryRow(item) {
    const row = node("tr");
    const identity = node("td", "", "text-break");
    identity.append(node("div", item.event, "fw-bold"), node("small", item.endpointName, "text-muted"));
    if (item.lastError) identity.append(node("div", item.lastError, "wh-error text-danger fs-7 mt-1"));
    const state = node("td");
    state.append(badge(item.status));
    const attempts = node("td", "", "fs-7");
    attempts.append(node("div", t("attempt_count", { used: item.attempts, max: item.maxAttempts })));
    if (item.attempts) attempts.append(node("small", item.durationMs + " ms", "text-muted"));
    const actions = node("td");
    const buttons = node("div", "", "d-flex gap-2 flex-wrap");
    buttons.append(button(App.t("login_security.details"), () => openDetail(item._id), "btn-light"));
    if (
      writable &&
      ["failed", "cancelled"].includes(item.status) &&
      !item.probeKey &&
      item.lastError !== "Webhook payload exceeds 8 KiB"
    ) {
      identity.firstChild.prepend(checkbox(item));
      const retry = button(t("replay"), async () => {
        retry.disabled = true;
        try {
          if (await App.confirm(t("replay_event_the_receiver_should_deduplicate_processing")))
            await mutate("/deliveries/" + item._id + "/retry", { method: "POST" }, t("replay_queued"));
        } finally {
          retry.disabled = false;
        }
      });
      buttons.append(retry);
    }
    actions.append(buttons);
    const code = node("td", item.statusCode || "—", "wh-code fw-semibold");
    row.append(identity, state, code, attempts, node("td", date(item.createdAt), "fs-7 text-muted"), actions);
    return row;
  }
  endpointInfinite = App.ui.dataTable({
    tableId: "admin.webhook-endpoints",
    target: endpointTable.body,
    searchLabel: t("endpoint_search"),
    emptyLabel: App.escapeHtml(t("no_endpoints")),
    mode: "cursor",
    search: true,
    isActive: live,
    fetchPage: ({ page, cursor, limit, query, signal, numbered }) => {
      const parameters = new URLSearchParams({
        limit,
        q: query.q || "",
        ...(numbered ? { page } : cursor ? { cursor } : {})
      });
      return request("/?" + parameters, { signal });
    },
    append: (items, { target }) => {
      for (const item of items) target.append(endpointRow(item));
    },
    onError: report
  });
  let selectionQuery = "";
  deliveryInfinite = App.ui.dataTable({
    tableId: "admin.webhook-deliveries",
    target: deliveryTable.body,
    searchLabel: t("delivery_search"),
    emptyLabel: App.escapeHtml(t("no_deliveries")),
    mode: "cursor",
    search: true,
    query: deliveryFilters(),
    isActive: live,
    fetchPage: ({ page, cursor, limit, query, signal, numbered }) => {
      const selection = JSON.stringify([query.q, query.status, query.period, query.endpoint, numbered ? page : null]);
      if (selectionQuery !== selection) clearSelected();
      selectionQuery = selection;
      const params = new URLSearchParams({
        limit,
        q: query.q || "",
        status: query.status || "",
        ...(query.period ? { period: query.period } : {}),
        endpoint: query.endpoint || "",
        ...(numbered ? { page } : { paged: "1", ...(cursor ? { cursor } : {}) })
      });
      return request("/deliveries?" + params, { signal });
    },
    append: (items, { target }) => {
      for (const item of items) target.append(deliveryRow(item));
    },
    onError: report
  });

  // Coalesce socket bursts, retaining a trailing refresh and any endpoint invalidation.
  let refreshTimer,
    refreshing,
    pending = false,
    includeEndpoints = false;
  async function refresh(endpoints = true) {
    if (!live()) return;
    clearTimeout(refreshTimer);
    refreshTimer = null;
    pending = true;
    includeEndpoints ||= endpoints;
    if (refreshing) return refreshing;
    reload.disabled = true;
    refreshing = (async () => {
      while (live() && pending) {
        pending = false;
        const updateEndpoints = includeEndpoints;
        includeEndpoints = false;
        const tasks = [deliveryInfinite.refresh(), loadSummary()];
        if (trends.open && endpoints) tasks.push(loadTrends());
        if (updateEndpoints) tasks.push(endpointInfinite.refresh(), loadOptions());
        await Promise.all(tasks);
      }
    })();
    try {
      await refreshing;
    } catch (error) {
      report(error);
    } finally {
      refreshing = null;
      reload.disabled = false;
    }
  }
  const onChange = change => {
    includeEndpoints ||= change?.endpoints !== false;
    if (!refreshTimer)
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void refresh(false);
      }, 250);
  };
  const cleanup = () => {
    if (destroyed) return;
    destroyed = true;
    optionGeneration += 1;
    clearTimeout(refreshTimer);
    detailRequest?.abort();
    closeSuggestions();
    trendRequest?.abort();
    if (receiverPanel) App.editors.close(receiverPanel);
    App.editors.close(detail);
    App.editors.close(form);
    if (remote) $(endpointFilter).off(".webhooks").select2("destroy");
    endpointInfinite?.destroy();
    deliveryInfinite?.destroy();
    App.socket?.off("core:webhooks", onChange);
    App.socket?.off("connect", onChange);
  };
  App.socket?.on("core:webhooks", onChange);
  App.socket?.on("connect", onChange);
  try {
    refreshing = Promise.all([endpointInfinite.ready, deliveryInfinite.ready, loadOptions(), loadSummary()]);
    await refreshing;
    refreshing = null;
    if (pending) await refresh(false);
  } catch (error) {
    cleanup();
    throw error;
  }
  if (!live()) cleanup();
  return cleanup;
};
