"use strict";
(() => {
  window.AdminModuleRegistry.define("commerce", ctx => {
    const { App, node, panel, request, hasGrant } = ctx;
    const t = key => App.t(`shop.${key}`);
    const base = "/api/admin/commerce";
    const write = hasGrant("commerce.write");
    const params = new URLSearchParams(location.search);
    const requested = params.get("shopTab");
    const canReconcile = ctx.hasGrant("wallets.read");
    const view = requested === "orders" || (canReconcile && requested === "reconciliation") ? requested : "products";
    const reviewText = key => App.t(["admin_roadmap", key].join("."));
    const label = key => (key === "reconciliation" ? App.t("admin_roadmap.commerce_reconciliation") : t(key));
    let disposed = false,
      busy = false,
      dirty = false,
      refreshing = null,
      pager,
      productDraft,
      editing,
      body,
      tabs;
    let addons = [],
      categories = [],
      categoryHost;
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
        const summary = App.t("shop.confirm_refund", {
          amount: order.currency === "XTR" ? order.total + " XTR" : money(order.total),
          reference: order.reference
        });
        const reason = await App.prompt(summary + "\n" + t("refund_reason"), "");
        if (reason === null || reason === false || reason === undefined) return;
        if (!String(reason).trim()) throw new Error(t("reason_required"));
        if (!(await App.confirm(summary))) return;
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
        for (const control of list.querySelectorAll("[data-shop-refund]")) control.disabled = false;
      }
    }
    async function loadCategories() {
      const result = [];
      let cursor = null;
      do {
        const page = await request(
          base + "/categories?" + new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) })
        );
        result.push(...page.items);
        cursor = page.nextCursor;
        if (result.length >= 1000 && cursor) throw new Error(App.t("frontend.trash.category_limit"));
      } while (cursor && !disposed);
      return result;
    }
    async function editCategory(category = null) {
      if (busy || disposed || !write) return;
      busy = true;
      try {
        const name = await App.prompt(App.t("shop.category_name"), category?.name || "");
        if (typeof name !== "string" || !name.trim()) return;
        const slug = await App.prompt(App.t("shop.category_slug"), category?.slug || "");
        if (typeof slug !== "string" || !slug.trim()) return;
        const description = await App.prompt(App.t("shop.description"), category?.description || "");
        if (typeof description !== "string" || !(await App.ensureRecentAuth()) || disposed) return;
        await request(base + "/categories" + (category ? "/" + encodeURIComponent(category.id) : ""), {
          method: category ? "PUT" : "POST",
          body: { name, slug: slug.trim(), description, ...(category ? { revision: category.revision } : {}) }
        });
        toast(t("saved"));
        await refresh();
      } catch (error) {
        fail(error);
      } finally {
        busy = false;
      }
    }
    function renderCategories() {
      if (!categoryHost || disposed) return;
      categoryHost.replaceChildren();
      if (write) categoryHost.append(button(App.t("shop.category_new"), () => editCategory()));
      for (const item of categories) {
        const row = node(
          "div",
          "",
          "d-flex flex-wrap gap-2 align-items-center justify-content-between border-bottom py-2"
        );
        row.append(node("span", item.name + " · " + item.slug, "text-break"));
        if (write) {
          const menu = [{ label: t("edit"), action: () => editCategory(item) }];
          if (hasGrant("trash.write"))
            menu.push({
              label: App.t("frontend.trash.category_move"),
              danger: true,
              action: async () => {
                if (busy || disposed) return;
                busy = true;
                try {
                  if (
                    !(await App.confirm(App.t("frontend.trash.category_confirm"))) ||
                    !(await App.ensureRecentAuth()) ||
                    disposed
                  )
                    return;
                  await request(base + "/categories/" + encodeURIComponent(item.id), {
                    method: "DELETE",
                    body: { revision: item.revision }
                  });
                  toast(App.t("frontend.trash.moved_to_trash"));
                  await refresh();
                } catch (error) {
                  fail(error);
                } finally {
                  busy = false;
                }
              }
            });
          row.append(App.actionMenu(menu));
        }
        categoryHost.append(row);
      }
    }
    function productForm() {
      let target = editing;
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
      const group = key => {
        const section = node("fieldset", "", "border-top pt-4 mt-3");
        section.append(node("legend", t(key), "float-none w-auto fs-5 fw-semibold pe-3"));
        const fields = node("div", "", "row row-cols-1 row-cols-md-2");
        section.append(fields);
        form.append(section);
        return fields;
      };
      const info = group("product_information");
      const pricing = group("product_pricing");
      const fulfillment = group("product_fulfillment");
      const fields = {};
      for (const [section, key, type] of [
        [info, "sku", "text"],
        [info, "name", "text"],
        [info, "description", "textarea"],
        [pricing, "price", "number"],
        [pricing, "active", "checkbox"],
        [fulfillment, "delivery", "textarea"],
        [fulfillment, "days", "number"],
        [fulfillment, "requirePurchase", "checkbox"]
      ])
        fields[key] = field(section, key, p[key], type);
      fields.kind = field(
        info,
        "kind",
        p.kind,
        "text",
        ["digital", "service", "addon"].map(k => [k, t(k)])
      );
      fields.category = field(info, "category", p.category || "", "text", [
        ["", App.t("shop.category_none")],
        ...categories.map(category => [category.id, category.name])
      ]);
      fields.addon = field(fulfillment, "addon", p.addon, "text", [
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
        for (const [key, hidden] of [
          ["addon", fields.kind.value !== "addon"],
          ["requirePurchase", fields.kind.value !== "addon"],
          ["days", fields.kind.value === "digital"]
        ]) {
          fields[key].disabled = hidden;
          fields[key].parentElement.classList.toggle("d-none", hidden);
        }
        fields.addon.required = fields.kind.value === "addon";
      };
      fields.kind.addEventListener("change", sync);
      sync();
      form.append(node("p", t("product_hint"), "text-gray-700 fs-7"));
      const save = node("button", t("save_product"), "btn btn-sm btn-primary align-self-start");
      save.type = "submit";
      save.dataset.shopSave = "1";
      const conflict = node("div", "", "alert alert-warning py-3 mb-4");
      conflict.hidden = true;
      const message = node("p", "", "mb-2");
      message.setAttribute("role", "status");
      const comparison = node("ul", "", "mb-2 text-break");
      const loadLatest = button(t("load_latest_product"), async () => {
        if (!target || disposed) return;
        loadLatest.disabled = true;
        try {
          const latest = await request(base + "/products/" + encodeURIComponent(target.id));
          if (disposed || !form.isConnected) return;
          for (const [key, control] of Object.entries(fields)) {
            if (control.type === "checkbox") {
              if (control.checked === Boolean(target[key])) control.checked = Boolean(latest[key]);
            } else if (control.value === String(target[key] ?? "")) {
              control.value = String(latest[key] ?? "");
            }
          }
          sync();
          comparison.replaceChildren(
            ...Object.keys(fields)
              .filter(key => target[key] !== latest[key])
              .map(key => {
                const value = latest[key];
                const shown =
                  typeof value === "boolean"
                    ? App.t(value ? "common.yes" : "common.no")
                    : key === "kind"
                      ? t(value)
                      : key === "price"
                        ? money(value)
                        : String(value === "" || value == null ? "—" : value);
                const row = node("li", "", "mb-1");
                row.append(node("strong", t(key) + " "), node("span", shown));
                return row;
              })
          );
          target = latest;
          editing = latest;
          save.disabled = false;
          message.textContent = t("review_product_revision");
          loadLatest.hidden = true;
        } catch (error) {
          fail(error);
        } finally {
          loadLatest.disabled = false;
        }
      });
      conflict.append(message, comparison, loadLatest);
      form.append(conflict, save);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (busy || disposed || save.disabled) return;
        busy = true;
        save.disabled = true;
        try {
          if (!(await App.ensureRecentAuth())) return;
          if (disposed) return;
          const data = {
            sku: fields.sku.value.trim(),
            name: fields.name.value,
            description: fields.description.value,
            category: fields.category.value || null,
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
          delete form.dataset.shopRevision;
          form.remove();
          toast(t("saved"));
          await refresh();
        } catch (e) {
          if (target && e.status === 409 && e.data?.messageKey === "shop.stale") {
            form.dataset.shopRevision = "stale";
            conflict.hidden = false;
            comparison.replaceChildren();
            message.textContent = e.message;
            loadLatest.hidden = false;
          } else fail(e);
        } finally {
          busy = false;
          save.disabled = !conflict.hidden && !loadLatest.hidden;
          render();
        }
      });
      body.append(form);
      productDraft = App.watchFormDraft?.(form);
    }
    async function openProduct(target = null) {
      if (busy || disposed) return;
      if (target?.id !== editing?.id) {
        if (productDraft?.isDirty() && !(await App.confirm(App.t("profile.discard_changes")))) return;
        if (busy || disposed) return;
        productDraft?.destroy();
        productDraft = null;
        editing = target;
        body.querySelector("[data-shop-product-form]")?.remove();
        render();
      }
      const firstField = body.querySelector("[data-shop-product-form] input");
      firstField?.scrollIntoView({ block: "center" });
      firstField?.focus({ preventScroll: true });
    }
    function renderProduct(p, target) {
      const row = node("tr");
      row.dataset.shopProduct = p.id;
      const status = node("td");
      status.append(
        node(
          "span",
          t(p.active ? "active" : "inactive"),
          "badge text-gray-800 " + (p.active ? "badge-light-success" : "badge-light")
        )
      );
      row.append(
        node("td", p.name, "fw-semibold text-break ps-4"),
        node("td", p.sku, "font-monospace text-break"),
        node(
          "td",
          t(p.kind) +
            (p.category ? " · " + (categories.find(category => category.id === p.category)?.name || p.category) : "")
        ),
        node("td", money(p.price), "text-nowrap"),
        status
      );
      if (write) {
        const actions = node("td");
        const menu = [{ label: t("edit"), action: () => openProduct(p) }];
        if (hasGrant("trash.write") && !p.active && p.sales === 0 && p.kind !== "addon")
          menu.push({
            label: App.t("frontend.trash.move_product"),
            danger: true,
            action: async () => {
              try {
                if (
                  !(await App.confirm(App.t("frontend.trash.confirm_move_product"))) ||
                  !(await App.ensureRecentAuth()) ||
                  disposed
                )
                  return;
                await request(base + "/products/" + encodeURIComponent(p.id), { method: "DELETE" });
                toast(App.t("frontend.trash.moved_to_trash"));
                await refresh();
              } catch (error) {
                fail(error);
              }
            }
          });
        actions.append(App.actionMenu(menu));
        row.append(actions);
      }
      target.append(row);
    }
    function renderOrder(order) {
      const card = node("article", "", "card card-body mb-4");
      card.dataset.shopOrder = order.id;
      card.append(
        node("h2", order.reference, "fs-5 text-break"),
        node("p", App.formatDateTime(order.createdAt), "text-muted fs-7"),
        node("strong", order.currency === "XTR" ? order.total + " XTR" : money(order.total), "fs-3 text-primary"),
        node("span", t(order.status), "badge badge-light-primary align-self-start my-3")
      );
      card.append(node("p", t("buyer") + ": " + order.userId, "text-break fs-7"));
      for (const item of order.items) {
        card.append(node("h3", item.name + " × " + item.quantity, "fs-5 text-break"));
        const expired = item.expiresAt && Date.parse(item.expiresAt) <= Date.now();
        card.append(
          node(
            "p",
            t(order.status === "refunded" ? "access_revoked" : expired ? "access_expired" : "access_granted"),
            "text-muted fs-7 mb-2"
          )
        );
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
        if (order.currency !== "XTR") {
          const b = button(t("refund"), () => refund(order));
          b.className = "btn btn-sm btn-light-danger align-self-start";
          b.dataset.shopRefund = "1";
          b.disabled = busy;
          card.append(b);
        }
      }
      list.append(card);
    }
    const list = node(view === "products" ? "tbody" : "div", "", view === "orders" ? "d-flex flex-column gap-3" : "");
    function render() {
      if (disposed || view !== "products") return;
      const form = body.querySelector("[data-shop-product-form]");
      if (
        form?.dataset.shopRevision ||
        productDraft?.isDirty() ||
        (form?.contains(document.activeElement) && document.activeElement.tagName !== "BUTTON")
      )
        return;
      productDraft?.destroy();
      productDraft = null;
      form?.remove();
      if (write) productForm();
    }

    async function refresh() {
      dirty = true;
      if (refreshing) return refreshing;
      refreshing = (async () => {
        do {
          dirty = false;
          if (view === "products") {
            [addons, categories] = await Promise.all([request(base + "/addons"), loadCategories()]);
            renderCategories();
          }
          if (disposed) return;
          render();
          if (pager) await (view === "products" ? pager.refresh() : pager.reload());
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
      tabs = node("nav", "", "nav nav-tabs nav-line-tabs nav-line-tabs-2x fs-6 gap-3 mb-5");
      tabs.setAttribute("role", "tablist");
      tabs.dataset.uiTablist = "";
      for (const key of ["products", "orders", ...(canReconcile ? ["reconciliation"] : [])]) {
        const url = new URL(location.href);
        url.searchParams.set("shopTab", key);
        url.searchParams.delete("focusOrder");
        const link = node("a", label(key), "nav-link" + (key === view ? " active" : ""));
        link.href = url.href;
        link.dataset.shopTab = key;
        link.setAttribute("role", "tab");
        link.setAttribute("aria-selected", String(key === view));
        link.tabIndex = key === view ? 0 : -1;
        tabs.append(link);
      }
      const toolbar = node("div", "", "admin-view-heading mb-5");
      toolbar.append(node("h2", t("admin_title"), "me-auto mb-0"));
      toolbar.append(button(t("refresh"), changed));
      if (view === "products" && write) {
        const create = button(t("new_product"), () => openProduct());
        create.className = "btn btn-sm btn-primary";
        toolbar.append(create);
      }
      body = node("div");
      if (view === "products") {
        const categoryPanel = node("details", "", "card border p-4 mb-4");
        categoryPanel.append(node("summary", App.t("shop.categories"), "fw-semibold cursor-pointer"));
        categoryHost = node("div", "", "mt-3");
        categoryPanel.append(categoryHost);
        body.append(categoryPanel);
        const wrapper = node("div", "", "table-responsive mb-5");
        wrapper.tabIndex = 0;
        wrapper.setAttribute("role", "region");
        wrapper.setAttribute("aria-label", t("products"));
        const table = node("table", "", "table table-row-dashed align-middle gy-4 admin-commerce-products");
        const head = node("thead");
        const row = node("tr", "", "fw-semibold text-gray-700");
        for (const key of ["name", "sku", "kind", "price", "status", ...(write ? ["actions"] : [])]) {
          const column = node("th", key === "actions" ? App.t("admin.actions") : t(key), key === "name" ? "ps-4" : "");
          column.scope = "col";
          row.append(column);
        }
        head.append(row);
        table.append(head, list);
        wrapper.append(table);
        body.append(wrapper);
      } else body.append(list);
      panel.append(toolbar, tabs, body);
      App.ui?.mount(tabs);
      if (view === "products") list.dataset.ui3ShopProducts = "1";
      else if (view === "orders") list.dataset.ui3ShopOrders = "1";
      else list.dataset.commerceReconciliation = "1";
      App.socket?.on("admin:commerce-changed", changed);
      App.socket?.on("connect", changed);
      await refresh();
    }

    function renderReconciliation(item) {
      const card = node("div", "", "border rounded p-3 mb-2");
      const link = node("a", item.reference, "fw-semibold text-break");
      link.href = "/admin?tab=commerce&shopTab=orders&focusOrder=" + encodeURIComponent(item.id);
      card.append(
        link,
        node("div", item.total.toLocaleString(App.lang || "vi") + " " + item.currency + " · " + t(item.status))
      );
      const checks = item.issues.length
        ? item.issues.map(code => reviewText("commerce_issue_" + code)).join(" · ")
        : App.t("admin_roadmap.commerce_balanced");
      card.append(node("div", checks, item.issues.length ? "text-warning" : "text-success"));
      for (const entry of item.payments)
        card.append(node("div", entry.source + " · " + entry.id, "text-muted text-break"));
      for (const grant of item.entitlements)
        card.append(node("div", grant.sku + " · " + grant.status, "text-muted text-break"));
      list.append(card);
    }
    function createPager() {
      if (view === "products")
        return App.ui.dataTable({
          tableId: "admin.shop-products",
          target: list,
          mode: "cursor",
          search: true,
          isActive: () => !disposed && list.isConnected,
          fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
            request(
              base +
                "/products?" +
                new URLSearchParams({
                  limit,
                  q: query.q || "",
                  ...(numbered ? { page } : cursor ? { cursor } : {})
                }),
              { signal }
            ),
          append: (items, { target }) => {
            for (const item of items) renderProduct(item, target);
          },
          onError: fail
        });
      return App.ui.remoteTable({
        target: list,
        mode: "cursor",
        limit: 20,
        isActive: () => !disposed && list.isConnected,
        fetchPage: async ({ cursor, signal }) => {
          const query = new URLSearchParams();
          if (cursor) query.set("before", cursor);
          const order = params.get("focusOrder");
          if (view === "orders" && order) query.set("order", order);
          const result = await request(base + "/" + view + (query.size ? "?" + query : ""), { signal });
          return view === "orders" ? { items: result.items, nextCursor: result.next } : result;
        },
        append: items => items.forEach(view === "orders" ? renderOrder : renderReconciliation),
        onEmpty: () => list.append(node("p", t("empty_orders"), "text-muted")),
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
