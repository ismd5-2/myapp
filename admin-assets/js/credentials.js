"use strict";

window.renderCredentials = async (host, vi, has, alive) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (path = "", options) => (await App.request("/api/admin/core/credentials" + path, options)).data;
  let destroyed = false,
    pager = null,
    selected = null,
    keyringCleanup = null;
  const live = () => !destroyed && host.isConnected && alive();
  const section = node("section");
  section.dataset.credentials = "1";
  section.append(node("h3", App.t("frontend.credentials.secrets_credentials_center"), "fs-3 mb-3"));
  section.append(
    node(
      "p",
      App.t("frontend.credentials.values_remain_masked_supply_a_new_credential_issued_by_the_provid"),
      "text-muted fs-7 mb-5"
    )
  );
  const toolbar = node("div", "", "d-flex flex-wrap gap-3 mb-5");
  const search = node("input", "", "form-control form-control-sm w-auto");
  search.type = "search";
  search.placeholder = App.t("frontend.credentials.find_provider_module");
  search.setAttribute("aria-label", search.placeholder);
  search.dataset.credentialsSearch = "1";
  const provider = node("select", "", "form-select form-select-sm w-auto");
  provider.setAttribute("aria-label", App.t("frontend.credentials.provider"));
  provider.dataset.credentialsProvider = "1";
  const refresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  refresh.dataset.credentialsRefresh = "1";
  toolbar.append(search, provider, refresh);
  const keyStatus = node("div", "", "text-muted fs-7 mb-5");
  const form = node("form", "", "border border-gray-200 rounded p-5 mb-5");
  form.hidden = true;
  form.dataset.credentialsForm = "1";
  const formTitle = node("h4", "", "fs-5 mb-4");
  const label = node("label", App.t("frontend.credentials.new_credential"), "form-label");
  label.htmlFor = "credential-new-value";
  const value = node("input", "", "form-control mb-4");
  value.id = "credential-new-value";
  value.type = "password";
  value.autocomplete = "new-password";
  value.required = true;
  value.maxLength = 1000;
  value.dataset.credentialValue = "1";
  const save = node("button", App.t("admin.save"), "btn btn-sm btn-primary");
  save.type = "submit";
  save.dataset.credentialSave = "1";
  const cancel = node("button", App.t("common.cancel"), "btn btn-sm btn-light");
  cancel.type = "button";
  cancel.dataset.credentialCancel = "1";
  const buttons = node("div", "", "d-flex gap-2");
  buttons.append(save, cancel);
  form.append(formTitle, label, value, buttons);
  const wrap = node("div", "", "table-responsive");
  const table = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
  table.dataset.credentialsTable = "1";
  const head = node("thead");
  const headers = node("tr", "", "text-muted fw-semibold fs-7");
  [
    App.t("frontend.credentials.provider_module"),
    App.t("frontend.credentials.credential"),
    App.t("frontend.core_platform.storage"),
    App.t("addons.public_share_updated"),
    App.t("frontend.credentials.validation"),
    App.t("login_security.actions")
  ].forEach(text => headers.append(node("th", text)));
  head.append(headers);
  const body = node("tbody");
  table.append(head, body);
  wrap.append(table);
  section.append(toolbar, keyStatus, form, wrap);
  host.replaceChildren(section);
  const fmt = date => (date ? App.formatDateTime(date, vi ? "vi-VN" : "en-US") : "—");
  const storageText = status =>
    ({
      missing: App.t("frontend.credentials.not_set"),
      encrypted: App.t("frontend.credentials.encrypted"),
      legacy: App.t("frontend.credentials.legacy_plaintext"),
      environment: App.t("frontend.credentials.environment")
    })[status] || status;
  const statusText = status =>
    ({
      unverified: App.t("frontend.credentials.unchecked"),
      stale: App.t("frontend.credentials.check_again"),
      valid: App.t("frontend.credentials.valid"),
      invalid: App.t("frontend.credentials.invalid_unavailable"),
      managed: App.t("frontend.credentials.managed_elsewhere")
    })[status] || status;
  const closeForm = () => {
    App.editors.close(form);
    value.value = "";
    selected = null;
    form.hidden = true;
  };
  cancel.addEventListener("click", closeForm);
  const edit = item => {
    if (!live()) return;
    selected = item;
    value.value = "";
    formTitle.textContent = App.t("frontend.credentials.update_replace") + item.provider + " — " + item.label;
    form.hidden = false;
    App.editors.open(form, { record: true, title: formTitle.textContent, onClose: closeForm });
    value.focus();
  };
  const act = async (item, action) => {
    const message =
      action === "protect"
        ? App.t("frontend.credentials.encrypt_the_existing_credential_its_usable_value_stays_the_same")
        : App.t("frontend.credentials.validate_the_saved_credential_provider_validation_contacts_the_co");
    if (!(await App.confirm(message)) || !live()) return;
    try {
      const result = await request("/" + encodeURIComponent(item.id) + "/" + action, {
        method: "POST",
        body: { version: item.version }
      });
      if (!live()) return;
      if (action === "protect") App.toast(App.t("frontend.credentials.credential_encrypted"));
      else App.toast(statusText(result.status), result.status === "invalid");
      await pager.reload({ search: search.value.trim(), provider: provider.value });
    } catch (error) {
      if (live()) App.toast(error.message, true);
    }
  };
  const append = (items, target) => {
    for (const item of items) {
      const row = node("tr");
      row.dataset.credentialId = item.id;
      const group = node("td");
      group.append(node("div", item.provider, "fw-semibold"), node("div", item.module, "text-muted fs-7"));
      const credential = node("td");
      credential.append(node("div", item.label, "fw-semibold"), node("div", item.mask, "text-muted fs-7"));
      const storage = node("td");
      storage.append(
        node(
          "span",
          storageText(item.storage),
          "badge badge-light-" + (item.storage === "legacy" ? "warning" : "secondary")
        )
      );
      const validation = node("td");
      validation.append(
        node("div", statusText(item.validation.status), "fs-7"),
        node(
          "div",
          item.validationMode === "provider"
            ? App.t("frontend.credentials.provider")
            : item.validationMode === "local"
              ? App.t("frontend.credentials.local")
              : App.t("frontend.credentials.module_server"),
          "text-muted fs-8"
        ),
        node("div", fmt(item.validation.checkedAt), "text-muted fs-8")
      );
      const actions = node("td");
      if (has("secrets.write") && item.editable) {
        const options = [{ label: App.t("frontend.credentials.update_replace_2"), action: () => edit(item) }];
        if (item.configured)
          options.push({ label: App.t("frontend.credentials.validate"), action: () => act(item, "validate") });
        if (item.canProtect)
          options.push({
            label: App.t("frontend.credentials.encrypt_legacy_value"),
            action: () => act(item, "protect")
          });
        actions.append(App.actionMenu(options, { label: App.t("login_security.actions") }));
      } else actions.append(node("span", App.t("frontend.credentials.read_only"), "text-muted fs-7"));
      row.append(group, credential, storage, node("td", fmt(item.updatedAt), "fs-7"), validation, actions);
      target.append(row);
    }
  };
  pager = App.ui.dataTable({
    tableId: "admin.credentials",
    target: body,
    mode: "page",
    isActive: live,
    fetchPage: async ({ page, limit, query, signal }) => {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
        search: query.search || "",
        provider: query.provider || ""
      });
      return request("?" + params, { signal });
    },
    append: (items, { result, target }) => {
      const prior = provider.value;
      provider.replaceChildren(node("option", App.t("frontend.credentials.all_providers")));
      provider.firstChild.value = "";
      for (const name of result.providers) {
        const option = node("option", name);
        option.value = name;
        provider.append(option);
      }
      provider.value = prior;
      keyStatus.textContent = result.encryptionReady
        ? App.t("frontend.credentials.aes_256_gcm_encryption_ready_environment_key_update_times_are_not")
        : App.t("frontend.credentials.a_valid_encryption_key_is_required_to_update_credentials_check_se");
      append(items, target);
    },
    onError: error => {
      if (live() && error?.name !== "AbortError") App.toast(error.message, true);
    }
  });
  const load = () => pager.reload({ search: search.value.trim(), provider: provider.value });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!selected || !form.reportValidity() || save.disabled) return;
    const item = selected;
    save.disabled = true;
    try {
      if (
        !(await App.confirm(App.t("frontend.credentials.replace_the_current_credential_with_the_new_value"))) ||
        !live()
      )
        return;
      await request("/" + encodeURIComponent(item.id), {
        method: "PATCH",
        body: { value: value.value, version: item.version }
      });
      if (!live()) return;
      closeForm();
      App.toast(App.t("frontend.credentials.credential_updated"));
      await pager.reload({ search: search.value.trim(), provider: provider.value });
    } catch (error) {
      if (live()) App.toast(error.message, true);
    } finally {
      value.value = "";
      save.disabled = false;
    }
  });
  const changed = () => load();
  search.addEventListener("change", changed);
  provider.addEventListener("change", changed);
  refresh.addEventListener("click", changed);
  const visibility = () => {
    if (!document.hidden) changed();
  };
  App.socket?.on("admin:credentials", changed);
  App.socket?.on("connect", changed);
  document.addEventListener("visibilitychange", visibility);
  const dispose = () => {
    destroyed = true;
    closeForm();
    pager?.destroy();
    keyringCleanup?.();
    App.socket?.off("admin:credentials", changed);
    App.socket?.off("connect", changed);
    document.removeEventListener("visibilitychange", visibility);
  };
  await pager.ready;
  if (live() && window.renderKeyringCenter)
    keyringCleanup = await window.renderKeyringCenter(section, { has, alive: live });
  if (!live()) dispose();
  return dispose;
};
