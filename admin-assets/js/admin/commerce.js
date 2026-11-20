"use strict";
(() => {
  window.AdminModuleRegistry.define("commerce", ctx => {
    const { App, node, panel, request, hasGrant } = ctx;
    const t = key => App.t(`shop.${key}`);
    const base = "/api/admin/commerce";
    const write = hasGrant("commerce.write");
    const view = new URLSearchParams(location.search).get("shopTab") === "orders" ? "orders" : "products";
    let disposed = false,
      busy = false,
      dirty = false,
      refreshing = null,
      pager,
      productDraft,
      editing,
      body,
      tabs;
    let addons = [];
    const toast = (...messages) => {
      if (!disposed) App.toast(...messages);
    };
    const fail = error => {
      if (error.name !== "AbortError") toast(error.message || t("failed"), true);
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
      list.append(card);
    }
    function renderOrder(order) {
      const card = node("article", "", "card card-body mb-4");
      card.dataset.shopOrder = order.id;
      card.append(
        node("h2", order.reference, "fs-5 text-break"),
        node("p", App.formatDateTime(order.createdAt), "text-muted fs-7"),
        node("strong", money(order.total), "fs-3 text-primary"),
        node("span", t(order.status), "badge badge-light-primary align-self-start my-3")
      );
      card.append(node("p", t("buyer") + ": " + order.userId, "text-break fs-7"));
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
      if (write && order.status === "fulfilled") {
        const b = button(t("refund"), () => refund(order));
        b.className = "btn btn-sm btn-light-danger align-self-start";
        b.dataset.shopRefund = "1";
        b.disabled = busy;
        card.append(b);
      }
      list.append(card);
    }
    const list = node("div", "", "d-flex flex-column gap-3");
    function render() {
      if (disposed || view === "orders") return;
      const form = body.querySelector("[data-shop-product-form]");
      if (
        productDraft?.isDirty() ||
        (form?.contains(document.activeElement) && document.activeElement.tagName !== "BUTTON")
      )
        return;
      productDraft?.destroy();
      productDraft = null;
      body.replaceChildren();
      if (write) productForm();
      body.append(list);
    }

    async function refresh() {
      dirty = true;
      if (refreshing) return refreshing;
      refreshing = (async () => {
        do {
          dirty = false;
          if (view === "products") addons = await request(base + "/addons");
          if (disposed) return;
          render();
          if (pager) await pager.reload();
          else {
            pager = createPager();
            await pager.ready;
          }
        } while (dirty && !disposed);
      })();
      try {
        await refreshing;
      } finally {
        refreshing = null;
      }
    }

    const changed = () => refresh().catch(fail);
    async function commerce() {
      panel.replaceChildren();
      ctx.heading(t("admin_title"));
      tabs = node("nav", "", "nav nav-tabs nav-line-tabs nav-line-tabs-2x fs-6 gap-3 mb-5");
      tabs.setAttribute("role", "tablist");
      tabs.dataset.uiTablist = "";
      for (const key of ["products", "orders"]) {
        const url = new URL(location.href);
        url.searchParams.set("shopTab", key);
        const link = node("a", t(key), "nav-link" + (key === view ? " active" : ""));
        link.href = url.href;
        link.dataset.shopTab = key;
        link.setAttribute("role", "tab");
        link.setAttribute("aria-selected", String(key === view));
        link.tabIndex = key === view ? 0 : -1;
        tabs.append(link);
      }
      const toolbar = node("div", "", "d-flex justify-content-end mb-3");
      toolbar.append(button(t("refresh"), changed));
      body = node("div");
      body.append(list);
      panel.append(toolbar, tabs, body);
      App.ui?.mount(tabs);
      if (view === "products") list.dataset.ui3ShopProducts = "1";
      else list.dataset.ui3ShopOrders = "1";
      App.socket?.on("admin:commerce-changed", changed);
      App.socket?.on("connect", changed);
      await refresh();
    }

    function createPager() {
      return App.ui.remoteTable({
        target: list,
        mode: "cursor",
        limit: 20,
        isActive: () => !disposed && list.isConnected,
        fetchPage: async ({ cursor, limit, signal }) => {
          const query = new URLSearchParams();
          if (view === "products") query.set("limit", String(limit));
          if (cursor) query.set("before", cursor);
          const result = await request(base + "/" + view + (query.size ? "?" + query : ""), { signal });
          return view === "orders" ? { items: result.items, nextCursor: result.next } : result;
        },
        append: items => items.forEach(view === "products" ? renderProduct : renderOrder),
        onEmpty: () => list.append(node("p", t(view === "products" ? "empty_products" : "empty_orders"), "text-muted")),
        onError: fail
      });
    }

    return {
      views: { commerce },
      cleanup() {
        disposed = true;
        if (tabs) App.ui?.unmount(tabs);
        pager?.destroy();
        productDraft?.destroy();
        App.socket?.off("admin:commerce-changed", changed);
        App.socket?.off("connect", changed);
      }
    };
  });
})();
