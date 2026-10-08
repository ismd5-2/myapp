/** User-level addon visibility. Admin system-wide enabled state remains authoritative. */
(() => {
  function init() {
    const root = document.querySelector("[data-addon-manage]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";

    const list = root.querySelector("[data-addon-manage-list]");
    const vi = root.dataset.lang === "vi";

    const setEnabled = async (id, enabled) => {
      await App.request("/api/addons/" + encodeURIComponent(id) + "/enabled", {
        method: "POST",
        body: { enabled }
      });
      window.dispatchEvent(new CustomEvent("addons:changed"));
    };

    App.request("/api/addons")
      .then(response => {
        if (!root.isConnected) return;
        const items = response.data || [];
        if (!items.length) {
          list.append(
            Object.assign(document.createElement("div"), {
              className: "p-6 text-gray-600",
              textContent: App.t("frontend.addon_catalog.no_utilities_are_available")
            })
          );
          return;
        }

        for (const item of items) {
          const row = document.createElement("div");
          row.className =
            "d-flex flex-wrap align-items-center justify-content-between gap-4 p-5 bg-body border-bottom border-gray-300";

          const info = document.createElement("div");
          info.className = "flex-grow-1";
          const title = document.createElement("a");
          title.className = "fw-bold fs-5 text-gray-900 text-hover-primary";
          title.href = item.href || "/addons/" + encodeURIComponent(item.id);
          title.textContent = item.name;
          const description = document.createElement("div");
          description.className = "text-gray-600 mt-1";
          description.textContent = item.description || "";
          info.append(title, description);

          const wrap = document.createElement("label");
          wrap.className = "form-check form-switch form-check-custom form-check-solid";
          const toggle = document.createElement("input");
          toggle.type = "checkbox";
          toggle.className = "form-check-input";
          toggle.checked = item.userEnabled === true;
          toggle.setAttribute("aria-label", App.t("frontend.addon_manage.enable_utility", { name: item.name }));
          const label = document.createElement("span");
          label.className = "form-check-label fw-semibold";
          label.textContent = toggle.checked ? App.t("frontend.addon_examples.enabled") : App.t("common.disabled");
          wrap.append(toggle, label);

          toggle.addEventListener("change", async () => {
            const desired = toggle.checked;
            toggle.disabled = true;
            App.clearActionNotice(wrap);
            try {
              await setEnabled(item.id, desired);
              label.textContent = desired ? App.t("frontend.addon_examples.enabled") : App.t("common.disabled");
              App.actionNotice(
                wrap,
                desired
                  ? App.t("frontend.addon_examples.utility_enabled")
                  : App.t("frontend.addon_examples.utility_disabled")
              );
            } catch (error) {
              toggle.checked = !desired;
              label.textContent = toggle.checked ? App.t("frontend.addon_examples.enabled") : App.t("common.disabled");
              App.actionNotice(wrap, error.message, true);
            } finally {
              toggle.disabled = false;
            }
          });

          row.append(info, wrap);
          list.append(row);
        }
      })
      .catch(error => {
        App.toast(error.message, true);
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
