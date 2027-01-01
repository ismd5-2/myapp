"use strict";
(() => {
  const node = (tag, text = "", cls = "") => {
    const e = document.createElement(tag);
    e.textContent = text;
    e.className = cls;
    return e;
  };
  function icon(name) {
    const i = node("i", "", "ki-outline ki-" + name);
    i.setAttribute("aria-hidden", "true");
    return i;
  }
  function photo(product) {
    const img = node("img", "", "shop-image");
    const fallback = "/media/shop/" + (product.kind || "digital") + ".svg";
    img.alt = product.name;
    img.loading = "lazy";
    img.src = product.imageUrl || fallback;
    if (product.imageUrl)
      img.addEventListener(
        "error",
        () => {
          img.src = fallback;
        },
        { once: true }
      );
    return img;
  }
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
    const categoryNames = new Map();
    const detailPath = id => {
      const next = new URLSearchParams(catalogParams);
      next.set("product", id);
      return shopPath(next);
    };
    const cartPath = shopPath({ ...Object.fromEntries(catalogParams), tab: "cart" });
    let balance = null;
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
    const tabs = node("nav", "", "nav nav-tabs nav-line-tabs shop-tabs"),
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
      const b = link(
        label,
        key === "catalog" ? shopPath(catalogParams) : key === "cart" ? cartPath : shopPath({ tab: key }),
        "nav-link"
      );
      b.setAttribute("role", "tab");
      b.dataset.shopTab = key;
      if (key !== "cart") b.prepend(icon(key === "catalog" ? "grid-2" : "receipt-square"));
      tabs.append(b);
    }
    const reload = button("", () => refresh().catch(fail));
    reload.append(icon("arrows-circle"));
    reload.title = App.t("shop.refresh");
    reload.setAttribute("aria-label", reload.title);
    reload.classList.add("btn-icon");
    reload.dataset.shopRefresh = "";
    const toolbar = node("div", "", "d-flex justify-content-end gap-2");
    toolbar.append(reload);
    const filters = node("div", "", "offcanvas-lg offcanvas-end shop-filters");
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
    const filterForm = node("form", "", "offcanvas-body align-items-end gap-3");
    filterForm.setAttribute("role", "search");
    const searchLabel = node("label", "", "shop-search");
    searchLabel.append(icon("magnifier"));
    const searchInput = node("input", "", "form-control");
    searchInput.placeholder = App.t("shop.search_hint");
    searchInput.setAttribute("aria-label", App.t("shop.search"));
    searchInput.name = "q";
    searchInput.type = "search";
    searchInput.maxLength = 100;
    searchInput.value = search;
    searchLabel.append(searchInput);
    const kindLabel = node("label", "", "mb-0");
    const kindSelect = node("select", "", "form-select");
    kindSelect.name = "kind";
    kindSelect.setAttribute("aria-label", App.t("shop.kind"));
    if (window.matchMedia("(min-width: 992px)").matches) kindSelect.dataset.uiSelect = "";
    else kindSelect.dataset.uiNative = "";
    for (const [value, label] of [["", "shop.all_kinds"], ...Object.entries(productKinds)]) {
      const option = node("option", App.t(label));
      option.value = value;
      kindSelect.append(option);
    }
    kindSelect.value = kind;
    kindLabel.append(kindSelect);
    const categoryLabel = node("label", "", "mb-0");
    const categorySelect = node("select", "", "form-select");
    categorySelect.name = "category";
    categorySelect.setAttribute("aria-label", App.t("shop.category"));
    if (window.matchMedia("(min-width: 992px)").matches) categorySelect.dataset.uiSelect = "search";
    else categorySelect.dataset.uiNative = "";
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
      categoryNames.clear();
      for (const option of options) if (option.value) categoryNames.set(option.value, option.textContent);
      const chosen = categorySelect.value;
      if (chosen && !options.some(option => option.value === chosen)) {
        const option = node("option", App.t("shop.category_unavailable"));
        option.value = chosen;
        options.push(option);
      }
      categorySelect.replaceChildren(...options);
      categorySelect.value = chosen;
    }
    const apply = node("button", App.t("shop.apply"), "btn btn-primary");
    apply.type = "submit";
    apply.prepend(icon("filter"));
    filterForm.append(searchLabel, categoryLabel, kindLabel, apply);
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
    openFilters.prepend(icon("filter"));
    openFilters.type = "button";
    openFilters.dataset.bsToggle = "offcanvas";
    openFilters.dataset.bsTarget = "#" + filters.id;
    openFilters.setAttribute("aria-controls", filters.id);
    if (view === "catalog" && !productId) toolbar.prepend(openFilters);
    const controls = node("div", "", "shop-controls");
    if (view !== "catalog" || productId) controls.classList.add("shop-controls-compact");
    controls.append(tabs, toolbar);
    host.append(controls);
    if (view === "catalog" && !productId) {
      host.append(filters);
      App.ui?.mount(filters);
      if (kind || category || search) {
        const reset = link(App.t("shop.clear_filters"), "/shop", "shop-reset");
        reset.prepend(icon("cross"));
        host.append(reset);
      }
    }
    host.append(body);
    const loading = node("p", App.t("mobile.loading"), "text-muted py-5");
    loading.setAttribute("role", "status");
    body.append(loading);
    function syncTabs() {
      for (const tab of tabs.querySelectorAll("[data-shop-tab]")) {
        const active = tab.dataset.shopTab === view;
        tab.classList.toggle("active", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        if (tab.dataset.shopTab === "cart") {
          const count = cart?.items.reduce((sum, item) => sum + item.quantity, 0);
          tab.replaceChildren(icon("basket"), App.t("shop.cart"));
          if (count) tab.append(node("span", String(count), "shop-count"));
        }
      }
    }
    syncTabs();
    App.ui?.mount(tabs);
    const fail = e => {
      if (!disposed && loading.isConnected) {
        loading.replaceChildren(button(App.t("shop.refresh"), () => refresh().catch(fail)));
      }
      if (!disposed) toast(e.message || App.t("shop.failed"), true);
    };
    function syncActions() {
      for (const add of productsList.querySelectorAll("[data-shop-add]")) {
        const id = add.closest("[data-shop-product]").dataset.shopProduct;
        const added = cart?.items.some(item => item.productId === id);
        add.disabled = busy || !cart || (!!pending && !added);
        add.replaceChildren(icon(added ? "basket-ok" : "basket"), App.t(added ? "shop.view_cart" : "shop.add_cart"));
        add.classList.toggle("btn-light-primary", !!added);
        add.classList.toggle("btn-primary", !added);
      }
    }
    const lines = () => cart.items.map(({ productId, quantity }) => ({ productId, quantity }));
    async function mutateCart(items) {
      if (busy || pending || disposed) return;
      busy = true;
      syncActions();
      for (const control of body.querySelectorAll(
        "[data-shop-cart-item] button, [data-shop-cart-item] input, [data-shop-checkout]"
      ))
        control.disabled = true;
      try {
        const updated = await request(base + "/cart", { method: "PUT", body: { revision: cart.revision, items } });
        if (updated.userId !== userId) return location.reload();
        if (updated.revision >= cart.revision) cart = updated;
        notice = "";
        toast(App.t("shop.cart_updated"));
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
      const card = node("article", "", "card shop-product" + (detail ? " shop-detail" : ""));
      card.dataset.shopProduct = p.id;
      const picture = detail ? node("div", "", "shop-cover") : link("", detailPath(p.id), "shop-cover");
      picture.append(photo(p));
      const content = node("div", "", "shop-product-body");
      const meta = node("div", "", "shop-meta");
      const type = node("span", App.t(productKinds[p.kind]), "shop-kind");
      type.dataset.kind = p.kind;
      meta.append(type);
      if (categoryNames.has(p.category))
        meta.append(link(categoryNames.get(p.category), shopPath({ category: p.category }), "shop-category"));
      const heading = node("h2", "", "shop-name");
      heading.append(detail ? p.name : link(p.name, detailPath(p.id), "shop-name-link"));
      content.append(meta, heading);
      if (detail) {
        content.append(node("p", App.t("shop.sku") + " · " + p.sku, "shop-sku"));
        content.append(node("strong", money(p.price), "shop-price"));
      }
      if (p.description)
        content.append(node("p", p.description, detail ? "shop-product-description" : "shop-product-excerpt"));
      if (detail) {
        const delivery =
          p.kind === "digital"
            ? "shop.receive_digital"
            : p.kind === "service"
              ? "shop.receive_service"
              : "shop.receive_addon";
        const info = node("div", "", "shop-delivery");
        info.append(icon("shield-tick"), node("span", App.t(delivery)));
        content.append(info);
      }
      if (p.days) meta.append(node("span", App.t("shop.duration", { days: p.days }), "shop-duration"));
      if (!detail) {
        const more = link(App.t("shop.details"), detailPath(p.id), "shop-more");
        more.setAttribute("aria-label", App.t("shop.details_for", { name: p.name }));
        more.append(icon("arrow-right"));
        content.append(more);
      }
      const actions = node("div", "", "shop-buy");
      if (!detail) actions.append(node("strong", money(p.price), "shop-price"));
      const add = button("", () => {
        if (cart.items.some(i => i.productId === p.id)) return App.navigate(cartPath);
        return mutateCart([...lines(), { productId: p.id, quantity: 1 }]);
      });
      add.dataset.shopAdd = "1";
      add.className = "btn btn-sm";
      actions.append(add);
      content.append(actions);
      card.append(picture, content);
      productsList.append(card);
      if (detail) syncActions();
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
      append: items => {
        items.forEach(item => renderProduct(item));
        syncActions();
      },
      onEmpty: () =>
        productsList.append(emptyNotice(search || kind || category ? "shop.no_matches" : "shop.empty_products")),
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
    function quantityControl(item) {
      const group = node("div", "", "shop-stepper");
      const change = n => {
        if (!Number.isInteger(n) || n < 1 || n > 99) {
          input.value = String(item.quantity);
          return toast(App.t("shop.invalid_cart"), true);
        }
        if (n !== item.quantity)
          mutateCart(lines().map(line => (line.productId === item.productId ? { ...line, quantity: n } : line)));
      };
      const adjust = step => {
        const control = button("", () => change(item.quantity + step));
        control.className = "btn btn-icon btn-sm";
        control.append(icon(step > 0 ? "plus" : "minus"));
        control.setAttribute("aria-label", App.t(step > 0 ? "shop.increase" : "shop.decrease", { name: item.name }));
        control.disabled = busy || !!pending || item.quantity + step < 1 || item.quantity + step > 99;
        return control;
      };
      const input = node("input");
      Object.assign(input, {
        type: "number",
        min: "1",
        max: "99",
        value: String(item.quantity),
        disabled: busy || !!pending
      });
      input.setAttribute("aria-label", App.t("shop.quantity") + " · " + item.name);
      input.addEventListener("change", () => change(input.valueAsNumber));
      input.addEventListener("keydown", e => {
        if (e.key === "Enter") input.blur();
      });
      group.append(adjust(-1), input, adjust(1));
      return group;
    }
    function cartRow(item) {
      const row = node("article", "", "shop-line");
      row.dataset.shopCartItem = item.productId;
      const details = node("div", "", "shop-line-info");
      const name = node("h3");
      name.append(item.available ? link(item.name, detailPath(item.productId), "shop-name-link") : item.name);
      details.append(name);
      if (item.available)
        details.append(node("span", App.t(productKinds[item.kind]) + " · " + money(item.price), "text-muted"));
      else details.append(node("span", App.t("shop.unavailable"), "text-danger"));
      const count =
        item.available && item.kind === "digital"
          ? quantityControl(item)
          : node("span", "× " + item.quantity, "shop-fixed-count");
      const remove = button("", () => mutateCart(lines().filter(line => line.productId !== item.productId)));
      remove.title = App.t("shop.remove");
      remove.setAttribute("aria-label", remove.title + " · " + item.name);
      remove.className = "btn btn-sm btn-icon btn-active-light-danger";
      remove.append(icon("trash"));
      remove.disabled = busy || !!pending;
      row.append(photo(item), details, count, node("strong", money(item.subtotal)), remove);
      return row;
    }
    function renderCart() {
      if (notice) {
        const status = node("p", App.t(notice), "text-gray-800 mb-3");
        status.setAttribute("role", "status");
        body.append(status);
      }
      if (!cart) return body.append(node("p", App.t("mobile.loading"), "text-muted"));
      const back = link(App.t("shop.continue"), shopPath(catalogParams), "shop-back");
      back.prepend(icon("arrow-left"));
      if (!cart.items.length && !pending) {
        const empty = emptyNotice("shop.empty_cart");
        empty.append(back);
        body.append(empty);
        return;
      }
      const layout = node("div", "", "shop-cart");
      const linesPanel = node("div", "", "shop-lines card");
      linesPanel.append(
        node("h2", App.t("shop.cart_count", { count: cart.items.reduce((n, l) => n + l.quantity, 0) }), "fs-3 mb-0")
      );
      for (const item of cart.items) linesPanel.append(cartRow(item));
      if (cart.items.filter(item => !item.available).length > 1) {
        const remove = button(App.t("shop.remove_unavailable"), () =>
          mutateCart(lines().filter((_, index) => cart.items[index].available))
        );
        remove.disabled = busy || !!pending;
        remove.className = "btn btn-light-danger btn-sm mt-3";
        linesPanel.append(remove);
      }
      linesPanel.append(back);
      const summary = node("aside", "", "shop-cart-summary card");
      const total = pending?.displayTotal ?? cart.total;
      summary.append(node("h2", App.t("shop.summary"), "fs-3"));
      const amount = node("div", "", "shop-sum");
      amount.append(node("span", App.t("shop.total")), node("strong", money(total), "shop-price"));
      summary.append(amount);
      if (cart.limitsExceeded) summary.append(node("p", App.t("shop.total_limit"), "text-danger"));
      if (!pending) {
        const funds = node("div", "", "shop-funds");
        const wallet = node("span", App.t("wallet.balance"));
        wallet.prepend(icon("wallet"));
        funds.append(wallet, node("b", balance == null ? "—" : money(balance)));
        summary.append(funds);
        if (balance != null && total > balance)
          summary.append(node("div", App.t("shop.shortfall", { amount: money(total - balance) }), "text-danger"));
      }
      const checkout = button(App.t(pending ? "shop.retry" : "shop.checkout"), buy);
      checkout.className = "btn btn-primary";
      checkout.prepend(icon("shield-tick"));
      checkout.dataset.shopCheckout = "1";
      checkout.disabled = busy || (!pending && !cart.available);
      summary.append(checkout);
      if (!pending) summary.append(link(App.t("mobile.deposit"), depositPath, "fw-semibold text-center"));
      layout.append(linesPanel, summary);
      body.append(layout);
    }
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
        if (productId) {
          const back = link(App.t("shop.back_catalog"), shopPath(catalogParams), "shop-back mb-5");
          back.prepend(icon("arrow-left"));
          body.append(back);
        }
        syncActions();
        body.append(productsList);
      } else if (view === "cart") {
        renderCart();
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
            const [current, wallet] = await Promise.all([
              request(base + "/cart"),
              view === "cart" ? request("/api/wallet").catch(() => null) : null,
              view === "catalog" ? loadCategories().catch(fail) : null
            ]);
            if (!cart || current.revision >= cart.revision) cart = current;
            balance = wallet?.balance ?? null;
            if (disposed) return;
            if (current.userId !== userId) {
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
              await productsPager.reload();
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
    if (view === "cart") App.socket?.on("wallet:changed", changed);
    App.socket?.on("shop:changed", changed);
    App.socket?.on("connect", changed);
    return {
      refresh,
      cleanup() {
        disposed = true;
        const drawer = window.bootstrap?.Offcanvas?.getInstance(filters);
        if (drawer && filters.classList.contains("show")) drawer.hide();
        App.ui?.unmount(tabs);
        App.ui?.unmount(filters);
        App.socket?.off("wallet:changed", changed);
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
