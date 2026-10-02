/**
 * Metronic workspace for a real composite utility.
 * One installed addon owns all tabs; component ids are only internal feature keys.
 */
(() => {
  const loaded = new Map();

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
      tag.addEventListener("error", () => reject(new Error("Unable to load utility asset")), { once: true });
      if (!existing) document.head.append(tag);
    });
    loaded.set(url, pending);
    return pending;
  }

  function resolveGlobal(path) {
    return String(path || "")
      .split(".")
      .filter(Boolean)
      .reduce((value, key) => value?.[key], window);
  }

  async function init(root, config) {
    if (!root || root.dataset.compositeReady === "1") return;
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
    nav.className = "d-flex flex-nowrap gap-2 overflow-auto pb-1";
    nav.setAttribute("role", "tablist");
    navBody.append(nav);
    navCard.append(navBody);

    const host = document.createElement("div");
    host.dataset.compositeHost = "1";
    shell.append(navCard, host);
    mount.replaceChildren(shell);

    async function open(tool, button) {
      for (const item of nav.querySelectorAll("button")) item.classList.toggle("btn-primary", item === button);
      for (const item of nav.querySelectorAll("button")) item.classList.toggle("btn-light-primary", item !== button);
      button.disabled = true;
      host.replaceChildren();
      try {
        for (const asset of tool.assets || [])
          await script("/api/addons/" + encodeURIComponent(config.id) + "/assets/" + asset);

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
        host.append(child);

        const target = resolveGlobal(tool.global);
        if (!target || typeof target[tool.method || "init"] !== "function")
          throw new Error(t("Không thể mở chức năng này.", "Unable to open this tool."));
        const args = Array.isArray(tool.args) ? tool.args : [];
        await target[tool.method || "init"](child, ...args);
      } catch (error) {
        const alert = document.createElement("div");
        alert.className = "alert alert-danger mb-0";
        alert.textContent = error.message || String(error);
        host.replaceChildren(alert);
      } finally {
        button.disabled = false;
      }
    }

    for (const tool of config.tools || []) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-sm btn-light-primary flex-shrink-0";
      button.textContent = vi ? tool.name[0] : tool.name[1] || tool.name[0];
      button.addEventListener("click", () => open(tool, button));
      nav.append(button);
    }

    const first = nav.querySelector("button");
    if (first) first.click();
  }

  window.CompositeUtility = { init };
})();
