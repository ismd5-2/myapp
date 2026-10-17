"use strict";
window.renderWebhooks = async (host, vi, has, isActive = () => true) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (path = "", options) => (await App.request("/api/admin/core/webhooks" + path, options)).data;
  const writable = has("webhooks.write");
  let destroyed = false,
    deliveryCursor = null,
    loading = false,
    pending = false,
    hasMore = true,
    generation = 0,
    endpointGeneration = 0,
    endpointRefreshGeneration = 0,
    optionGeneration = 0,
    endpointCursor = null,
    endpointHasMore = true,
    endpointInfinite = null,
    deliveryInfinite = null,
    editing = null;
  let endpointSnapshot = null;
  const state = await request("/events");
  if (!host.isConnected || !isActive()) return () => {};
  host.append(
    node(
      "p",
      App.t("frontend.webhooks.send_system_events_to_http_https_endpoints_with_hmac_signatures_a"),
      "text-muted"
    )
  );
  const createCard = node("div", "", "card border border-gray-200 mb-6");
  const form = node("form", "", "card-body");
  const grid = node("div", "", "row g-4");
  const controls = {};
  for (const [key, label, type, value] of [
    ["name", App.t("frontend.webhooks.endpoint_name"), "text", ""],
    ["url", "URL (HTTP/HTTPS)", "url", ""],
    ["events", App.t("frontend.webhooks.events_comma_separated"), "text", ""],
    ["timeoutSeconds", App.t("frontend.webhooks.timeout_1_30_seconds"), "number", "10"],
    ["maxAttempts", App.t("frontend.webhooks.maximum_attempts_1_10"), "number", "5"]
  ]) {
    const col = node("div", "", key === "events" ? "col-12" : "col-md-6");
    const control = node("input", "", "form-control");
    control.type = type;
    control.value = value;
    control.required = true;
    control.id = "webhook-" + key;
    control.maxLength = key === "url" ? 2048 : key === "events" ? 7000 : 100;
    if (type === "number") {
      control.min = 1;
      control.max = key === "timeoutSeconds" ? 30 : 10;
    }
    const labelNode = node("label", label, "form-label");
    labelNode.htmlFor = control.id;
    col.append(labelNode, control);
    grid.append(col);
    controls[key] = control;
  }
  const known = node("datalist");
  known.id = "webhook-known-events";
  state.events.forEach(event => {
    const option = node("option");
    option.value = event;
    known.append(option);
  });
  controls.events.setAttribute("list", known.id);
  const enabledLabel = node("label", "", "form-check form-check-custom form-check-solid mt-4");
  const enabled = node("input", "", "form-check-input me-3");
  enabled.type = "checkbox";
  enabled.checked = true;
  enabledLabel.append(enabled, node("span", App.t("frontend.webhooks.enable_endpoint"), "form-check-label"));
  const save = node("button", App.t("frontend.webhooks.create_endpoint"), "btn btn-sm btn-primary");
  save.type = "submit";
  const cancel = node("button", App.t("frontend.api_management.cancel_edit"), "btn btn-sm btn-light");
  cancel.type = "button";
  cancel.hidden = true;
  const actions = node("div", "", "d-flex gap-2 justify-content-end mt-5");
  actions.append(cancel, save);
  form.append(
    grid,
    known,
    node("div", App.t("frontend.webhooks.available_events") + state.events.join(", "), "form-text text-break mt-3"),
    enabledLabel,
    actions
  );
  createCard.append(form);
  if (writable) host.append(createCard);
  function reset() {
    editing = null;
    form.reset();
    controls.timeoutSeconds.value = "10";
    controls.maxAttempts.value = "5";
    enabled.checked = true;
    cancel.hidden = true;
    save.textContent = App.t("frontend.webhooks.create_endpoint");
  }
  cancel.addEventListener("click", reset);
  async function mutate(path, options, message) {
    try {
      const result = await request(path, options);
      App.toast(message);
      await refresh(true);
      return result;
    } catch (error) {
      App.toast(error.message, true);
      return null;
    }
  }
  async function secretNotice(secret) {
    await App.alert(App.t("frontend.webhooks.save_this_signing_secret_now_it_is_shown_only_once") + secret);
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    save.disabled = true;
    try {
      const body = {
        name: controls.name.value.trim(),
        url: controls.url.value.trim(),
        events: controls.events.value
          .split(",")
          .map(value => value.trim())
          .filter(Boolean),
        timeoutSeconds: Number(controls.timeoutSeconds.value),
        maxAttempts: Number(controls.maxAttempts.value),
        enabled: enabled.checked
      };
      const result = await request(editing ? "/" + editing : "", { method: editing ? "PATCH" : "POST", body });
      App.toast(App.t("frontend.webhooks.endpoint_saved"));
      reset();
      if (result.secret) await secretNotice(result.secret);
      await refresh(true);
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      save.disabled = false;
    }
  });
  function shell(headers) {
    const wrap = node("div", "", "table-responsive mb-6"),
      table = node("table", "", "table table-row-dashed align-middle gy-4");
    const tr = node("tr", "", "fw-bold text-muted fs-7");
    headers.forEach(label => tr.append(node("th", label)));
    const head = node("thead");
    head.append(tr);
    const body = node("tbody");
    table.append(head, body);
    wrap.append(table);
    return { wrap, body };
  }
  const endpointTable = shell([
    App.t("frontend.webhooks.endpoint"),
    App.t("frontend.webhooks.events"),
    App.t("login_security.state"),
    App.t("login_security.actions")
  ]);
  host.append(node("h3", App.t("frontend.webhooks.registered_endpoints"), "fw-bold fs-4"), endpointTable.wrap);
  const toolbar = node("div", "", "d-flex flex-wrap gap-3 align-items-center mb-4");
  const status = node("select", "", "form-select form-select-sm w-auto");
  for (const [value, label] of [
    ["", App.t("frontend.core_platform.all_statuses")],
    ["queued", App.t("frontend.webhooks.queued")],
    ["running", App.t("frontend.webhooks.running")],
    ["retry", App.t("frontend.webhooks.retry")],
    ["delivered", App.t("frontend.webhooks.delivered")],
    ["failed", App.t("frontend.admin_updates.failed")],
    ["cancelled", App.t("frontend.admin_operations.cancelled")]
  ]) {
    const option = node("option", label);
    option.value = value;
    status.append(option);
  }
  const endpointSearch = node("input", "", "form-control form-control-sm w-auto");
  endpointSearch.type = "search";
  endpointSearch.maxLength = 100;
  endpointSearch.placeholder = App.t("frontend.webhooks.find_endpoint");
  endpointSearch.setAttribute("aria-label", App.t("frontend.webhooks.find_endpoint"));
  const searchButton = node("button", App.t("frontend.global_search.search"), "btn btn-sm btn-light-primary");
  searchButton.type = "button";
  const endpointFilter = node("select", "", "form-select form-select-sm w-auto");
  endpointFilter.setAttribute("aria-label", App.t("frontend.webhooks.endpoint"));
  const refreshButton = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
  refreshButton.type = "button";
  toolbar.append(endpointSearch, searchButton, endpointFilter, status, refreshButton);
  host.append(node("h3", App.t("frontend.webhooks.delivery_history"), "fw-bold fs-4"), toolbar);
  const deliveryTable = shell([
    App.t("frontend.webhooks.event_endpoint"),
    App.t("login_security.state"),
    "HTTP",
    App.t("frontend.webhooks.attempts_duration"),
    App.t("frontend.webhooks.time"),
    App.t("login_security.actions")
  ]);
  host.append(deliveryTable.wrap);
  function endpointRow(item) {
    const row = node("tr"),
      identity = node("td");
    identity.append(node("div", item.name, "fw-bold"), node("div", item.url, "text-muted fs-7 text-break"));
    const badge = node(
      "span",
      item.enabled ? App.t("activity.enabled") : App.t("activity.disabled"),
      "badge badge-light-" + (item.enabled ? "success" : "secondary")
    );
    const statusCell = node("td");
    statusCell.append(badge);
    row.append(identity, node("td", item.events.join(", "), "text-break fs-7"), statusCell);
    const actionCell = node("td");
    if (writable)
      actionCell.append(
        App.actionMenu(
          [
            {
              label: App.t("admin.edit"),
              action: () => {
                editing = item._id;
                Object.keys(controls).forEach(key => {
                  controls[key].value = key === "events" ? item.events.join(", ") : item[key];
                });
                enabled.checked = item.enabled;
                cancel.hidden = false;
                save.textContent = App.t("addons.public_note_save");
                createCard.scrollIntoView({ behavior: "smooth" });
              }
            },
            {
              label: App.t("frontend.webhooks.test"),
              disabled: !item.enabled,
              action: () => mutate("/" + item._id + "/test", { method: "POST" }, App.t("frontend.webhooks.test_queued"))
            },
            {
              label: item.enabled ? App.t("frontend.admin.disable") : App.t("frontend.admin.enable"),
              action: () =>
                mutate(
                  "/" + item._id,
                  { method: "PATCH", body: { enabled: !item.enabled } },
                  App.t("frontend.webhooks.updated")
                )
            },
            {
              label: App.t("frontend.webhooks.rotate_signing_secret"),
              action: async () => {
                if (
                  !(await App.confirm(
                    App.t("frontend.webhooks.rotate_signing_secret_update_the_receiver_secret_to_continue_veri")
                  ))
                )
                  return;
                const result = await mutate(
                  "/" + item._id + "/rotate",
                  { method: "POST" },
                  App.t("frontend.webhooks.signing_secret_rotated")
                );
                if (result) await secretNotice(result.secret);
              }
            },
            { divider: true },
            {
              label: App.t("admin.delete"),
              danger: true,
              action: async () => {
                if (await App.confirm(App.t("frontend.webhooks.delete_endpoint_delivery_history_is_retained")))
                  await mutate("/" + item._id, { method: "DELETE" }, App.t("frontend.webhooks.endpoint_deleted"));
              }
            }
          ],
          { label: App.t("login_security.actions") }
        )
      );
    row.append(actionCell);
    endpointTable.body.append(row);
  }
  function deliveryRow(item) {
    const row = node("tr"),
      identity = node("td");
    identity.append(node("div", item.event, "fw-bold"), node("small", item.endpointName, "text-muted"));
    const statusCell = node("td");
    statusCell.append(
      node(
        "span",
        item.status,
        "badge badge-light-" +
          ({ delivered: "success", failed: "danger", retry: "warning", running: "primary" }[item.status] || "secondary")
      )
    );
    row.append(
      identity,
      statusCell,
      node("td", String(item.statusCode || "—")),
      node("td", item.attempts + "/" + item.maxAttempts + " · " + item.durationMs + " ms"),
      node("td", App.formatDateTime(item.createdAt, vi ? "vi-VN" : "en-US"))
    );
    const actionCell = node("td");
    const detail = node("details"),
      summary = node("summary", App.t("login_security.details"), "text-primary cursor-pointer fs-7");
    detail.append(summary);
    let fetched = false;
    detail.addEventListener("toggle", async () => {
      if (!detail.open || fetched) return;
      fetched = true;
      try {
        const value = await request("/deliveries/" + item._id);
        if (destroyed || !isActive()) return;
        const pre = node(
          "pre",
          JSON.stringify(
            {
              request: JSON.parse(value.body),
              url: value.url,
              deliveryId: value._id,
              lastError: value.lastError,
              history: value.history
            },
            null,
            2
          ),
          "bg-light rounded p-3 mt-2 fs-8"
        );
        pre.style.maxWidth = "500px";
        pre.style.maxHeight = "300px";
        pre.style.whiteSpace = "pre-wrap";
        detail.append(pre);
      } catch (error) {
        fetched = false;
        App.toast(error.message, true);
      }
    });
    actionCell.append(detail);
    if (
      writable &&
      ["failed", "cancelled"].includes(item.status) &&
      item.lastError !== "Webhook payload exceeds 8 KiB"
    ) {
      const retry = node("button", App.t("frontend.webhooks.replay"), "btn btn-sm btn-light-primary mt-2");
      retry.addEventListener("click", async () => {
        if (!(await App.confirm(App.t("frontend.webhooks.replay_event_the_receiver_should_deduplicate_processing"))))
          return;
        retry.disabled = true;
        await mutate(
          "/deliveries/" + item._id + "/retry",
          { method: "POST" },
          App.t("frontend.webhooks.replay_queued")
        );
        retry.disabled = false;
      });
      actionCell.append(retry);
    }
    row.append(actionCell);
    deliveryTable.body.append(row);
  }
  async function loadEndpointOptions() {
    const version = ++optionGeneration;
    const query = new URLSearchParams({ search: endpointSearch.value.trim(), limit: "20" });
    const data = await request("/options?" + query.toString());
    if (destroyed || !host.isConnected || !isActive() || version !== optionGeneration) return;
    const selected = endpointFilter.value;
    const selectedLabel = endpointFilter.selectedOptions[0]?.textContent;
    endpointFilter.replaceChildren();
    const all = node("option", App.t("frontend.webhooks.all_endpoints"));
    all.value = "";
    endpointFilter.append(all);
    data.items.forEach(item => {
      const option = node("option", item.name);
      option.value = item._id;
      endpointFilter.append(option);
    });
    if (selected && !data.items.some(item => item._id === selected)) {
      const option = node("option", selectedLabel || selected);
      option.value = selected;
      endpointFilter.append(option);
    }
    endpointFilter.value = selected;
  }
  async function refreshEndpoints(force = false) {
    if (destroyed || !host.isConnected || !isActive()) return;
    const refreshVersion = ++endpointRefreshGeneration;
    const first = await request("/?limit=10");
    if (destroyed || !host.isConnected || !isActive() || refreshVersion !== endpointRefreshGeneration) return;
    const snapshot = JSON.stringify(first.items);
    // Preserve open action menus and in-progress edits on an unchanged socket refresh.
    if (!force && snapshot === endpointSnapshot) return;
    endpointSnapshot = snapshot;
    const version = ++endpointGeneration;
    endpointInfinite?.destroy();
    endpointCursor = first.nextCursor;
    endpointHasMore = Boolean(endpointCursor);
    endpointTable.body.replaceChildren();
    first.items.forEach(endpointRow);
    endpointInfinite = App.infiniteTable({
      target: endpointTable.body,
      threshold: 0.8,
      hasMore: () => !destroyed && isActive() && version === endpointGeneration && endpointHasMore,
      loadMore: async () => {
        const query = new URLSearchParams({ limit: "10", cursor: endpointCursor });
        const result = await request("/?" + query.toString());
        if (destroyed || !host.isConnected || !isActive() || version !== endpointGeneration) return;
        result.items.forEach(endpointRow);
        endpointCursor = result.nextCursor;
        endpointHasMore = Boolean(endpointCursor);
      }
    });
    // The first batch is already rendered; let the per-table threshold request the next.
    await endpointInfinite.check();
  }
  async function fetchPage(reset = false) {
    if (destroyed || loading || !isActive() || !hasMore) return;
    loading = true;
    const version = generation;
    try {
      const query = new URLSearchParams({
        paged: "1",
        limit: "10",
        status: status.value,
        endpoint: endpointFilter.value
      });
      if (deliveryCursor) query.set("cursor", deliveryCursor);
      const deliveries = await request("/deliveries?" + query.toString());
      if (destroyed || !isActive() || version !== generation) return;
      if (reset) deliveryTable.body.replaceChildren();
      deliveries.items.forEach(deliveryRow);
      deliveryCursor = deliveries.nextCursor;
      hasMore = Boolean(deliveryCursor);
    } catch (error) {
      if (reset && !destroyed) App.toast(error.message, true);
      else throw error;
    } finally {
      loading = false;
      if (pending && !destroyed) {
        pending = false;
        void refreshDeliveries();
      }
    }
  }
  async function refreshDeliveries() {
    generation += 1;
    if (destroyed || !isActive()) return;
    if (loading) {
      pending = true;
      return;
    }
    deliveryCursor = null;
    hasMore = true;
    deliveryInfinite?.reset();
    await fetchPage(true);
  }
  async function refresh(forceEndpoints = false) {
    if (destroyed || !isActive()) return;
    await Promise.all([refreshEndpoints(forceEndpoints), refreshDeliveries(), loadEndpointOptions()]);
  }
  deliveryInfinite = App.infiniteTable({
    target: deliveryTable.body,
    threshold: 0.8,
    hasMore: () => !destroyed && isActive() && hasMore,
    loadMore: () => fetchPage(false)
  });
  searchButton.addEventListener("click", () => loadEndpointOptions().catch(error => App.toast(error.message, true)));
  endpointSearch.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void loadEndpointOptions().catch(error => App.toast(error.message, true));
  });
  status.addEventListener("change", () => void refreshDeliveries());
  endpointFilter.addEventListener("change", () => void refreshDeliveries());
  refreshButton.addEventListener("click", () => void refresh(true));
  const onChange = () => void refresh();
  App.socket?.on("core:webhooks", onChange);
  App.socket?.on("connect", onChange);
  const cleanup = () => {
    destroyed = true;
    generation += 1;
    endpointGeneration += 1;
    endpointRefreshGeneration += 1;
    optionGeneration += 1;
    endpointInfinite?.destroy();
    deliveryInfinite?.destroy();
    App.socket?.off("core:webhooks", onChange);
    App.socket?.off("connect", onChange);
  };
  try {
    await refresh();
  } catch (error) {
    cleanup();
    throw error;
  }
  if (!isActive()) cleanup();
  return cleanup;
};
