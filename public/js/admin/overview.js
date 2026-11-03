"use strict";
(() => {
  window.AdminModuleRegistry.define("overview", ctx => {
    const { App, panel, node, button, hasGrant } = ctx;
    const t = key => App.t(["admin_ops", key].join("."));
    let disposed = false,
      generation = 0,
      revision = -1,
      boot = "",
      paused = false,
      socket = null,
      chart = null,
      refresh = null,
      visibility = null;
    const cards = new Map(),
      sections = new Map();
    const filters = { node: "local", window: 15 };
    const cleanups = [];
    const text = value => (value === null || value === undefined ? "—" : String(value));
    const bytes = value => (Number.isFinite(value) ? (value / 1024 ** 3).toFixed(2) + " GiB" : "—");
    function format(metric) {
      if (metric.value === null || metric.value === undefined) return "—";
      if (metric.unit === "bytes") return bytes(metric.value);
      if (metric.unit === "timestamp") return App.formatDateTime(metric.value);
      return Number(metric.value).toLocaleString(undefined, { maximumFractionDigits: 2 }) + " " + metric.unit;
    }
    const deepLink = (label, tab, core) => {
      const link = node("a", label, "link-primary text-break");
      link.href = core
        ? "/admin?tab=core&coreTab=" + encodeURIComponent(core)
        : "/admin?tab=" + encodeURIComponent(tab);
      return link;
    };
    function renderCard(name, metric, host) {
      if (!cards.has(name)) {
        const wrap = node("div", "", "col-12 col-sm-6 col-xl-3");
        const card = node("div", "", "card card-bordered h-100");
        card.dataset.operationKpi = name;
        const body = node("div", "", "card-body p-4");
        const value = node("div", "", "fs-2 fw-bold text-break my-2"),
          status = node("div", "", "fs-8 text-muted text-break");
        const detail = node("div", "", "fs-8 text-muted text-break");
        body.append(node("div", t("kpi_" + name), "fw-semibold"), value, status, detail);
        card.append(body);
        wrap.append(card);
        host.append(wrap);
        cards.set(name, { value, status, detail, wrap });
      }
      const card = cards.get(name);
      card.value.textContent = format(metric);
      card.status.textContent = t(metric.state) + " · " + t(metric.scope) + " · " + metric.source;
      const extras = [];
      if (metric.usedPercent !== undefined && metric.usedPercent !== null)
        extras.push(Number(metric.usedPercent).toFixed(1) + "%");
      if (metric.oldestSeconds !== undefined && metric.oldestSeconds !== null)
        extras.push(t("oldest") + ": " + metric.oldestSeconds + "s");
      if (metric.sampleCount !== undefined) extras.push(t("samples") + ": " + metric.sampleCount);
      if (metric.measuredAt) extras.push(App.formatDateTime(metric.measuredAt));
      card.detail.textContent = extras.join(" · ");
      card.value.classList.toggle("text-warning", metric.state !== "available");
    }
    async function overview() {
      panel.replaceChildren();
      panel.append(node("h2", t("title"), "fs-2 fw-bold mb-5"));
      const toolbar = node("div", "", "d-flex flex-wrap align-items-end gap-3 mb-5");
      const environment = ctx.select(["production", "test", "staging"], "production"),
        release = node("span", "", "fs-8 text-muted text-break");
      const connection = node("span", t("connecting"), "badge badge-light-warning");
      const nodeFilter = ctx.select(["local"], "local"),
        windowFilter = ctx.select(["15", "60", "1440"], "15");
      nodeFilter.dataset.operationNode = "1";
      environment.dataset.operationEnvironment = "1";
      ctx.field(toolbar, t("node"), nodeFilter);
      ctx.field(toolbar, t("window"), windowFilter);
      const pauseButton = button(t("pause"), () => {
        paused = !paused;
        pauseButton.textContent = t(paused ? "resume" : "pause");
        if (paused) unsubscribe();
        else resync();
        connection.textContent = t(paused ? "paused" : "connecting");
      });
      ctx.field(toolbar, t("environment"), environment);
      toolbar.append(
        connection,
        pauseButton,
        button(t("resync"), () => resync()),
        release
      );
      panel.append(toolbar, node("p", t("scope_note"), "text-muted fs-8"));
      const error = node("div", "", "alert alert-warning d-none");
      error.setAttribute("role", "status");
      const kpis = node("div", "", "row g-4 mb-5"),
        strip = node("div", "", "d-flex flex-wrap gap-3 mb-5");
      const chartHost = node("div", "", "min-w-0 mb-5");
      chartHost.setAttribute("aria-label", t("charts"));
      chartHost.style.minHeight = "220px";
      panel.append(error, kpis, strip, chartHost);
      const sectionHost = node("div", "", "row g-4");
      panel.append(sectionHost);
      const business = node("details", "", "mt-5");
      business.append(node("summary", t("business"), "fw-semibold"), deepLink(App.t("admin.analytics"), "analytics"));
      if (hasGrant("analytics.read")) panel.append(business);
      const links = {
        hosts: ["core", "vpsCapacity"],
        redis: ["core", "cache"],
        databasePerformance: ["core", "database"],
        source: ["codeEditor"],
        health: ["health"],
        slo: ["capacity"],
        api: ["core", "apiMonitor"],
        cache: ["core", "cache"],
        tasks: ["tasks"],
        outbox: ["outbox"],
        database: ["core", "database"],
        backup: ["backups"],
        release: ["updates"],
        incidents: ["core", "incidents"]
      };
      function renderSection(name, section) {
        if (!sections.has(name)) {
          const wrap = node("div", "", "col-12 col-xl-6");
          const details = node("details", "", "card card-bordered h-100");
          details.dataset.operationSection = name;
          details.open = name === "incidents";
          const summary = node("summary", "", "card-header p-4 d-flex align-items-center gap-3");
          const state = node("span", "", "badge badge-light"),
            content = node("div", "", "card-body p-4");
          const [tab, core] = links[name] || ["overview"];
          summary.append(node("span", t("section_" + name), "fw-bold"), state);
          details.append(summary, content, deepLink(t("open_tool"), tab, core));
          wrap.append(details);
          sectionHost.append(wrap);
          sections.set(name, { wrap, details, state, content, signature: null });
        }
        const item = sections.get(name);
        item.state.textContent = t(section.state);
        item.state.classList.toggle("badge-light-warning", section.state !== "available");
        // Open state, focus and the surrounding workspace survive live updates.
        const signature = JSON.stringify(section.data);
        if (signature === item.signature) return;
        item.signature = signature;
        item.content.replaceChildren();
        if (!section.data) {
          item.content.append(node("p", t("unavailable"), "text-muted"));
          return;
        }
        const data = section.data;
        const list = node("dl", "", "row mb-0");
        const add = (label, value) => {
          if (value === undefined) return;
          list.append(node("dt", label, "col-6 text-break"), node("dd", text(value), "col-6 text-break"));
        };
        if (name === "api") {
          for (const field of [
            "rps",
            "p50Ms",
            "p95Ms",
            "p99Ms",
            "samples",
            "serverErrors",
            "throttled",
            "timeouts",
            "coverage"
          ])
            add(t(field), data[field]);
        } else if (name === "backup") {
          add(t("latest"), data.latest?.createdAt || data.latest?.id);
          add(t("checksum"), data.checksum?.success === true ? data.checksum.checkedAt : t("unavailable"));
          add(t("offsite"), data.offsite?.success === true ? data.offsite.checkedAt : t("unavailable"));
          add(t("restore"), data.restoreDrill?.success === true ? data.restoreDrill.checkedAt : t("unavailable"));
          add("PITR", t("blocked"));
        } else if (name === "cache") {
          add(t("status"), data.status);
          add(t("l1"), data.latest?.l1HitRate === null ? "—" : text(data.latest?.l1HitRate) + "%");
          add(t("latency"), data.latest?.redisLatencyMs);
          add(t("pending"), data.latest?.pending);
        } else if (name === "database") {
          add(t("status"), data.status);
          add(t("latency"), data.connection?.pingMs);
          add(t("data_bytes"), bytes(data.totals?.dataBytes));
          add(t("index_bytes"), bytes(data.totals?.indexBytes));
        } else if (name === "hosts") {
          for (const host of data.items || []) {
            const mount = host.data?.mounts?.find(row => row.state === "available")?.data;
            add(host.host.label, t(host.state) + " · " + bytes(mount?.availableBytes));
          }
        } else if (name === "redis") {
          add(t("status"), t(data.state));
          for (const key of [
            "used_memory",
            "maxmemory",
            "evicted_keys",
            "blocked_clients",
            "role",
            "rdb_last_bgsave_status",
            "aof_last_write_status"
          ])
            add(key, data.info?.[key]);
        } else if (name === "databasePerformance") {
          add(t("status"), data.commandMonitoring);
          add(t("shape"), data.shapes?.length);
          add(t("replication"), data.replication?.state);
          add(t("connections"), data.pool?.checkedOut);
        } else if (name === "source") {
          add("Git SHA", data.branches?.data?.desiredSha);
          add("Runtime SHA", data.local?.release?.releaseSha);
          add(t("nodes"), data.nodes?.length);
        } else if (name === "worker") {
          add(t("status"), data.state);
          add(t("active"), data.active);
        } else if (name === "release") {
          add(t("version"), data.runtime?.coreVersion);
          add("SHA", data.runtime?.releaseSha || t("unavailable"));
          add(t("deployments"), data.deployments?.state);
          for (const deployment of data.deployments?.items || [])
            add(
              deployment.target?.slice(0, 12) || deployment.id,
              [deployment.action, deployment.status, deployment.completedAt || deployment.startedAt]
                .filter(Boolean)
                .join(" · ")
            );
        } else if (name === "health") {
          add(t("status"), data.status);
          add(t("latency"), data.mongodb?.latencyMs);
          add(t("process_rss"), bytes(data.runtime?.rssBytes));
        } else if (name === "slo") {
          add(t("status"), data.status);
          add(t("nodes"), data.cluster?.activeNodes);
          add(t("backlog"), data.capacity?.webhooks?.backlog);
          add(t("event_loop"), data.capacity?.eventLoop?.p95Ms);
        } else {
          for (const [key, value] of Object.entries(data.summary || {})) add(key, value);
          for (const value of (data.items || data.statuses || []).slice(0, 10)) {
            const line = node("div", "", "border-top py-2 text-break");
            line.textContent = [
              value.title || value.type || value.id || value.status,
              value.severity || value.status,
              value.count,
              value.lastSeenAt || value.startedAt || value.oldest
            ]
              .filter(x => x !== undefined)
              .join(" · ");
            item.content.append(line);
          }
        }
        item.content.prepend(list);
        item.content.append(
          node(
            "p",
            t("measured") + ": " + (section.measuredAt ? App.formatDateTime(section.measuredAt) : "—"),
            "text-muted fs-8 mt-3 mb-0"
          )
        );
      }
      function render(value, expected = generation) {
        if (disposed || expected !== generation || (value.generation && value.generation !== String(generation)))
          return;
        if (value.bootId !== boot) {
          boot = value.bootId;
          revision = -1;
        }
        if (!Number.isFinite(value.sequence) || value.sequence < revision) return;
        revision = value.sequence;
        error.classList.add("d-none");
        environment.value = filters.environment || value.release.environment;
        const catalog = value.hosts ?? value.sections.hosts?.data?.items?.map(item => item.host);
        if (catalog) {
          const ids = new Set(catalog.map(host => host.id));
          for (const option of [...nodeFilter.options])
            if (option.value !== "local" && !ids.has(option.value)) option.remove();
          for (const host of catalog) {
            let option = [...nodeFilter.options].find(item => item.value === host.id);
            if (!option) {
              option = node("option");
              option.value = host.id;
              nodeFilter.append(option);
            }
            option.textContent = host.label;
          }
          if (filters.node !== "local" && !ids.has(filters.node)) {
            filters.node = "local";
            queueMicrotask(() => {
              if (!disposed) resync();
            });
          }
          nodeFilter.value = filters.node;
        }
        release.textContent =
          "v" + value.release.coreVersion + " · " + (value.release.releaseSha?.slice(0, 12) || t("unavailable"));
        connection.textContent = t(paused ? "paused" : socket?.connected ? "live" : "offline");
        for (const [name, metric] of Object.entries(value.kpis || {})) renderCard(name, metric, kpis);
        strip.replaceChildren(
          ...(value.services || []).map(service => {
            const badge = node(
              "span",
              service.name + ": " + service.status,
              "badge text-wrap text-start " +
                (service.state === "available" && service.status === "up"
                  ? "badge-light-success"
                  : "badge-light-warning")
            );
            badge.title = service.source + " · " + service.coverage + " · " + (service.measuredAt || "—");
            return badge;
          })
        );
        for (const [name, section] of Object.entries(value.sections || {})) renderSection(name, section);
        for (const [name, item] of sections)
          if (!value.sections?.[name]) {
            item.wrap.remove();
            sections.delete(name);
          }
        for (const [name, item] of cards)
          if (!value.kpis?.[name]) {
            item.wrap.remove();
            cards.delete(name);
          }
        const points = value.points || [];
        if (window.ApexCharts && !chart) {
          chart = new window.ApexCharts(chartHost, {
            chart: {
              type: "line",
              height: 240,
              animations: { enabled: false },
              toolbar: { show: false },
              foreColor: "var(--bs-gray-600)"
            },
            stroke: { width: 2 },
            noData: { text: t("insufficient_data") },
            xaxis: { type: "datetime" },
            yaxis: [{ title: { text: "RPS / CPU %" } }, { opposite: true, title: { text: "p95 ms" } }],
            series: []
          });
          chart.render();
        }
        if (chart) {
          const markers = (value.sections.release?.data?.deployments?.items || [])
            .filter(item => item.completedAt && item.target)
            .slice(0, 10)
            .map(item => ({
              x: Date.parse(item.completedAt),
              label: { text: item.target.slice(0, 7) + " · " + item.status }
            }));
          chart.updateOptions({ annotations: { xaxis: markers } }, false, false);
        }
        if (chart)
          chart.updateSeries(
            [
              ...(value.sections.api
                ? [
                    { name: "RPS", data: points.map(p => [p.at, p.rps]) },
                    { name: "p95 ms", data: points.map(p => [p.at, p.p95Ms]) }
                  ]
                : []),
              ...(value.sections.health ? [{ name: "CPU %", data: points.map(p => [p.at, p.cpu]) }] : [])
            ],
            false
          );
      }
      const unsubscribe = () =>
        socket?.emit("admin-operations:watch", { enabled: false, generation: String(generation) });
      function watch() {
        if (disposed || paused || document.hidden || !socket?.connected) return;
        const expected = generation;
        socket.emit("admin-operations:watch", { ...filters, generation: String(expected), enabled: true }, ack => {
          if (disposed || expected !== generation) return;
          if (ack?.error) {
            error.textContent = t("permission_denied");
            error.classList.remove("d-none");
            return;
          }
          if (ack) render(ack, expected);
        });
      }
      async function resync() {
        if (disposed || paused || document.hidden) return;
        const expected = ++generation;
        revision = -1;
        refresh?.abort();
        refresh = new AbortController();
        try {
          const value = await ctx.request("/api/bff/v1/admin/dashboard?" + new URLSearchParams(filters), {
            signal: refresh.signal
          });
          render(value, expected);
          if (expected === generation) watch();
        } catch (e) {
          if (disposed || e.name === "AbortError" || expected !== generation) return;
          error.textContent = e.message || t("unavailable");
          error.classList.remove("d-none");
        }
      }
      const changed = () => {
        filters.node = nodeFilter.value;
        filters.window = Number(windowFilter.value);
        filters.environment = environment.value;
        resync();
      };
      environment.addEventListener("change", changed);
      nodeFilter.addEventListener("change", changed);
      windowFilter.addEventListener("change", changed);
      socket = App.socket;
      const update = value => render(value),
        disconnected = () => {
          connection.textContent = t("offline");
        };
      socket?.on("admin-operations:update", update);
      socket?.on("connect", resync);
      socket?.on("disconnect", disconnected);
      visibility = () => {
        if (document.hidden) unsubscribe();
        else resync();
      };
      document.addEventListener("visibilitychange", visibility);
      cleanups.push(() => {
        unsubscribe();
        environment.removeEventListener("change", changed);
        nodeFilter.removeEventListener("change", changed);
        windowFilter.removeEventListener("change", changed);
        socket?.off("admin-operations:update", update);
        socket?.off("connect", resync);
        socket?.off("disconnect", disconnected);
        document.removeEventListener("visibilitychange", visibility);
      });
      await resync();
    }
    return {
      views: { overview },
      cleanup() {
        disposed = true;
        generation++;
        refresh?.abort();
        for (const stop of cleanups) stop();
        chart?.destroy();
        chart = null;
        cards.clear();
        sections.clear();
      }
    };
  });
})();
