"use strict";

// The server supplies completed windows for one process. Keep this chart separate
// from the current reading, which may still reflect a previous threat window.
window.createDefenseOverview = ({
  node,
  icon,
  t,
  fmt,
  vi,
  showTab,
  levelName,
  providerStatus,
  mode,
  scope,
  scoreLabel
}) => {
  const host = node("div");
  host.dataset.defenseSummary = "1";
  const alerts = node("div", "", "defense-alerts");
  const cards = node("div", "", "defense-metrics");
  const formatter = new Intl.NumberFormat(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 1 });
  const number = value => (Number.isFinite(value) ? formatter.format(value) : "—");
  const metric = (label, symbol, tone, destination) => {
    const card = node(destination ? "button" : "div", "", "defense-metric");
    if (destination) {
      card.type = "button";
      card.onclick = () => showTab(destination);
      card.setAttribute("aria-controls", "defense-pane-" + destination);
    }
    card.dataset.tone = tone;
    const head = node("div", "", "defense-line");
    head.append(node("span", label), icon(symbol));
    const value = node("strong", "—");
    const detail = node("div", "", "defense-caption");
    card.append(head, value, detail);
    cards.append(card);
    return { card, value, detail };
  };
  const score = metric(scoreLabel, "shield-tick", "neutral");
  score.card.title = App.t(
    "frontend.security_defense.score_combines_traffic_spikes_rps_auth_404_429_5xx_errors_and_abu"
  );
  const scoreBar = node("div", "", "defense-score-bar");
  scoreBar.setAttribute("role", "meter");
  scoreBar.setAttribute("aria-label", scoreLabel);
  scoreBar.setAttribute("aria-valuemin", "0");
  scoreBar.setAttribute("aria-valuemax", "200");
  score.detail.after(scoreBar);
  const traffic = metric(t("traffic"), "pulse", "blue");
  const ips = metric(App.t("frontend.security_defense.current_ips"), "people", "green");
  const quarantined = metric(
    App.t("frontend.security_defense.quarantined_ips_2"),
    "shield-cross",
    "amber",
    "quarantines"
  );
  quarantined.detail.append(t("inspect_ips"), icon("arrow-right"));
  const panels = node("div", "", "defense-panels");
  const history = node("section", "", "defense-box defense-history");
  const head = node("div", "", "defense-line");
  const title = node("h3", t("history"));
  const switcher = node("div", "", "defense-chart-switch");
  switcher.setAttribute("role", "group");
  switcher.setAttribute("aria-label", title.textContent);
  let selected = "rps";
  for (const [key, label] of [
    ["rps", "RPS"],
    ["errorRate", t("error_rate")]
  ]) {
    const control = node("input", "", "btn-check");
    control.type = "radio";
    control.name = "defense-chart";
    control.id = "defense-chart-" + key;
    control.checked = selected === key;
    control.onchange = () => {
      selected = key;
      draw();
    };
    const text = node("label", label, "btn btn-sm");
    text.htmlFor = control.id;
    switcher.append(control, text);
  }
  head.append(title, switcher);
  const plot = node("div", "", "defense-plot");
  plot.dataset.defensePlot = "1";
  plot.setAttribute("aria-hidden", "true");
  const empty = node("div", "", "defense-no-samples");
  const stats = node("div", "", "defense-history-stats");
  history.append(head, plot, empty, stats);

  const status = node("section", "", "defense-box defense-health");
  const statusHeader = node("div", "", "defense-line");
  const policy = node("button", t("policy"), "btn btn-sm btn-light-primary");
  policy.type = "button";
  policy.onclick = () => showTab("policy");
  statusHeader.append(node("h3", t("protection")), policy);
  status.append(statusHeader);
  function reading(name, symbol) {
    const row = node("div", "", "defense-reading");
    const body = node("div");
    const value = node("strong");
    const description = node("div", "", "defense-caption");
    body.append(node("div", name, "defense-caption"), value, description);
    row.append(icon(symbol), body);
    status.append(row);
    return { value, description };
  }
  const attack = reading(App.t("frontend.security_defense.attack_type"), "shield-search");
  const sync = reading(t("sync"), "arrows-circle");
  const cloud = reading("Cloudflare", "cloud");
  panels.append(history, status);
  host.append(alerts, cards, panels);
  host.hidden = true;
  let chart,
    lastDraw,
    snapshot,
    disposed = false;
  const clearChart = () => {
    chart?.destroy();
    chart = null;
    plot.replaceChildren();
  };

  function draw() {
    if (disposed || !snapshot || !host.getClientRects().length) return;
    const disabled = snapshot.state.mode === "disabled" || !snapshot.settings.enabled;
    const rows = disabled ? [] : (snapshot.history || []).slice(-60);
    const points = rows.filter(row => Number.isFinite(Date.parse(row.at)) && Number.isFinite(row[selected]));
    const key = [
      snapshot.state.nodeId,
      selected,
      disabled,
      points.length,
      points.at(-1)?.at,
      document.documentElement.dataset.bsTheme
    ].join("|");
    if (lastDraw === key) return;
    lastDraw = key;
    const format = value => number(value) + (selected === "errorRate" ? "%" : "");
    stats.replaceChildren();
    empty.hidden = points.length > 0;
    plot.hidden = !empty.hidden;
    if (!points.length) {
      clearChart();
      empty.replaceChildren(icon("chart-line"), node("span", disabled ? t("collection_off") : t("waiting")));
      return;
    }
    const values = points.map(row => row[selected]);
    const items = [
      [t("peak"), format(Math.max(...values))],
      [t("latest"), format(values.at(-1))]
    ];
    for (const [label, value] of items) {
      const entry = node("span", label + " ");
      entry.append(node("strong", value));
      stats.append(entry);
    }
    stats.append(node("span", t("samples", { count: points.length })));
    const unavailable = () => {
      if (disposed || lastDraw !== key) return;
      clearChart();
      plot.hidden = true;
      empty.hidden = false;
      empty.textContent = t("no_chart");
    };
    if (!window.ApexCharts) return unavailable();
    const series = [];
    for (const point of points) {
      const at = Date.parse(point.at);
      const previous = series.at(-1)?.[0];
      if (at - previous > snapshot.metrics.windowSeconds * 2000) series.push([(at + previous) / 2, null]);
      series.push([at, point[selected]]);
    }
    const color = getComputedStyle(host)
      .getPropertyValue(selected === "rps" ? "--ops-blue" : "--ops-amber")
      .trim();
    const time = value => App.siteTime.formatTime(Number(value));
    const options = {
      series: [{ name: selected === "rps" ? "RPS" : App.escapeHtml(t("error_rate")), data: series }],
      colors: [color || "#185fd6"],
      xaxis: {
        type: "numeric",
        min: Math.min(series[0][0], series.at(-1)[0] - 10000),
        max: series.at(-1)[0],
        tickAmount: plot.clientWidth < 370 ? 2 : 4,
        labels: { formatter: time, rotate: 0, hideOverlappingLabels: true },
        axisBorder: { show: false },
        axisTicks: { show: false }
      },
      yaxis: { min: 0, tickAmount: 4, forceNiceScale: true, labels: { formatter: format } },
      markers: { size: points.length === 1 ? 4 : 0, strokeWidth: 0 },
      tooltip: { theme: document.documentElement.dataset.bsTheme, x: { formatter: time }, y: { formatter: format } }
    };
    try {
      if (chart) {
        chart.updateOptions(options, false, false).catch(unavailable);
        return;
      }
      chart = new window.ApexCharts(plot, {
        ...options,
        chart: {
          type: "area",
          height: 180,
          fontFamily: "inherit",
          foreColor: "var(--ops-muted)",
          parentHeightOffset: 0,
          animations: { enabled: false },
          toolbar: { show: false },
          zoom: { enabled: false }
        },
        dataLabels: { enabled: false },
        stroke: { curve: "straight", width: 2.5 },
        fill: { type: "gradient", gradient: { opacityFrom: 0.4, opacityTo: 0.03, stops: [0, 100] } },
        grid: { borderColor: "var(--ops-line)", strokeDashArray: 4 }
      });
      chart.render().catch(unavailable);
    } catch {
      unavailable();
    }
  }

  function update(data) {
    snapshot = data;
    host.hidden = false;
    const { state, settings, metrics, cloudflare: cf } = data;
    const action = state.mode || (!settings.enabled ? "disabled" : settings.autoLocal ? "active" : "monitor");
    mode.dataset.defenseMode = action;
    mode.textContent =
      action === "disabled"
        ? App.t("security_defense.mode_disabled")
        : action === "monitor"
          ? App.t("security_defense.mode_monitor")
          : App.t("security_defense.mode_active");
    scope.textContent = App.t("security_defense.process_scope", { node: state.nodeId || "—" });

    const disabled = action === "disabled";
    score.card.dataset.tone =
      { normal: "green", recovery: "blue", suspicious: "amber", attack: "red", critical: "red" }[state.level] ||
      "neutral";
    score.value.textContent = disabled ? "—" : number(state.score);
    score.detail.textContent = levelName(state.level);
    scoreBar.hidden = disabled;
    scoreBar.setAttribute("aria-valuenow", String(state.score));
    scoreBar.style.setProperty("--score", state.score / 2 + "%");
    scoreBar.style.setProperty("--critical", settings.criticalScore / 2 + "%");
    traffic.value.textContent = disabled ? "—" : number(metrics.rps);
    traffic.detail.textContent = disabled ? t("no_reading") : t("baseline", { value: number(metrics.baselineRps) });
    ips.value.textContent = disabled ? "—" : number(metrics.uniqueIps);
    ips.detail.textContent = disabled ? t("no_reading") : t("abnormal", { count: number(metrics.attackedIps) });
    quarantined.value.textContent = number(metrics.quarantined);
    attack.value.textContent = disabled ? "—" : t("attacks." + (metrics.attackType || "none"));
    attack.description.textContent = disabled ? "" : t("critical_threshold", { value: settings.criticalScore });
    sync.value.textContent =
      state.quarantineSyncStatus === "ready"
        ? App.t("security_defense.sync_ready")
        : App.t("security_defense.sync_stale");
    sync.value.dataset.tone = state.quarantineSyncStatus === "ready" ? "green" : "amber";
    sync.description.textContent = fmt(state.quarantineSyncedAt);
    cloud.value.textContent =
      !cf.enabled && cf.actionStatus === "idle" ? App.t("security_defense.mode_disabled") : providerStatus(cf);
    cloud.description.textContent = [cf.observedSecurityLevel, cf.observedAt && fmt(cf.observedAt)]
      .filter(Boolean)
      .join(" · ");
    alerts.replaceChildren();
    const warn = (text, kind = "warning") => {
      const alert = node("div", "", "alert alert-light-" + kind + " mb-0");
      alert.append(icon("information-2"), node("span", text));
      alerts.append(alert);
    };
    if (state.level === "critical")
      warn(App.t("frontend.security_defense.critical_traffic_anomaly_detected"), "danger");
    if (state.quarantineEvents?.dropped || state.quarantineEscalation?.degraded || state.quarantineEscalation?.dropped)
      warn(App.t("frontend.security_defense.quarantine_counters_degraded"));
    if (!disabled && !state.cloudflareProxyObserved)
      warn(App.t("frontend.security_defense.no_recent_cloudflare_proxy_signal_was_observed_verify_proxied_dns"));
    if (cf.observedSecurityLevel === "under_attack" && !cf.managedUnderAttack)
      warn(App.t("security_defense.provider_external"));
    draw();
  }
  return {
    host,
    update,
    draw,
    destroy() {
      disposed = true;
      clearChart();
    }
  };
};
