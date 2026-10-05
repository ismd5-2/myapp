"use strict";
window.renderDataTransfer = async (host, vi, has, active) => {
  const t = (vn, en) => (vi ? vn : en);
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (path = "", options) =>
    (await App.request("/api/admin/core/data-transfer" + path, options)).data;
  const catalog = await request();
  if (!active()) return () => {};
  let destroyed = false,
    busy = false,
    plan = null,
    historyLoading = false,
    historyPending = false;
  const live = () => !destroyed && active();
  const root = node("div");
  root.dataset.dataTransfer = "";
  root.append(
    node("h3", t("Nhập / Xuất dữ liệu", "Import / Export"), "fs-3 fw-bold"),
    node(
      "p",
      t(
        "Gói JSON tối đa 2 MB, 500 mục. Nhập sẽ tạo hoặc cập nhật theo khóa, không xóa mục khác. Layout chỉ vào bản nháp; xem trước và xuất bản tại Appearance.",
        "JSON packages up to 2 MB, 500 entries. Import creates or updates by key and keeps other entries. Layout goes to draft; preview and publish in Appearance."
      ),
      "text-muted"
    )
  );
  const labels = {
    configs: t("Cấu hình SEO / Analytics", "SEO / Analytics configuration"),
    roles: t("Roles tùy chỉnh", "Custom roles"),
    features: "Feature Flags",
    site: t("Thiết lập website", "Website settings"),
    layout: t("Khối layout an toàn", "Safe layout blocks")
  };
  const exportCard = node("div", "", "card border mb-5");
  const exportBody = node("div", "", "card-body");
  exportBody.append(node("h4", t("Xuất dữ liệu", "Export"), "fw-semibold mb-4"));
  const choices = node("div", "", "d-flex flex-wrap gap-5 mb-4"),
    checks = [];
  for (const resource of catalog.resources) {
    const label = node("label", "", "form-check form-check-custom form-check-solid");
    const checkbox = node("input", "", "form-check-input");
    checkbox.type = "checkbox";
    checkbox.value = resource.key;
    checkbox.checked = true;
    label.append(checkbox, node("span", labels[resource.key], "form-check-label"));
    choices.append(label);
    checks.push(checkbox);
  }
  const exportButton = node("button", t("Tải gói JSON", "Download JSON"), "btn btn-sm btn-light-primary");
  exportButton.type = "button";
  exportButton.dataset.transferExport = "";
  exportButton.disabled = !checks.length;
  exportBody.append(choices, exportButton);
  exportCard.append(exportBody);
  root.append(exportCard);
  const importCard = node("div", "", "card border mb-5"),
    importBody = node("div", "", "card-body");
  importBody.append(node("h4", t("Nhập dữ liệu", "Import"), "fw-semibold mb-4"));
  const writable = catalog.resources.filter(resource => resource.writable);
  const file = node("input", "", "form-control mb-4");
  file.type = "file";
  file.accept = ".json,application/json";
  file.id = "data-transfer-file";
  const source = node("textarea", "", "form-control font-monospace mb-4");
  source.rows = 6;
  source.id = "data-transfer-source";
  source.dataset.transferSource = "";
  source.spellcheck = false;
  const previewButton = node("button", t("Kiểm tra & xem trước", "Validate & preview"), "btn btn-sm btn-primary");
  previewButton.type = "button";
  previewButton.dataset.transferPreview = "";
  const applyButton = node("button", t("Áp dụng import", "Apply import"), "btn btn-sm btn-danger");
  applyButton.type = "button";
  applyButton.dataset.transferApply = "";
  applyButton.hidden = true;
  const actions = node("div", "", "d-flex flex-wrap gap-3");
  actions.append(previewButton, applyButton);
  const preview = node("div", "", "mt-5");
  preview.dataset.transferResult = "";
  const fileLabel = node("label", t("Chọn file JSON", "Choose JSON file"), "form-label");
  fileLabel.htmlFor = file.id;
  const sourceLabel = node("label", t("Hoặc dán nội dung gói JSON", "Or paste JSON package"), "form-label");
  sourceLabel.htmlFor = source.id;
  importBody.append(
    node(
      "p",
      t("Có thể nhập: ", "Can import: ") + writable.map(resource => labels[resource.key]).join(", "),
      "text-muted"
    ),
    fileLabel,
    file,
    sourceLabel,
    source,
    actions,
    preview
  );
  importCard.append(importBody);
  if (has("transfer.write") && writable.length) root.append(importCard);
  const historyCard = node("div", "", "card border"),
    historyBody = node("div", "", "card-body");
  const historyHead = node("div", "", "d-flex justify-content-between align-items-center mb-4");
  const refreshButton = node("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light");
  refreshButton.type = "button";
  refreshButton.dataset.transferRefresh = "";
  historyHead.append(
    node("h4", t("Preview / import của bạn", "Your previews / imports"), "fw-semibold mb-0"),
    refreshButton
  );
  const tableWrap = node("div", "", "table-responsive"),
    table = node("table", "", "table table-row-dashed gy-4 align-middle");
  const thead = node("thead"),
    header = node("tr");
  for (const label of [
    t("Thời gian", "Time"),
    t("Trạng thái", "State"),
    t("Mục", "Entries"),
    t("Đã áp dụng", "Applied"),
    "SystemTask"
  ])
    header.append(node("th", label, "text-muted fw-semibold"));
  thead.append(header);
  const tbody = node("tbody");
  table.append(thead, tbody);
  tableWrap.append(table);
  historyBody.append(historyHead, tableWrap);
  historyCard.append(historyBody);
  root.append(historyCard);
  host.replaceChildren(root);
  let previewInfinite;
  const invalidate = () => {
    previewInfinite?.destroy();
    previewInfinite = null;
    plan = null;
    applyButton.hidden = true;
    preview.replaceChildren();
  };
  source.addEventListener("input", invalidate);
  const statusText = value =>
    ({
      preview: t("Đã kiểm tra", "Validated"),
      applying: t("Đang nhập", "Importing"),
      success: t("Hoàn tất", "Completed"),
      failed: t("Đã dừng", "Stopped")
    })[value] || value;
  const run = async work => {
    if (busy || !live()) return;
    busy = true;
    [exportButton, previewButton, applyButton, file, source].forEach(el => {
      el.disabled = true;
    });
    try {
      await work();
    } catch (error) {
      if (live()) App.toast(error.message, true);
    } finally {
      busy = false;
      [exportButton, previewButton, applyButton, file, source].forEach(el => {
        el.disabled = false;
      });
      exportButton.disabled = !checks.length;
    }
  };
  file.addEventListener("change", () =>
    run(async () => {
      invalidate();
      const selected = file.files[0];
      if (!selected) return;
      if (selected.size > catalog.maxBytes) throw new Error(t("File vượt 2 MB.", "File exceeds 2 MB."));
      source.value = await selected.text();
    })
  );
  exportButton.addEventListener("click", () =>
    run(async () => {
      const selected = checks.filter(el => el.checked).map(el => el.value);
      if (!selected.length) throw new Error(t("Chọn ít nhất một loại dữ liệu.", "Select at least one resource."));
      const bundle = await request("/export", { method: "POST", body: { resources: selected } });
      if (!live()) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(bundle)], { type: "application/json" }));
      const anchor = node("a");
      anchor.href = url;
      anchor.download = "core-data-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      App.toast(t("Đã xuất gói JSON.", "JSON exported."));
    })
  );
  previewButton.addEventListener("click", () =>
    run(async () => {
      invalidate();
      previewInfinite?.destroy();
      let bundle;
      try {
        if (new Blob([source.value]).size > catalog.maxBytes) throw new Error();
        bundle = JSON.parse(source.value);
      } catch {
        throw new Error(t("JSON không hợp lệ hoặc vượt 2 MB.", "Invalid JSON or exceeds 2 MB."));
      }
      const result = await request("/preview", { method: "POST", body: bundle });
      if (!live()) return;
      if (!result.valid) {
        const list = node("ul");
        result.errors.forEach(error =>
          list.append(
            node(
              "li",
              (labels[error.resource] || error.resource) +
                " #" +
                error.row +
                ": " +
                (error.error === "protected"
                  ? t("Mục hệ thống hoặc đang trong Thùng rác.", "Built-in or trashed record.")
                  : t(
                      "Sai trường, kiểu dữ liệu, khóa trùng hoặc giá trị không hợp lệ.",
                      "Invalid fields, types, duplicate key or values."
                    ))
            )
          )
        );
        preview.append(node("h5", t("Chi tiết kiểm tra", "Validation details")), list);
        App.toast(t("Gói chưa hợp lệ; chưa có dữ liệu được nhập.", "Invalid package; no data imported."), true);
        return;
      }
      plan = result;
      const stats = result.summary;
      preview.append(
        node(
          "p",
          t("Tạo mới: ", "Create: ") +
            stats.create +
            " · " +
            t("Cập nhật: ", "Update: ") +
            stats.update +
            " · " +
            t("Giữ nguyên: ", "Unchanged: ") +
            stats.unchanged +
            " · " +
            t("Hết hạn: ", "Expires: ") +
            new Date(result.expiresAt).toLocaleString(vi ? "vi-VN" : "en-US"),
          "fw-semibold"
        )
      );
      const wrap = node("div", "", "table-responsive"),
        detailTable = node("table", "", "table table-row-dashed gy-4");
      const head = node("thead"),
        row = node("tr");
      [t("Tài nguyên / Khóa", "Resource / Key"), t("Thay đổi", "Change"), t("Trước / Sau", "Before / After")].forEach(
        label => row.append(node("th", label))
      );
      head.append(row);
      const body = node("tbody");
      detailTable.append(head, body);
      wrap.append(detailTable);
      preview.append(wrap);
      let offset = 0;
      const append = () => {
        for (const item of result.items.slice(offset, offset + 10)) {
          const tr = node("tr"),
            first = node("td"),
            last = node("td");
          first.append(node("div", labels[item.resource]), node("div", item.key, "text-muted text-break"));
          const details = node("details"),
            content = node(
              "pre",
              JSON.stringify({ before: item.before, after: item.after }, null, 2),
              "bg-light p-3 rounded text-break fs-7"
            );
          content.style.whiteSpace = "pre-wrap";
          content.style.maxWidth = "40rem";
          details.append(node("summary", t("Xem chi tiết", "Details")), content);
          last.append(details);
          tr.append(
            first,
            node(
              "td",
              {
                create: t("Tạo mới", "Create"),
                update: t("Cập nhật", "Update"),
                unchanged: t("Giữ nguyên", "Unchanged")
              }[item.action]
            ),
            last
          );
          body.append(tr);
        }
        offset += 10;
      };
      append();
      previewInfinite = App.infiniteTable({
        target: detailTable,
        hasMore: () => offset < result.items.length,
        loadMore: append
      });
      applyButton.hidden = false;
      App.toast(t("Đã kiểm tra; chưa thay đổi dữ liệu.", "Validated; no data changed."));
      await loadHistory();
    })
  );
  applyButton.addEventListener("click", () =>
    run(async () => {
      if (!plan || new Date(plan.expiresAt) <= new Date()) {
        invalidate();
        throw new Error(t("Preview hết hạn; kiểm tra lại.", "Preview expired; validate again."));
      }
      if (
        !(await App.confirm(
          t(
            "Áp dụng các thay đổi đã xem trước? Layout sẽ lưu nháp.",
            "Apply reviewed changes? Layout will be saved as draft."
          )
        ))
      )
        return;
      const id = plan.id;
      try {
        const result = await request("/" + id + "/apply", { method: "POST", body: {} });
        if (!live()) return;
        applyButton.hidden = true;
        plan = null;
        App.toast(t("Đã áp dụng ", "Applied ") + result.applied + t(" mục.", " entries."));
      } catch (error) {
        plan = null;
        applyButton.hidden = true;
        await loadHistory();
        throw error;
      }
      await loadHistory();
    })
  );
  let historyPage = 1,
    total = 0,
    displayed = 0;
  const appendHistory = items => {
    for (const item of items) {
      const tr = node("tr");
      tr.append(
        node("td", new Date(item.createdAt).toLocaleString(vi ? "vi-VN" : "en-US")),
        node("td", statusText(item.state)),
        node("td", String(item.summary.total || 0)),
        node("td", String(item.summary.applied || 0))
      );
      const task = node("td", item.taskId || "—", "text-break fs-7");
      tr.append(task);
      tbody.append(tr);
    }
    displayed += items.length;
  };
  const loadHistory = async (append = false) => {
    if (!live()) return;
    if (historyLoading) {
      historyPending = true;
      return;
    }
    historyLoading = true;
    refreshButton.disabled = true;
    try {
      const nextPage = append ? historyPage + 1 : 1;
      const result = await request("/history?page=" + nextPage + "&limit=10");
      if (!live()) return;
      if (!append) {
        tbody.replaceChildren();
        displayed = 0;
      }
      historyPage = nextPage;
      total = result.total;
      appendHistory(result.items);
    } catch (error) {
      if (live()) App.toast(error.message, true);
    } finally {
      historyLoading = false;
      refreshButton.disabled = false;
      if (historyPending && live()) {
        historyPending = false;
        loadHistory();
      }
    }
  };
  const historyInfinite = App.infiniteTable({
    target: table,
    hasMore: () => displayed < total,
    loadMore: () => loadHistory(true)
  });
  refreshButton.addEventListener("click", () => loadHistory());
  const changed = () => loadHistory();
  App.socket?.on("account:data-transfer", changed);
  App.socket?.on("connect", changed);
  await loadHistory();
  return () => {
    destroyed = true;
    previewInfinite?.destroy();
    historyInfinite.destroy();
    App.socket?.off("account:data-transfer", changed);
    App.socket?.off("connect", changed);
  };
};
