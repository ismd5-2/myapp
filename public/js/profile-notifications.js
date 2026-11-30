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

      const body = form.querySelector("tbody");
      const items = Array.from(body.rows).map(row => ({
        category: row.dataset.preferenceCategory,
        template: row.cloneNode(true)
      }));
      let draft = {};
      let ready = false;
      const controller = new AbortController();
      const applyRow = row => {
        for (const input of row.querySelectorAll("[data-preference-channel]")) {
          input.checked = draft[row.dataset.preferenceCategory]?.[input.dataset.preferenceChannel] === true;
          input.disabled = !ready;
        }
      };
      body.replaceChildren();
      const pager = App.ui.snapshotTable({
        tableId: "account.notification-preferences",
        preferencesUrl: "/api/auth/table-presentation?table=account.notification-preferences",
        translate: (key, params) => App.t(["table_controls", key].join("."), params),
        target: body,
        items,
        isActive: () => root.isConnected && !controller.signal.aborted,
        searchText: item => item.template.cells[0].textContent,
        append: (rows, { target }) => {
          for (const item of rows) {
            const row = item.template.cloneNode(true);
            applyRow(row);
            target.append(row);
          }
        }
      });
      form.addEventListener("change", event => {
        const control = event.target;
        const channel = control.dataset.preferenceChannel;
        const category = control.closest("[data-preference-category]")?.dataset.preferenceCategory;
        if (ready && channels.includes(channel) && editableCategories.includes(category))
          draft[category][channel] = control.checked;
      });
      App.onPageCleanup?.(() => {
        controller.abort();
        pager.destroy();
        delete root.dataset.bound;
      });

      function show(message, error = false) {
        result.classList.remove("d-none", "alert-success", "alert-danger");
        result.classList.add(error ? "alert-danger" : "alert-success");
        result.textContent = message;
      }

      function render(data) {
        draft = Object.fromEntries(
          editableCategories.map(category => [
            category,
            Object.fromEntries(channels.map(channel => [channel, data?.preferences?.[category]?.[channel] === true]))
          ])
        );
        ready = true;
        for (const row of body.querySelectorAll("[data-preference-category]")) applyRow(row);
        save.disabled = false;
      }

      async function load() {
        save.disabled = true;
        try {
          const response = await App.request("/api/notifications/preferences", { signal: controller.signal });
          if (!controller.signal.aborted) render(response?.data || response);
        } catch (error) {
          if (!controller.signal.aborted) show(error.message || labels.loadFailed, true);
        }
      }

      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!ready || save.disabled) return;
        const preferences = structuredClone(draft);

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
