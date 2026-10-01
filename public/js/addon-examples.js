"use strict";
/** Admin catalog for trusted example addons shipped with the current application release. */
(() => {
  async function init() {
    const root = document.querySelector("[data-addon-examples]");
    if (!root || root.dataset.ready === "1") return;
    root.dataset.ready = "1";

    const vi = root.dataset.lang === "vi";
    const tr = (vn, en) => (vi ? vn : en);
    const list = root.querySelector("[data-example-list]");
    const notice = root.querySelector("[data-example-notice]");

    const node = (tag, text = "", classes = "") => {
      const element = document.createElement(tag);
      element.className = classes;
      element.textContent = text;
      return element;
    };

    const request = async (path, options = {}) => (await App.request("/api/admin/addons" + path, options)).data;

    function show(message, error = false) {
      notice.textContent = message || "";
      notice.className = "alert " + (error ? "alert-danger" : "alert-success") + " mb-5";
    }

    function status(item) {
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

    async function install(item, button) {
      button.disabled = true;
      const old = button.textContent;
      button.textContent =
        item.action === "update" ? tr("Đang cập nhật…", "Updating…") : tr("Đang cài…", "Installing…");
      try {
        await request("/examples/" + encodeURIComponent(item.id) + "/install", {
          method: "POST",
          body: {}
        });
        show(
          item.action === "update"
            ? tr("Đã cập nhật " + item.name + ".", "Updated " + item.name + ".")
            : tr(
                "Đã cài " + item.name + ". Tiện ích mới mặc định đang tắt; có thể bật trong Quản lý addon.",
                "Installed " + item.name + ". New utilities start disabled; enable it in Addon manager."
              )
        );
        await refresh();
      } catch (error) {
        show(error.message || tr("Không thể cài tiện ích.", "Unable to install utility."), true);
        button.disabled = false;
        button.textContent = old;
      }
    }

    function card(item) {
      const col = node("div", "", "col-12 col-md-6 col-xl-4");
      const article = node("article", "", "card h-100 border border-gray-200 shadow-sm");
      const body = node("div", "", "card-body d-flex flex-column p-6");
      const head = node("div", "", "d-flex align-items-start justify-content-between gap-3 mb-3");
      const title = node("div");
      title.append(
        node("h2", item.name, "fs-4 fw-bold mb-1"),
        node("div", item.id + " · v" + item.version, "text-muted fs-8")
      );
      const badge = node(
        "span",
        item.action === "update"
          ? tr("Có cập nhật", "Update")
          : item.action === "install"
            ? tr("Mẫu", "Example")
            : tr("Đã cài", "Installed"),
        "badge badge-light-" +
          (item.action === "update" ? "warning" : item.action === "install" ? "primary" : "success")
      );
      head.append(title, badge);
      body.append(head, node("p", item.description || "", "text-gray-700 flex-grow-1 mb-4"));
      body.append(node("div", status(item), "text-muted fs-7 mb-4"));

      const actions = node("div", "", "d-flex align-items-center gap-2 mt-auto");
      const button = node(
        "button",
        primaryLabel(item),
        "btn btn-sm " + (item.action === "install" || item.action === "update" ? "btn-primary" : "btn-light")
      );
      button.type = "button";
      button.disabled = !["install", "update"].includes(item.action);
      if (!button.disabled) button.addEventListener("click", () => install(item, button));

      const menu = App.actionMenu(
        [
          {
            label: tr("Tải ZIP", "Download ZIP"),
            href: "/api/admin/addons/examples/" + encodeURIComponent(item.id) + ".zip",
            download: item.filename || true
          },
          ...(item.installedVersion
            ? [
                {
                  label: tr("Mở Quản lý addon", "Open Addon manager"),
                  href: "/admin?tab=addons"
                }
              ]
            : [])
        ],
        { label: tr("Thao tác", "Actions") }
      );
      actions.append(button, menu);
      body.append(actions);
      article.append(body);
      col.append(article);
      return col;
    }

    async function refresh() {
      App.skeleton.show(list, {
        compact: true,
        label: tr("Đang tải tiện ích mẫu…", "Loading example utilities…")
      });
      try {
        const items = await request("/examples");
        if (!root.isConnected) return;
        list.replaceChildren(...items.map(card));
        if (!items.length)
          list.append(
            node(
              "div",
              tr(
                "Chưa có tiện ích mẫu trong bản phát hành này.",
                "No example utilities are available in this release."
              ),
              "col-12 text-muted"
            )
          );
      } finally {
        App.skeleton.hide(list);
      }
    }

    await refresh();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
