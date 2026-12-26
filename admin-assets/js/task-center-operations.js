"use strict";

window.renderTaskCenterOperations = (host, section, vi, { canWrite, params, node }) => {
  const App = window.App;
  const request = async (url, options) => (await App.request(url, options)).data;
  const fmt = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const badge = (text, kind = "secondary") => node("span", text, "badge badge-light-" + kind);
  const input = (type = "text") => {
    const el = document.createElement("input");
    el.type = type;
    el.className = "form-control";
    return el;
  };
  const field = (label, control, cls = "col-md-6") => {
    const col = node("div", "", cls);
    col.append(node("label", label, "form-label fw-semibold"), control);
    return col;
  };
  const tableShell = headers => {
    const wrap = node("div", "", "table-responsive");
    const table = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
    const thead = node("thead");
    const tr = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
    headers.forEach(label => tr.append(node("th", label)));
    thead.append(tr);
    const body = node("tbody");
    table.append(thead, body);
    wrap.append(table);
    return { wrap, table, body };
  };
  const summary = values => {
    const row = node("div", "", "row g-4 mb-6");
    for (const [label, value, color = "primary"] of values) {
      const col = node("div", "", "col-6 col-xl-3");
      const card = node("div", "", "card card-flush border border-gray-200 h-100");
      const body = node("div", "", "card-body p-5");
      body.append(
        node("div", label, "text-muted fs-7 fw-semibold mb-2"),
        node("div", String(value), "fs-2 fw-bold text-" + color)
      );
      card.append(body);
      col.append(card);
      row.append(col);
    }
    return row;
  };

  let disposed = false;
  const active = () => !disposed && host.isConnected;
  function renderQueue() {
    const card = node("div", "", "card border border-gray-200 mb-6");
    const cardHead = node("div", "", "card-header border-0 pt-5");
    const title = node("div", "", "card-title");
    title.append(node("h3", App.t("frontend.core_platform.background_queue"), "fw-bold mb-0"));
    const tools = node("div", "", "card-toolbar gap-2");
    const refresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
    const testJob = node("button", App.t("frontend.core_platform.test_queue"), "btn btn-sm btn-primary");
    testJob.hidden = !canWrite;
    const archived = params.get("archived") === "true";
    const archiveLink = node(
      "a",
      archived ? App.t("admin_ops.all_jobs") : App.t("admin_roadmap.job_archived"),
      "btn btn-sm btn-light"
    );
    archiveLink.href = "/admin?tab=tasks&taskTab=queue" + (archived ? "" : "&archived=true");
    tools.append(archiveLink, refresh, testJob);
    cardHead.append(title, tools);
    const cardBody = node("div", "", "card-body pt-0");
    const jobTable = tableShell([
      App.t("frontend.core_platform.job"),
      App.t("login_security.state"),
      App.t("frontend.core_platform.attempts"),
      App.t("frontend.core_platform.run_at"),
      App.t("frontend.core_platform.last_error"),
      App.t("login_security.actions")
    ]);
    jobTable.table.dataset.ui3CoreJobs = "1";
    cardBody.append(jobTable.wrap);
    card.append(cardHead, cardBody);
    host.append(card);

    let jobInfinite = null;
    const jobSearch = input("search");
    jobSearch.maxLength = 120;
    const job = params.get("job") || "";
    if (/^[a-f0-9]{24}$/i.test(job)) jobSearch.value = job;
    jobSearch.placeholder = App.t("table_presentation.search_jobs");
    jobSearch.setAttribute("aria-label", jobSearch.placeholder);
    tools.prepend(jobSearch);
    const reloadJobs = () => jobInfinite.reload({ q: jobSearch.value.trim() });

    const statusColor = status =>
      ({
        completed: "success",
        failed: "danger",
        running: "primary",
        retry: "warning",
        queued: "info",
        cancelled: "secondary"
      })[status] || "secondary";

    const addJob = (job, target) => {
      const tr = node("tr");
      const name = node("td");
      name.append(node("div", job.name, "fw-bold"), node("small", String(job._id), "text-muted"));
      tr.append(name);
      const statusCell = node("td");
      statusCell.append(
        badge(job.archivedAt ? App.t("admin_roadmap.job_archived") : job.status, statusColor(job.status))
      );
      tr.append(statusCell, node("td", job.attempts + " / " + job.maxAttempts), node("td", fmt(job.runAt)));
      tr.append(node("td", job.lastError || "—", job.lastError ? "text-danger fs-7" : "text-muted"));
      const actions = node("td");
      const items = [];
      if (canWrite && !job.archivedAt && ["failed", "cancelled"].includes(job.status)) {
        items.push({
          label: App.t("frontend.core_platform.retry"),
          action: async () => {
            try {
              await request("/api/admin/core/jobs/" + job._id + "/retry", { method: "POST" });
              App.toast(App.t("frontend.core_platform.job_queued"));
              await reloadJobs();
            } catch (error) {
              App.toast(error.message, true);
            }
          }
        });
      }
      if (canWrite && ["queued", "retry"].includes(job.status)) {
        items.push({
          label: App.t("common.cancel"),
          danger: true,
          action: async () => {
            try {
              await request("/api/admin/core/jobs/" + job._id + "/cancel", { method: "POST" });
              App.toast(App.t("frontend.core_platform.job_cancelled"));
              await reloadJobs();
            } catch (error) {
              App.toast(error.message, true);
            }
          }
        });
      }
      if (items.length) actions.append(App.actionMenu(items, { label: App.t("login_security.actions") }));
      if (canWrite && job.status === "failed") {
        const restore = Boolean(job.archivedAt);
        const control = node(
          "button",
          App.t(restore ? "admin_roadmap.job_restore" : "common.delete"),
          restore ? "btn btn-sm btn-light-primary" : "btn btn-sm btn-light-danger ms-2"
        );
        control.dataset.jobArchive = String(job._id);
        control.addEventListener("click", async () => {
          control.disabled = true;
          try {
            const message = App.t(restore ? "admin_roadmap.job_restore_confirm" : "admin_roadmap.job_delete_confirm", {
              job: job.name + " (" + job._id + ")"
            });
            if (!(await App.confirm(message)) || !(await App.ensureRecentAuth()) || !active()) return;
            await request("/api/admin/core/jobs/" + job._id + (restore ? "/restore" : ""), {
              method: restore ? "POST" : "DELETE"
            });
            App.toast(App.t(restore ? "admin_roadmap.job_restored" : "admin_roadmap.job_deleted"));
            await reloadJobs();
          } catch (error) {
            App.toast(error.message, true);
            if (active()) await reloadJobs().catch(() => {});
          } finally {
            control.disabled = false;
          }
        });
        actions.append(control);
      }
      if (!actions.children.length) actions.textContent = "—";
      tr.append(actions);
      target.append(tr);
    };

    const failedOnly = !archived && params.get("status") === "failed";
    if (failedOnly) {
      const allJobs = node("a", App.t("admin_ops.all_jobs"), "btn btn-sm btn-light");
      allJobs.href = "/admin?tab=tasks&taskTab=queue";
      tools.prepend(allJobs);
      title.append(node("span", App.t("admin_ops.signal_failedJobs"), "badge badge-light-danger ms-2 text-wrap"));
    }
    jobInfinite = App.ui.dataTable({
      tableId: "admin.jobs",
      target: jobTable.body,
      mode: "page",
      query: { q: jobSearch.value },
      isActive: active,
      fetchPage: ({ page, limit, query, signal }) => {
        const params = new URLSearchParams({ page, limit });
        if (query.q) params.set("q", query.q);
        if (failedOnly) params.set("status", "failed");
        if (archived) params.set("archived", "true");
        params.set("includeTotal", "1");
        return request("/api/admin/core/jobs?" + params, { signal });
      },
      append: (items, { target }) => items.forEach(item => addJob(item, target)),
      onError: error => {
        if (active() && error?.name !== "AbortError") App.toast(error.message, true);
      }
    });
    let jobSearchTimer;
    const scheduleJobSearch = (delay = 300) => {
      clearTimeout(jobSearchTimer);
      jobSearchTimer = setTimeout(() => {
        if (active()) void reloadJobs();
      }, delay);
    };
    jobSearch.oninput = () => scheduleJobSearch();
    jobSearch.onsearch = () => scheduleJobSearch(0);
    refresh.addEventListener("click", () => reloadJobs().catch(error => App.toast(error.message, true)));
    testJob.addEventListener("click", async () => {
      try {
        await request("/api/admin/core/jobs/test", {
          method: "POST",
          body: { message: App.t("frontend.core_platform.queue_test") + App.formatDateTime(Date.now()) }
        });
        App.toast(App.t("frontend.core_platform.test_job_created"));
        await reloadJobs();
      } catch (error) {
        App.toast(error.message, true);
      }
    });
    return () => {
      clearTimeout(jobSearchTimer);
      jobInfinite.destroy();
    };
  }

  function renderEvents() {
    const eventCard = node("div", "", "card card-flush border border-gray-200");
    const eventHead = node("div", "", "card-header border-0 pt-5");
    const eventTitle = node("div", "", "card-title flex-column align-items-start");
    eventTitle.append(
      node("h3", App.t("frontend.core_platform.event_timeline"), "fw-bold mb-1"),
      node(
        "div",
        App.t("frontend.core_platform.search_by_event_request_correlation_id_actor_and_resource_jump_to"),
        "text-gray-600 fs-7"
      )
    );
    const eventRefresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
    eventHead.append(eventTitle, eventRefresh);
    const eventBody = node("div", "", "card-body pt-0");

    const eventForm = document.createElement("form");
    eventForm.className = "row g-3 mb-5";
    const eventFilters = {
      q: input("search"),
      name: input(),
      source: input(),
      requestId: input(),
      correlationId: input(),
      actor: input(),
      resourceType: input(),
      resourceId: input(),
      from: input("datetime-local"),
      to: input("datetime-local")
    };
    eventFilters.q.placeholder = App.t("frontend.core_platform.search_event_id_resource");
    eventFilters.name.placeholder = "incident.status.updated";
    eventFilters.source.placeholder = "incidents";
    eventFilters.requestId.placeholder = App.t("frontend.core_platform.request_id");
    eventFilters.correlationId.placeholder = App.t("frontend.core_platform.correlation_id");
    eventFilters.actor.placeholder = App.t("frontend.core_platform.user_objectid");
    eventFilters.resourceType.placeholder = "incident, system-task";
    eventFilters.resourceId.placeholder = App.t("frontend.core_platform.resource_id");
    for (const [key, control] of Object.entries(eventFilters)) {
      if (control.type !== "datetime-local" && params.has(key)) control.value = params.get(key);
    }
    eventForm.append(
      field(App.t("frontend.core_platform.quick_search"), eventFilters.q, "col-12 col-xl-4"),
      field(App.t("frontend.core_platform.event_name"), eventFilters.name, "col-md-6 col-xl-4"),
      field(App.t("frontend.core_platform.source"), eventFilters.source, "col-md-6 col-xl-4"),
      field(App.t("frontend.core_platform.request_id"), eventFilters.requestId, "col-md-6 col-xl-4"),
      field(App.t("frontend.core_platform.correlation_id"), eventFilters.correlationId, "col-md-6 col-xl-4"),
      field(App.t("frontend.core_platform.actor"), eventFilters.actor, "col-md-6 col-xl-4"),
      field(App.t("frontend.core_platform.resource_type"), eventFilters.resourceType, "col-md-6 col-xl-3"),
      field(App.t("frontend.core_platform.resource_id_2"), eventFilters.resourceId, "col-md-6 col-xl-3"),
      field(App.t("frontend.core_platform.from"), eventFilters.from, "col-md-6 col-xl-3"),
      field(App.t("frontend.core_platform.to"), eventFilters.to, "col-md-6 col-xl-3")
    );
    const eventFilterActions = node("div", "", "col-12 d-flex flex-wrap gap-2");
    const eventApply = node("button", App.t("frontend.core_platform.apply_filters"), "btn btn-sm btn-primary");
    eventApply.type = "submit";
    const eventReset = node("button", App.t("frontend.audit_log.clear_filters"), "btn btn-sm btn-light");
    eventReset.type = "button";
    eventFilterActions.append(eventApply, eventReset);
    eventForm.append(eventFilterActions);

    const eventRetention = node("div");
    const eventTable = tableShell([
      App.t("frontend.core_platform.event"),
      App.t("frontend.core_platform.actor_resource"),
      App.t("frontend.core_platform.correlation"),
      App.t("frontend.core_platform.payload"),
      App.t("login_security.time"),
      App.t("frontend.core_platform.links")
    ]);
    eventTable.table.dataset.ui3CoreEvents = "1";
    eventBody.append(eventForm, eventRetention, eventTable.wrap);
    eventCard.append(eventHead, eventBody);
    host.append(eventCard);

    const eventQuery = (page, limit) => {
      const query = new URLSearchParams({ page: String(page), limit: String(limit), includeTotal: "1" });
      for (const [key, control] of Object.entries(eventFilters)) {
        if (!control.value.trim()) continue;
        const value =
          control.type === "datetime-local" || control.dataset.uiDate === "datetime"
            ? App.siteTime.inputISO(control.value)
            : control.value.trim();
        query.set(key, value);
      }
      return query;
    };
    const eventLink = (label, url) => ({
      label,
      action: () => App.navigate(url).catch(() => location.assign(url))
    });
    const renderEventSummary = result => {
      const retention = result.retention || {};
      eventRetention.replaceChildren(
        summary([
          [App.t("frontend.core_platform.filtered_events"), result.total, "primary"],
          [App.t("frontend.core_platform.retention"), String(retention.days || 0) + "d", "info"],
          [
            App.t("frontend.core_platform.pending_retention"),
            retention.expiring || 0,
            retention.expiring ? "warning" : "success"
          ],
          [
            App.t("frontend.core_platform.oldest_event"),
            retention.oldestAt ? fmt(retention.oldestAt) : "—",
            "secondary"
          ]
        ])
      );
    };
    const appendEvents = (items, target) => {
      for (const item of items) {
        const tr = node("tr");
        const identity = node("td");
        identity.append(
          node("div", item.name, "fw-bold text-gray-900"),
          node("div", item.source || "core", "text-gray-600 fs-8")
        );

        const relation = node("td");
        const actorName = item.actor?.name || item.actor?.email || "";
        if (actorName) relation.append(node("div", actorName, "fw-semibold"));
        else relation.append(node("div", App.t("admin.system"), "text-gray-600"));
        if (item.resource?.type || item.resource?.id)
          relation.append(
            node(
              "code",
              (item.resource?.type || "resource") + (item.resource?.id ? ":" + item.resource.id : ""),
              "fs-8"
            )
          );

        const correlation = node("td");
        correlation.append(
          node("div", item.requestId ? "REQ " + item.requestId : "REQ —", "font-monospace fs-8 text-break"),
          node(
            "div",
            item.correlationId ? "COR " + item.correlationId : "COR —",
            "font-monospace fs-8 text-gray-600 text-break"
          )
        );

        const payload = node("td");
        const details = document.createElement("details");
        const payloadSummary = node(
          "summary",
          App.t("frontend.core_platform.view_payload"),
          "text-primary cursor-pointer fs-7"
        );
        const pre = node(
          "pre",
          JSON.stringify(item.payload || {}, App.siteTime.jsonReplacer, 2),
          "bg-light rounded p-3 mt-2 mb-0 fs-8"
        );
        pre.style.whiteSpace = "pre-wrap";
        pre.style.maxWidth = "420px";
        pre.style.maxHeight = "260px";
        pre.style.overflow = "auto";
        details.append(payloadSummary, pre);
        payload.append(details);

        const links = [];
        if (item.requestId)
          links.push(
            eventLink(
              App.t("frontend.core_platform.open_audit_for_request_id"),
              "/admin?tab=audit&requestId=" + encodeURIComponent(item.requestId)
            )
          );
        if (item.resource?.type === "incident" && item.resource.id)
          links.push(
            eventLink(
              App.t("frontend.core_platform.open_incident"),
              "/admin?tab=core&coreTab=incidents&focus=" + encodeURIComponent(item.resource.id)
            )
          );
        if (item.resource?.type === "system-task" && item.resource.id)
          links.push(
            eventLink(
              App.t("frontend.core_platform.open_system_task"),
              "/admin?tab=tasks&task=" + encodeURIComponent(item.resource.id)
            )
          );
        const actions = node("td");
        actions.append(links.length ? App.actionMenu(links, { label: App.t("frontend.core_platform.open") }) : "—");
        tr.append(identity, relation, correlation, payload, node("td", fmt(item.createdAt), "text-nowrap"), actions);
        target.append(tr);
      }
    };
    const eventInfinite = App.ui.dataTable({
      tableId: "admin.events",
      target: eventTable.body,
      mode: "page",
      isActive: active,
      fetchPage: ({ page, limit, signal }) => request("/api/admin/core/events?" + eventQuery(page, limit), { signal }),
      append: (items, { result, target }) => {
        renderEventSummary(result);
        appendEvents(items, target);
      },
      onError: error => {
        if (active() && error?.name !== "AbortError") App.toast(error.message, true);
      }
    });
    const reloadEvents = () => eventInfinite.reload();
    eventForm.addEventListener("submit", event => {
      event.preventDefault();
      reloadEvents().catch(error => App.toast(error.message, true));
    });
    eventReset.addEventListener("click", () => {
      eventForm.reset();
      reloadEvents().catch(error => App.toast(error.message, true));
    });
    eventRefresh.addEventListener("click", () => reloadEvents().catch(error => App.toast(error.message, true)));
    return () => eventInfinite.destroy();
  }

  const destroy = section === "events" ? renderEvents() : renderQueue();
  return () => {
    disposed = true;
    destroy();
  };
};
