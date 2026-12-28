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
      for (const channel of ["zalo", "telegram"]) {
        const section = document.createElement("section");
        section.className = "card-body border-top d-flex flex-column gap-3 text-break";
        root.append(section);
        const t = k => (channel === "telegram" ? App.t(["telegram", k].join(".")) : App.t(["zalo", k].join(".")));
        const node = (tag, value = "", cls = "") => {
          const n = document.createElement(tag);
          n.className = cls;
          n.textContent = value;
          return n;
        };
        let working = false,
          pinTimer;
        const pin = node("div", "", "text-break");
        const api = async (action = "", body) =>
          (
            await App.request("/api/notifications/" + channel + (action ? "/" + action : ""), {
              method: action ? "POST" : "GET",
              body,
              signal: controller.signal
            })
          ).data;
        function button(key, body, warning) {
          const b = node("button", t(key), "btn btn-sm btn-light-primary text-wrap");
          b.type = "button";
          b.addEventListener("click", async () => {
            if (working) return;
            working = true;
            try {
              if (warning && !(await App.confirm(t(warning)))) return;
              if (
                !(await App.ensureRecentAuth({ sensitive: true, strict: true, signal: controller.signal })) ||
                controller.signal.aborted
              )
                return;
              const data = await api(key, body());
              if (controller.signal.aborted) return;
              pin.replaceChildren();
              pinTimer = null;
              if (data.command) {
                pin.append(node("div", t("pinHelp")), node("code", data.command, "text-break"));
                const expiry = AbortSignal.timeout(Math.max(0, Date.parse(data.expires) - Date.now()));
                pinTimer = expiry;
                expiry.addEventListener(
                  "abort",
                  () => {
                    if (pinTimer === expiry) pin.replaceChildren();
                  },
                  { once: true, signal: controller.signal }
                );
              } else App.toast(t(data.state || "saved"));
              await links();
            } catch (e) {
              if (!controller.signal.aborted) App.toast(e.message || t("unavailable"), true);
            } finally {
              working = false;
            }
          });
          return b;
        }
        async function links() {
          try {
            const { bots, targets } = await api();
            if (controller.signal.aborted) return;
            section.hidden = !bots.length;
            section.replaceChildren(
              node("h3", t("title"), "fs-5 mb-0"),
              node("p", t("personalHelp"), "fs-7 mb-0 text-gray-600"),
              pin
            );
            const reload = node("button", t("refresh"), "btn btn-sm btn-light");
            reload.type = "button";
            reload.addEventListener("click", links);
            section.append(reload);
            for (const bot of bots) {
              const target = targets.find(x => x.bot === bot._id);
              const group = node("div", "", "border-top pt-4 d-flex flex-column gap-3");
              group.append(
                node("strong", bot.name + " · " + t(target?.state || (bot.active ? "available" : "disabled")))
              );
              section.append(group);
              if (!target) {
                if (bot.active) group.append(button("pin", () => ({ bot: bot._id, alias: bot.name, kind: "PRIVATE" })));
                continue;
              }
              const ref = { target: target._id };
              if (target.state === "paired") {
                const code = node("input", "", "form-control");
                code.inputMode = "numeric";
                code.maxLength = 6;
                code.placeholder = t("code");
                code.setAttribute("aria-label", t("code"));
                group.append(
                  button("proof", () => ref, "proofAsk"),
                  code,
                  button("confirm", () => ({ ...ref, code: code.value }))
                );
              } else if (target.state === "active") {
                const fields = node("div", "", "d-flex flex-wrap gap-4");
                group.append(fields);
                const checks = ["login", "account", "commerce", "wallet", "system", "addons"].map(k => {
                  const label = node("label", "", "d-flex gap-2 align-items-center");
                  const check = node("input", "", "form-check-input");
                  check.type = "checkbox";
                  check.checked = target.topics.includes(k);
                  label.append(check, node("span", t("topic_" + k)));
                  fields.append(label);
                  return [k, check];
                });
                group.append(
                  button("subscribe", () => ({ ...ref, topics: checks.filter(([, n]) => n.checked).map(([k]) => k) }))
                );
              }
              group.append(button("unlink", () => ref, "unlinkAsk"));
            }
          } catch (e) {
            if (!controller.signal.aborted) section.replaceChildren(node("span", e.message || t("unavailable")));
          }
        }
        links();
        App.onPageCleanup?.(() => {
          pinTimer = null;
          section.remove();
        });
      }
    })();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
