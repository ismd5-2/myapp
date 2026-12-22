"use strict";
(() => {
  if (window.AdminEmail?.renderHistory) return;
  const App = window.App;
  function caption(key) {
    switch (key) {
      case "selected":
        return App.t("email_batches.selected");
      case "all":
        return App.t("email_batches.all");
      case "email":
        return App.t("email_batches.email");
      case "status":
        return App.t("email_batches.status");
      case "attempts":
        return App.t("email_batches.attempts");
      case "sent_at":
        return App.t("email_batches.sent_at");
      case "error":
        return App.t("email_batches.error");
      case "actions":
        return App.t("email_batches.actions");
      case "total":
        return App.t("email_batches.total");
      case "sent":
        return App.t("nc.email_transport_accepted");
      case "unknown":
        return App.t("nc.email_transport_unknown");
      case "failed":
        return App.t("email_batches.failed");
      case "pending":
        return App.t("email_batches.pending");
      case "running":
        return App.t("email_batches.running");
      case "cancelled":
        return App.t("email_batches.cancelled");
      case "expired":
        return App.t("email_batches.expired");
      case "skipped":
        return App.t("email_batches.skipped");
      default:
        return key;
    }
  }
  const n = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  };
  let current = null;
  const request = async (url, options = {}) => (await App.request(url, options)).data;
  function preview(html) {
    const frame = n("iframe", "", "w-100 border rounded bg-white");
    frame.style.height = "520px";
    frame.title = App.t("email_batches.preview");
    frame.setAttribute("sandbox", "");
    frame.referrerPolicy = "no-referrer";
    const policy =
      '<meta http-equiv="Content-Security-Policy" content="default-src ' +
      "'none'; img-src https: data:; style-src 'unsafe-inline'; font-src 'none'; form-action 'none'; base-uri 'none'" +
      '">';
    frame.srcdoc = /<head\b[^>]*>/i.test(html)
      ? html.replace(/<head\b[^>]*>/i, match => match + policy)
      : policy + html;
    return frame;
  }
  function modal(title) {
    current?.dispose();
    const el = n("div", "", "modal");
    el.tabIndex = -1;
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    const dialog = n("div", "", "modal-dialog modal-dialog-scrollable modal-xl"),
      content = n("div", "", "modal-content");
    const head = n("div", "", "modal-header"),
      caption = n("h2", title, "modal-title fs-4 text-break");
    caption.id = "email-title-" + crypto.randomUUID();
    el.setAttribute("aria-labelledby", caption.id);
    const close = n("button", "×", "btn btn-sm btn-icon btn-light");
    close.type = "button";
    close.setAttribute("aria-label", App.t("common.close"));
    close.dataset.bsDismiss = "modal";
    head.append(caption, close);
    const body = n("div", "", "modal-body");
    content.append(head, body);
    dialog.append(content);
    el.append(dialog);
    document.body.append(el);
    let dead = false;
    const cleanups = [],
      controllers = new Set();
    const instance = new bootstrap.Modal(el);
    const ctx = {
      el,
      body,
      active: () => !dead && el.isConnected,
      cleanups,
      async request(url, options = {}) {
        const controller = new AbortController();
        controllers.add(controller);
        try {
          return await request(url, { ...options, signal: controller.signal });
        } finally {
          controllers.delete(controller);
        }
      },
      dispose() {
        if (dead) return;
        dead = true;
        for (const c of controllers) c.abort();
        for (const fn of cleanups) fn();
        instance.hide();
        App.ui?.unmount(el);
        instance.dispose();
        el.remove();
        if (current === ctx) current = null;
      }
    };
    el.addEventListener("hidden.bs.modal", () => ctx.dispose(), { once: true });
    current = ctx;
    instance.show();
    return ctx;
  }
  const transportOutcome = item =>
    item.transportOutcome || { sent: "accepted", failed: "rejected" }[item.status] || "unknown";
  function transportLabel(outcome) {
    switch (outcome) {
      case "accepted":
        return App.t("nc.email_transport_accepted");
      case "rejected":
        return App.t("nc.email_transport_rejected");
      default:
        return App.t("nc.email_transport_unknown");
    }
  }
  async function inspectSent(item, trigger) {
    const ctx = modal(item.subject || App.t("email_batches.details"));
    ctx.el.dataset.sentEmailDetail = "1";
    ctx.el.addEventListener("hidden.bs.modal", () => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    });
    const status = n("div", App.t("frontend.scripts.loading_more_data"), "text-muted");
    status.setAttribute("role", "status");
    ctx.body.append(status);
    try {
      const detail = await ctx.request("/api/admin/emails/" + encodeURIComponent(item._id));
      if (!ctx.active()) return;
      const fields = n("dl", "", "row mb-3");
      const deliveryLabels = new Map([
        ["delivered", App.t("nc.email_delivery_delivered")],
        ["bounced", App.t("nc.email_delivery_bounced")],
        ["complaint", App.t("nc.email_delivery_complaint")],
        ["unknown", App.t("nc.email_delivery_unknown")]
      ]);
      for (const [label, value] of [
        ["Message-ID", detail.messageId],
        [App.t("login_security.state"), transportLabel(transportOutcome(detail))],
        [App.t("nc.email_delivery"), deliveryLabels.get(detail.deliveryStatus) || deliveryLabels.get("unknown")],
        [App.t("email_batches.from"), detail.from],
        [App.t("frontend.core_platform.to"), (detail.to || []).join(", ")],
        [App.t("frontend.admin_operations.accepted"), (detail.accepted || []).join(", ")],
        [App.t("frontend.admin_operations.rejected"), (detail.rejected || []).join(", ")],
        [App.t("frontend.system.smtp_response"), detail.response]
      ]) {
        fields.append(n("dt", label, "col-sm-4"), n("dd", value || "—", "col-sm-8 text-break"));
      }
      ctx.body.replaceChildren(fields);
      if (detail.error)
        ctx.body.append(n("pre", JSON.stringify(detail.error, null, 2), "bg-light rounded p-4 overflow-auto"));
      if (detail.text) ctx.body.append(n("pre", detail.text, "bg-light rounded p-4 overflow-auto"));
      if (detail.html) {
        const source = n("details", "", "mt-3");
        source.append(
          n("summary", App.t("email_batches.html"), "fw-semibold mb-2"),
          n("pre", detail.html, "bg-light rounded p-4 overflow-auto")
        );
        ctx.body.append(preview(detail.html), source);
      }
    } catch (error) {
      if (!ctx.active() || error.name === "AbortError") return;
      status.textContent = error.message;
      const retry = button(App.t("frontend.scripts.try_again"), () => inspectSent(item, trigger));
      ctx.body.append(retry);
    }
  }
  const button = (label, action, cls = "btn btn-light-primary") => {
    const el = n("button", label, cls);
    el.type = "button";
    el.addEventListener("click", () =>
      Promise.resolve(action()).catch(e => {
        if (e.name !== "AbortError") App.toast(e.message, true);
      })
    );
    return el;
  };
  const field = (label, control) => {
    const wrap = n("div", "", "mb-5");
    const title = n("label", label, "form-label fw-semibold");
    control.id ||= "email-field-" + crypto.randomUUID();
    title.htmlFor = control.id;
    wrap.append(title, control);
    return wrap;
  };
  const state = status =>
    ({
      pending: App.t("frontend.admin_operations.pending"),
      running: App.t("frontend.admin_operations.sending"),
      sent: App.t("nc.email_transport_accepted"),
      unknown: App.t("nc.email_transport_unknown"),
      failed: App.t("frontend.admin_operations.failed"),
      cancelled: App.t("frontend.admin_operations.cancelled"),
      expired: App.t("frontend.admin_operations.expired")
    })[status] || status;
  async function compose(options = {}) {
    const ctx = modal(App.t("email_batches.compose"));
    ctx.el.dataset.emailComposer = "1";
    const selected = new Map((options.users || []).map(user => [String(user._id), user]));
    let mode = "selected",
      revision = 0,
      validated = null,
      payload = null,
      searchTimer;
    const form = n("form"),
      choices = n("div", "", "d-flex flex-wrap gap-6 mb-5");
    const selectedCount = n("span", "", "badge badge-light-primary");
    const controls = [];
    const picker = n("div", "", "border rounded p-4 mb-6");
    for (const value of ["selected", "all"]) {
      const label = n("label", "", "form-check form-check-custom form-check-solid gap-3");
      const radio = n("input", "", "form-check-input");
      radio.type = "radio";
      radio.name = "email-mode";
      radio.value = value;
      radio.checked = value === mode;
      controls.push(radio);
      radio.addEventListener("change", () => {
        mode = value;
        picker.hidden = mode === "all";
        invalidate();
      });
      label.append(radio, n("span", caption(value)));
      choices.append(label);
    }
    form.append(choices, selectedCount, picker);
    const search = n("input", "", "form-control form-control-solid mb-4");
    search.type = "search";
    search.placeholder = App.t("email_batches.search");
    search.setAttribute("aria-label", App.t("email_batches.search"));
    controls.push(search);
    picker.append(search);
    const wrap = n("div", "", "table-responsive mh-300px overflow-auto"),
      table = n("table", "", "table table-row-dashed align-middle gy-3"),
      thead = n("thead"),
      header = n("tr");
    for (const label of [App.t("email_batches.choose"), App.t("email_batches.user"), App.t("email_batches.email")])
      header.append(n("th", label));
    thead.append(header);
    const tbody = n("tbody");
    table.append(thead, tbody);
    wrap.append(table);
    picker.append(wrap);
    const subject = n("input", "", "form-control");
    subject.required = true;
    subject.maxLength = 500;
    subject.dataset.emailSubject = "1";
    const html = n("textarea", "", "form-control font-monospace");
    html.rows = 12;
    html.required = true;
    html.dataset.uiAutosize = "1";
    html.dataset.emailHtml = "1";
    html.spellcheck = false;
    html.placeholder = App.t("email_batches.html_placeholder");
    controls.push(subject, html);
    form.append(field(App.t("email_batches.subject"), subject), field(App.t("email_batches.html"), html));
    const actions = n("div", "", "d-flex flex-wrap gap-3 mb-5"),
      previewHost = n("div");
    const send = button(App.t("email_batches.queue"), queue, "btn btn-primary");
    send.dataset.emailQueue = "1";
    send.disabled = true;
    const previewButton = button(App.t("email_batches.preview"), inspect);
    previewButton.dataset.emailPreview = "1";
    controls.push(previewButton);
    const queueLink = n("a", App.t("email_batches.open_outbox"), "btn btn-light");
    queueLink.href = "/admin?tab=outbox";
    actions.append(previewButton, send, queueLink);
    form.append(actions, previewHost);
    ctx.body.append(form);
    form.addEventListener("submit", event => {
      event.preventDefault();
      inspect().catch(e => App.toast(e.message, true));
    });
    function invalidate() {
      revision++;
      validated = null;
      send.disabled = true;
      previewHost.replaceChildren();
      selectedCount.textContent =
        mode === "all" ? App.t("email_batches.all") : App.t("email_batches.selected_count", { count: selected.size });
    }
    function draft() {
      return { mode, userIds: [...selected.keys()], subject: subject.value, html: html.value };
    }
    async function inspect() {
      if (!form.reportValidity() || !ctx.active()) return;
      const rev = revision;
      previewButton.disabled = true;
      try {
        const result = await ctx.request("/api/admin/email-batches/preview", { method: "POST", body: draft() });
        if (!ctx.active() || rev !== revision) return;
        validated = { revision: rev, total: result.total };
        send.disabled = false;
        previewHost.replaceChildren(
          n("h3", App.t("email_batches.recipient_count", { count: result.total }), "fs-5 mb-4"),
          preview(result.message.html)
        );
      } finally {
        if (ctx.active()) previewButton.disabled = false;
      }
    }
    async function queue() {
      if (!validated || validated.revision !== revision || !ctx.active()) return;
      if (!(await App.confirm(App.t("email_batches.confirm", { count: validated.total }))) || !ctx.active()) return;
      payload ||= { ...draft(), expectedTotal: validated.total, requestKey: crypto.randomUUID() };
      for (const control of controls) control.disabled = true;
      picker.inert = true;
      send.disabled = true;
      try {
        const item = await ctx.request("/api/admin/email-batches", { method: "POST", body: payload });
        if (!ctx.active()) return;
        App.toast(App.t("email_batches.queued"));
        ctx.dispose();
        options.onQueued?.(item);
      } catch (error) {
        if (ctx.active()) {
          if (
            [App.t("email_batches.recipients_changed"), App.t("email_batches.no_recipients")].includes(error.message)
          ) {
            payload = null;
            for (const control of controls) control.disabled = false;
            picker.inert = false;
            invalidate();
          } else {
            send.disabled = false;
            send.textContent = App.t("email_batches.retry_submit");
          }
        }
        throw error;
      }
    }
    const infinite = App.ui.dataTable({
      tableId: "admin.email-batch-picker",
      target: tbody,
      mode: "cursor",
      isActive: ctx.active,
      fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
        request(
          "/api/admin/email-batches/users?" +
            new URLSearchParams({ limit, q: query.search || "", ...(numbered ? { page } : cursor ? { cursor } : {}) }),
          { signal }
        ),
      append: (items, { target }) => {
        for (const user of items) {
          const row = n("tr"),
            check = n("input", "", "form-check-input");
          check.type = "checkbox";
          check.checked = selected.has(String(user._id));
          check.setAttribute("aria-label", App.t("email_batches.choose_user", { name: user.name || user.email }));
          check.addEventListener("change", () => {
            if (check.checked) selected.set(String(user._id), user);
            else selected.delete(String(user._id));
            invalidate();
          });
          const cell = n("td");
          cell.append(check);
          row.append(cell, n("td", user.name || user.username || "", "text-break"), n("td", user.email, "text-break"));
          target.append(row);
        }
      },
      onError: e => App.toast(e.message, true)
    });
    search.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (ctx.active()) infinite.reload({ search: search.value.trim() });
      }, 300);
    });
    for (const control of [subject, html]) control.addEventListener("input", invalidate);
    ctx.cleanups.push(() => {
      clearTimeout(searchTimer);
      infinite.destroy();
    });
    invalidate();
    void infinite.ready.catch(() => {});
    App.ui?.mount(ctx.el);
  }
  async function details(detail, options = {}) {
    const ctx = modal(detail.subject || App.t("email_batches.details"));
    ctx.el.dataset.emailBatchDetail = detail._id;
    const summary = n("div", "", "row g-3 mb-5"),
      common = n("div", "", "mb-5"),
      recipientDetail = n("div", "", "mt-5");
    const actions = n("div", "", "d-flex flex-wrap gap-3 mb-5");
    const showBody = button(App.t("email_batches.preview"), () =>
      common.replaceChildren(preview(detail.message?.html || ""))
    );
    actions.append(showBody);
    if (options.canWrite) {
      const retry = button(App.t("email_batches.retry_failed"), async () => {
        if (!(await App.confirm(App.t("email_batches.confirm_retry"))) || !ctx.active()) return;
        await ctx.request("/api/admin/outbox/" + detail._id + "/retry", { method: "POST", body: {} });
        App.toast(App.t("email_batches.retry_queued"));
        refresh();
      });
      retry.dataset.emailBatchRetry = "1";
      actions.append(
        retry,
        button(
          App.t("email_batches.cancel_pending"),
          async () => {
            if (!(await App.confirm(App.t("email_batches.confirm_cancel"))) || !ctx.active()) return;
            await ctx.request("/api/admin/outbox/" + detail._id + "/cancel", { method: "POST", body: {} });
            App.toast(App.t("email_batches.cancelled"));
            refresh();
          },
          "btn btn-light-danger"
        )
      );
    }
    const filter = n("select", "", "form-select mb-4 w-100 w-md-250px");
    filter.dataset.uiSelect = "1";
    filter.setAttribute("aria-label", App.t("email_batches.filter"));
    for (const value of ["", "sent", "failed", "unknown", "pending", "running", "cancelled", "expired"]) {
      const option = n("option", value ? state(value) : App.t("email_batches.all_statuses"));
      option.value = value;
      filter.append(option);
    }
    const wrap = n("div", "", "table-responsive"),
      table = n("table", "", "table table-row-dashed align-middle gy-3"),
      head = n("thead"),
      row = n("tr");
    for (const key of ["email", "status", "attempts", "sent_at", "error", "actions"]) row.append(n("th", caption(key)));
    head.append(row);
    const tbody = n("tbody");
    table.append(head, tbody);
    wrap.append(table);
    ctx.body.append(summary, actions, common, filter, wrap, recipientDetail);
    const renderSummary = item => {
      summary.replaceChildren();
      for (const [key, value] of [
        ["total", item.batch.total],
        ...["sent", "failed", "unknown", "pending", "running", "cancelled", "expired"].map(key => [
          key,
          item.batch.counts[key] || 0
        ]),
        ["skipped", item.batch.skipped || 0]
      ]) {
        const col = n("div", "", "col-6 col-lg-3"),
          card = n("div", "", "border rounded p-4 h-100");
        card.append(n("div", caption(key), "text-muted fs-7"), n("div", String(value), "fs-2 fw-bold"));
        col.append(card);
        summary.append(col);
      }
      const retry = actions.querySelector("[data-email-batch-retry]");
      if (retry) retry.disabled = !item.batch.counts.failed && (item.batch.prepared || item.status !== "failed");
    };
    renderSummary(detail);
    const infinite = App.ui.dataTable({
      tableId: "admin.email-batch-recipients",
      search: true,
      target: tbody,
      mode: "cursor",
      isActive: ctx.active,
      fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
        request(
          "/api/admin/email-batches/" +
            detail._id +
            "/recipients?" +
            new URLSearchParams({
              limit,
              q: query.q || "",
              ...(numbered ? { page } : cursor ? { cursor } : {}),
              ...(query.status ? { status: query.status } : {})
            }),
          { signal }
        ),
      append: (items, { target }) => {
        for (const item of items) {
          const row = n("tr");
          row.dataset.emailRecipient = item._id;
          for (const value of [
            item.to,
            state(item.status),
            String(item.attempts),
            item.sentAt ? new Date(item.sentAt).toLocaleString() : "—",
            item.lastError || "—"
          ])
            row.append(n("td", value, "text-break"));
          const actions = n("td");
          actions.append(
            button(
              App.t("email_batches.details"),
              async () => {
                const info = await ctx.request("/api/admin/outbox/" + item._id);
                if (!ctx.active()) return;
                recipientDetail.replaceChildren(n("h3", info.to, "fs-5 text-break"));
                for (const [label, value] of [
                  [App.t("email_batches.status"), state(info.status)],
                  [App.t("email_batches.attempts"), info.attempts],
                  ["Message-ID", info.delivery?.messageId],
                  [App.t("email_batches.smtp_response"), info.delivery?.response],
                  [
                    App.t("email_batches.error"),
                    info.lastError || info.payloadError || JSON.stringify(info.delivery?.error || "")
                  ]
                ])
                  recipientDetail.append(n("div", label + ": " + (value || "—"), "text-break mb-2"));
                const message = info.delivery || info.message;
                if (message?.html) recipientDetail.append(preview(message.html));
              },
              "btn btn-sm btn-light-primary"
            )
          );
          if (options.canWrite && ["failed", "unknown"].includes(item.status))
            actions.append(
              button(
                App.t("email_batches.retry"),
                async () => {
                  if (item.status === "unknown" && !(await App.confirm(App.t("nc.email_unknown_confirm")))) return;
                  await ctx.request("/api/admin/outbox/" + item._id + "/retry", {
                    method: "POST",
                    body: { acknowledgeDuplicateRisk: item.status === "unknown" }
                  });
                  App.toast(App.t("email_batches.retry_queued"));
                  refresh();
                },
                "btn btn-sm btn-light-warning ms-2"
              )
            );
          row.append(actions);
          target.append(row);
        }
      },
      onError: e => App.toast(e.message, true)
    });
    let refreshTimer;
    const refresh = () => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(async () => {
        try {
          const latest = await ctx.request("/api/admin/email-batches/" + detail._id + "/summary");
          if (ctx.active()) {
            renderSummary(latest);
            await infinite.reload({ status: filter.value });
          }
        } catch (error) {
          if (ctx.active() && error.name !== "AbortError") App.toast(error.message, true);
        }
      }, 300);
    };
    filter.addEventListener("change", () => infinite.reload({ status: filter.value }));
    App.socket?.on("email:outbox", refresh);
    App.socket?.on("connect", refresh);
    ctx.cleanups.push(() => {
      clearTimeout(refreshTimer);
      infinite.destroy();
      App.socket?.off("email:outbox", refresh);
      App.socket?.off("connect", refresh);
    });
    void infinite.ready.catch(() => {});
    App.ui?.mount(ctx.el);
  }
  function renderHistory({ panel, node, button, cell, formatted, words, hasGrant }) {
    panel.replaceChildren();
    panel.append(
      node("h2", words.emails, "fs-2 fw-bold mb-2"),
      node(
        "p",
        App.t("frontend.system.sent_and_failed_messages_new_messages_retain_full_text_html_conte"),
        "text-muted mb-6"
      )
    );
    if (hasGrant("email.write") && hasGrant("users.read"))
      panel.append(button(App.t("email_batches.compose"), () => compose(), "btn btn-primary mb-5"));
    const wrap = node("div", "", "card border border-gray-200 shadow-sm");
    const responsive = node("div", "", "table-responsive");
    const table = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
    const head = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
    [
      words.time,
      words.status,
      App.t("frontend.core_platform.to"),
      App.t("frontend.system.subject"),
      words.actions
    ].forEach(label => {
      const column = node("th", label);
      column.scope = "col";
      head.append(column);
    });
    head.lastElementChild.classList.add("text-end");
    const thead = node("thead");
    thead.append(head);
    table.append(thead);
    const body = node("tbody");
    body.dataset.emailRows = "1";
    table.append(body);
    responsive.append(table);
    wrap.append(responsive);
    panel.append(wrap);
    const appendEmails = (items, { target }) => {
      for (const item of items) {
        const row = node("tr");
        row.dataset.emailId = String(item._id);
        const outcome = transportOutcome(item);
        cell(row, formatted(item.createdAt));
        cell(
          row,
          node(
            "span",
            transportLabel(outcome),
            "badge badge-light-" + ({ accepted: "success", rejected: "danger" }[outcome] || "warning")
          )
        );
        cell(row, node("div", (item.to || []).join(", "), "text-break"));
        cell(row, node("div", item.subject || "—", "fw-semibold text-break"));
        const action = button(
          App.t("email_batches.details"),
          () => inspectSent(item, action),
          "btn btn-sm btn-light-primary"
        );
        cell(row, action);
        row.lastElementChild.classList.add("text-end");
        target.append(row);
      }
    };
    return { body, appendEmails };
  }
  window.AdminEmail = {
    renderHistory,
    compose,
    details,
    inspectSent,
    transportOutcome,
    transportLabel,
    preview,
    dispose: () => current?.dispose()
  };
})();
