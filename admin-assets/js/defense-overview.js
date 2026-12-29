"use strict";

// Keep controls and the chart mounted across socket samples so focus and the selected metric survive.
window.createDefenseOverview = (host, { node, icon, fmt, showTab, modeBadge, scoreLabel }) => {
  const t = (key, values) => App.t(`security_defense.${key}`, values);
  const number = new Intl.NumberFormat(App.i18n.locale, { maximumFractionDigits: 1 });
  const value = x => (Number.isFinite(x) ? number.format(x) : "—");
  const card = "card border border-gray-200";
  const metrics = node("div", "", "defense-metrics");
  function metric(title, symbol, color, destination) {
    const tile = node(destination ? "button" : "div", "", card + " defense-metric");
    const heading = node("div", "", "defense-metric-heading");
    const glyph = node("span", "", "bg-light-" + color + " text-" + color);
    glyph.append(icon(symbol));
    heading.append(glyph, node("span", title));
    const main = node("strong", "—");
    const hint = node("div", "", "fs-7 text-muted");
    if (destination) {
      tile.type = "button";
      heading.append(icon("arrow-right"));
      tile.onclick = () => showTab(destination);
    }
    tile.append(heading, main, hint);
    metrics.append(tile);
    return { main, hint };
  }
  const score = metric(scoreLabel, "shield-search", "info", "events");
  const traffic = metric(t("rps"), "chart-line-up", "primary");
  const ips = metric(App.t("frontend.security_defense.current_ips"), "people", "success");
  const isolated = metric(App.t("frontend.security_defense.quarantined_ips_2"), "lock-2", "warning", "quarantines");

  const body = node("div", "", "defense-analysis");
  const graph = node("section", "", card + " defense-plot");
  const header = node("div", "", "defense-chart-header");
  const selector = node("select", "", "form-select form-select-sm");
  selector.id = "defense-chart-metric";
  selector.dataset.defenseMetric = "";
  selector.dataset.uiSelect = "simple";
  const label = node("label", t("metric"), "visually-hidden");
  label.htmlFor = selector.id;
  const choices = { rps: t("rps"), score: scoreLabel, errorRate: t("error_rate") };
  for (const [key, name] of Object.entries(choices)) selector.append(new Option(name, key));
  const selection = node("div", "", "defense-chart-select");
  selection.append(label, selector);
  header.append(node("h3", t("trends"), "fs-4 fw-bold m-0"), selection);
  const scope = node("div", "", "text-muted text-break fs-7 mt-2");
  const plot = node("div", "", "defense-chart");
  plot.dataset.defenseChart = "";
  const placeholder = node("div", "", "defense-placeholder");
  const description = node("div", "", "text-muted fs-7");
  graph.append(header, scope, plot, placeholder, description);

  const status = node("section", "", card + " defense-layers");
  status.append(node("h3", t("layers"), "fs-4 fw-bold mb-0"));
  function layer(title, symbol) {
    const row = node("div", "", "defense-layer");
    const text = node("div");
    const detail = node("div", "—", "text-muted fs-7 text-break");
    text.append(node("div", title, "fw-semibold"), detail);
    row.append(icon(symbol), text);
    status.append(row);
    return detail;
  }
  const detected = layer(App.t("frontend.security_defense.attack_type"), "pulse");
  const sync = layer(t("sync"), "arrows-loop");
  const provider = layer("Cloudflare", "cloud");
  const connection = layer(t("updates"), "wifi");
  const socket = App.socket;
  function updateConnection() {
    connection.textContent = socket?.connected ? t("connected") : t("offline");
    connection.className = "fs-7 " + (socket?.connected ? "text-success" : "text-warning");
  }
  updateConnection();
  socket?.on("connect", updateConnection);
  socket?.on("disconnect", updateConnection);
  body.append(graph, status);
  host.append(metrics, body);

  let chart, latest, lastDraw;
  function hide() {
    chart?.destroy();
    plot.replaceChildren();
    chart = null;
    lastDraw = null;
  }
  function draw() {
    if (!latest || !host.closest(".tab-pane")?.classList.contains("active")) return;
    const key = selector.value;
    const disabled = latest.state.mode === "disabled";
    const samples = (latest.history || []).filter(s => Number.isFinite(s[key]) && Number.isFinite(Date.parse(s.at)));
    const data = samples.map(s => [Date.parse(s.at), s[key]]);
    const theme = document.documentElement.dataset.bsTheme;
    const signature = JSON.stringify([key, disabled, theme, data]);
    if (lastDraw === signature) return;
    hide();
    lastDraw = signature;
    const format = n => value(n) + (key === "errorRate" ? "%" : "");
    description.textContent =
      !disabled && data.length
        ? t("sample_summary", {
            count: data.length,
            last: format(data.at(-1)[1]),
            peak: format(Math.max(...data.map(point => point[1]))),
            time: App.siteTime.formatTime(data.at(-1)[0])
          })
        : "";
    const empty = disabled || !data.length || !window.ApexCharts;
    plot.hidden = empty;
    placeholder.hidden = !empty;
    if (empty) {
      placeholder.replaceChildren(
        icon(disabled ? "shield-slash" : "chart-line"),
        node("span", disabled ? t("collection_off") : !data.length ? t("waiting") : t("chart_unavailable"))
      );
      return;
    }
    // A late resize callback from the old chart must not redraw inside the next one.
    const mount = node("div");
    plot.append(mount);
    chart = new window.ApexCharts(mount, {
      chart: {
        type: "area",
        height: 190,
        toolbar: { show: false },
        zoom: { enabled: false },
        animations: { enabled: false },
        fontFamily: "inherit",
        foreColor: "var(--ops-muted)",
        parentHeightOffset: 0
      },
      series: [{ name: App.escapeHtml(choices[key]), data }],
      colors: [{ rps: "#3679f5", score: "#9361e9", errorRate: "#e8703b" }[key]],
      stroke: { curve: "straight", width: 2.5 },
      fill: { type: "gradient", gradient: { opacityFrom: 0.4, opacityTo: 0.03, stops: [0, 100] } },
      grid: { borderColor: "var(--ops-line)", strokeDashArray: 4 },
      dataLabels: { enabled: false },
      markers: { size: data.length <= 8 ? 4 : 0 },
      xaxis: {
        type: "datetime",
        axisTicks: { show: false },
        axisBorder: { show: false },
        labels: { hideOverlappingLabels: true, rotate: 0, formatter: (_label, time) => App.siteTime.formatTime(time) }
      },
      yaxis: { min: 0, tickAmount: 4, labels: { formatter: format } },
      tooltip: { theme: theme === "dark" ? "dark" : "light", x: { formatter: time => fmt(time) } }
    });
    const instance = chart;
    instance.render().catch(() => {
      if (chart !== instance) return;
      hide();
      plot.hidden = true;
      placeholder.hidden = false;
      placeholder.textContent = t("chart_unavailable");
    });
  }
  selector.addEventListener("change", draw);
  const themeObserver = new MutationObserver(draw);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-bs-theme"] });

  function update(data, mode, providerStatus) {
    latest = data;
    const { state, metrics: m, cloudflare: cf } = data;
    modeBadge.dataset.defenseMode = mode;
    modeBadge.textContent = t("mode_" + mode);
    modeBadge.className =
      "badge badge-light-" + (mode === "active" ? "success" : mode === "monitor" ? "primary" : "secondary");
    const color = { normal: "success", suspicious: "warning", attack: "danger", critical: "danger", recovery: "info" }[
      state.level
    ];
    score.main.replaceChildren(value(state.score), node("small", " / 200"));
    score.hint.textContent = state.level === "disabled" ? t("mode_disabled") : t("levels." + state.level);
    score.hint.className = "fs-7 fw-semibold text-" + (color || "muted");
    traffic.main.textContent = value(m.rps);
    traffic.hint.textContent = t("baseline", { count: value(m.baselineRps) });
    ips.main.textContent = value(m.uniqueIps);
    ips.hint.textContent = t("flagged", { count: value(m.attackedIps) });
    isolated.main.textContent = value(m.quarantined);
    isolated.hint.textContent = t("view_ips");
    scope.textContent = t("process_scope", { node: state.nodeId || "—" });
    detected.textContent = mode === "disabled" ? t("mode_disabled") : t("signals." + (m.attackType || "none"));
    sync.textContent =
      (state.quarantineSyncStatus === "ready" ? t("sync_ready") : t("sync_stale")) +
      " · " +
      fmt(state.quarantineSyncedAt);
    provider.textContent = [
      cf.enabled ? providerStatus : t("mode_disabled"),
      cf.observedSecurityLevel,
      cf.observedSecurityLevel === "under_attack" && !cf.managedUnderAttack ? t("provider_external") : ""
    ]
      .filter(Boolean)
      .join(" · ");
    draw();
  }
  return {
    update,
    draw,
    hide,
    destroy() {
      themeObserver.disconnect();
      socket?.off("connect", updateConnection);
      socket?.off("disconnect", updateConnection);
      hide();
    }
  };
};
