"use strict";
(() => {
  const t = k => App.t(["shop", k].join(".")),
    node = (tag, text = "", cls = "") => {
      const e = document.createElement(tag);
      e.textContent = text;
      e.className = cls;
      return e;
    };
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
  function field(form, key, value, type = "text", options = null) {
    const label = node("label", "", "d-block mb-4"),
      el = node(
        options ? "select" : type === "textarea" ? "textarea" : "input",
        "",
        options ? "form-select form-select-sm" : "form-control form-control-sm"
      );
    el.name = key;
    if (options)
      for (const [v, text] of options) {
        const o = node("option", text);
        o.value = v;
        el.append(o);
      }
    else if (type !== "textarea") el.type = type;
    if (type === "checkbox") {
      el.className = "form-check-input";
      el.checked = !!value;
    } else el.value = value;
    label.append(node("span", t(key), "form-label d-block"), el);
    form.append(label);
    return el;
  }
  function create(host, { admin = false, write = false, userId = "" } = {}) {
    let disposed = false,
      refreshing = null,
      dirty = false,
      busy = false,
      view = new URLSearchParams(location.search).get(admin ? "shopTab" : "tab") || (admin ? "products" : "catalog"),
      cart = null,
      productsPager = null,
      productsActive = false,
      ordersPager = null,
      ordersActive = false,
      addons = [],
      editing = null;
    if (!(admin ? ["products", "orders"] : ["catalog", "cart", "orders"]).includes(view))
      view = admin ? "products" : "catalog";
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
    const base = admin ? "/api/admin/commerce" : "/api/shop";
    let productDraft = null;
    const storageKey = "shop-checkout:" + userId;
    let pending = null;
    try {
      if (!admin) pending = JSON.parse(sessionStorage.getItem(storageKey) || "null");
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
    for (const key of admin ? ["products", "orders"] : ["catalog", "cart", "orders"]) {
      const url = new URL(location.href);
      url.searchParams.set(admin ? "shopTab" : "tab", key);
      const b = node("a", t(key), "nav-link");
      b.href = url.href;
      b.setAttribute("role", "tab");
      b.addEventListener("click", event => {
        event.preventDefault();
        if (!disposed) App.navigate(url.href);
      });
      b.dataset.shopTab = key;
      tabs.append(b);
    }
    const reload = button(t("refresh"), () => refresh().catch(fail));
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
      if (!disposed) toast(e.message || t("failed"), true);
    };
    async function mutateCart(items) {
      if (busy || pending || disposed) return;
      busy = true;
      try {
        cart = await request(base + "/cart", { method: "PUT", body: { revision: cart.revision, items } });
        toast(t("saved"));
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
        const result = await request(base + "/checkout", { method: "POST", body: pending });
        sessionStorage.removeItem(storageKey);
        pending = null;
        toast(t("paid"));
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
    async function refund(order) {
      if (busy || disposed) return;
      busy = true;
      try {
        const reason = await App.prompt(t("refund_reason"), "");
        if (reason === null || reason === false || reason === undefined) return;
        if (!String(reason).trim()) throw new Error(t("reason_required"));
        if (
          !(await App.confirm(App.t("shop.confirm_refund", { amount: money(order.total), reference: order.reference })))
        )
          return;
        if (!(await App.ensureRecentAuth())) return;
        if (disposed) return;
        await request(base + "/orders/" + order.id + "/refund", {
          method: "POST",
          body: { reason: String(reason).trim() }
        });
        toast(t("refunded"));
        await refresh();
      } catch (e) {
        fail(e);
      } finally {
        busy = false;
        render();
      }
    }
    function productForm() {
      const target = editing;
      const p = target || {
        sku: "",
        name: "",
        description: "",
        kind: "digital",
        price: 10000,
        active: false,
        delivery: "",
        addon: "",
        days: 0,
        requirePurchase: false
      };
      const form = node("form", "", "card card-body bg-light mb-5");
      form.dataset.shopProductForm = "1";
      form.append(node("h2", t(target ? "edit" : "new_product"), "fs-3"));
      const fields = {};
      for (const [key, type] of [
        ["sku", "text"],
        ["name", "text"],
        ["description", "textarea"],
        ["price", "number"],
        ["active", "checkbox"],
        ["delivery", "textarea"],
        ["days", "number"],
        ["requirePurchase", "checkbox"]
      ])
        fields[key] = field(form, key, p[key], type);
      fields.kind = field(
        form,
        "kind",
        p.kind,
        "text",
        ["digital", "service", "addon"].map(k => [k, t(k)])
      );
      fields.addon = field(form, "addon", p.addon, "text", [
        ["", t("none")],
        ...addons.map(a => [a._id, (a.manifest?.name || a._id) + (a.enabled ? "" : " (" + t("inactive") + ")")])
      ]);
      fields.price.min = "1";
      fields.price.max = "1000000000000";
      fields.days.min = "0";
      fields.days.max = "3650";
      fields.sku.maxLength = 60;
      fields.name.maxLength = 160;
      fields.description.maxLength = 2000;
      fields.delivery.maxLength = 10000;
      fields.sku.required = true;
      fields.name.required = true;
      fields.price.required = true;
      const sync = () => {
        fields.addon.disabled = fields.kind.value !== "addon";
        fields.requirePurchase.disabled = fields.kind.value !== "addon";
        fields.days.disabled = fields.kind.value === "digital";
      };
      fields.kind.addEventListener("change", sync);
      sync();
      form.append(node("p", t("product_hint"), "text-muted fs-7"));
      const save = node("button", t("save_product"), "btn btn-sm btn-primary align-self-start");
      save.type = "submit";
      save.dataset.shopSave = "1";
      form.append(save);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (busy || disposed) return;
        busy = true;
        save.disabled = true;
        try {
          if (!(await App.ensureRecentAuth())) return;
          if (disposed) return;
          const data = {
            sku: fields.sku.value.trim(),
            name: fields.name.value,
            description: fields.description.value,
            kind: fields.kind.value,
            price: Number(fields.price.value),
            active: fields.active.checked,
            delivery: fields.delivery.value,
            days: fields.kind.value === "digital" ? 0 : Number(fields.days.value),
            addon: fields.kind.value === "addon" ? fields.addon.value : "",
            requirePurchase: fields.kind.value === "addon" && fields.requirePurchase.checked,
            ...(target ? { revision: target.revision } : {})
          };
          const disabled = Object.values(fields).map(control => control.disabled);
          Object.values(fields).forEach(control => {
            control.disabled = true;
          });
          try {
            await request(base + "/products" + (target ? "/" + target.id : ""), {
              method: target ? "PUT" : "POST",
              body: data
            });
          } finally {
            Object.values(fields).forEach((control, i) => {
              control.disabled = disabled[i];
            });
          }
          productDraft?.markClean();
          editing = null;
          toast(t("saved"));
          await refresh();
        } catch (e) {
          fail(e);
        } finally {
          busy = false;
          save.disabled = false;
          render();
        }
      });
      body.append(form);
      if (target)
        App.editors.open(form, {
          title: t("edit"),
          onClose: () => {
            editing = null;
            render();
          }
        });
      productDraft = App.watchFormDraft?.(form);
    }
    function renderProduct(p) {
      const card = node("article", "", "card card-body mb-4");
      card.dataset.shopProduct = p.id;
      card.append(
        node("h2", p.name, "fs-4 text-break"),
        node("p", p.description, "text-break"),
        node("strong", money(p.price), "fs-3 text-primary"),
        node("p", t(p.kind) + (p.days ? " · " + App.t("shop.duration", { days: p.days }) : ""), "text-muted fs-7")
      );
      if (admin) {
        card.append(node("span", t(p.active ? "active" : "inactive"), "badge badge-light align-self-start"));
        if (write)
          card.append(
            button(t("edit"), async () => {
              if (busy || disposed) return;
              if (productDraft?.isDirty() && !(await App.confirm(App.t("profile.discard_changes")))) return;
              if (disposed) return;
              productDraft?.destroy();
              productDraft = null;
              editing = p;
              render();
              body.querySelector("input")?.focus();
            })
          );
      } else {
        const add = button(t("add_cart"), () =>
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
      }
      productsList.append(card);
    }
    productsPager = App.ui.remoteTable({
      target: productsList,
      mode: "cursor",
      limit: 20,
      isActive: () => productsActive && !disposed && host.isConnected && (view === "catalog" || view === "products"),
      fetchPage: async ({ cursor, limit, signal }) => {
        const query = new URLSearchParams({ limit: String(limit) });
        if (cursor) query.set("before", cursor);
        return request(base + "/products?" + query, { signal });
      },
      append: items => items.forEach(renderProduct),
      onEmpty: () => productsList.append(node("p", t("empty_products"), "text-muted")),
      onError: fail
    });
    function renderOrder(order) {
      const card = node("article", "", "card card-body mb-4");
      card.dataset.shopOrder = order.id;
      card.append(
        node("h2", order.reference, "fs-5 text-break"),
        node("p", App.formatDateTime(order.createdAt), "text-muted fs-7"),
        node("strong", money(order.total), "fs-3 text-primary"),
        node("span", t(order.status), "badge badge-light-primary align-self-start my-3")
      );
      if (admin) card.append(node("p", t("buyer") + ": " + order.userId, "text-break fs-7"));
      for (const item of order.items) {
        card.append(node("h3", item.name + " × " + item.quantity, "fs-5 text-break"));
        if (item.expiresAt)
          card.append(node("p", t("expires") + " " + App.formatDateTime(item.expiresAt), "text-muted fs-7"));
        if (item.delivery) {
          const delivery = node("p", item.delivery, "text-break");
          delivery.style.whiteSpace = "pre-wrap";
          delivery.dataset.shopDelivery = "1";
          card.append(delivery);
        }
        if (item.kind === "addon" && order.status === "fulfilled") {
          const link = node("a", t("open_addon"), "btn btn-sm btn-light-primary align-self-start");
          link.href = "/addons/" + encodeURIComponent(item.addon);
          card.append(link);
        }
      }
      if (order.refundReason) card.append(node("p", order.refundReason, "text-break"));
      if (admin && write && order.status === "fulfilled") {
        const b = button(t("refund"), () => refund(order));
        b.className = "btn btn-sm btn-light-danger align-self-start";
        b.dataset.shopRefund = "1";
        b.disabled = busy;
        card.append(b);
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
      append: items => items.forEach(renderOrder),
      onEmpty: () => ordersList.append(node("p", t("empty_orders"), "text-muted")),
      onError: fail
    });
    function render() {
      if (disposed) return;
      syncTabs();
      const form = body.querySelector("[data-shop-product-form]");
      if (productDraft?.isDirty()) return;
      if (
        admin &&
        view === "products" &&
        form?.contains(document.activeElement) &&
        document.activeElement.tagName !== "BUTTON"
      )
        return;
      productDraft?.destroy();
      productDraft = null;
      if (view !== "orders") body.replaceChildren();
      if (pending && !admin && view !== "orders")
        body.append(node("p", App.t("shop.pending_hint", { amount: money(pending.displayTotal) }), "text-muted mb-5"));
      if (view === "catalog" || view === "products") {
        if (admin && write) productForm();
        body.append(productsList);
      } else if (view === "cart") {
        if (cart?.limitsExceeded) body.append(node("p", t("total_limit"), "text-danger"));
        if (!cart?.items.length) body.append(node("p", t("empty_cart"), "text-muted"));
        for (const item of cart?.items || []) {
          const card = node("article", "", "card card-body mb-4");
          card.dataset.shopCartItem = item.productId;
          card.append(
            node("h2", item.name, "fs-5 text-break"),
            node("p", App.t("shop.line", { quantity: item.quantity, amount: money(item.subtotal) }))
          );
          if (!item.available) card.append(node("p", t("unavailable"), "text-danger"));
          const actions = node("div", "", "d-flex gap-2");
          if (item.kind === "digital")
            actions.append(
              button(t("quantity"), async () => {
                if (pending || busy) return;
                const value = await App.prompt(t("quantity"), String(item.quantity));
                if (value === null || value === false || value === undefined) return;
                const n = Number(value);
                if (!Number.isSafeInteger(n) || n < 1 || n > 99) {
                  toast(t("invalid_cart"), true);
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
            button(t("remove"), () =>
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
          node("strong", t("total") + ": " + money(pending?.displayTotal ?? cart?.total ?? 0), "fs-3 d-block my-5")
        );
        const checkout = button(t(pending ? "retry" : "checkout"), buy);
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
          const result = view === "orders" ? null : await request(admin ? base + "/addons" : base + "/cart");
          if (disposed) return;
          if (view !== "orders") {
            if (admin) addons = result;
            else {
              cart = result;
              if (cart.userId !== userId) {
                location.reload();
                return;
              }
            }
          }
          render();
          if (view === "orders") {
            ordersActive = true;
            await ordersPager.reload();
          } else if (view === "catalog" || view === "products") {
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
    App.socket?.on(admin ? "admin:commerce-changed" : "shop:changed", changed);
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
        productDraft?.destroy();
        App.socket?.off(admin ? "admin:commerce-changed" : "shop:changed", changed);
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
