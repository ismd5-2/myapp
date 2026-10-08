(() => {
  const initialize = () => {
    "use strict";
    (() => {
      const root = document.querySelector("[data-notification-preferences]");
      if (!root || root.dataset.bound === "1") return;
      root.dataset.bound = "1";

      const form = root.querySelector("[data-notification-preferences-form]");
      const save = root.querySelector("[data-preference-save]");
      const result = root.querySelector("[data-preference-result]");
      const editableCategories = ["account", "system", "messages", "addons"];
      const channels = ["inApp", "email", "push"];
      const labels = {
        saved: App.t("notifications.preferences_saved"),
        loadFailed: App.t("notifications.preferences_load_failed"),
        saveFailed: App.t("notifications.preferences_save_failed")
      };

      const row = category => root.querySelector('[data-preference-category="' + category + '"]');
      const input = (category, channel) => row(category)?.querySelector('[data-preference-channel="' + channel + '"]');

      function show(message, error = false) {
        result.classList.remove("d-none", "alert-success", "alert-danger");
        result.classList.add(error ? "alert-danger" : "alert-success");
        result.textContent = message;
      }

      function render(data) {
        const preferences = data?.preferences || {};
        for (const category of editableCategories) {
          for (const channel of channels) {
            const control = input(category, channel);
            if (control) control.checked = preferences?.[category]?.[channel] === true;
          }
        }
        save.disabled = false;
      }

      async function load() {
        save.disabled = true;
        try {
          const response = await App.request("/api/notifications/preferences");
          render(response?.data || response);
        } catch (error) {
          show(error.message || labels.loadFailed, true);
        }
      }

      form.addEventListener("submit", async event => {
        event.preventDefault();
        const preferences = {};
        for (const category of editableCategories) {
          preferences[category] = {};
          for (const channel of channels) preferences[category][channel] = Boolean(input(category, channel)?.checked);
        }

        save.disabled = true;
        save.setAttribute("data-kt-indicator", "on");
        result.classList.add("d-none");
        try {
          const response = await App.request("/api/notifications/preferences", {
            method: "PATCH",
            body: { preferences }
          });
          render(response?.data || response);
          show(labels.saved);
        } catch (error) {
          show(error.message || labels.saveFailed, true);
        } finally {
          save.removeAttribute("data-kt-indicator");
          if (root.isConnected) save.disabled = false;
        }
      });

      load();
    })();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
