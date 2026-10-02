/** Lists available grouped utilities and controls quick-menu visibility. */
(() => {
  function init() {
    const root = document.querySelector("[data-addon-catalog]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";

    const list = root.querySelector("[data-addon-list]");
    const vi = root.dataset.lang === "vi";
    const text = (vn, en) => (vi ? vn : en);

    const setQuickMenu = async (item, toggle, label) => {
      const desired = toggle.checked;
      toggle.disabled = true;
      try {
        await App.request("/api/addons/" + encodeURIComponent(item.id) + "/enabled", {
          method: "POST",
          body: { enabled: desired }
        });
        item.userEnabled = desired;
        label.textContent = desired
          ? text("Hiện ở menu nhanh", "Shown in quick menu")
          : text("Ẩn khỏi menu nhanh", "Hidden from quick menu");
        window.dispatchEvent(new CustomEvent("addons:changed"));
        App.toast(
          desired
            ? text("Đã thêm vào menu nhanh.", "Added to quick menu.")
            : text("Đã ẩn khỏi menu nhanh.", "Hidden from quick menu.")
        );
      } catch (error) {
        toggle.checked = !desired;
        label.textContent = toggle.checked
          ? text("Hiện ở menu nhanh", "Shown in quick menu")
          : text("Ẩn khỏi menu nhanh", "Hidden from quick menu");
        App.toast(error.message, true);
      } finally {
        toggle.disabled = false;
      }
    };

    App.request("/api/addons")
      .then(response => {
        if (!root.isConnected) return;
        const items = response.data || [];

        if (!items.length) {
          list.textContent = text("Chưa có tiện ích nào khả dụng.", "No utilities are available.");
          return;
        }

        for (const item of items) {
          const col = document.createElement("div");
          col.className = "col-12 col-md-6 col-xl-4";

          const card = document.createElement("article");
          card.className = "card card-body h-100 border border-gray-200";

          const top = document.createElement("div");
          top.className = "d-flex align-items-start justify-content-between gap-2 mb-2";
          const title = document.createElement("h2");
          title.className = "fs-4 mb-0";
          title.textContent = item.name;
          top.append(title);
          if (item.kind === "group" && item.members?.length) {
            const badge = document.createElement("span");
            badge.className = "badge badge-light-primary flex-shrink-0";
            badge.textContent = item.members.length + " " + text("chức năng", "tools");
            top.append(badge);
          }

          const description = document.createElement("p");
          description.className = "text-gray-700 flex-grow-1";
          description.textContent = item.description || "";

          const actions = document.createElement("div");
          actions.className = "d-flex flex-column gap-3 mt-auto";

          const quick = document.createElement("label");
          quick.className = "form-check form-switch form-check-custom form-check-solid";
          const toggle = document.createElement("input");
          toggle.type = "checkbox";
          toggle.className = "form-check-input";
          toggle.checked = item.userEnabled === true;
          toggle.setAttribute("aria-label", text("Hiển thị tại menu nhanh", "Show in quick menu"));
          const quickLabel = document.createElement("span");
          quickLabel.className = "form-check-label fw-semibold fs-7";
          quickLabel.textContent = toggle.checked
            ? text("Hiện ở menu nhanh", "Shown in quick menu")
            : text("Ẩn khỏi menu nhanh", "Hidden from quick menu");
          quick.append(toggle, quickLabel);
          toggle.addEventListener("change", () => setQuickMenu(item, toggle, quickLabel));

          const link = document.createElement("a");
          link.className = "btn btn-sm btn-primary align-self-start";
          link.href = item.href || "/addons/" + encodeURIComponent(item.id);
          link.textContent = text("Mở tiện ích", "Open utility");

          actions.append(quick, link);
          card.append(top, description, actions);
          col.append(card);
          list.append(col);
        }
      })
      .catch(error => {
        App.toast(error.message, true);
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
