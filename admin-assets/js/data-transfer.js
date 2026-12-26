"use strict";
window.renderDataTransfer = async (host, vi, has, active) => {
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
    plan = null;
  const live = () => !destroyed && active();
  const root = node("div");
  root.dataset.dataTransfer = "";
  root.append(
    node("h3", App.t("frontend.core_platform.import_export"), "fs-3 fw-bold"),
    node(
      "p",
      App.t(
        App.adminEditorUnlimited
          ? "frontend.data_transfer.admin_json_packages"
          : "frontend.data_transfer.json_packages_up_to_2_mb_500_entries_import_creates_or_updates_by"
      ),
      "text-muted"
    )
  );
  const labels = {
    configs: App.t("frontend.data_transfer.seo_analytics_configuration"),
    roles: App.t("frontend.data_transfer.custom_roles"),
    features: App.t("frontend.data_transfer.feature_flags"),
    site: App.t("frontend.admin.website_settings"),
    layout: App.t("frontend.data_transfer.safe_layout_blocks")
  };
  const exportCard = node("div", "", "card border mb-5");
  const exportBody = node("div", "", "card-body");
  exportBody.append(node("h4", App.t("frontend.data_transfer.export"), "fw-semibold mb-4"));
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
  const exportButton = node("button", App.t("frontend.data_transfer.download_json"), "btn btn-sm btn-light-primary");
  exportButton.type = "button";
  exportButton.dataset.transferExport = "";
  exportButton.disabled = !checks.length;
  exportBody.append(choices, exportButton);
  exportCard.append(exportBody);
  root.append(exportCard);
  const importCard = node("div", "", "card border mb-5"),
    importBody = node("div", "", "card-body");
  importBody.append(node("h4", App.t("frontend.data_transfer.import"), "fw-semibold mb-4"));
  const writable = catalog.resources.filter(resource => resource.writable);
  const formats = node("select", "", "form-select mb-3 mw-350px");
  formats.id = "data-transfer-format";
  const formatLabel = node("label", App.t("frontend.data_transfer.import_format"), "form-label");
  formatLabel.htmlFor = formats.id;
  for (const [value, label] of [
    ["json", "JSON"],
    ["csv", App.t("frontend.data_transfer.feature_csv")]
  ]) {
    if (value === "csv" && !writable.some(resource => resource.key === "features")) continue;
    const option = node("option", label);
    option.value = value;
    formats.append(option);
  }
  const csvGuide = node("p", App.t("frontend.data_transfer.csv_guide"), "text-muted mb-3");
  csvGuide.hidden = true;
  const file = node("input", "", "form-control mb-4");
  file.type = "file";
  file.accept = ".json,application/json";
  file.id = "data-transfer-file";
  const uploadBox = node("div", "", "mb-4");
  uploadBox.append(file);
  const source = node("textarea", "", "form-control font-monospace mb-4");
  source.rows = 6;
  source.id = "data-transfer-source";
  source.dataset.transferSource = "";
  source.spellcheck = false;
  const previewButton = node("button", App.t("frontend.data_transfer.validate_preview"), "btn btn-sm btn-primary");
  previewButton.type = "button";
  previewButton.dataset.transferPreview = "";
  const applyButton = node("button", App.t("frontend.data_transfer.apply_import"), "btn btn-sm btn-danger");
  applyButton.type = "button";
  applyButton.dataset.transferApply = "";
  applyButton.hidden = true;
  const actions = node("div", "", "d-flex flex-wrap gap-3");
  actions.append(previewButton, applyButton);
  const preview = node("div", "", "mt-5");
  preview.dataset.transferResult = "";
  const fileLabel = node("label", App.t("frontend.data_transfer.choose_json_file"), "form-label");
  fileLabel.htmlFor = file.id;
  const sourceLabel = node("label", App.t("frontend.data_transfer.or_paste_json_package"), "form-label");
  sourceLabel.htmlFor = source.id;
  importBody.append(
    node(
      "p",
      App.t("frontend.data_transfer.can_import") + writable.map(resource => labels[resource.key]).join(", "),
      "text-muted"
    ),
    formatLabel,
    formats,
    csvGuide,
    fileLabel,
    uploadBox,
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
  const refreshButton = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light");
  refreshButton.type = "button";
  refreshButton.dataset.transferRefresh = "";
  historyHead.append(
    node("h4", App.t("frontend.data_transfer.your_previews_imports"), "fw-semibold mb-0"),
    refreshButton
  );
  const tableWrap = node("div", "", "table-responsive"),
    table = node("table", "", "table table-row-dashed gy-4 align-middle");
  const thead = node("thead"),
    header = node("tr");
  for (const label of [
    App.t("login_security.time"),
    App.t("frontend.data_transfer.state"),
    App.t("frontend.data_transfer.entries"),
    App.t("frontend.data_transfer.applied"),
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
  formats.addEventListener("change", () => {
    const csv = formats.value === "csv";
    csvGuide.hidden = !csv;
    file.accept = csv ? ".csv,text/csv" : ".json,application/json";
    fileLabel.textContent = App.t(
      csv ? "frontend.data_transfer.choose_csv" : "frontend.data_transfer.choose_json_file"
    );
    sourceLabel.textContent = App.t(
      csv ? "frontend.data_transfer.paste_csv" : "frontend.data_transfer.or_paste_json_package"
    );
    invalidate();
  });
  const statusText = value =>
    ({
      preview: App.t("frontend.data_transfer.validated"),
      applying: App.t("frontend.data_transfer.importing"),
      success: App.t("frontend.data_transfer.completed"),
      failed: App.t("frontend.data_transfer.stopped")
    })[value] || value;
  const run = async work => {
    if (busy || !live()) return;
    busy = true;
    [exportButton, previewButton, applyButton, file, source, formats].forEach(el => {
      el.disabled = true;
    });
    try {
      await work();
    } catch (error) {
      if (live()) App.toast(error.message, true);
    } finally {
      busy = false;
      [exportButton, previewButton, applyButton, file, source, formats].forEach(el => {
        el.disabled = false;
      });
      exportButton.disabled = !checks.length;
    }
  };
  const uploadPicker = App.media.upload(uploadBox, { input: file, maxFiles: 1, maxBytes: catalog.maxBytes });
  uploadPicker.bindAction(previewButton);
  uploadBox.addEventListener("ui:files-changed", () =>
    run(async () => {
      invalidate();
      const selected = file.files[0];
      if (!selected) return;
      if (/\.csv$/i.test(selected.name) && [...formats.options].some(option => option.value === "csv")) {
        formats.value = "csv";
        formats.dispatchEvent(new Event("change"));
      }
      if (catalog.maxBytes && selected.size > catalog.maxBytes)
        throw new Error(App.t("frontend.data_transfer.file_exceeds_2_mb"));
      const value = await selected.text();
      if (live()) source.value = value;
    })
  );
  exportButton.addEventListener("click", () =>
    run(async () => {
      const selected = checks.filter(el => el.checked).map(el => el.value);
      if (!selected.length) throw new Error(App.t("frontend.data_transfer.select_at_least_one_resource"));
      const bundle = await request("/export", { method: "POST", body: { resources: selected } });
      if (!live()) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(bundle)], { type: "application/json" }));
      const anchor = node("a");
      anchor.href = url;
      anchor.download = "core-data-" + App.siteTime.localInput(Date.now()).slice(0, 10) + ".json";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      App.toast(App.t("frontend.data_transfer.json_exported"));
    })
  );
  previewButton.addEventListener("click", () =>
    run(async () => {
      invalidate();
      previewInfinite?.destroy();
      const csv = formats.value === "csv";
      let payload;
      if (csv) payload = { csv: source.value };
      else {
        try {
          if (catalog.maxBytes && new Blob([source.value]).size > catalog.maxBytes) throw new Error();
          payload = JSON.parse(source.value);
        } catch {
          throw new Error(App.t("frontend.data_transfer.invalid_json_or_exceeds_2_mb"));
        }
      }
      const result = await request(csv ? "/preview-csv" : "/preview", { method: "POST", body: payload });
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
                App.t(
                  {
                    protected: "frontend.data_transfer.built_in_or_trashed_record",
                    csv_header: "frontend.data_transfer.csv_bad_header",
                    csv_syntax: "frontend.data_transfer.csv_bad_quotes"
                  }[error.error] || "frontend.data_transfer.invalid_fields_types_duplicate_key_or_values"
                )
            )
          )
        );
        preview.append(node("h5", App.t("frontend.data_transfer.validation_details")), list);
        App.toast(App.t("frontend.data_transfer.invalid_package_no_data_imported"), true);
        return;
      }
      plan = result;
      const stats = result.summary;
      preview.append(
        node(
          "p",
          App.t("frontend.data_transfer.create") +
            stats.create +
            " · " +
            App.t("frontend.data_transfer.update") +
            stats.update +
            " · " +
            App.t("frontend.data_transfer.unchanged") +
            stats.unchanged +
            " · " +
            App.t("frontend.data_transfer.expires") +
            App.formatDateTime(result.expiresAt, vi ? "vi-VN" : "en-US"),
          "fw-semibold"
        )
      );
      const wrap = node("div", "", "table-responsive"),
        detailTable = node("table", "", "table table-row-dashed gy-4");
      const head = node("thead"),
        row = node("tr");
      [
        App.t("frontend.data_transfer.resource_key"),
        App.t("frontend.data_transfer.change"),
        App.t("frontend.data_transfer.before_after")
      ].forEach(label => row.append(node("th", label)));
      head.append(row);
      const body = node("tbody");
      detailTable.append(head, body);
      wrap.append(detailTable);
      preview.append(wrap);
      previewInfinite = App.ui.snapshotTable({
        tableId: "admin.data-transfer-preview",
        target: body,
        items: result.items,
        isActive: () => live() && plan === result,
        searchText: item => [labels[item.resource] || item.resource, item.key, item.action].join(" "),
        append: (items, { target }) => {
          for (const item of items) {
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
            details.append(node("summary", App.t("frontend.data_transfer.details")), content);
            last.append(details);
            tr.append(
              first,
              node(
                "td",
                {
                  create: App.t("admin.create"),
                  update: App.t("frontend.addon_examples.update"),
                  unchanged: App.t("frontend.data_transfer.unchanged_2")
                }[item.action]
              ),
              last
            );
            target.append(tr);
          }
        }
      });
      applyButton.hidden = false;
      App.toast(App.t("frontend.data_transfer.validated_no_data_changed"));
      await loadHistory();
    })
  );
  applyButton.addEventListener("click", () =>
    run(async () => {
      if (!plan || new Date(plan.expiresAt) <= new Date()) {
        invalidate();
        throw new Error(App.t("frontend.data_transfer.preview_expired_validate_again"));
      }
      if (!(await App.confirm(App.t("frontend.data_transfer.apply_reviewed_changes_layout_will_be_saved_as_draft"))))
        return;
      const id = plan.id;
      try {
        const result = await request("/" + id + "/apply", { method: "POST", body: {} });
        if (!live()) return;
        applyButton.hidden = true;
        plan = null;
        App.toast(
          App.t("frontend.data_transfer.applied_2") + result.applied + App.t("frontend.data_transfer.entries_2")
        );
      } catch (error) {
        plan = null;
        applyButton.hidden = true;
        await loadHistory();
        throw error;
      }
      await loadHistory();
    })
  );
  const appendHistory = (items, { target }) => {
    for (const item of items) {
      const tr = node("tr");
      tr.append(
        node("td", App.formatDateTime(item.createdAt, vi ? "vi-VN" : "en-US")),
        node("td", statusText(item.state)),
        node("td", String(item.summary.total || 0)),
        node("td", String(item.summary.applied || 0))
      );
      const task = node("td", item.taskId || "—", "text-break fs-7");
      tr.append(task);
      target.append(tr);
    }
  };
  const historyInfinite = App.ui.dataTable({
    tableId: "admin.data-transfer-history",
    search: true,
    target: tbody,
    mode: "page",
    isActive: live,
    fetchPage: ({ page, limit, query, signal }) =>
      request("/history?" + new URLSearchParams({ page, limit, q: query.q || "" }), { signal }),
    append: appendHistory,
    onError: error => {
      if (live() && error?.name !== "AbortError") App.toast(error.message, true);
    }
  });
  const loadHistory = () => historyInfinite.refresh();
  refreshButton.addEventListener("click", () => void loadHistory());
  const changed = () => void loadHistory();
  App.socket?.on("account:data-transfer", changed);
  App.socket?.on("connect", changed);
  await historyInfinite.ready;
  root.dataset.transferReady = "1";
  return () => {
    destroyed = true;
    uploadPicker.destroy();
    previewInfinite?.destroy();
    historyInfinite.destroy();
    App.socket?.off("account:data-transfer", changed);
    App.socket?.off("connect", changed);
  };
};
