"use strict";
/** Read-only web/PWA dashboard, one BFF request with independent card results. */
(() => {
  if (window.__ismd5MobileDashboard) return;
  window.__ismd5MobileDashboard = true;
  const t = (key, vars) => App.t(["mobile", key].join("."), vars);
  const money = value =>
    new Intl.NumberFormat(document.documentElement.lang || "vi", {
      style: "currency",
      currency: "VND",
      maximumFractionDigits: 0
    }).format(value);
  let generation = 0;
  let addonGeneration = 0;
  let otherCardsFailed = false;
  let addonsFailed = false;
  let busy = false;
  let dashboardController = null;
  let dashboardHost = null;
  const node = (tag, text, className) => {
    const el = document.createElement(tag);
    el.textContent = text || "";
    if (className) el.className = className;
    return el;
  };
  // Built-in Font Awesome icons ship with Metronic; no extra dependency.
  function addonIcon(item) {
    const name = String(item.id || "") + " " + String(item.name || "");
    if (/profile|personal|hồ sơ/i.test(name)) return "fa-user";
    if (/crawl|scrap|website/i.test(name)) return "fa-globe";
    if (/osint|sherlock|search|tra cứu/i.test(name)) return "fa-magnifying-glass";
    if (/voice|audio|tts|speech|giọng/i.test(name)) return "fa-microphone";
    if (/qr|barcode/i.test(name)) return "fa-qrcode";
    if (/url|link|short|liên kết/i.test(name)) return "fa-link";
    if (/file|upload|storage|tệp/i.test(name)) return "fa-folder-open";
    if (/note|ghi chú/i.test(name)) return "fa-note-sticky";
    return "fa-table-cells-large";
  }
  const read = async (url, signal) => (await App.request(url, { signal })).data;
  const active = (host, token) => token === generation && host.isConnected && location.pathname === "/app";
  const text = (host, selector, value) => {
    const el = host.querySelector(selector);
    if (el) el.textContent = value;
  };

  async function load() {
    const host = document.querySelector("[data-mobile-dashboard]");
    if (!host || busy) return;
    dashboardHost = host;
    const token = ++generation;
    const addonToken = ++addonGeneration;
    busy = true;
    const controller = new AbortController();
    dashboardController = controller;
    const retry = host.querySelector("[data-mobile-dashboard-retry]");
    retry.hidden = true;
    let result;
    try {
      result = await read("/api/bff/v1/web/dashboard", controller.signal);
    } catch {
      result = {};
    }
    const settled = ["wallet", "cart", "affiliate", "addons"].map(key =>
      result?.[key]?.status === "ok" ? { status: "fulfilled", value: result[key].data } : { status: "rejected" }
    );
    if (!active(host, token)) return;
    if (dashboardController === controller) dashboardController = null;
    busy = false;
    const [wallet, cart, affiliate, addons] = settled;
    const validNumber = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
    let failures = 0;

    if (wallet.status === "fulfilled" && validNumber(wallet.value?.balance)) {
      text(host, "[data-mobile-wallet-balance]", money(wallet.value.balance));
      text(host, "[data-mobile-wallet-status]", t("wallet_updated"));
    } else {
      failures++;
      text(host, "[data-mobile-wallet-balance]", "—");
      text(host, "[data-mobile-wallet-status]", t("unavailable"));
    }
    if (cart.status === "fulfilled" && validNumber(cart.value?.quantity)) {
      const quantity = cart.value.quantity;
      text(host, "[data-mobile-cart-count]", String(quantity));
      text(host, "[data-mobile-cart-status]", money(cart.value.total || 0));
    } else {
      failures++;
      text(host, "[data-mobile-cart-count]", "—");
      text(host, "[data-mobile-cart-status]", t("unavailable"));
    }
    if (affiliate.status === "fulfilled" && validNumber(affiliate.value?.users)) {
      text(host, "[data-mobile-referrals]", String(affiliate.value.users));
      text(host, "[data-mobile-affiliate-status]", t("affiliate_clicks", { count: affiliate.value.clicks || 0 }));
    } else {
      failures++;
      text(host, "[data-mobile-referrals]", "—");
      text(host, "[data-mobile-affiliate-status]", t("unavailable"));
    }

    otherCardsFailed = failures > 0;
    if (addonToken === addonGeneration) renderAddons(host, addons.value);
    else retry.hidden = !otherCardsFailed && !addonsFailed;
  }

  function renderAddons(host, addons) {
    const list = host.querySelector("[data-mobile-addons-list]");
    list.replaceChildren();
    addonsFailed = !Array.isArray(addons?.items);
    if (!addonsFailed) {
      const enabled = addons.items
        .filter(
          item =>
            item.userEnabled === true &&
            typeof item.name === "string" &&
            typeof item.href === "string" &&
            /^\/addons\/[a-z0-9-]+$/i.test(item.href)
        )
        .sort(
          (a, b) =>
            Number(b.pinned === true) - Number(a.pinned === true) ||
            new Date(b.lastOpenedAt || 0) - new Date(a.lastOpenedAt || 0)
        );
      for (const item of enabled.slice(0, 4)) {
        const link = node(
          "a",
          "",
          "d-flex align-items-start gap-3 py-3 text-gray-900 text-decoration-none border-bottom"
        );
        link.href = item.href;
        const icon = node("span", "", "symbol symbol-40px flex-shrink-0");
        const iconBody = node("span", "", "symbol-label bg-light-primary rounded-3");
        const iconGlyph = node("i", "", "fa-solid " + addonIcon(item) + " fs-2 text-primary");
        iconGlyph.setAttribute("aria-hidden", "true");
        iconBody.append(iconGlyph);
        icon.append(iconBody);
        const words = node("span", "", "flex-grow-1 min-w-0");
        if (item.pinned === true) {
          const pinned = node("i", "", "fa-solid fa-thumbtack fs-7 text-primary ms-2");
          pinned.setAttribute("aria-hidden", "true");
          iconBody.append(pinned);
        }
        words.append(node("strong", item.name, "d-block fs-6 mobile-addon-wrap"));
        if (item.description) words.append(node("span", item.description, "text-muted fs-8 d-block mobile-addon-wrap"));
        const arrow = node("i", "", "fa-solid fa-arrow-right fs-5 text-muted");
        arrow.setAttribute("aria-hidden", "true");
        link.append(icon, words, arrow);
        list.append(link);
      }
      if (!enabled.length) list.append(node("p", t("addons_empty"), "text-muted fs-7 mb-0"));
      text(host, "[data-mobile-addons-status]", t("addons_count", { count: addons.total ?? enabled.length }));
    } else {
      list.append(node("p", t("unavailable"), "text-muted fs-7 mb-0"));
      text(host, "[data-mobile-addons-status]", "");
    }
    host.querySelector("[data-mobile-dashboard-retry]").hidden = !otherCardsFailed && !addonsFailed;
  }

  async function refreshAddons(event) {
    // Reconnect also reconciles financial cards. Registry changes only need the menu's shared read.
    const catalog = event?.detail?.catalog;
    if (!catalog || (event.detail.onConnect && !busy)) return load();
    const host = dashboardHost;
    if (!host) return;
    const token = generation;
    const addonToken = ++addonGeneration;
    let items;
    try {
      items = (await catalog).data;
    } catch {
      // Keep independent dashboard cards available and offer retry.
    }
    if (addonToken === addonGeneration && active(host, token)) renderAddons(host, { items });
  }

  // The AJAX router hydrates the fragment and fires app:page-loaded. No duplicate polling.
  window.addEventListener("app:page-unloading", () => {
    generation++;
    dashboardController?.abort();
    dashboardController = null;
    dashboardHost = null;
    otherCardsFailed = addonsFailed = false;
    busy = false;
  });
  window.addEventListener("app:page-loaded", event => {
    if (dashboardHost && dashboardHost === document.querySelector("[data-mobile-dashboard]")) return;
    dashboardController?.abort();
    generation++;
    busy = false;
    if (new URL(event.detail?.url || location.href, location.origin).pathname === "/app") load();
  });
  window.addEventListener("wallet:changed", load);
  window.addEventListener("shop:changed", load);
  window.addEventListener("affiliate:changed", load);
  window.addEventListener("addons:changed", refreshAddons);
  document.addEventListener("click", event => {
    if (event.target.closest("[data-mobile-dashboard-retry]")) load();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && location.pathname === "/app") load();
  });
  if (document.readyState === "loading")
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        if (!dashboardHost) load();
      },
      { once: true }
    );
  else load();
})();
