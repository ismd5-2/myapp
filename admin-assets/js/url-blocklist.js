"use strict";

window.renderUrlBlocklist = panel => {
  const endpoint = "/api/admin/security-defense/url-blocklist";
  const t = (key, values) => App.t(`url_blocklist.${key}`, values);
  const life = new AbortController();
  const layers = ["system", "nginx", "cloudflare"];
  const methods = ["*", "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "CONNECT", "TRACE"];
  const grants = JSON.parse(document.querySelector("[data-admin-root]")?.dataset.adminGrants || "[]");
  const hasGrant = grant => grants.includes("*") || grants.includes(grant);
  const writable = hasGrant("security.write");
  const nginxRead = hasGrant("nginx.read") && hasGrant("nginx.config.read");
  const nginxWrite = nginxRead && hasGrant("nginx.config.write");
  let data;
  let read;
  let dialog;
  let scheduled;
  let activeView = "summary";
  let statsRead;
  let statsChart;
  let blockedToday;
  const selection = new Set();
  const node = (tag, text = "", className = "") => {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = className;
    return element;
  };
  const request = async (path = "", method = "GET", body, signal = life.signal) => {
    const preview = [
      "/preview",
      "/whitelist/preview",
      "/bulk/preview",
      "/import/preview",
      "/suggestions/preview",
      "/edge/inspect"
    ].includes(path);
    if (
      method !== "GET" &&
      !preview &&
      (!(await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) || life.signal.aborted)
    )
      throw new DOMException("Cancelled", "AbortError");
    return (await App.request(endpoint + path, { method, body, signal })).data;
  };
  const report = error => {
    if (!life.signal.aborted && error?.name !== "AbortError") App.toast(error.message, true);
  };
  const button = (label, action, style = "btn-light-primary") => {
    const element = node("button", label, "btn btn-sm " + style);
    element.type = "button";
    element.addEventListener("click", async () => {
      element.disabled = true;
      try {
        await action();
      } catch (error) {
        report(error);
      } finally {
        element.disabled = false;
      }
    });
    return element;
  };
  const select = (values, selected = "", translate = String) => {
    const element = node("select", "", "form-select");
    for (const value of values) element.add(new Option(translate(value), value));
    element.value = selected;
    return element;
  };
  const field = (label, input) => {
    const group = node("label", "", "d-block mb-3");
    group.append(node("span", label, "form-label"), input);
    return group;
  };
  const time = value => (value ? App.formatDateTime(value) : "—");
  const getLayer = key => (key === "system" ? t(key) : key === "nginx" ? "Nginx" : "Cloudflare");
  const textInput = (value = "", max = 2048) => {
    const input = node("input", "", "form-control");
    input.value = value;
    input.maxLength = max;
    return input;
  };

  function closeDialog() {
    if (!dialog) return;
    const active = dialog;
    dialog = null;
    active.instance.hide();
  }

  function modal(title) {
    closeDialog();
    const root = node("div", "", "modal");
    root.tabIndex = -1;
    const wrapper = node("div", "", "modal-dialog modal-dialog-centered modal-dialog-scrollable");
    const content = node("div", "", "modal-content");
    const header = node("div", "", "modal-header");
    const heading = node("h3", title, "modal-title");
    heading.id = "url-blocklist-dialog-title";
    root.setAttribute("aria-labelledby", heading.id);
    const close = node("button", "", "btn-close");
    close.type = "button";
    close.dataset.bsDismiss = "modal";
    close.setAttribute("aria-label", t("close"));
    header.append(heading, close);
    const body = node("div", "", "modal-body");
    content.append(header, body);
    wrapper.append(content);
    root.append(wrapper);
    document.body.append(root);
    const instance = new bootstrap.Modal(root);
    dialog = { instance };
    const current = dialog;
    root.addEventListener(
      "hidden.bs.modal",
      () => {
        if (dialog === current) dialog = null;
        instance.dispose();
        root.remove();
      },
      { once: true }
    );
    instance.show();
    return body;
  }

  const controls = node("div", "", "d-flex flex-wrap gap-2 mb-4");
  const hostFilter = select([""], "", value => value || t("all_hosts"));
  const layerFilter = select(["", ...layers], "", value => (value ? getLayer(value) : t("all_layers")));
  const stateFilter = select(["", "active", "disabled", "expired"], "", value =>
    value === "active" ? t("enabled") : value ? t(value) : t("all_states")
  );
  const sort = select(["host", "path", "method", "enabled", "source"], "host", value =>
    t(value === "enabled" ? "state" : value)
  );
  const direction = select(["asc", "desc"], "asc", value => t(value));
  const filters = node("div", "", "d-flex flex-wrap gap-3 mb-4");
  for (const [control, key] of [
    [layerFilter, "layer"],
    [stateFilter, "state"],
    [sort, "sort"],
    [direction, "sort_direction"]
  ]) {
    const group = field(t(key), control);
    filters.append(group);
    control.addEventListener("change", () => void filter().catch(report));
  }
  const status = node("div", "", "text-muted mb-4");
  status.setAttribute("role", "status");
  const details = node("div", "", "mb-5");
  const tableWrap = node("div", "", "table-responsive");
  const table = node("table", "", "table table-row-dashed align-middle");
  const head = table.createTHead().insertRow();
  if (writable) head.append(node("th", t("select_rule"), "fw-semibold"));
  for (const key of ["row_number", "host", "path", "method", "layer", "state", "actions"])
    head.append(node("th", t(key), "fw-semibold"));
  const body = table.createTBody();
  tableWrap.append(table);
  const tabs = node("div", "", "nav nav-tabs flex-wrap mb-5");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", t("dashboard_title"));
  const heading = node("h3", t("dashboard_title"), "mb-4");
  const toolbar = node("div");
  const toolbarRow = node("div", "", "d-flex flex-wrap align-items-end gap-3 mb-4");
  const hostField = field(t("host"), hostFilter);
  hostField.classList.remove("d-block");
  hostField.classList.add("mb-0");
  toolbarRow.append(hostField, button(t("refresh"), refreshView));
  toolbar.append(toolbarRow);
  toolbar.hidden = true;
  const panes = new Map();
  const tabsByView = new Map();
  const sections = {
    summary: "dashboard_overview",
    rules: "dashboard_rules",
    whitelist: "dashboard_exceptions",
    automation: "automation",
    statistics: "dashboard_statistics",
    edge: "dashboard_edge",
    history: "history",
    settings: "dashboard_settings"
  };
  panel.replaceChildren(heading, tabs, toolbar, status);
  for (const [view, label] of Object.entries(sections)) {
    const tab = node("button", t(label), "nav-link");
    tab.type = "button";
    tab.id = "url-blocklist-tab-" + view;
    tab.setAttribute("role", "tab");
    const pane = node("section");
    pane.id = "url-blocklist-pane-" + view;
    pane.setAttribute("role", "tabpanel");
    pane.setAttribute("aria-labelledby", tab.id);
    tab.setAttribute("aria-controls", pane.id);
    tab.addEventListener("click", () => void showView(view).catch(report));
    tabs.append(tab);
    panel.append(pane);
    panes.set(view, pane);
    tabsByView.set(view, tab);
  }
  tabs.addEventListener("keydown", event => {
    const views = [...tabsByView.keys()];
    const index = views.indexOf(activeView);
    const next = {
      ArrowLeft: (index + views.length - 1) % views.length,
      ArrowRight: (index + 1) % views.length,
      Home: 0,
      End: views.length - 1
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    tabsByView.get(views[next]).focus();
    void showView(views[next]).catch(report);
  });
  const overviewMetrics = node("div");
  const statsSection = node("section", "", "card card-bordered my-5");
  const statsBody = node("div", "", "card-body p-3 p-sm-5");
  const statsRange = select(["7d", "24h"], "7d", value => t(value === "7d" ? "stats_range_days" : "stats_range_hours"));
  const statsTitle = node("h4", "", "mb-3");
  const statsSources = node("div", "", "row g-2 mb-3");
  const statsPlot = node("div");
  const statsMessage = node("p", "", "text-muted mb-0");
  statsMessage.setAttribute("aria-live", "polite");
  const statsValues = node("details", "", "mt-3");
  const statsTable = node("div", "", "table-responsive");
  statsValues.append(node("summary", t("stats_values"), "text-primary"), statsTable);
  statsBody.append(
    statsTitle,
    field(t("stats_period"), statsRange),
    statsSources,
    statsMessage,
    statsPlot,
    statsValues
  );
  statsSection.append(statsBody);
  const infrastructure = node("section");
  const proposalsPane = node("section", "", "mt-5");
  panes.get("summary").append(overviewMetrics, statsSection, infrastructure);
  panes.get("statistics").append(proposalsPane);
  panes.get("rules").append(controls, node("p", t("scope"), "text-muted"), filters, tableWrap);
  panes.get("edge").append(details);
  statsRange.addEventListener("change", () => void drawStats());
  hostFilter.addEventListener("change", () => {
    if (activeView === "rules") void filter().catch(report);
    if (activeView === "summary") renderOverview();
    if (showsStats()) void drawStats();
    if (activeView === "statistics") void showSuggestions().catch(report);
  });
  syncView();
  const openPreview = button(t("preview"), () => showPreview(modal(t("preview"))));
  const exportButton = button(t("export_title"), exportForm);
  controls.append(openPreview, exportButton);
  openPreview.disabled = true;
  const add = button(t("add"), () => edit(), "btn-primary");
  const retry = button(t("retry"), () => mutate("/retry", "POST", {}));
  const bulkButton = button(t("bulk_title"), bulkForm);
  const importButton = button(t("import_title"), importForm);
  if (writable) controls.prepend(add, bulkButton, importButton, retry);
  add.disabled = true;
  retry.disabled = true;
  const pager = App.ui.dataTable({
    tableId: "admin.url-blocklist",
    target: body,
    emptyLabel: t("empty"),
    search: true,
    mode: "page",
    isActive: () => !life.signal.aborted,
    async fetchPage({ page, limit, query, signal }) {
      if (!data) return { items: [], total: 0 };
      const params = new URLSearchParams({ ...query, page, limit, revision: data.revision });
      const result = await request("/rules?" + params, "GET", undefined, signal);
      return { ...result, items: result.data, total: result.recordsFiltered };
    },
    append(items, { target, result }) {
      for (const [index, rule] of items.entries()) {
        const revision = result.revision;
        const row = target.insertRow();
        if (writable) {
          const checkbox = node("input", "", "form-check-input");
          checkbox.type = "checkbox";
          checkbox.checked = selection.has(rule.id);
          checkbox.setAttribute("aria-label", t("select_rule") + " " + rule.path);
          checkbox.addEventListener("change", () => {
            if (checkbox.checked) selection.add(rule.id);
            else selection.delete(rule.id);
          });
          row.insertCell().append(checkbox);
        }
        row.insertCell().textContent = String((result.start || 0) + index + 1);
        for (const value of [
          rule.host,
          rule.source === "automatic" ? rule.path + " · " + t("automatic") : rule.path,
          rule.method === "*" ? t("any_method") : rule.method,
          rule.layers.map(getLayer).join(", "),
          t(displayRuleState(rule))
        ]) {
          row.insertCell().append(node("span", value, "text-break"));
        }
        const actions = row.insertCell();
        if (rule.enabled && rule.layers.includes("cloudflare")) {
          actions.append(
            button(
              t("edge_event_check"),
              async () => {
                const observed = await request("/rules/" + rule.id + "/evidence?" + new URLSearchParams({ revision }));
                const root = modal(t("edge_event_check"));
                const labels = {
                  event_observed: t("edge_event_observed"),
                  awaiting_event: t("edge_event_awaiting_event"),
                  awaiting_configuration: t("edge_event_awaiting_configuration"),
                  checking: t("edge_event_checking"),
                  unavailable: t("edge_event_unavailable")
                };
                root.append(
                  node("p", rule.host + rule.path, "text-break"),
                  node("p", labels[observed.state] || labels.unavailable)
                );
                if (observed.observedAt) root.append(node("p", time(observed.observedAt)));
              },
              "btn-light mb-1"
            )
          );
        }
        if (!writable) continue;
        actions.append(
          App.actionMenu(
            [
              { label: t("edit"), action: () => edit(rule, revision) },
              {
                label: t(rule.enabled ? "disable" : "enable"),
                action: async () => {
                  const next = { ...rule, enabled: !rule.enabled };
                  const onlyEdge = next.enabled && !next.layers.includes("system");
                  const message = onlyEdge
                    ? t("confirm_edge_only")
                    : t(rule.enabled ? "disable" : "enable") + " · " + rule.path;
                  if (await App.confirm(message))
                    await mutate("/rules/" + rule.id, "PUT", { rule: next, confirmedEdgeOnly: onlyEdge }, revision);
                }
              },
              {
                label: t("remove"),
                action: async () => {
                  if (await App.confirm(t("remove") + " · " + rule.path))
                    await mutate("/rules/" + rule.id, "DELETE", {}, revision);
                }
              }
            ],
            { label: t("actions") }
          )
        );
      }
    }
  });

  function displayRuleState(rule) {
    const providers = data.providers[rule.host];
    if (
      rule.expiredAt &&
      rule.expiredTargets?.some(({ layer, target }) => {
        const item =
          layer === "nginx"
            ? providers?.nginx.nodes?.find(node => node.target === target)
            : providers?.cloudflare.zone === target
              ? providers.cloudflare
              : null;
        return (
          item?.state !== "configured" ||
          item.pending ||
          !Number.isSafeInteger(item.verified) ||
          item.verified < rule.expiredRevision
        );
      })
    )
      return "edge_expiry_pending";
    if (
      rule.enabled &&
      rule.expiresAt &&
      Date.parse(rule.expiresAt) <= Date.now() &&
      rule.layers.some(layer => layer !== "system")
    )
      return "edge_expiry_pending";
    if (data.holds?.some(hold => hold.host === rule.host && hold.path === rule.path && hold.method === rule.method))
      return "transition_pending";
    if (rule.expiredAt) return "expired";
    if (!rule.enabled) return "disabled";
    if (rule.expiresAt && Date.parse(rule.expiresAt) <= Date.now()) return "expired";
    const nginxComplete =
      providers?.nginx.nodes?.length &&
      providers.nginx.nodes.every(node => node.state === "configured" && node.verified === node.desired);
    // The Cloudflare readback establishes configuration, while edge traffic
    // evidence is still needed for full enforcement.
    if (!rule.layers.includes("system") && !(rule.layers.includes("nginx") && nginxComplete))
      return "edge_pending_only";
    return rule.layers.includes("cloudflare") || (rule.layers.includes("nginx") && !nginxComplete)
      ? "partial"
      : "enabled";
  }

  function filter() {
    return pager.reload({
      ...pager.getQuery(),
      host: hostFilter.value,
      layer: layerFilter.value,
      state: stateFilter.value,
      sort: sort.value,
      direction: direction.value
    });
  }

  function renderStatus() {
    status.textContent = t("desired", { revision: data.revision });
    const list = node("ul", "", "mb-0 ps-4");
    const addRow = text => list.append(node("li", text, "text-break"));
    for (const row of data.nodes.length ? data.nodes : [{ urlBlocklist: data.local }]) {
      const state = row.urlBlocklist;
      const online = !row.host || (!row.draining && Date.now() - Date.parse(row.lastSeenAt) < 20000);
      const verified = online && state?.verified === data.revision && !state.lastError;
      addRow(
        [
          [t("system"), row.host || t("local")].join(" · "),
          t(verified ? "synced" : "pending"),
          state?.verified ?? "—",
          time(state?.checkedAt),
          state?.lastError ? t(state.lastError) : ""
        ]
          .filter(Boolean)
          .join(" · ")
      );
    }
    for (const [host, providers] of Object.entries(data.providers)) {
      const entries = [
        ...((providers.nginx.nodes || []).length ? providers.nginx.nodes : [providers.nginx]).map(item => [
          "nginx",
          item
        ]),
        ["cloudflare", providers.cloudflare]
      ];
      for (const [layer, item] of entries) addRow(deliveryText(layer, item, host));
    }
    details.replaceChildren(list);
  }

  async function load(refreshStats = false) {
    read?.abort();
    read = new AbortController();
    const signal = AbortSignal.any([life.signal, read.signal]);
    if (!data) status.textContent = t("loading");
    try {
      const snapshot = await request("?includeItems=0", "GET", undefined, signal);
      if (signal.aborted) return;
      const chosen = hostFilter.value;
      if (data?.revision !== snapshot.revision) selection.clear();
      const keepPage = Boolean(data);
      data = snapshot;
      for (const control of [openPreview, add, retry]) control.disabled = false;
      hostFilter.replaceChildren(new Option(t("all_hosts"), ""), ...data.hosts.map(value => new Option(value, value)));
      hostFilter.value = data.hosts.includes(chosen) ? chosen : "";
      syncView();
      renderStatus();
      if (activeView === "summary") renderOverview();
      if (activeView === "rules") {
        if (keepPage && hostFilter.value === chosen) await pager.refresh();
        else await filter();
      } else if (!keepPage || refreshStats || hostFilter.value !== chosen) {
        await renderView();
      }
    } catch (error) {
      if (signal.aborted) return;
      status.textContent = data ? t("dashboard_stale", { revision: data.revision }) : t("pending");
      report(error);
    }
  }

  async function mutate(path, method, body, revision = data?.revision) {
    try {
      if (!data || life.signal.aborted) return;
      const result = await request(path, method, { ...body, revision });
      App.toast(t(result?.revision ? "saved_autosync" : "saved"));
      await load();
      return true;
    } catch (error) {
      report(error);
      await load();
    }
  }

  function showsStats() {
    return activeView === "summary" || activeView === "statistics";
  }

  function syncView() {
    for (const [view, tab] of tabsByView) {
      const selected = view === activeView;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panes.get(view).hidden = !selected;
    }
    toolbar.hidden = !data;
    hostField.hidden = !showsStats() && activeView !== "rules";
  }

  function clearChart() {
    statsChart?.destroy();
    statsChart = null;
    statsPlot.replaceChildren();
  }

  async function showView(view) {
    if (view === activeView) return;
    statsRead?.abort();
    clearChart();
    activeView = view;
    syncView();
    if (view === "rules") await filter();
    else if (data) await renderView();
  }

  async function refreshView() {
    await load(true);
  }

  async function renderView() {
    const pane = panes.get(activeView);
    if (showsStats()) {
      if (activeView === "summary") {
        renderOverview();
        pane.insertBefore(statsSection, infrastructure);
      } else {
        pane.insertBefore(statsSection, proposalsPane);
        void showSuggestions().catch(report);
      }
      await drawStats();
      return;
    }
    pane.replaceChildren(...(activeView === "edge" ? [details] : []));
    const content = node("div");
    pane.append(content);
    const render = {
      whitelist: showWhitelist,
      automation: automationForm,
      history,
      settings: showCapacity,
      edge: edgeConfig
    };
    await render[activeView](content);
  }

  function finished(root, render) {
    if (root.closest(".modal")) closeDialog();
    else if (root.isConnected) {
      root.replaceChildren();
      void Promise.resolve(render(root)).catch(report);
    }
  }

  const formatCount = value => new Intl.NumberFormat(document.documentElement.lang || "vi").format(value);

  function renderOverview() {
    const host = hostFilter.value;
    const empty = { total: 0, active: 0, disabled: 0, expired: 0, automatic: 0, manual: 0 };
    const counts = (host ? data.ruleCounts.hosts[host] : data.ruleCounts.total) || empty;
    const capacity = data.capacity.hosts.find(item => item.host === host) || data.capacity.total;
    const providers = Object.entries(data.providers).filter(([site]) => !host || host === site);
    const nginx = providers.flatMap(([, item]) => item.nginx.nodes);
    const cloudflare = providers.map(([, item]) => item.cloudflare).filter(item => item.zone || item.desired != null);
    const targets = [...nginx, ...cloudflare];
    const pending = targets.filter(item =>
      ["pending", "awaiting_verification", "applying"].includes(item.state)
    ).length;
    const failed = targets.filter(item =>
      ["failed", "unknown", "partial", "drift", "rollback_failed"].includes(item.state)
    ).length;
    const stats = blockedToday?.host === host ? blockedToday : null;
    const counters = [
      ["metric_total", counts.total, capacityLabel(capacity)],
      ["metric_active", counts.active, t("dashboard_rule_breakdown", counts)],
      ["metric_auto", counts.automatic, t("dashboard_manual", counts)],
      [
        "metric_today",
        stats?.value ?? t("stats_" + (stats?.state ?? "loading")),
        getLayer("system") + (stats?.zone ? " · " + stats.zone : "")
      ],
      [
        "metric_quarantine",
        data.quarantine.state === "ready" ? data.quarantine.count : t("stats_unavailable"),
        t("dashboard_quarantine_scope")
      ],
      ["metric_pending", pending, t("dashboard_failed", { count: failed })]
    ];
    const cards = node("div", "", "row g-3");
    for (const [key, value, note] of counters) {
      const cell = node("div", "", "col-6 col-xl-4");
      const card = node("div", "", "h-100 rounded bg-light p-3 p-sm-4");
      const number = node("strong", typeof value === "number" ? formatCount(value) : value, "d-block text-break my-1");
      number.classList.add(typeof value === "number" ? "fs-2" : "fs-6");
      number.dataset.metric = key;
      card.append(node("h4", t(key), "fs-7 text-muted mb-1"), number, node("div", note, "text-muted fs-8 text-break"));
      cell.append(card);
      cards.append(cell);
    }
    overviewMetrics.replaceChildren(cards);

    const statusRows = node("dl", "", "mb-0");
    const statusRow = (label, value, good) => {
      const row = node("div", "", "d-flex flex-wrap justify-content-between gap-2 border-bottom py-2");
      row.append(
        node("dt", label, "mb-0"),
        node("dd", value, "mb-0 text-break " + (good ? "text-success" : "text-muted"))
      );
      statusRows.append(row);
    };
    const providerRow = (layer, entries) => {
      const states = [...new Set(entries.map(item => item.state))];
      const summary = states.map(state =>
        t(state === "configured" ? (layer === "nginx" ? "nginx_configured" : "ruleset_configured") : state)
      );
      if (entries.some(item => item.error === "edge_readback_stale")) summary.push(t("edge_readback_stale"));
      statusRow(
        getLayer(layer),
        summary.join(" · ") || t("dashboard_not_configured"),
        states.length === 1 && states[0] === "verified"
      );
    };
    const redis = data.redis?.status || "unavailable";
    statusRow(t("dashboard_redis"), t("dashboard_redis_" + redis), redis === "up");
    statusRow(
      t("dashboard_matcher"),
      data.local.ready ? t("verified_revision", { revision: data.local.verified }) : t("pending"),
      data.local.ready && !data.local.lastError
    );
    statusRow(
      "Fleet",
      data.fleet.state === "inventory_unconfirmed" ? t("dashboard_fleet_unconfirmed") : t("fleet_observed", data.fleet),
      data.fleet.state === "observed_in_sync"
    );
    providerRow("nginx", nginx);
    providerRow("cloudflare", cloudflare);
    const sharedQueue = data.signals.state === "observed";
    statusRow(
      t("dashboard_queue"),
      t(sharedQueue ? "queue_counts" : "queue_local_only", data.signals),
      sharedQueue && !data.signals.deadCount
    );
    infrastructure.replaceChildren(node("h4", t("dashboard_infrastructure"), "mb-2"), statusRows);
    if (sharedQueue) infrastructure.append(button(t("review_signals"), showSignalReviews));
  }

  async function drawStats() {
    statsRead?.abort();
    statsRead = new AbortController();
    const signal = AbortSignal.any([life.signal, statsRead.signal]);
    const host = hostFilter.value;
    const period = statsRange.value;
    clearChart();
    const title = t(period === "7d" ? "stats_seven_days" : "stats_24_hours");
    statsTitle.textContent = title;
    statsSources.replaceChildren();
    statsValues.hidden = true;
    statsMessage.textContent = t("stats_loading");
    try {
      const stats = await request(
        "/stats?" + new URLSearchParams({ host, period, calendar: "site" }),
        "GET",
        undefined,
        signal
      );
      if (signal.aborted) return;
      const system = stats.system;
      const dayZone = stats.dailyTimeZone || "UTC";
      const zone = period === "7d" ? dayZone : App.siteTime.settings().timeZone;
      statsTitle.textContent = title + " · " + zone;
      const latestDay = system.series?.at(-1);
      const today = latestDay?.sampled ? latestDay : null;
      blockedToday = {
        host,
        zone: dayZone,
        state: system.state === "observed" ? "empty" : system.state,
        value: today?.count
      };
      if (activeView === "summary") renderOverview();
      const range = period === "7d" ? "series" : "hourly";
      const sources = { system, ...stats.edgeSeries };
      const colors = ["primary", "success", "warning"];
      for (const [index, layer] of layers.entries()) {
        const source = sources[layer];
        const state = layer === "system" ? blockedToday.state : source?.state || "unavailable";
        const points = source?.[range] || [];
        const observed = points.filter(point => point.sampled);
        const current = points.at(-1);
        const value = current?.sampled
          ? formatCount(current.count)
          : t("stats_" + (state === "observed" ? "empty" : state));
        const item = node("div", "", "col-12 col-sm-4");
        const card = node("div", "", "h-100 border-start border-3 px-2 border-" + colors[index]);
        card.append(
          node("span", getLayer(layer), "d-block fs-7 text-break"),
          node(
            "strong",
            observed.length
              ? t("stats_window_count", { count: formatCount(observed.reduce((sum, point) => sum + point.count, 0)) })
              : value,
            "d-block fs-7 text-break"
          )
        );
        if (observed.length) {
          card.append(
            node(
              "span",
              t("stats_latest_bucket", { value: current?.sampled ? value : t("stats_empty") }),
              "d-block text-muted fs-8"
            ),
            node(
              "span",
              t("stats_bucket_coverage", { observed: observed.length, total: points.length }),
              "d-block text-muted fs-8"
            )
          );
        }
        if (source?.estimated) card.append(node("span", t("stats_estimated"), "d-block text-muted fs-8"));
        if (points.some(point => point.coverage === "partial") || source?.availableSources < source?.expectedSources)
          card.append(node("span", t("stats_partial_coverage"), "d-block text-muted fs-8"));
        if (source?.asOf)
          card.append(node("span", t("stats_data_as_of", { time: time(source.asOf) }), "d-block text-muted fs-8"));
        if (source?.reason) card.append(node("span", t("stats_reason_" + source.reason), "d-block text-muted fs-8"));
        card.dataset.blockSource = layer;
        item.append(card);
        statsSources.append(item);
      }
      statsMessage.textContent = today
        ? t("stats_today", { count: formatCount(today.count) }) + " · " + dayZone
        : t("stats_" + blockedToday.state);
      const active = layers.filter(layer => sources[layer]?.[range]?.some(point => point.sampled));
      if (!active.length) return;
      const buckets = sources[active[0]][range];
      const points = buckets.map(point => (point.hour ? time(point.hour) : App.siteTime.formatDate(point.day)));
      const series = active.map(layer => ({
        name: getLayer(layer),
        data: sources[layer][range].map(point => (point.sampled ? point.count : null)),
        coverage: sources[layer][range].map(point => point.coverage)
      }));
      const table = node("table", "", "table table-sm mb-0");
      const heading = table.createTHead().insertRow();
      for (const label of [t("stats_bucket") + " · " + zone, ...series.map(item => item.name)])
        heading.append(node("th", label));
      const rows = table.createTBody();
      points.forEach((point, index) => {
        const row = rows.insertRow();
        row.insertCell().textContent = point;
        for (const item of series) {
          const value = item.data[index];
          row.insertCell().textContent =
            value === null
              ? t("stats_empty")
              : item.coverage[index] === "partial"
                ? t("stats_partial_count", { count: formatCount(value) })
                : formatCount(value);
        }
      });
      statsTable.replaceChildren(table);
      statsValues.hidden = false;
      statsValues.open = !window.ApexCharts;
      if (!window.ApexCharts) return;
      const compact = statsPlot.clientWidth < 420;
      const labelInterval = period === "24h" ? (compact ? 8 : 4) : compact ? 3 : 1;
      const ticks = new Map();
      points.forEach((label, index) => {
        if (index % labelInterval === 0 || index === points.length - 1) {
          ticks.set(label, buckets[index].hour ? App.siteTime.formatTime(buckets[index].hour) : label);
        }
      });
      const chart = new window.ApexCharts(statsPlot, {
        chart: {
          type: "line",
          height: 235,
          toolbar: { show: false },
          animations: { enabled: false },
          foreColor: "var(--bs-gray-700)",
          background: "transparent"
        },
        stroke: { curve: "straight", width: 3 },
        markers: { size: 3 },
        grid: { borderColor: "var(--bs-border-color)" },
        colors: active.map(layer => {
          const index = layers.indexOf(layer);
          return (
            getComputedStyle(document.documentElement)
              .getPropertyValue("--bs-" + colors[index])
              .trim() || ["#3e97ff", "#198754", "#997404"][index]
          );
        }),
        series,
        xaxis: {
          categories: points,
          labels: { rotate: 0, hideOverlappingLabels: true, formatter: label => ticks.get(label) || "" }
        },
        yaxis: { min: 0, forceNiceScale: true, labels: { formatter: value => formatCount(Math.round(value)) } },
        tooltip: {
          theme: document.documentElement.dataset.bsTheme === "dark" ? "dark" : "light",
          y: { formatter: formatCount }
        }
      });
      statsChart = chart;
      try {
        await chart.render();
      } catch {
        if (!signal.aborted && statsChart === chart) {
          clearChart();
          statsValues.open = true;
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      blockedToday = { host, state: "unavailable" };
      if (activeView === "summary") renderOverview();
      statsMessage.textContent = t("stats_unavailable");
      report(error);
    }
  }

  async function showSuggestions() {
    const host = hostFilter.value;
    proposalsPane.replaceChildren();
    const proposals = await request("/suggestions?" + new URLSearchParams({ host }));
    if (life.signal.aborted || activeView !== "statistics" || host !== hostFilter.value || !proposals.items.length)
      return;
    const list = node("ul");
    for (const item of proposals.items) {
      const row = node("li", item.host + item.path + " · " + t("proposal", { count: item.estimatedSlotsSaved }));
      row.append(button(t("preview"), () => showSuggestion(item, proposals.revision), "btn-light-primary ms-2"));
      list.append(row);
    }
    proposalsPane.replaceChildren(node("h4", t("suggestions"), "fs-6"), list);
  }

  function showSuggestion(item, revision) {
    const root = modal(t("suggestions"));
    const samples = node("textarea", "", "form-control");
    samples.rows = 4;
    samples.maxLength = 10000;
    const result = node("div");
    result.setAttribute("aria-live", "polite");
    const input = { id: item.id, host: item.host, revision };
    let reviewed = "";
    const apply = button(t("proposal_apply"), async () => {
      if (!reviewed || reviewed !== "checked:" + samples.value) return;
      if (!(await App.confirm(t("proposal_warning")))) return;
      if (await mutate("/suggestions/apply", "POST", { ...input, expandedConfirmed: true }, revision)) closeDialog();
    });
    apply.disabled = true;
    samples.addEventListener("input", () => {
      reviewed = "";
      apply.disabled = true;
      result.replaceChildren();
    });
    const preview = async () => {
      const value = samples.value;
      const examples = value
        .split(/\r?\n/)
        .map(path => path.trim())
        .filter(Boolean);
      const data = await request("/suggestions/preview", "POST", { ...input, samples: examples });
      if (!root.isConnected || samples.value !== value) return;
      const list = node("ul");
      for (const impact of data.impacts)
        list.append(
          node(
            "li",
            impact.path +
              " · " +
              (impact.newlyBlocked.length ? impact.newlyBlocked.join(", ") : t("proposal_unchanged"))
          )
        );
      result.replaceChildren(list);
      reviewed = "checked:" + value;
      apply.disabled = false;
    };
    root.append(
      node("p", item.host + item.path + " · " + t("proposal_warning"), "text-break"),
      field(t("proposal_samples"), samples),
      button(t("preview"), preview),
      result
    );
    if (writable && data.advancedPolicy) root.append(apply);
  }

  async function showSignalReviews() {
    const reviews = await request("/signals/review");
    const root = modal(t("review_signals"));
    if (!reviews.items.length) root.append(node("p", t("review_empty")));
    for (const item of reviews.items) {
      const row = node("div", "", "border-bottom py-2");
      row.append(node("p", item.host + item.path, "text-break mb-1"));
      row.append(node("p", item.method + " · " + time(item.expiresAt), "text-muted mb-1"));
      if (writable) {
        const decide = async (decision, message) => {
          if (!(await App.confirm(t(message)))) return;
          if (await mutate("/signals/" + item.id + "/review", "POST", { decision }, reviews.revision))
            await showSignalReviews();
        };
        row.append(
          button(t("review_approve"), () => decide("approve", "review_confirm_approve")),
          button(t("review_reject"), () => decide("reject", "review_confirm_reject"), "btn-light-danger ms-2")
        );
      }
      root.append(row);
    }
  }

  function capacityLabel(row) {
    if (row.limit === null) return t("capacity_uncapped", row);
    if (row.limit === 0 && row.used === 0) return t("capacity_disabled");
    return capacityStatus(t("capacity_used", row), row.percent);
  }

  function capacityStatus(label, percent) {
    if (percent >= 100) return label + " · " + t("capacity_full");
    if (percent >= 90) return label + " · " + t("capacity_critical");
    if (percent >= 80) return label + " · " + t("capacity_near");
    return label;
  }

  function capacityTone(percent) {
    if (percent >= 100) return "text-danger";
    if (percent >= 80) return "text-warning";
    return "";
  }

  function showCapacity(root) {
    if (!data) return;
    const revision = data.revision;
    root ||= modal(t("capacity"));
    const { total, hosts, snapshot } = data.capacity;
    const value = (raw, min = 1, placeholder = "capacity_no_limit") => {
      const input = textInput(raw ?? "");
      input.type = "number";
      input.min = String(min);
      input.placeholder = t(placeholder);
      return input;
    };
    root.append(node("p", capacityLabel(total), capacityTone(total.percent)));
    if (snapshot) {
      const label = t("capacity_snapshot", {
        used: formatCount(snapshot.used),
        limit: formatCount(snapshot.limit),
        percent: snapshot.percent
      });
      root.append(node("p", capacityStatus(label, snapshot.percent), capacityTone(snapshot.percent)));
    }
    const totalInput = value(data.capacityPolicy.total);
    const editable = writable && data.advancedPolicy;
    if (editable) root.append(field(t("capacity_global"), totalInput));
    const configuredHosts = new Map(data.capacityPolicy.hosts.map(policy => [policy.host, policy]));
    const controls = hosts.map(host => {
      const configured = configuredHosts.get(host.host);
      const limit = value(configured?.limit, 1, "capacity_inherit");
      const autoLimit = value(configured?.autoLimit, 0, "capacity_inherit");
      const automatic = capacityLabel({ used: host.automatic, limit: host.autoLimit, percent: host.autoPercent });
      root.append(
        node("h4", host.host, "fs-6"),
        node("p", capacityLabel(host), capacityTone(host.percent)),
        node("p", t("capacity_auto_usage", { status: automatic }), capacityTone(host.autoPercent))
      );
      if (editable) root.append(field(t("capacity_host"), limit), field(t("capacity_automatic"), autoLimit));
      return { host: host.host, limit, autoLimit };
    });
    if (!editable) return;
    root.append(
      button(t("save"), async () => {
        if (
          ![totalInput, ...controls.flatMap(({ limit, autoLimit }) => [limit, autoLimit])].every(input =>
            input.reportValidity()
          )
        )
          return;
        const optional = input => (input.value === "" ? null : input.valueAsNumber);
        const policy = {
          total: optional(totalInput),
          hosts: controls
            .map(control => ({
              host: control.host,
              limit: optional(control.limit),
              autoLimit: optional(control.autoLimit)
            }))
            .filter(host => host.limit !== null || host.autoLimit !== null)
        };
        if (!(await App.confirm(t("confirm_capacity")))) return;
        if (await mutate("/capacity", "PUT", policy, revision)) finished(root, showCapacity);
      })
    );
  }

  function showWhitelist(root) {
    if (!data) return;
    const revision = data.revision;
    root ||= modal(t("whitelist"));
    if (!root.closest(".modal")) root.append(node("h4", t("whitelist"), "fs-6 mb-3"));
    const filters = node("div");
    const editable = writable && data.advancedPolicy;
    const list = node("ul", "", "mb-3");
    const host = select(data.hosts, hostFilter.value || data.hosts[0]);
    const path = textInput();
    const method = select(methods, "*", value => (value === "*" ? t("any_method") : value));
    let current;
    const confirmPreview = async body => {
      const preview = await request("/whitelist/preview", "POST", { ...body, revision });
      const changes = preview.changes.flatMap(item => {
        const scope = item.host + item.path;
        return [
          item.startsBlocking.length
            ? t("whitelist_starts_blocking", { scope, methods: item.startsBlocking.join(", ") })
            : "",
          item.stopsBlocking.length
            ? t("whitelist_stops_blocking", { scope, methods: item.stopsBlocking.join(", ") })
            : ""
        ].filter(Boolean);
      });
      return App.confirm(changes.length ? changes.join("\n") : t("whitelist_unchanged"));
    };
    for (const rule of data.whitelist) {
      const row = node("li", "", "mb-2");
      row.append(node("span", rule.host + rule.path + " · " + rule.method, "me-2 text-break"));
      if (editable) {
        row.append(
          button(t("edit"), () => {
            current = rule.id;
            host.value = rule.host;
            path.value = rule.path;
            method.value = rule.method;
            path.focus();
          }),
          button(
            t("remove"),
            async () => {
              if (!(await confirmPreview({ id: rule.id, remove: true }))) return;
              if (await mutate("/whitelist/" + rule.id, "DELETE", {}, revision)) finished(root, showWhitelist);
            },
            "btn-light-danger"
          )
        );
      }
      list.append(row);
    }
    root.append(list);
    if (!data.whitelist.length) root.append(node("p", t("empty")));
    if (!editable) return;
    filters.append(
      field(t("host"), host),
      field(t("path_or_url"), path),
      field(t("method"), method),
      button(t("save"), async () => {
        const candidate = { host: host.value, path: path.value.trim(), method: method.value };
        if (!(await confirmPreview({ id: current, ...candidate }))) return;
        if (
          await mutate(current ? "/whitelist/" + current : "/whitelist", current ? "PUT" : "POST", candidate, revision)
        )
          finished(root, showWhitelist);
      })
    );
    root.append(filters);
  }

  function expiration(value) {
    return App.siteTime.localInput(value);
  }

  function expirationInput(value) {
    const input = node("input", "", "form-control");
    input.type = "datetime-local";
    input.value = expiration(value);
    return input;
  }

  function expirationField(input) {
    const container = node("div");
    const durations = { minutes_15: 15, hour_1: 60, day_1: 1440, days_7: 10080, days_30: 43200 };
    const preset = select(
      ["permanent", ...Object.keys(durations), "custom"],
      input.value ? "custom" : "permanent",
      value => t("expiration_" + value)
    );
    preset.addEventListener("change", () => {
      if (preset.value === "custom") return input.focus();
      input.value =
        preset.value === "permanent" ? "" : expiration(new Date(Date.now() + durations[preset.value] * 60000));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    input.addEventListener("input", () => {
      preset.value = input.value ? "custom" : "permanent";
    });
    container.append(field(t("expiration_preset"), preset), field(t("expiration"), input));
    return container;
  }

  function bulkForm() {
    if (!selection.size || !data) return App.alert(t("select_rule"));
    const revision = data.revision;
    const ids = [...selection];
    const root = modal(t("bulk_title"));
    const action = select(
      ["enable", "disable", "layers", ...(data.advancedPolicy ? ["expiration"] : []), "remove"],
      "enable",
      key => t(key === "layers" ? "layer" : key)
    );
    const expiration = expirationInput();
    const expires = expirationField(expiration);
    const layerFields = node("fieldset", "", "mb-3");
    const layerBoxes = layers.map(layer => {
      const input = node("input", "", "form-check-input me-2");
      input.type = "checkbox";
      input.checked = layer === "system";
      layerFields.append(field(getLayer(layer), input));
      return input;
    });
    const update = () => {
      expires.hidden = action.value !== "expiration";
      layerFields.hidden = action.value !== "layers";
    };
    update();
    action.addEventListener("change", update);
    const result = node("ul", "", "mt-3 text-break");
    const commit = node("div");
    for (const field of [action, expiration, ...layerBoxes])
      field.addEventListener("change", () => commit.replaceChildren());
    root.append(
      field(t("actions"), action),
      layerFields,
      expires,
      button(t("preview"), async () => {
        const input = {
          revision,
          ids,
          action: action.value,
          ...(action.value === "layers" ? { layers: layers.filter((_, index) => layerBoxes[index].checked) } : {}),
          ...(action.value === "expiration"
            ? { expiresAt: expiration.value ? App.siteTime.inputISO(expiration.value) : null }
            : {})
        };
        const plan = await request("/bulk/preview", "POST", input);
        result.replaceChildren(
          ...plan.items.map(item =>
            node(
              "li",
              item.before.host +
                item.before.path +
                " · " +
                item.before.method +
                " → " +
                (item.after
                  ? [
                      item.after.layers.map(getLayer).join(", "),
                      t(item.after.enabled ? "enabled" : "disabled"),
                      time(item.after.expiresAt)
                    ].join(" · ")
                  : t("remove"))
            )
          )
        );
        commit.replaceChildren(
          button(
            t("save"),
            async () => {
              if (!(await App.confirm(t("confirm_count", { count: plan.items.length })))) return;
              if (plan.requiresEdgeConfirmation && !(await App.confirm(t("confirm_edge_only")))) return;
              if (
                await mutate(
                  "/bulk",
                  "POST",
                  { ...input, confirmed: true, confirmedEdgeOnly: plan.requiresEdgeConfirmation },
                  revision
                )
              )
                closeDialog();
            },
            "btn-primary"
          )
        );
      }),
      result,
      commit
    );
  }

  function exportForm() {
    if (!data) return;
    const revision = data.revision;
    const root = modal(t("export_title"));
    const format = select(["json", "csv", "txt"], "json", value => value.toUpperCase());
    const scope = select(
      ["filtered", "all", ...(selection.size ? ["selected"] : [])],
      selection.size ? "selected" : "filtered",
      value => t("export_" + value)
    );
    root.append(
      field(t("file_format"), format),
      field(t("export_title"), scope),
      button(t("export_title"), async () => {
        const filters = scope.value === "filtered" ? pager.getQuery() : {};
        const params = new URLSearchParams({ ...filters, revision, format: format.value });
        if (scope.value === "selected") params.set("ids", [...selection].join(","));
        const file = await request("/export?" + params);
        const type = { json: "application/json", csv: "text/csv", txt: "text/plain" }[file.format];
        const url = URL.createObjectURL(new Blob([file.data], { type: type + ";charset=utf-8" }));
        const download = document.createElement("a");
        download.href = url;
        download.download = "url-blocklist." + file.format;
        download.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      })
    );
  }

  function importForm() {
    if (!data) return;
    const revision = data.revision;
    const root = modal(t("import_title"));
    const box = node("div", "", "mb-3");
    const file = node("input", "", "form-control");
    file.type = "file";
    file.accept = ".txt,.csv,.json";
    box.append(file);
    const host = select(["", ...data.hosts], hostFilter.value, value => value || t("choose_host"));
    const result = node("ul", "", "mt-3 text-break");
    const commit = node("div");
    file.addEventListener("change", () => commit.replaceChildren());
    host.addEventListener("change", () => commit.replaceChildren());
    box.addEventListener("ui:files-changed", () => commit.replaceChildren());
    root.append(
      box,
      field(t("import_text_host"), host),
      button(t("preview"), async () => {
        const source = file.files[0];
        if (!source || source.size > 262144) return App.alert(t("import_file_required"));
        const format = source.name.split(".").pop().toLowerCase();
        const content = new TextDecoder("utf-8", { fatal: true }).decode(await source.arrayBuffer());
        const input = { revision, format, content, host: host.value || undefined };
        const plan = await request("/import/preview", "POST", input);
        result.replaceChildren(
          ...plan.errors.map(item => node("li", item.row + " · " + App.t(item.error))),
          ...plan.items.map(item => node("li", item.row + " · " + item.rule.host + item.rule.path))
        );
        commit.replaceChildren();
        if (!plan.errors.length)
          commit.append(
            button(
              t("save"),
              async () => {
                if (!(await App.confirm(t("confirm_count", { count: plan.items.length })))) return;
                if (plan.requiresEdgeConfirmation && !(await App.confirm(t("confirm_edge_only")))) return;
                if (
                  await mutate(
                    "/import",
                    "POST",
                    { ...input, confirmed: true, confirmedEdgeOnly: plan.requiresEdgeConfirmation },
                    revision
                  )
                )
                  closeDialog();
              },
              "btn-primary"
            )
          );
      }),
      result,
      commit
    );
    const picker = App.media?.upload(box, { input: file, maxFiles: 1, maxBytes: 262144 });
    root.closest(".modal").addEventListener("hidden.bs.modal", () => picker?.destroy(), { once: true });
  }

  function edit(rule, revision = data?.revision) {
    if (!data) return;
    const body = modal(t(rule ? "edit" : "add"));
    const path = textInput(rule?.path);
    const host = select(
      ["", ...data.hosts],
      rule?.host || (data.hosts.length === 1 ? data.hosts[0] : ""),
      value => value || t("choose_host")
    );
    const method = select(methods, rule?.method || "*", value => (value === "*" ? t("any_method") : value));
    const note = node("textarea", "", "form-control");
    note.value = rule?.note || "";
    note.maxLength = 500;
    const enabled = node("input", "", "form-check-input me-2");
    enabled.type = "checkbox";
    enabled.checked = rule?.enabled || false;
    const layerBoxes = layers.map(layer => {
      const checkbox = node("input", "", "form-check-input me-2");
      checkbox.type = "checkbox";
      checkbox.checked = (rule?.layers || ["system"]).includes(layer);
      return checkbox;
    });
    const advanced = data.advancedPolicy || rule?.matchType || rule?.caseSensitive === false || rule?.expiresAt;
    const matchType = select(["exact", "prefix", "wildcard", "regex"], rule?.matchType || "exact", key =>
      t("match_" + key)
    );
    const caseSensitive = node("input", "", "form-check-input");
    caseSensitive.type = "checkbox";
    caseSensitive.checked = rule?.caseSensitive !== false;
    const expires = expirationInput(rule?.expiresAt);
    const originalExpiration = expires.value;
    const input = () => ({
      id: rule?.id,
      path: path.value.trim(),
      host: host.value,
      method: method.value,
      note: note.value,
      enabled: enabled.checked,
      layers: layers.filter((_layer, index) => layerBoxes[index].checked),
      ...(advanced
        ? {
            matchType: matchType.value,
            caseSensitive: caseSensitive.checked,
            expiresAt: expires.value
              ? expires.value === originalExpiration
                ? rule?.expiresAt
                : App.siteTime.inputISO(expires.value)
              : null
          }
        : {})
    });
    body.append(
      field(t("path_or_url"), path),
      field(t("host"), host),
      field(t("method"), method),
      field(t("note"), note)
    );
    if (advanced) {
      const wildcardHelp = node("p", t("wildcard_help"), "text-muted fs-8");
      const regexHelp = node("p", t("regex_help"), "text-muted fs-8");
      const updateHelp = () => {
        wildcardHelp.hidden = matchType.value !== "wildcard";
        regexHelp.hidden = matchType.value !== "regex";
      };
      matchType.addEventListener("change", updateHelp);
      updateHelp();
      body.append(
        field(t("match_type"), matchType),
        wildcardHelp,
        regexHelp,
        field(t("case_sensitive"), caseSensitive),
        expirationField(expires)
      );
    }
    const levels = node("fieldset", "", "mb-3");
    levels.append(node("legend", t("layer"), "fs-6"));
    for (const [index, layer] of layers.entries()) {
      const label = node("label", "", "me-3");
      label.append(layerBoxes[index], getLayer(layer));
      levels.append(label);
    }
    const autoNginx = node("input", "", "form-check-input");
    autoNginx.type = "checkbox";
    autoNginx.disabled = true;
    function updateNginxSwitch() {
      autoNginx.checked = layerBoxes[layers.indexOf("nginx")].checked;
    }
    layerBoxes[layers.indexOf("nginx")].addEventListener("change", updateNginxSwitch);
    updateNginxSwitch();
    const switchLabel = node("label", "", "form-check form-switch my-2");
    switchLabel.append(autoNginx, node("span", t("auto_nginx"), "form-check-label"));
    body.append(levels, switchLabel);
    const active = node("label", "", "d-block mb-3");
    active.append(enabled, t("enabled"));
    body.append(
      active,
      node("p", t("rule_help"), "text-muted"),
      button(
        t("save"),
        async () => {
          const path = rule ? "/rules/" + rule.id : "/rules";
          const next = input();
          const onlyEdge = next.enabled && !next.layers.includes("system");
          if (onlyEdge && !(await App.confirm(t("confirm_edge_only")))) return;
          if (await mutate(path, rule ? "PUT" : "POST", { rule: next, confirmedEdgeOnly: onlyEdge }, revision))
            closeDialog();
        },
        "btn-primary"
      )
    );
    const sample = node("section", "", "border-top mt-4 pt-4");
    body.append(sample);
    showPreview(sample, input);
  }

  async function automationForm(body) {
    if (!data) return;
    const revision = data.revision;
    const hosts = data.hosts;
    const settings = data.automation || [];
    const exclusions = data.exclusions || [];
    body ||= modal(t("automation"));
    const host = select(hosts, hostFilter.value || hosts[0]);
    const content = node("div");
    body.append(field(t("host"), host), content);
    const targets = nginxRead ? await request("/edge/nginx-targets") : [];
    const checkbox = (label, checked, disabled = false) => {
      const input = node("input", "", "form-check-input");
      input.type = "checkbox";
      input.checked = checked;
      input.disabled = disabled || !writable;
      const row = node("label", "", "form-check my-2");
      row.append(input, node("span", label, "form-check-label"));
      content.append(row);
      return input;
    };
    const draw = () => {
      content.replaceChildren();
      const site = host.value;
      const current = settings.find(item => item.host === site);
      if (!site) return;
      const pending = data.providers[site]?.nginx?.nodes || [];
      const options = new Map([
        ...(current?.nginx || []).map(id => [id, id]),
        ...targets.map(target => [target.id, target.name])
      ]);
      content.append(node("p", t("automation_help"), "text-muted"), node("h4", t("nginx_target"), "fs-6"));
      const nginx = [];
      for (const [id, name] of options) nginx.push([id, checkbox(name, current?.nginx.includes(id), !nginxWrite)]);
      if (!nginx.length) content.append(node("p", t("nginx_owner_unverified"), "text-muted"));
      if (pending.length) content.append(node("p", t("automation_existing_targets"), "text-muted"));
      const cloudflare = checkbox(t("auto_cloudflare"), Boolean(current?.zone));
      const paused = checkbox(t("auto_pause"), current?.paused || false);
      content.append(node("h4", t("sensitive_section"), "fs-6 mt-4"));
      const enabled = checkbox(t("sensitive_enabled"), current?.sensitiveEnabled || false);
      const reviewRequired = checkbox(t("review_required"), current?.reviewRequired || false);
      const selected = layers.map(layer => checkbox(getLayer(layer), (current?.layers || ["system"]).includes(layer)));
      const catalog = node("textarea", "", "form-control");
      catalog.rows = 4;
      catalog.maxLength = 26000;
      catalog.readOnly = !writable;
      catalog.value = (current?.catalog || []).join("\n");
      content.append(field(t("sensitive_catalog"), catalog), node("p", t("sensitive_help"), "text-muted"));
      if (!writable) return;
      const payload = () => ({
        host: site,
        nginx: nginx.filter(([, input]) => input.checked).map(([id]) => id),
        cloudflare: cloudflare.checked,
        paused: paused.checked,
        sensitiveEnabled: enabled.checked,
        reviewRequired: reviewRequired.checked,
        layers: layers.filter((_layer, index) => selected[index].checked),
        catalog: catalog.value
          .split(/\r?\n/)
          .map(value => value.trim())
          .filter(Boolean)
      });
      const save = async clearExclusion => {
        const requestBody = payload();
        const confirmedEdgeOnly = requestBody.sensitiveEnabled && !requestBody.layers.includes("system");
        if (confirmedEdgeOnly && !(await App.confirm(t("confirm_edge_only")))) return;
        if (await mutate("/automation", "PUT", { ...requestBody, clearExclusion, confirmedEdgeOnly }, revision))
          finished(body, automationForm);
      };
      const excluded = exclusions.filter(item => item.host === site);
      if (excluded.length) {
        const selectExclusion = select(
          excluded.map(item => item.path),
          excluded[0].path
        );
        content.append(
          field(t("sensitive_exclusions"), selectExclusion),
          button(t("clear_exclusion"), async () => {
            if (await App.confirm(t("clear_exclusion"))) await save(selectExclusion.value);
          })
        );
      }
      content.append(button(t("save_automation"), () => save(), "btn-primary ms-2"));
    };
    host.addEventListener("change", draw);
    draw();
  }

  function showPreview(body, candidate) {
    const host = select(
      ["", ...data.hosts],
      data.hosts.length === 1 ? data.hosts[0] : "",
      value => value || t("choose_host")
    );
    const url = textInput();
    const method = select(methods.slice(1), "GET");
    const result = node("p", "", "mt-3");
    result.setAttribute("role", "status");
    body.append(
      field(t("host"), host),
      field(t("sample"), url),
      field(t("method"), method),
      button(t("preview"), async () => {
        const preview = await request("/preview", "POST", {
          host: host.value,
          path: url.value.trim(),
          method: method.value,
          rule: candidate?.()
        });
        const labels = [
          t(preview.matches.includes("system") ? "would_block" : "would_pass"),
          candidate ? "" : t(preview.localBlocks ? "local_block" : "local_pass"),
          preview.protected ? t("protected") : "",
          preview.systemRule ? t("preview_system_rule", { path: preview.systemRule }) : "",
          preview.sampleOverlap ? t("preview_sample_overlap", { path: preview.sampleOverlap }) : "",
          ...preview.effects.map(effect => t("impact_" + effect)),
          ...preview.matches
            .filter(layer => layer !== "system")
            .map(layer => {
              const provider = preview.providers[layer];
              const nodes = layer === "nginx" && provider.nodes?.length ? provider.nodes : [provider];
              return nodes.map(item => deliveryText(layer, item, preview.host)).join(" · ");
            })
        ];
        result.textContent = labels.filter(Boolean).join(" · ");
      }),
      result
    );
  }

  function history(content) {
    if (!data) return;
    content ||= modal(t("history"));
    const revision = data.revision;
    content.append(button(t("retention_preview"), showRetention));
    const rows = [...data.history, { _id: 0, action: "initial" }];
    for (const item of rows) {
      const row = node(
        "div",
        "",
        "d-flex flex-wrap justify-content-between align-items-center gap-2 border-bottom py-2"
      );
      const description = [
        t("desired", { revision: item._id }),
        t("history_" + (item.action || "").replace(/^security\.url_blocklist_/, "")),
        item.actor,
        time(item.createdAt),
        item.pinnedAt ? t("history_pinned") : ""
      ];
      row.append(node("span", description.filter(Boolean).join(" · "), "text-break"));
      if (item._id < revision) row.append(button(t("history_diff"), () => showHistoryDiff(item._id)));
      if (writable && item._id > 0)
        row.append(
          button(t(item.pinnedAt ? "history_unpin" : "history_pin"), async () => {
            if (await mutate("/history/" + item._id + "/pin", "PUT", { pinned: !item.pinnedAt }, revision))
              finished(content, history);
          })
        );
      if (writable && item._id < revision) {
        row.append(
          button(t("restore"), async () => {
            if (
              (await App.confirm(t("restore") + " · " + item._id)) &&
              (await mutate("/restore", "POST", { restore: item._id }, revision))
            )
              finished(content, history);
          })
        );
      }
      content.append(row);
    }
  }

  async function showRetention() {
    const plan = await request("/history/retention-preview");
    const root = modal(t("retention_preview"));
    root.append(node("p", t("retention_policy", plan)));
    if (plan.state === "blocked") {
      root.append(node("p", t("retention_protected")));
      return;
    }
    if (!plan.candidates.length) root.append(node("p", t("empty")));
    if (!plan.enabled) root.append(node("p", t("retention_disabled")));
    const selected = new Set();
    const remove = button(
      t("retention_delete"),
      async () => {
        if (!selected.size || !(await App.confirm(t("retention_confirm", { count: selected.size })))) return;
        if (await mutate("/history/retention", "POST", { confirmed: true, revisions: [...selected] }, plan.revision))
          await showRetention();
      },
      "btn-light-danger"
    );
    for (const item of plan.candidates) {
      const label = t("desired", { revision: item._id }) + " · " + time(item.createdAt);
      if (!plan.enabled || !writable) {
        root.append(node("p", label, "mb-1"));
        continue;
      }
      const checkbox = node("input", "", "form-check-input me-2");
      checkbox.type = "checkbox";
      checkbox.addEventListener("change", () => {
        if (!checkbox.checked) selected.delete(item._id);
        else if (selected.size >= plan.deleteBatchLimit) checkbox.checked = false;
        else selected.add(item._id);
      });
      const row = node("label", "", "d-block mb-1");
      row.append(checkbox, label);
      root.append(row);
    }
    if (plan.enabled && writable && plan.candidates.length) root.append(remove);
  }

  async function showHistoryDiff(id) {
    const diff = await request("/history/" + id + "/diff");
    const root = modal(t("history_diff"));
    root.append(node("p", t("history_compare", { previous: diff.previous, revision: diff.revision })));
    if (!diff.changes.length) root.append(node("p", t("empty")));
    for (const change of diff.changes) {
      const row = node("div", "", "border-bottom py-2");
      for (const [label, rule] of [
        ["history_before", change.before],
        ["history_after", change.after]
      ]) {
        if (!rule) continue;
        const scope = [
          t(label),
          rule.host + rule.path,
          rule.method,
          rule.layers.map(getLayer).join(", "),
          t(rule.enabled ? "enabled" : "disabled"),
          rule.expiresAt ? time(rule.expiresAt) : ""
        ];
        row.append(node("p", scope.filter(Boolean).join(" · "), "text-break mb-1"));
      }
      if (writable && change.before) {
        row.append(
          button(t("history_restore_one"), async () => {
            const rule = change.before;
            const edgeOnly = rule.enabled && !rule.layers.includes("system");
            if (!(await App.confirm(t(edgeOnly ? "confirm_edge_only" : "history_restore_one") + " · " + rule.path)))
              return;
            if (
              await mutate(
                "/restore",
                "POST",
                { restore: diff.previous, ruleId: rule.id, confirmedEdgeOnly: edgeOnly },
                diff.revision
              )
            )
              closeDialog();
          })
        );
      }
      root.append(row);
    }
  }

  function deliveryText(layer, item, host) {
    const configured = layer === "cloudflare" ? "ruleset_configured" : "nginx_configured";
    const probe = item.nginxVerification;
    return [
      host,
      getLayer(layer),
      item.target || item.zone,
      t(item.state === "configured" ? configured : item.state),
      item.verified == null ? "" : t("verified_revision", { revision: item.verified }),
      Number.isSafeInteger(probe?.workerRevision) ? t("nginx_worker_revision", { revision: probe.workerRevision }) : "",
      Number.isSafeInteger(probe?.fileRevision) && probe.fileRevision !== probe.workerRevision
        ? t("nginx_file_revision", { revision: probe.fileRevision })
        : "",
      probe?.checkedAt ? time(probe.checkedAt) : item.checkedAt && !probe ? time(item.checkedAt) : "",
      item.configEmpty ? t("edge_empty_confirmed") : "",
      item.error ? t(item.error) : "",
      item.retryAt && Date.parse(item.retryAt) > Date.now() ? t("retry_after", { time: time(item.retryAt) }) : "",
      item.job?.maxAttempts ? t("delivery_attempts", { current: item.job.attempts, total: item.job.maxAttempts }) : "",
      item.job?.status === "running" && item.job.leaseUntil
        ? t("delivery_lease", { time: time(item.job.leaseUntil) })
        : "",
      item.state === "unknown" && item.pending
        ? t("may_still_block")
        : item.previousActive
          ? t("previous_still_active")
          : ""
    ]
      .filter(Boolean)
      .join(" · ");
  }

  async function edgeConfig(body) {
    if (!data) return;
    body ||= modal(t("edge_config"));
    const host = select(data.edgeHosts || data.hosts, hostFilter.value || data.hosts[0] || data.edgeHosts?.[0]);
    const result = node("div", "", "mt-3");
    const inspection = node("p", "", "mt-3 text-break");
    inspection.setAttribute("role", "status");
    const includeDrafts = node("input", "", "form-check-input me-2");
    includeDrafts.type = "checkbox";
    const drafts = node("label", "", "d-block mb-3");
    drafts.append(includeDrafts, t("include_drafts"));
    const toolbar = node("div", "", "d-flex gap-2 flex-wrap");
    const applyControls = node("div", "", "mt-3 d-flex gap-2 flex-wrap");
    const nodes = nginxRead ? select([], "") : null;
    let viewed;
    const invalidate = () => {
      viewed = null;
      result.replaceChildren();
      applyControls.replaceChildren();
      inspection.textContent = "";
    };
    host.addEventListener("change", invalidate);
    includeDrafts.addEventListener("change", invalidate);
    nodes?.addEventListener("change", () => renderActions());
    body.append(field(t("host"), host), drafts, node("p", t("edge_help"), "text-muted"), toolbar);
    if (nodes) body.append(field(t("nginx_target"), nodes));
    body.append(applyControls, inspection, result);
    toolbar.append(
      button(t("preview"), async () => {
        const draft = await request(
          "/edge?" + new URLSearchParams({ host: host.value, drafts: includeDrafts.checked ? "1" : "0" })
        );
        viewed = { site: host.value, revision: draft.revision, drafts: includeDrafts.checked };
        result.replaceChildren(
          node("h4", "Nginx"),
          node(
            "pre",
            draft.nginx.http +
              "\n" +
              [
                draft.nginx.binding,
                draft.nginx.server,
                draft.nginx.accessLogCondition,
                draft.nginx.publicRequest,
                draft.nginx.publicProxy,
                ...draft.nginx.probes
              ].join("\n")
          ),
          node("h4", "Cloudflare"),
          node("pre", JSON.stringify(draft.cloudflare, null, 2))
        );
        const setup = node("details", "", "mb-3");
        setup.append(node("summary", t("nginx_bootstrap")), node("pre", draft.nginx.bootstrapHttp));
        result.firstChild.after(setup);
        renderActions();
      }),
      button(t("inspect_zone"), async () => {
        const state = await request("/edge/inspect", "POST", { host: host.value });
        inspection.textContent = [
          state.zone,
          t(state.error),
          time(state.checkedAt),
          state.quota == null ? "" : t("quota", { used: state.used, limit: state.quota }),
          state.skipRules === undefined ? "" : t("skip_rules", { count: state.skipRules })
        ]
          .filter(Boolean)
          .join(" · ");
      })
    );
    function renderActions() {
      applyControls.replaceChildren();
      if (!writable || !viewed || viewed.drafts) return;
      for (const layer of ["nginx", "cloudflare"]) {
        if (layer === "nginx" && !nodes?.value) continue;
        const configured = data.automation?.find(item => item.host === host.value);
        const automatic =
          configured &&
          !configured.paused &&
          (layer === "cloudflare" ? configured.zone : configured.nginx.includes(nodes?.value));
        if (!automatic && (layer !== "nginx" || nginxWrite))
          applyControls.append(
            button(t("apply_layer", { layer: getLayer(layer) }), () => sync(layer, true), "btn-primary")
          );
        applyControls.append(button(t("check_layer", { layer: getLayer(layer) }), () => sync(layer, false)));
      }
    }
    async function sync(layer, apply) {
      if (!viewed || viewed.site !== host.value || viewed.revision !== data.revision) {
        invalidate();
        throw new Error(t("refresh_edge_preview"));
      }
      const { site, revision } = viewed;
      const target = layer === "nginx" ? nodes.value : undefined;
      if (apply && !(await App.confirm(t("confirm_edge", { layer: getLayer(layer), host: site, revision })))) return;
      try {
        const item = await request("/edge/" + (apply ? "apply" : "check"), "POST", {
          site,
          target,
          layer,
          revision,
          confirmed: apply
        });
        inspection.textContent = item ? deliveryText(layer, item, site) : t("edge_no_delivery");
      } finally {
        await load();
      }
    }
    if (nodes) {
      const choices = await request("/edge/nginx-targets");
      for (const choice of choices) nodes.add(new Option(choice.name, choice.id));
      renderActions();
    }
  }

  const changed = () => {
    clearTimeout(scheduled);
    scheduled = setTimeout(() => void load(), 300);
  };
  App.socket?.on("security:url-blocklist", changed);
  App.socket?.on("connect", changed);
  void load();
  return () => {
    life.abort();
    statsRead?.abort();
    clearChart();
    clearTimeout(scheduled);
    App.socket?.off("security:url-blocklist", changed);
    App.socket?.off("connect", changed);
    pager.destroy();
    closeDialog();
  };
};
