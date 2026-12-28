/** Keeps the User -> Utilities submenu in sync with the current account preferences. */
(() => {
  let generation = 0;
  let loadedHost = null;
  let pendingHost = null;

  // Share an in-flight read with the directory. Never reuse a completed account snapshot.
  let reading;
  App.addonCatalog = (force = false) => {
    const signal = App.pageLifecycle?.().signal;
    if (!force && reading && !reading.signal?.aborted) return reading.request;
    const request = App.request("/api/addons", { signal }).finally(() => {
      if (reading?.request === request) reading = null;
    });
    reading = { request, signal };
    return request;
  };

  async function refreshAddonMenu(force = false, catalog) {
    const host = document.querySelector("[data-user-addons-submenu]");
    if (force) loadedHost = null;
    if (!host || (!force && (host === loadedHost || (host === pendingHost && !reading?.signal?.aborted)))) return;

    const current = ++generation;
    pendingHost = host;
    let response;
    try {
      response = await (catalog ?? App.addonCatalog(force));
    } catch {
      return;
    } finally {
      if (current === generation) pendingHost = null;
    }
    if (current !== generation || !host.isConnected) return;

    loadedHost = host;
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

  window.addEventListener("addons:changed", event => refreshAddonMenu(true, event?.detail?.catalog));
  window.addEventListener("app:page-loaded", () => refreshAddonMenu());

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => refreshAddonMenu(), { once: true });
  } else {
    refreshAddonMenu();
  }
})();
