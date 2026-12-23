"use strict";

// Rendering only. The page owns requests, subscriptions and table lifetimes.
window.createCoreStorageView = ({ host, node, summary, bytes, tableShell, fmt, state }) => {
  host.append(
    summary([
      [App.t("frontend.core_platform.storage_driver"), state.driver, "primary"],
      [App.t("frontend.core_platform.total_files"), state.files, "info"],
      [App.t("frontend.core_platform.upload_size"), bytes(state.bytes), "success"],
      [
        App.t("frontend.core_platform.disk_used"),
        state.disk?.usedPercent == null ? "—" : state.disk.usedPercent + "%",
        state.disk?.usedPercent >= 90 ? "danger" : state.disk?.usedPercent >= 80 ? "warning" : "success"
      ]
    ])
  );

  function namespaces(showFiles) {
    const namespaceShell = tableShell([
      App.t("frontend.core_platform.namespace"),
      App.t("frontend.core_platform.files"),
      App.t("frontend.core_platform.size"),
      App.t("frontend.core_platform.share"),
      App.t("login_security.actions")
    ]);
    host.append(namespaceShell.wrap);

    const detailsHost = node("div", "", "mt-6");
    host.append(detailsHost);

    const namespaceRow = item => {
      const tr = node("tr");
      const share = state.bytes ? Math.round((item.bytes / state.bytes) * 1000) / 10 : 0;
      tr.append(
        node("td", item.namespace, "fw-bold font-monospace"),
        node("td", String(item.files)),
        node("td", bytes(item.bytes)),
        node("td", share + "%")
      );
      const actions = node("td");
      const open = node("button", App.t("frontend.core_platform.view_files"), "btn btn-sm btn-light-primary");
      open.type = "button";
      open.addEventListener("click", () => showFiles(item.namespace).catch(error => App.toast(error.message, true)));
      actions.append(open);
      tr.append(actions);
      return tr;
    };
    return { target: namespaceShell.body, detailsHost, namespaceRow };
  }

  function fileList(detailsHost, namespace, remote) {
    const card = node("div", "", "card border border-gray-200");
    const body = node("div", "", "card-body p-5");
    body.append(node("h3", App.t("frontend.core_platform.files_in") + namespace, "fs-4 fw-bold mb-4"));
    if (remote)
      body.append(
        node(
          "div",
          App.t("frontend.core_platform.up_to_100_files_are_shown_deletion_remains_in_the_owning_module_t"),
          "text-muted fs-7 mb-4"
        )
      );
    const shell = tableShell([
      App.t("frontend.core_platform.file"),
      App.t("frontend.core_platform.size"),
      App.t("frontend.core_platform.modified"),
      "URL"
    ]);
    const renderRow = item => {
      const tr = node("tr");
      tr.append(
        node("td", item.name, "fw-semibold text-break"),
        node("td", bytes(item.bytes)),
        node("td", fmt(item.modifiedAt), "text-nowrap")
      );
      const urlCell = node("td");
      const link = node("a", item.url, "link-primary text-break fs-7");
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      urlCell.append(link);
      tr.append(urlCell);
      return tr;
    };
    body.append(shell.wrap);
    card.append(body);
    detailsHost.append(card);
    return { target: shell.body, renderRow };
  }
  return { namespaces, fileList };
};
