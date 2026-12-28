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
  const checkoutRejections = new Set([
    "shop.invalid_checkout",
    "shop.stale",
    "shop.unavailable",
    "shop.total_limit",
    "shop.already_owned",
    "shop.addon_unavailable",
    "wallet.insufficient_balance"
  ]);
  const depositPath = "/wallet/deposits?return=shop";
  const objectId = /^[a-f0-9]{24}$/i;
  const shopPath = params => "/shop?" + new URLSearchParams(params);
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
  const link = (label, href, classes = "btn btn-sm btn-light-primary") => {
    const anchor = node("a", label, classes);
    anchor.href = href;
    return anchor;
  };
  function create(host, { userId = "" } = {}) {
    const params = new URLSearchParams(location.search);
    const productId = params.get("product");
    const receiptId = params.get("order");
    const search = (params.get("q") || "").slice(0, 100);
    const kind = Object.hasOwn(productKinds, params.get("kind")) ? params.get("kind") : "";
    const category = objectId.test(params.get("category") || "") ? params.get("category") : "";
    const catalogParams = new URLSearchParams({ tab: "catalog" });
    if (search.trim()) catalogParams.set("q", search.trim());
    if (kind) catalogParams.set("kind", kind);
    if (category) catalogParams.set("category", category);
    let disposed = false,
      refreshing = null,
      dirty = false,
      busy = false,
      view = params.get("tab") || "catalog",
      cart = null,
      notice = "",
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
    const emptyNotice = key => {
      const notice = node("p", App.t(key), "shop-empty text-muted");
      const icon = node("i", "", "ki-outline ki-package");
      icon.setAttribute("aria-hidden", "true");
      notice.prepend(icon);
      return notice;
    };
    const tabs = node("nav", "", "nav nav-tabs nav-line-tabs nav-line-tabs-2x fs-6 gap-3"),
      body = node("div"),
      ordersList = node("div", "", "d-flex flex-column gap-3"),
      productsList = node("div", "", productId ? "" : "shop-product-grid");
    ordersList.dataset.ui3ShopOrders = "1";
    productsList.dataset.ui3ShopProducts = "1";
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", App.t("shop.title"));
    tabs.dataset.uiTablist = "";
    for (const [key, label] of [
      ["catalog", App.t("shop.catalog")],
      ["cart", App.t("shop.cart")],
      ["orders", App.t("shop.orders")]
    ]) {
      const b = link(label, key === "catalog" ? shopPath(catalogParams) : shopPath({ tab: key }), "nav-link");
      b.setAttribute("role", "tab");
      b.dataset.shopTab = key;
      tabs.append(b);
    }
    const reload = button(App.t("shop.refresh"), () => refresh().catch(fail));
    reload.dataset.shopRefresh = "";
    const toolbar = node("div", "", "d-flex justify-content-end gap-2");
    toolbar.append(reload);
    const filters = node("div", "", "offcanvas-lg offcanvas-end mb-4");
    filters.id = "shop-catalog-filters";
    filters.tabIndex = -1;
    filters.setAttribute("aria-labelledby", "shop-catalog-filter-title");
    const filterHeading = node("h2", App.t("shop.filters"), "offcanvas-title fs-4");
    filterHeading.id = "shop-catalog-filter-title";
    const closeFilters = node("button", "", "btn-close");
    closeFilters.type = "button";
    closeFilters.setAttribute("aria-label", App.t("mobile.close"));
    closeFilters.dataset.bsDismiss = "offcanvas";
    closeFilters.dataset.bsTarget = "#" + filters.id;
    const drawerHeader = node("div", "", "offcanvas-header");
    drawerHeader.append(filterHeading, closeFilters);
    const filterForm = node("form", "", "offcanvas-body d-flex flex-wrap align-items-end gap-3");
    filterForm.setAttribute("role", "search");
    const searchLabel = node("label", App.t("shop.search"), "form-label flex-grow-1 mb-0");
    const searchInput = node("input", "", "form-control mt-2");
    searchInput.name = "q";
    searchInput.type = "search";
    searchInput.maxLength = 100;
    searchInput.value = search;
    searchLabel.append(searchInput);
    const kindLabel = node("label", App.t("shop.kind"), "form-label mb-0");
    const kindSelect = node("select", "", "form-select mt-2");
    kindSelect.name = "kind";
    kindSelect.dataset.uiNative = "";
    for (const [value, label] of [["", "shop.all_kinds"], ...Object.entries(productKinds)]) {
      const option = node("option", App.t(label));
      option.value = value;
      kindSelect.append(option);
    }
    kindSelect.value = kind;
    kindLabel.append(kindSelect);
    const categoryLabel = node("label", App.t("shop.category"), "form-label mb-0");
    const categorySelect = node("select", "", "form-select mt-2");
    categorySelect.name = "category";
    categorySelect.dataset.uiNative = "";
    categoryLabel.append(categorySelect);
    const allCategories = node("option", App.t("shop.category_all"));
    allCategories.value = "";
    categorySelect.append(allCategories);
    if (category) {
      const selected = node("option", category);
      selected.value = category;
      categorySelect.append(selected);
      categorySelect.value = category;
    }
    async function loadCategories() {
      let cursor = null,
        count = 0;
      const options = [allCategories];
      do {
        const page = await request(
          base + "/categories?" + new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) })
        );
        if (disposed) return;
        for (const item of page.items) {
          const option = node("option", item.name);
          option.value = item.id;
          options.push(option);
        }
        count += page.items.length;
        cursor = page.nextCursor;
        if (count >= 1000 && cursor) throw new Error(App.t("frontend.trash.category_limit"));
      } while (cursor);
      const chosen = categorySelect.value;
      if (chosen && !options.some(option => option.value === chosen)) {
        const option = node("option", App.t("shop.category_unavailable"));
        option.value = chosen;
        options.push(option);
      }
      categorySelect.replaceChildren(...options);
      categorySelect.value = chosen;
    }
    const apply = node("button", App.t("shop.search"), "btn btn-primary");
    apply.type = "submit";
    filterForm.append(searchLabel, kindLabel, categoryLabel, apply);
    filterForm.addEventListener("submit", event => {
      event.preventDefault();
      const next = new URLSearchParams({ tab: "catalog" });
      if (searchInput.value.trim()) next.set("q", searchInput.value.trim());
      if (kindSelect.value) next.set("kind", kindSelect.value);
      if (categorySelect.value) next.set("category", categorySelect.value);
      const drawer = window.bootstrap?.Offcanvas?.getInstance(filters);
      if (drawer && filters.classList.contains("show")) {
        filters.addEventListener(
          "hidden.bs.offcanvas",
          () => {
            if (!disposed) App.navigate(shopPath(next));
          },
          { once: true }
        );
        drawer.hide();
      } else App.navigate(shopPath(next));
    });
    filters.append(drawerHeader, filterForm);
    const openFilters = node("button", App.t("shop.filters"), "btn btn-sm btn-light-primary d-lg-none me-auto");
    openFilters.type = "button";
    openFilters.dataset.bsToggle = "offcanvas";
    openFilters.dataset.bsTarget = "#" + filters.id;
    openFilters.setAttribute("aria-controls", filters.id);
    if (view === "catalog" && !productId) toolbar.prepend(openFilters);
    const controls = node("div", "", "shop-controls");
    controls.append(tabs, toolbar);
    host.append(controls);
    if (view === "catalog" && !productId) host.append(filters);
    host.append(body);
    function syncTabs() {
      for (const tab of tabs.querySelectorAll("[data-shop-tab]")) {
        const active = tab.dataset.shopTab === view;
        tab.classList.toggle("active", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        if (tab.dataset.shopTab === "cart") {
          const count = cart?.items.reduce((sum, item) => sum + item.quantity, 0);
          tab.textContent = App.t(count ? "shop.cart_count" : "shop.cart", { count });
        }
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
      const returnFocus = document.activeElement?.matches("[data-shop-checkout]");
      notice = "";
      render();
      try {
        if (!pending) {
          const latest = await request(base + "/cart");
          if (latest.userId !== userId) return location.reload();
          cart = latest;
          if (latest.quoteHash !== accepted.quoteHash) {
            notice = "shop.review_quote";
            return;
          }
          if (!(await App.confirm(App.t("shop.confirm_payment", { amount: money(accepted.displayTotal) })))) return;
        }
        if (!(await App.ensureRecentAuth())) return;
        if (disposed) return;
        if (!pending) {
          const payment = {
            revision: accepted.revision,
            quoteHash: accepted.quoteHash,
            idempotencyKey: crypto.randomUUID(),
            displayTotal: accepted.displayTotal
          };
          try {
            sessionStorage.setItem(storageKey, JSON.stringify(payment));
          } catch (_) {
            toast(App.t("shop.checkout_storage_unavailable"), true);
            return;
          }
          pending = payment;
        }
        render();
        const result = await request(base + "/checkout", { method: "POST", body: pending });
        if (!objectId.test(result?.order?.id || "")) throw new Error(App.t("shop.failed"));
        sessionStorage.removeItem(storageKey);
        pending = null;
        toast(App.t("shop.paid"));
        if (!disposed) await App.navigate(shopPath({ tab: "orders", order: result.order.id }));
      } catch (e) {
        const key = e.data?.messageKey;
        if (pending && checkoutRejections.has(key)) {
          sessionStorage.removeItem(storageKey);
          pending = null;
          if (key === "wallet.insufficient_balance") notice = key;
          if (key === "shop.stale" || key === "shop.unavailable") notice = "shop.review_quote";
        }
        fail(e);
        await refresh().catch(fail);
      } finally {
        busy = false;
        render();
        if (returnFocus) host.querySelector("[data-shop-checkout]:not(:disabled)")?.focus({ preventScroll: true });
      }
    }
    function renderProduct(p, detail = false) {
      const card = node("article", "", "card card-body min-w-0");
      card.dataset.shopProduct = p.id;
      card.append(
        node("h2", p.name, "fs-4 text-break"),
        node("p", p.description, detail ? "shop-product-description text-break" : "shop-product-excerpt text-break"),
        node("strong", money(p.price), "fs-3 text-primary"),
        node(
          "p",
          App.t(productKinds[p.kind]) + (p.days ? " · " + App.t("shop.duration", { days: p.days }) : ""),
          "text-muted fs-7"
        )
      );
      if (detail) {
        const delivery =
          p.kind === "digital"
            ? "shop.receive_digital"
            : p.kind === "service"
              ? "shop.receive_service"
              : "shop.receive_addon";
        card.append(node("p", App.t(delivery), "text-gray-800"));
      }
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
      add.disabled = busy || !!pending || !cart;
      const actions = node("div", "", "d-flex flex-wrap gap-2 mt-auto");
      if (!detail) {
        const product = new URLSearchParams(catalogParams);
        product.set("product", p.id);
        const details = link(App.t("shop.details"), shopPath(product));
        details.setAttribute("aria-label", App.t("shop.details_for", { name: p.name }));
        actions.append(details);
      }
      actions.append(add);
      card.append(actions);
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
        if (search.trim()) query.set("q", search.trim());
        if (kind) query.set("kind", kind);
        if (category) query.set("category", category);
        return request(base + "/products?" + query, { signal });
      },
      append: items => items.forEach(item => renderProduct(item)),
      onEmpty: () => productsList.append(emptyNotice("shop.empty_products")),
      onError: fail
    });
    function renderOrder(order, detail = false) {
      const card = node("article", "", "card card-body mb-4");
      card.dataset.shopOrder = order.id;
      card.append(
        node("h2", order.reference, "fs-5 text-break"),
        node("p", App.formatDateTime(order.createdAt), "text-muted fs-7"),
        node("strong", order.currency === "XTR" ? order.total + " XTR" : money(order.total), "fs-3 text-primary"),
        node("span", App.t(orderStates[order.status]), "badge badge-light-primary align-self-start my-3")
      );
      for (const item of order.items) {
        card.append(node("h3", item.name + " × " + item.quantity, "fs-5 text-break"));
        card.append(
          node("p", order.currency === "XTR" ? item.subtotal + " XTR" : money(item.subtotal), "text-gray-800")
        );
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
      if (!detail) {
        const receipt = link(App.t("shop.receipt"), shopPath({ tab: "orders", order: order.id }));
        receipt.classList.add("align-self-start");
        receipt.setAttribute("aria-label", App.t("shop.receipt_for", { reference: order.reference }));
        card.append(receipt);
      }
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
      append: items => items.forEach(item => renderOrder(item)),
      onEmpty: () => ordersList.append(emptyNotice("shop.empty_orders")),
      onError: fail
    });
    function render() {
      if (disposed) return;
      syncTabs();
      if (view !== "orders") body.replaceChildren();
      if (pending && view !== "orders") {
        const status = node(
          "p",
          App.t(busy ? "shop.checking_payment" : "shop.pending_hint", { amount: money(pending.displayTotal) }),
          "text-muted mb-5"
        );
        status.setAttribute("role", "status");
        body.append(status);
      }
      if (view === "catalog") {
        if (productId) body.append(link(App.t("shop.catalog"), shopPath(catalogParams), "btn btn-sm btn-light mb-4"));
        body.append(productsList);
      } else if (view === "cart") {
        if (notice) {
          const status = node("p", App.t(notice), "text-gray-800 mb-3");
          status.setAttribute("role", "status");
          body.append(status);
        }
        if (cart?.limitsExceeded) body.append(node("p", App.t("shop.total_limit"), "text-danger"));
        if (!cart) body.append(node("p", App.t("mobile.loading"), "text-muted"));
        else if (!cart.items.length && !pending) body.append(emptyNotice("shop.empty_cart"));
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
        const summary = node("div", "", "shop-cart-summary card card-body p-4 border");
        const total = pending?.displayTotal ?? cart?.total;
        summary.append(node("strong", App.t("shop.total") + " · " + (total == null ? "—" : money(total)), "fs-4"));
        const actions = node("div", "", "d-flex flex-wrap gap-2");
        if (!pending && cart?.items.length) actions.append(link(App.t("mobile.deposit"), depositPath));
        const checkout = button(App.t(pending ? "shop.retry" : "shop.checkout"), buy);
        checkout.className = "btn btn-sm btn-primary";
        checkout.dataset.shopCheckout = "1";
        checkout.disabled = busy || (!pending && !cart?.available);
        actions.append(checkout);
        summary.append(actions);
        body.append(summary);
      } else if (!body.contains(ordersList)) {
        body.replaceChildren();
        if (receiptId)
          body.append(link(App.t("shop.orders"), shopPath({ tab: "orders" }), "btn btn-sm btn-light mb-4"));
        body.append(ordersList);
      }
    }
    async function loadDetail(resource, id, target, append) {
      target.replaceChildren(node("p", App.t("mobile.loading"), "text-muted"));
      try {
        if (!objectId.test(id)) throw new Error(App.t("errors.fragment_not_found"));
        const item = await request(base + "/" + resource + "/" + id);
        if (disposed) return;
        target.replaceChildren();
        append(item, true);
      } catch (error) {
        if (!disposed) target.replaceChildren(node("p", error.message || App.t("shop.failed"), "text-gray-800"));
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
            if (receiptId) {
              await loadDetail("orders", receiptId, ordersList, renderOrder);
            } else {
              ordersActive = true;
              await ordersPager.reload();
            }
          } else if (view === "catalog") {
            if (productId) {
              await loadDetail("products", productId, productsList, renderProduct);
            } else {
              productsActive = true;
              const categoriesReady = loadCategories().catch(fail);
              await productsPager.reload();
              await categoriesReady;
            }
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
        const drawer = window.bootstrap?.Offcanvas?.getInstance(filters);
        if (drawer && filters.classList.contains("show")) drawer.hide();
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
