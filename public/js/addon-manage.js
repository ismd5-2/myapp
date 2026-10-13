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

    function initMobile(items) {
      const mobile = root.querySelector("[data-mobile-addon-explorer]");
      if (!mobile) return;
      const search = mobile.querySelector("[data-mobile-addon-search]");
      const category = mobile.querySelector("[data-mobile-addon-category]");
      const status = mobile.querySelector("[data-mobile-addon-status]");
      const results = mobile.querySelector("[data-mobile-addon-results]");
      const pinnedSection = mobile.querySelector("[data-mobile-addon-pinned-section]");
      const recentSection = mobile.querySelector("[data-mobile-addon-recent-section]");
      const pinnedList = mobile.querySelector("[data-mobile-addon-pinned-list]");
      const recentList = mobile.querySelector("[data-mobile-addon-recent-list]");
      const count = mobile.querySelector("[data-mobile-addon-count]");
      const buttons = [...mobile.querySelectorAll("[data-mobile-addon-scope]")];
      const t = (key, vars) => App.t(["mobile_addons", key].join("."), vars);
      const state = { scope: "all", category: "all", query: "" };

      const normalize = value =>
        String(value || "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLocaleLowerCase();
      const classification = item => {
        const name = normalize(item.id + " " + item.name);
        if (/profile|personal|note|ghi chu|memo/.test(name)) return ["productivity", "fa-user"];
        if (/qr|barcode/.test(name)) return ["developer", "fa-qrcode"];
        if (/crawl|scrap|website|html|css|code/.test(name)) return ["developer", "fa-globe"];
        if (/osint|sherlock|search|scan|tra cuu/.test(name)) return ["research", "fa-magnifying-glass"];
        if (/tts|voice|audio|speech|giong|image|photo/.test(name)) return ["media", "fa-microphone"];
        if (/file|storage|upload|tep/.test(name)) return ["productivity", "fa-folder-open"];
        if (/short|url|link|lien ket/.test(name)) return ["developer", "fa-link"];
        return ["other", "fa-table-cells-large"];
      };
      const node = (tag, label, className) => {
        const el = document.createElement(tag);
        if (label) el.textContent = label;
        if (className) el.className = className;
        return el;
      };
      const sorted = values =>
        values.slice().sort((a, b) => new Date(b.lastOpenedAt || 0) - new Date(a.lastOpenedAt || 0));
      const action = async (item, name, desired, button) => {
        button.disabled = true;
        status.textContent = "";
        try {
          if (name === "pinned") {
            const response = await App.request("/api/addons/" + encodeURIComponent(item.id) + "/pinned", {
              method: "POST",
              body: { pinned: desired }
            });
            item.pinned = response.data.pinned === true;
          } else {
            await setEnabled(item.id, desired);
            item.userEnabled = desired;
          }
          if (!root.isConnected) return;
          if (name === "pinned") window.dispatchEvent(new CustomEvent("addons:changed"));
          status.textContent = t(name === "pinned" ? "pinned_saved" : "enabled_saved");
          render();
        } catch (error) {
          status.textContent = error.message || t("not_available");
          App.toast(status.textContent, true);
          button.disabled = false;
        }
      };

      function card(item, compact = false) {
        const col = node("div", "", compact ? "col-6" : "col-12");
        const article = node("article", "", "card h-100 border border-gray-200 shadow-none");
        const body = node("div", "", "card-body p-4");
        const heading = node("div", "", "d-flex gap-3 align-items-start mb-3");
        const emblem = node("span", "", "symbol symbol-40px flex-shrink-0");
        const label = node("span", "", "symbol-label bg-light-primary rounded-3");
        const icon = node("i", "", "fa-solid " + classification(item)[1] + " text-primary fs-2");
        icon.setAttribute("aria-hidden", "true");
        label.append(icon);
        emblem.append(label);
        const details = node("div", "", "min-w-0 flex-grow-1");
        details.append(node("h3", item.name, "fs-6 fw-bold mb-1 text-gray-900 text-break"));
        if (!compact && item.description)
          details.append(node("p", item.description, "text-muted fs-8 mb-0 text-break"));
        heading.append(emblem, details);
        body.append(heading);
        const controls = node("div", "", "d-flex align-items-center flex-wrap gap-2");
        const href = /^\/addons\/[a-z0-9-]+$/i.test(item.href || "") ? item.href : null;
        if (href && item.userEnabled) {
          const open = node("a", t("open"), "btn btn-sm btn-primary");
          open.href = href;
          controls.append(open);
        }
        if (!compact) {
          const enabled = node(
            "button",
            t(item.userEnabled ? "disable" : "enable"),
            "btn btn-sm " + (item.userEnabled ? "btn-light-danger" : "btn-light-success")
          );
          enabled.type = "button";
          enabled.addEventListener("click", () => action(item, "enabled", !item.userEnabled, enabled));
          controls.append(enabled);
        }
        const pin = node("button", "", "btn btn-sm btn-icon " + (item.pinned ? "btn-light-primary" : "btn-light"));
        pin.type = "button";
        pin.title = t(!item.userEnabled ? "pin_first" : item.pinned ? "unpin" : "pin");
        pin.setAttribute("aria-label", pin.title + ": " + item.name);
        pin.setAttribute("aria-pressed", item.pinned === true ? "true" : "false");
        pin.disabled = item.userEnabled !== true;
        const pinIcon = node("i", "", "fa-solid fa-thumbtack fs-6");
        pinIcon.setAttribute("aria-hidden", "true");
        pin.append(pinIcon);
        pin.addEventListener("click", () => action(item, "pinned", !item.pinned, pin));
        controls.append(pin);
        body.append(controls);
        article.append(body);
        col.append(article);
        return col;
      }

      function render() {
        if (!root.isConnected) return;
        const query = normalize(state.query);
        const filtered = items.filter(item => {
          if (state.scope === "enabled" && !item.userEnabled) return false;
          if (state.scope === "pinned" && !(item.userEnabled && item.pinned)) return false;
          if (state.category !== "all" && classification(item)[0] !== state.category) return false;
          return !query || normalize(item.name + " " + item.description + " " + item.id).includes(query);
        });
        count.textContent = t("count", { count: filtered.length });
        results.replaceChildren();
        for (const item of filtered) results.append(card(item));
        if (!filtered.length) results.append(node("p", t("no_results"), "text-muted fs-7 px-3"));
        const highlights = state.scope === "all" && state.category === "all" && !query;
        const favorites = items.filter(item => item.userEnabled && item.pinned);
        const recent = sorted(items.filter(item => item.userEnabled && item.lastOpenedAt)).slice(0, 4);
        pinnedSection.hidden = !highlights || favorites.length === 0;
        recentSection.hidden = !highlights || recent.length === 0;
        pinnedList.replaceChildren();
        recentList.replaceChildren();
        if (highlights) {
          for (const item of favorites.slice(0, 6)) pinnedList.append(card(item, true));
          for (const item of recent) recentList.append(card(item, true));
        }
        for (const button of buttons) {
          const selected = button.dataset.mobileAddonScope === state.scope;
          button.setAttribute("aria-pressed", String(selected));
          button.classList.toggle("btn-primary", selected);
          button.classList.toggle("btn-light-primary", !selected);
        }
      }
      search.addEventListener("input", () => {
        state.query = search.value.trim();
        render();
      });
      category.addEventListener("change", () => {
        state.category = category.value;
        render();
      });
      for (const button of buttons)
        button.addEventListener("click", () => {
          state.scope = button.dataset.mobileAddonScope;
          render();
        });
      render();
    }

    App.request("/api/addons")
      .then(response => {
        if (!root.isConnected) return;
        const items = response.data || [];
        initMobile(items);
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
