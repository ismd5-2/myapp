/** Guest menu, option picker, persistent cart and private receipt tracking. */
(() => {
  const root = document.querySelector("[data-food-menu]");
  if (!root) return;
  let menu = JSON.parse(document.querySelector("#food-menu-data").textContent),
    category = "all",
    query = "";
  const $ = selector => root.querySelector(selector);
  const preferredTheme = () => {
    try {
      return localStorage.getItem("kt_theme_mode_value") || root.dataset.siteTheme || "system";
    } catch {
      return root.dataset.siteTheme || "system";
    }
  };
  const accent = /^#[a-f0-9]{6}$/i.test(menu.restaurant.accent) ? menu.restaurant.accent : "#a43f32";
  const rgb = [1, 3, 5].map(offset => parseInt(accent.slice(offset, offset + 2), 16));
  root.style.setProperty("--bs-primary-rgb", rgb.join(","));
  const [r, g, b] = rgb.map(channel => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  root.style.setProperty("--bs-primary-inverse", luminance > 0.179 ? "#000" : "#fff");
  if (luminance > 0.14) root.style.setProperty("--ink-light", "color-mix(in srgb, var(--accent) 43%, black)");
  const systemTheme = matchMedia("(prefers-color-scheme: dark)");
  const setTheme = value =>
    document.documentElement.setAttribute(
      "data-bs-theme",
      value === "system" ? (systemTheme.matches ? "dark" : "light") : value === "dark" ? "dark" : "light"
    );
  setTheme(preferredTheme());
  systemTheme.addEventListener("change", () => {
    if (preferredTheme() === "system") setTheme("system");
  });
  $("[data-theme-toggle]").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-bs-theme") === "dark" ? "light" : "dark";
    try {
      localStorage.setItem("kt_theme_mode_value", next);
    } catch {}
    setTheme(next);
  });
  $("[data-language]").addEventListener("change", event => {
    const url = new URL("/change-language", location.origin);
    url.searchParams.set("lang", event.target.value);
    url.searchParams.set("redirect", location.pathname + location.search + location.hash);
    location.assign(url.href);
  });
  $("[data-clear-search]").addEventListener("click", () => {
    $("[data-search]").value = "";
    query = "";
    renderProducts();
    $("[data-search]").focus();
  });
  const money = value =>
    new Intl.NumberFormat(App.i18n.language === "en" ? "en-US" : "vi-VN", {
      style: "currency",
      currency: "VND"
    }).format(value);
  const itemCount = value =>
    App.t(value === 1 ? "food_order.guest.count_one" : "food_order.guest.count_many", { count: value });
  const labels = {
    new: App.t("food_order.guest.status_new"),
    confirmed: App.t("food_order.guest.status_confirmed"),
    preparing: App.t("food_order.guest.status_preparing"),
    ready: App.t("food_order.guest.status_ready"),
    shipping: App.t("food_order.guest.status_shipping"),
    delivered: App.t("food_order.guest.status_delivered"),
    completed: App.t("food_order.guest.status_completed"),
    cancelled: App.t("food_order.guest.status_cancelled")
  };
  const modes = {
    dine_in: App.t("food_order.guest.dine_in"),
    takeaway: App.t("food_order.guest.takeaway"),
    delivery: App.t("food_order.guest.delivery")
  };
  const node = (tag, text = "", cls = "") => {
    const e = document.createElement(tag);
    e.textContent = text;
    const classes = {
      primary: "btn btn-primary",
      quiet: "btn btn-light",
      full: "w-100",
      "product-card": "product-card card",
      "product-badge": "product-badge badge badge-light-primary",
      "receipt-status": "receipt-status badge badge-light-success",
      "order-history-btn": "order-history-btn btn btn-light"
    };
    e.className = cls
      .split(" ")
      .map(value => classes[value] || value)
      .join(" ");
    if (tag === "button" && !e.classList.contains("btn") && !e.classList.contains("product-open"))
      e.classList.add("btn", "btn-sm", "btn-light");
    return e;
  };
  const button = (text, action, cls = "") => {
    const e = node("button", text, cls);
    e.type = "button";
    e.addEventListener("click", action);
    return e;
  };
  const load = (key, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(key)) || fallback;
    } catch {
      return fallback;
    }
  };
  const store = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  };
  let cart = load("food-order.cart", []),
    history = load("food-order.receipts", []);
  if (!Array.isArray(cart)) cart = [];
  if (!Array.isArray(history)) history = [];
  cart = cart
    .filter(
      item =>
        item &&
        typeof item.productId === "string" &&
        Number.isInteger(item.quantity) &&
        item.quantity > 0 &&
        item.quantity <= 30 &&
        Array.isArray(item.selections) &&
        item.selections.every(
          s =>
            s &&
            typeof s.groupId === "string" &&
            typeof s.optionId === "string" &&
            (s.quantity === undefined || (Number.isSafeInteger(s.quantity) && s.quantity > 0))
        ) &&
        typeof item.note === "string"
    )
    .slice(0, 40);
  history = history
    .filter(item => item && typeof item.id === "string" && /^[a-f0-9]{64}$/.test(item.token))
    .slice(0, 10);
  async function request(url, options = {}) {
    const cookie = document.cookie.split("; ").find(c => c.startsWith("csrf_token="));
    const headers = {
      "content-type": "application/json",
      "x-csrf-token": cookie
        ? decodeURIComponent(cookie.slice(11))
        : document.querySelector("meta[name=csrf-token]")?.content || "",
      ...options.headers
    };
    const response = await fetch("/share/food-order" + url, { credentials: "same-origin", ...options, headers });
    const type = response.headers.get("content-type") || "";
    const data = type.includes("application/json") ? await response.json() : null;
    if (!response.ok || !data?.status) {
      const error = new Error(data?.message || App.t("food_order.guest.request_error"));
      error.status = response.status;
      error.checkoutRejected = Boolean(data && data.status === false && [400, 409, 422].includes(response.status));
      throw error;
    }
    return data.data;
  }
  function open(title) {
    $("[data-dialog-title]").textContent = title;
    const body = $("[data-dialog-body]");
    body.replaceChildren();
    $("[data-dialog]").scrollTop = 0;
    if (!$("[data-dialog]").open) $("[data-dialog]").showModal();
    return body;
  }
  function notice(body, message) {
    App.toast(message, true);
  }
  $("[data-close]").addEventListener("click", () => $("[data-dialog]").close());
  $("[data-dialog]").addEventListener("click", e => {
    if (e.target === $("[data-dialog]")) {
      const r = e.target.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close();
    }
  });
  function product(item) {
    return menu.products.find(p => p.id === item.productId);
  }
  const selectionText = s =>
    s.unit
      ? `${s.name} × ${s.quantity ?? 1}/${s.unit} = ${money(s.price * (s.quantity ?? 1))}`
      : `${s.name} = ${money(s.price * (s.quantity ?? 1))}`;
  function selectionLines(parent, selections, quantity = 1) {
    if (quantity > 1 && selections.some(s => s.unit))
      parent.append(node("p", App.t("food_order.guest.toppings_per_item"), "summary-note"));
    for (const s of selections) parent.append(node("p", selectionText(s), "selection-line"));
  }
  function itemDetails(item) {
    const p = product(item);
    if (!p) return null;
    let unitPrice = p.price;
    const selected = [];
    for (const s of item.selections) {
      const g = p.groups.find(g => g.id === s.groupId),
        o = g?.options.find(o => o.id === s.optionId);
      const quantity = s.quantity ?? 1;
      if (!o || !Number.isSafeInteger(quantity) || quantity < 1 || (!g.quantityEnabled && quantity !== 1)) return null;
      unitPrice += o.price * quantity;
      selected.push({ ...o, quantity, unit: o.unit || (g.quantityEnabled ? App.t("food_order.guest.serving") : "") });
    }
    for (const g of p.groups) {
      if (!g.quantityEnabled && item.selections.filter(s => s.groupId === g.id).length !== 1) return null;
    }
    if (new Set(item.selections.map(s => s.groupId + ":" + s.optionId)).size !== item.selections.length) return null;
    if (!Number.isSafeInteger(unitPrice) || !Number.isSafeInteger(unitPrice * item.quantity)) return null;
    return { p, unitPrice, selected, total: unitPrice * item.quantity };
  }
  cart = cart.filter(item => itemDetails(item));
  function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg"),
      use = document.createElementNS(ns, "use");
    svg.setAttribute("aria-hidden", "true");
    use.setAttribute("href", "#" + name);
    svg.append(use);
    return svg;
  }
  function categories() {
    const target = $("[data-categories]");
    for (const c of [{ id: "all", name: App.t("food_order.guest.all") }, ...menu.categories]) {
      const b = button(
        c.name,
        () => {
          category = c.id;
          for (const item of target.children) item.setAttribute("aria-pressed", String(item === b));
          b.scrollIntoView({ block: "nearest", inline: "nearest" });
          renderProducts();
        },
        "category-btn btn btn-sm"
      );
      b.setAttribute("aria-pressed", String(category === c.id));
      target.append(b);
    }
  }
  function markQuantities() {
    const quantities = new Map();
    for (const item of cart) quantities.set(item.productId, (quantities.get(item.productId) || 0) + item.quantity);
    for (const badge of root.querySelectorAll("[data-in-cart]")) {
      const amount = quantities.get(badge.dataset.inCart) || 0;
      badge.hidden = !amount;
      badge.textContent = amount ? "✓ " + itemCount(amount) : "";
      badge
        .closest(".product-open")
        .setAttribute("aria-description", amount ? App.t("food_order.guest.cart") + " · " + itemCount(amount) : "");
    }
  }
  function renderProducts() {
    const normalize = text =>
      text
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .toLowerCase();
    const needle = normalize(query.trim());
    const rows = menu.products.filter(
      p => (category === "all" || p.categoryId === category) && normalize(p.name + " " + p.description).includes(needle)
    );
    const sort = $("[data-sort]").value;
    if (sort !== "menu") rows.sort((a, b) => (sort === "asc" ? a.price - b.price : b.price - a.price));
    $("[data-clear-search]").hidden = !query;
    $("[data-category-title]").textContent =
      category === "all"
        ? App.t("food_order.guest.menu")
        : menu.categories.find(c => c.id === category)?.name || App.t("food_order.guest.menu");
    $("[data-result-count]").textContent = itemCount(rows.length);
    $("[data-empty]").hidden = rows.length > 0;
    $("[data-products]").replaceChildren(
      ...rows.map(p => {
        const card = node("article", "", "product-card"),
          b = button("", () => detail(p), "product-open");
        b.setAttribute(
          "aria-label",
          (p.available ? App.t("food_order.guest.choose_prefix") : App.t("food_order.guest.sold_out") + " · ") +
            p.name +
            " · " +
            money(p.price)
        );
        b.disabled = !p.available;
        const imageWrap = node("div", "", "product-image-wrap");
        if (p.image) {
          const img = node("img", "", "product-image");
          img.src = p.image;
          img.alt = p.name;
          img.loading = "lazy";
          imageWrap.append(img);
        } else {
          const placeholder = node("div", "", "product-placeholder");
          placeholder.append(icon("bowl"));
          imageWrap.append(placeholder);
        }
        const badge = node("span", "", "in-cart");
        badge.dataset.inCart = p.id;
        imageWrap.append(badge);
        if (!p.available || p.featured)
          imageWrap.append(
            node(
              "span",
              p.available ? App.t("food_order.guest.featured") : App.t("food_order.guest.sold_out"),
              "product-badge" + (!p.available ? " sold-out" : "")
            )
          );
        const info = node("div", "", "product-info"),
          price = node("div", "", "price-row");
        price.append(node("strong", money(p.price)), node("span", p.available ? "+" : "—", "add-circle"));
        info.append(node("h3", p.name), node("p", p.description), price);
        b.append(imageWrap, info);
        card.append(b);
        return card;
      })
    );
    markQuantities();
    const tools = $(".menu-tools");
    if (tools.parentElement.getBoundingClientRect().top < 0) tools.parentElement.scrollIntoView({ block: "start" });
  }
  function quantity(value, onChange, min = 0, max = 30, name = App.t("food_order.guest.item"), editable = false) {
    const r = node("div", "", "quantity"),
      label = node(editable ? "input" : "span", editable ? "" : String(value));
    if (editable) {
      label.type = "number";
      label.min = min;
      label.step = 1;
      label.required = true;
      label.setAttribute("aria-label", App.t("food_order.guest.quantity_prefix") + name);
      label.className = "topping-count form-control";
      label.addEventListener("input", () => {
        const next = Number(label.value);
        if (!label.value || !Number.isSafeInteger(next) || next < min || next > max) {
          label.setCustomValidity(App.t("food_order.guest.integer_required"));
          return;
        }
        label.setCustomValidity("");
        value = next;
        update(false);
        onChange(value);
      });
    } else label.setAttribute("aria-live", "polite");
    const minus = button("−", () => change(-1)),
      plus = button("+", () => change(1));
    minus.setAttribute("aria-label", App.t("food_order.guest.decrease_prefix") + name);
    plus.setAttribute("aria-label", App.t("food_order.guest.increase_prefix") + name);
    function update(write = true) {
      minus.disabled = value <= min;
      plus.disabled = value >= max;
      if (write) {
        if (editable) {
          label.value = value;
          label.setCustomValidity("");
        } else label.textContent = String(value);
      }
    }
    function change(delta) {
      value = Math.max(min, Math.min(max, value + delta));
      update();
      onChange(value);
    }
    r.append(minus, label, plus);
    update();
    return r;
  }
  function renderCart(target) {
    target.replaceChildren();
    if (!cart.length) {
      const empty = node("div", "", "empty-cart");
      empty.append(icon("bag"), node("p", App.t("food_order.guest.empty_cart")));
      target.append(empty);
    }
    cart.forEach((item, index) => {
      const d = itemDetails(item);
      if (!d) return;
      const line = node("div", "", "cart-line"),
        bottom = node("div", "", "cart-line-bottom");
      bottom.append(
        quantity(item.quantity, value => {
          if (value <= 0) cart.splice(index, 1);
          else {
            if (count() - item.quantity + value > 100) {
              App.toast(App.t("food_order.guest.cart_limit"), true);
              saveCart();
              return;
            }
            item.quantity = value;
          }
          saveCart();
        }),
        node("strong", money(d.total))
      );
      line.append(node("h3", d.p.name));
      selectionLines(line, d.selected, item.quantity);
      if (item.note) line.append(node("p", item.note));
      line.append(
        bottom,
        button(App.t("food_order.guest.edit"), () => detail(d.p, index), "btn btn-sm btn-light-primary mt-3")
      );
      if (!d.p.available) line.append(node("p", App.t("food_order.guest.unavailable"), "error-message"));
      target.append(line);
    });
  }
  const subtotal = () => cart.reduce((sum, item) => sum + (itemDetails(item)?.total || 0), 0);
  const count = () => cart.reduce((sum, item) => sum + item.quantity, 0);
  function saveCart() {
    store("food-order.cart", cart);
    markQuantities();
    renderCart($("[data-cart]"));
    const modalCart = $("[data-dialog-body] [data-dialog-cart]");
    if (modalCart) renderCart(modalCart);
    $("[data-subtotal]").textContent = money(subtotal());
    $("[data-cart-count]").textContent = itemCount(count());
    $("[data-checkout]").disabled = !cart.length || !menu.restaurant.acceptOrders;
    $("[data-mobile-cart]").hidden = !cart.length;
    $("[data-mobile-count]").textContent = itemCount(count());
    $("[data-mobile-total]").textContent = money(subtotal());
    const modalNext = $("[data-dialog-body] [data-cart-next]");
    if (modalNext) {
      modalNext.textContent = App.t("food_order.guest.continue_prefix") + money(subtotal());
      modalNext.disabled = !cart.length || !menu.restaurant.acceptOrders;
    }
  }
  function field(form, label, tag = "input", value = "") {
    const l = node("label", label, "field"),
      control = node(tag);
    control.setAttribute("aria-label", label);
    control.className = tag === "select" ? "form-select" : "form-control";
    control.value = value;
    l.append(control);
    form.append(l);
    return control;
  }
  function detail(p, editIndex = null) {
    const original = editIndex === null ? null : cart[editIndex];
    const body = open(p.name),
      form = node("form");
    if (p.image) {
      const img = node("img", "", "detail-image");
      img.src = p.image;
      img.alt = p.name;
      form.append(img);
    }
    form.append(node("p", p.description, "detail-description"));
    const groupInputs = [];
    for (const g of p.groups) {
      const group = node("fieldset", "", "option-group"),
        legend = node("legend", g.name);
      legend.append(
        node("small", g.quantityEnabled ? App.t("food_order.guest.topping_hint") : App.t("food_order.guest.size_hint"))
      );
      group.append(legend);
      const inputs = [];
      for (const o of g.options) {
        if (g.quantityEnabled) {
          const row = node("div", "", "topping-row"),
            caption = node("div");
          const selection = {
            value: o.id,
            quantity: original?.selections.find(s => s.groupId === g.id && s.optionId === o.id)?.quantity || 0
          };
          inputs.push(selection);
          caption.append(
            node("strong", o.name),
            node("small", money(o.price) + "/" + (o.unit || App.t("food_order.guest.serving")))
          );
          row.append(
            caption,
            quantity(
              selection.quantity,
              value => {
                selection.quantity = value;
                price();
              },
              0,
              Number.MAX_SAFE_INTEGER,
              o.name,
              true
            )
          );
          group.append(row);
          continue;
        }
        const l = node("label", "", "option-label"),
          i = node("input");
        i.type = "radio";
        i.className = "form-check-input";
        i.name = g.id;
        i.value = o.id;
        i.checked = original
          ? original.selections.some(s => s.groupId === g.id && s.optionId === o.id)
          : inputs.length === 0;
        inputs.push(i);
        l.append(i, node("span", o.name), node("span", o.price ? "+ " + money(o.price) : ""));
        group.append(l);
      }
      form.append(group);
      groupInputs.push({ g, inputs });
    }
    const note = field(form, App.t("food_order.guest.item_note"), "textarea");
    note.maxLength = 300;
    note.value = original?.note || "";
    let qty = original?.quantity || 1;
    const selections = () =>
      groupInputs.flatMap(({ g, inputs }) =>
        inputs
          .filter(i => (g.quantityEnabled ? i.quantity > 0 : i.checked))
          .map(i => ({ groupId: g.id, optionId: i.value, quantity: g.quantityEnabled ? i.quantity : 1 }))
      );
    const actions = node("div", "", "detail-actions"),
      add = node("button", "", "primary");
    add.type = "submit";
    add.disabled = !menu.restaurant.acceptOrders;
    const price = () => {
      const d = itemDetails({ productId: p.id, selections: selections(), quantity: qty });
      const sum = selections().reduce(
        (sum, s) =>
          sum + p.groups.find(g => g.id === s.groupId).options.find(o => o.id === s.optionId).price * s.quantity,
        p.price
      );
      add.textContent =
        App.t(original ? "food_order.guest.save_prefix" : "food_order.guest.add_prefix") + money(sum * qty);
      add.disabled = !menu.restaurant.acceptOrders || !p.available || !d;
      requirements.hidden = Boolean(d);
    };
    const requirements = node("p", App.t("food_order.guest.price_invalid"), "summary-note");
    actions.append(
      quantity(
        qty,
        value => {
          qty = value;
          price();
        },
        1
      ),
      add
    );
    form.addEventListener("change", price);
    form.append(requirements, actions);
    price();
    form.addEventListener("submit", e => {
      e.preventDefault();
      const item = { productId: p.id, selections: selections(), quantity: qty, note: note.value.trim() };
      if (!itemDetails(item)) return notice(body, App.t("food_order.guest.size_required"));
      if ((!original && cart.length >= 40) || count() - (original?.quantity || 0) + qty > 100)
        return notice(body, App.t("food_order.guest.cart_limit"));
      if (original) cart[editIndex] = item;
      else cart.push(item);
      saveCart();
      App.toast(App.t("food_order.guest.added"));
      $("[data-dialog]").close();
    });
    body.append(form);
  }
  function cartDialog() {
    const body = open(App.t("food_order.guest.cart")),
      list = node("div");
    list.dataset.dialogCart = "";
    renderCart(list);
    const next = button(App.t("food_order.guest.continue_prefix") + money(subtotal()), checkout, "primary full");
    next.dataset.cartNext = "";
    next.disabled = !cart.length || !menu.restaurant.acceptOrders;
    body.append(list, next, node("p", App.t("food_order.guest.pay_on_receipt"), "cart-hint"));
  }
  function token() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  }
  const checkoutState = window.FoodOrderCheckout(
    {
      getItem: key => sessionStorage.getItem(key),
      setItem: (key, value) => sessionStorage.setItem(key, value),
      removeItem: key => sessionStorage.removeItem(key)
    },
    body => request("/orders", { method: "POST", body: JSON.stringify(body) }),
    token
  );
  function checkoutError(error) {
    App.toast(error.message.startsWith("food_order.") ? App.t(error.message) : error.message, true);
  }
  async function sendCheckout(payload) {
    const { order, body } = await checkoutState.run(payload);
    const entry = { id: order.id, token: body.token, code: order.code };
    history = [entry, ...history.filter(i => i.id !== entry.id)].slice(0, 10);
    const saved = JSON.stringify(history);
    // Keep recovery until the private receipt is durably saved.
    try {
      localStorage.setItem("food-order.receipts", saved);
      if (localStorage.getItem("food-order.receipts") !== saved) throw new Error();
    } catch {
      throw new Error("food_order.recovery.storage");
    }
    checkoutState.complete(body);
    if (JSON.stringify(cart) === JSON.stringify(body.items)) {
      cart = [];
      saveCart();
    }
    receipt(order, entry);
  }
  function recoverCheckout() {
    try {
      if (!checkoutState.pending()) return false;
      const body = open(App.t("food_order.recovery.title"));
      body.append(node("p", App.t("food_order.recovery.explanation"), "summary-note"));
      const retry = button(
        App.t("food_order.recovery.retry"),
        async () => {
          retry.disabled = true;
          try {
            await sendCheckout();
          } catch (error) {
            checkoutError(error);
          } finally {
            retry.disabled = false;
          }
        },
        "primary full"
      );
      body.append(retry);
      return true;
    } catch (error) {
      checkoutError(error);
      return true;
    }
  }
  function checkout() {
    if (recoverCheckout()) return;
    if (!cart.length || !menu.restaurant.acceptOrders) return;
    const body = open(App.t("food_order.guest.checkout")),
      form = node("form"),
      mode = field(form, App.t("food_order.guest.mode"), "select");
    for (const value of menu.restaurant.modes) {
      const o = node("option", modes[value]);
      o.value = value;
      mode.append(o);
    }
    const tableQuery = menu.initialTable || new URLSearchParams(location.search).get("table");
    mode.value = tableQuery && menu.restaurant.modes.includes("dine_in") ? "dine_in" : menu.restaurant.modes[0];
    const name = field(form, App.t("food_order.guest.name")),
      phone = field(form, App.t("food_order.guest.phone"), "input"),
      table = field(form, App.t("food_order.guest.table"), "input", tableQuery?.slice(0, 40) || ""),
      address = field(form, App.t("food_order.guest.address")),
      note = field(form, App.t("food_order.guest.order_note"), "textarea");
    name.required = false;
    name.maxLength = 80;
    name.autocomplete = "name";
    phone.type = "tel";
    phone.maxLength = 25;
    phone.autocomplete = "tel";
    table.maxLength = 40;
    address.maxLength = 300;
    address.autocomplete = "street-address";
    note.maxLength = 500;
    const couponBox = node("section", "", "coupon-box"),
      couponInput = field(couponBox, App.t("food_order.guest.coupon")),
      couponMessage = node("p", "", "summary-note"),
      discountLine = node("div", "", "receipt-line");
    couponInput.maxLength = 40;
    couponInput.autocomplete = "off";
    couponInput.placeholder = App.t("food_order.guest.coupon_placeholder");
    let couponQuote = null,
      quoteGeneration = 0,
      quoting = false,
      submitting = false;
    const applyCoupon = button(
      App.t("food_order.guest.apply"),
      async () => {
        const current = ++quoteGeneration,
          code = couponInput.value.trim().toUpperCase(),
          selectedMode = mode.value;
        couponQuote = null;
        couponMessage.textContent = "";
        if (!code) {
          quoting = false;
          update();
          return;
        }
        quoting = true;
        update();
        try {
          const quoted = await request("/quote", {
            method: "POST",
            body: JSON.stringify({ menuRevision: menu.revision, mode: selectedMode, items: cart, couponCode: code })
          });
          if (current !== quoteGeneration) return;
          couponQuote = quoted;
          couponInput.value = quoted.coupon.code;
          App.toast(App.t("food_order.guest.applied_prefix") + quoted.coupon.code + ".");
        } catch (error) {
          if (current !== quoteGeneration) return;
          App.toast(error.message, true);
        } finally {
          if (current === quoteGeneration) {
            quoting = false;
            update();
          }
        }
      },
      "quiet"
    );
    const clearCoupon = button(
      App.t("food_order.guest.remove_coupon"),
      () => {
        quoteGeneration++;
        couponInput.value = "";
        couponQuote = null;
        quoting = false;
        couponMessage.textContent = "";
        update();
      },
      "quiet"
    );
    couponBox.append(applyCoupon, clearCoupon, couponMessage);
    form.append(couponBox, discountLine);
    const review = node("section");
    review.append(node("h3", App.t("food_order.guest.review_order"), "fs-5"));
    for (const item of cart) {
      const d = itemDetails(item);
      if (d) {
        review.append(node("p", item.quantity + " × " + d.p.name + " · " + money(d.total)));
        selectionLines(review, d.selected, item.quantity);
        if (item.note) review.append(node("p", item.note, "dish-note"));
      }
    }
    form.prepend(review);
    const feeLine = node("div", "", "receipt-line");
    form.append(feeLine);
    const minimum = node("p", "", "summary-note");
    form.append(minimum);
    const total = node("div", "", "cart-total"),
      submit = node("button", App.t("food_order.guest.submit"), "primary full");
    submit.type = "submit";
    form.append(total, submit, node("p", App.t("food_order.guest.confirmation_hint"), "summary-note"));
    const update = () => {
      phone.required = mode.value === "delivery" || (mode.value === "dine_in" && !table.value.trim());
      phone.parentElement.hidden = mode.value === "takeaway";
      table.required = false;
      table.parentElement.hidden = mode.value !== "dine_in";
      address.required = mode.value === "delivery";
      address.parentElement.hidden = mode.value !== "delivery";
      discountLine.hidden = !couponQuote;
      discountLine.replaceChildren(
        node("span", App.t("food_order.guest.discount")),
        node("strong", "− " + money(couponQuote?.discount || 0))
      );
      total.replaceChildren(
        node("span", App.t("food_order.guest.estimated_total")),
        node(
          "strong",
          money(couponQuote?.total ?? subtotal() + (mode.value === "delivery" ? menu.restaurant.deliveryFee : 0))
        )
      );
      feeLine.replaceChildren(
        node("span", App.t("food_order.guest.delivery_fee")),
        node("strong", money(mode.value === "delivery" ? menu.restaurant.deliveryFee : 0))
      );
      feeLine.hidden = mode.value !== "delivery";
      minimum.hidden = !(menu.restaurant.minimumOrder > 0);
      minimum.textContent = App.t("food_order.guest.minimum", { amount: money(menu.restaurant.minimumOrder || 0) });
      submit.disabled =
        submitting ||
        quoting ||
        cart.some(item => !product(item)?.available) ||
        subtotal() < (menu.restaurant.minimumOrder || 0) ||
        Boolean(couponInput.value.trim() && !couponQuote);
      applyCoupon.disabled = quoting;
      clearCoupon.hidden = !couponInput.value;
    };
    const invalidateCoupon = () => {
      quoteGeneration++;
      quoting = false;
      couponQuote = null;
      couponMessage.textContent = couponInput.value.trim() ? App.t("food_order.guest.apply_hint") : "";
      update();
    };
    couponInput.addEventListener("input", invalidateCoupon);
    table.addEventListener("input", update);
    mode.addEventListener("change", () => {
      invalidateCoupon();
      if (couponInput.value.trim()) applyCoupon.click();
    });
    update();
    form.addEventListener("submit", async e => {
      e.preventDefault();
      if (submitting || quoting || submit.disabled) return;
      if (recoverCheckout()) return;
      submitting = true;
      submit.disabled = true;
      submit.textContent = App.t("food_order.guest.submitting");
      const payload = {
        menuRevision: menu.revision,
        customer: {
          name: name.value,
          phone: mode.value === "takeaway" ? "" : phone.value,
          mode: mode.value,
          table: table.value,
          address: address.value,
          note: note.value
        },
        items: cart,
        ...(couponQuote ? { couponCode: couponQuote.coupon.code } : {})
      };
      try {
        await sendCheckout(payload);
      } catch (error) {
        checkoutError(error);
        if (error.status === 409)
          body.append(button(App.t("food_order.guest.reload"), () => location.reload(), "quiet"));
      } finally {
        submitting = false;
        update();
        submit.textContent = App.t("food_order.guest.submit");
      }
    });
    body.append(form);
  }
  function reviewForm(body, order, entry) {
    body.append(node("h3", App.t("food_order.guest.feedback"), "feedback-heading"));
    if (!order.canFeedback) {
      body.append(node("p", App.t("food_order.guest.feedback_hint"), "summary-note"));
      return;
    }
    const products = [...new Map(order.items.map(item => [item.productId, item])).values()];
    for (const product of products) {
      const old = (order.feedback || []).find(item => item.productId === product.productId);
      const card = node("section", "", "feedback-card");
      card.append(node("strong", product.name));
      if (old) {
        card.append(
          node("p", "★".repeat(old.rating) + " · " + old.rating + "/5", "feedback-rating"),
          node("p", old.comment),
          node("small", App.t("food_order.guest.feedback_sent"), "summary-note")
        );
        body.append(card);
        continue;
      }
      const form = node("form"),
        rating = field(form, App.t("food_order.guest.rating_prefix") + product.name, "select");
      for (const [value, label] of [
        [5, App.t("food_order.guest.rating_5")],
        [4, App.t("food_order.guest.rating_4")],
        [3, App.t("food_order.guest.rating_3")],
        [2, App.t("food_order.guest.rating_2")],
        [1, App.t("food_order.guest.rating_1")]
      ]) {
        const o = node("option", label);
        o.value = value;
        rating.append(o);
      }
      const comment = field(form, App.t("food_order.guest.feedback_prefix") + product.name, "textarea");
      comment.maxLength = 1000;
      comment.required = true;
      comment.rows = 3;
      comment.placeholder = App.t("food_order.guest.feedback_placeholder");
      const submit = node("button", App.t("food_order.guest.feedback_submit"), "primary full");
      submit.type = "submit";
      form.append(submit);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        submit.disabled = true;
        try {
          const updated = await request("/orders/" + entry.id + "/feedback", {
            method: "POST",
            headers: { "x-order-token": entry.token },
            body: JSON.stringify({ productId: product.productId, rating: Number(rating.value), comment: comment.value })
          });
          receipt(updated, entry);
          App.toast(App.t("food_order.guest.feedback_thanks"));
        } catch (error) {
          notice(card, error.message);
          submit.disabled = false;
        }
      });
      card.append(form);
      body.append(card);
    }
  }
  function receipt(order, entry) {
    const body = open(App.t("food_order.guest.receipt")),
      code = node("p", order.code, "receipt-code");
    body.append(
      node("p", App.t("food_order.guest.thanks"), "summary-note"),
      code,
      node(
        "span",
        labels[order.status] || order.status,
        order.status === "cancelled" ? "badge badge-light-danger" : "receipt-status"
      ),
      node(
        "p",
        modes[order.customer.mode] +
          (order.customer.table ? App.t("food_order.guest.table_prefix") + order.customer.table : ""),
        "summary-note"
      )
    );
    const steps = ["new", "confirmed", "preparing", "ready"];
    if (order.customer.mode === "delivery") steps.push("shipping", "delivered");
    steps.push("completed");
    const index = steps.indexOf(order.status);
    if (index >= 0) {
      const progress = node("div", "", "order-progress");
      progress.setAttribute("aria-hidden", "true");
      steps.forEach((step, i) => progress.append(node("span", "", i <= index ? "reached" : "")));
      body.append(progress);
      if (index + 1 < steps.length)
        body.append(
          node(
            "p",
            (App.i18n.language === "en" ? "Next step · " : "Bước tiếp theo · ") + labels[steps[index + 1]],
            "summary-note"
          )
        );
    }
    for (const item of order.items) {
      const line = node("div", "", "receipt-line");
      line.append(node("span", item.quantity + " × " + item.name), node("strong", money(item.total)));
      body.append(line);
      selectionLines(body, item.selections, item.quantity);
      if (item.note) body.append(node("p", item.note, "dish-note"));
    }
    if (order.deliveryFee) {
      const fee = node("div", "", "receipt-line");
      fee.append(node("span", App.t("food_order.guest.delivery_fee")), node("strong", money(order.deliveryFee)));
      body.append(fee);
    }
    if (order.coupon) {
      const discount = node("div", "", "receipt-line");
      discount.append(
        node("span", App.t("food_order.guest.discount_prefix") + order.coupon.code),
        node("strong", "− " + money(order.discount))
      );
      body.append(discount);
    }
    const total = node("div", "", "cart-total");
    total.append(node("span", App.t("food_order.guest.total")), node("strong", money(order.total)));
    body.append(total, node("p", App.t("food_order.guest.receipt_hint"), "summary-note"));
    body.append(
      button(
        App.t("food_order.guest.refresh"),
        async () => {
          try {
            receipt(await request("/orders/" + entry.id, { headers: { "x-order-token": entry.token } }), entry);
          } catch (error) {
            notice(body, error.message);
          }
        },
        "primary full"
      )
    );
    reviewForm(body, order, entry);
  }
  $("[data-my-order]").addEventListener("click", () => {
    if (recoverCheckout()) return;
    const body = open(App.t("food_order.guest.my_orders"));
    if (!history.length) body.append(node("p", App.t("food_order.guest.no_orders"), "summary-note"));
    for (const entry of history)
      body.append(
        button(
          entry.code || App.t("food_order.guest.view_order"),
          async () => {
            try {
              receipt(await request("/orders/" + entry.id, { headers: { "x-order-token": entry.token } }), entry);
            } catch (error) {
              notice(body, error.message);
            }
          },
          "order-history-btn"
        )
      );
  });
  $("[data-about]").addEventListener("click", () => {
    const body = open(menu.restaurant.name),
      r = menu.restaurant;
    body.append(node("p", r.description, "about-copy"));
    for (const text of [r.address, r.hours]) if (text) body.append(node("p", text));
    if (r.phone) {
      const a = node("a", "☎ " + r.phone, "primary");
      a.href = "tel:" + r.phone.replace(/[^+0-9]/g, "");
      body.append(a);
    }
  });
  $("[data-sort]").addEventListener("change", renderProducts);
  $("[data-search]").addEventListener("input", e => {
    query = e.target.value;
    renderProducts();
  });
  $("[data-mobile-cart]").addEventListener("click", cartDialog);
  $("[data-checkout]").addEventListener("click", checkout);
  categories();
  renderProducts();
  saveCart();
  recoverCheckout();
})();
