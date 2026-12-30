"use strict";
window.incidentCenterUI = ({ has, fmt, reload }) => {
  const t = key => App.t(`incidents_v2.${key}`);
  const logTitle = (message, level) =>
    window.QuangLogFormatter.translate({ message, level }, key => {
      const label = App.t(`log_format.${key}`);
      return label === "log_format." + key ? message : label;
    });
  const displayTitle = item => window.QuangLogFormatter.incidentTitle(item, App.t);
  const el = (tag, text = "", cls = "") => {
    const n = document.createElement(tag);
    n.textContent = text;
    n.className = cls;
    return n;
  };
  const icon = (name, classes = "") => {
    const glyph = el("i", "", "ki-outline ki-" + name + " " + classes);
    glyph.setAttribute("aria-hidden", "true");
    return glyph;
  };
  const badge = (label, color) => el("span", label, "badge text-wrap badge-light-" + color);
  const statusBadge = status =>
    badge(
      t("status_" + status),
      {
        open: "primary",
        investigating: "info",
        resolved: "success",
        ignored: "secondary",
        monitoring: "info",
        mitigating: "warning"
      }[status] || "primary"
    );
  const severityBadge = severity =>
    badge(
      t("severity_" + severity),
      { critical: "danger", error: "warning", warning: "info" }[severity] || "secondary"
    );
  const request = async (path, options) => (await App.request("/api/admin/core/incidents" + path, options)).data;
  let assignmentActive = false,
    previewActive = false,
    policyParent = null,
    policyDirty = false;
  let disposed = false,
    selected = null,
    drawer = null,
    container = null,
    opener = null,
    detailRequest = null,
    policyRequest = null,
    evidencePanel = null,
    diagnosis = null,
    pendingTimer = null,
    selectedTab = "overview",
    disposeEvidence = null;
  const button = (text, action, kind = "light-primary") => {
    const b = el("button", text, "btn btn-sm btn-" + kind);
    b.type = "button";
    for (const key of ["preview", "execute", "diagnose", "save_policy"])
      if (text === t(key)) b.setAttribute("data-incident-" + key.replace(/_/g, "-"), "1");
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        await action();
      } catch (e) {
        if (!disposed && e.name !== "AbortError") App.toast(e.message, true);
      } finally {
        b.disabled = false;
      }
    });
    return b;
  };
  const json = value => {
    const p = el("pre", JSON.stringify(value, App.siteTime.jsonReplacer, 2), "bg-light rounded p-4 text-break fs-8");
    p.style.whiteSpace = "pre-wrap";
    p.style.maxHeight = "360px";
    p.style.overflow = "auto";
    return p;
  };
  const line = (parent, label, value) => {
    const row = el("div", "", "row g-2 border-bottom py-2");
    row.append(
      el("div", label, "col-5 fw-semibold text-muted"),
      el("div", value == null ? "—" : String(value), "col-7 text-break")
    );
    parent.append(row);
  };
  const panels = (parent, names) => {
    const nav = el(
      "ul",
      "",
      "nav nav-tabs nav-line-tabs nav-line-tabs-2x mb-5 fw-semibold flex-nowrap overflow-auto bg-body sticky-top"
    );
    nav.setAttribute("role", "tablist");
    nav.setAttribute("aria-label", t("open_details"));
    const content = el("div", "", "tab-content");
    const output = {};
    for (const name of names) {
      const id = "incident-tab-" + name;
      const li = el("li", "", "nav-item");
      const b = el("button", t(name), "nav-link text-nowrap" + (selectedTab === name ? " active" : ""));
      b.type = "button";
      b.id = id + "-label";
      b.setAttribute("aria-controls", id);
      b.setAttribute("data-bs-toggle", "tab");
      b.setAttribute("data-bs-target", "#" + id);
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(selectedTab === name));
      b.addEventListener("shown.bs.tab", () => {
        selectedTab = name;
        b.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
      li.append(b);
      nav.append(li);
      const p = el("div", "", "tab-pane fade" + (selectedTab === name ? " show active" : ""));
      p.id = id;
      p.setAttribute("role", "tabpanel");
      p.setAttribute("aria-labelledby", b.id);
      content.append(p);
      output[name] = p;
    }
    parent.append(nav, content);
    return output;
  };
  const detailLink = id => "/admin?tab=core&coreTab=incidents&focus=" + encodeURIComponent(id);
  function clearDetail() {
    detailRequest?.abort();
    disposeEvidence?.();
    pendingDetail = null;
    evidencePanel = null;
    diagnosis = null;
    selected = null;
    assignmentActive = false;
    previewActive = false;
    container?.replaceChildren();
  }
  function ensureDrawer() {
    if (container) return;
    container = el("div", "", "bg-body d-flex flex-column");
    container.id = "incident-detail-drawer";
    container.dataset.incidentDetail = "1";
    container.tabIndex = -1;
    container.setAttribute("role", "dialog");
    container.setAttribute("aria-modal", "true");
    container.setAttribute("aria-label", t("open_details"));
    container.style.maxWidth = "100vw";
    document.body.append(container);
    drawer = new KTDrawer(container, {
      activate: true,
      overlay: true,
      direction: "end",
      width: { default: "100%", lg: "900px" }
    });
    drawer.on("kt.drawer.after.hidden", () => {
      const row = opener?.closest("[data-incident-id]");
      const fallback =
        row &&
        document.querySelector('[data-incident-id="' + CSS.escape(row.dataset.incidentId) + '"] td:first-child button');
      clearDetail();
      if (!disposed) (opener?.isConnected ? opener : fallback)?.focus({ preventScroll: true });
      opener = null;
    });
    container.addEventListener("keydown", event => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        drawer.hide();
      }
      if (event.key !== "Tab") return;
      const stops = [
        ...container.querySelectorAll('a[href], button, input, textarea, select, summary, [tabindex="0"]')
      ].filter(node => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length);
      if (!stops.length) {
        event.preventDefault();
        return;
      }
      const first = stops[0],
        last = stops.at(-1);
      if (event.shiftKey ? [first, container].includes(document.activeElement) : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    });
  }
  async function open(id, trigger) {
    if (disposed) return;
    clearDetail();
    selected = id;
    opener =
      trigger ||
      document.querySelector("[data-ui3-core-incidents]")?.closest("[data-admin-panel]")?.querySelector("h2");
    if (opener && !trigger) opener.tabIndex = -1;
    selectedTab = "overview";
    ensureDrawer();
    drawer.show();
    return loadDetail();
  }
  function loadDetail() {
    const state = el("div", "", "d-flex flex-wrap gap-3 align-items-center p-5");
    const message = el("div", App.t("common.loading"), "d-flex align-items-center gap-3 me-auto");
    message.setAttribute("role", "status");
    message.prepend(el("span", "", "spinner-border spinner-border-sm text-primary"));
    state.append(
      message,
      button(t("close"), () => drawer.hide())
    );
    container.replaceChildren(state);
    container.focus({ preventScroll: true });
    return refresh().catch(error => {
      if (!state.isConnected || disposed) return;
      message.textContent = t("detail_unavailable");
      const retry = button(t("detail_retry"), loadDetail, "primary");
      message.after(retry);
      retry.focus({ preventScroll: true });
      App.toast(error.message, true);
    });
  }
  function mountEvidence(parent, incidentId) {
    const v2 = (key, vars) => App.t(`admin_journal_v2.${key}`, vars);
    const disclosure = el("details", "", "border rounded p-3 my-4");
    disclosure.append(el("summary", v2("evidence"), "fw-semibold"));
    const viewport = el("div", "", "table-responsive");
    const table = el("table", "", "table table-sm align-middle w-100");
    const header = table.createTHead().insertRow();
    header.append(...["record_id", "evidence_note", "evidence_until"].map(key => el("th", v2(key))));
    const body = table.createTBody();
    viewport.append(table);
    disclosure.append(viewport);
    parent.append(disclosure);
    const active = () => !disposed && selected === incidentId && disclosure.isConnected;
    const lifetime = new AbortController();
    let pager;
    const canWrite = has("incidents.write");
    const canHold = has("retention.write");
    const endpoint = "/" + encodeURIComponent(incidentId) + "/evidence";
    let edit;
    if (canWrite) {
      const form = el("form", "", "d-flex flex-column gap-2 mt-4");
      const type = el("select", "", "form-select form-select-sm");
      for (const key of ["audit", "system"]) {
        if (!has(key === "audit" ? "audit.read" : "system.read")) continue;
        const choice = el("option", v2("evidence_" + key));
        choice.value = key;
        type.append(choice);
      }
      const label = (key, control) => {
        const row = el("label", v2(key), "form-label");
        row.append(control);
        form.append(row);
      };
      label("evidence_type", type);
      const record = el("input", "", "form-control form-control-sm");
      record.required = true;
      record.pattern = "[a-fA-F0-9]{24}";
      label("record_id", record);
      const note = el("textarea", "", "form-control form-control-sm");
      note.maxLength = 500;
      label("evidence_note", note);
      const reason = el("input", "", "form-control form-control-sm");
      reason.maxLength = 240;
      label("evidence_reason", reason);
      const change = el("input", "", "form-check-input");
      change.type = "checkbox";
      const date = el("input", "", "form-control form-control-sm");
      date.type = "datetime-local";
      date.disabled = true;
      if (canHold) {
        label("evidence_update_hold", change);
        label("evidence_until_or_release", date);
        change.onchange = () => {
          date.disabled = !change.checked;
          reason.required = change.checked;
        };
      }
      let revision = 0;
      edit = row => {
        type.value = row.recordType;
        record.value = row.recordId;
        note.value = row.note || "";
        reason.value = row.reason || "";
        revision = row.revision;
        change.checked = false;
        date.disabled = true;
        reason.required = false;
        date.value = App.siteTime.localInput(row.holdUntil);
        record.readOnly = true;
        type.disabled = true;
        record.focus();
      };
      const save = el("button", v2("evidence_save"), "btn btn-sm btn-primary align-self-start");
      save.type = "submit";
      const reset = button(v2("evidence_new"), () => {
        form.reset();
        revision = 0;
        date.disabled = true;
        type.disabled = false;
        record.readOnly = false;
        reason.required = false;
      });
      form.append(save, reset);
      form.onsubmit = async event => {
        event.preventDefault();
        if (save.disabled) return;
        const payload = {
          recordType: type.value,
          recordId: record.value.trim().toLowerCase(),
          revision,
          note: note.value,
          reason: reason.value
        };
        const releasing = canHold && change.checked && !date.value;
        if (releasing && !(await App.confirm(v2("evidence_release_confirm")))) return;
        if (!active()) return;
        if (canHold && change.checked) payload.holdUntil = date.value ? App.siteTime.inputISO(date.value) : null;
        save.disabled = true;
        try {
          const item = await request(endpoint, { method: "PUT", body: payload, signal: lifetime.signal });
          if (!active()) return;
          edit(item);
          App.toast(v2("evidence_saved"));
          await pager?.refresh();
        } catch (error) {
          if (active()) App.toast(error.message, true);
        } finally {
          save.disabled = false;
        }
      };
      disclosure.append(form);
    }
    disclosure.addEventListener("toggle", () => {
      if (!disclosure.open || pager || !active()) return;
      pager = App.ui.dataTable({
        tableId: "admin.incident-evidence",
        target: body,
        mode: "page",
        isActive: active,
        fetchPage: ({ page, limit, signal }) =>
          request(endpoint + "?" + new URLSearchParams({ page, limit }), { signal }),
        append: (items, { target }) => {
          for (const item of items) {
            const row = target.insertRow(),
              first = row.insertCell(),
              notes = row.insertCell(),
              until = row.insertCell();
            if (item.available) {
              const link = el("a", item.label || item.recordId, "text-break");
              link.href =
                "/admin?" +
                new URLSearchParams(
                  item.recordType === "audit"
                    ? { tab: "audit", auditId: item.recordId }
                    : { tab: "logs", recordId: item.recordId }
                );
              first.append(link);
            } else first.append(el("span", v2("evidence_missing"), "text-muted"));
            first.append(el("small", item.recordId, "d-block text-muted text-break"));
            notes.append(el("div", item.note || "—", "text-break"));
            if (item.reason) notes.append(el("small", item.reason, "d-block text-muted text-break"));
            until.textContent = item.holdUntil ? fmt(item.holdUntil) : "—";
            if (edit && item.available) until.append(button(v2("evidence_edit"), () => edit(item), "light"));
          }
        }
      });
    });
    disposeEvidence = () => {
      lifetime.abort();
      pager?.destroy();
      disposeEvidence = null;
    };
    return disclosure;
  }
  function renderHeader(item) {
    const header = el("header", "", "d-flex align-items-center gap-2 border-bottom px-4 px-sm-6 py-3 flex-shrink-0");
    const badges = el("div", "", "d-flex flex-wrap gap-2 me-auto");
    badges.append(severityBadge(item.severity), statusBadge(item.status));
    const copy = button(
      "",
      () =>
        App.copyText(new URL(detailLink(item._id), location.origin).href, {
          isActive: () => !disposed && selected === item._id && copy.isConnected
        }),
      "icon btn-light-primary"
    );
    copy.dataset.incidentCopy = "1";
    copy.title = t("copy_incident_link");
    copy.setAttribute("aria-label", copy.title);
    copy.append(icon("copy", "fs-3"));
    const close = button(t("close"), () => drawer.hide(), "light");
    close.prepend(icon("cross", "fs-3"));
    header.append(badges, copy, close);
    container.append(header);
    return close;
  }

  function requestLink(item, url) {
    const id = item.sample?.requestId;
    return typeof id === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(id)
      ? url + "&requestId=" + encodeURIComponent(id)
      : null;
  }

  function renderOverview(parent, data) {
    const { item, links } = data;
    const timing = el("div", "", "row g-3 mb-4");
    for (const [key, value, symbol, width] of [
      ["count", item.count, "pulse", "col-sm-2"],
      ["episode", item.episode || 1, "arrows-loop", "col-sm-2"],
      ["first_seen", fmt(item.firstSeenAt), "calendar", "col-sm-4"],
      ["last_seen", fmt(item.lastSeenAt), "time", "col-sm-4"]
    ]) {
      const cell = el("div", "", "col-6 " + width);
      const panel = el("dl", "", "h-100 rounded bg-light p-3 mb-0");
      const name = el("dt", t(key), "fs-7 fw-semibold d-flex gap-2 align-items-center text-gray-700");
      name.prepend(icon(symbol, "fs-4 text-primary"));
      panel.append(name, el("dd", value, "fw-bold text-break mb-0 mt-2"));
      cell.append(panel);
      timing.append(cell);
    }
    parent.append(timing);
    assignmentPanel(parent, data);
    const source = el("section", "", "border rounded p-4 mb-4");
    const heading = el("h3", t("source_details"), "d-flex align-items-center gap-2 fs-5 mb-3");
    heading.prepend(icon("technology-2", "fs-3 text-primary"));
    source.append(heading);
    const fields = el("dl", "", "row g-3 mb-0");
    const traceId = item.sample?.traceId;
    const trace =
      typeof traceId === "string" && /^(?!0{32}$)[a-f0-9]{32}$/i.test(traceId)
        ? "/admin?tab=core&coreTab=tracing&traceId=" + traceId.toLowerCase()
        : null;
    for (const [key, value, url] of [
      ["host", item.host],
      ["module", item.module || (data.component !== "unknown" && data.component)],
      ["code", item.code],
      ["release", item.releaseSha],
      ["request", item.sample?.requestId, requestLink(item, links.logs)],
      ["trace", traceId, trace],
      ["reopened_at", item.reopenedAt && fmt(item.reopenedAt)],
      ["resolved_at", item.resolvedAt && fmt(item.resolvedAt)]
    ]) {
      if (!value && key !== "host" && key !== "module") continue;
      const field = el("div", "", "col-12 col-sm-6");
      const content = el("dd", "", "text-break mb-0 fw-semibold");
      if (url && has("system.read")) {
        const link = el("a", value, "link-primary");
        link.href = url;
        link.append(icon("arrow-up-right", "ms-1 text-primary"));
        content.append(link);
      } else content.textContent = value || "—";
      field.append(el("dt", t(key), "text-gray-600 fs-7 fw-medium"), content);
      fields.append(field);
    }
    source.append(fields);
    parent.append(source);
    const assessment = el("section", "", "border rounded p-4 mb-4");
    const title = el("h3", t("hypothesis"), "d-flex align-items-center gap-2 fs-5");
    title.prepend(icon("shield-search", "fs-3 text-primary"));
    assessment.append(
      title,
      el("p", App.t(data.hypothesis), "mb-3"),
      el("h4", t("impact"), "fs-6"),
      el("p", t("impact_unknown"), "mb-0 text-gray-700")
    );
    if (has("incidents.write") && data.runbooks.every(rule => rule.allowed)) {
      const output = el("div");
      const showDiagnosis = () => {
        output.replaceChildren(
          el("h4", t("evidence") + " · " + fmt(diagnosis.checkedAt), "fs-6 mt-4"),
          json(diagnosis)
        );
      };
      const diagnose = button(t("diagnose"), async () => {
        const result = await request("/" + item._id + "/diagnose", { method: "POST", body: {} });
        if (!assessment.isConnected || selected !== item._id) return;
        diagnosis = result;
        showDiagnosis();
      });
      diagnose.classList.add("mt-3");
      assessment.append(diagnose, output);
      if (diagnosis) showDiagnosis();
    }
    parent.append(assessment);
    if (has("audit.read") || has("system.read")) {
      if (!evidencePanel) evidencePanel = mountEvidence(parent, item._id);
      else parent.append(evidencePanel);
    }
    const related = el("div", "", "d-flex flex-wrap gap-3 my-4");
    for (const [name, grant] of [
      ["logs", "system.read"],
      ["health", "system.read"],
      ["jobs", "jobs.read"],
      ["email", "email.read"],
      ["fleet", "loadbalancer.read"]
    ]) {
      if (!has(grant) || !links[name]) continue;
      const link = el("a", t("link_" + name), "link-primary fw-semibold");
      link.href = links[name];
      link.append(icon("arrow-up-right", "ms-1 text-primary"));
      related.append(link);
    }
    const permalink = el("a", t("permalink"), "link-primary fw-semibold");
    permalink.href = detailLink(item._id);
    related.append(permalink);
    parent.append(related);
  }
  function renderTimeline(timeline, data) {
    const { item } = data;
    for (const [label, adds, destination] of [
      [
        "timeline_request_logs",
        (data.related?.logs || []).map(row => [row.time, row.level, logTitle(row.message, row.level)]),
        requestLink(item, data.links.logs) || data.links.logs
      ],
      [
        "timeline_request_audit",
        (data.related?.auditEvents || []).map(row => [row.createdAt, row.action, row.resource]),
        requestLink(item, "/admin?tab=audit") || "/admin?tab=audit"
      ],
      [
        "timeline_nearby_config",
        (data.related?.configChanges || []).map(row => [row.createdAt, ...row.keys]),
        "/admin?tab=configs"
      ]
    ]) {
      if (!adds.length) continue;
      const details = el("details", "", "border rounded p-3 mb-3");
      const summary = el("summary", t(label), "fw-semibold");
      details.append(summary);
      for (const [date, ...values] of adds)
        details.append(el("div", [date ? fmt(date) : "", ...values].filter(Boolean).join(" · "), "text-break py-1"));
      const link = el("a", t("see_details"), "link-primary");
      link.href = destination;
      details.append(link);
      timeline.append(details);
    }
    for (const release of data.releaseContext || []) {
      const card = el("div", "", "border rounded p-3 mb-3");
      const link = el("a", t("release_related"), "fw-semibold");
      link.href = "/admin?tab=updates";
      card.append(link, el("div", release.target.slice(0, 12) + " · " + fmt(release.completedAt), "text-muted"));
      timeline.append(card);
    }
    const feed = el("ol", "", "list-unstyled");
    timeline.append(feed);
    if (!data.events.length) timeline.append(el("p", t("timeline_empty"), "p-4 bg-light rounded"));
    function appendEvents(events) {
      for (const event of events) {
        const card = el("li", "", "d-flex gap-3 text-break");
        const tone =
          event.type.endsWith("_failed") || event.type === "recurrence"
            ? "danger"
            : event.type.endsWith("_succeeded")
              ? "success"
              : "primary";
        const symbol =
          {
            assignment: "user-edit",
            occurrence: "pulse",
            status: "arrows-circle",
            acknowledged: "user-tick",
            diagnosis: "shield-search",
            recurrence: "arrows-loop"
          }[event.type] || "wrench";
        const marker = el("div", "", "d-flex flex-column align-items-center flex-shrink-0");
        marker.append(
          icon(symbol, "fs-3 p-2 rounded-circle bg-light-" + tone + " text-" + tone),
          el("span", "", "border-start flex-grow-1 my-1")
        );
        const body = el("div", "", "flex-grow-1 min-w-0 pb-5");
        const title = el("div", t("event_" + event.type), "d-flex flex-wrap align-items-center fw-bold gap-2");
        const { status, previous, after, before, note, runbook, host, module, releaseSha } = event.data || {};
        if (status) {
          if (previous) title.append(statusBadge(previous), icon("arrow-right"));
          title.append(statusBadge(status));
        }
        const caption = [fmt(event.createdAt), t("episode") + " " + event.episode];
        if (event.actor) caption.push(event.actor.name || event.actor.username || String(event.actor._id));
        body.append(title, el("div", caption.join(" · "), "text-gray-600 fs-7 my-1"));
        const changes = [];
        if (event.type === "assignment" && after) {
          if (before?.assignee !== after.assignee) {
            const owner =
              after.assignee === item.assignee
                ? data.assignee
                : event.actor?._id === after.assignee
                  ? event.actor
                  : null;
            changes.push(
              !after.assignee
                ? t("assignment_unassigned")
                : owner
                  ? t("assignment_owner") + " · " + (owner.name || owner.username)
                  : t("timeline_changed_owner")
            );
          }
          if (before?.dueAt !== after.dueAt)
            changes.push(after.dueAt ? t("assignment_due") + " · " + fmt(after.dueAt) : t("timeline_cleared_due"));
        }
        if (runbook) changes.push(t("runbook_" + runbook));
        if (host || module) changes.push([host, module].filter(Boolean).join(" / "));
        if (releaseSha) changes.push(releaseSha.slice(0, 12));
        if (note) changes.push(note);
        if (changes.length) body.append(el("div", changes.join(" · "), "fw-semibold mb-1"));
        if (event.data && Object.keys(event.data).length) {
          const details = el("details");
          details.append(el("summary", t("evidence"), "link-primary fs-7"), json(event.data));
          body.append(details);
        }
        card.append(marker, body);
        feed.append(card);
      }
    }
    appendEvents(data.events);
    let before = data.nextBefore;
    const more = button(t("load_more"), async () => {
      if (!before) return;
      const next = await request("/" + item._id + "?before=" + encodeURIComponent(before), {
        signal: detailRequest.signal
      });
      if (!timeline.isConnected) return;
      appendEvents(next.events);
      before = next.nextBefore;
      if (!before) more.remove();
    });
    if (before) timeline.append(more);
  }
  async function refresh(background = false) {
    if (!selected || disposed) return;
    detailRequest?.abort();
    detailRequest = new AbortController();
    const { signal } = detailRequest;
    pendingDetail = null;
    const data = await request("/" + encodeURIComponent(selected), { signal }).catch(error => {
      if (!signal.aborted) throw error;
    });
    if (signal.aborted || (background && (assignmentActive || previewActive))) return;
    previewActive = false;
    assignmentActive = false;
    const item = data.item;
    const initial = document.activeElement === container;
    const previousScroll = container.querySelector("[data-incident-body]")?.scrollTop || 0;
    const previousTab = container.querySelector("[role=tablist]")?.scrollLeft || 0;
    const focused = container.contains(document.activeElement) && document.activeElement;
    container.replaceChildren();
    const close = renderHeader(item);
    const body = el("div", "", "px-4 px-sm-6 pb-6 overflow-auto flex-grow-1 min-w-0");
    body.dataset.incidentBody = "1";
    container.append(body);
    body.append(el("h2", displayTitle(item), "fs-3 mt-5 text-break"));
    if (item.summaryText) body.append(el("p", item.summaryText, "text-gray-700 text-break mb-3"));
    const section = panels(body, ["overview", "timeline", "actions", "technical"]);
    renderOverview(section.overview, data);
    renderTimeline(section.timeline, data);
    const active = () => !disposed && selected === item._id && body.isConnected;
    const actions = section.actions;
    actions.append(el("p", t("execution_notice"), "text-muted"));
    for (const d of data.runbooks) {
      const card = el("div", "", "card card-bordered mb-4");
      const c = el("div", "", "card-body p-5");
      c.append(
        el("h3", t("runbook_" + d.id), "fs-5"),
        el("p", t("steps_" + d.id), "text-muted"),
        el("span", t("risk_" + d.risk), "badge badge-light-warning text-wrap me-3")
      );
      if (d.allowed)
        c.append(
          button(t("preview"), async () => {
            if (!(await App.ensureRecentAuth()) || !active()) return;
            previewActive = true;
            c.querySelector("[data-incident-plan]")?.remove();
            const plan = await request("/" + item._id + "/preview", { method: "POST", body: { runbook: d.id } }).catch(
              error => {
                if (active()) previewActive = false;
                throw error;
              }
            );
            if (!active()) return;
            const box = el("div", "", "border rounded p-4 mt-3");
            box.dataset.incidentPlan = "1";
            box.append(el("p", t("preview_expires") + " " + fmt(plan.expiresAt), "fw-semibold"));
            const steps = el("ol", "", "ps-5 mb-4");
            for (const step of plan.plan.steps) steps.append(el("li", t("step_" + step), "mb-2"));
            const evidence = el("details", "", "mb-4");
            evidence.append(el("summary", t("before_after")), json({ before: plan.before, plan: plan.plan }));
            box.append(steps, evidence);
            if (!plan.plan.blockers.length)
              box.append(
                button(
                  t("execute"),
                  async () => {
                    if (!(await App.confirm(t(d.id === "disk_cleanup" ? "confirm_cleanup" : "confirm_execute"))))
                      return;
                    if (!(await App.ensureRecentAuth()) || !box.isConnected || !active()) return;
                    await request("/" + item._id + "/execute", { method: "POST", body: { attempt: plan.id } });
                    if (!active()) return;
                    previewActive = false;
                    App.toast(t("started"));
                    await refresh();
                  },
                  "primary"
                )
              );
            else
              box.append(
                el(
                  "p",
                  t("blocked") + ": " + plan.plan.blockers.map(key => t("reason_" + key)).join(", "),
                  "text-warning"
                )
              );
            box.append(
              button(
                App.t("common.cancel"),
                () => {
                  box.remove();
                  previewActive = false;
                  c.querySelector("[data-incident-preview]")?.focus();
                },
                "light"
              )
            );
            c.append(box);
          })
        );
      else c.append(el("p", t("permission_required"), "text-muted"));
      card.append(c);
      actions.append(card);
    }
    if (!data.runbooks.length) actions.append(el("p", t("manual_only"), "text-muted"));
    for (const a of data.attempts) {
      const card = el("div", "", "border rounded p-4 mb-3");
      card.append(
        el("h4", t("runbook_" + a.runbook), "fs-6"),
        el(
          "div",
          t("attempt_" + a.status) + " · " + fmt(a.createdAt) + (a.automatic ? " · " + t("automatic") : ""),
          "fw-semibold"
        )
      );
      if (a.error) card.append(el("p", App.t(a.error), "text-danger text-break"));
      if (a.task && (has("system.read") || has("tasks.read"))) {
        const link = el("a", t("task"), "link-primary");
        link.href = "/admin?tab=tasks&task=" + encodeURIComponent(a.task);
        card.append(link);
      }
      const details = el("details");
      details.append(
        el("summary", t("before_after")),
        json({ before: a.before, after: a.after, startedAt: a.startedAt, finishedAt: a.finishedAt })
      );
      card.append(details);
      actions.append(card);
    }
    line(section.technical, t("original_title"), item.title);
    section.technical.append(el("p", t("redacted"), "text-muted"), json(item.sample || {}));
    body.scrollTop = previousScroll;
    body.querySelector("[role=tablist]").scrollLeft = previousTab;
    if (initial) close.focus({ preventScroll: true });
    else if (focused)
      (focused.isConnected ? focused : body.querySelector("[role=tab].active")).focus({ preventScroll: true });
  }
  function assignmentPanel(parent, { item, assignee }) {
    const label = person => {
      if (!person) return t("assignment_unavailable");
      const { name, username } = person;
      return name && username && name !== username ? name + " (@" + username + ")" : name || username;
    };
    const box = el("section", "", "border rounded p-4 mb-4");
    const summary = el("div", "", "d-flex flex-wrap gap-4 align-items-center");
    const person = el("div", "", "flex-grow-1 text-break min-w-0");
    const name = el("h3", t("assignment_owner"), "d-flex gap-2 align-items-center fs-5 mb-2");
    name.prepend(icon("profile-circle", "fs-3 text-primary"));
    person.append(
      name,
      el("div", item.assignee ? label(assignee) : t("assignment_unassigned"), "fw-semibold text-break")
    );
    const due = el("div", "", "flex-grow-1");
    const deadline = el("h3", t("assignment_due"), "d-flex flex-wrap gap-2 align-items-center fs-5 mb-2");
    if (item.dueAt && Date.parse(item.dueAt) <= Date.now() && !["resolved", "ignored"].includes(item.status))
      deadline.append(badge(t("assignment_overdue"), "danger"));
    due.append(deadline, el("div", item.dueAt ? fmt(item.dueAt) : "—", "fw-semibold"));
    summary.append(person, due);
    box.append(summary);
    parent.append(box);
    if (!has("incidents.write")) return;
    const id = item._id;
    box.dataset.incidentAssignment = "1";
    const edit = button(t("assignment_edit"), async () => {
      assignmentActive = true;
      edit.remove();
      const search = el("input", "", "form-control form-control-sm");
      search.type = "search";
      search.maxLength = 80;
      search.placeholder = t("assignment_search");
      search.setAttribute("aria-label", search.placeholder);
      const select = el("select", "", "form-select form-select-sm");
      select.setAttribute("aria-label", t("assignment_owner"));
      const deadline = el("input", "", "form-control form-control-sm");
      deadline.type = "datetime-local";
      deadline.min = "1970-01-01T00:00";
      deadline.setAttribute("aria-label", t("assignment_due"));
      if (item.dueAt) {
        deadline.value = App.siteTime.localInput(item.dueAt);
      }
      const initialDeadline = deadline.value;
      const status = el("p", "", "small text-muted mb-0");
      status.setAttribute("role", "status");
      const option = (id, name) => {
        const option = el("option", name);
        option.value = id;
        return option;
      };
      select.append(option("", t("assignment_unassigned")));
      if (item.assignee) select.append(option(item.assignee, label(assignee)));
      select.value = item.assignee || "";
      const searchUsers = button(
        t("assignment_find"),
        async () => {
          status.textContent = App.t("common.loading");
          try {
            const result = await request("/assignees?q=" + encodeURIComponent(search.value.trim()), {
              signal: detailRequest.signal
            });
            if (!box.isConnected) return;
            const current = select.value;
            const options = new Map([["", t("assignment_unassigned")]]);
            if (current) options.set(current, select.selectedOptions[0].textContent);
            for (const person of result.items) options.set(person._id, label(person));
            select.replaceChildren(...Array.from(options, ([key, text]) => option(key, text)));
            select.value = current;
            status.textContent = result.more
              ? t("assignment_narrow")
              : result.items.length
                ? ""
                : t("assignment_no_match");
          } catch (error) {
            if (box.isConnected) status.textContent = error.message;
          }
        },
        "light"
      );
      const cancel = button(
        App.t("common.cancel"),
        async () => {
          if (!box.isConnected) return;
          assignmentActive = false;
          await refresh();
          container?.querySelector("[data-incident-assignment] button")?.focus({ preventScroll: true });
        },
        "light"
      );
      const save = button(
        t("assignment_save"),
        async () => {
          if (!deadline.reportValidity() || !(await App.ensureRecentAuth()) || selected !== id || !box.isConnected)
            return;
          const dueAt = deadline.value
            ? deadline.value === initialDeadline
              ? item.dueAt
              : App.siteTime.inputISO(deadline.value)
            : null;
          await request("/" + id + "/assignment", {
            method: "PUT",
            body: { assignee: select.value || null, dueAt, revision: item.assignmentRevision ?? 0 }
          });
          if (!box.isConnected || selected !== id) return;
          assignmentActive = false;
          App.toast(t("assignment_saved"));
          await refresh();
          container?.querySelector("[data-incident-assignment] button")?.focus({ preventScroll: true });
        },
        "primary"
      );
      search.addEventListener("keydown", event => {
        if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          searchUsers.click();
        }
      });
      const row = el("div", "", "d-flex gap-2 mt-4 mb-2");
      search.classList.add("min-w-0");
      row.append(search, searchUsers);
      const ownerLabel = el("label", t("assignment_owner"), "d-block mb-3");
      ownerLabel.append(select);
      const dueLabel = el("label", t("assignment_local_time"), "d-block mb-3");
      dueLabel.append(deadline);
      const actions = el("div", "", "d-flex flex-wrap gap-2");
      actions.append(save, cancel);
      box.append(row, status, ownerLabel, dueLabel, actions);
      select.focus({ preventScroll: true });
      searchUsers.click();
    });
    summary.append(edit);
  }
  async function policyView(parent) {
    policyParent = parent;
    if (disposed || policyDirty) return;
    pendingPolicy = false;
    policyRequest?.abort();
    policyRequest = new AbortController();
    const { signal } = policyRequest;
    const p = await request("/policies", { signal }).catch(error => {
      if (signal.aborted || policyDirty) return;
      if (!parent.childElementCount)
        parent.append(button(t("policies") + " · " + t("detail_retry"), () => policyView(parent)));
      throw error;
    });
    if (signal.aborted || policyDirty) return;
    const box = el("details", "", "card card-bordered mb-5");
    box.open = !!parent.querySelector("[data-incident-policies]")?.open;
    box.dataset.incidentPolicies = "1";
    box.append(el("summary", t("policies"), "card-header p-4 fw-semibold"));
    const body = el("div", "", "card-body p-5");
    box.append(body);
    body.append(el("p", t("policy_notice"), "text-muted"));
    const pause = el("input", "", "form-check-input");
    pause.addEventListener("change", () => {
      policyDirty = true;
    });
    pause.dataset.incidentPause = "1";
    pause.type = "checkbox";
    pause.checked = p.paused;
    const label = el("label", "", "form-check form-check-custom gap-3 mb-4");
    label.append(pause, el("span", t("pause_all")));
    body.append(label);
    const rules = {};
    for (const d of p.definitions.filter(x => x.auto)) {
      const check = el("input", "", "form-check-input");
      check.addEventListener("change", () => {
        policyDirty = true;
      });
      check.type = "checkbox";
      check.checked = p.rules[d.id] !== false;
      rules[d.id] = check;
      const row = el("label", "", "form-check form-check-custom gap-3 mb-3");
      row.append(check, el("span", t("runbook_" + d.id)));
      body.append(row);
    }
    const writable = has("incidents.write") && has("repair.write");
    pause.disabled = !writable;
    Object.values(rules).forEach(x => (x.disabled = !writable));
    if (writable)
      body.append(
        button(t("save_policy"), async () => {
          if (!(await App.ensureRecentAuth())) return;
          if (!(await App.confirm(t("confirm_policy"))) || disposed || !box.isConnected) return;
          await request("/policies", {
            method: "PATCH",
            body: {
              paused: pause.checked,
              revision: p.revision,
              rules: Object.fromEntries(Object.entries(rules).map(([k, v]) => [k, v.checked]))
            }
          });
          if (disposed) return;
          policyDirty = false;
          App.toast(t("saved"));
          await policyView(parent);
        })
      );
    const statsHost = el("div");
    statsHost.dataset.incidentStats = "1";
    parent.replaceChildren(box, statsHost);
    await renderStats(statsHost);
  }
  let statsRequest;
  async function renderStats(parent) {
    statsRequest?.abort();
    statsRequest = new AbortController();
    const { signal } = statsRequest;
    const stats = await request("/statistics", { signal }).catch(error => {
      if (signal.aborted || !parent.isConnected) return;
      parent.replaceChildren(button(t("statistics_30d") + " · " + t("detail_retry"), () => renderStats(parent)));
      throw error;
    });
    if (signal.aborted || !parent.isConnected) return;
    const summary = el("div", "", "row g-3 mb-5");
    for (const status of ["succeeded", "failed", "unknown"]) {
      const rows = stats.outcomes.filter(x => x._id.status === status);
      const count = rows.reduce((n, x) => n + x.count, 0);
      const card = el("div", "", "col-12 col-sm-4");
      const content = el("div", "", "d-flex gap-2 align-items-center p-4 border rounded h-100");
      const [symbol, tone] = {
        succeeded: ["check-circle", "success"],
        failed: ["cross-circle", "danger"],
        unknown: ["message-question", "warning"]
      }[status];
      content.append(
        icon(symbol, "fs-3 text-" + tone),
        el("div", t("attempt_" + status), "text-break me-auto"),
        el("strong", String(count), "fs-3")
      );
      card.append(content);
      summary.append(card);
    }
    const details = el("details");
    details.open = !!parent.querySelector("details")?.open;
    details.append(el("summary", t("statistics_details")), json(stats));
    parent.replaceChildren(el("p", t("statistics_30d"), "fw-semibold"), summary, details);
  }
  let pendingDetail = null,
    pendingPolicy = false,
    disconnected = false;
  const onError = error => {
    if (!disposed && error.name !== "AbortError") App.toast(error.message, true);
  };
  const event = payload => {
    if (disposed) return;
    if (selected && (!payload?.id || payload.id === selected)) pendingDetail = selected;
    if (!payload || payload.type === "policy") pendingPolicy = true;
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      Promise.resolve(reload()).catch(onError);
      const statsHost = policyParent?.querySelector("[data-incident-stats]");
      if (policyParent && pendingPolicy && !policyDirty) policyView(policyParent).catch(onError);
      else if (statsHost) renderStats(statsHost).catch(onError);
      if (
        !assignmentActive &&
        !previewActive &&
        selected &&
        pendingDetail === selected &&
        container.querySelector("[data-incident-body]")
      )
        refresh(true).catch(onError);
      pendingDetail = null;
      pendingPolicy = false;
    }, 350);
  };
  const disconnect = () => {
    disconnected = true;
  };
  const connect = () => {
    if (disconnected) event();
    disconnected = false;
  };
  App.socket?.on("core:incidents", event);
  App.socket?.on("disconnect", disconnect);
  App.socket?.on("connect", connect);
  return {
    open,
    displayTitle,
    severityBadge,
    statusBadge,
    policyView,
    destroy() {
      disposed = true;
      policyRequest?.abort();
      statsRequest?.abort();
      clearTimeout(pendingTimer);
      App.socket?.off("core:incidents", event);
      App.socket?.off("disconnect", disconnect);
      App.socket?.off("connect", connect);
      clearDetail();
      drawer?.hide();
      drawer?.destroy();
      container?.remove();
    }
  };
};
