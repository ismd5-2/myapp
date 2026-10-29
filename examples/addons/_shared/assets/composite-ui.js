/**
 * Metronic workspace for a real composite utility.
 * One installed addon owns all tabs; component ids are only internal feature keys.
 */
(() => {
  const loaded = new Map();
  let sequence = 0;

  function script(url) {
    if (loaded.has(url)) return loaded.get(url);
    const pending = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-composite-src="' + CSS.escape(url) + '"]');
      if (existing?.dataset.loaded === "1") return resolve();
      const tag = existing || document.createElement("script");
      tag.dataset.compositeSrc = url;
      tag.src = url;
      tag.defer = true;
      tag.addEventListener(
        "load",
        () => {
          tag.dataset.loaded = "1";
          resolve();
        },
        { once: true }
      );
      tag.addEventListener(
        "error",
        () => {
          tag.remove();
          reject(new Error("Unable to load utility asset"));
        },
        { once: true }
      );
      if (!existing) document.head.append(tag);
    });
    loaded.set(url, pending);
    pending.catch(() => {
      if (loaded.get(url) === pending) loaded.delete(url);
    });
    return pending;
  }

  function resolveGlobal(path) {
    return String(path || "")
      .split(".")
      .filter(Boolean)
      .reduce((value, key) => value?.[key], window);
  }

  async function init(root, config) {
    if (!root?.isConnected || root.dataset.compositeReady === "1") return;
    root.dataset.compositeReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const shell = document.createElement("div");
    const navCard = document.createElement("div");
    navCard.className = "card mb-5";
    const navBody = document.createElement("div");
    navBody.className = "card-body py-4";
    const nav = document.createElement("div");
    nav.className = "nav nav-tabs nav-line-tabs flex-nowrap gap-2 overflow-auto pb-1";
    nav.setAttribute("role", "tablist");
    navBody.append(nav);
    navCard.append(navBody);

    const host = document.createElement("div");
    host.dataset.compositeHost = "1";
    host.id = "composite-panel-" + ++sequence;
    host.setAttribute("role", "tabpanel");
    let generation = 0;
    shell.append(navCard, host);
    mount.replaceChildren(shell);

    async function open(tool, tab) {
      const current = ++generation;
      const active = () => root.isConnected && current === generation;
      for (const item of nav.querySelectorAll('[role="tab"]')) {
        const selected = item === tab;
        item.classList.toggle("active", selected);
        item.setAttribute("aria-selected", String(selected));
        item.tabIndex = selected ? 0 : -1;
      }
      host.setAttribute("aria-labelledby", tab.id);
      for (const child of host.querySelectorAll(":scope > [data-addon-page]")) App.unmountAddon?.(child);
      App.ui?.unmount(host);
      host.replaceChildren();
      try {
        for (const asset of tool.assets || []) {
          await script("/api/addons/" + encodeURIComponent(config.id) + "/assets/" + asset);
          if (!active()) return;
        }
        if (!active()) return;
        const child = document.createElement("section");
        child.dataset.addonPage = tool.id;
        child.dataset.lang = root.dataset.lang || "vi";
        child.dataset.addonRevision = root.dataset.addonRevision || "";
        if (tool.apiBase) child.dataset.apiBase = tool.apiBase;
        if (tool.assetBase) child.dataset.assetBase = tool.assetBase;
        if (tool.sharePrefix) child.dataset.sharePrefix = tool.sharePrefix;
        const childMount = document.createElement("div");
        childMount.dataset.addonMount = "";
        child.append(childMount);
        const limitsJson = root.querySelector("[data-addon-limits-json]");
        if (limitsJson) child.append(limitsJson.cloneNode(true));
        host.append(child);
        const target = resolveGlobal(tool.global);
        if (!target || typeof target[tool.method || "init"] !== "function")
          throw new Error(t("Không thể mở chức năng này.", "Unable to open this tool."));
        const args = Array.isArray(tool.args) ? tool.args : [];
        await target[tool.method || "init"](child, ...args);
      } catch (error) {
        if (!active()) return;
        const alert = document.createElement("div");
        alert.className = "alert alert-danger mb-0";
        alert.textContent = error.message || String(error);
        host.replaceChildren(alert);
      }
    }

    for (const tool of config.tools || []) {
      const tab = document.createElement("a");
      tab.href = "#" + encodeURIComponent(tool.id);
      tab.className = "nav-link text-nowrap";
      tab.id = "composite-tab-" + ++sequence;
      tab.textContent = vi ? tool.name[0] : tool.name[1] || tool.name[0];
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", host.id);
      tab.setAttribute("aria-selected", "false");
      tab.tabIndex = -1;
      tab.addEventListener("click", event => {
        event.preventDefault();
        void open(tool, tab);
      });
      nav.append(tab);
    }
    nav.addEventListener("keydown", event => {
      const tabs = [...nav.querySelectorAll('[role="tab"]')];
      const index = tabs.indexOf(event.target);
      if (index < 0) return;
      if (event.key === " ") {
        event.preventDefault();
        tabs[index].click();
        return;
      }
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? tabs.length - 1
            : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      tabs.forEach((tab, i) => {
        tab.tabIndex = i === next ? 0 : -1;
      });
      tabs[next].focus();
    });
    const first = nav.querySelector('[role="tab"]');
    if (first) first.click();
  }

  window.CompositeUtility = { init };
})();
