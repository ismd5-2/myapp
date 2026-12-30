"use strict";

window.renderCredentials = (host, vi, has, alive) => {
  const t = (key, vars) => App.t(`frontend.credentials.${key}`, vars);
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const icon = name => {
    const el = node("i", "", "ki-outline ki-" + name);
    el.setAttribute("aria-hidden", "true");
    return el;
  };
  const button = (title, style, name) => {
    const el = node("button", title, "btn btn-sm " + style);
    el.type = "button";
    if (name) el.prepend(icon(name));
    return el;
  };
  const request = async (path, options) => (await App.request("/api/admin/core/credentials" + path, options)).data;
  const section = node("section");
  section.dataset.credentials = "1";
  section.setAttribute("aria-label", t("secrets_credentials_center"));
  const sheet = node("link");
  sheet.rel = "stylesheet";
  const release = host.closest("[data-admin-root]")?.dataset.release || "dev";
  sheet.href = "/api/admin/assets/css/credentials.css?v=" + encodeURIComponent(release);
  host.replaceChildren(sheet, section);

  let destroyed = false,
    scope = "",
    selected = null,
    busy = false,
    dirty = false,
    searchTimer,
    refreshTimer;
  const live = () => !destroyed && section.isConnected && alive();
  const writer = has("secrets.write");
  const label = item => t("labels." + item.id.replaceAll(".", "_"));
  const storageLabels = {
    missing: "not_set",
    encrypted: "encrypted",
    legacy: "legacy_plaintext",
    environment: "environment"
  };
  const checkLabels = {
    unverified: "unchecked",
    stale: "check_again",
    valid: "valid",
    invalid: "invalid_unavailable",
    managed: "managed_elsewhere"
  };
  const heading = node("div", "", "admin-view-heading credential-heading");
  const keyStatus = node("div", App.t("common.loading"), "credential-security");
  keyStatus.setAttribute("role", "status");
  const keyring = button(t("keys"), "btn-light-primary", "key");
  keyring.dataset.credentialsKeys = "1";
  const refresh = button(App.t("login_security.refresh"), "btn-light", "arrows-circle");
  refresh.dataset.credentialsRefresh = "1";
  heading.append(keyStatus);
  if (!writer) heading.append(node("span", t("read_only"), "badge badge-light"));
  heading.append(keyring, refresh);

  const summary = node("div", "", "credential-summary");
  summary.setAttribute("role", "group");
  summary.setAttribute("aria-label", t("quick_filters"));
  const metrics = [];
  for (const [key, title, glyph] of [
    ["configured", "configured", "shield-tick"],
    ["missing", "not_set", "key-square"],
    ["legacy", "legacy_plaintext", "shield-cross"],
    ["needsCheck", "needs_check", "shield-search"]
  ]) {
    const metric = node("button", "", "credential-metric");
    metric.type = "button";
    metric.dataset.credentialsScope = key;
    metric.title = t("scope_" + key);
    metric.setAttribute("aria-pressed", "false");
    const count = node("strong", "—");
    metric.append(icon(glyph), count, node("span", t(title)));
    metric.addEventListener("click", () => {
      scope = scope === key ? "" : key;
      applyFilters();
    });
    metrics.push({ metric, key, count });
    summary.append(metric);
  }

  const toolbar = node("div", "", "credential-filters");
  const searchBox = node("div", "", "credential-search");
  const search = node("input", "", "form-control form-control-sm");
  search.type = "search";
  search.maxLength = 100;
  search.autocomplete = "off";
  search.placeholder = t("find_provider_module");
  search.setAttribute("aria-label", t("search_label"));
  search.dataset.credentialsSearch = "1";
  searchBox.append(icon("magnifier"), search);
  toolbar.append(searchBox);
  function select(key, all, choices = {}) {
    const container = node("div");
    const control = node("select", "", "form-select form-select-sm");
    control.id = "credentials-" + key;
    control.setAttribute("data-credentials-" + key, "1");
    control.dataset.uiSelect = key === "provider" ? "search" : "plain";
    const caption = node("label", t(key), "visually-hidden");
    caption.htmlFor = control.id;
    control.add(new Option(t(all), ""));
    for (const [value, text] of Object.entries(choices)) control.add(new Option(t(text), value));
    control.addEventListener("change", applyFilters);
    container.append(caption, control);
    toolbar.append(container);
    return control;
  }
  const provider = select("provider", "all_providers");
  const storage = select("storage", "all_storage", storageLabels);
  const validation = select("validation", "all_checks", checkLabels);
  const reset = button(t("clear_filters"), "btn-link", "cross-circle");
  reset.dataset.credentialsReset = "1";
  reset.onclick = () => {
    scope = search.value = provider.value = storage.value = validation.value = "";
    applyFilters();
    search.focus();
  };
  const filterInfo = node("div", "", "credential-filter-info");
  filterInfo.hidden = true;
  const description = node("span");
  filterInfo.append(description, reset);

  const wrap = node("div", "", "table-responsive");
  const table = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
  table.dataset.credentialsTable = "1";
  table.setAttribute("aria-label", t("secrets_credentials_center"));
  const headers = table.createTHead().insertRow();
  const columns = [
    t("provider_module"),
    t("credential"),
    t("storage"),
    t("validation"),
    App.t("login_security.actions")
  ];
  for (const text of columns) {
    const th = node("th", text);
    th.scope = "col";
    headers.append(th);
  }
  const body = table.createTBody();
  wrap.append(table);

  const form = node("form");
  form.hidden = true;
  form.dataset.credentialsForm = "1";
  const context = node("div", "", "mb-4");
  const field = node("label", t("new_credential"), "form-label required");
  field.htmlFor = "credential-new-value";
  const value = node("input", "", "form-control");
  value.id = field.htmlFor;
  value.type = "password";
  value.autocomplete = "new-password";
  value.required = true;
  value.maxLength = 1000;
  value.dataset.credentialValue = "1";
  const hint = node("div", "", "form-text mt-2");
  hint.id = "credential-hint";
  value.setAttribute("aria-describedby", hint.id);
  const save = button(App.t("admin.save"), "btn-primary");
  save.type = "submit";
  save.dataset.credentialSave = "1";
  const cancel = button(App.t("common.cancel"), "btn-light");
  cancel.dataset.credentialCancel = "1";
  const buttons = node("div", "", "d-flex justify-content-end gap-3 mt-5");
  buttons.append(cancel, save);
  form.append(context, field, value, hint, buttons);
  section.append(heading, summary, toolbar, filterInfo, form, wrap);

  function closeForm() {
    selected = null;
    value.value = "";
    form.hidden = true;
    App.editors.close(form);
  }
  cancel.onclick = closeForm;
  function edit(item) {
    if (!live() || busy) return;
    selected = item;
    value.value = "";
    context.replaceChildren(
      node("div", item.provider + " · " + label(item), "fw-semibold fs-5"),
      node("div", item.id, "text-muted font-monospace fs-7 text-break mt-1")
    );
    if (item.storage === "environment") context.append(node("div", t("override"), "text-warning fw-semibold mt-3"));
    hint.textContent = t(item.id === "smtp_password" ? "password_hint" : "token_hint");
    form.hidden = false;
    App.editors.open(form, {
      record: true,
      title: t(item.configured ? "update_replace_2" : "add"),
      onClose: closeForm
    });
    value.focus();
  }

  async function act(item, action) {
    if (!live() || busy) return;
    const saving = action === "save";
    let message = "confirm_protect";
    if (saving)
      message =
        item.storage === "environment" ? "confirm_override" : item.configured ? "confirm_replace" : "confirm_add";
    if (action === "validate") message = item.validationMode === "local" ? "confirm_local" : "confirm_provider";
    busy = true;
    save.disabled = true;
    try {
      if (!(await App.confirm(t(message, { provider: item.provider, label: label(item) }))) || !live()) return;
      if (saving && (selected !== item || !form.reportValidity())) return;
      const path = "/" + encodeURIComponent(item.id);
      if (saving) value.readOnly = true;
      else section.setAttribute("aria-busy", "true");
      const result = saving
        ? await request(path, { method: "PATCH", body: { value: value.value, version: item.version } })
        : await request(path + "/" + action, { method: "POST", body: { version: item.version } });
      if (!live()) return;
      if (saving) closeForm();
      const outcome =
        action === "validate" ? checkLabels[result.status] : saving ? "credential_updated" : "credential_encrypted";
      App.toast(item.provider + " · " + t(outcome), result.status === "invalid");
      dirty = true;
    } catch (error) {
      if (!live()) return;
      if (error.status === 409) {
        if (saving) closeForm();
        dirty = true;
      }
      App.toast(error.message, true);
    } finally {
      section.removeAttribute("aria-busy");
      if (saving) {
        value.readOnly = false;
        value.value = "";
      }
      busy = false;
      save.disabled = false;
      if (dirty && live()) scheduleRefresh();
    }
  }
  form.onsubmit = event => {
    event.preventDefault();
    if (selected && form.reportValidity()) void act(selected, "save");
  };

  function actionsFor(item) {
    const actions = node("td", "", "credential-actions");
    const options = [];
    if (writer && item.editable)
      options.push({ label: t(item.configured ? "update_replace_2" : "add"), action: () => edit(item) });
    if (writer && item.canValidate) options.push({ label: t("validate"), action: () => act(item, "validate") });
    if (writer && item.canProtect)
      options.push({ label: t("encrypt_legacy_value"), action: () => act(item, "protect") });
    if (!options.length) actions.append(node("span", t("read_only"), "text-muted fs-7"));
    else {
      const title = item.provider + " · " + label(item);
      if (options.length === 1) {
        const single = button(options[0].label, "btn-light-primary", item.editable ? "plus" : "shield-search");
        single.setAttribute("aria-label", options[0].label + " · " + title);
        single.onclick = options[0].action;
        actions.append(single);
      } else {
        const menu = App.actionMenu(options, { label: App.t("login_security.actions"), fixed: true });
        menu.querySelector("button").setAttribute("aria-label", App.t("login_security.actions") + " · " + title);
        actions.append(menu);
      }
    }
    return actions;
  }

  const glyphs = {
    languages: "message-text",
    seo: "graph-up",
    storage: "cloud",
    auth: "security-user",
    integrations: "code",
    email: "sms",
    security: "shield",
    backups: "archive",
    realtime: "notification",
    runtime: "setting-2",
    notifications: "notification",
    webhooks: "code"
  };
  function stamp(target, date, title) {
    const time = node("time", App.formatDateTime(date, vi ? "vi-VN" : "en-US"), "credential-time");
    time.dateTime = date;
    time.prepend(node("span", title + " ", "visually-hidden"));
    time.title = title;
    target.append(time);
  }
  function appendRow(item, target) {
    const row = node("tr");
    row.dataset.credentialId = item.id;
    const group = node("td");
    const service = node("div", "", "credential-service");
    const name = node("div", item.provider, "fw-semibold");
    name.append(node("div", t("modules." + item.module), "text-muted fs-7 fw-normal"));
    service.append(icon(glyphs[item.module] || "key"), name);
    group.append(service);
    const credential = node("td");
    credential.title = item.id;
    credential.append(node("div", label(item)), node("div", item.mask, "credential-mask"));
    const store = node("td");
    const badge = node("span", t(storageLabels[item.storage]), "credential-badge");
    badge.dataset.storage = item.storage;
    store.append(badge);
    if (item.updatedAt) stamp(store, item.updatedAt, App.t("addons.public_share_updated"));
    const check = node("td");
    const status = item.validation.status;
    const result = node("div", t(checkLabels[status]), "credential-check");
    result.dataset.status = status;
    check.append(
      result,
      node("div", t(item.validationMode === "managed" ? "module_server" : item.validationMode), "text-muted fs-7")
    );
    if (item.validation.checkedAt) stamp(check, item.validation.checkedAt, t("last_check"));
    row.append(group, credential, store, check, actionsFor(item));
    Array.from(row.cells).forEach((cell, index) => (cell.dataset.label = columns[index]));
    target.append(row);
  }

  const pager = App.ui.dataTable({
    tableId: "admin.credentials",
    target: body,
    mode: "page",
    emptyLabel: App.escapeHtml(t("empty")),
    isActive: live,
    fetchPage: async ({ page, limit, query, signal }) => {
      const params = new URLSearchParams({ page, limit, ...query });
      return request("?" + params, { signal });
    },
    append: (items, { result, target }) => {
      if (provider.options.length === 1) for (const name of result.providers) provider.add(new Option(name, name));
      for (const { key, count } of metrics) {
        count.textContent = result.summary[key];
        if (key === "configured") count.append(node("small", " / " + result.summary.total));
      }
      const ready = result.encryptionReady;
      keyStatus.classList.toggle("is-unavailable", !ready);
      keyStatus.replaceChildren(
        icon(ready ? "shield-tick" : "shield-cross"),
        node("span", t(ready ? "ready" : "not_ready"))
      );
      for (const item of items) appendRow(item, target);
    },
    onError: error => {
      if (live() && error?.name !== "AbortError") {
        keyStatus.textContent = App.t("table_controls.load_error");
        App.toast(error.message, true);
      }
    }
  });

  function applyFilters() {
    clearTimeout(searchTimer);
    if (!live()) return;
    const query = {
      search: search.value.trim(),
      provider: provider.value,
      storage: storage.value,
      validation: validation.value,
      scope
    };
    for (const { key, metric } of metrics) metric.setAttribute("aria-pressed", String(scope === key));
    filterInfo.hidden = !Object.values(query).some(Boolean);
    description.textContent = t(scope ? "scope_" + scope : "filtered");
    const prior = pager.getQuery();
    if (Object.keys(query).some(key => query[key] !== (prior[key] || ""))) {
      clearTimeout(refreshTimer);
      dirty = false;
      void pager.reload(query);
    }
  }
  search.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyFilters, 300);
  };
  search.onchange = applyFilters;
  search.onkeydown = event => {
    if (event.key === "Enter") {
      event.preventDefault();
      applyFilters();
    }
  };
  function scheduleRefresh() {
    if (!live()) return;
    dirty = true;
    if (busy) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (!live() || busy) return;
      dirty = false;
      void pager.refresh();
    }, 100);
  }
  refresh.onclick = scheduleRefresh;
  const visibility = () => {
    if (!document.hidden) scheduleRefresh();
  };
  App.socket?.on("admin:credentials", scheduleRefresh);
  App.socket?.on("connect", scheduleRefresh);
  document.addEventListener("visibilitychange", visibility);
  const keyringCleanup = window.renderKeyringCenter(section, { has, alive: live });
  keyring.onclick = () => {
    const center = section.querySelector("[data-keyring-center]");
    center.tabIndex = -1;
    center.focus({ preventScroll: true });
    center.scrollIntoView({ block: "start" });
  };
  return () => {
    destroyed = true;
    clearTimeout(searchTimer);
    clearTimeout(refreshTimer);
    closeForm();
    pager.destroy();
    keyringCleanup();
    App.socket?.off("admin:credentials", scheduleRefresh);
    App.socket?.off("connect", scheduleRefresh);
    document.removeEventListener("visibilitychange", visibility);
  };
};
