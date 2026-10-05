"use strict";

window.renderCredentials = async (host, vi, has, alive) => {
  const t = (vn, en) => (vi ? vn : en);
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (path = "", options) => (await App.request("/api/admin/core/credentials" + path, options)).data;
  let destroyed = false,
    loading = false,
    pending = false,
    page = 0,
    displayed = 0,
    total = 0;
  let selected = null;
  const live = () => !destroyed && host.isConnected && alive();
  const section = node("section");
  section.dataset.credentials = "1";
  section.append(node("h3", t("Secrets / Credentials Center", "Secrets / Credentials Center"), "fs-3 mb-3"));
  section.append(
    node(
      "p",
      t(
        "Giá trị luôn được che. Cập nhật bằng credential mới do nhà cung cấp cấp. Kiểm tra cục bộ chỉ xác nhận định dạng và khả năng đọc; kiểm tra nhà cung cấp xác nhận quyền truy cập. Khóa môi trường và khóa do module quản lý dùng quy trình riêng.",
        "Values remain masked. Supply a new credential issued by the provider. Local checks verify format and readability; provider checks verify access. Environment and module-managed keys use their own lifecycle."
      ),
      "text-muted fs-7 mb-5"
    )
  );
  const toolbar = node("div", "", "d-flex flex-wrap gap-3 mb-5");
  const search = node("input", "", "form-control form-control-sm w-auto");
  search.type = "search";
  search.placeholder = t("Tìm provider / module", "Find provider / module");
  search.setAttribute("aria-label", search.placeholder);
  search.dataset.credentialsSearch = "1";
  const provider = node("select", "", "form-select form-select-sm w-auto");
  provider.setAttribute("aria-label", t("Nhà cung cấp", "Provider"));
  provider.dataset.credentialsProvider = "1";
  const refresh = node("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  refresh.dataset.credentialsRefresh = "1";
  toolbar.append(search, provider, refresh);
  const keyStatus = node("div", "", "text-muted fs-7 mb-5");
  const form = node("form", "", "border border-gray-200 rounded p-5 mb-5");
  form.hidden = true;
  form.dataset.credentialsForm = "1";
  const formTitle = node("h4", "", "fs-5 mb-4");
  const label = node("label", t("Credential mới", "New credential"), "form-label");
  label.htmlFor = "credential-new-value";
  const value = node("input", "", "form-control mb-4");
  value.id = "credential-new-value";
  value.type = "password";
  value.autocomplete = "new-password";
  value.required = true;
  value.maxLength = 1000;
  value.dataset.credentialValue = "1";
  const save = node("button", t("Lưu", "Save"), "btn btn-sm btn-primary");
  save.type = "submit";
  save.dataset.credentialSave = "1";
  const cancel = node("button", t("Hủy", "Cancel"), "btn btn-sm btn-light");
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
    t("Provider / module", "Provider / module"),
    t("Credential", "Credential"),
    t("Lưu trữ", "Storage"),
    t("Cập nhật", "Updated"),
    t("Kiểm tra", "Validation"),
    t("Thao tác", "Actions")
  ].forEach(text => headers.append(node("th", text)));
  head.append(headers);
  const body = node("tbody");
  table.append(head, body);
  wrap.append(table);
  section.append(toolbar, keyStatus, form, wrap);
  host.replaceChildren(section);
  const fmt = date => (date ? new Date(date).toLocaleString(vi ? "vi-VN" : "en-US") : "—");
  const storageText = status =>
    ({
      missing: t("Chưa có", "Not set"),
      encrypted: t("Đã mã hóa", "Encrypted"),
      legacy: t("Chưa mã hóa", "Legacy plaintext"),
      environment: t("Môi trường", "Environment")
    })[status] || status;
  const statusText = status =>
    ({
      unverified: t("Chưa kiểm tra", "Unchecked"),
      stale: t("Cần kiểm tra lại", "Check again"),
      valid: t("Hợp lệ", "Valid"),
      invalid: t("Không hợp lệ / chưa kết nối", "Invalid / unavailable"),
      managed: t("Quản lý riêng", "Managed elsewhere")
    })[status] || status;
  const closeForm = () => {
    value.value = "";
    selected = null;
    form.hidden = true;
  };
  cancel.addEventListener("click", closeForm);
  const edit = item => {
    if (!live()) return;
    selected = item;
    value.value = "";
    formTitle.textContent = t("Cập nhật / thay khóa: ", "Update / replace: ") + item.provider + " — " + item.label;
    form.hidden = false;
    value.focus();
  };
  const act = async (item, action) => {
    const message =
      action === "protect"
        ? t(
            "Mã hóa credential hiện có? Giá trị sử dụng được giữ nguyên.",
            "Encrypt the existing credential? Its usable value stays the same."
          )
        : t(
            "Kiểm tra credential đã lưu? Kiểm tra nhà cung cấp sẽ gọi dịch vụ tương ứng.",
            "Validate the saved credential? Provider validation contacts the corresponding service."
          );
    if (!(await App.confirm(message)) || !live()) return;
    try {
      const result = await request("/" + encodeURIComponent(item.id) + "/" + action, {
        method: "POST",
        body: { version: item.version }
      });
      if (!live()) return;
      if (action === "protect") App.toast(t("Đã mã hóa credential.", "Credential encrypted."));
      else App.toast(statusText(result.status), result.status === "invalid");
      await load();
    } catch (error) {
      if (live()) App.toast(error.message, true);
    }
  };
  const append = items => {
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
            ? t("Nhà cung cấp", "Provider")
            : item.validationMode === "local"
              ? t("Cục bộ", "Local")
              : t("Theo module / máy chủ", "Module / server"),
          "text-muted fs-8"
        ),
        node("div", fmt(item.validation.checkedAt), "text-muted fs-8")
      );
      const actions = node("td");
      if (has("secrets.write") && item.editable) {
        const options = [{ label: t("Cập nhật / thay khóa", "Update / replace"), action: () => edit(item) }];
        if (item.configured) options.push({ label: t("Kiểm tra", "Validate"), action: () => act(item, "validate") });
        if (item.canProtect)
          options.push({ label: t("Mã hóa bản ghi cũ", "Encrypt legacy value"), action: () => act(item, "protect") });
        actions.append(App.actionMenu(options, { label: t("Thao tác", "Actions") }));
      } else actions.append(node("span", t("Chỉ xem", "Read only"), "text-muted fs-7"));
      row.append(group, credential, storage, node("td", fmt(item.updatedAt), "fs-7"), validation, actions);
      body.append(row);
    }
    displayed += items.length;
  };
  async function load(more = false) {
    if (!live()) return;
    if (loading) {
      pending = true;
      return;
    }
    loading = true;
    refresh.disabled = true;
    try {
      const nextPage = more ? page + 1 : 1;
      const query = new URLSearchParams({ page: nextPage, search: search.value.trim(), provider: provider.value });
      const result = await request("?" + query);
      if (!live()) return;
      if (!more) {
        body.replaceChildren();
        displayed = 0;
      }
      page = nextPage;
      total = result.total;
      const prior = provider.value;
      provider.replaceChildren(node("option", t("Tất cả provider", "All providers")));
      provider.firstChild.value = "";
      for (const name of result.providers) {
        const option = node("option", name);
        option.value = name;
        provider.append(option);
      }
      provider.value = prior;
      keyStatus.textContent = result.encryptionReady
        ? t(
            "Mã hóa AES-256-GCM sẵn sàng. Khóa môi trường không có lịch sử thời gian cập nhật trong ứng dụng.",
            "AES-256-GCM encryption ready. Environment key update times are not tracked by the app."
          )
        : t(
            "Cần khóa mã hóa hợp lệ để cập nhật credential. Kiểm tra cấu hình máy chủ.",
            "A valid encryption key is required to update credentials. Check server configuration."
          );
      append(result.items);
    } catch (error) {
      if (live()) App.toast(error.message, true);
    } finally {
      loading = false;
      refresh.disabled = false;
      if (pending && live()) {
        pending = false;
        load();
      }
    }
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!selected || !form.reportValidity() || save.disabled) return;
    const item = selected;
    save.disabled = true;
    try {
      if (
        !(await App.confirm(
          t("Thay credential đang dùng bằng giá trị mới?", "Replace the current credential with the new value?")
        )) ||
        !live()
      )
        return;
      await request("/" + encodeURIComponent(item.id), {
        method: "PATCH",
        body: { value: value.value, version: item.version }
      });
      if (!live()) return;
      closeForm();
      App.toast(t("Đã cập nhật credential.", "Credential updated."));
      await load();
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
  const infinite = App.infiniteTable({ target: table, hasMore: () => displayed < total, loadMore: () => load(true) });
  App.socket?.on("admin:credentials", changed);
  App.socket?.on("connect", changed);
  document.addEventListener("visibilitychange", visibility);
  const dispose = () => {
    destroyed = true;
    closeForm();
    infinite.destroy();
    App.socket?.off("admin:credentials", changed);
    App.socket?.off("connect", changed);
    document.removeEventListener("visibilitychange", visibility);
  };
  await load();
  if (!live()) dispose();
  return dispose;
};
