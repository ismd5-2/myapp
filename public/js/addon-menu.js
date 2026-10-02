/** Keeps the User -> Utilities submenu in sync with the current account preferences. */
(() => {
  let generation = 0;

  async function refreshAddonMenu() {
    const host = document.querySelector("[data-user-addons-submenu]");
    if (!host) return;

    const current = ++generation;
    let response;
    try {
      response = await App.request("/api/addons");
    } catch {
      return;
    }
    if (current !== generation || !host.isConnected) return;

    for (const old of host.querySelectorAll("[data-addon-shortcut]")) old.remove();

    const items = (response.data || [])
      .filter(item => item.userEnabled === true)
      .sort(
        (a, b) =>
          new Date(b.lastOpenedAt || 0).getTime() - new Date(a.lastOpenedAt || 0).getTime() ||
          String(a.name).localeCompare(String(b.name))
      );

    for (const item of items) {
      const wrapper = document.createElement("div");
      wrapper.className = "menu-item px-3";
      wrapper.dataset.addonShortcut = item.id;

      const link = document.createElement("a");
      link.className = "menu-link px-5";
      link.href = item.href || "/addons/" + encodeURIComponent(item.id);
      link.textContent = item.name;
      wrapper.append(link);
      host.append(wrapper);
    }
  }

  window.addEventListener("addons:changed", refreshAddonMenu);
  window.addEventListener("app:page-loaded", refreshAddonMenu);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", refreshAddonMenu, { once: true });
  } else {
    refreshAddonMenu();
  }
})();
