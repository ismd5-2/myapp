"use strict";
(() => {
  const t = key => App.t(["admin_ops", key].join("."));
  const n = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  window.renderAdminOperationsTool = async (
    host,
    {
      kind,
      showMerge,
      has,
      isAdmin = false,
      alive = () => true,
      request = async (url, options) => (await App.request(url, options)).data
    } = {}
  ) => {
    host.dataset.operationsTool = kind;
    let disposed = false,
      generation = 0,
      data = null,
      modal = null,
      disposeMerge,
      disposeTrends;
    const pagers = new Map(),
      controllers = new Set(),
      menus = new Set();
    const active = () => !disposed && alive() && host.isConnected;
    const api = async (path, options = {}) => {
      if (!active()) throw new DOMException("Disposed", "AbortError");
      const controller = new AbortController();
      const cancel = () => controller.abort(options.signal?.reason);
      if (options.signal?.aborted) cancel();
      else options.signal?.addEventListener("abort", cancel, { once: true });
      controllers.add(controller);
      try {
        const result = await request("/api/admin/core/operations" + path, { ...options, signal: controller.signal });
        if (!active()) throw new DOMException("Disposed", "AbortError");
        return result;
      } finally {
        options.signal?.removeEventListener("abort", cancel);
        controllers.delete(controller);
      }
    };
    const button = (label, action, cls = "btn btn-sm btn-light-primary") => {
      const el = n("button", label, cls);
      el.type = "button";
      el.onclick = async () => {
        if (el.disabled) return;
        el.disabled = true;
        try {
          await action(el);
        } catch (error) {
          if (active() && error.name !== "AbortError") App.toast(error.message, true);
        } finally {
          if (el.isConnected) el.disabled = false;
        }
      };
      return el;
    };
    const input = (value = "", type = "text") => {
      const el = n("input", "", "form-control form-control-sm");
      el.type = type;
      el.value = value;
      return el;
    };
    const field = (parent, label, control) => {
      const el = n("label", "", "d-block mb-3");
      el.append(n("span", label, "form-label"), control);
      parent.append(el);
      return control;
    };
    const box = (title, parent = host) => {
      const card = n("section", "", "card card-bordered mb-5 min-w-0"),
        body = n("div", "", "card-body p-4");
      body.append(n("h3", title, "fs-4 text-break mb-4"));
      card.append(body);
      parent.append(card);
      return body;
    };
    const pre = data => {
      const el = n("pre", JSON.stringify(data, App.siteTime.jsonReplacer, 2), "bg-light p-3 rounded text-break fs-8");
      el.style.maxHeight = "360px";
      el.style.overflow = "auto";
      el.style.whiteSpace = "pre-wrap";
      return el;
    };
    const row = (body, values) => {
      const tr = n("tr");
      for (const value of values) {
        const td = n("td", "", "text-break");
        value instanceof Node ? td.append(value) : (td.textContent = String(value ?? "—"));
        tr.append(td);
      }
      body.append(tr);
    };
    const table = (parent, labels, mount) => {
      if (!parent.isConnected) host.append(parent);
      const wrap = n("div", "", "table-responsive"),
        table = n("table", "", "table table-row-bordered align-middle"),
        head = n("thead"),
        tr = n("tr"),
        rows = n("tbody");
      for (const label of labels) tr.append(n("th", label));
      head.append(tr);
      table.append(head, rows);
      wrap.append(table);
      parent.append(wrap);
      const pager = mount(rows);
      pagers.set(pager, parent);
      return pager;
    };
    const reportError = error => {
      if (active()) App.toast(error.message, true);
    };
    const localTable = (parent, tableId, labels, items, searchText, draw) =>
      table(parent, labels, target =>
        App.ui.snapshotTable({
          tableId,
          target,
          items,
          searchText,
          isActive: active,
          append: (items, { target }) => items.forEach(item => draw(target, item)),
          onError: reportError
        })
      );
    const remoteTable = (parent, tableId, labels, fetchPage, draw, searchLabel) =>
      table(parent, labels, target =>
        App.ui.dataTable({
          tableId,
          target,
          mode: "cursor",
          isActive: active,
          fetchPage,
          search: Boolean(searchLabel),
          searchLabel,
          append: (items, { target }) => items.forEach(item => draw(target, item)),
          onError: reportError
        })
      );
    const historyTable = (parent, tableId, path, render = pre) =>
      remoteTable(
        parent,
        tableId,
        [t("measured"), t("metrics")],
        ({ page, cursor, limit, query, signal, numbered }) =>
          api(
            path +
              (path.includes("?") ? "&" : "?") +
              new URLSearchParams({ limit, ...query, ...(numbered ? { page } : cursor ? { cursor } : {}) }),
            { signal }
          ),
        (rows, item) => row(rows, [App.formatDateTime(item.at), render(item.values || item.rows)]),
        App.adminUI.tableText("search_site_date")
      );
    const openRecord = (content, title) => {
      host.append(content);
      modal = App.editors.open(content, {
        record: true,
        title,
        onClose: () => {
          for (const [pager, parent] of pagers)
            if (parent === content || content.contains(parent)) {
              pager.destroy();
              pagers.delete(pager);
            }
          content.remove();
        }
      });
    };
    const cleanupView = () => {
      generation++;
      disposeMerge?.();
      disposeMerge = null;
      disposeTrends?.();
      disposeTrends = null;
      modal?.dispose();
      modal = null;
      for (const pager of pagers.keys()) pager.destroy();
      pagers.clear();
      for (const menu of menus) menu.cleanup?.();
      menus.clear();
    };
    async function refresh() {
      cleanupView();
      host.replaceChildren();
      if (kind === "capacity") await capacity();
      if (kind === "redis") await redis();
      if (kind === "database") await database();
      if (kind === "source") await source();
      App.ui?.mount?.(host);
    }
    const diskBytes = (value, signed = false) => {
      if (!Number.isFinite(value)) return "—";
      const magnitude = Math.abs(value);
      const unit = magnitude >= 2 ** 30 ? 3 : magnitude >= 2 ** 20 ? 2 : magnitude >= 1024 ? 1 : 0;
      const prefix = signed && value > 0 ? "+" : "";
      return prefix + (value / 1024 ** unit).toFixed(unit ? 2 : 0) + " " + ["B", "KiB", "MiB", "GiB"][unit];
    };
    function showDisk(item, preview) {
      const panel = n("div", "", "min-w-0"),
        usage = item.data?.diskUsage,
        data = Array.isArray(usage?.disks) ? usage.disks : [];
      panel.dataset.diskUsage = item.host.id;
      const line = (label, value, cls = "text-gray-900") => {
        const block = n("div", "", "col-6 col-md-3");
        block.append(n("div", t(label), "fs-8 text-muted"), n("div", value, "fw-semibold text-break " + cls));
        return block;
      };
      const when = Date.parse(usage?.measuredAt);
      const stale =
        item.state !== "available" ||
        usage?.state === "stale" ||
        !Number.isFinite(when) ||
        Date.now() - when > 15 * 60000;
      if (!data.length) {
        const state = usage?.state;
        const message =
          state === "disabled" ? "usage_disabled" : state === "pending" ? "usage_pending" : "usage_unavailable";
        panel.append(n("p", t(message), "text-muted"));
      } else {
        panel.append(n("div", t("measured") + " · " + App.formatDateTime(usage.measuredAt), "text-muted mb-2"));
        if (stale) panel.append(n("p", t("usage_stale"), "text-warning fw-semibold"));
        if (!usage.inventory) panel.append(n("p", t("usage_inventory"), "text-warning"));
      }
      for (const disk of data) {
        const card = n("section", "", "border rounded p-4 mb-4"),
          title = n("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3"),
          metrics = n("div", "", "row g-3 mb-4");
        title.append(n("h4", (disk.root ? t("usage_root") : t("disk")) + " · " + disk.id.slice(0, 8), "fs-5 mb-0"));
        if (disk.partial) title.append(n("span", t("usage_partial"), "badge badge-light-warning"));
        const low = !stale && Number.isFinite(disk.free) && disk.free < 20 * 2 ** 30;
        if (low) title.append(n("span", t("usage_low"), "badge badge-light-danger"));
        metrics.append(
          line("usage_free", diskBytes(disk.free), low ? "text-danger" : "text-gray-900"),
          line("usage_used", diskBytes(disk.used)),
          line("usage_day", diskBytes(disk.day?.used, true)),
          line("usage_week", diskBytes(disk.week?.used, true))
        );
        const bar = n("div", "", "progress h-6px mb-4"),
          fill = n("div", "", "progress-bar " + (low ? "bg-danger" : "bg-primary"));
        fill.style.width = Math.min(100, (100 * disk.used) / Math.max(disk.capacity, 1)) + "%";
        bar.setAttribute("aria-hidden", "true");
        bar.append(fill);
        card.append(title, metrics, bar);
        for (const key of ["backup", "mongodb", "files", "logs", "cache", "docker", "other"]) {
          const other = key === "other",
            group = disk.groups[key];
          const incomplete = group?.partial || usage.missing?.includes(key);
          const block = n("div", "", "border-top py-3"),
            heading = n("div", "", "d-flex flex-wrap align-items-center gap-2 fw-bold mb-1"),
            values = n("div", "", "row g-2");
          block.dataset.diskGroup = key;
          heading.append(n("span", t("usage_" + key)));
          if (incomplete) heading.append(n("span", t("usage_partial"), "badge badge-light-warning"));
          const change = point => diskBytes(other ? point?.other : point?.groups?.[key], true);
          values.append(
            line(
              "usage_allocated",
              incomplete && !group?.allocated ? "—" : diskBytes(other ? disk.other : group?.allocated)
            ),
            line("usage_logical", incomplete && !group?.logical ? "—" : diskBytes(group?.logical)),
            line("usage_day", change(disk.day)),
            line("usage_week", change(disk.week))
          );
          block.append(heading, values);
          card.append(block);
        }
        for (const [period, point] of [
          ["usage_day", disk.day],
          ["usage_week", disk.week]
        ]) {
          if (point?.at)
            card.append(n("div", t(period) + " · " + App.formatDateTime(point.at * 1000), "fs-8 text-muted"));
        }
        panel.append(card);
      }
      panel.append(n("p", t("usage_note"), "fs-7 text-muted"));
      if (preview && !stale && data.length)
        panel.append(
          button(t("cleanup_preview"), async () => {
            modal?.dispose();
            await preview();
          })
        );
      openRecord(panel, t("usage_open") + " · " + item.host.label);
    }
    async function capacity() {
      const result = await api("/capacity");
      if (!active()) return;
      const head = box(t("capacity_title"));
      head.append(n("p", t("capacity_note"), "text-muted"), button(t("resync"), refresh), pre(result.policy));
      if (has("capacity.write")) {
        const add = box(t("register_host")),
          address = field(add, t("address"), input()),
          label = field(add, t("name"), input()),
          fingerprint = field(add, t("ssh_fingerprint"), input()),
          username = field(add, t("username"), input("root")),
          port = field(add, t("port"), input(22, "number"));
        const environment = field(add, t("environment"), input("test")),
          roles = field(add, t("roles"), input("staging")),
          tags = field(add, t("tags"), input());
        add.append(
          button(t("register"), async () => {
            const record = await api("/hosts", {
              method: "POST",
              body: {
                address: address.value,
                label: label.value,
                fingerprint: fingerprint.value,
                username: username.value,
                port: Number(port.value),
                environment: environment.value,
                roles: roles.value
                  .split(",")
                  .map(x => x.trim())
                  .filter(Boolean),
                tags: tags.value
                  .split(",")
                  .map(x => x.trim())
                  .filter(Boolean)
              }
            });
            const publicKey = n("textarea", "", "form-control font-monospace mt-3");
            publicKey.readOnly = true;
            publicKey.value = record.publicKey;
            add.append(
              n("p", t("install_host_key"), "text-warning"),
              publicKey,
              n("p", t("host_registration_id") + ": " + record.id, "text-break")
            );
          })
        );
      }
      localTable(
        host,
        "admin.vps-capacity-hosts",
        [t("name"), t("environment"), t("status"), t("disk"), t("memory"), t("actions")],
        result.items,
        item => [item.host.label, item.host.environment, item.state].join(" "),
        (rows, item) => {
          const mount = item.data?.mounts?.find(row => row.state === "available")?.data;
          const showDetail = async () => {
            const detail = n("div");
            detail.append(pre(item));
            historyTable(detail, "admin.vps-capacity-history", "/history?stream=" + item.host.slot);
            openRecord(detail, item.host.label);
          };
          let actions = button(t("detail"), showDetail);
          let preview;
          if (has("capacity.write")) {
            const reserve = async () => {
              const form = n("div"),
                disk = field(form, t("disk_gib"), input(2, "number")),
                ram = field(form, t("memory_mib"), input(0, "number")),
                ttl = field(form, t("lease_seconds"), input(1800, "number"));
              form.append(
                button(t("reserve"), async () => {
                  if (!(await App.confirm(t("confirm_capacity")))) return;
                  const receipt = await api("/hosts/" + item.host.id + "/capacity-reserve", {
                    method: "POST",
                    body: {
                      purpose: "build",
                      diskBytes: Number(disk.value) * 1073741824,
                      memoryBytes: Number(ram.value) * 1048576,
                      ttlSeconds: Number(ttl.value)
                    }
                  });
                  form.append(
                    pre(receipt),
                    button(t("release_lease"), async () => {
                      await api("/hosts/" + item.host.id + "/capacity-release", {
                        method: "POST",
                        body: { id: receipt.id }
                      });
                      App.editors.close(form);
                    })
                  );
                })
              );
              openRecord(form, t("capacity_preflight"));
            };
            preview = async () => {
              const preview = await api("/hosts/" + item.host.id + "/cleanup-preview", { method: "POST", body: {} }),
                form = n("div"),
                selected = new Set();
              const candidates = preview.items.filter(object => !object.protected);
              const estimate = candidates.every(object => Number.isFinite(object.estimatedBytes))
                ? candidates.reduce((total, object) => total + object.estimatedBytes, 0)
                : null;
              form.append(
                n("div", t("usage_candidates") + " · " + diskBytes(estimate), "fw-bold mb-2"),
                n("p", t("usage_estimate"), "text-muted"),
                n("p", t("cleanup_note"), "text-warning"),
                pre({ expiresAtUnix: preview.expiresAtUnix, protectedCategories: preview.protectedCategories })
              );
              localTable(
                form,
                "admin.vps-capacity-cleanup",
                [t("select"), t("object"), t("estimated_bytes"), t("status")],
                preview.items,
                object => [object.id, object.reason].join(" "),
                (rows, object) => {
                  const check = input("", "checkbox");
                  check.checked = selected.has(object.id);
                  check.disabled = object.protected;
                  check.setAttribute("aria-label", object.id);
                  check.onchange = () => (check.checked ? selected.add(object.id) : selected.delete(object.id));
                  row(rows, [check, object.id, object.estimatedBytes, object.reason]);
                }
              );
              form.append(
                button(t("execute_selected"), async () => {
                  if (!selected.size) throw new Error(t("select_first"));
                  if (!(await App.confirm(t("confirm_cleanup") + "\n" + [...selected].join("\n")))) return;
                  form.append(
                    pre(
                      await api("/hosts/" + item.host.id + "/cleanup-execute", {
                        method: "POST",
                        body: { id: preview.id, objects: [...selected] }
                      })
                    )
                  );
                })
              );
              openRecord(form, t("cleanup_preview"));
            };
            actions = App.actionMenu(
              [
                { label: t("detail"), action: showDetail },
                { label: t("reserve"), action: reserve },
                { label: t("cleanup_preview"), action: preview }
              ],
              { label: t("actions") }
            );
            menus.add(actions);
          }
          const storage = n("div", "", "d-flex flex-column align-items-start gap-1");
          storage.append(
            n("span", mount ? diskBytes(mount.availableBytes) + " · " + mount.usedPercent + "%" : "—"),
            button(t("usage_open"), () => showDisk(item, preview), "btn btn-sm btn-light-primary")
          );
          row(rows, [
            item.host.label,
            item.host.environment,
            item.state,
            storage,
            item.data?.memory?.MemAvailableBytes
              ? (item.data.memory.MemAvailableBytes / 1048576).toFixed(0) + " MiB"
              : "—",
            actions
          ]);
        }
      );
    }
    function redisTrends(parent) {
      const details = n("details", "", "mt-4");
      details.append(n("summary", t("redis_trends"), "fw-semibold"));
      const chartHost = n("div", "", "mt-3");
      chartHost.dataset.redisTrendChart = "1";
      const source = n("select", "", "form-select form-select-sm");
      const metric = n("select", "", "form-select form-select-sm");
      const metrics = {
        redisMemoryBytes: ["redis_memory", "MiB", 1048576],
        redisEvictionsInSample: ["redis_evictions", "", 1],
        redisErrorsInSample: ["redis_errors_in_sample", "", 1],
        redisLatencyMs: ["redis_latency", "ms", 1]
      };
      const option = (control, value, label) => {
        const item = n("option", label);
        item.value = value;
        control.append(item);
      };
      for (const [key, [label]] of Object.entries(metrics)) option(metric, key, t(label));
      details.append(n("p", t("redis_trends_note"), "text-muted mt-3 mb-2"));
      field(details, t("redis_trends_source"), source);
      field(details, t("metrics"), metric);
      const expected = generation;
      let samples = [],
        chart = null,
        loaded = false,
        loading = false;
      const live = () => active() && expected === generation;
      const destroyChart = () => {
        chart?.destroy();
        chart = null;
      };
      async function draw() {
        if (!loaded || !details.open || !live()) return;
        destroyChart();
        chartHost.replaceChildren();
        const [label, unit, divisor] = metrics[metric.value];
        const data = [];
        for (const point of samples) {
          if (point.identity !== source.value) continue;
          const previous = data.at(-1)?.[0];
          if (previous && point.at - previous > 600000) data.push([previous + 300000, null]);
          const value = point.values?.[metric.value];
          data.push([point.at, Number.isFinite(value) ? value / divisor : null]);
        }
        if (!data.some(([, value]) => value !== null)) {
          chartHost.textContent = t("insufficient_data");
          return;
        }
        if (!window.ApexCharts) throw new Error(t("unavailable"));
        chart = new window.ApexCharts(chartHost, {
          chart: {
            type: "line",
            height: 240,
            animations: { enabled: false },
            toolbar: { show: false },
            foreColor: "var(--bs-gray-600)"
          },
          stroke: { width: 2 },
          markers: { size: 3 },
          xaxis: { type: "datetime", labels: { formatter: App.siteTime.chartLabel, hideOverlappingLabels: true } },
          yaxis: { min: 0, labels: { formatter: value => Number(value.toFixed(2)) + (unit ? " " + unit : "") } },
          tooltip: { x: { formatter: value => App.formatDateTime(value) } },
          series: [{ name: t(label), data }]
        });
        await chart.render();
      }
      async function load() {
        if (loading || !live()) return;
        loading = true;
        try {
          const result = await api("/redis/trends");
          if (!live()) return;
          samples = result.items.map(point => ({ ...point, at: Date.parse(point.at) }));
          const last = source.value;
          const newest = new Map(samples.map(point => [point.identity, point.at]));
          source.replaceChildren();
          for (const [id, at] of [...newest].sort((a, b) => b[1] - a[1]))
            option(source, id, (id?.split(":")[0].slice(0, 8) || "—") + " · " + App.formatDateTime(at));
          if (newest.has(last)) source.value = last;
          loaded = true;
          await draw();
        } finally {
          loading = false;
        }
      }
      const report = error => {
        if (live() && error.name !== "AbortError") {
          chartHost.textContent = error.message;
          App.toast(error.message, true);
        }
      };
      details.ontoggle = () => {
        if (details.open) void (loaded ? draw() : load()).catch(report);
        else destroyChart();
      };
      source.onchange = metric.onchange = () => void draw().catch(report);
      details.append(button(t("redis_refresh_status"), load), chartHost);
      parent.append(details);
      disposeTrends = destroyChart;
    }
    async function redis() {
      const overview = box(t("section_redis"));
      const metrics = n("div", t("loading"), "my-3");
      const number = (value, unit = "") =>
        value == null || value === "" || !Number.isFinite(Number(value))
          ? "—"
          : new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 1 }).format(Number(value)) +
            unit;
      const memory = value => number(value == null ? null : Number(value) / 1048576, " MiB");
      const readings = values => {
        const list = n("dl", "", "row mb-0");
        for (const [label, value] of values)
          list.append(n("dt", t(label), "col-6 text-break"), n("dd", value ?? "—", "col-6 text-break"));
        return list;
      };
      const refreshStatus = async () => {
        const sample = await api("/redis/server");
        const data = sample.data || {};
        const info = data.info || {};
        const state = sample.state === "available" ? data.state : sample.state;
        metrics.replaceChildren(
          n("p", t(state || "unavailable"), "fw-semibold mb-2"),
          readings([
            ["measured", App.formatDateTime(data.measuredAt || sample.measuredAt) || "—"],
            ["redis_trends_source", t("redis_source_server")],
            ["redis_memory", memory(info.used_memory)],
            ["redis_memory_limit", Number(info.maxmemory) === 0 ? t("redis_unlimited") : memory(info.maxmemory)],
            ["redis_server_hit_rate", number(data.window?.hitRatePct, "%")],
            ["redis_evictions", number(data.window?.evictions)],
            ["redis_clients", number(info.connected_clients)],
            ["redis_blocked_clients", number(info.blocked_clients)]
          ])
        );
        if (data.state === "available" && data.window?.hitRatePct == null)
          metrics.append(n("p", t("redis_hit_rate_waiting"), "text-muted mt-2 mb-0"));
        if (data.info) {
          const details = n("details", "", "mt-3");
          details.append(
            n("summary", t("redis_diagnostics"), "fw-semibold"),
            readings([
              ["version", info.redis_version],
              ["redis_uptime", number(info.uptime_in_seconds, " s")],
              ["redis_eviction_policy", info.maxmemory_policy],
              ["redis_replication_role", info.role],
              ["redis_replica_count", number(info.connected_slaves)],
              ["redis_rdb_status", info.rdb_last_bgsave_status],
              ["redis_aof_status", info.aof_enabled === "0" ? App.t("activity.disabled") : info.aof_last_write_status]
            ])
          );
          metrics.append(details);
        }
        if (!data.slowlog) return;
        const slowlog = n("details", "", "mt-3");
        slowlog.append(n("summary", t("redis_slowlog"), "fw-semibold"));
        if (data.slowlog.items?.length) {
          const list = n("ul", "", "mt-2 mb-0");
          for (const entry of data.slowlog.items)
            list.append(
              n(
                "li",
                [
                  App.formatDateTime(entry.timestamp * 1000),
                  entry.command,
                  number(entry.durationUs / 1000, " ms")
                ].join(" · ")
              )
            );
          slowlog.append(list);
        } else
          slowlog.append(n("p", t(data.slowlog.state === "available" ? "redis_slowlog_empty" : data.slowlog.state)));
        metrics.append(slowlog);
      };
      overview.append(button(t("redis_refresh_status"), refreshStatus), metrics);
      redisTrends(overview);
      const history = box(t("history"));
      historyTable(history, "admin.redis-metric-history", "/redis/history", values =>
        readings([
          ["redis_memory", memory(values.redisMemoryBytes)],
          ["redis_server_hit_rate", number(values.redisServerHitRatePct, "%")],
          ["redis_total_evictions", number(values.redisEvictions)],
          ["redis_errors_in_sample", number(values.redisErrorsInSample)],
          ["redis_uptime", number(values.redisUptimeSeconds, " s")],
          ["redis_latency", number(values.redisLatencyMs, " ms")],
          ["l1", number(values.l1HitRate, "%")]
        ])
      );
      const main = box(t("redis_title"));
      main.append(n("p", t("redis_note"), "text-muted"));
      const types = n("select", "", "form-select form-select-sm");
      for (const kind of ["", "string", "hash", "list", "set", "zset", "stream"]) {
        const option = n("option", kind || t("redis_any_type"));
        option.value = kind;
        types.append(option);
      }
      const prefix = field(main, t("prefix"), input()),
        type = field(main, t("type"), types),
        result = n("div");
      main.append(
        button(t("search"), async () => {
          const filters = { prefix: prefix.value, type: type.value };
          for (const [pager, parent] of pagers)
            if (parent === result) {
              pager.destroy();
              pagers.delete(pager);
            }
          result.replaceChildren();
          remoteTable(
            result,
            "admin.redis-keys",
            [t("key"), t("type"), "TTL ms", t("approx_bytes"), t("classification"), t("actions")],
            ({ cursor, signal }) =>
              api("/redis/keys?" + new URLSearchParams({ ...filters, ...(cursor ? { cursor } : {}) }), { signal }),
            (rows, item) => {
              row(rows, [
                item.key,
                item.type,
                item.ttlMs === -1 ? t("redis_no_expiry") : item.ttlMs === -2 ? t("redis_key_missing") : item.ttlMs,
                item.memoryBytes,
                t("redis_category_" + item.category),
                !item.restricted && has("cache.inspect") && (!item.sensitive || isAdmin)
                  ? button(t("detail"), () => redisDetail(item))
                  : "—"
              ]);
            }
          );
        })
      );
      main.append(result);
      try {
        await refreshStatus();
      } catch (error) {
        if (active() && error.name !== "AbortError") metrics.textContent = error.message;
      }
    }
    async function redisDetail(item) {
      const form = n("div"),
        detail = await api("/redis/detail", { method: "POST", body: { key: item.key } });
      form.append(
        n("p", detail.key, "fw-semibold font-monospace text-break"),
        n(
          "p",
          [detail.type, t("redis_category_" + detail.category), detail.ttlMs >= 0 ? detail.ttlMs + " ms" : null]
            .filter(Boolean)
            .join(" · "),
          "text-muted"
        )
      );
      if (detail.state === "missing") {
        form.append(n("p", t("redis_key_missing")));
        openRecord(form, t("redis_record"));
        return;
      }
      const values = box(t("value"), form);
      if (has("cache.write") && detail.state === "available") {
        const area = n("textarea", "", "form-control font-monospace mb-3");
        area.rows = 10;
        area.value =
          detail.type === "string"
            ? JSON.stringify(detail.value)
            : JSON.stringify(
                detail.type === "hash"
                  ? { field: "", value: "" }
                  : detail.type === "list"
                    ? { index: 0, value: "" }
                    : detail.type === "zset"
                      ? { member: "", score: 0 }
                      : ""
              );
        if (detail.type === "string" && detail.nextCursor) {
          area.disabled = true;
          if (isAdmin)
            form.append(
              button(t("load_full_editor"), async () => {
                const full = await api("/redis/detail", { method: "POST", body: { key: item.key, full: true } });
                if (full.nextCursor || full.state !== "available" || full.type !== "string")
                  throw new Error(t("conflict"));
                area.value = JSON.stringify(full.value);
                area.disabled = false;
                detail.revision = full.revision;
                detail.expiresAt = full.expiresAt;
              })
            );
        }
        const ttl = field(form, t("ttl_policy"), input("preserve"));
        form.append(n("p", t("redis_edit_shape"), "text-muted"), area);
        const apply = async action => {
          if (action === "edit" && area.disabled) throw new Error(t("load_full_editor"));
          const input = {
            key: item.key,
            action,
            value: action === "edit" ? JSON.parse(area.value) : null,
            ttl: ttl.value,
            expectedRevision: detail.revision,
            expectedExpiry: detail.expiresAt,
            confirmedSensitive: detail.sensitive === true
          };
          if (detail.sensitive && !(await App.confirm(t("sensitive_mutation")))) return;
          const preview = await api("/redis/preview", { method: "POST", body: input });
          if (!(await App.confirm(t("confirm_redis") + "\n" + JSON.stringify(preview, null, 2)))) return;
          await api("/redis/apply/" + preview.id, { method: "POST", body: input });
          App.editors.close(form);
          App.toast(t("saved"));
        };
        if (["string", "hash", "list", "set", "zset"].includes(detail.type) && (!area.disabled || isAdmin))
          form.append(button(t("preview_save"), () => apply("edit")));
        form.append(button(t("delete_selected"), () => apply("delete")));
      }
      openRecord(form, t("redis_record"));
      let first = true;
      remoteTable(
        values,
        "admin.redis-value",
        [t("value")],
        async ({ cursor, signal }) => {
          const result = first
            ? detail
            : await api("/redis/detail", { method: "POST", body: { key: item.key, cursor }, signal });
          first = false;
          return {
            items: result.state === "available" ? [{ value: result.value }] : [],
            nextCursor: result.nextCursor
          };
        },
        (rows, rowData) => row(rows, [pre(rowData.value)])
      );
    }
    async function database() {
      const result = await api("/database/performance");
      if (!active()) return;
      const main = box(t("database_performance"));
      main.append(
        n("p", t("database_note"), "text-muted"),
        pre({
          measuredAt: result.measuredAt,
          commandMonitoring: result.commandMonitoring,
          pool: result.pool,
          replication: result.replication,
          recovery: result.recovery
        })
      );
      localTable(
        main,
        "admin.database-query-shapes",
        [t("collection"), t("command"), t("samples"), t("errors"), "p95 ms", t("shape")],
        result.shapes || [],
        item => [item.collection, item.command].join(" "),
        (rows, item) => row(rows, [item.collection, item.command, item.count, item.errors, item.p95Ms, pre(item.shape)])
      );
      main.append(n("h4", t("running_operations"), "fs-5 mt-5"), pre(result.running));
      const history = box(t("history"));
      historyTable(history, "admin.database-performance-history", "/database/history");
    }
    async function source() {
      const result = await api("/source");
      if (!active()) return;
      data = result;
      const main = box(t("source_title"));
      main.append(
        n("p", t("source_note"), "text-muted"),
        pre({
          measuredAt: result.measuredAt,
          nodes: result.nodes,
          desiredSha: result.branches.data?.desiredSha,
          release: result.local.release,
          addonDigest: result.local.addonDigest,
          migrationDigest: result.local.migrationDigest,
          config: { fingerprint: result.local.config.fingerprint, comparableWith: result.local.config.comparableWith }
        })
      );
      const branchTarget = input();
      const branches = result.branches.data?.items || [];
      localTable(
        main,
        "admin.source-branches",
        [t("branch"), "SHA", t("measured"), t("actions")],
        branches,
        item => [item.name, item.branch, item.sha].join(" "),
        (rows, item) =>
          row(rows, [
            item.branch,
            item.sha,
            App.formatDateTime(item.committedAt),
            button(t("select_branch"), async () => {
              branchTarget.value = item.sha;
              branchTarget.dataset.branch = item.branch;
              branchTarget.dataset.sha = item.sha;
              branchTarget.scrollIntoView({ block: "center" });
            })
          ])
      );
      main.append(pre(result.branches.data?.pullRequests || { state: result.branches.state }));
      main.append(
        button(t("dependency_scan"), async () => {
          const result = await api("/source/dependencies", { method: "POST", body: {} });
          const section = box(t("dependencies"), main);
          section.append(
            pre({
              measuredAt: result.measuredAt,
              source: result.source,
              lockSha256: result.lockSha256,
              cve: result.cve
            })
          );
          localTable(
            section,
            "admin.source-dependencies",
            [t("package"), t("version")],
            result.items || [],
            item => [item.path, item.version].join(" "),
            (rows, item) => row(rows, [item.path, item.version])
          );
        })
      );
      const merge = box(t("three_way_merge")),
        path = field(merge, t("path"), input());
      path.dataset.editorComparePath = "1";
      branchTarget.dataset.editorCompareTarget = "1";
      field(merge, t("branch_target_optional"), branchTarget);
      merge.append(
        button(t("compare"), async () => {
          const result = await api("/source/compare", {
            method: "POST",
            body: {
              path: path.value,
              ...(branchTarget.value ? { targetSha: branchTarget.value } : {}),
              ...(branchTarget.value === branchTarget.dataset.sha ? { targetBranch: branchTarget.dataset.branch } : {})
            }
          });
          const save = content =>
            api("/source/resolve", {
              method: "POST",
              body: {
                path: result.path,
                baseSha: result.baseSha,
                comparisonSha: result.comparisonSha,
                comparisonKey: result.comparisonKey,
                targetBranch: result.targetBranch,
                runtimeSha: result.runtimeSha,
                revision: result.ours.revision,
                theirsHash: result.theirsHash,
                content
              }
            });
          if (showMerge) {
            disposeMerge?.();
            disposeMerge = showMerge(merge, result, save);
            return;
          }
          const comparisons = n("div", "", "row g-3");
          for (const [label, content] of [
            ["base", result.base],
            ["draft", result.ours.content],
            [result.comparisonMode === "branch" ? "branch" : "runtime", result.theirs]
          ]) {
            const col = n("div", "", "col-12 col-xl-4");
            col.append(n("h4", t(label), "fs-6"), pre(content));
            comparisons.append(col);
          }
          merge.append(comparisons, n("p", t(result.conflict ? "merge_conflicts" : "merge_clean"), "text-warning"));
          const area = n("textarea", "", "form-control font-monospace mb-3");
          area.rows = 16;
          area.value = result.merged;
          merge.append(area);
          merge.append(
            button(t("save_draft"), async () => {
              if (/^(<<<<<<<|=======|>>>>>>>)/m.test(area.value) && !(await App.confirm(t("conflict_markers_warning"))))
                return;
              if (!(await App.confirm(t("confirm_merge")))) return;
              await save(area.value);
              App.toast(t("saved"));
              area.disabled = true;
            })
          );
        })
      );
      if (has("capacity.write")) {
        const stage = box(t("staging_title")),
          hosts = await api("/hosts");
        const select = n("select", "", "form-select"),
          sha = field(stage, "SHA", input()),
          ttl = field(stage, t("lease_seconds"), input(1800, "number"));
        for (const host of hosts.items.filter(host => host.id !== "primary" && host.roles.includes("staging"))) {
          const option = n("option", host.label);
          option.value = host.id;
          select.append(option);
        }
        const receipts = n("div");
        const showReceipt = (hostId, result) => {
          const section = n("section", "", "border rounded p-3 mt-3"),
            receipt = pre(result);
          section.dataset.stagingId = result.id;
          section.append(
            receipt,
            button(t("staging_status"), async () => {
              const state = await api("/hosts/" + hostId + "/staging-state", {
                method: "POST",
                body: { id: result.id }
              });
              receipt.textContent = JSON.stringify(state, null, 2);
            }),
            button(t("stop_staging"), async () => {
              if (!(await App.confirm(t("confirm_selected")))) return;
              receipt.textContent = JSON.stringify(
                await api("/hosts/" + hostId + "/staging-stop", { method: "POST", body: { id: result.id } }),
                null,
                2
              );
            })
          );
          receipts.prepend(section);
          return receipt;
        };
        const reloadStages = async () => {
          const hostId = select.value;
          if (!hostId) return;
          const generation = hostId;
          const result = await api("/hosts/" + hostId + "/staging-list", { method: "POST", body: {} });
          if (select.value !== generation) return;
          receipts.replaceChildren();
          for (const item of result.items) showReceipt(hostId, item);
        };
        select.onchange = () => reloadStages().catch(error => App.toast(error.message, true));
        stage.append(
          select,
          n("p", t("staging_note"), "text-warning"),
          button(t("resync"), reloadStages),
          button(t("start_staging"), async () => {
            if (!select.value) throw new Error(t("select_first"));
            if (!(await App.confirm(t("confirm_staging")))) return;
            const hostId = select.value,
              id = crypto.randomUUID().replaceAll("-", "");
            // Retain the owner-scoped receipt even if SSH times out after allocation.
            const receipt = showReceipt(hostId, { id, sha: sha.value, status: "starting" });
            const result = await api("/hosts/" + hostId + "/staging-start", {
              method: "POST",
              body: { id, sha: sha.value, ttlSeconds: Number(ttl.value) }
            });
            receipt.textContent = JSON.stringify(result, null, 2);
          }),
          receipts
        );
        await reloadStages();
      }
    }
    try {
      await refresh();
    } catch (error) {
      if (active() && error.name !== "AbortError")
        host.append(n("p", error.message, "alert alert-warning"), button(t("retry"), refresh));
    }
    return () => {
      disposed = true;
      cleanupView();
      for (const controller of controllers) controller.abort();
      controllers.clear();
    };
  };
})();
