"use strict";
(() => {
  window.AdminModuleRegistry.define("overview", ctx => {
    const { App, root, panel, node, button, hasGrant, canView } = ctx;
    const t = key => App.t(["admin_ops", key].join("."));
    const icon = name => {
      const item = node("i", "", (name === "pause" || name === "play" ? "fa-solid fa-" : "ki-outline ki-") + name);
      item.setAttribute("aria-hidden", "true");
      return item;
    };
    let disposed = false,
      generation = 0,
      revision = -1,
      boot = "",
      paused = false,
      socket = null,
      chart = null,
      chartReady = false,
      refresh = null,
      visibility = null;
    const cards = new Map(),
      sections = new Map();
    const destinations = new Map(
      window.AdminNavigation.available(hasGrant, root.dataset.adminRole).map(item => [
        item.id,
        window.AdminNavigation.url(item)
      ])
    );
    if (hasGrant("jobs.read")) destinations.set("jobs", "/admin?tab=tasks&taskTab=queue");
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
    function setText(element, value) {
      const next = String(value ?? "");
      if (element.textContent !== next) element.textContent = next;
    }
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
      setText(card.value, format(metric));
      setText(card.status, t(metric.state) + " · " + t(metric.scope) + " · " + metric.source);
      const extras = [];
      if (metric.usedPercent !== undefined && metric.usedPercent !== null)
        extras.push(Number(metric.usedPercent).toFixed(1) + "%");
      if (metric.oldestSeconds !== undefined && metric.oldestSeconds !== null)
        extras.push(t("oldest") + ": " + metric.oldestSeconds + "s");
      if (metric.sampleCount !== undefined) extras.push(t("samples") + ": " + metric.sampleCount);
      if (metric.measuredAt) extras.push(App.formatDateTime(metric.measuredAt));
      setText(card.detail, extras.join(" · "));
      card.value.classList.toggle("text-warning", metric.state !== "available");
    }
    async function overview() {
      await ctx.loadScript("/api/admin/assets/js/log-formatter.js");
      if (disposed) return;
      panel.replaceChildren();
      const workspace = node("div");
      workspace.dataset.operationOverview = "1";
      panel.append(workspace);
      const heading = node("div", "", "ops-heading d-flex flex-wrap align-items-center gap-3");
      const toolbar = node("div", "", "admin-operation-toolbar");
      const environment = ctx.select(["production", "test", "staging"], "production"),
        release = node("span", "", "fs-8 text-muted text-break");
      const connection = node("span", "", "badge ops-connection");
      connection.setAttribute("role", "status");
      const connectionStatus = state => {
        const label = t(state);
        if (connection.textContent !== label) connection.textContent = label;
        connection.classList.toggle("badge-light-success", state === "live");
        connection.classList.toggle("badge-light-warning", state !== "live");
      };
      connectionStatus("connecting");
      heading.append(node("h2", t("title"), "fs-2 fw-bold mb-0"), connection);
      heading.append(release);
      if (hasGrant("jobs.read")) {
        const workers = node("a", App.t("worker_overview.title"), "btn btn-sm btn-light-primary");
        workers.href = "/admin?tab=tasks&taskTab=workers";
        heading.append(workers);
      }
      workspace.append(heading);
      const nodeFilter = ctx.select(["local"], "local"),
        windowFilter = ctx.select(["15", "60", "1440"], "15");
      nodeFilter.dataset.operationNode = "1";
      environment.dataset.operationEnvironment = "1";
      ctx.field(toolbar, t("node"), nodeFilter);
      ctx.field(toolbar, t("window"), windowFilter);
      const pauseButton = button(t("pause"), () => {
        paused = !paused;
        pauseButton.textContent = t(paused ? "resume" : "pause");
        pauseButton.prepend(icon(paused ? "play" : "pause"));
        if (paused) {
          unsubscribe();
          refresh?.abort();
        } else resync();
        connectionStatus(paused ? "paused" : "connecting");
      });
      ctx.field(toolbar, t("environment"), environment);
      pauseButton.prepend(icon("pause"));
      const resyncButton = button(t("resync"), () => resync(), "btn btn-sm btn-light-primary");
      resyncButton.prepend(icon("arrows-circle"));
      toolbar.append(pauseButton, resyncButton);
      const error = node("div", "", "alert alert-warning d-none");
      error.setAttribute("role", "status");
      const priority = node("div", "", "admin-operation-signals");
      const releases = node("div", "", "admin-operation-signals ops-releases");
      const deploymentOutcome = run => {
        if (!run?.status) return t("deployment_unverified");
        const key = `update_management.labels.${run.status}`;
        const label = App.t(`update_management.labels.${run.status}`);
        return label === key ? t("deployment_unverified") : label;
      };
      const failedDeployment = run =>
        [
          "failure",
          "timed_out",
          "startup_failure",
          "action_required",
          "stale",
          "rolled_back",
          "recovery_required",
          "scope_blocked"
        ].includes(run?.status);
      const loading = node("p", App.t("common.loading"), "text-muted");
      loading.setAttribute("role", "status");
      const kpis = node("div", "", "row g-4 mb-5"),
        strip = node("div", "", "ops-services");
      strip.hidden = true;
      const incidentUrl = destinations.get("incidents");
      const attentionVisible = Boolean(
        incidentUrl ||
        destinations.get("jobs") ||
        destinations.get("updates") ||
        destinations.get("backups") ||
        destinations.get("seo") ||
        destinations.get("support") ||
        destinations.get("deposits")
      );
      const attention = node("section", "", "ops-attention card card-bordered");
      const attentionRows = node("ul", "", "list-unstyled mb-0");
      attentionRows.dataset.operationAttention = "1";
      const attentionCount = node("span", "", "badge badge-light-danger");
      const attentionTitle = node("h3", t("attention"));
      attentionTitle.prepend(icon("notification-status"));
      attentionTitle.append(attentionCount);
      attention.append(attentionTitle, attentionRows);

      const chartColumn = node("section", "", "ops-resources card card-bordered");
      const chartCard = node("details", "", "admin-operation-section");
      chartCard.dataset.operationChart = "1";
      const chartSummary = node("div", "", "ops-samples");
      const chartHost = node("div", "", "min-w-0");
      chartHost.setAttribute("aria-hidden", "true");
      chartCard.append(node("summary", t("charts")), chartHost);
      const resourceTitle = node("h3", t("resources"));
      resourceTitle.prepend(icon("graph-up"));
      const sampleTime = node("small", "", "text-muted");
      resourceTitle.append(sampleTime);
      const gauges = node("div", "", "ops-gauges");
      chartColumn.append(resourceTitle, gauges, chartSummary, chartCard);
      const activity = node("div", "", "ops-activity");
      activity.hidden = true;
      if (hasGrant("system.read") || hasGrant("api.read")) activity.append(chartColumn);
      if (attentionVisible) activity.append(attention);

      // Reuse the snapshot for these gauges. Never infer used RAM from free bytes alone.
      const readings = new Map();
      function renderResources(value) {
        for (const [name, label, symbol] of [
          ["cpu", "kpi_cpu", "pulse"],
          ["disk", "disk_used", "data"],
          ["ram", "kpi_ram", "element-11"]
        ]) {
          const metric = value.kpis?.[name];
          let item = readings.get(name);
          if (!metric) {
            item?.box.remove();
            readings.delete(name);
            continue;
          }
          if (!item) {
            const box = node("div", "", "ops-reading");
            box.dataset.resource = name;
            const dial = node("span", "", "ops-dial");
            dial.append(icon(symbol));
            const number = node("strong");
            const caption = node("span", t(label));
            const content = node("div");
            content.append(caption, number);
            box.append(dial, content);
            gauges.append(box);
            item = { box, dial, number };
            readings.set(name, item);
          }
          const percent = name === "disk" ? metric.usedPercent : name === "cpu" ? metric.value : null;
          item.dial.classList.toggle("has-percent", Number.isFinite(percent));
          item.dial.style.setProperty(
            "--percent",
            (Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0) + "%"
          );
          item.number.textContent =
            name === "ram"
              ? bytes(metric.value)
              : Number.isFinite(percent)
                ? percent.toLocaleString(undefined, { maximumFractionDigits: 1 }) + "%"
                : "—";
          const status = metric.state === "available" ? "" : t(metric.state);
          item.box.title = [status, metric.measuredAt && App.formatDateTime(metric.measuredAt)]
            .filter(Boolean)
            .join(" · ");
          item.number.classList.toggle("text-warning", Boolean(status));
          item.number.setAttribute("aria-label", [item.number.textContent, status].filter(Boolean).join(" · "));
        }
      }

      const telemetry = node("details", "", "admin-operation-section card card-bordered");
      const telemetryBody = node("div", "", "card-body p-4");
      const sectionHost = node("div", "", "row g-4");
      telemetryBody.append(node("p", t("scope_note"), "text-muted fs-8"), kpis, sectionHost);
      telemetry.append(
        node("summary", t("technical"), "d-flex align-items-center gap-2 p-4 fw-semibold cursor-pointer"),
        telemetryBody
      );
      workspace.append(error, loading, priority, activity, releases, toolbar, strip, telemetry);
      const reviewText = (key, vars) => App.t(["admin_roadmap", key].join("."), vars);
      const rolePanel = node("div", "", "ops-workspace");
      const opsPanel = node("details", "", "card card-bordered p-4 mb-4");
      const integrationRows = node("div");
      const releaseRows = node("div");
      opsPanel.append(node("summary", reviewText("integrations"), "fw-semibold"), integrationRows);
      if (hasGrant("updates.read")) {
        const details = node("details", "", "card card-bordered p-4 mb-4");
        const open = node("summary", reviewText("release_dossier"), "fw-semibold");
        details.append(open, releaseRows);
        const refreshDossier = button(reviewText("dossier_load"), async () => {
          refreshDossier.disabled = true;
          try {
            const data = await ctx.request("/api/admin/core/operations/release-dossier");
            if (disposed || !releaseRows.isConnected) return;
            releaseRows.querySelector("[data-release-dossier]")?.remove();
            const content = node("div", "", "mt-3");
            content.dataset.releaseDossier = "1";
            const row = (name, values) =>
              content.append(node("p", name + " · " + values.filter(Boolean).join(" · "), "text-break mb-2"));
            row(reviewText("dossier_runtime"), [
              data.runtime.releaseSha || "—",
              data.runtime.coreVersion,
              data.health?.state,
              t(data.status)
            ]);
            if (data.editor)
              row(reviewText("dossier_editor"), [
                data.editor.mode,
                data.editor.status,
                data.editor.sha || data.editor.baseSha,
                data.editor.phase
              ]);
            for (const run of data.runs)
              row(reviewText("dossier_pipeline"), [run.id, run.source, run.status, run.result, run.sha]);
            for (const release of data.history)
              row(reviewText("dossier_history"), [
                release.action,
                release.status,
                release.previousSha,
                release.sha,
                release.completedAt ? App.formatDateTime(release.completedAt) : ""
              ]);
            if (destinations.has("updates")) {
              const link = node("a", reviewText("dossier_logs"), "link-primary");
              link.href = destinations.get("updates");
              content.append(link);
            }
            releaseRows.append(content);
          } catch (error) {
            if (!disposed) App.toast(error.message, true);
          } finally {
            refreshDossier.disabled = false;
          }
        });
        releaseRows.append(refreshDossier);
        workspace.append(details);
      }
      if (hasGrant("system.read") || hasGrant("updates.read") || hasGrant("backups.read") || hasGrant("capacity.read"))
        workspace.append(opsPanel);
      heading.after(rolePanel);
      ctx
        .request("/api/admin/core/operations/workspace")
        .then(data => {
          if (disposed || !rolePanel.isConnected) return;
          const choose = node("select", "", "form-select form-select-sm w-auto");
          choose.setAttribute("aria-label", reviewText("workspace_view"));
          const links = node("div", "", "ops-shortcuts d-flex flex-wrap gap-2");
          const setLinks = key => {
            const urls = {
              incidents: "/admin?tab=core&coreTab=incidents",
              support: "/admin?tab=support",
              commerce: "/admin?tab=commerce",
              deposits: "/admin?tab=deposits",
              wallets: "/admin?tab=wallets",
              users: "/admin?tab=users",
              updates: "/admin?tab=updates",
              backups: "/admin?tab=backups"
            };
            links.replaceChildren();
            for (const id of data.presets[key] || []) {
              const link = node("a", reviewText("workspace_" + id), "btn btn-sm btn-light-primary");
              link.href = destinations.get(id) || urls[id];
              link.append(icon("arrow-up-right"));
              links.append(link);
            }
          };
          for (const key of Object.keys(data.presets)) {
            const option = node("option", reviewText("workspace_" + key));
            option.value = key;
            choose.append(option);
          }
          if (!choose.options.length) {
            rolePanel.remove();
            return;
          }
          choose.value = data.preset;
          setLinks(choose.value);
          choose.addEventListener("change", async () => {
            choose.disabled = true;
            try {
              const saved = await ctx.request("/api/admin/core/operations/workspace", {
                method: "PUT",
                body: { preset: choose.value }
              });
              data = saved;
              if (!disposed && choose.isConnected) setLinks(saved.preset);
            } catch (error) {
              if (!disposed) {
                choose.value = data.preset;
                App.toast(error.message, true);
              }
            } finally {
              choose.disabled = false;
            }
          });
          rolePanel.append(node("h3", reviewText("workspace_view"), "fs-6 mb-0"), choose, links);
        })
        .catch(() => rolePanel.remove());
      if (hasGrant("analytics.read")) {
        const analytics = deepLink(App.t("admin.analytics"), "analytics");
        analytics.classList.add("ops-analytics");
        analytics.append(icon("arrow-up-right"));
        heading.append(analytics);
      }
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
      const priorityCards = [
        [
          "health",
          "health",
          section => {
            const status = section?.data?.status;
            return ["up", "warning", "down"].includes(status) ? t("health_" + status) : null;
          }
        ],
        [
          "incidents",
          "incidents",
          section => section?.data?.summary?.groups ?? section?.data?.summary?.open,
          "status=active"
        ],
        ["failedJobs", "jobs", section => section?.data?.count, "status=failed"],
        ["runtime", "updates", section => section?.data?.runtime?.releaseSha],
        [
          "release",
          "updates",
          section => (section?.data?.latestDeployment ? deploymentOutcome(section.data.latestDeployment) : null)
        ],
        [
          "backup",
          "backups",
          section =>
            section?.data?.checksum?.success && section.data.checksum.checkedAt
              ? App.formatDateTime(section.data.checksum.checkedAt)
              : null
        ]
      ];
      const signalIcons = {
        health: "pulse",
        incidents: "information-2",
        failedJobs: "shield-cross",
        runtime: "devices",
        release: "rocket",
        backup: "cloud-download"
      };
      const signals = new Map();
      for (const [source, destination, getValue, query] of priorityCards) {
        const href = destinations.get(destination);
        if (!href) continue;
        const card = node("div", "", "admin-operation-card card card-bordered h-100");
        const link = node(source === "release" ? "div" : "a", "", "card-body ops-signal");
        if (link.tagName === "A") link.href = href + (query ? "&" + query : "");
        link.dataset.operationSignal = source;
        const value = node(source === "release" ? "a" : "strong", App.t("common.loading"), "ops-value text-break");
        const freshness = node("span", "", "ops-freshness text-break");
        const label = node("span", t("signal_" + source), "ops-label");
        const symbol = icon(signalIcons[source]);
        symbol.classList.add("ops-symbol");
        link.append(symbol, label, value, freshness);
        if (link.tagName === "A") link.append(icon("arrow-up-right"));
        card.append(link);
        (source === "runtime" || source === "release" || source === "backup" ? releases : priority).append(card);
        signals.set(source, { value, freshness, getValue, href });
      }
      function renderPriority(snapshot) {
        for (const [source, signal] of signals) {
          const section = snapshot.sections[source === "runtime" ? "release" : source];
          const value = signal.getValue(section);
          const data = section?.data;
          if (source === "runtime") {
            setText(signal.value, value || t("unverified"));
            signal.value.title = value || t("runtime_unverified");
            setText(
              signal.freshness,
              value
                ? [
                    t(data.runtime.source === "editor" ? "runtime_source_editor" : "runtime_source_process"),
                    data.runtimeObservedAt ? App.formatDateTime(data.runtimeObservedAt) : t("runtime_unverified")
                  ].join(" · ")
                : ""
            );
            continue;
          }
          if (source === "release") {
            const run = data?.latestDeployment;
            const exactRun = /^[1-9]\d*-[1-9]\d*$/.test(run?.runKey || "");
            if (exactRun) signal.value.href = signal.href + "&deployRun=" + encodeURIComponent(run.runKey);
            else signal.value.removeAttribute("href");
            signal.value.textContent =
              value ?? (data?.deploymentHistoryAvailable ? t("no_deployments") : t("unverified"));
            signal.value.title =
              value ?? (data?.deploymentHistoryAvailable ? t("deployment_empty") : t("deployment_unverified"));
            signal.value.classList.toggle("text-danger", failedDeployment(run));
            setText(
              signal.freshness,
              [
                run?.sha?.slice(0, 12),
                run?.startedAt ? App.formatDateTime(run.startedAt) : "",
                run && !exactRun ? t("deployment_run_unverified") : ""
              ]
                .filter(Boolean)
                .join(" · ")
            );
            continue;
          }
          setText(signal.value, value ?? t("unavailable"));
          if (source === "health") signal.value.dataset.health = data?.status || "unknown";
          signal.value.classList.toggle(
            "text-danger",
            (typeof value === "number" && value > 0) || (source === "health" && section?.data?.status === "down")
          );
          setText(
            signal.freshness,
            [
              value == null || section.state === "available" ? "" : t(section.state),
              section?.measuredAt ? App.formatDateTime(section.measuredAt) : ""
            ]
              .filter(Boolean)
              .join(" · ")
          );
        }
        const providerRows = (snapshot.sections.release?.data?.providers || []).map(row => [
          row.id,
          row.status,
          row.completedAt ? App.formatDateTime(row.completedAt) : ""
        ]);
        const tlsRows = (snapshot.sections.hosts?.data?.items || []).flatMap(row => {
          const tls = row.data?.tls;
          return tls
            ? [[row.host.label, tls.state, App.formatDateTime(tls.data?.notAfter || tls.data?.expiresAt)]]
            : [];
        });
        const smtp = (snapshot.services || []).find(row => row.name === "smtp");
        if (smtp && !providerRows.some(row => row[0] === "smtp"))
          providerRows.push(["SMTP", smtp.status, smtp.measuredAt ? App.formatDateTime(smtp.measuredAt) : ""]);
        const deploy = snapshot.sections.release?.data?.deployments;
        if (deploy) {
          const data = snapshot.sections.release.data;
          providerRows.push([reviewText("dossier_pipeline"), deploymentOutcome(data.latestDeployment)]);
        }
        const backupStatus = snapshot.sections.backup?.data?.offsite;
        if (backupStatus)
          providerRows.push([
            reviewText("workspace_backups"),
            backupStatus.success ? t("available") : t("unavailable"),
            backupStatus.checkedAt ? App.formatDateTime(backupStatus.checkedAt) : ""
          ]);
        const integrationSignature = JSON.stringify([providerRows, tlsRows]);
        if (integrationRows.dataset.signature !== integrationSignature) {
          integrationRows.dataset.signature = integrationSignature;
          integrationRows.replaceChildren();
          for (const values of [...providerRows, ...tlsRows])
            integrationRows.append(node("p", values.filter(Boolean).join(" · "), "border-bottom py-2 mb-0 text-break"));
          if (!integrationRows.childElementCount)
            integrationRows.append(node("p", t("unavailable"), "text-muted mb-0"));
        }
        if (!attentionVisible) return;
        const section = snapshot.sections.incidents;
        const incidentItems = incidentUrl ? section?.data?.items?.slice(0, 4) || [] : [];
        const lastBackup = snapshot.sections.backup?.data?.latest;
        const missingReceipt = lastBackup?.hasVerificationReceipt === false && /^[0-9T.Z-]{10,64}$/.test(lastBackup.id);
        const alerts = [
          ["jobs", snapshot.sections.failedJobs?.data?.count > 0, t("signal_failedJobs"), "status=failed"],
          [
            "updates",
            failedDeployment(snapshot.sections.release?.data?.latestDeployment) &&
              /^[1-9]\d*-[1-9]\d*$/.test(snapshot.sections.release.data.latestDeployment.runKey || ""),
            deploymentOutcome(snapshot.sections.release?.data?.latestDeployment),
            "deployRun=" + encodeURIComponent(snapshot.sections.release?.data?.latestDeployment?.runKey || "")
          ],
          [
            "backups",
            missingReceipt || snapshot.sections.backup?.data?.checksum?.success === false,
            missingReceipt ? reviewText("backup_verification_missing", { id: lastBackup.id }) : t("signal_backup"),
            missingReceipt ? "backupId=" + encodeURIComponent(lastBackup.id) : ""
          ],
          [
            "support",
            snapshot.sections.attentionTickets?.data?.count > 0,
            reviewText("pending_support", { count: snapshot.sections.attentionTickets?.data?.count })
          ],
          [
            "deposits",
            snapshot.sections.attentionDeposits?.data?.count > 0,
            reviewText("pending_deposits", { count: snapshot.sections.attentionDeposits?.data?.count })
          ],
          [
            "seo",
            snapshot.sections.seoRelease?.data?.regressions?.length > 0,
            App.t("admin_roadmap.seo_release_alert"),
            "seoTab=tools"
          ]
        ].filter(([destination, enabled]) => enabled && destinations.has(destination));
        const signature = JSON.stringify([incidentItems, alerts, section?.state]);
        if (attentionSignature === signature) return;
        attentionSignature = signature;
        attentionRows.replaceChildren();
        const total = incidentItems.length + alerts.length;
        attentionCount.hidden = !total;
        attentionCount.textContent = String(total);
        if (!incidentItems.length && !alerts.length) {
          const empty = node("li", App.t("admin_roadmap.no_priority_items"), "ops-clear text-muted");
          empty.prepend(icon("check-circle"));
          attentionRows.append(empty);
        }
        for (const [destination, , label, query] of alerts) {
          const row = node("li", "", "border-top py-2");
          const link = node("a", label, "fw-semibold text-break");
          link.href = destinations.get(destination) + (query ? "&" + query : "");
          link.prepend(icon("information-2"));
          link.append(icon("arrow-right"));
          row.append(link);
          attentionRows.append(row);
        }
        for (const item of incidentItems) {
          const row = node("li", "", "border-top py-2");
          const link = node("a", window.QuangLogFormatter.incidentTitle(item, App.t), "fw-semibold text-break");
          link.href =
            incidentUrl +
            "&status=active&" +
            (item.groupKey ? "group=" + encodeURIComponent(item.groupKey) : "focus=" + encodeURIComponent(item.id));
          const state = [App.t(`incidents_v2.severity_${item.severity}`), App.t(`incidents_v2.status_${item.status}`)];
          if (item.lastSeenAt) state.push(App.formatDateTime(item.lastSeenAt));
          link.prepend(icon("notification-status"));
          link.append(icon("arrow-right"));
          row.append(link, node("div", state.join(" · "), "fs-8 text-muted"));
          attentionRows.append(row);
        }
      }
      let attentionSignature;
      function renderSection(name, section) {
        if (!sections.has(name)) {
          const wrap = node("div", "", "col-12 col-xl-6");
          const details = node("details", "", "card card-bordered h-100");
          details.dataset.operationSection = name;
          details.classList.add("admin-operation-section");
          const summary = node("summary", "", "card-header p-4 d-flex align-items-center gap-3");
          const state = node("span", "", "badge badge-light"),
            content = node("div", "", "card-body p-4");
          const [tab, core] = links[name] || [];
          summary.append(node("span", t("section_" + name), "fw-bold"), state);
          details.append(summary, content);
          if (destinations.has(core || tab) || (tab && !core && canView(tab))) {
            const link = deepLink(t("open_tool"), tab, core);
            link.classList.add("px-4", "pb-4");
            details.append(link);
          }
          wrap.append(details);
          sectionHost.append(wrap);
          sections.set(name, { wrap, details, state, content, signature: null });
          details.addEventListener("toggle", () => {
            if (details.open && !disposed && latest?.sections[name]) renderSection(name, latest.sections[name]);
          });
        }
        const item = sections.get(name);
        setText(item.state, t(section.state));
        item.state.classList.toggle("badge-light-warning", section.state !== "available");
        // Skip serialization and DOM rebuilds for collapsed diagnostics.
        if (!telemetry.open || !item.details.open) return;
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
          add(t("latest"), App.formatDateTime(data.latest?.createdAt) || data.latest?.id);
          add(
            t("checksum"),
            data.checksum?.success === true ? App.formatDateTime(data.checksum.checkedAt) : t("unavailable")
          );
          add(
            t("offsite"),
            data.offsite?.success === true ? App.formatDateTime(data.offsite.checkedAt) : t("unavailable")
          );
          add(
            t("restore"),
            data.restoreDrill?.success === true ? App.formatDateTime(data.restoreDrill.checkedAt) : t("unavailable")
          );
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
          const state = data.state === "up" ? t("available") : t("unavailable");
          add(t("status"), state);
          add(t("active"), data.active);
        } else if (name === "release") {
          add(t("version"), data.runtime?.coreVersion);
          add("SHA", data.runtime?.releaseSha || t("unavailable"));
          add(t("deployments"), data.deployments?.state);
          for (const deployment of data.deployments?.items || [])
            add(
              deployment.target?.slice(0, 12) || deployment.id,
              [deployment.action, deployment.status, App.formatDateTime(deployment.completedAt || deployment.startedAt)]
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
              App.formatDateTime(value.lastSeenAt || value.startedAt || value.oldest)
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
      let latest;
      telemetry.addEventListener("toggle", () => {
        if (!telemetry.open || disposed || !latest) return;
        for (const [name, item] of sections)
          if (item.details.open && latest.sections[name]) renderSection(name, latest.sections[name]);
      });
      chartCard.addEventListener("toggle", () => {
        if (disposed || !latest) return;
        if (chartCard.open) renderChart(latest);
        watch();
      });
      function render(value, expected = generation) {
        if (
          disposed ||
          paused ||
          expected !== generation ||
          (value.generation && value.generation !== String(generation))
        )
          return;
        if (value.bootId !== boot) {
          boot = value.bootId;
          revision = -1;
        }
        if (!Number.isFinite(value.sequence) || value.sequence < revision) return;
        revision = value.sequence;
        error.classList.add("d-none");
        loading.hidden = true;
        activity.hidden = false;
        renderPriority(value);
        renderResources(value);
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
            setText(option, host.label);
          }
          if (filters.node !== "local" && !ids.has(filters.node)) {
            filters.node = "local";
            queueMicrotask(() => {
              if (!disposed) resync();
            });
          }
          nodeFilter.value = filters.node;
        }
        setText(
          release,
          ["v" + value.release.coreVersion, value.release.releaseSha?.slice(0, 12)].filter(Boolean).join(" · ")
        );
        connectionStatus(paused ? "paused" : socket?.connected ? "live" : "offline");
        for (const [name, metric] of Object.entries(value.kpis || {})) renderCard(name, metric, kpis);
        strip.hidden = !value.services?.length;
        if (!strip.firstChild) strip.append(node("strong", t("services")));
        const services = value.services || [];
        while (strip.childElementCount > services.length + 1) strip.lastElementChild.remove();
        services.forEach((service, index) => {
          let badge = strip.children[index + 1];
          if (!badge) {
            badge = node("span");
            strip.append(badge);
          }
          setText(
            badge,
            service.name +
              " · " +
              (service.status === "up"
                ? t("available")
                : ["disabled", "stopped", "unavailable", "not_configured", "blocked"].includes(service.status)
                  ? t(service.status)
                  : service.status)
          );
          badge.className =
            "badge text-wrap text-start " +
            (service.state === "available" && service.status === "up" ? "badge-light-success" : "badge-light-warning");
          badge.title =
            service.source + " · " + service.coverage + " · " + (App.formatDateTime(service.measuredAt) || "—");
        });
        for (const [name, section] of Object.entries(value.sections || {}))
          if (name !== "failedJobs") renderSection(name, section);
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
        latest = value;
        renderChart(value);
      }
      function renderChart(value) {
        const points = value.points || [];
        const latestPoint = points.at(-1);
        const samples = [];
        if (value.sections.api) {
          for (const [key, name] of [
            ["rps", "rps"],
            ["p95", "p95Ms"],
            ["errors", "serverErrors"]
          ]) {
            const metric = value.kpis?.[key];
            if (!metric) continue;
            const cell = node("div", t(name));
            const reading = node(
              "strong",
              Number.isFinite(metric.value) ? metric.value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : "—"
            );
            if (metric.state !== "available") {
              reading.title = t(metric.state);
              reading.classList.add("text-warning");
            }
            cell.append(reading);
            samples.push(cell);
          }
        }
        chartSummary.replaceChildren(...samples);
        sampleTime.textContent = latestPoint ? App.formatDateTime(latestPoint.at) : t("insufficient_data");
        sampleTime.title = t("latest_sample");
        if (!chartCard.open || disposed || !window.ApexCharts) return;
        const markers = (value.sections.release?.data?.deployments?.items || [])
          .filter(item => item.completedAt && item.target)
          .slice(0, 10)
          .map(item => ({
            x: Date.parse(item.completedAt),
            label: { text: item.target.slice(0, 7) + " · " + item.status }
          }));
        const series = [];
        if (value.sections.api) {
          series.push({ name: "RPS", data: points.map(p => [p.at, p.rps]) });
          series.push({ name: "p95 ms", data: points.map(p => [p.at, p.p95Ms]) });
        }
        if (value.sections.health) series.push({ name: "CPU %", data: points.map(p => [p.at, p.cpu]) });
        if (!chart) {
          const drawing = new window.ApexCharts(chartHost, {
            chart: {
              type: "line",
              height: 240,
              animations: { enabled: false },
              toolbar: { show: false },
              foreColor: "var(--bs-gray-600)"
            },
            colors: ["#3175ee", "#f5a342", "#14b8a6"],
            stroke: { width: 2 },
            grid: { borderColor: "var(--bs-border-color)" },
            noData: { text: t("insufficient_data") },
            xaxis: { type: "datetime", labels: { formatter: App.siteTime.chartLabel, hideOverlappingLabels: true } },
            tooltip: { x: { formatter: App.formatDateTime } },
            yaxis: [{ title: { text: "RPS / CPU %" } }, { opposite: true, title: { text: "p95 ms" } }],
            annotations: { xaxis: markers },
            series
          });
          chart = drawing;
          drawing
            .render()
            .then(() => {
              if (disposed) return;
              chartReady = true;
              if (latest !== value) renderChart(latest);
            })
            .catch(() => {
              if (disposed) return;
              drawing.destroy();
              chart = null;
            });
        } else if (chartReady) {
          void chart.updateOptions({ annotations: { xaxis: markers }, series }, false, false).catch(() => {});
        }
      }
      const unsubscribe = () =>
        socket?.emit("admin-operations:watch", { enabled: false, generation: String(generation) });
      function watch() {
        if (disposed || paused || document.hidden || !socket?.connected) return;
        const expected = generation;
        socket.emit(
          "admin-operations:watch",
          { ...filters, generation: String(expected), enabled: true, latestOnly: !chartCard.open },
          ack => {
            if (disposed || paused || expected !== generation) return;
            if (ack?.error) {
              error.textContent = t("permission_denied");
              error.classList.remove("d-none");
              return;
            }
            if (ack) render(ack, expected);
          }
        );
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
          loading.hidden = true;
          if (!latest) {
            for (const signal of signals.values()) signal.value.textContent = t("unavailable");
            activity.hidden = true;
          }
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
      const update = value => {
          if (!document.hidden) render(value);
        },
        disconnected = () => {
          connectionStatus(paused ? "paused" : "offline");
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
