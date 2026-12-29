"use strict";
window.redisOperations = async (page, ctx) => {
  const {
    tab,
    connection,
    t,
    n,
    box,
    row,
    button,
    input,
    select,
    pre,
    hint,
    call,
    valid,
    post,
    summary,
    bytes,
    fmt,
    has,
    table,
    openKeys,
    show,
    profile
  } = ctx;
  const main = connection === "main";
  const loading = hint(t("loading"));
  page.append(loading);
  const append = (...items) => {
    if (valid()) {
      loading.remove();
      page.append(...items);
    }
  };
  const amount = value => (Number.isFinite(value) ? +value.toFixed(2) : "—");
  const chartTypes = [
    "redisMemoryBytes",
    "redisCpuPct",
    "redisClients",
    "redisServerHitRatePct",
    "redisLatencyMs",
    "redisEvictionsInSample",
    "redisErrorsInSample"
  ];
  if (tab === "monitor") {
    const wrapper = box(t("monitor")),
      period = select(
        [
          ["24h", t("day_window")],
          ["30d", t("month_window")]
        ],
        t("period")
      );
    const metric = select(
      chartTypes.map(k => [k, t(k)]),
      t("metric")
    );
    const view = n("div"),
      graph = n("div"),
      diagnosis = n("div"),
      source = select([], t("collector"));
    let chart,
      rows = [],
      generation = 0;
    const clear = () => {
      chart?.destroy();
      chart = null;
      graph.replaceChildren();
    };
    ctx.dispose(clear);
    function plot() {
      clear();
      if (!main) return;
      const key = metric.value;
      const points = rows
        .filter(r => r.identity === source.value)
        .map(r => ({
          x: Date.parse(r.at),
          y: r.values[key] == null ? null : r.values[key] / (key === "redisMemoryBytes" ? 1048576 : 1)
        }));
      if (!points.some(p => Number.isFinite(p.y)) || !window.ApexCharts) {
        graph.append(hint(t("no_samples")));
        return;
      }
      chart = new window.ApexCharts(graph, {
        chart: {
          type: "area",
          height: 265,
          toolbar: { show: false },
          animations: { enabled: false },
          foreColor: "var(--bs-gray-600)"
        },
        series: [{ name: t(key), data: points }],
        colors: ["#1b84ff"],
        fill: { opacity: 0.15, type: "solid" },
        dataLabels: { enabled: false },
        stroke: { width: 2 },
        xaxis: { type: "datetime", labels: { datetimeUTC: false } },
        yaxis: { labels: { formatter: v => String(amount(v)) } },
        tooltip: { x: { format: "dd/MM HH:mm" } }
      });
      chart.render().catch(ctx.error);
    }
    async function update() {
      const id = ++generation;
      const data = await call("status", { period: period.value });
      if (!valid() || generation !== id) return;
      const { sample, rows: history } = data;
      view.replaceChildren();
      diagnosis.replaceChildren();
      if (sample.state !== "available")
        view.append(n("div", t(sample.state === "permission_denied" ? "denied" : "offline"), "alert alert-warning"));
      else {
        const info = sample.info;
        if (Number(info.maxmemory) > 0 && info.used_memory >= info.maxmemory * 0.9)
          view.append(n("div", t("memory"), "alert alert-warning"));
        view.append(
          hint("Redis " + info.redis_version + " · " + info.role + " · " + fmt(sample.measuredAt)),
          summary([
            [t("ram"), bytes(info.used_memory) + " / " + (Number(info.maxmemory) ? bytes(info.maxmemory) : "∞")],
            [t("redisCpuPct"), amount(sample.cpuPct)],
            [t("redisClients"), info.connected_clients],
            [t("roundtrip"), amount(data.latency) + " ms"],
            [t("redisServerHitRatePct"), amount(sample.window.hitRatePct)],
            [t("ops"), info.instantaneous_ops_per_sec],
            [t("evicted"), info.evicted_keys],
            [t("misses"), info.keyspace_misses],
            ...(main
              ? [
                  [t("l1"), amount(data.localHit)],
                  [t("l2"), [data.l2Hits ?? "—", data.l2Misses ?? "—"].join(" / ")]
                ]
              : [])
          ]),
          hint(t("window_note"))
        );
        diagnosis.append(n("h4", t("slowlog"), "fs-5 mt-4"));
        if (sample.slowlog.state !== "available") diagnosis.append(hint(t("denied")));
        else if (!sample.slowlog.items.length) diagnosis.append(hint(t("empty")));
        for (const entry of sample.slowlog.items)
          diagnosis.append(
            n(
              "div",
              [fmt(entry.timestamp * 1000), entry.command, entry.durationUs / 1000 + " ms"].join(" · "),
              "text-break py-2 border-bottom"
            )
          );
      }
      rows = history;
      source.replaceChildren();
      for (const label of new Set(rows.map(r => r.identity))) source.add(new Option(label, label));
      source.hidden = source.options.length < 2;
      plot();
    }
    wrapper.append(view);
    if (main) wrapper.append(period, metric, source, graph);
    wrapper.append(diagnosis);
    append(wrapper);
    metric.onchange = plot;
    source.onchange = plot;
    period.onchange = () => update().catch(ctx.error);
    await update();
    return;
  }
  if (tab === "journal") {
    const data = await call("journal");
    const log = box(t("audit"));
    append(log);
    if (data.backups.length) {
      const backups = box(t("backups")),
        panel = box();
      const editor = window.redisKeyEditor(panel, ctx);
      backups.append(hint(t("retention")));
      table(
        backups,
        "admin.redis-backups",
        [t("key"), t("time"), t("expires"), t("actions")],
        data.backups,
        item => [
          item.key,
          fmt(item.at),
          fmt(item.expiresAt),
          button(t("restore"), async () => {
            const expired = item.expiry > 0 && item.expiry < Date.now();
            if (expired && !(await App.confirm(t("expired_restore")))) return;
            if (valid())
              await editor.preview({
                action: "restore",
                backupId: item.id,
                ...(expired ? { ttl: { ms: 3600000 } } : {})
              });
          })
        ],
        item => item.key
      );
      page.prepend(backups, panel);
      panel.replaceChildren(hint(t("select_backup")));
    }
    table(
      log,
      "admin.redis-audit",
      [t("time"), t("actor"), t("actions"), t("ref"), t("outcome")],
      data.logs,
      item => [
        fmt(item.createdAt),
        item.actor,
        item.action,
        item.target.slice(0, 12),
        item.metadata?.outcome ? t(item.metadata.outcome) : "—"
      ],
      item => [item.actor, item.action, item.target].join(" ")
    );
    return;
  }
  if (tab === "console") {
    const panel = box(t("console")),
      line = input("text", "PING", t("command")),
      out = n("div");
    const run = button(
      t("run"),
      async () => {
        out.replaceChildren();
        const response = await call("console", { line: line.value });
        out.append(pre(response.result));
      },
      "primary",
      "run"
    );
    line.onkeydown = e => {
      if (e.key === "Enter") {
        e.preventDefault();
        run.click();
      }
    };
    panel.append(hint(t("console_help")), line, run, out);
    append(panel);
    return;
  }
  if (!main) {
    append(hint(t("primary_only")));
    return;
  }
  if (tab === "cleanup") {
    const { rule, base } = await call("schedule");
    const panel = box(t("cleanup")),
      prefix = input("text", rule?.prefix || base + "demo:", t("prefix")),
      time = input("time", rule?.time || "03:00", t("time")),
      result = n("div");
    panel.append(
      hint(t("cleanup_note", { prefix: base })),
      n(
        "div",
        rule ? [rule.prefix, rule.time, fmt(rule.next), rule.summary].filter(Boolean).join(" · ") : t("disabled"),
        "fw-semibold text-break"
      ),
      prefix,
      time,
      result
    );
    const save = async enabled => {
      const data = { enabled, time: time.value, prefix: prefix.value };
      if (enabled) {
        const preview = await call("schedulePreview", data);
        data.previewId = preview.id;
        result.replaceChildren(hint(t("eligible")), pre(preview.keys));
        if (
          !valid() ||
          !(await App.confirm(
            t("daily_confirm", { prefix: data.prefix, time: data.time }) + "\n" + preview.keys.join("\n")
          ))
        )
          return;
      } else if (!(await App.confirm(t("stop_confirm")))) return;
      if (!valid()) return;
      await call("scheduleSave", data);
      App.toast(t("saved"));
      show(tab);
    };
    const buttons = row(button(t("schedule"), () => save(true), "primary", "schedule"));
    if (rule) buttons.append(button(t("disable"), () => save(false), "light-danger"));
    panel.append(buttons);
    append(panel);
    return;
  }
  const { prefix } = profile;
  const shortcuts = box(t("integrations")),
    links = row();
  for (const group of ["users", "config", "permissions.roles", "features", "webhook", "zalo", "mcp", "ratelimit"]) {
    links.append(
      button(group, () =>
        openKeys(
          prefix +
            ":" +
            (["users", "config", "permissions.roles", "features"].includes(group) ? "cache:" : "") +
            group +
            ":"
        )
      )
    );
  }
  shortcuts.append(hint(t("integrations_note")), links);
  append(shortcuts);
  if (has("users.read") && has("redis.sensitive")) {
    const sessions = box(t("sessions")),
      uid = input("text", "", t("user_id")),
      results = n("div");
    sessions.append(
      hint(t("session_note")),
      uid,
      button(t("lookup"), async () => {
        const userId = uid.value.trim();
        results.replaceChildren();
        const data = await call("integrations", { userId });
        if (!valid() || userId !== uid.value.trim()) return;
        for (const session of data.sessions || [])
          results.append(n("div", fmt(session.lastUsedAt) + " → " + fmt(session.expiresAt), "py-2"));
        if (!data.sessions?.length) results.append(hint(t("empty")));
        else if (has("users.write"))
          results.append(
            button(
              t("revoke"),
              async () => {
                if ((await App.confirm(t("revoke_confirm", { userId }))) && valid() && userId === uid.value.trim()) {
                  await post("/api/admin/users/" + encodeURIComponent(userId) + "/revoke-sessions", {});
                  results.replaceChildren(hint(t("saved")));
                }
              },
              "light-danger"
            )
          );
      }),
      results
    );
    uid.oninput = () => results.replaceChildren();
    append(sessions);
  }
  if (has("jobs.read")) {
    const data = await call("integrations");
    const jobs = box(t("jobs"));
    append(jobs);
    table(
      jobs,
      "admin.redis-jobs",
      [t("name"), t("outcome"), t("attempts"), t("actions")],
      data.jobs,
      item => [
        item.name,
        t("job_" + item.status),
        item.attempts,
        item.status === "failed" && has("jobs.write")
          ? button(t("retry"), async () => {
              if ((await App.confirm(t("retry_confirm") + " " + item.name)) && valid()) {
                await post("/api/admin/core/jobs/" + item._id + "/retry", {});
                show(tab);
              }
            })
          : "—"
      ],
      item => [item.name, item.status].join(" ")
    );
  }
};
