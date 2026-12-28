"use strict";
/** One permission-filtered catalog and one set of account preferences across breakpoints. */
(() => {
  function init() {
    const root = document.querySelector("[data-addon-catalog], [data-addon-manage]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    const { node, icon, emblem, normalize, category, searchText, empty, updateScope, card } = window.AddonDirectory;
    const catalog = root.hasAttribute("data-addon-catalog");
    const list = root.querySelector("[data-addon-list], [data-addon-manage-list]");
    const search = root.querySelector("[data-mobile-addon-search]");
    const select = root.querySelector("[data-mobile-addon-category]");
    const count = root.querySelector("[data-mobile-addon-count]");
    const status = root.querySelector("[data-mobile-addon-status]");
    const buttons = [...root.querySelectorAll("[data-mobile-addon-scope]")];
    const t = (key, vars) => App.t(["mobile_addons", key].join("."), vars);
    const signal = App.pageLifecycle().signal;
    const active = () => root.isConnected && !signal.aborted;
    const href = item => "/addons/" + encodeURIComponent(item.id);
    const scopes = {
      all: () => true,
      enabled: item => item.userEnabled,
      pinned: item => item.userEnabled && item.pinned
    };
    let scope = window.AddonDirectory.restoreFilters(search, buttons, select);
    let items = [];
    let loaded = false;
    let pendingRead;

    async function change(item, field, desired, wrap) {
      if (item.saving) return;
      item.saving = true;
      const { toggle, pin } = item;
      toggle.disabled = pin.disabled = true;
      try {
        const path = "/api/addons/" + encodeURIComponent(item.id) + (field === "pinned" ? "/pinned" : "/enabled");
        const response = await App.request(path, { method: "POST", body: { [field]: desired } });
        if (field === "pinned") item.pinned = response.data.pinned === true;
        else item.userEnabled = response.data.enabled === true;
        window.dispatchEvent(new CustomEvent("addons:changed"));
        if (!active()) return;
        // A registry read started before this write may contain older preferences.
        if (pendingRead) void load();
        const message =
          field === "pinned"
            ? t("pinned_saved")
            : item.userEnabled
              ? App.t("frontend.addon_catalog.added_to_quick_menu")
              : App.t("frontend.addon_catalog.hidden_from_quick_menu_2");
        App.actionNotice(wrap, message);
      } catch (error) {
        if (active()) App.toast(error.message, true);
      } finally {
        item.saving = false;
        if (active()) {
          sync(item);
          render();
        }
      }
    }

    function sync(item) {
      const { toggle, pin, userEnabled } = item;
      const pinned = scopes.pinned(item);
      pin.disabled = !userEnabled;
      pin.title = t(!userEnabled ? "pin_first" : pinned ? "unpin" : "pin");
      pin.setAttribute("aria-label", pin.title + " · " + item.name);
      pin.setAttribute("aria-pressed", String(pinned));
      toggle.disabled = false;
      toggle.checked = userEnabled;
      toggle.parentElement.title = userEnabled
        ? App.t("frontend.addon_catalog.shown_in_quick_menu")
        : App.t("frontend.addon_catalog.hidden_from_quick_menu");
      if (!catalog)
        toggle.nextElementSibling.textContent = userEnabled
          ? App.t("frontend.addon_examples.enabled")
          : App.t("common.disabled");
    }

    function row(item) {
      const article = node("article", "", "addon-row bg-body border-bottom border-gray-300");
      const info = node("div", "", "min-w-0 flex-grow-1");
      const title = node("a", item.name, "text-hover-primary");
      title.href = href(item);
      const heading = node("h3");
      heading.append(title);
      info.append(heading, node("p", item.description, "text-gray-600 mb-0 mt-1"));
      const quick = node("label", "", "form-check form-switch form-check-custom form-check-solid");
      quick.append(item.toggle, node("span", "", "form-check-label fw-semibold"));
      article.append(emblem(item.id), info, item.pin, quick);
      return article;
    }

    function prepare(data) {
      const pin = node("button", "", "btn btn-sm btn-icon addon-pin");
      const toggle = node("input", "", "form-check-input");
      const item = { ...data, search: searchText(data), pin, toggle };
      pin.type = "button";
      pin.append(icon("pin"));
      pin.addEventListener("click", () => change(item, "pinned", !item.pinned, pin));
      toggle.type = "checkbox";
      toggle.setAttribute("aria-label", App.t("frontend.addon_manage.enable_utility", { name: item.name }));
      toggle.addEventListener("change", () => change(item, "enabled", toggle.checked, toggle.parentElement));
      item.element = catalog ? card(item, href(item), pin, toggle) : row(item);
      sync(item);
      return item;
    }

    function shortcuts(key, entries) {
      const section = root.querySelector("[data-mobile-addon-" + key + "-section]");
      section.hidden = !entries.length;
      section.querySelector("[data-mobile-addon-" + key + "-list]").replaceChildren(
        ...entries.map(item => {
          const link = node("a", "", "addon-shortcut");
          link.href = href(item);
          link.append(emblem(item.id), node("span", item.name));
          return link;
        })
      );
    }

    function reset() {
      search.value = "";
      select.value = "all";
      scope = "all";
      search.focus();
      applyFilters();
    }

    function applyFilters() {
      render();
      window.AddonDirectory.rememberFilters(search, scope, select);
    }

    function render() {
      if (!loaded || !active()) return;
      const query = normalize(search.value);
      const matches = items.filter(
        item => (select.value === "all" || category(item.id) === select.value) && item.search.includes(query)
      );
      for (const button of buttons) {
        const key = button.dataset.mobileAddonScope;
        updateScope(button, key === scope, matches.filter(scopes[key]).length);
      }
      const results = matches.filter(scopes[scope]);
      const visible = new Set(results);
      for (const item of items) item.element.classList.toggle("d-none", !visible.has(item));
      if (catalog)
        root.querySelector("[data-addon-heading]").textContent =
          scope === "all" ? App.t("addons.all") : t("scope_" + scope);
      count.textContent = t("count", { count: results.length });
      list.classList.toggle("d-none", !results.length);
      status.replaceChildren();
      if (!items.length) empty(status, App.t("frontend.addon_catalog.no_utilities_are_available"));
      else if (!results.length) empty(status, t("no_results"), App.t("addons.clear_filters"), reset);
      if (!catalog) {
        const highlights = scope === "all" && !query && select.value === "all";
        shortcuts("pinned", highlights ? items.filter(scopes.pinned).slice(0, 6) : []);
        const recent = highlights ? items.filter(item => item.userEnabled && item.lastOpenedAt) : [];
        shortcuts("recent", recent.sort((a, b) => new Date(b.lastOpenedAt) - new Date(a.lastOpenedAt)).slice(0, 4));
      }
    }

    const readCatalog = () => App.addonCatalog?.() ?? App.request("/api/addons", { signal });
    function retry() {
      if (!active()) return;
      window.dispatchEvent(new CustomEvent("addons:changed", { detail: { catalog: readCatalog() } }));
    }

    async function load(request = readCatalog()) {
      if (request === pendingRead) return;
      pendingRead = request;
      if (!loaded) {
        status.replaceChildren();
        App.skeleton.show(list, { compact: true, label: t("load") });
      }
      try {
        const response = await request;
        if (!active() || request !== pendingRead) return;
        const saving = new Map(items.filter(item => item.saving).map(item => [item.id, item]));
        items = (response.data || []).map(data => saving.get(data.id) || prepare(data));
        if (!loaded) App.skeleton.hide(list);
        list.replaceChildren(...items.map(item => item.element));
        loaded = true;
        render();
      } catch (error) {
        if (!active() || request !== pendingRead) return;
        empty(status, t("not_available"), t("try_again"), retry);
        App.toast(error.message, true);
      } finally {
        if (request === pendingRead) {
          pendingRead = null;
          if (!loaded) App.skeleton.hide(list);
        }
      }
    }

    window.addEventListener(
      "addons:changed",
      event => {
        if (event.detail?.catalog) void load(event.detail.catalog);
      },
      { signal }
    );
    search.addEventListener("input", applyFilters);
    select.addEventListener("change", applyFilters);
    for (const button of buttons)
      button.addEventListener("click", () => {
        scope = button.dataset.mobileAddonScope;
        applyFilters();
      });
    void load();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
