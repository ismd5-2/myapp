"use strict";
window.incidentCenterUI = ({ has, fmt, reload }) => {
  const t = key => App.t(`incidents_v2.${key}`);
  const logTitle = (message, level) =>
    window.QuangLogFormatter.translate({ message, level }, key => {
      const label = App.t(`log_format.${key}`);
      return label === "log_format." + key ? message : label;
    });
  const displayTitle = item => {
    const message = item.title || "";
    const title = logTitle(message, item.severity === "warning" ? "warn" : "error");
    if (title !== message) return title;
    if (!message || message === "System incident") return t("system_incident");
    if (/^[a-z][a-z0-9]*(?:[._][a-z0-9_]+)+$/i.test(message)) {
      const label = App.t(message);
      return label !== message && !label.includes("{{") ? label : t("system_incident");
    }
    return message;
  };
  const el = (tag, text = "", cls = "") => {
    const n = document.createElement(tag);
    n.textContent = text;
    n.className = cls;
    return n;
  };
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
    serial = 0,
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
        App.toast(e.message, true);
      } finally {
        b.disabled = false;
      }
    });
    return b;
  };
  const json = value => {
    const p = el("pre", JSON.stringify(value, null, 2), "bg-light rounded p-4 text-break fs-8");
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
    const nav = el("ul", "", "nav nav-tabs nav-line-tabs mb-5 flex-nowrap overflow-auto");
    nav.setAttribute("role", "tablist");
    const content = el("div", "", "tab-content");
    const output = {};
    for (const name of names) {
      const id = "incident-tab-" + name;
      const li = el("li", "", "nav-item");
      const b = el("button", t(name), "nav-link text-nowrap" + (selectedTab === name ? " active" : ""));
      b.type = "button";
      b.setAttribute("data-bs-toggle", "tab");
      b.setAttribute("data-bs-target", "#" + id);
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(selectedTab === name));
      b.addEventListener("click", () => {
        selectedTab = name;
      });
      li.append(b);
      nav.append(li);
      const p = el("div", "", "tab-pane fade" + (selectedTab === name ? " show active" : ""));
      p.id = id;
      p.setAttribute("role", "tabpanel");
      content.append(p);
      output[name] = p;
    }
    parent.append(nav, content);
    return output;
  };
  const detailLink = id => "/admin?tab=core&coreTab=incidents&focus=" + encodeURIComponent(id);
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
      selected = null;
      serial++;
      assignmentActive = false;
      previewActive = false;
      if (!disposed && opener?.isConnected) opener.focus({ preventScroll: true });
      opener = null;
    });
    container.addEventListener("keydown", event => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        drawer.hide();
      }
      if (event.key !== "Tab") return;
      const stops = [...container.querySelectorAll('a[href], button, input, select, summary, [tabindex="0"]')].filter(
        node => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length
      );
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
    assignmentActive = false;
    previewActive = false;
    selected = id;
    opener =
      trigger ||
      document.querySelector("[data-ui3-core-incidents]")?.closest("[data-admin-panel]")?.querySelector("h2");
    if (opener && !trigger) opener.tabIndex = -1;
    selectedTab = "overview";
    ensureDrawer();
    const state = el("div", App.t("common.loading"), "p-5 text-muted");
    state.setAttribute("role", "status");
    container.replaceChildren(state);
    drawer.show();
    container.focus({ preventScroll: true });
    try {
      await refresh();
    } catch (error) {
      if (id !== selected || disposed) return;
      drawer.hide();
      throw error;
    }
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
        const time = row.holdUntil && new Date(row.holdUntil);
        date.value = time ? new Date(+time - time.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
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
        if (canHold && change.checked) payload.holdUntil = date.value ? new Date(date.value).toISOString() : null;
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
  }
  async function refresh() {
    if (!selected || disposed) return;
    const token = ++serial;
    const data = await request("/" + encodeURIComponent(selected));
    if (disposed || token !== serial || assignmentActive) return;
    const item = data.item;
    const initial = document.activeElement === container;
    disposeEvidence?.();
    container.replaceChildren();
    const header = el("div", "", "d-flex align-items-start gap-3 border-bottom p-5");
    const heading = el("div", "", "flex-grow-1 min-w-0");
    const title = el("h2", displayTitle(item), "fs-4 text-break");
    const badges = el("div", "", "d-flex flex-wrap gap-2");
    badges.append(
      el("span", t("status_" + item.status), "badge badge-light-primary text-wrap"),
      el("span", t("severity_" + item.severity), "badge badge-light-warning text-wrap")
    );
    heading.append(title);
    if (item.summaryText) heading.append(el("p", item.summaryText, "mb-2 text-break"));
    heading.append(badges);
    const close = button(t("close"), () => drawer.hide());
    header.append(heading, close);
    container.append(header);
    const body = el("div", "", "p-5 overflow-auto flex-grow-1 min-w-0");
    container.append(body);
    const section = panels(body, ["overview", "timeline", "actions", "technical"]);
    if (has("audit.read") || has("system.read")) mountEvidence(section.overview, item._id);
    for (const [key, value] of [
      ["episode", item.episode || 1],
      ["count", item.count],
      ["first_seen", fmt(item.firstSeenAt)],
      ["last_seen", fmt(item.lastSeenAt)],
      ["host", item.host],
      ["module", item.module || data.component],
      ["code", item.code],
      ["release", item.releaseSha],
      ["request", item.sample?.requestId],
      ["trace", item.sample?.traceId]
    ])
      line(section.overview, t(key), value || "—");
    assignmentPanel(section.overview, data);
    line(section.overview, t("impact"), t("impact_unknown"));
    section.overview.append(el("p", t("hypothesis"), "fw-bold mt-5"), el("p", App.t(data.hypothesis), "text-muted"));
    const links = el("div", "", "d-flex flex-wrap gap-2 my-4");
    for (const [name, url] of Object.entries(data.links)) {
      const a = el("a", t("link_" + name), "btn btn-sm btn-light");
      a.href = url;
      links.append(a);
    }
    const copy = el("a", t("permalink"), "btn btn-sm btn-light-primary");
    copy.href = detailLink(selected);
    links.append(copy);
    section.overview.append(links);
    if (has("incidents.write"))
      section.overview.append(
        button(t("diagnose"), async () => {
          const result = await request("/" + selected + "/diagnose", { method: "POST", body: {} });
          section.overview.append(el("h3", t("evidence"), "fs-5 mt-5"), json(result));
        })
      );
    const timeline = section.timeline;
    for (const [label, adds, destination] of [
      [
        "timeline_request_logs",
        (data.related?.logs || []).map(row => [row.time, row.level, logTitle(row.message, row.level)]),
        data.links.logs
      ],
      [
        "timeline_request_audit",
        (data.related?.auditEvents || []).map(row => [row.createdAt, row.action, row.resource]),
        "/admin?tab=audit"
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
    function appendEvents(events) {
      for (const event of events) {
        const card = el("div", "", "border-start border-3 ps-4 py-3 mb-2");
        card.append(
          el("div", t("event_" + event.type), "fw-bold"),
          el("small", fmt(event.createdAt) + " · " + t("episode") + " " + event.episode, "text-muted")
        );
        if (event.actor)
          card.append(
            el("small", " · " + (event.actor.name || event.actor.username || String(event.actor._id)), "text-muted")
          );
        const details = el("details");
        details.append(el("summary", t("evidence")), json(event.data));
        card.append(details);
        timeline.append(card);
      }
    }
    appendEvents(data.events);
    let before = data.nextBefore;
    const more = button(t("load_more"), async () => {
      if (!before) return;
      const next = await request("/" + selected + "?before=" + encodeURIComponent(before));
      more.remove();
      appendEvents(next.events);
      before = next.nextBefore;
      if (before) timeline.append(more);
    });
    if (before) timeline.append(more);
    const actions = section.actions;
    actions.append(el("p", t("execution_notice"), "text-muted"));
    for (const d of data.runbooks) {
      const card = el("div", "", "card card-bordered mb-4");
      const c = el("div", "", "card-body p-5");
      c.append(
        el("h3", t("runbook_" + d.id), "fs-5"),
        el("p", t("steps_" + d.id), "text-muted"),
        el("span", t("risk_" + d.risk), "badge badge-light-warning mb-3")
      );
      if (d.allowed)
        c.append(
          button(t("preview"), async () => {
            if (!(await App.ensureRecentAuth())) return;
            previewActive = true;
            const plan = await request("/" + selected + "/preview", { method: "POST", body: { runbook: d.id } });
            const box = el("div", "", "border rounded p-4 mt-3");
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
                    if (!(await App.ensureRecentAuth())) return;
                    await request("/" + selected + "/execute", { method: "POST", body: { attempt: plan.id } });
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
      if (a.task) {
        const link = el("a", t("task"), "link-primary");
        link.href = "/admin?tab=system-tasks";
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
    if (initial) close.focus({ preventScroll: true });
  }
  function assignmentPanel(parent, { item, assignee }) {
    const label = person => {
      if (!person) return t("assignment_unavailable");
      const { name, username } = person;
      return name && username && name !== username ? name + " (@" + username + ")" : name || username;
    };
    line(parent, t("assignment_owner"), item.assignee ? label(assignee) : t("assignment_unassigned"));
    line(parent, t("assignment_due"), item.dueAt ? fmt(item.dueAt) : null);
    if (item.dueAt && new Date(item.dueAt) <= new Date() && !["resolved", "ignored"].includes(item.status))
      parent.append(el("span", t("assignment_overdue"), "badge badge-light-danger mt-3"));
    if (!has("incidents.write")) return;
    const id = item._id;
    const box = el("section", "", "border rounded p-4 my-3");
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
        const date = new Date(item.dueAt);
        deadline.value = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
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
            const result = await request("/assignees?q=" + encodeURIComponent(search.value.trim()));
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
              : new Date(deadline.value).toISOString()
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
      const row = el("div", "", "d-flex gap-2 mb-2");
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
    box.append(edit);
    parent.append(box);
  }
  async function policyView(parent) {
    policyParent = parent;
    if (policyDirty) return;
    const p = await request("/policies");
    if (disposed) return;
    parent.replaceChildren();
    const box = el("details", "", "card card-bordered mb-5");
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
          if (!(await App.confirm(t("confirm_policy")))) return;
          await request("/policies", {
            method: "PATCH",
            body: {
              paused: pause.checked,
              revision: p.revision,
              rules: Object.fromEntries(Object.entries(rules).map(([k, v]) => [k, v.checked]))
            }
          });
          policyDirty = false;
          App.toast(t("saved"));
          await policyView(parent);
        })
      );
    parent.append(box);
    const stats = await request("/statistics");
    if (disposed) return;
    const summary = el("div", "", "row g-3 mb-5");
    for (const status of ["succeeded", "failed", "unknown"]) {
      const rows = stats.outcomes.filter(x => x._id.status === status);
      const count = rows.reduce((n, x) => n + x.count, 0);
      const card = el("div", "", "col-4");
      const content = el("div", "", "card card-bordered p-4 h-100");
      content.append(el("div", t("attempt_" + status), "text-muted"), el("strong", String(count), "fs-3"));
      card.append(content);
      summary.append(card);
    }
    parent.append(el("p", t("statistics_30d"), "fw-semibold"), summary);
    const details = el("details");
    details.append(el("summary", t("statistics_details")), json(stats));
    parent.append(details);
  }
  const event = payload => {
    if (disposed) return;
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      Promise.resolve(reload()).catch(e => App.toast(e.message, true));
      if (policyParent && !policyDirty) policyView(policyParent).catch(e => App.toast(e.message, true));
      if (!assignmentActive && !previewActive && selected && (!payload?.id || payload.id === selected))
        refresh().catch(e => App.toast(e.message, true));
    }, 350);
  };
  App.socket?.on("core:incidents", event);
  return {
    open,
    displayTitle,
    policyView,
    destroy() {
      disposed = true;
      serial++;
      clearTimeout(pendingTimer);
      App.socket?.off("core:incidents", event);
      disposeEvidence?.();
      drawer?.hide();
      drawer?.destroy();
      container?.remove();
    }
  };
};
