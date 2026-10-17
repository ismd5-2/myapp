"use strict";
window.renderApiManagement = async (host, vi, has, isActive = () => true) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (path = "", options) =>
    (await App.request("/api/admin/core/api-management" + path, options)).data;
  const writable = has("api.write");
  let disposed = false,
    loading = false,
    pending = false,
    page = 1,
    rows = 0,
    total = 0,
    editing = null;
  let snapshot = "",
    historyInfinite = null;
  const live = () => !disposed && host.isConnected && isActive();
  const state = await request();
  if (!live()) return () => {};
  const root = node("div");
  root.dataset.apiManagement = "";
  host.append(root);
  const docs = node("a", "OpenAPI", "btn btn-sm btn-light-primary mb-4");
  docs.href = "/api/core/openapi.json";
  docs.target = "_blank";
  docs.rel = "noopener";
  root.append(
    node(
      "p",
      App.t("frontend.api_management.manage_integration_keys_with_scopes_expiry_and_per_key_quotas_24_"),
      "text-muted"
    ),
    docs
  );
  const secretBox = node("div", "", "card border border-primary mb-5");
  secretBox.hidden = true;
  const secretBody = node("div", "", "card-body");
  const secret = node("input", "", "form-control font-monospace");
  secret.readOnly = true;
  secret.id = "api-management-secret";
  secret.autocomplete = "off";
  const secretLabel = node("label", App.t("frontend.api_management.new_key_copy_now_shown_only_once"), "form-label");
  secretLabel.htmlFor = secret.id;
  const hide = node("button", App.t("frontend.api_management.hide_key"), "btn btn-sm btn-light mt-3");
  hide.type = "button";
  hide.addEventListener("click", () => {
    secret.value = "";
    secretBox.hidden = true;
    App.toast(App.t("frontend.api_management.key_hidden"));
  });
  secretBody.append(secretLabel, secret, hide);
  secretBox.append(secretBody);
  root.append(secretBox);
  const showSecret = item => {
    if (live()) {
      secret.value = item.key;
      secretBox.hidden = false;
    }
  };
  const form = node("form", "", "card card-body border mb-5");
  const controls = {};
  for (const [key, label, type] of [
    ["user", App.t("frontend.api_management.owner_account_id_blank_your_account"), "text"],
    ["name", App.t("frontend.api_management.application_key_name"), "text"],
    ["expiresAt", App.t("frontend.api_management.expiry_optional"), "datetime-local"],
    ["rateLimit", App.t("frontend.api_management.requests_minute_1_10000"), "number"]
  ]) {
    const labelNode = node("label", label, "form-label mt-3");
    const control = node("input", "", "form-control");
    control.type = type;
    control.id = "api-management-" + key;
    labelNode.htmlFor = control.id;
    if (key === "name") {
      control.required = true;
      control.maxLength = 100;
    }
    if (key === "user") control.maxLength = 24;
    if (key === "rateLimit") {
      control.required = true;
      control.min = 1;
      control.max = 10000;
      control.value = "120";
    }
    controls[key] = control;
    form.append(labelNode, control);
  }
  const scopeBox = node("div", "", "d-flex flex-wrap gap-4 my-4");
  const scopeInputs = [];
  for (const scope of state.scopes) {
    const label = node("label", "", "form-check form-check-custom");
    const input = node("input", "", "form-check-input me-2");
    input.type = "checkbox";
    input.value = scope;
    input.checked = scope === "profile.read";
    label.append(input, node("span", scope, "form-check-label"));
    scopeBox.append(label);
    scopeInputs.push(input);
  }
  const save = node("button", App.t("frontend.api_management.create_key"), "btn btn-sm btn-primary");
  save.type = "submit";
  save.dataset.apiManagementSave = "";
  const cancel = node("button", App.t("frontend.api_management.cancel_edit"), "btn btn-sm btn-light ms-3");
  cancel.type = "button";
  cancel.hidden = true;
  const actions = node("div");
  actions.append(save, cancel);
  form.append(scopeBox, actions);
  if (writable) root.append(form);
  const reset = () => {
    editing = null;
    form.reset();
    controls.user.disabled = false;
    controls.rateLimit.value = "120";
    scopeInputs.forEach(input => (input.checked = input.value === "profile.read"));
    cancel.hidden = true;
    save.textContent = App.t("frontend.api_management.create_key");
  };
  cancel.addEventListener("click", reset);
  const toolbar = node("div", "", "d-flex flex-wrap gap-3 mb-4");
  const status = node("select", "", "form-select form-select-sm w-auto");
  status.setAttribute("aria-label", App.t("frontend.api_management.key_status"));
  for (const [value, label] of [
    ["", App.t("frontend.api_management.all_keys")],
    ["active", App.t("frontend.admin.active")],
    ["expired", App.t("frontend.admin_operations.expired")],
    ["revoked", App.t("frontend.api_keys.revoked")]
  ]) {
    const option = node("option", label);
    option.value = value;
    status.append(option);
  }
  const owner = node("input", "", "form-control form-control-sm w-auto");
  owner.placeholder = App.t("frontend.api_management.filter_by_owner_id");
  owner.maxLength = 24;
  owner.setAttribute("aria-label", owner.placeholder);
  const scopeFilter = node("select", "", "form-select form-select-sm w-auto");
  scopeFilter.setAttribute("aria-label", App.t("frontend.api_management.scope"));
  for (const scope of ["", ...state.scopes]) {
    const option = node("option", scope || App.t("frontend.api_management.all_scopes"));
    option.value = scope;
    scopeFilter.append(option);
  }
  const refresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  refresh.dataset.apiManagementRefresh = "";
  toolbar.append(status, owner, scopeFilter, refresh);
  root.append(toolbar);
  const summary = node("p", "", "text-muted");
  const wrap = node("div", "", "table-responsive");
  const table = node("table", "", "table table-row-dashed align-middle gy-4");
  const head = node("thead"),
    headings = node("tr");
  [
    App.t("frontend.api_management.key_owner"),
    App.t("frontend.api_management.scope"),
    App.t("frontend.api_management.status_expiry"),
    App.t("frontend.api_management.quota_minute"),
    App.t("frontend.api_management.last_used"),
    App.t("frontend.api_management.24_hours"),
    App.t("login_security.actions")
  ].forEach(label => headings.append(node("th", label)));
  head.append(headings);
  const body = node("tbody");
  table.append(head, body);
  wrap.append(table);
  root.append(summary, wrap);
  const history = node("div", "", "mt-5");
  root.append(history);
  const fmt = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const act = async fn => {
    try {
      await fn();
    } catch (error) {
      if (live()) App.toast(error.message, true);
    }
  };
  const add = item => {
    const tr = node("tr");
    const identity = node("td");
    identity.append(
      node("div", item.name, "fw-bold"),
      node("code", item.prefix),
      node("div", item.user?.username || App.t("frontend.api_management.deleted_owner"), "text-muted fs-8"),
      node("small", item.user?._id || "", "text-muted")
    );
    const stateLabel = {
      active: App.t("frontend.admin.active"),
      expired: App.t("frontend.admin_operations.expired"),
      revoked: App.t("frontend.api_management.revoked")
    }[item.status];
    const stateCell = node("td");
    stateCell.append(
      node("span", stateLabel, "badge badge-light-" + (item.status === "active" ? "success" : "secondary")),
      node("div", fmt(item.expiresAt), "fs-8 mt-2")
    );
    const metric = item.usage;
    tr.append(
      identity,
      node("td", item.scopes.join(", "), "text-break fs-8"),
      stateCell,
      node("td", String(item.rateLimit)),
      node("td", fmt(item.lastUsedAt), "fs-8"),
      node(
        "td",
        metric.requests +
          " / " +
          metric.errors +
          " " +
          App.t("frontend.api_management.errors") +
          " / " +
          metric.limited +
          " 429 / " +
          metric.averageMs +
          " ms",
        "fs-8"
      )
    );
    const cell = node("td");
    const menu = [
      {
        label: App.t("frontend.api_management.usage_history"),
        action: () =>
          act(async () => {
            const hours = await request("/" + item._id + "/usage");
            if (!live()) return;
            historyInfinite?.destroy();
            history.replaceChildren(
              node("h3", item.name + " — " + App.t("frontend.api_management.hourly_history"), "fs-5")
            );
            const historyWrap = node("div", "", "table-responsive"),
              ht = node("table", "", "table table-row-dashed fs-8"),
              hb = node("tbody");
            const hh = node("thead"),
              hr = node("tr");
            [
              App.t("frontend.api_management.hour"),
              App.t("frontend.api_management.requests"),
              App.t("frontend.api_management.errors_2"),
              "429",
              App.t("frontend.api_management.average_ms")
            ].forEach(label => hr.append(node("th", label)));
            hh.append(hr);
            let shown = 0;
            const appendHours = () => {
              for (const hour of hours.slice(shown, shown + 10)) {
                const row = node("tr");
                [
                  fmt(hour.bucket),
                  hour.requests,
                  hour.errors,
                  hour.limited,
                  Math.round(hour.durationMs / hour.requests)
                ].forEach(value => row.append(node("td", String(value))));
                hb.append(row);
                shown++;
              }
            };
            appendHours();
            ht.append(hh, hb);
            historyWrap.append(ht);
            history.append(historyWrap);
            historyInfinite = App.infiniteTable({
              target: hb,
              threshold: 0.8,
              hasMore: () => shown < hours.length,
              loadMore: async () => appendHours()
            });
            if (!hours.length) history.append(node("p", App.t("frontend.api_management.no_usage_yet"), "text-muted"));
            App.toast(App.t("frontend.api_management.usage_history_loaded"));
          })
      }
    ];
    if (writable && item.status !== "revoked")
      menu.push(
        {
          label: App.t("frontend.api_management.edit_settings"),
          action: () => {
            editing = item._id;
            controls.user.value = item.user?._id || "";
            controls.user.disabled = true;
            controls.name.value = item.name;
            controls.rateLimit.value = item.rateLimit;
            controls.expiresAt.value = item.expiresAt
              ? new Date(new Date(item.expiresAt).getTime() - new Date(item.expiresAt).getTimezoneOffset() * 60000)
                  .toISOString()
                  .slice(0, 16)
              : "";
            scopeInputs.forEach(input => (input.checked = item.scopes.includes(input.value)));
            cancel.hidden = false;
            save.textContent = App.t("addons.public_note_save");
          }
        },
        {
          label: App.t("frontend.api_management.rotate_key"),
          action: () =>
            act(async () => {
              if (
                !(await App.confirm(
                  App.t("frontend.api_management.rotate_this_key_the_current_credential_stops_working_immediately")
                )) ||
                !live()
              )
                return;
              showSecret(await request("/" + item._id + "/rotate", { method: "POST", body: {} }));
              App.toast(App.t("frontend.api_management.key_rotated"));
              await load(true);
            })
        },
        { divider: true },
        {
          label: App.t("frontend.api_keys.revoke"),
          danger: true,
          action: () =>
            act(async () => {
              if (!(await App.confirm(App.t("frontend.api_keys.revoke_this_key"))) || !live()) return;
              await request("/" + item._id, { method: "DELETE" });
              secret.value = "";
              secretBox.hidden = true;
              App.toast(App.t("frontend.api_keys.key_revoked"));
              await load(true);
            })
        }
      );
    cell.append(App.actionMenu(menu, { label: App.t("login_security.actions") }));
    tr.append(cell);
    body.append(tr);
    rows++;
  };
  async function load(clear, initial) {
    if (!live()) return;
    if (loading) {
      pending = true;
      return;
    }
    loading = true;
    refresh.disabled = true;
    if (clear) page = 1;
    try {
      const result =
        initial ||
        (await request(
          "?page=" +
            page +
            "&limit=10&status=" +
            status.value +
            "&user=" +
            encodeURIComponent(owner.value.trim()) +
            "&scope=" +
            encodeURIComponent(scopeFilter.value)
        ));
      if (!live()) return;
      const nextSnapshot = JSON.stringify(result);
      if (clear && snapshot === nextSnapshot && rows === result.items.length) return;
      if (clear) {
        rows = 0;
        body.replaceChildren();
        snapshot = nextSnapshot;
      }
      total = result.total;
      result.items.forEach(add);
      summary.textContent = App.t("frontend.api_management.loaded") + rows + " / " + total;
    } finally {
      loading = false;
      refresh.disabled = false;
      if (pending && live()) {
        pending = false;
        queueMicrotask(() => act(() => load(true)));
      }
    }
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    act(async () => {
      try {
        const values = {
          name: controls.name.value,
          scopes: scopeInputs.filter(input => input.checked).map(input => input.value),
          expiresAt: controls.expiresAt.value ? new Date(controls.expiresAt.value).toISOString() : null,
          rateLimit: Number(controls.rateLimit.value)
        };
        if (!editing) values.user = controls.user.value.trim() || undefined;
        const item = await request(editing ? "/" + editing : "", { method: editing ? "PATCH" : "POST", body: values });
        if (!live()) return;
        if (item.key) showSecret(item);
        reset();
        App.toast(App.t("frontend.api_management.key_saved"));
        await load(true);
      } finally {
        save.disabled = false;
      }
    });
  });
  const reload = () => act(() => load(true));
  refresh.addEventListener("click", reload);
  status.addEventListener("change", reload);
  scopeFilter.addEventListener("change", reload);
  owner.addEventListener("change", reload);
  App.socket?.on("core:api-management", reload);
  App.socket?.on("connect", reload);
  const infinite = App.infiniteTable({
    target: body,
    threshold: 0.8,
    hasMore: () => rows < total,
    loadMore: async () => {
      if (loading) return;
      const previousPage = page;
      page += 1;
      try {
        await load(false);
      } catch (error) {
        page = previousPage;
        throw error;
      }
    }
  });
  await load(true, state);
  return () => {
    disposed = true;
    secret.value = "";
    infinite.destroy();
    historyInfinite?.destroy();
    App.socket?.off("core:api-management", reload);
    App.socket?.off("connect", reload);
  };
};
