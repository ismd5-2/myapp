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
    const view =
      requested === "categories" || requested === "orders" || (canReconcile && requested === "reconciliation")
        ? requested
        : "products";
    const reviewText = key => App.t(["admin_roadmap", key].join("."));
    const label = key => (key === "reconciliation" ? App.t("admin_roadmap.commerce_reconciliation") : t(key));
    let disposed = false,
      busy = false,
      dirty = false,
      refreshing = null,
      pager,
      draft,
      editor,
      createButton,
      heading,
      filters,
      categoryFilter,
      kindFilter,
      categorySearch,
      body,
      tabs;
    let addons = [],
      categories = [],
      categoryHost;
    const controller = new AbortController();
    const read = url => request(url, { signal: controller.signal });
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
      if (options) el.dataset.uiSelect = key === "kind" ? "" : "search";
      if (type === "textarea") el.dataset.uiAutosize = "";
      if ((type === "text" && !options) || type === "textarea") el.dataset.uiMaxlength = "";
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
      const caption = node("span", t(key), "form-label d-block");
      if (type === "checkbox") {
        label.className = "form-check form-switch form-check-custom mb-3 gap-3";
        caption.className = "form-check-label fw-semibold text-gray-800";
        label.append(el, caption);
      } else label.append(caption, el);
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
        const page = await read(
          base + "/categories?" + new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) })
        );
        result.push(...page.items);
        cursor = page.nextCursor;
        if (result.length >= 1000 && cursor) throw new Error(App.t("frontend.trash.category_limit"));
      } while (cursor && !disposed);
      return result;
    }
    function image(product) {
      const img = node("img", "", "commerce-thumb");
      img.alt = "";
      img.loading = "lazy";
      const fallback = "/media/shop/" + product.kind + ".svg";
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
    function showEditor(form, title) {
      editor = form;
      body.hidden = true;
      createButton.hidden = true;
      heading.textContent = title;
      panel.append(form);
      App.ui?.mount(form);
      draft = App.watchFormDraft?.(form);
      heading.scrollIntoView({ block: "nearest" });
      form.querySelector('input[name="name"], input[name="category_name"]')?.focus({ preventScroll: true });
    }
    function closeEditor() {
      if (!editor) return;
      cover?.cleanup();
      cover = null;
      draft?.destroy();
      draft = null;
      App.ui?.unmount(editor);
      editor.remove();
      editor = null;
      createButton.hidden = false;
      body.hidden = false;
      heading.textContent = t("admin_title");
      createButton.focus({ preventScroll: true });
    }
    function footer(form, save) {
      const bar = node("div", "", "commerce-form-footer");
      const cancel = button(App.t("common.cancel"), async () => {
        if (busy || (draft?.isDirty() && !(await App.confirm(App.t("profile.discard_changes"))))) return;
        if (!disposed && !busy) closeEditor();
      });
      cancel.className = "btn btn-sm btn-light";
      bar.append(cancel, save);
      form.append(bar);
    }
    function setupCode(name, code, creating) {
      name.required = code.required = true;
      name.maxLength = 160;
      code.maxLength = 60;
      code.placeholder = t("autosku");
      code.parentElement.append(node("span", t("code_hint"), "form-text d-block"));
      let auto = creating;
      const suggest = () =>
        name.value
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/đ/g, "d")
          .replace(/[^a-z0-9]+/g, "-")
          .slice(0, 60)
          .replace(/^-|-$/g, "");
      name.addEventListener("input", () => {
        if (auto) code.value = suggest();
      });
      code.addEventListener("input", () => {
        auto = !code.value;
      });
      code.addEventListener("blur", () => {
        code.value = code.value.trim().toLowerCase() || (auto ? suggest() : "");
      });
    }
    function checkName(name, code) {
      if (!name.value.trim()) {
        name.focus();
        toast(t("invalid_name"), true);
        return false;
      }
      code.value = code.value.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9_-]{1,59}$/.test(code.value)) {
        code.focus();
        toast(t("code_hint"), true);
        return false;
      }
      return true;
    }
    function editCategory(category = null) {
      if (busy || disposed || !write || editor) return;
      const form = node("form", "", "commerce-form");
      form.dataset.shopCategoryForm = "";
      const group = node("div", "", "commerce-section");
      const name = field(group, "category_name", category?.name || "");
      const slug = field(group, "category_slug", category?.slug || "");
      setupCode(name, slug, !category);
      const description = field(group, "description", category?.description || "", "textarea");
      description.maxLength = 500;
      description.rows = 4;
      form.append(group);
      const save = node("button", t("category_save"), "btn btn-sm btn-primary");
      save.type = "submit";
      footer(form, save);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (busy || disposed || !checkName(name, slug)) return;
        busy = save.disabled = true;
        try {
          if (!(await App.ensureRecentAuth()) || disposed) return;
          const data = {
            name: name.value.trim(),
            slug: slug.value,
            description: description.value,
            ...(category ? { revision: category.revision } : {})
          };
          name.disabled = slug.disabled = description.disabled = true;
          await request(base + "/categories" + (category ? "/" + category.id : ""), {
            method: category ? "PUT" : "POST",
            body: data
          });
          if (disposed) return;
          closeEditor();
          toast(t("category_saved"));
          await refresh();
        } catch (error) {
          if (error.data?.messageKey === "shop.stale") toast(t("category_changed"), true);
          else fail(error);
        } finally {
          busy = save.disabled = name.disabled = slug.disabled = description.disabled = false;
        }
      });
      showEditor(form, t(category ? "category_edit" : "category_new"));
    }
    async function discard(item, category = false) {
      if (busy || disposed || editor || !write || !hasGrant("trash.write")) return;
      busy = true;
      try {
        const key = category ? "shop.category_confirm" : item.active ? "shop.confirm_unpublish" : "shop.confirm_delete";
        if (
          !(await App.confirm(App.t(key, { name: item.name }), { signal: controller.signal, waitForClose: true })) ||
          disposed ||
          !(await App.ensureRecentAuth()) ||
          disposed
        )
          return;
        await request(base + (category ? "/categories/" : "/products/") + item.id, {
          method: "DELETE",
          body: { revision: item.revision, ...(!category && { unpublish: item.active }) }
        });
        toast(App.t("frontend.trash.moved_to_trash"));
        await refresh();
      } catch (error) {
        fail(error);
      } finally {
        busy = false;
      }
    }
    function renderCategories() {
      if (!categoryHost || disposed) return;
      const term = categorySearch.value.trim().toLowerCase();
      categoryHost.replaceChildren();
      for (const item of categories) {
        if (term && ![item.name, item.slug].some(value => value.toLowerCase().includes(term))) continue;
        const row = node("article", "", "commerce-category");
        row.dataset.shopCategory = item.id;
        const icon = node("i", "", "ki-outline ki-category fs-2 text-primary");
        icon.setAttribute("aria-hidden", "true");
        const details = node("div", "", "flex-grow-1 min-w-0");
        details.append(node("h3", item.name, "fs-5 mb-1"), node("code", item.slug, "text-muted"));
        if (item.description) details.append(node("p", item.description, "mt-2 mb-0 text-gray-700"));
        row.append(icon, details);
        if (write) {
          const menu = [{ label: t("edit"), action: () => editCategory(item) }];
          if (hasGrant("trash.write"))
            menu.push({ label: t("category_delete"), danger: true, action: () => discard(item, true) });
          row.append(App.actionMenu(menu));
        }
        categoryHost.append(row);
      }
      if (!categoryHost.childElementCount)
        categoryHost.append(
          node("p", t(term ? "category_no_results" : "category_empty"), "text-muted text-center py-8")
        );
    }
    function imageField(parent, product, kind) {
      const preview = image(product);
      preview.className = "commerce-preview";
      const input = node("input", "", "visually-hidden");
      input.type = "file";
      input.name = "imageUpload";
      input.accept = "image/jpeg,image/png,image/webp";
      const label = node("label", t("image_choose"), "btn btn-sm btn-light-primary");
      label.append(input);
      const remove = button(t("image_remove"), () => {
        input.value = "";
        cleared.checked = true;
        cleared.dispatchEvent(new Event("change", { bubbles: true }));
        update();
      });
      remove.className = "btn btn-sm btn-light-danger";
      const cleared = node("input");
      cleared.type = "checkbox";
      cleared.name = "removeImage";
      cleared.hidden = true;
      const actions = node("div", "", "d-flex flex-wrap gap-2");
      actions.append(label, remove, cleared);
      parent.append(preview, actions, node("span", t("image_hint"), "form-text d-block mb-4"));
      let original = product.imageUrl;
      let localUrl;
      function update() {
        if (localUrl) URL.revokeObjectURL(localUrl);
        const file = input.files[0];
        localUrl = file ? URL.createObjectURL(file) : null;
        const src = localUrl || (!cleared.checked && original);
        preview.src = src || "/media/shop/" + kind.value + ".svg";
        remove.hidden = !src;
      }
      input.addEventListener("change", () => {
        if (input.files.length) {
          const file = input.files[0];
          if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
            input.value = "";
            toast(t("image_invalid"), true);
          } else cleared.checked = false;
        }
        update();
      });
      kind.addEventListener("change", update);
      update();
      return {
        input,
        remove,
        refresh(url) {
          original = url;
          update();
        },
        cleanup() {
          if (localUrl) URL.revokeObjectURL(localUrl);
        },
        async payload() {
          if (!input.files.length) return cleared.checked ? { imageUpload: null } : {};
          return {
            imageUpload: await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = () => reject(new Error(t("image_invalid")));
              reader.readAsDataURL(input.files[0]);
            })
          };
        }
      };
    }
    let cover;
    function productForm(target = null) {
      if (busy || disposed || !write || editor) return;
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
      const form = node("form", "", "commerce-form");
      form.dataset.shopProductForm = "1";
      const layout = node("div", "", "commerce-fields");
      const left = node("div"),
        right = node("div");
      layout.append(left, right);
      form.append(layout);
      const group = (parent, key) => {
        const section = node("fieldset", "", "commerce-section");
        section.append(node("legend", t(key), "float-none fs-5 fw-bold mb-4"));
        parent.append(section);
        return section;
      };
      const info = group(left, "product_information");
      const fulfillment = group(left, "product_fulfillment");
      const picture = group(right, "image");
      const pricing = group(right, "product_pricing");
      const fields = {};
      fields.name = field(info, "name", p.name);
      fields.sku = field(info, "sku", p.sku);
      setupCode(fields.name, fields.sku, !target);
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
      fields.description = field(info, "description", p.description, "textarea");
      fields.description.rows = 3;
      fields.delivery = field(fulfillment, "delivery", p.delivery, "textarea");
      fields.delivery.rows = 3;
      fields.delivery.parentElement.append(node("span", t("delivery_hint"), "form-text d-block"));
      fields.price = field(pricing, "price", p.price, "number");
      fields.active = field(pricing, "active", p.active, "checkbox");
      pricing.append(node("span", t("sale_hint"), "form-text d-block"));
      fields.days = field(fulfillment, "days", p.days, "number");
      fields.requirePurchase = field(fulfillment, "requirePurchase", p.requirePurchase, "checkbox");
      cover = imageField(picture, p, fields.kind);
      fields.addon = field(fulfillment, "addon", p.addon, "text", [
        ["", t("none")],
        ...addons.map(a => [a._id, (a.manifest?.name || a._id) + (a.enabled ? "" : " (" + t("inactive") + ")")])
      ]);
      fields.price.min = "1";
      fields.price.max = "1000000000000";
      fields.days.min = "0";
      fields.days.max = "3650";
      fields.description.maxLength = 2000;
      fields.delivery.maxLength = 10000;
      fields.price.required = true;
      const sync = () => {
        for (const [key, hidden] of [
          ["addon", fields.kind.value !== "addon"],
          ["requirePurchase", fields.kind.value !== "addon"],
          ["days", fields.kind.value === "digital"]
        ]) {
          fields[key].disabled = hidden || (key === "addon" && !!target?.sales);
          fields[key].parentElement.classList.toggle("d-none", hidden);
        }
        fields.sku.disabled = fields.kind.disabled = !!target?.sales;
        fields.addon.required = fields.kind.value === "addon";
        fields.delivery.required = fields.active.checked && fields.kind.value !== "addon";
      };
      fields.kind.addEventListener("change", sync);
      fields.active.addEventListener("change", sync);
      sync();
      if (target?.sales) info.append(node("p", t("identity_locked"), "form-text"));
      const addonNote = node("p", t("product_hint"), "form-text");
      fields.addon.parentElement.append(addonNote);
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
          const latest = await read(base + "/products/" + encodeURIComponent(target.id));
          if (disposed || !form.isConnected) return;
          for (const [key, control] of Object.entries(fields)) {
            if (control.type === "checkbox") {
              if (control.checked === Boolean(target[key])) control.checked = Boolean(latest[key]);
            } else if (control.value === String(target[key] ?? "")) {
              control.value = String(latest[key] ?? "");
            }
          }
          cover.refresh(latest.imageUrl);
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
          sync();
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
      form.append(conflict);
      footer(form, save);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (busy || disposed || save.disabled || !checkName(fields.name, fields.sku)) return;
        if (fields.delivery.required && !fields.delivery.value.trim()) {
          fields.delivery.focus();
          return toast(t("delivery_required"), true);
        }
        if (fields.description.value.length > 2000 || fields.delivery.value.length > 10000)
          return toast(t("invalid_product"), true);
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
          const controls = [...Object.values(fields), cover.input, cover.remove];
          const previous = controls.map(control => control.disabled);
          controls.forEach(control => {
            control.disabled = true;
          });
          try {
            Object.assign(data, await cover.payload());
            if (disposed) return;
            await request(base + "/products" + (target ? "/" + target.id : ""), {
              method: target ? "PUT" : "POST",
              body: data
            });
          } finally {
            controls.forEach((control, i) => {
              control.disabled = previous[i];
            });
          }
          if (disposed) return;
          closeEditor();
          toast(t(data.active ? "product_saved" : "product_hidden"));
          await refresh();
        } catch (e) {
          if (target && e.status === 409 && e.data?.messageKey === "shop.stale") {
            form.dataset.shopRevision = "stale";
            conflict.hidden = false;
            comparison.replaceChildren();
            message.textContent = e.message;
            loadLatest.hidden = false;
          } else {
            if (e.data?.messageKey === "shop.duplicate_sku") fields.sku.focus();
            if (e.data?.messageKey === "shop.category_missing") await refresh().catch(fail);
            fail(e);
          }
        } finally {
          busy = false;
          save.disabled = !conflict.hidden && !loadLatest.hidden;
        }
      });
      showEditor(form, t(target ? "edit_product" : "new_product"));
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
      const name = node("td", "", "ps-4");
      const title = node("div", "", "d-flex gap-3 align-items-center fw-semibold text-break");
      title.append(image(p), node("span", p.name));
      name.append(title);
      row.append(
        name,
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
        const menu = [{ label: t("edit"), action: () => productForm(p) }];
        if (p.active) menu.push({ label: t("product_preview"), href: "/shop?tab=catalog&product=" + p.id });
        if (hasGrant("trash.write") && p.sales === 0 && p.kind !== "addon") {
          menu.push({ divider: true }, { label: t("delete_product"), danger: true, action: () => discard(p) });
        }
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
    function refreshOptions() {
      const selected = categoryFilter.value;
      categoryFilter.replaceChildren(
        new Option(t("category_all"), ""),
        ...categories.map(item => new Option(item.name, item.id))
      );
      categoryFilter.value = categories.some(item => item.id === selected) ? selected : "";
      if (!editor || view !== "products") return;
      const select = editor.elements.namedItem("category");
      const current = select.value;
      select.replaceChildren(
        new Option(t("category_none"), ""),
        ...categories.map(item => new Option(item.name, item.id))
      );
      if (current && !categories.some(item => item.id === current))
        select.append(new Option(t("category_missing"), current));
      select.value = current;
    }
    async function refresh() {
      dirty = true;
      if (refreshing) return refreshing;
      refreshing = (async () => {
        do {
          dirty = false;
          if (view === "products") {
            [addons, categories] = await Promise.all([write ? read(base + "/addons") : [], loadCategories()]);
            refreshOptions();
          } else if (view === "categories") {
            categories = await loadCategories();
            renderCategories();
          }
          if (disposed) return;
          if (createButton) createButton.disabled = false;
          if (view === "categories") continue;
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
      for (const key of ["products", "categories", "orders", ...(canReconcile ? ["reconciliation"] : [])]) {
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
      heading = node("h2", t("admin_title"), "me-auto mb-0");
      toolbar.append(heading, button(t("refresh"), changed));
      if (write && (view === "products" || view === "categories")) {
        createButton = button(t(view === "products" ? "new_product" : "category_new"), () =>
          view === "products" ? productForm() : editCategory()
        );
        createButton.dataset.shopCreate = view;
        createButton.className = "btn btn-sm btn-primary";
        createButton.prepend(node("i", "", "ki-outline ki-plus fs-4"));
        createButton.disabled = true;
        toolbar.append(createButton);
      }
      body = node("div");
      if (view === "categories") {
        categorySearch = node("input", "", "form-control form-control-sm mb-3");
        categorySearch.type = "search";
        categorySearch.placeholder = t("category_search");
        categorySearch.setAttribute("aria-label", t("category_search"));
        categorySearch.addEventListener("input", renderCategories);
        categoryHost = node("div");
        body.append(categorySearch, categoryHost);
      } else if (view === "products") {
        body.className = "commerce-list";
        filters = node("div", "", "commerce-filters");
        const filter = (label, options) => {
          const select = node("select", "", "form-select form-select-sm");
          select.setAttribute("aria-label", t(label));
          select.dataset.uiSelect = label === "category" ? "search" : "";
          for (const [value, key] of options) select.append(new Option(t(key), value));
          select.addEventListener("change", () => pager?.reload().catch(fail));
          filters.append(select);
          return select;
        };
        categoryFilter = filter("category", [["", "category_all"]]);
        kindFilter = filter("kind", [["", "all_kinds"], ...["digital", "service", "addon"].map(key => [key, key])]);
        body.append(filters);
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
      if (filters) App.ui?.mount(filters);
      if (view === "products") list.dataset.ui3ShopProducts = "1";
      else if (view === "orders") list.dataset.ui3ShopOrders = "1";
      else if (view === "reconciliation") list.dataset.commerceReconciliation = "1";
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
                  ...(kindFilter.value && { kind: kindFilter.value }),
                  ...(categoryFilter.value && { category: categoryFilter.value }),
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
        if (filters) App.ui?.unmount(filters);
        pager?.destroy();
        controller.abort();
        draft?.destroy();
        cover?.cleanup();
        if (editor) App.ui?.unmount(editor);
        App.socket?.off("admin:commerce-changed", changed);
        App.socket?.off("connect", changed);
      }
    };
  });
})();
