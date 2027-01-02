"use strict";

window.AdminModuleRegistry.define("journals", ctx => {
  const { App, button, hasGrant, input, loadScript, loadScripts, node, panel, request, vi, words } = ctx;
  let logCleanup = null;
  let logSession = 0;
  let auditCleanup = null;
  function stopSystemLogsLive() {
    logSession += 1;
    logCleanup?.();
    logCleanup = null;
  }

  function watchJournal(eventName, status, refresh, active, onEvent = () => true) {
    const socket = App.socket;
    const updateConnection = () => {
      const connected = Boolean(socket?.connected);
      status.className = "bullet bullet-dot h-10px w-10px " + (connected ? "bg-success" : "bg-danger");
      const label = App.t(connected ? "activity.realtime" : "activity.offline");
      status.title = label;
      status.setAttribute("aria-label", label);
    };
    const pending = () => {
      if (active()) refresh.textContent = App.t("admin_journals.new_entries");
    };
    const connect = () => {
      updateConnection();
      pending();
    };
    const receive = entry => {
      if (active() && onEvent(entry)) pending();
    };
    const visible = () => {
      if (!document.hidden) pending();
    };
    updateConnection();
    socket?.on("connect", connect);
    socket?.on("disconnect", updateConnection);
    socket?.on(eventName, receive);
    document.addEventListener("visibilitychange", visible);
    return () => {
      socket?.off("connect", connect);
      socket?.off("disconnect", updateConnection);
      socket?.off(eventName, receive);
      document.removeEventListener("visibilitychange", visible);
    };
  }
  function audit() {
    auditCleanup = window.renderAuditLog(panel, vi, watchJournal, hasGrant("system.read"), hasGrant("system.write"));
  }

  async function systemLogs() {
    const session = ++logSession;
    await loadScript("/api/admin/assets/js/log-formatter.js");
    if (session !== logSession || !ctx.isActive("logs")) return;
    panel.replaceChildren();

    const title = node("div", "", "mb-6");
    title.append(
      node("h2", App.t("admin.logs"), "fs-2 fw-bold mb-1"),
      node("p", App.t("admin_journals.system_intro"), "text-muted mb-0")
    );
    panel.append(title);

    let settings;
    try {
      settings = await request("/api/admin/system/alerts");
    } catch (error) {
      if (!App.ui.isAbort(error)) App.toast(error.message || words.failed, true);
    }
    if (session !== logSession || !ctx.isActive("logs")) return;
    if (settings) renderAlertSettings(settings);

    function renderAlertSettings(settings) {
      const card = node("div", "", "card border border-gray-200 shadow-sm mb-6");
      const head = node("div", "", "card-header border-0 pt-5");
      card.id = "system-alert-email";
      head.append(node("h3", App.t("frontend.system.system_alert_email"), "card-title fw-bold"));
      const body = node("div", "", "card-body pt-2 p-5");
      const form = document.createElement("form");
      const row = node("div", "", "row g-4 align-items-end");
      const recipientCol = node("div", "", "col-md-8");
      const recipient = input(settings.recipient || "", "email");
      recipient.className = "form-control";
      recipient.placeholder = "admin@example.com";
      recipientCol.append(node("label", App.t("frontend.system.alert_recipient"), "form-label fw-semibold"), recipient);
      const enabledCol = node("div", "", "col-md-4 pb-3");
      const toggle = node("label", "", "form-check form-switch");
      const enabled = input(settings.enabled, "checkbox");
      enabled.className = "form-check-input";
      toggle.append(enabled, node("span", App.t("frontend.system.enable_alerts"), "form-check-label"));
      enabledCol.append(toggle);
      row.append(recipientCol, enabledCol);
      const hint = node("p", App.t("frontend.system.system_alert_email_help"), "text-muted fs-7 mt-3");
      const save = node("button", words.save, "btn btn-primary mt-4");
      save.type = "submit";
      form.append(row, hint);
      if (hasGrant("system.write")) {
        form.append(save);
        form.dataset.editModal = "admin.edit";
      } else {
        recipient.readOnly = true;
        enabled.disabled = true;
      }
      body.append(form);
      card.append(head, body);
      panel.append(card);

      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!hasGrant("system.write")) return;
        save.disabled = true;
        try {
          await request("/api/admin/system/alerts", {
            method: "PUT",
            body: { recipient: recipient.value.trim(), enabled: enabled.checked }
          });
          App.toast(App.t("frontend.system.alert_settings_saved"));
        } catch (error) {
          App.toast(error.message || words.failed, true);
        } finally {
          save.disabled = false;
        }
      });
    }

    const active = () => session === logSession && ctx.isActive("logs") && panel.isConnected;
    const logsCard = node("div", "", "card border border-gray-200 shadow-sm");
    const logsHead = node("div", "", "card-header border-0 pt-5");
    const logsTitle = node("div", "", "card-title flex-column align-items-start");
    logsTitle.append(node("h3", App.t("frontend.system.stored_errors_and_warnings"), "fw-bold mb-1"));
    const logStatus = node("span", "", "bullet bullet-dot bg-warning h-10px w-10px");
    logsTitle.append(logStatus);
    logsHead.append(logsTitle);

    const logsBody = node("div", "", "card-body p-5");
    const logToolbar = node("form", "", "admin-operation-toolbar d-flex flex-wrap gap-3 align-items-end mb-4");
    const logFilters = { ...history.state?.adminLogFilters };
    const deepLink = new URLSearchParams(location.search);
    const deepFilters = {};
    for (const [key, pattern] of [
      ["requestId", /^[A-Za-z0-9._:-]{1,160}$/],
      ["traceId", /^(?!0{32}$)[a-f0-9]{32}$/i],
      ["recordId", /^[a-f0-9]{24}$/],
      ["releaseSha", /^[a-f0-9]{40}$/],
      ["causeKey", /^[a-f0-9]{64}$/]
    ]) {
      const value = deepLink.get(key);
      if (pattern.test(value || "")) deepFilters[key] = key === "traceId" ? value.toLowerCase() : value;
    }
    for (const key of ["from", "to"]) {
      const value = deepLink.get(key);
      if (value && Number.isFinite(Date.parse(value))) {
        deepFilters[key] = App.siteTime.localInput(value);
      }
    }
    for (const key of ["nodeId", "serviceRole", "level", "status"])
      if (deepLink.has(key)) deepFilters[key] = deepLink.get(key).slice(0, 160);
    if (Object.keys(deepFilters).length) {
      for (const key of Object.keys(logFilters)) delete logFilters[key];
      Object.assign(logFilters, deepFilters);
    } else {
      delete logFilters.recordId;
      delete logFilters.causeKey;
    }
    const makeFilter = (key, label, type, choices) => {
      const wrapper = node("label", "", "d-block mw-100");
      const control = choices ? node("select", "", "form-select form-select-sm") : input("", type);
      control.classList.add("form-control-sm");
      control.name = key;
      if (type === "search") control.maxLength = 100;
      if (key === "requestId") {
        control.maxLength = 160;
        control.pattern = "[A-Za-z0-9._:\\-]{1,160}";
      }
      if (key === "traceId") {
        control.maxLength = 32;
        control.pattern = "[a-fA-F0-9]{32}";
      }
      if (choices)
        for (const [value, text] of [["", App.t("admin_p0.all_filter", { filter: label })], ...choices]) {
          const option = node("option", text);
          option.value = value;
          control.append(option);
        }
      control.value = logFilters[key] || "";
      wrapper.append(node("span", label, "form-label d-block fs-7"), control);
      logToolbar.append(wrapper);
    };
    makeFilter("q", App.t("admin_journals.search_system"), "search");
    makeFilter("requestId", App.t("frontend.audit_log.request_id"), "text");
    makeFilter("traceId", App.t("admin_journals.trace_id"), "text");
    makeFilter("level", App.t("admin_p0.log_level"), null, [
      ["warn", App.t("admin_p0.log_warning")],
      ["error", App.t("admin_p0.log_error")]
    ]);
    makeFilter("status", App.t("admin_p0.log_http_status"), null, [
      ...["2xx", "3xx", "4xx", "5xx"].map(code => [code, code]),
      ["none", App.t("admin_p0.log_no_http_status")]
    ]);
    makeFilter("nodeId", App.t("admin_journal_v2.node"), "text");
    makeFilter(
      "serviceRole",
      App.t("admin_journal_v2.service"),
      null,
      ["web", "worker", "combined", "unknown"].map(role => [role, App.t(`admin_journal_v2.role_${role}`)])
    );
    makeFilter("releaseSha", App.t("admin_journal_v2.release"), "text");
    makeFilter("view", App.t("admin_journal_v2.view"), null, [
      ["rows", App.t("admin_journal_v2.rows")],
      ["groups", App.t("admin_journal_v2.groups")]
    ]);
    makeFilter("from", App.t("admin_p0.log_from"), "datetime-local");
    makeFilter("to", App.t("admin_p0.log_to"), "datetime-local");
    const apply = node("button", App.t("admin_p0.apply_filters"), "btn btn-sm btn-light-primary");
    apply.type = "submit";
    const reset = button(
      App.t("frontend.audit_log.clear_filters"),
      () => {
        for (const control of logToolbar.elements) if (control.name) control.value = "";
        applyFilters(false);
      },
      "btn btn-sm btn-light"
    );
    const refresh = button(
      App.t("login_security.refresh"),
      () => {
        refresh.textContent = App.t("login_security.refresh");
        void pager.reload(filterQuery());
      },
      "btn btn-sm btn-light"
    );
    refresh.setAttribute("aria-live", "polite");
    const comparison = button(App.t("admin_journal_v2.compare"), openComparison, "btn btn-sm btn-light-primary");
    const health = button(App.t("admin_journal_v2.write_health"), openHealth, "btn btn-sm btn-light");
    logToolbar.append(apply, reset, refresh, comparison, health);
    const groupStatus = node("p", "", "text-muted fs-7");
    groupStatus.setAttribute("role", "status");

    const recent = node("details", "", "rounded border border-warning p-3 mb-4");
    recent.hidden = true;
    recent.append(node("summary", App.t("admin_journals.live_unsaved"), "fw-semibold"));
    const liveItems = node("div");
    recent.append(liveItems);
    const wrap = node("div", "", "table-responsive");
    const grid = node("table", "", "table table-row-dashed align-middle w-100");
    const head = grid.createTHead().insertRow();
    const header = node("th", App.t("frontend.system.stored_errors_and_warnings"));
    header.scope = "col";
    head.append(header);
    const rows = grid.createTBody();
    rows.dataset.adminSystemLogs = "";
    wrap.append(grid);
    logsBody.append(logToolbar, groupStatus, recent, wrap);
    logsCard.append(logsHead, logsBody);
    panel.append(logsCard);

    const filterQuery = () => {
      const query = {};
      for (const key of [
        "q",
        "level",
        "status",
        "requestId",
        "traceId",
        "nodeId",
        "serviceRole",
        "releaseSha",
        "causeKey",
        "recordId",
        "view"
      ])
        if (logFilters[key]) query[key] = logFilters[key];
      for (const key of ["from", "to"]) if (logFilters[key]) query[key] = App.siteTime.inputISO(logFilters[key]);
      return query;
    };
    const format = entry =>
      window.QuangLogFormatter.row(entry, key => App.t(`log_format.${key}`), {
        formatTime: timestamp => App.formatDateTime(timestamp, vi ? "vi-VN" : "en-US")
      });
    let closeDetails;
    const v2 = (key, vars) => App.t(`admin_journal_v2.${key}`, vars);
    const timeText = timestamp => (timestamp ? App.formatDateTime(timestamp, vi ? "vi-VN" : "en-US") : "—");
    const originLine = entry =>
      v2("origin", {
        node: entry.nodeLabel || entry.nodeId || v2("role_unknown"),
        service: v2("role_" + (entry.serviceRole || "unknown")),
        sha: entry.releaseSha || v2("role_unknown")
      });

    function launch(title, trigger, initialize) {
      closeDetails?.();
      const controller = new AbortController();
      const record = node("section");
      logsBody.append(record);
      const modal = App.editors.open(record, {
        record: true,
        title,
        trigger,
        onClose: () => {
          controller.abort();
          record.remove();
        }
      });
      closeDetails = () => {
        controller.abort();
        modal?.dispose();
      };
      initialize(record, controller.signal);
    }

    function openHealth() {
      launch(v2("write_health"), health, async (record, signal) => {
        record.textContent = App.t("admin_journals.loading_details");
        try {
          const state = await request("/api/admin/system/logs/health", { signal });
          if (signal.aborted || !active()) return;
          record.replaceChildren(node("p", originLine(state), "text-break text-muted"));
          for (const [label, item] of [
            [App.t("admin.logs"), state.system],
            [App.t("frontend.audit_log.admin_change_history"), state.audit]
          ]) {
            record.append(
              node("h3", label, "fs-6"),
              node(
                "p",
                v2("write_health_summary", {
                  failures: item.failures,
                  last: timeText(item.lastSuccessAt),
                  recovered: timeText(item.recoveredAt)
                })
              )
            );
            if (item.degraded || !state.connected) record.append(node("p", v2("write_degraded"), "text-danger"));
          }
        } catch (error) {
          if (!signal.aborted && active()) record.textContent = error.message;
        }
      });
    }

    function openComparison() {
      launch(v2("compare"), comparison, (record, signal) => {
        const form = node("form", "", "row g-3");
        const output = node("div", "", "mt-4");
        const local = stamp => {
          return App.siteTime.localInput(stamp);
        };
        const center = Date.parse(deepLink.get("deployedAt")) || Date.now() - 3600000;
        const windows = {};
        for (const [key, start, end] of [
          ["before", center - 3600000, center - 60000],
          ["after", center, center + 3600000]
        ]) {
          const column = node("fieldset", "", "col-md-6");
          column.append(node("legend", v2("compare_" + key), "fs-6"));
          const fields = (windows[key] = {});
          for (const [field, label, type, initial] of [
            ["from", App.t("admin_p0.log_from"), "datetime-local", local(start)],
            ["to", App.t("admin_p0.log_to"), "datetime-local", local(end)],
            ["releaseSha", v2("release"), "text", deepLink.get(key + "Sha") || ""]
          ]) {
            const fieldLabel = node("label", label, "form-label d-block");
            const el = input(initial, type);
            el.required = field !== "releaseSha";
            if (field === "releaseSha") el.pattern = "[a-f0-9]{40}";
            fields[field] = el;
            fieldLabel.append(el);
            column.append(fieldLabel);
          }
          form.append(column);
        }
        const submit = node("button", v2("compare"), "btn btn-primary btn-sm");
        submit.type = "submit";
        form.append(submit);
        record.append(form, output);
        let resultPager;
        signal.addEventListener("abort", () => resultPager?.destroy(), { once: true });
        form.onsubmit = async event => {
          event.preventDefault();
          if (submit.disabled) return;
          const parts = Object.fromEntries(
            Object.entries(windows).map(([key, fields]) => [
              key,
              {
                from: App.siteTime.inputISO(fields.from.value),
                to: App.siteTime.inputISO(fields.to.value),
                ...(fields.releaseSha.value ? { releaseSha: fields.releaseSha.value } : {}),
                ...Object.fromEntries(
                  Object.entries(filterQuery()).filter(([field]) =>
                    ["nodeId", "serviceRole", "level", "status"].includes(field)
                  )
                )
              }
            ])
          );
          submit.disabled = true;
          resultPager?.destroy();
          output.textContent = App.t("admin_journals.loading_details");
          try {
            const result = await request("/api/admin/system/logs/compare", { method: "POST", body: parts, signal });
            if (signal.aborted || !active()) return;
            output.replaceChildren(
              node(
                "p",
                v2("compare_counts", {
                  before: result.before.count,
                  after: result.after.count,
                  unknown: result.before.unversioned + result.after.unversioned,
                  ungrouped: result.before.ungrouped + result.after.ungrouped
                })
              )
            );
            output.append(node("p", v2("compare_timezone", { zone: App.siteTime.settings().timeZone }), "text-muted"));
            if (
              result.truncated ||
              result.before.pastRetention ||
              result.after.pastRetention ||
              result.before.releaseCount > 1 ||
              result.after.releaseCount > 1
            )
              output.append(node("p", v2("compare_incomplete"), "text-warning"));
            const viewport = node("div", "", "table-responsive");
            const table = node("table", "", "table table-sm align-middle w-100");
            const head = table.createTHead().insertRow();
            head.append(...["groups", "compare_before", "compare_after", "delta"].map(key => node("th", v2(key))));
            const target = table.createTBody();
            viewport.append(table);
            output.append(viewport);
            resultPager = App.ui.snapshotTable({
              tableId: "admin.system-log-comparison",
              target,
              items: result.items,
              isActive: () => active() && !signal.aborted,
              searchText: item => item.message,
              append: (entries, { target }) => {
                for (const item of entries) {
                  const row = target.insertRow();
                  row.insertCell().textContent = item.message;
                  for (const [key, count, itemWindow] of [
                    ["before", item.beforeCount, item.before],
                    ["after", item.afterCount, item.after]
                  ]) {
                    const cell = row.insertCell();
                    if (count > 0) {
                      const link = node("a", String(count), "text-primary");
                      link.href = "/admin?" + new URLSearchParams({ tab: "logs", causeKey: item.group, ...parts[key] });
                      link.title = v2("compare_group_location", {
                        nodes: itemWindow.nodeCount,
                        first: timeText(itemWindow.first),
                        last: timeText(itemWindow.last)
                      });
                      cell.append(link);
                    } else cell.textContent = count ?? "—";
                  }
                  row.insertCell().textContent = item.delta ?? "—";
                }
              }
            });
          } catch (error) {
            if (!signal.aborted && active()) output.textContent = error.message;
          } finally {
            submit.disabled = false;
          }
        };
      });
    }

    function renderGroup(entry) {
      const item = node("div", "", "py-2 text-break");
      item.append(node("div", entry.message, "fw-bold"));
      item.append(
        node(
          "p",
          v2("group_summary", {
            count: entry.count,
            errors: entry.errors,
            nodes: entry.nodeCount,
            first: timeText(entry.first),
            last: timeText(entry.last)
          }),
          "text-muted fs-7"
        )
      );
      if (entry.nodes?.length) item.append(node("p", entry.nodes.join(", "), "text-muted fs-8"));
      if (entry.incidentGroupKey && hasGrant("incidents.read")) {
        const link = node("a", v2("open_incident_group"), "btn btn-sm btn-light me-2");
        link.href = "/admin?tab=core&coreTab=incidents&group=" + encodeURIComponent(entry.incidentGroupKey);
        item.append(link);
      }
      item.append(
        button(
          v2("open_group_records"),
          () => {
            logFilters.causeKey = entry.group;
            logToolbar.elements.view.value = "rows";
            applyFilters(true);
          },
          "btn btn-sm btn-light-primary"
        )
      );
      return item;
    }
    function renderLog(entry) {
      const item = node("div", "", "py-2");
      item.append(format(entry), node("small", originLine(entry), "d-block text-muted fs-8 text-break"));
      if (entry.requestId)
        item.append(
          node("div", App.t("frontend.audit_log.request_id") + " " + entry.requestId, "text-muted fs-8 text-break")
        );
      if (/^(?!0{32}$)[a-f0-9]{32}$/.test(entry.traceId || "")) {
        const link = node("a", App.t("trace_monitor.open_trace"), "btn btn-sm btn-light-primary mt-2 me-2");
        link.href = "/admin?tab=core&coreTab=tracing&traceId=" + entry.traceId;
        link.title = entry.traceId;
        item.append(link);
      }
      const details = button(
        App.t("frontend.system.show_error_stack_and_request_context"),
        () => {
          closeDetails?.();
          const controller = new AbortController();
          const record = node("section");
          const output = node("div");
          const load = async () => {
            output.replaceChildren(node("p", App.t("admin_journals.loading_details"), "text-muted"));
            try {
              const data = entry._id
                ? await request("/api/admin/system/logs/" + encodeURIComponent(entry._id), {
                    signal: controller.signal
                  })
                : entry;
              if (!active() || controller.signal.aborted) return;
              const { _id, __v, ...raw } = data;
              output.replaceChildren(
                format(data),
                ...(data._id ? [node("p", v2("record_id") + " " + data._id, "text-muted fs-7 text-break")] : []),
                node("pre", JSON.stringify(raw, null, 2), "bg-light rounded p-4 mt-3 text-break overflow-auto fs-8")
              );
              if (data.requestId && hasGrant("audit.read")) {
                const link = node("a", App.t("admin_journals.related_audit"), "btn btn-sm btn-light-primary");
                link.href = "/admin?tab=audit&requestId=" + encodeURIComponent(data.requestId);
                output.append(link);
              }
            } catch (error) {
              if (!active() || controller.signal.aborted) return;
              output.replaceChildren(
                node("p", error.message || words.failed, "text-danger"),
                button(App.t("login_security.refresh"), load, "btn btn-sm btn-light")
              );
            }
          };
          record.append(output);
          logsBody.append(record);
          const modal = App.editors.open(record, {
            record: true,
            title: App.t("admin.logs"),
            trigger: details,
            onClose: () => {
              controller.abort();
              record.remove();
            }
          });
          closeDetails = () => {
            controller.abort();
            modal?.dispose();
          };
          void load();
        },
        "btn btn-sm btn-light-primary mt-2"
      );
      item.append(details);
      return item;
    }
    function applyFilters(keepGroup = false) {
      const next = Object.fromEntries(new FormData(logToolbar));
      if (
        [next.from, next.to].some(value => value && !Number.isFinite(App.siteTime.parseInput(value))) ||
        (next.from && next.to && next.from > next.to)
      ) {
        App.toast(App.t("admin_p0.log_invalid_range"), true);
        return;
      }
      for (const key of ["q", "traceId", "requestId", "nodeId", "releaseSha"]) next[key] = next[key].trim();
      if (next.traceId && !/^(?!0{32}$)[a-f0-9]{32}$/i.test(next.traceId)) {
        App.toast(App.t("trace_monitor.exact_id_required"), true);
        return;
      }
      if (!keepGroup) delete logFilters.causeKey;
      delete logFilters.recordId;
      Object.assign(logFilters, next);
      const url = new URL(location.href);
      for (const key of Object.keys(deepFilters)) url.searchParams.delete(key);
      if (next.traceId) url.searchParams.set("traceId", next.traceId.toLowerCase());
      else url.searchParams.delete("traceId");
      history.replaceState({ ...history.state, adminLogFilters: { ...logFilters } }, "", url);
      refresh.textContent = App.t("login_security.refresh");
      liveItems.replaceChildren();
      recent.hidden = true;
      void pager.reload(filterQuery());
    }
    logToolbar.addEventListener("submit", event => {
      event.preventDefault();
      applyFilters();
    });

    const pager = App.ui.dataTable({
      tableId: "admin.system-logs",
      target: rows,
      mode: "cursor",
      query: filterQuery(),
      isActive: active,
      fetchPage: ({ page, cursor, limit, query, signal, numbered }) => {
        const params = new URLSearchParams({ ...query, limit });
        if (query.view === "groups") {
          const requested = numbered ? page : Number(cursor || 1);
          params.set("page", requested);
          return request("/api/admin/system/logs/groups?" + params, { signal }).then(result => {
            if (!signal.aborted) groupStatus.textContent = v2("ungrouped", { count: result.ungrouped });
            return { ...result, nextCursor: requested * limit < result.total ? String(requested + 1) : null };
          });
        }
        groupStatus.textContent = query.causeKey ? v2("view_group_records") : "";
        if (numbered) params.set("page", page);
        else params.set("cursor", cursor || "");
        return request("/api/admin/system/logs?" + params, { signal });
      },
      append: (entries, { target }) => {
        for (const entry of entries) {
          const row = target.insertRow();
          if (entry.group) row.insertCell().append(renderGroup(entry));
          else {
            row.dataset.logKey = entry._id;
            row.insertCell().append(renderLog(entry));
          }
        }
      }
    });
    const stopWatch = watchJournal("system:log", logStatus, refresh, active, entry => {
      const { level, status, from, to, q, requestId, traceId, nodeId, serviceRole, releaseSha, causeKey } =
        filterQuery();
      const band = entry.statusCode == null ? "none" : Math.floor(entry.statusCode / 100) + "xx";
      const time = Date.parse(entry.time);
      if (
        (level && level !== entry.level) ||
        (status && status !== band) ||
        (from && time < Date.parse(from)) ||
        (to && time > Date.parse(to)) ||
        (requestId && requestId !== entry.requestId) ||
        (traceId && traceId.toLowerCase() !== entry.traceId) ||
        (causeKey && causeKey !== entry.causeKey) ||
        (nodeId && (nodeId === "unknown" ? Boolean(entry.nodeId) : nodeId !== entry.nodeId)) ||
        (serviceRole && (serviceRole === "unknown" ? Boolean(entry.serviceRole) : serviceRole !== entry.serviceRole)) ||
        (releaseSha && (releaseSha === "unknown" ? Boolean(entry.releaseSha) : releaseSha !== entry.releaseSha)) ||
        (q &&
          ![entry.message, entry.path, entry.requestId, entry.traceId].some(value =>
            String(value ?? "")
              .toLowerCase()
              .includes(q.toLowerCase())
          ))
      )
        return false;
      if (entry._id) return true;
      recent.hidden = false;
      liveItems.prepend(renderLog(entry));
      if (liveItems.childElementCount > 10) liveItems.lastElementChild.remove();
      return false;
    });
    logCleanup = () => {
      closeDetails?.();
      stopWatch();
      pager.destroy();
    };
    await pager.ready;
    if (active() && deepLink.get("compare") === "1") openComparison();
  }

  return {
    views: {
      audit: async () => {
        await loadScripts(["/api/admin/assets/js/log-formatter.js", "/api/admin/assets/js/audit-log.js"]);
        return audit();
      },
      logs: systemLogs
    },
    cleanup() {
      stopSystemLogsLive();
      auditCleanup?.();
      auditCleanup = null;
    }
  };
});
