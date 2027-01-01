"use strict";
// Mounted once per Admin navigation, with lazy permission-scoped panels.
window.mcpWorkspace = context => {
  const {
    workspace,
    clients,
    t,
    el,
    box,
    button,
    line,
    row,
    wrap,
    metrics,
    request,
    live,
    date,
    note,
    snapshot,
    dismiss
  } = context;
  let generation = 0,
    signature = "",
    selected = "clients",
    dispose;
  function clear() {
    generation++;
    dispose?.();
    dispose = null;
    for (const element of workspace.querySelectorAll("[data-bs-toggle=tab]"))
      window.bootstrap?.Tab?.getInstance(element)?.dispose();
    App.ui.unmount(workspace);
    workspace.replaceChildren();
    signature = "";
    selected = "clients";
  }
  async function traffic(host, current) {
    const data = await request("/dashboard");
    if (!current()) return;
    host.append(
      el("p", t("dayHint"), "text-gray-600"),
      metrics([
        ["allowed", data.allowed, "success"],
        ["denied", data.denied, "danger"],
        ["avgTime", data.averageMs ?? "—", "primary"]
      ])
    );
    if (data.truncated) host.append(note("truncated"));
    if (!(data.allowed + data.denied)) {
      host.append(el("div", t("noTraffic"), "text-center text-gray-600 my-8"));
      return;
    }
    if (window.ApexCharts) {
      const graph = box("mt-5 mw-100");
      graph.dataset.mcpTraffic = "hour";
      host.append(graph);
      const chart = new window.ApexCharts(graph, {
        chart: {
          type: "bar",
          height: 225,
          stacked: true,
          toolbar: { show: false },
          animations: { enabled: false },
          fontFamily: "inherit",
          foreColor: "var(--bs-gray-600)"
        },
        colors: ["#17C653", "#F8285A"],
        dataLabels: { enabled: false },
        grid: { borderColor: "var(--bs-gray-200)" },
        xaxis: { type: "datetime", labels: { formatter: App.siteTime.chartLabel, hideOverlappingLabels: true } },
        tooltip: { x: { formatter: App.formatDateTime } },
        yaxis: { min: 0, forceNiceScale: true, decimalsInFloat: 0 },
        series: ["allowed", "denied"].map(key => ({
          name: t(key),
          data: data.hours.map(h => [Date.parse(h.at), h[key]])
        }))
      });
      dispose = () => chart.destroy();
      await chart.render();
    }
    if (!current()) return;
    const grid = box("row g-4 mt-2");
    const apps = box("col-12 col-lg-6 min-w-0"),
      tools = box("col-12 col-lg-6 min-w-0");
    apps.append(el("h4", t("clients"), "fs-6 mb-4"));
    tools.append(el("h4", t("topTools"), "fs-6 mb-4"));
    for (const app of data.apps) {
      const child = box(row + " py-3 border-top");
      child.append(
        el("span", app.name, "fw-semibold " + wrap),
        el("span", t("allowed") + " " + app.allowed + " · " + t("denied") + " " + app.denied, "fs-7 text-gray-700")
      );
      apps.append(child);
    }
    for (const tool of data.tools) {
      const child = box(row + " py-3 border-top");
      child.append(el("span", t(tool.name), "fw-semibold " + wrap), el("strong", tool.count, "text-primary"));
      tools.append(child);
    }
    grid.append(apps, tools);
    host.append(grid);
  }
  async function monitor(host, current) {
    const status = el("div", "", "text-gray-700 mb-4");
    status.setAttribute("role", "status");
    const grid = box("row g-4");
    host.append(status, grid);
    let timer,
      stopped = false;
    dispose = () => {
      stopped = true;
      clearTimeout(timer);
    };
    async function refresh() {
      if (!current() || stopped) return;
      if (document.visibilityState !== "hidden") {
        try {
          const report = await request("/dashboard");
          if (!current() || stopped) return;
          status.textContent = t("monitorInterval") + " · " + date(report.at);
          const columns = [];
          for (const key of ["recent", "history"]) {
            const col = box("col-12 col-xl-6 min-w-0");
            col.append(el("h4", t("monitor_" + key), "fs-5 mb-4"));
            for (const entry of report[key]) {
              const item = box("border-bottom py-3");
              item.append(
                el(
                  "div",
                  [entry.name, entry.tool ? t(entry.tool) : null, entry.action ? t("log_" + entry.action) : null]
                    .filter(Boolean)
                    .join(" · ") || t("clients"),
                  "fw-bold text-gray-900 " + wrap
                )
              );
              const decision = entry.decision ? t("log_" + entry.decision) : t(entry.allowed ? "allowed" : "denied");
              item.append(
                el(
                  "div",
                  [
                    date(entry.at),
                    decision,
                    entry.durationMs != null ? entry.durationMs + " ms" : null,
                    entry.reason ? t("change_" + entry.reason) : null
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  "fs-7 text-gray-700 " + wrap
                )
              );
              col.append(item);
            }
            if (!report[key].length) col.append(note("noTraffic", "info"));
            columns.push(col);
          }
          grid.replaceChildren(...columns);
        } catch (err) {
          if (!current() || stopped) return;
          grid.replaceChildren();
          status.textContent = t("monitorStale");
          if ([401, 403].includes(err.status || err.statusCode)) return;
        }
      }
      if (current() && !stopped) timer = setTimeout(refresh, 15000);
    }
    await refresh();
  }
  async function approvals(host, current, open) {
    const { items } = await request("/approvals");
    if (!current()) return;
    if (!items.length) {
      host.append(note("approvalEmpty", "info"));
      return;
    }

    for (const item of items) {
      const card = box("rounded border p-4 mt-4 d-flex flex-column gap-4");
      const heading = box(row);
      heading.append(
        el("h4", item.name, "fs-5 mb-0 " + wrap),
        el("span", t("status_" + item.state), "badge badge-light-primary " + wrap)
      );
      const info = box(row);
      info.append(
        item.parameters
          ? line("requestParams", JSON.stringify(item.parameters), true)
          : line("taskId", item.taskId, true),
        line("sessionStart", date(item.at)),
        line("expires", date(item.expiresAt))
      );
      card.append(heading, info);
      if (item.parameters)
        card.append(
          el("strong", t(item.tool)),
          note(item.tool + "Hint"),
          el("code", JSON.stringify(item.preview), "text-break")
        );
      else card.append(note("checkImpact", "info"));
      if (item.route && item.state === "reviewed") {
        const link = el("a", t("nativeReview"), "btn btn-sm btn-light-primary align-self-start");
        link.href = item.route;
        card.append(link);
      }
      if (item.notified === false) card.append(note("alertFailed"));
      if (item.state === "unknown") card.append(note("outcomeUnknown"));
      if (item.state === "pending") {
        const answer = accept =>
          context.act({
            confirm: accept ? (item.parameters ? "confirmAction" : "confirmRetry") : "confirmReject",
            secure: accept,
            success: "decided",
            perform: async () => {
              if (!current()) return;
              try {
                await request("/approvals/" + encodeURIComponent(item.id), "POST", { accept });
              } finally {
                if (current()) await open();
              }
            }
          });
        const buttons = box("d-flex flex-wrap justify-content-end gap-3");
        buttons.append(
          button("decline", "light-danger", () => answer(false)),
          button(item.route ? "approveReview" : "approveOnce", "primary", () => answer(true))
        );
        card.append(buttons);
      }
      host.append(card);
    }
  }
  async function library(host, current) {
    const { articles, templates } = await request("/library");
    if (!current()) return;
    host.append(el("p", t("libraryHint"), "text-gray-600"));
    const grid = box("row gy-5");
    for (const [kind, items] of [
      ["resources", articles],
      ["prompts", templates]
    ]) {
      const col = box("col-12 col-xl-6 min-w-0");
      col.append(el("h4", t(kind), "fs-5 mb-3"));
      for (const entry of items) {
        const details = el("details", "", "py-4 border-top min-w-0");
        details.append(el("summary", entry.title || entry.name, "fw-semibold text-primary cursor-pointer " + wrap));
        if (entry.uri) details.append(el("code", entry.uri, "d-block mt-3 bg-light text-gray-700 " + wrap));
        details.append(
          el("p", entry.text, "my-3 " + wrap),
          button("copy", "light-primary", () => App.copyText(entry.text, { isActive: current }), "copy")
        );
        col.append(details);
      }
      grid.append(col);
    }
    host.append(grid);
  }
  function reviewForm(card, profiles) {
    const mode = selector(
      "remoteTopic",
      ["review", "diagnose"].map(k => [k, t("topic_" + k)])
    );
    const field = (key, defaultValue = "") => {
      const label = el("label", t(key), "form-label w-100 mb-0");
      const input = el("input", "", "form-control form-control-solid mt-2");
      input.type = "number";
      input.min = "1";
      input.max = "999999999999999";
      input.required = true;
      input.value = defaultValue;
      label.append(input);
      return { label, input };
    };
    const number = field("reviewNumber"),
      run = field("reviewRun"),
      attempt = field("reviewAttempt", "1");
    const ai = selector("agentMode", [["", t("agentLocal")], ...profiles.map(p => [p.id, p.name + " · " + p.model])]);
    const sync = () => {
      const pr = mode.input.value === "review";
      number.label.hidden = !pr;
      run.label.hidden = attempt.label.hidden = pr;
    };
    mode.input.addEventListener("change", sync);
    sync();
    card.append(mode.label, number.label, run.label, attempt.label, ai.label);
    return () => {
      const topic = mode.input.value;
      const fields = topic === "review" ? [number] : [run, attempt];
      if (fields.some(f => !f.input.reportValidity())) return null;
      const profile = profiles.find(p => p.id === ai.input.value);
      const request = {
        topic,
        ...(topic === "review"
          ? { number: Number(number.input.value) }
          : { runId: Number(run.input.value), attempt: Number(attempt.input.value) })
      };
      if (profile) request.ai = { id: profile.id, revision: profile.revision, shareAggregates: true };
      return request;
    };
  }
  function showReview(output, result, params) {
    const label = params.topic === "review" ? "#" + params.number : params.runId + " / " + params.attempt;
    output.append(
      line("remoteTopic", t("topic_" + params.topic) + " · " + label),
      line("reviewSha", result.sha, true),
      el("p", t("analysis_" + result.mode), "text-gray-600 my-2")
    );
    for (const [key, value] of Object.entries(result.metrics))
      output.append(
        line(
          "review_" + key,
          typeof value === "boolean" ? t(value ? "metricYes" : "metricNo") : (value ?? t("unmeasured"))
        )
      );
    const order = [result.focus, ...result.issues.filter(i => i !== result.focus)];
    for (const key of order)
      output.append(
        el(
          "p",
          t("suggest_" + key),
          "mt-3 mb-0 " + (key === result.focus ? "fw-semibold text-gray-900" : "text-gray-700")
        )
      );
  }
  async function remotes(host, current, open) {
    const { items } = await request("/remotes");
    if (!current()) return;
    if (!items.length) {
      host.append(note("remoteNone", "info"));
      return;
    }
    host.append(el("p", t("remoteIntro"), "text-gray-600 mb-5"));
    const grid = box("row g-5");
    for (const item of items) {
      const { provider, revision } = item;
      const git = provider !== "docs",
        review = provider === "github_review",
        path = "/remotes/" + provider;
      const col = box("col-12 col-xxl-6 min-w-0"),
        card = box("rounded border p-5 h-100 d-flex flex-column gap-4 min-w-0");
      card.dataset.mcpRemote = provider;
      const head = box(row);
      head.append(
        el("h4", t("provider_" + provider), "fs-5 mb-0"),
        el(
          "span",
          t(revision ? "remoteSaved" : "remoteOff"),
          "badge badge-light-" + (revision ? "primary" : "secondary")
        )
      );
      card.append(
        head,
        el("code", item.url, "bg-light text-gray-700 " + wrap),
        line("remoteTool", item.tool, true),
        el("p", t(review ? "reviewHint" : git ? "remoteGitHint" : "remoteDocsHint"), "text-gray-600 mb-0")
      );
      const buttons = box("d-flex gap-3 flex-wrap mt-auto justify-content-end");
      const output = box("min-w-0");
      output.setAttribute("role", "status");
      if (!revision) {
        let token;
        if (git) {
          const label = el("label", t("remoteToken"), "form-label w-100 mb-0");
          token = el("input", "", "form-control form-control-solid mt-2");
          token.type = "password";
          token.autocomplete = "new-password";
          token.maxLength = 220;
          token.spellcheck = false;
          label.append(token);
          card.append(label);
        }
        buttons.append(
          button(
            "remoteSave",
            "primary",
            () =>
              context.act({
                confirm: "remoteConfirm",
                success: "remoteSaved",
                perform: async () => {
                  if (!current()) return;
                  const params = git ? { token: token.value.trim() } : {};
                  if (token) token.value = "";
                  await request(path, "POST", params);
                  if (current()) await open();
                }
              }),
            "plus"
          )
        );
      } else {
        const details = box(row);
        const stats = (at, ok, calls) =>
          details.replaceChildren(
            line("lastUsed", date(at)),
            line("calls", calls),
            line("remoteOutcome", t(at ? (ok ? "remoteOk" : "remoteFailed") : "never"))
          );
        stats(item.lastUsedAt, item.ok, item.calls);
        card.append(details);
        if (item.canUse) {
          const form = review ? reviewForm(card, item.profiles) : null;
          const topic = el("select", "", "form-select form-select-solid");
          if (!git) {
            const label = el("label", t("remoteTopic"), "form-label w-100 mb-0");
            for (const value of ["mcp", "oauth", "tools", "resources", "safety"]) {
              const option = el("option", t("topic_" + value));
              option.value = value;
              topic.append(option);
            }
            label.append(topic);
            card.append(label);
          }
          const run = read => {
            const params = !read ? {} : form ? form() : { topic: git ? "open" : topic.value };
            if (!params) return;
            return context.act({
              confirm: params.ai ? "reviewShare" : "remoteCallConfirm",
              perform: async () => {
                if (!current()) return;
                output.replaceChildren(el("span", t("loading"), "text-gray-600"));
                try {
                  const data = await request(path + "/read", "POST", {
                    revision,
                    ...params
                  });
                  if (!current()) return;
                  stats(new Date(), true, ++item.calls);
                  if (data.analysis) {
                    output.replaceChildren();
                    showReview(output, data.analysis, params);
                    return;
                  }
                  output.replaceChildren(
                    note(
                      data.available ? "remoteAvailable" : data.items.length ? "remoteResults" : "remoteEmpty",
                      "info"
                    )
                  );
                  for (const result of data.items || []) {
                    const node = el(
                      git ? "div" : "a",
                      git ? "#" + result.number + " · " + t(result.draft ? "remoteDraft" : "remoteOpen") : result.url,
                      "d-block mt-3 " + wrap
                    );
                    if (!git) {
                      node.href = result.url;
                      node.target = "_blank";
                      node.rel = "noopener noreferrer";
                    }
                    output.append(node);
                  }
                } catch (error) {
                  if (current()) {
                    output.replaceChildren(note("remoteError", "danger"));
                    const info = await request("/remotes").catch(() => null);
                    const latest = info?.items.find(row => row.revision === revision);
                    if (latest && current()) {
                      item.calls = latest.calls;
                      stats(latest.lastUsedAt, latest.ok, item.calls);
                    }
                  }
                  throw error;
                }
              }
            });
          };
          buttons.append(
            button("remoteTest", "light-primary", () => run(false)),
            button(review ? "reviewAnalyze" : git ? "remotePr" : "remoteSearch", "primary", () => run(true))
          );
        }
        buttons.append(
          button(
            "remove",
            "light-danger",
            () =>
              context.act({
                confirm: "remoteRemove",
                success: "removed",
                perform: async () => {
                  if (!current()) return;
                  await request(path + "/" + encodeURIComponent(revision), "DELETE");
                  if (current()) await open();
                }
              }),
            "trash"
          )
        );
      }
      card.append(buttons, output);
      col.append(card);
      grid.append(col);
    }
    host.append(grid);
  }
  async function extensions(host, current) {
    const items = (await request("/extensions")).items;
    if (!current()) return;
    host.append(
      el("p", t("extensionHint"), "text-gray-600"),
      note(items.length ? "extensionSetup" : "extensionEmpty", "info")
    );
    const query = el("input", "", "form-control my-4");
    query.type = "search";
    query.placeholder = t("deskSearch");
    query.setAttribute("aria-label", t("deskSearch"));
    const filter = selector("extensionProjection", [
      ["", t("deskAll")],
      ...Array.from(new Set(items.map(i => i.projection)), v => [v, t("projection_" + v)])
    ]);
    const list = box("min-w-0");
    const count = el("p", "", "text-gray-700 mt-4");
    count.setAttribute("role", "status");
    if (items.length) host.append(query, filter.label, count, list);
    function render() {
      list.replaceChildren();
      for (const item of items) {
        if (filter.input.value && item.projection !== filter.input.value) continue;
        if (!(item.id + " " + item.name).toLowerCase().includes(query.value.trim().toLowerCase())) continue;
        const card = box(row + " py-4 border-bottom");
        card.append(
          line("extensionName", item.id + " @ " + item.version, true),
          line("remoteTool", item.name, true),
          line("extensionProjection", t("projection_" + item.projection))
        );
        const preview = box("w-100");
        preview.setAttribute("aria-live", "polite");
        card.append(line("deskPermission", "mcp.write · addons.manage · addon_report"));
        if (snapshot().canManage) {
          const { id, name, revision } = item;
          card.append(
            button("deskPreview", "light-primary", () =>
              act({
                perform: async () => {
                  preview.replaceChildren();
                  const result = await request("/extensions/preview", "POST", { id, name, revision });
                  if (current() && card.isConnected)
                    preview.append(el("pre", JSON.stringify(result.report, null, 2), "rounded bg-light p-4 " + wrap));
                }
              })
            ),
            button("deskRegister", "primary", () => {
              document.getElementById("mcp-nav-clients")?.click();
              context.registerReport(revision);
            }),
            preview
          );
        }
        list.append(card);
      }
      count.textContent = t("extensions") + " · " + list.childElementCount;
    }
    query.addEventListener("input", render);
    filter.input.addEventListener("change", render);
    render();
    const sample = el("details", "", "mt-5");
    sample.append(
      el("summary", t("extensionSample"), "text-primary fw-semibold cursor-pointer"),
      el(
        "pre",
        JSON.stringify({ mcp: { version: 1, tools: [{ name: "runtime", projection: "health" }] } }, null, 2),
        "bg-light text-gray-800 rounded p-4 my-3 " + wrap
      )
    );
    host.append(sample);
  }
  function selector(key, values) {
    const label = el("label", t(key), "form-label w-100 mb-0 " + wrap);
    const input = el("select", "", "form-select form-select-solid mt-2");
    input.name = key;
    for (const [value, caption] of values) {
      const option = el("option", caption);
      option.value = String(value);
      input.append(option);
    }
    label.append(input);
    return { label, input };
  }
  function reportHistory(history) {
    const area = box("min-w-0");
    if (!history.length) return area;
    for (const [i, entry] of history.entries()) {
      const details = el("details", "", "border-top pt-3 mt-3 min-w-0");
      details.open = i === 0;
      const heading = el(
        "summary",
        date(entry.at) + " · " + t("focus_" + entry.focus),
        "fw-semibold cursor-pointer text-" + (entry.issues.length ? "warning" : "success") + " " + wrap
      );
      const group = box("row g-3 my-2");
      for (const [key, value] of Object.entries(entry.metrics)) {
        const col = box("col-12 col-sm-6");
        col.append(
          line(
            "metric_" + key,
            value == null
              ? t("unmeasured")
              : typeof value === "boolean"
                ? t(value ? "metricYes" : "metricNo")
                : String(value)
          )
        );
        group.append(col);
      }
      details.append(
        heading,
        group,
        el(
          "p",
          t("analysis_" + entry.mode) + " · " + t("delivery_" + entry.delivery),
          "fs-7 text-gray-600 mb-1 " + wrap
        )
      );
      if (entry.issues.length)
        details.append(
          el("p", entry.issues.map(issue => t("focus_" + issue)).join(" · "), "fs-7 text-gray-700 " + wrap)
        );
      for (const finding of entry.findings || []) {
        const record = box("border-start border-3 border-warning ps-4 mt-4");
        record.append(
          el("strong", t("focus_" + finding.issue)),
          el(
            "p",
            t(finding.tool) +
              " · " +
              t("impact_" + finding.impact) +
              " · " +
              t("certainty_" + finding.certainty) +
              " · " +
              (finding.observedAt ? date(finding.observedAt) : t("atRun")),
            "fs-7 text-gray-700 my-1"
          ),
          el("p", t("next_" + finding.issue), "fs-7 mb-0")
        );
        details.append(record);
      }
      area.append(details);
    }
    return area;
  }
  async function agents(host, current, open) {
    const { items, profiles, canNotify } = await request("/agents");
    if (!current()) return;
    if (!items.length) {
      host.append(note("agentNone", "info"));
      return;
    }
    host.append(el("p", t("agentIntro"), "text-gray-600"), note("agentPrivacy", "info"));
    const grid = box("row g-5 mt-1");
    for (const item of items) {
      const { kind, enabled, revision } = item,
        path = "/agents/" + kind;
      const daily = kind === "daily";
      const col = box("col-12 col-xxl-6 min-w-0"),
        card = box("border rounded p-5 h-100 d-flex flex-column gap-4 min-w-0");
      card.dataset.mcpAgent = kind;
      const head = box(row);
      head.append(
        el("h4", t("agent_" + kind), "fs-5 mb-0 " + wrap),
        el(
          "span",
          t("agentState_" + (item.state || (enabled ? "scheduled" : "off"))),
          "badge badge-light-" + (enabled ? "primary" : "secondary") + " " + wrap
        )
      );
      card.append(head, el("p", t("agentHint_" + kind), "text-gray-600 mb-0"));
      const buttons = box("d-flex gap-3 flex-wrap mt-auto justify-content-end");
      const action = (confirm, method, suffix, body, success) =>
        context.act({
          confirm,
          success,
          secure: method !== "DELETE",
          perform: async () => {
            if (!current()) return;
            try {
              await request(path + suffix, method, body);
            } finally {
              if (current()) await open();
            }
          }
        });
      if (enabled) {
        if (item.canUse) {
          const meta = box(row);
          const profile = profiles.find(p => p.id === item.profile);
          meta.append(
            line("agentNext", date(item.nextAt)),
            line("agentLast", date(item.lastAt)),
            line("agentMode", item.profile ? profile?.name || t("agentMissing") : t("agentLocal")),
            line("agentNotify", t(item.notify ? "metricYes" : "metricNo"))
          );
          card.append(meta);
          if (item.state !== "running")
            buttons.append(
              button(
                "agentRun",
                "light-primary",
                () => action("agentRunConfirm", "POST", "/run", { revision }, "agentFinished"),
                "play"
              )
            );
        } else card.append(note("agentDenied"));
        buttons.append(
          button(
            "agentPause",
            "light-danger",
            () => action("agentStopConfirm", "DELETE", "/" + encodeURIComponent(revision), undefined, "agentStopped"),
            "cross-circle"
          )
        );
      } else if (item.canUse) {
        if (item.state === "revoked") card.append(note("agentRevoked"));
        const time = daily
          ? selector(
              "agentHour",
              Array.from({ length: 24 }, (_, i) => [i, String(i).padStart(2, "0") + ":00"])
            )
          : selector("agentInterval", [
              [1, t("agentHourly")],
              [6, t("agentSix")]
            ]);
        time.input.value = String(daily ? (item.hour ?? 8) : item.interval || 1);
        const ai = selector("agentMode", [
          ["", t("agentLocal")],
          ...profiles.map(p => [p.id, [p.name, p.model, p.dailyRequests + " " + t("agentPerDay")].join(" · ")])
        ]);
        card.append(time.label, ai.label);
        if (!profiles.length) card.append(el("span", t("agentHelp"), "text-gray-600 fs-7"));
        const notify = el("input", "", "form-check-input flex-shrink-0");
        notify.type = "checkbox";
        notify.name = "notify";
        if (canNotify) {
          const check = el("label", "", "form-check form-check-custom form-check-solid gap-3");
          check.append(notify, el("span", t(daily ? "agentDailyNotify" : "agentAlert"), "fs-7 " + wrap));
          card.append(check);
        }
        buttons.append(
          button(
            "agentSave",
            "primary",
            () => {
              const profile = profiles.find(p => p.id === ai.input.value);
              const body = {
                revision,
                background: true,
                notify: notify.checked,
                [daily ? "hour" : "interval"]: Number(time.input.value)
              };
              if (profile) body.ai = { id: profile.id, revision: profile.revision, shareAggregates: true };
              return action(profile ? "agentConfirmAI" : "agentConfirm", "PUT", "", body, "agentSaved");
            },
            "calendar"
          )
        );
      }
      if (item.history?.length) card.append(reportHistory(item.history));
      card.append(buttons);
      col.append(card);
      grid.append(col);
    }
    host.append(grid);
  }
  async function watchers(host, current, open) {
    const { items, canNotify } = await request("/watch");
    if (!current()) return;
    host.append(note("watchHint", "info"));
    const grid = box("row g-4 mt-1");
    for (const item of items) {
      const col = box("col-12 col-xl-6"),
        card = box("border rounded p-4 d-flex flex-column gap-4 h-100");
      card.dataset.mcpWatch = item.name;
      card.append(el("h4", t("watch_" + item.name), "fs-5 m-0"));
      const path = "/watch/" + item.name;
      const change = (method, url, body) =>
        context.act({
          confirm: method === "PUT" ? "watchConfirm" : "agentStopConfirm",
          success: "savedControl",
          perform: async () => {
            if (!current()) return;
            await request(url, method, body);
            if (current()) await open();
          }
        });
      if (item.enabled) {
        if (item.canUse) {
          card.append(line("watchState", t("watch_" + item.state)), line("agentLast", date(item.lastAt)));
          for (const [key, v] of Object.entries(item.config))
            card.append(
              line(
                "watch_" + key,
                typeof v === "boolean"
                  ? t(v ? "metricYes" : "metricNo")
                  : key === "channel"
                    ? t("watch_" + v)
                    : String(v)
              )
            );
        }
        card.append(button("agentPause", "light-danger", () => change("DELETE", path + "/" + item.revision)));
      } else if (item.canUse) {
        const form = el("form", "", "row g-3");
        const values = { cooldown: 30, quietFrom: 0, quietUntil: 0, ...item.defaults, ...item.config };
        const controls = {};
        for (const key of ["threshold", "hold", "cooldown", "quietFrom", "quietUntil"]) {
          if (values[key] === undefined) continue;
          const field = el("label", t("watch_" + key), "col-12 col-sm-6 form-label");
          const input = el("input", "", "form-control form-control-solid mt-2");
          input.name = key;
          input.type = "number";
          input.required = true;
          input.min = key === "cooldown" ? "1" : "0";
          input.max = String(key === "threshold" ? item.max : key.startsWith("quiet") ? 23 : 1440);
          input.value = String(values[key]);
          field.append(input);
          form.append(field);
          controls[key] = input;
        }
        const channel = selector("watch_channel", [
          ["admin", t("watch_admin")],
          ...(canNotify ? [["notifyvn", "NotifyVN"]] : [])
        ]);
        const recovery = selector("watch_recovery", [
          [1, t("metricYes")],
          [0, t("metricNo")]
        ]);
        if (values.channel === "notifyvn" && canNotify) channel.input.value = "notifyvn";
        recovery.input.value = values.recovery === false ? "0" : "1";
        form.append(channel.label, recovery.label);
        form.addEventListener("submit", event => event.preventDefault());
        card.append(
          form,
          button("watchStart", "primary", () => {
            if (!form.reportValidity()) return;
            const body = {
              background: true,
              revision: item.revision,
              channel: channel.input.value,
              recovery: recovery.input.value === "1"
            };
            for (const [k, input] of Object.entries(controls)) body[k] = input.valueAsNumber;
            return change("PUT", path, body);
          })
        );
      }
      for (const r of item.history?.slice(0, 5) || [])
        card.append(
          line(
            "watchState",
            date(r.at) + " · " + t("watch_" + r.status) + " · " + (r.value ?? "—") + " · " + t("delivery_" + r.delivery)
          )
        );
      col.append(card);
      grid.append(col);
    }
    host.append(grid);
  }
  async function releaseFlow(host, current, open) {
    const data = await request("/flow");
    if (!current()) return;
    const config = data.config;
    const disabled = data.enabled;
    const canvas = box("row g-4"),
      editor = box("col-12 col-xl-6 min-w-0"),
      sidebar = box("col-12 col-xl-6 min-w-0");
    const chain = el("ol", "", "list-unstyled d-flex flex-column gap-2");
    const draft = box("border rounded p-4 d-flex flex-column gap-4");
    const result = box("mt-4 text-break");
    result.setAttribute("aria-live", "polite");
    const invalidate = () => result.replaceChildren();
    function swap() {
      if (disabled) return;
      [config.steps[1], config.steps[2]] = [config.steps[2], config.steps[1]];
      invalidate();
      render();
    }
    let moving = null;
    function render() {
      chain.replaceChildren();
      for (const [index, key] of config.steps.entries()) {
        const tile = el(
          "li",
          "",
          row + " border rounded py-3 px-4 " + (key === "condition" ? "bg-light-warning" : "bg-light-primary")
        );
        tile.dataset.mcpStep = key;
        tile.append(
          el("span", String(index + 1).padStart(2, "0") + "  " + t("step_" + key), "fw-semibold text-gray-900 " + wrap)
        );
        if (!disabled && [1, 2].includes(index)) {
          tile.draggable = true;
          tile.classList.add("cursor-move");
          tile.addEventListener("dragstart", e => {
            moving = index;
            e.dataTransfer.setData("text/plain", key);
          });
          tile.addEventListener("dragend", () => {
            moving = null;
          });
          tile.addEventListener("dragover", e => {
            if (moving && moving !== index) e.preventDefault();
          });
          tile.addEventListener("drop", e => {
            e.preventDefault();
            if (moving && moving !== index) swap();
            moving = null;
          });
          tile.append(
            button(index === 1 ? "stepDown" : "stepUp", "light", swap, index === 1 ? "arrow-down" : "arrow-up")
          );
        }
        chain.append(tile);
      }
    }
    const threshold = el("input", "", "form-control form-control-solid mt-2");
    threshold.type = "number";
    threshold.min = "0";
    threshold.max = "100";
    threshold.step = "0.1";
    threshold.value = String(config.threshold);
    threshold.required = true;
    threshold.disabled = disabled;
    const label = el("label", t("flowThreshold"), "form-label");
    label.append(threshold);
    const channel = selector("watch_channel", [
      ["admin", t("watch_admin")],
      ...(data.canNotify ? [["notifyvn", "NotifyVN"]] : [])
    ]);
    channel.input.disabled = disabled;
    channel.input.value = config.channel;
    const example = selector(
      "flowScenario",
      ["healthy", "incomplete", "regression"].map(k => [k, t("flow_" + k)])
    );
    draft.append(label, channel.label);
    for (const [k, blocks] of [
      ["flowNotify", ["notify"]],
      ["flowReview", ["request", "wait"]]
    ]) {
      const toggle = el("input", "", "form-check-input");
      toggle.type = "checkbox";
      toggle.disabled = disabled;
      toggle.checked = config.steps.includes(blocks[0]);
      const group = el("label", "", "form-check form-check-custom gap-3");
      group.append(toggle, el("span", t(k), "form-check-label " + wrap));
      toggle.addEventListener("change", () => {
        config.steps = config.steps.filter(s => !blocks.includes(s));
        if (toggle.checked) config.steps.splice(k === "flowNotify" ? 4 : config.steps.length - 1, 0, ...blocks);
        if (k === "flowNotify") {
          channel.input.disabled = !toggle.checked;
          if (!toggle.checked) channel.input.value = "admin";
        }
        invalidate();
        render();
      });
      draft.append(group);
    }
    channel.input.disabled = disabled || !config.steps.includes("notify");
    draft.append(example.label);
    draft.addEventListener("input", invalidate);
    function display(record) {
      const card = box("border rounded p-4 mb-3");
      card.dataset.mcpVerdict = record.result;
      card.append(
        el("h5", t("flow_" + record.result), "fs-6 mb-3"),
        line("flowRates", [record.before, record.after].map(r => (r == null ? "—" : r.toFixed(2) + "%")).join(" → ")),
        line("flowCoverage", (record.matched ?? "—") + " / " + (record.expected ?? "—"))
      );
      if (!record.dryRun)
        card.append(
          line("flowVersion", record.version + " · " + date(record.at)),
          line("flowRun", record.runId + " / " + record.attempt + " · " + record.sha, true),
          el("small", t("delivery_" + record.delivery))
        );
      for (const s of record.receipts)
        card.append(
          el(
            "div",
            t("step_" + s.step) + " · " + t("flowState_" + s.status) + " · " + date(s.at),
            "border-top fs-7 py-2 " + wrap
          )
        );
      if (record.pending) {
        const buttons = box(row);
        for (const accept of [false, true])
          buttons.append(
            button(accept ? "approveReview" : "decline", accept ? "primary" : "light-danger", () =>
              change(
                "/decision",
                "POST",
                { accept, receipt: record.receipt, revision: data.revision },
                accept ? "flowDecision" : "confirmReject"
              )
            )
          );
        card.append(note("flowNoChange"), line("expires", date(record.expiresAt)), buttons);
      } else if (record.decision === "reviewed") {
        const link = el("a", t("nativeReview"), "btn btn-light-primary btn-sm");
        link.href = "/admin?tab=updates";
        card.append(link);
      } else if (record.decision) card.append(line("watchState", t("status_" + record.decision)));
      return card;
    }
    const change = (path, method, body, confirm) =>
      context.act({
        confirm,
        success: "savedControl",
        perform: async () => {
          if (!current()) return;
          await request("/flow" + path, method, body);
          if (current()) await open();
        }
      });
    function payload() {
      return { ...config, steps: [...config.steps], channel: channel.input.value, threshold: threshold.valueAsNumber };
    }
    draft.append(
      button(
        "flowPreview",
        "light-primary",
        () => {
          if (!threshold.reportValidity()) return;
          const sample = { example: example.input.value, config: payload() };
          return context.act({
            perform: async () => {
              if (!current()) return;
              const r = await request("/flow/preview", "POST", sample);
              if (
                current() &&
                example.input.value === sample.example &&
                JSON.stringify(sample.config) === JSON.stringify(payload())
              )
                result.replaceChildren(note("flowSample", "info"), display(r));
            }
          });
        },
        "play"
      )
    );
    if (disabled)
      draft.append(
        button("agentPause", "light-danger", () => change("/" + data.revision, "DELETE", undefined, "agentStopConfirm"))
      );
    else
      draft.append(
        button("flowSave", "primary", () => {
          if (threshold.reportValidity())
            return change("", "PUT", { revision: data.revision, background: true, config: payload() }, "flowConfirm");
        })
      );
    editor.append(el("h4", t("flowVersion") + " " + (data.version || "—"), "fs-5 mb-3"), chain);
    sidebar.append(draft, result);
    canvas.append(editor, sidebar);
    host.append(note("flowHint", "info"), canvas);
    render();
    if (data.history.length) host.append(el("h4", t("flowHistory"), "mt-6 fs-5"));
    for (const record of data.history) host.append(display(record));
  }
  function directory(host) {
    const lookup = el("input", "", "form-control form-control-solid mb-4");
    lookup.type = "search";
    lookup.placeholder = t("filterScope");
    lookup.setAttribute("aria-label", lookup.placeholder);
    const grid = box("row g-4");
    const entries = snapshot().directory.entries;
    function draw() {
      const value = lookup.value.trim().toLowerCase();
      grid.replaceChildren();
      for (const item of entries) {
        if (![item.name, t(item.name), item.scope, ...item.required].join(" ").toLowerCase().includes(value)) continue;
        const cell = box("col-12 col-xl-6"),
          card = box("border rounded p-4 h-100"),
          header = box(row + " mb-3");
        header.append(
          el("strong", t(item.name), "fs-6 " + wrap),
          el(
            "span",
            item.risk + " · " + t(item.allowed ? "allowed" : "needGrant"),
            "badge text-wrap text-start badge-light-" + (item.allowed ? "success" : "warning")
          )
        );
        card.append(
          header,
          el("code", item.name, "d-block mb-3 " + wrap),
          line("scope", item.scope, true),
          line("sourceGrants", item.required.join(" · "), true)
        );
        cell.append(card);
        grid.append(cell);
      }
    }
    lookup.addEventListener("input", draw);
    host.append(lookup, grid);
    draw();
  }
  const panels = {
    chatgpt: (host, current, open) => window.renderMcpChatgpt(context, host, current, open),
    desk: (host, current) => window.renderMcpDesk(context, host, current),
    monitor,
    releaseFlow,
    watchers,
    directory,
    traffic,
    approvals,
    library,
    remotes,
    extensions,
    agents
  };
  function update() {
    const data = snapshot();
    const keys = [
      "clients",
      ...(data.canChatgpt ? ["chatgpt"] : []),
      ...(data.canSwitch && data.operations ? ["desk"] : []),
      "directory",
      ...(data.canAudit ? ["traffic", "monitor"] : []),
      ...(data.tools.some(n => n.endsWith("_request")) ? ["approvals"] : []),
      ...(data.tools.includes("knowledge_fetch") ? ["library"] : []),
      ...(data.canManage ? ["remotes", "agents"] : []),
      ...(data.canSwitch && data.operations ? ["watchers"] : []),
      ...(data.canFlow ? ["releaseFlow"] : []),
      ...(data.tools.includes("addon_report") ? ["extensions"] : [])
    ];
    const next = JSON.stringify([keys, data.enabled, data.revision, data.canManage, data.directory]);
    if (signature === next) return;
    clear();
    signature = next;
    const nav = el("ul", "", "nav nav-tabs nav-line-tabs nav-line-tabs-2x gap-4 flex-wrap fw-semibold mb-5");
    nav.setAttribute("role", "tablist");
    const content = box("tab-content");
    workspace.append(nav, content);
    for (const key of keys) {
      const initial = key === "clients";
      const li = el("li", "", "nav-item");
      li.setAttribute("role", "presentation");
      const tab = el("button", t(key), "nav-link mx-0 text-wrap" + (initial ? " active" : ""));
      tab.id = "mcp-nav-" + key;
      tab.type = "button";
      tab.dataset.bsToggle = "tab";
      tab.dataset.bsTarget = "#mcp-work-" + key;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(initial));
      tab.setAttribute("aria-controls", "mcp-work-" + key);
      const pane = box("tab-pane" + (initial ? " show active" : ""));
      pane.id = "mcp-work-" + key;
      pane.setAttribute("role", "tabpanel");
      pane.setAttribute("aria-labelledby", tab.id);
      li.append(tab);
      nav.append(li);
      content.append(pane);
      if (initial) pane.append(clients);
      const open = async () => {
        dispose?.();
        dispose = null;
        const id = ++generation;
        selected = key;
        const current = () => live() && generation === id && pane.isConnected;
        if (initial) return;
        dismiss();
        App.ui.unmount(pane);
        const shell = box("card card-flush border p-5 p-md-7");
        const title = box(row + " mb-5");
        title.append(el("h3", t(key), "fs-4 mb-0"), button("refreshPanel", "light", open, "arrows-circle"));
        const changed = el("span", t("updatedElsewhere"), "text-primary fs-7 fw-semibold " + wrap);
        changed.hidden = true;
        changed.setAttribute("role", "status");
        changed.dataset.mcpChanged = "true";
        title.append(changed);
        const body = box("min-w-0");
        const loading = el("div", t("loading"), "text-gray-600");
        shell.append(title, loading, body);
        pane.replaceChildren(shell);
        try {
          await panels[key](body, current, open);
          if (current()) App.ui.mount(body);
        } catch (err) {
          if (current()) body.replaceChildren(note("failed", "danger"));
        } finally {
          loading.remove();
        }
      };
      tab.addEventListener("shown.bs.tab", open);
      if (!initial)
        tab.addEventListener("hidden.bs.tab", () => {
          App.ui.unmount(pane);
          pane.replaceChildren();
        });
    }
    nav.hidden = keys.length === 1;
  }
  function changed() {
    if (selected === "clients") return;
    const mark = workspace.querySelector("[data-mcp-changed]");
    if (mark) mark.hidden = false;
  }
  return { update, clear, changed };
};
