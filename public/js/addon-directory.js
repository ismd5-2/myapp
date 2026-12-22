"use strict";
/** Presentation shared by the directory, personal shortcuts and installation library. */
(() => {
  const identities = new Map([
    ["ai-voice-studio", ["media", "speaker", "violet"]],
    ["api-tools", ["developer", "message-programming", "blue"]],
    ["banking", ["productivity", "bank", "teal"]],
    ["developer-toolbox", ["developer", "code", "violet"]],
    ["domain-network", ["developer", "router", "blue"]],
    ["file-manager", ["productivity", "folder", "amber"]],
    ["food-order", ["productivity", "shop", "rose"]],
    ["internet-toolbox", ["developer", "element-11", "blue"]],
    ["media-studio", ["media", "scan-barcode", "rose"]],
    ["osint", ["research", "shield-search", "teal"]],
    ["personal-notes", ["productivity", "notepad-edit", "amber"]],
    ["personal-profile", ["productivity", "profile-user", "blue"]],
    ["photo-album", ["media", "picture", "rose"]],
    ["quick-share", ["productivity", "share", "teal"]],
    ["telegram-bot", ["productivity", "send", "blue"]],
    ["url-shortener", ["developer", "disconnect", "violet"]],
    ["website-crawler", ["developer", "cloud-download", "teal"]],
    ["website-inspector", ["developer", "search-list", "blue"]],
    ["website-monitor", ["developer", "pulse", "teal"]]
  ]);
  const identity = id => identities.get(id) || ["other", "category", "blue"];
  function node(tag, text = "", classes = "") {
    const element = document.createElement(tag);
    element.className = classes;
    element.textContent = text;
    return element;
  }
  function icon(name) {
    const element = node("i", "", "ki-outline ki-" + name);
    element.setAttribute("aria-hidden", "true");
    return element;
  }
  function emblem(id) {
    const [, name, tone] = identity(id);
    const element = node("span", "", "addon-emblem addon-" + tone);
    element.append(icon(name));
    return element;
  }
  const current = document.querySelector(".addon-workspace");
  if (current) {
    current.querySelector("[data-addon-emblem]")?.replaceWith(emblem(current.dataset.addonPage));
    return;
  }

  const normalize = text =>
    String(text || "")
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d");
  const searchText = item =>
    normalize([item, ...(item.members || [])].flatMap(entry => [entry.name, entry.id, entry.description]).join(" "));
  function empty(host, message, label, action) {
    const box = node("div", "", "card addon-empty");
    box.append(icon(action ? "magnifier" : "category"), node("p", message, "mb-0"));
    if (action) {
      const button = node("button", label, "btn btn-sm btn-light-primary");
      button.type = "button";
      button.addEventListener("click", action);
      box.append(button);
    }
    host.replaceChildren(box);
  }
  function updateScope(button, active, count) {
    button.setAttribute("aria-pressed", String(active));
    button.classList.toggle("active", active);
    button.querySelector("[data-scope-count]").textContent = count;
  }
  // Keep filters on the current history entry, including AJAX back/forward.
  function restoreFilters(search, buttons, select) {
    const state = history.state?.addonFilters;
    if (state?.path !== location.pathname) return "all";
    search.value = state.query;
    if (select && [...select.options].some(option => option.value === state.category)) select.value = state.category;
    return buttons.some(button => (button.dataset.mobileAddonScope || button.dataset.exampleScope) === state.scope)
      ? state.scope
      : "all";
  }
  function rememberFilters(search, scope, select) {
    const addonFilters = { path: location.pathname, scope, query: search.value, category: select?.value };
    history.replaceState({ ...history.state, addonFilters }, "");
  }
  window.AddonDirectory = {
    restoreFilters,
    rememberFilters,
    node,
    icon,
    emblem,
    category: id => identity(id)[0],
    normalize,
    searchText,
    empty,
    updateScope
  };
})();
