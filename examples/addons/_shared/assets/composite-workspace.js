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
    shell.className = "tool-space tool-suite";
    navCard.className = "card tool-picker";
    const full = config.tools.length > 3;
    if (full) shell.classList.add("tool-suite-many");
    const navBody = document.createElement("div");
    navBody.className = "tool-picker-body";
    const nav = document.createElement("div");
    nav.className = "nav tool-nav";
    nav.id = "tool-list-" + ++sequence;
    nav.setAttribute("aria-label", t("Công cụ", "Tools"));
    const chooser = document.createElement("button");
    chooser.className = "btn btn-sm tool-chooser";
    chooser.type = "button";
    chooser.setAttribute("aria-controls", nav.id);
    const currentName = document.createElement("span");
    const chooseLabel = document.createElement("span");
    chooseLabel.textContent = t("Chọn công cụ", "Choose tool");
    const arrow = document.createElement("i");
    arrow.className = "ki-outline ki-down";
    arrow.setAttribute("aria-hidden", "true");
    chooser.append(currentName, chooseLabel, arrow);
    function expand(value) {
      chooser.setAttribute("aria-expanded", String(value));
      navCard.classList.toggle("tool-expanded", value);
    }
    expand(false);
    chooser.addEventListener("click", () => expand(chooser.getAttribute("aria-expanded") !== "true"));
    navCard.addEventListener("keydown", event => {
      if (event.key === "Escape" && chooser.offsetWidth) {
        expand(false);
        chooser.focus();
      }
    });
    if (full) navBody.append(chooser);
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
      currentName.textContent = tab.textContent;
      if (full && chooser.offsetWidth) {
        const wasOpen = chooser.getAttribute("aria-expanded") === "true";
        expand(false);
        if (wasOpen) chooser.focus();
      }
      if (tab.getAttribute("aria-selected") === "true" && host.querySelector("[data-addon-page]")) return;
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
      const loading = document.createElement("div");
      loading.className = "tool-status";
      loading.setAttribute("role", "status");
      loading.textContent = t("Đang mở công cụ…", "Opening tool…");
      host.replaceChildren(loading);
      host.setAttribute("aria-busy", "true");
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
        host.replaceChildren(child);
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
        alert.setAttribute("role", "alert");
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "btn btn-sm btn-light ms-3";
        retry.textContent = t("Thử lại", "Retry");
        retry.addEventListener("click", () => void open(tool, tab));
        alert.append(retry);
        host.replaceChildren(alert);
      } finally {
        if (active()) host.removeAttribute("aria-busy");
      }
    }

    const icons = {
      summary: "element-11",
      "domain-dns": "global",
      "ssl-checker": "shield-tick",
      "ip-lookup": "geolocation",
      "ping-tcp": "pulse",
      "http-status": "chart-line",
      "http-headers": "document",
      "port-checker": "setting-2",
      "redirect-tester": "arrow-right",
      "subnet-calculator": "calculator",
      "meta-checker": "text",
      "robots-sitemap": "map",
      "technology-detector": "setting-2",
      "website-screenshot": "picture",
      "source-viewer": "code",
      "uptime-monitor": "pulse",
      "dns-ssl-monitor": "shield-tick",
      "request-builder": "send",
      "webhook-tester": "notification",
      "email-tools": "sms",
      "image-tools": "picture",
      "favicon-generator": "abstract-26",
      "qr-studio": "scan-barcode",
      "share-clipboard": "copy",
      "temporary-file-share": "folder",
      pastebin: "code"
    };
    for (const tool of config.tools || []) {
      const tab = document.createElement("a");
      tab.href = "#" + encodeURIComponent(tool.id);
      tab.className = "nav-link";
      tab.id = "composite-tab-" + ++sequence;
      tab.textContent = vi ? tool.name[0] : tool.name[1] || tool.name[0];
      const icon = document.createElement("i");
      icon.className = "ki-outline ki-" + (icons[tool.id] || "element-11");
      icon.setAttribute("aria-hidden", "true");
      tab.prepend(icon);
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
      if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? tabs.length - 1
            : (index + (["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1) + tabs.length) % tabs.length;
      tabs.forEach((tab, i) => {
        tab.tabIndex = i === next ? 0 : -1;
      });
      tabs[next].focus();
    });
    const first = nav.querySelector('[role="tab"]');
    if (first) first.click();
  }

  window.CompositeUtility = { init, layout: 2 };
})();
