"use strict";
(() => {
  const node = (tag, text = "", cls = "") => {
    const e = document.createElement(tag);
    e.textContent = text;
    e.className = cls;
    return e;
  };
  const productKinds = { digital: "shop.digital", service: "shop.service", addon: "shop.addon" };
  const orderStates = { fulfilled: "shop.fulfilled", refunded: "shop.refunded" };
  const money = x =>
    new Intl.NumberFormat(document.documentElement.lang || "vi", {
      style: "currency",
      currency: "VND",
      maximumFractionDigits: 0
    }).format(x);

  const button = (label, handler) => {
    const b = node("button", label, "btn btn-sm btn-light-primary");
    b.type = "button";
    b.addEventListener("click", handler);
    return b;
  };
  function create(host, { userId = "" } = {}) {
    let disposed = false,
      refreshing = null,
      dirty = false,
      busy = false,
      view = new URLSearchParams(location.search).get("tab") || "catalog",
      cart = null,
      productsPager = null,
      productsActive = false,
      ordersPager = null,
      ordersActive = false;
    if (!["catalog", "cart", "orders"].includes(view)) view = "catalog";
    const reads = new Set();
    const toast = (...args) => {
      if (!disposed) App.toast(...args);
    };
    const request = async (url, options = {}) => {
      if (disposed) throw new DOMException("View disposed", "AbortError");
      if (options.method && !["GET", "HEAD"].includes(options.method)) return (await App.request(url, options)).data;
      const controller = new AbortController(),
        abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
      reads.add(controller);
      try {
        return (await App.request(url, { ...options, signal: controller.signal })).data;
      } finally {
        reads.delete(controller);
        options.signal?.removeEventListener("abort", abort);
      }
    };
    const base = "/api/shop";
    const storageKey = "shop-checkout:" + userId;
    let pending = null;
    try {
      pending = JSON.parse(sessionStorage.getItem(storageKey) || "null");
    } catch (_) {}
    host.replaceChildren();
    const tabs = node("nav", "", "nav nav-tabs nav-line-tabs nav-line-tabs-2x fs-6 gap-3 mb-5"),
      body = node("div"),
      ordersList = node("div", "", "d-flex flex-column gap-3"),
      productsList = node("div", "", "d-flex flex-column gap-3");
    ordersList.dataset.ui3ShopOrders = "1";
    productsList.dataset.ui3ShopProducts = "1";
    tabs.setAttribute("role", "tablist");
    tabs.dataset.uiTablist = "";
    for (const [key, label] of [
      ["catalog", App.t("shop.catalog")],
      ["cart", App.t("shop.cart")],
      ["orders", App.t("shop.orders")]
    ]) {
      const url = new URL(location.href);
      url.searchParams.set("tab", key);
      const b = node("a", label, "nav-link");
      b.href = url.href;
      b.setAttribute("role", "tab");
      b.dataset.shopTab = key;
      tabs.append(b);
    }
    const reload = button(App.t("shop.refresh"), () => refresh().catch(fail));
    const toolbar = node("div", "", "d-flex justify-content-end mb-3");
    toolbar.append(reload);
    host.append(toolbar, tabs, body);
    function syncTabs() {
      for (const tab of tabs.querySelectorAll("[data-shop-tab]")) {
        const active = tab.dataset.shopTab === view;
        tab.classList.toggle("active", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
      }
    }
    syncTabs();
    App.ui?.mount(tabs);
    const fail = e => {
      if (!disposed) toast(e.message || App.t("shop.failed"), true);
    };
    async function mutateCart(items) {
      if (busy || pending || disposed) return;
      busy = true;
      try {
        cart = await request(base + "/cart", { method: "PUT", body: { revision: cart.revision, items } });
        toast(App.t("shop.saved"));
        await refresh();
      } catch (e) {
        fail(e);
        await refresh().catch(fail);
      } finally {
        busy = false;
        render();
      }
    }
    async function buy() {
      if (busy || disposed || (!pending && !cart?.available)) return;
      const accepted = pending || { revision: cart.revision, quoteHash: cart.quoteHash, displayTotal: cart.total };
      busy = true;
      render();
      try {
        if (!pending && !(await App.confirm(App.t("shop.confirm_payment", { amount: money(accepted.displayTotal) }))))
          return;
        if (!(await App.ensureRecentAuth())) return;
        if (disposed) return;
        if (!pending) {
          pending = {
            revision: accepted.revision,
            quoteHash: accepted.quoteHash,
            idempotencyKey: crypto.randomUUID(),
            displayTotal: accepted.displayTotal
          };
          sessionStorage.setItem(storageKey, JSON.stringify(pending));
        }
        await request(base + "/checkout", { method: "POST", body: pending });
        sessionStorage.removeItem(storageKey);
        pending = null;
        toast(App.t("shop.paid"));
        view = "orders";
        await refresh();
      } catch (e) {
        if (pending && [400, 404, 409, 422].includes(e.status)) {
          sessionStorage.removeItem(storageKey);
          pending = null;
        }
        fail(e);
        await refresh().catch(fail);
      } finally {
        busy = false;
        render();
      }
    }
    function renderProduct(p) {
      const card = node("article", "", "card card-body mb-4");
      card.dataset.shopProduct = p.id;
      card.append(
        node("h2", p.name, "fs-4 text-break"),
        node("p", p.description, "text-break"),
        node("strong", money(p.price), "fs-3 text-primary"),
        node(
          "p",
          App.t(productKinds[p.kind]) + (p.days ? " · " + App.t("shop.duration", { days: p.days }) : ""),
          "text-muted fs-7"
        )
      );
      const add = button(App.t("shop.add_cart"), () =>
        mutateCart(
          cart.items.some(i => i.productId === p.id)
            ? cart.items.map(i => ({ productId: i.productId, quantity: i.quantity }))
            : [
                ...cart.items.map(i => ({ productId: i.productId, quantity: i.quantity })),
                { productId: p.id, quantity: 1 }
              ]
        )
      );
      add.dataset.shopAdd = "1";
      add.disabled = busy || !!pending;
      card.append(add);
      productsList.append(card);
    }
    productsPager = App.ui.remoteTable({
      target: productsList,
      mode: "cursor",
      limit: 20,
      isActive: () => productsActive && !disposed && host.isConnected && view === "catalog",
      fetchPage: async ({ cursor, limit, signal }) => {
        const query = new URLSearchParams({ limit: String(limit) });
        if (cursor) query.set("before", cursor);
        return request(base + "/products?" + query, { signal });
      },
      append: items => items.forEach(renderProduct),
      onEmpty: () => productsList.append(node("p", App.t("shop.empty_products"), "text-muted")),
      onError: fail
    });
    function renderOrder(order) {
      const card = node("article", "", "card card-body mb-4");
      card.dataset.shopOrder = order.id;
      card.append(
        node("h2", order.reference, "fs-5 text-break"),
        node("p", App.formatDateTime(order.createdAt), "text-muted fs-7"),
        node("strong", money(order.total), "fs-3 text-primary"),
        node("span", App.t(orderStates[order.status]), "badge badge-light-primary align-self-start my-3")
      );
      for (const item of order.items) {
        card.append(node("h3", item.name + " × " + item.quantity, "fs-5 text-break"));
        if (item.expiresAt)
          card.append(node("p", App.t("shop.expires") + " " + App.formatDateTime(item.expiresAt), "text-muted fs-7"));
        if (item.delivery) {
          const delivery = node("p", item.delivery, "text-break");
          delivery.style.whiteSpace = "pre-wrap";
          delivery.dataset.shopDelivery = "1";
          card.append(delivery);
        }
        if (item.kind === "addon" && order.status === "fulfilled") {
          const link = node("a", App.t("shop.open_addon"), "btn btn-sm btn-light-primary align-self-start");
          link.href = "/addons/" + encodeURIComponent(item.addon);
          card.append(link);
        }
      }
      if (order.refundReason) card.append(node("p", order.refundReason, "text-break"));
      ordersList.append(card);
    }
    ordersPager = App.ui.remoteTable({
      target: ordersList,
      mode: "cursor",
      limit: 20,
      isActive: () => ordersActive && !disposed && host.isConnected && view === "orders",
      fetchPage: async ({ cursor, signal }) => {
        const query = new URLSearchParams();
        if (cursor) query.set("before", cursor);
        const result = await request(base + "/orders" + (query.size ? "?" + query : ""), { signal });
        return { items: result.items, nextCursor: result.next };
      },
      append: items => items.forEach(renderOrder),
      onEmpty: () => ordersList.append(node("p", App.t("shop.empty_orders"), "text-muted")),
      onError: fail
    });
    function render() {
      if (disposed) return;
      syncTabs();
      if (view !== "orders") body.replaceChildren();
      if (pending && view !== "orders")
        body.append(node("p", App.t("shop.pending_hint", { amount: money(pending.displayTotal) }), "text-muted mb-5"));
      if (view === "catalog") {
        body.append(productsList);
      } else if (view === "cart") {
        if (cart?.limitsExceeded) body.append(node("p", App.t("shop.total_limit"), "text-danger"));
        if (!cart?.items.length) body.append(node("p", App.t("shop.empty_cart"), "text-muted"));
        for (const item of cart?.items || []) {
          const card = node("article", "", "card card-body mb-4");
          card.dataset.shopCartItem = item.productId;
          card.append(
            node("h2", item.name, "fs-5 text-break"),
            node("p", App.t("shop.line", { quantity: item.quantity, amount: money(item.subtotal) }))
          );
          if (!item.available) card.append(node("p", App.t("shop.unavailable"), "text-danger"));
          const actions = node("div", "", "d-flex gap-2");
          if (item.kind === "digital")
            actions.append(
              button(App.t("shop.quantity"), async () => {
                if (pending || busy) return;
                const value = await App.prompt(App.t("shop.quantity"), String(item.quantity));
                if (value === null || value === false || value === undefined) return;
                const n = Number(value);
                if (!Number.isSafeInteger(n) || n < 1 || n > 99) {
                  toast(App.t("shop.invalid_cart"), true);
                  return;
                }
                await mutateCart(
                  cart.items.map(i => ({
                    productId: i.productId,
                    quantity: i.productId === item.productId ? n : i.quantity
                  }))
                );
              })
            );
          actions.append(
            button(App.t("shop.remove"), () =>
              mutateCart(
                cart.items
                  .filter(i => i.productId !== item.productId)
                  .map(i => ({ productId: i.productId, quantity: i.quantity }))
              )
            )
          );
          for (const b of actions.children) b.disabled = busy || !!pending;
          card.append(actions);
          body.append(card);
        }
        body.append(
          node(
            "strong",
            App.t("shop.total") + ": " + money(pending?.displayTotal ?? cart?.total ?? 0),
            "fs-3 d-block my-5"
          )
        );
        const checkout = button(App.t(pending ? "shop.retry" : "shop.checkout"), buy);
        checkout.className = "btn btn-sm btn-primary";
        checkout.dataset.shopCheckout = "1";
        checkout.disabled = busy || (!pending && !cart?.available);
        body.append(checkout);
      } else if (!body.contains(ordersList)) {
        body.replaceChildren(ordersList);
      }
    }
    async function refresh() {
      dirty = true;
      if (refreshing) return refreshing;
      refreshing = (async () => {
        do {
          dirty = false;
          if (view !== "orders") {
            cart = await request(base + "/cart");
            if (disposed) return;
            if (cart.userId !== userId) {
              location.reload();
              return;
            }
          }
          render();
          if (view === "orders") {
            ordersActive = true;
            await ordersPager.reload();
          } else if (view === "catalog") {
            productsActive = true;
            await productsPager.reload();
          }
        } while (dirty && !disposed);
      })();
      try {
        return await refreshing;
      } finally {
        refreshing = null;
      }
    }
    const changed = () => refresh().catch(fail);
    App.socket?.on("shop:changed", changed);
    App.socket?.on("connect", changed);
    return {
      refresh,
      cleanup() {
        disposed = true;
        App.ui?.unmount(tabs);
        for (const c of reads) c.abort();
        reads.clear();
        ordersPager?.destroy();
        productsPager?.destroy();
        App.socket?.off("shop:changed", changed);
        App.socket?.off("connect", changed);
      }
    };
  }
  window.ShopView = { create };
  function init() {
    const page = document.querySelector("[data-shop-page]");
    if (!page || page.dataset.ready) return;
    window.__shopCleanup?.();
    page.dataset.ready = "1";
    const view = create(page.querySelector("[data-shop-host]"), { userId: page.dataset.userId });
    const loaded = () => {
      if (!page.isConnected) cleanup();
    };
    let unregisterCleanup = () => {};
    function cleanup() {
      unregisterCleanup();
      view.cleanup();
      window.removeEventListener("app:page-loaded", loaded);
      if (window.__shopCleanup === cleanup) window.__shopCleanup = null;
    }
    window.__shopCleanup = cleanup;
    unregisterCleanup = App.onPageCleanup?.(cleanup) || (() => {});
    window.addEventListener("app:page-loaded", loaded);
    view.refresh().catch(e => {
      if (page.isConnected && e.name !== "AbortError") App.toast(e.message, true);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
  if (window.__shopInit) window.removeEventListener("app:page-loaded", window.__shopInit);
  window.__shopInit = init;
  window.addEventListener("app:page-loaded", init);
})();
