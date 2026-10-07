"use strict";
/** Admin Utility Library for trusted bundled utilities and grouped tool suites. */
(() => {
  async function init() {
    const root = document.querySelector("[data-addon-examples]");
    if (!root || root.dataset.ready === "1") return;
    root.dataset.ready = "1";

    const vi = root.dataset.lang === "vi";
    const tr = (vn, en) => (vi ? vn : en);
    const list = root.querySelector("[data-example-list]");
    const search = root.querySelector("[data-example-search]");

    const node = (tag, text = "", classes = "") => {
      const element = document.createElement(tag);
      element.className = classes;
      element.textContent = text;
      return element;
    };
    const request = async (path, options = {}) => (await App.request("/api/admin/addons" + path, options)).data;

    function status(item) {
      if (item.kind === "group") {
        if (item.action === "install")
          return tr(
            "Đã cài " + item.installedCount + "/" + item.total + " chức năng",
            item.installedCount + "/" + item.total + " tools installed"
          );
        if (item.action === "update") return tr("Có chức năng cần cập nhật", "Some tools have updates");
        if (item.action === "newer") return tr("Đang dùng bản mới hơn", "Newer component version installed");
        return tr("Đã cài đủ " + item.total + " chức năng", "All " + item.total + " tools installed");
      }
      if (item.action === "install") return tr("Chưa cài", "Not installed");
      if (item.action === "update")
        return tr(
          "Đang cài " + item.installedVersion + " · có bản " + item.version,
          "Installed " + item.installedVersion + " · " + item.version + " available"
        );
      if (item.action === "newer")
        return tr(
          "Đang cài bản mới hơn: " + item.installedVersion,
          "A newer version is installed: " + item.installedVersion
        );
      return tr("Đã cài bản " + item.installedVersion, "Installed " + item.installedVersion);
    }

    function primaryLabel(item) {
      if (item.action === "install") return tr("Cài đặt", "Install");
      if (item.action === "update") return tr("Cập nhật", "Update");
      if (item.action === "newer") return tr("Đang dùng bản mới hơn", "Newer version installed");
      return tr("Đã cài đặt", "Installed");
    }

    function fullyInstalled(item) {
      return item.kind === "group"
        ? item.total > 0 && item.installedCount === item.total
        : Boolean(item.installedVersion);
    }

    async function install(item, button) {
      button.disabled = true;
      const old = button.textContent;
      button.textContent =
        item.action === "update" ? tr("Đang cập nhật…", "Updating…") : tr("Đang cài…", "Installing…");
      try {
        const diff = item.capabilityDiff || {};
        let capabilityApproval;
        if (item.action === "update" && diff.requiresApproval) {
          const changes = [
            ...(diff.addedPermissions || []).map(value => "• " + tr("Quyền mới: ", "New permission: ") + value),
            ...(diff.addedRoutes || []).map(value => "• " + tr("Route mới: ", "New route: ") + value),
            ...(diff.accessExpanded ? ["• " + tr("Mở rộng đối tượng sử dụng", "Access audience expanded")] : []),
            ...(diff.nativeAdded ? ["• " + tr("Thêm native Node code", "Adds native Node code")] : []),
            ...(diff.homepageAdded ? ["• " + tr("Có thể thay trang chủ", "Can replace homepage")] : []),
            ...(diff.dataVersionChanged
              ? [
                  "• " +
                    tr("Thay đổi data schema", "Data schema change") +
                    ` v${diff.fromDataVersion} → v${diff.toDataVersion}`
                ]
              : [])
          ];
          const approved = await App.confirm(
            tr(
              "Bản cập nhật yêu cầu capability mới:\n" + changes.join("\n") + "\n\nXác nhận cập nhật?",
              "This update requests new capabilities:\n" + changes.join("\n") + "\n\nApprove update?"
            )
          );
          if (!approved) {
            button.disabled = false;
            button.textContent = old;
            return;
          }
          capabilityApproval = diff.fingerprint;
        }
        await request("/examples/" + encodeURIComponent(item.id) + "/install", {
          method: "POST",
          body: { capabilityApproval }
        });
        App.toast(
          item.kind === "group"
            ? tr("Đã cài bộ tiện ích " + item.name + ".", "Installed utility group " + item.name + ".")
            : item.action === "update"
              ? tr("Đã cập nhật " + item.name + ".", "Updated " + item.name + ".")
              : tr("Đã cài " + item.name + ".", "Installed " + item.name + ".")
        );
        await refresh();
      } catch (error) {
        App.toast(error.message || tr("Không thể cài tiện ích.", "Unable to install utility."), true);
        button.disabled = false;
        button.textContent = old;
      }
    }

    async function setEnabled(item, toggle, label) {
      const desired = toggle.checked;
      toggle.disabled = true;
      try {
        const path =
          item.kind === "group"
            ? "/examples/" + encodeURIComponent(item.id) + "/enabled"
            : "/" + encodeURIComponent(item.id) + "/enabled";
        await request(path, { method: "POST", body: { enabled: desired } });
        item.enabled = desired;
        label.textContent = desired ? tr("Đang bật", "Enabled") : tr("Đã tắt", "Disabled");
        App.toast(desired ? tr("Đã bật tiện ích.", "Utility enabled.") : tr("Đã tắt tiện ích.", "Utility disabled."));
      } catch (error) {
        toggle.checked = !desired;
        label.textContent = toggle.checked ? tr("Đang bật", "Enabled") : tr("Đã tắt", "Disabled");
        App.toast(error.message, true);
      } finally {
        toggle.disabled = false;
      }
    }

    function card(item) {
      const article = node("article", "", "card border border-gray-200 shadow-sm");
      article.dataset.search = [
        item.name,
        item.description,
        item.id,
        ...(item.members || []).flatMap(member => [member.name, member.description, member.id])
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      const body = node("div", "", "card-body p-5 p-lg-6");
      const layout = node("div", "", "d-flex flex-column flex-lg-row align-items-lg-center gap-5");

      const info = node("div", "", "flex-grow-1 min-w-0");
      const head = node("div", "", "d-flex flex-wrap align-items-center gap-2 mb-2");
      head.append(
        node("h2", item.name, "fs-4 fw-bold mb-0"),
        node(
          "span",
          item.kind === "group"
            ? tr(item.total + " chức năng", item.total + " tools")
            : item.action === "install"
              ? tr("Thư viện", "Library")
              : tr("Đã cài", "Installed"),
          "badge " +
            (item.kind === "group"
              ? "badge-light-primary"
              : item.action === "install"
                ? "badge-light-info"
                : "badge-light-success")
        )
      );
      if (item.kind === "addon") head.append(node("span", tr("Chính thức", "Official"), "badge badge-light-success"));
      info.append(head, node("p", item.description || "", "text-gray-700 mb-2"));
      if (item.kind === "group" && item.members?.length) {
        const names = item.members.map(member => member.name).join(" · ");
        info.append(node("div", names, "text-muted fs-8 text-truncate mb-2"));
      }
      info.append(node("div", status(item), "text-muted fs-7"));
      if (item.action === "update" && item.capabilityDiff?.requiresApproval)
        info.append(
          node(
            "div",
            tr(
              "Bản cập nhật có capability mới cần duyệt trước khi cài.",
              "Update has new capabilities requiring approval."
            ),
            "text-warning fw-semibold fs-7 mt-2"
          )
        );

      const controls = node("div", "", "d-flex flex-column flex-sm-row align-items-sm-center gap-3 flex-shrink-0");
      const switchWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid m-0");
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.className = "form-check-input";
      toggle.checked = item.enabled === true;
      toggle.disabled = !fullyInstalled(item);
      toggle.setAttribute("aria-label", tr("Bật/tắt tiện ích " + item.name, "Toggle utility " + item.name));
      const switchLabel = node(
        "span",
        toggle.checked
          ? tr("Đang bật", "Enabled")
          : fullyInstalled(item)
            ? tr("Đã tắt", "Disabled")
            : tr("Cài trước", "Install first"),
        "form-check-label fw-semibold text-nowrap"
      );
      switchWrap.append(toggle, switchLabel);
      if (!toggle.disabled) toggle.addEventListener("change", () => setEnabled(item, toggle, switchLabel));

      const actions = node("div", "", "d-flex align-items-center gap-2");
      const button = node(
        "button",
        primaryLabel(item),
        "btn btn-sm " + (["install", "update"].includes(item.action) ? "btn-primary" : "btn-light")
      );
      button.type = "button";
      button.disabled = !["install", "update"].includes(item.action);
      if (!button.disabled) button.addEventListener("click", () => install(item, button));

      const menuItems = [
        ...(item.kind === "addon"
          ? [
              {
                label: tr("Tải ZIP", "Download ZIP"),
                href: "/api/admin/addons/examples/" + encodeURIComponent(item.id) + ".zip",
                download: item.filename || true
              }
            ]
          : []),
        ...(fullyInstalled(item)
          ? [
              {
                label: tr("Mở Quản lý tiện ích", "Open utility manager"),
                href: "/admin?tab=addons"
              }
            ]
          : [])
      ];
      if (menuItems.length) actions.append(button, App.actionMenu(menuItems, { label: tr("Thao tác", "Actions") }));
      else actions.append(button);

      controls.append(switchWrap, actions);
      layout.append(info, controls);
      body.append(layout);
      article.append(body);
      return article;
    }

    function filter() {
      const query = String(search?.value || "")
        .trim()
        .toLowerCase();
      let visible = 0;
      for (const card of list.querySelectorAll("article[data-search]")) {
        const show = !query || card.dataset.search.includes(query);
        card.classList.toggle("d-none", !show);
        if (show) visible++;
      }
      let empty = list.querySelector("[data-search-empty]");
      if (!visible && query) {
        if (!empty) {
          empty = node(
            "div",
            tr("Không tìm thấy tiện ích phù hợp.", "No matching utilities found."),
            "alert alert-light mb-0"
          );
          empty.dataset.searchEmpty = "1";
          list.append(empty);
        }
      } else empty?.remove();
    }

    async function refresh() {
      App.skeleton.show(list, { compact: true, label: tr("Đang tải Thư viện Tiện ích…", "Loading Utility Library…") });
      try {
        const items = await request("/examples");
        if (!root.isConnected) return;
        list.replaceChildren(...items.map(card));
        if (!items.length)
          list.append(
            node("div", tr("Thư viện chưa có tiện ích.", "The library has no utilities."), "alert alert-light mb-0")
          );
        filter();
      } finally {
        App.skeleton.hide(list);
      }
    }

    search?.addEventListener("input", filter);
    await refresh();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
