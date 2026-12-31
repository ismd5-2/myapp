"use strict";

// Only retain numeric readings while this view is mounted. A gap in collection
// starts a new series so the chart never draws through a disconnected period.
window.createHealthMetrics = ({ node, icon, t, badge, bytes, number, active }) => {
  const resources = node("div", "", "health-resources");
  const telemetry = node("div", "", "health-telemetry");
  const trend = node("section", "", "card card-flush health-panel");
  const heading = node("div", "", "health-heading");
  const interval = node("span", t("window"), "health-meta");
  heading.append(node("h3", t("trends")), interval);
  const plot = node("div", "", "health-plot");
  plot.dataset.healthTrend = "";
  plot.setAttribute("aria-hidden", "true");
  const peaks = node("div", "", "health-peaks");
  peaks.append(node("span", t("peaks")));
  trend.append(heading, plot, peaks);

  const runtime = node("section", "", "card card-flush health-panel");
  runtime.dataset.healthRuntime = "1";
  const values = node("dl", "", "health-process");
  const metric = name => {
    const box = node("div");
    const value = node("dd");
    box.append(node("dt", name), value);
    values.append(box);
    return value;
  };
  const version = metric(t("release"));
  const uptime = metric(t("running"));
  const rss = metric("RSS");
  const heap = metric("Heap");
  runtime.append(node("h3", t("application_process")), values);
  telemetry.append(trend, runtime);

  const percent = n => (Number.isFinite(n) ? number(n) + "%" : "—");
  const cards = [
    ["cpu", "CPU", "technology", "#337cf5"],
    ["memory", "RAM", "element-11", "#9166ed"],
    ["disk", t("disk"), "data", "#0ba58e"]
  ].map(([key, name, symbol, color]) => {
    const card = node("section", "", "card card-flush health-panel health-resource");
    card.dataset.healthComponent = key;
    card.style.setProperty("--series", color);
    const head = node("div", "", "health-heading");
    const state = node("span");
    head.append(node("h3", name), state);
    const reading = node("div", "", "health-reading");
    const dial = node("div", "", "health-dial");
    dial.setAttribute("aria-hidden", "true");
    dial.append(icon(symbol));
    const value = node("strong", "—");
    const caption = node("span");
    const info = node("div");
    info.append(value, caption);
    reading.append(dial, info);
    const detail = node("div", "", "health-meta");
    card.append(head, reading, detail);
    resources.append(card);
    const peak = node("strong");
    peak.style.setProperty("--series", color);
    peaks.append(peak);

    function update(part) {
      const used = key === "cpu" ? part.usagePercent : part.usedPercent;
      const valid = Number.isFinite(used) && used >= 0 && used <= 100 && part.status !== "unknown";
      badge(state, part.status);
      value.textContent = valid ? percent(used) : "—";
      dial.style.setProperty("--fill", valid ? used + "%" : "0%");
      dial.dataset.level = part.level || "unknown";
      if (key === "cpu") {
        caption.textContent = t("logical_cpus") + (part.cores ?? "—");
        detail.textContent = t("load_average_1_5_15_min") + (part.loadAverage?.map(number).join(" / ") || "—");
      } else {
        caption.textContent = valid ? bytes(part.usedBytes) + " / " + bytes(part.totalBytes) : t("unknown");
        detail.textContent =
          key === "disk" && !valid
            ? t("disk_capacity_is_unavailable")
            : t("available") +
              bytes(part.availableBytes) +
              (key === "disk" && valid ? " (" + percent(part.availablePercent) + ")" : "");
        if (part.swapTotalBytes > 0)
          detail.textContent +=
            " · Swap " +
            bytes(part.swapUsedBytes) +
            " / " +
            bytes(part.swapTotalBytes) +
            " (" +
            percent(part.swapUsedPercent) +
            ")";
      }
      return valid ? used : null;
    }
    return { key, name, color, peak, update };
  });

  const samples = [];
  let chart, frame;
  const resize = new ResizeObserver(() => {
    if (samples.length && active()) scheduleDraw();
  });
  resize.observe(plot);
  function scheduleDraw() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }
  function draw() {
    if (!active() || !plot.clientWidth) return;
    const last = samples.at(-1).time;
    const series = cards.map(({ name, peak }, i) => {
      const data = samples.map(({ time, readings }) => [time, readings[i]]);
      const measured = data.map(pair => pair[1]).filter(Number.isFinite);
      peak.textContent = name + " " + percent(measured.length ? Math.max(...measured) : null);
      return { name: App.escapeHtml(name), data };
    });
    const unavailable = () => {
      if (active()) {
        chart?.destroy();
        chart = null;
        plot.textContent = t("trend_unavailable");
      }
    };
    if (!window.ApexCharts) return unavailable();
    const options = {
      series,
      chart: { width: plot.clientWidth },
      xaxis: {
        type: "numeric",
        min: Math.min(samples[0].time, last - 30000),
        max: last,
        tickAmount: plot.clientWidth < 370 ? 2 : 3,
        axisBorder: { show: false },
        axisTicks: { show: false },
        labels: { formatter: value => App.siteTime.formatTime(Number(value)), rotate: 0, hideOverlappingLabels: true }
      },
      markers: { size: samples.length === 1 ? 4 : 0, strokeWidth: 0 }
    };
    if (chart) {
      chart.updateOptions(options, false, false).catch(unavailable);
      return;
    }
    chart = new window.ApexCharts(plot, {
      ...options,
      chart: {
        type: "line",
        ...options.chart,
        height: 190,
        redrawOnParentResize: false,
        redrawOnWindowResize: false,
        parentHeightOffset: 0,
        fontFamily: "inherit",
        toolbar: { show: false },
        animations: { enabled: false },
        zoom: { enabled: false },
        foreColor: "var(--ops-muted)"
      },
      colors: cards.map(card => card.color),
      legend: { show: false },
      stroke: { curve: "straight", width: 2.5 },
      grid: { borderColor: "var(--ops-line)", strokeDashArray: 4, padding: { right: 22, left: 4 } },
      yaxis: { min: 0, max: 100, tickAmount: 4, labels: { formatter: percent } },
      tooltip: { shared: true, x: { formatter: value => App.formatDateTime(value) }, y: { formatter: percent } }
    });
    chart.render().catch(unavailable);
  }

  function update(snapshot) {
    const process = snapshot.runtime;
    version.textContent = process.version || "—";
    version.append(node("small", "Node.js " + (process.nodeVersion || "—")));
    const minutes = Math.floor(process.uptimeSeconds / 60);
    uptime.textContent = Number.isFinite(minutes)
      ? Math.floor(minutes / 60) + t("hours") + (minutes % 60) + t("minutes")
      : "—";
    rss.textContent = bytes(process.rssBytes);
    heap.textContent = bytes(process.heapUsedBytes);
    const readings = cards.map(card => card.update(snapshot[card.key] || {}));
    const time = Date.parse(snapshot.checkedAt);
    if (!Number.isFinite(time)) return;
    const previous = samples.at(-1);
    if (previous && time < previous.time) return;
    if (time - previous?.time > 3000 * (snapshot.intervalSeconds || 5)) samples.length = 0;
    if (time === previous?.time) samples.pop();
    samples.push({ time, readings });
    while (samples.length > 120 || time - samples[0].time > 300000) samples.shift();
    plot.dataset.healthTrend = samples.length;
    interval.textContent = samples.length === 1 ? t("first_sample") : t("window");
    scheduleDraw();
  }

  return {
    resources,
    telemetry,
    update,
    destroy() {
      resize.disconnect();
      cancelAnimationFrame(frame);
      chart?.destroy();
    }
  };
};
