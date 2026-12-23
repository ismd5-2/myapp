/** Validation, server-side pricing, anonymous checkout and staff order transitions. */
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const MODES = ["dine_in", "takeaway", "delivery"];
const TRANSITIONS = {
  new: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["completed", "cancelled"],
  shipping: ["delivered", "cancelled"],
  delivered: ["completed"],
  completed: [],
  cancelled: []
};
const ACTIVE = Object.keys(TRANSITIONS).filter(status => TRANSITIONS[status].length);
const hash = value => crypto.createHash("sha256").update(value).digest("hex");

module.exports = ({ host, Menu, Order }) => {
  const { AppError } = host.services;
  let fallbackOwner = "",
    timer,
    pumping,
    stopped = true;
  const eligible = {
    role: { $in: ["admin", "moderator"] },
    active: true,
    status: "active",
    "permissions.login": { $ne: false }
  };
  async function recipients() {
    const users = await host.models.User.find(eligible).select("name username").sort({ name: 1 }).lean();
    return users.map(user => ({ id: String(user._id), name: user.name, username: user.username || "" }));
  }
  const fail = (message, status = 400, vars = {}) => {
    throw new AppError(status, message, vars);
  };
  const record = value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("food_order.errors.invalid");
    return value;
  };
  const text = (value, max, required = false) => {
    if (typeof value !== "string" || value.length > max) fail("food_order.errors.text_length");
    const result = value.trim();
    if (required && !result) fail("food_order.errors.required");
    return result;
  };
  const bool = value => {
    if (typeof value !== "boolean") fail("Trạng thái không hợp lệ.");
    return value;
  };
  const number = (value, max = 10000000) => {
    if (!Number.isSafeInteger(value) || value < 0 || value > max) fail("food_order.errors.invalid_number");
    return value;
  };
  const id = value => {
    if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,60}$/.test(value)) fail("food_order.errors.invalid_id");
    return value;
  };
  const list = (value, max) => {
    if (!Array.isArray(value) || value.length > max) fail("food_order.errors.list_limit");
    return value;
  };
  const unique = values => {
    if (new Set(values).size !== values.length) fail("food_order.errors.duplicate_id");
  };
  const image = value => {
    value = text(value, 210000);
    if (
      value &&
      !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) &&
      !/^\/(?!\/)[a-zA-Z0-9/_.-]+\.(png|jpg|jpeg|webp)$/.test(value)
    )
      fail("Ảnh phải là JPEG, PNG hoặc WebP đã tải lên.");
    return value;
  };
  function cleanToppings(value) {
    const toppings = list(value ?? [], 300).map(t => ({
      id: id(record(t).id),
      name: text(t.name, 80, true),
      price: number(t.price),
      unit: text(t.unit, 30, true)
    }));
    unique(toppings.map(t => t.id));
    return toppings;
  }
  function cleanToppingGroups(value, toppings) {
    const groups = list(value ?? [], 100).map(g => {
      record(g);
      const toppingIds = list(g.toppingIds, 12).map(id);
      unique(toppingIds);
      if (!toppingIds.length || toppingIds.some(key => !toppings.some(t => t.id === key)))
        fail("Nhóm cần topping còn tồn tại trong kho.");
      return { id: id(g.id), name: text(g.name, 80, true), toppingIds };
    });
    unique(groups.map(g => g.id));
    return groups;
  }
  function cleanGroup(g, toppings = [], resolve = false, toppingGroups = []) {
    record(g);
    if (g.groupId !== undefined) {
      const groupId = id(g.groupId),
        shared = toppingGroups.find(group => group.id === groupId);
      if (!shared || (g.kind !== undefined && g.kind !== "topping"))
        fail("Nhóm topping dùng chung không còn tồn tại hoặc loại nhóm không hợp lệ.");
      const optionIds = list(g.optionIds ?? [], 12).map(o => ({ toppingId: id(record(o).toppingId), id: id(o.id) }));
      unique(optionIds.map(o => o.toppingId));
      unique(optionIds.map(o => o.id));
      const options = shared.toppingIds.map(toppingId => ({
        id: optionIds.find(o => o.toppingId === toppingId)?.id || toppingId,
        toppingId
      }));
      unique(options.map(o => o.id));
      if (!resolve) return { id: id(g.id), groupId, optionIds };
      return {
        ...cleanGroup({ id: g.id, name: shared.name, kind: "topping", options }, toppings, true),
        groupId,
        optionIds
      };
    }
    const kind = g.kind ?? (g.quantityEnabled || g.min !== 1 || g.max !== 1 ? "topping" : "size");
    if (!["size", "topping"].includes(kind)) fail("Loại nhóm lựa chọn không hợp lệ.");
    const options = list(g.options, 12).map(o => {
      record(o);
      const optionId = id(o.id);
      if (o.toppingId !== undefined) {
        const toppingId = id(o.toppingId),
          topping = toppings.find(t => t.id === toppingId);
        if (kind !== "topping" || !topping) fail("Topping dùng chung không còn tồn tại hoặc đang gắn vào nhóm size.");
        return {
          id: optionId,
          toppingId,
          ...(resolve ? { name: topping.name, price: topping.price, unit: topping.unit } : {})
        };
      }
      return {
        id: optionId,
        name: text(o.name, 80, true),
        price: number(o.price),
        unit: text(o.unit ?? (kind === "topping" ? "phần" : ""), 30, kind === "topping")
      };
    });
    unique(options.filter(o => o.toppingId).map(o => o.toppingId));
    unique(options.map(o => o.id));
    if (!options.length) fail("Nhóm cần ít nhất một lựa chọn.");
    return {
      id: id(g.id),
      name: text(g.name, 80, true),
      kind,
      quantityEnabled: kind === "topping",
      // Keep legacy reader hints; topping quantities are independent of these counts.
      min: kind === "size" ? 1 : 0,
      max: kind === "size" ? 1 : options.length,
      options
    };
  }
  function nextStatuses(order) {
    if (order.status === "ready" && order.customer.mode === "delivery") return ["shipping", "cancelled"];
    if (["shipping", "delivered"].includes(order.status) && order.customer.mode !== "delivery") return [];
    return TRANSITIONS[order.status] || [];
  }
  const canFeedback = order => ["delivered", "completed"].includes(order.status);
  function checkedPrice(value) {
    if (!Number.isSafeInteger(value) || value < 0) fail("food_order.errors.price_overflow");
    return value;
  }
  const phoneKey = value => {
    let digits = value.replace(/\D/g, "");
    if (digits.startsWith("0084")) digits = "0" + digits.slice(4);
    else if (digits.startsWith("84") && digits.length >= 10) digits = "0" + digits.slice(2);
    return "p:" + digits;
  };
  const couponCode = value => {
    const code = text(value ?? "", 40).toUpperCase();
    if (code && !/^[A-Z0-9_-]{1,40}$/.test(code)) fail("food_order.errors.coupon_format");
    return code;
  };
  function cleanCoupons(value) {
    const coupons = list(value || [], 100).map(c => {
      record(c);
      const code = couponCode(c.code);
      if (!code || !["percent", "fixed"].includes(c.type)) fail("Mã hoặc loại giảm giá không hợp lệ.");
      const amount = number(c.value, c.type === "percent" ? 100 : 10000000);
      if (!amount) fail("Giá trị giảm phải lớn hơn 0.");
      return { code, type: c.type, value: amount, minimum: number(c.minimum), enabled: bool(c.enabled) };
    });
    unique(coupons.map(c => c.code));
    return coupons;
  }
  function tableName(value) {
    const name = text(value, 40, true);
    if (!/^[\p{L}\p{N} _.-]+$/u.test(name) || [".", ".."].includes(name))
      fail("Tên bàn chỉ gồm chữ, số, khoảng trắng, dấu -, _ hoặc .");
    return name;
  }
  async function tableQr(value) {
    const table = tableName(value);
    const origin = new URL(process.env.APP_URL || "http://localhost:3000");
    if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password)
      fail("Địa chỉ website chưa được cấu hình.", 503);
    const url = origin.origin + "/addons/restaurant/" + encodeURIComponent(table);
    return {
      table,
      url,
      image: await host.libraries.qrcode.toDataURL(url, { width: 640, margin: 4, errorCorrectionLevel: "M" })
    };
  }
  function cleanMenu(input) {
    record(input);
    const toppings = cleanToppings(input.toppings);
    const toppingGroups = cleanToppingGroups(input.toppingGroups, toppings);
    const r = record(input.restaurant);
    const modes = list(r.modes, 3);
    if (!modes.length || modes.some(mode => !MODES.includes(mode))) fail("Chọn ít nhất một hình thức nhận món.");
    unique(modes);
    const restaurant = {
      name: text(r.name, 100, true),
      tagline: text(r.tagline, 200),
      description: text(r.description, 2000),
      address: text(r.address, 300),
      phone: text(r.phone, 40),
      hours: text(r.hours, 100),
      cover: image(r.cover),
      acceptOrders: bool(r.acceptOrders),
      modes,
      deliveryFee: number(r.deliveryFee, 1000000),
      minimumOrder: number(r.minimumOrder),
      accent: /^#[0-9a-fA-F]{6}$/.test(r.accent) ? r.accent : "#b73732"
    };
    const categories = list(input.categories, 30).map(c => ({ id: id(record(c).id), name: text(c.name, 80, true) }));
    unique(categories.map(c => c.id));
    const products = list(input.products, 100).map(p => {
      record(p);
      const groups = list(p.groups || [], 6).map(g => cleanGroup(g, toppings, false, toppingGroups));
      unique(groups.map(g => g.id));
      unique(groups.filter(g => g.groupId).map(g => g.groupId));
      const categoryId = id(p.categoryId);
      if (!categories.some(c => c.id === categoryId)) fail("Món phải thuộc một danh mục còn tồn tại.");
      return {
        id: id(p.id),
        categoryId,
        name: text(p.name, 120, true),
        description: text(p.description, 1000),
        price: number(p.price),
        image: image(p.image || ""),
        available: bool(p.available),
        featured: bool(p.featured),
        groups
      };
    });
    unique(products.map(p => p.id));
    const result = { restaurant, categories, products, toppings, toppingGroups, coupons: cleanCoupons(input.coupons) };
    // Keep the whole menu comfortably below MongoDB's 16 MiB document limit.
    if (Buffer.byteLength(JSON.stringify(result)) > 12 * 1024 * 1024)
      fail("Menu vượt quá 12 MiB. Giảm số lượng hoặc dung lượng ảnh.", 413);
    return result;
  }
  async function initialize() {
    fallbackOwner = String((await host.services.manager.get(host.id)).installedBy || "");
    const seed = cleanMenu(JSON.parse(await fs.readFile(path.join(host.directory, "seed.json"), "utf8")));
    seed.products = seed.products.map(p => ({ ...p, postedBy: fallbackOwner, notifyUserId: fallbackOwner }));
    await Menu.updateOne({ _id: "main" }, { $setOnInsert: { ...seed, revision: 1 } }, { upsert: true });
    stopped = false;
    timer = setInterval(() => flushNotices().catch(logNoticeError), 30000);
    timer.unref();
    void flushNotices();
  }
  async function stop() {
    stopped = true;
    clearInterval(timer);
    if (pumping) await pumping;
  }
  async function menu(privateView = false) {
    const doc = await Menu.findById("main").lean();
    if (!doc) fail("food_order.errors.menu_unavailable", 503);
    const toppings = cleanToppings(doc.toppings);
    const toppingGroups = cleanToppingGroups(doc.toppingGroups, toppings);
    const products = doc.products.map(p => {
      const { postedBy, notifyUserId, ...publicProduct } = p;
      publicProduct.groups = (p.groups || []).map(g => {
        const group = cleanGroup(g, toppings, true, toppingGroups);
        if (!privateView) {
          delete group.groupId;
          delete group.optionIds;
          group.options = group.options.map(({ toppingId, ...option }) => option);
        }
        return group;
      });
      return privateView
        ? {
            ...publicProduct,
            postedBy: postedBy || fallbackOwner,
            notifyUserId: notifyUserId || postedBy || fallbackOwner
          }
        : publicProduct;
    });
    return {
      revision: doc.revision,
      restaurant: doc.restaurant,
      categories: doc.categories,
      products,
      ...(privateView ? { coupons: doc.coupons || [], toppings, toppingGroups } : { reviews: await publicFeedback() })
    };
  }
  async function saveMenu(input, actor) {
    record(input);
    const current = await menu(true);
    const cleaned = cleanMenu({
      ...input,
      coupons: input.coupons === undefined ? current.coupons : input.coupons,
      toppings: input.toppings === undefined ? current.toppings : input.toppings,
      toppingGroups: input.toppingGroups === undefined ? current.toppingGroups : input.toppingGroups
    });
    const revision = number(input.revision);
    const owners = new Set((await recipients()).map(user => user.id));
    cleaned.products = cleaned.products.map(p => {
      const previous = current.products.find(item => item.id === p.id);
      const postedBy = previous?.postedBy || String(actor._id);
      const requested = input.products.find(item => item.id === p.id).notifyUserId;
      const notifyUserId = requested === undefined ? previous?.notifyUserId || postedBy : requested;
      if (
        typeof notifyUserId !== "string" ||
        !/^[a-f0-9]{24}$/.test(notifyUserId) ||
        (!owners.has(notifyUserId) && notifyUserId !== previous?.notifyUserId)
      )
        fail("Người nhận thông báo phải là Admin hoặc Moderator đang hoạt động.");
      return { ...p, postedBy, notifyUserId };
    });
    const doc = await Menu.findOneAndUpdate(
      { _id: "main", revision },
      { $set: cleaned, $inc: { revision: 1 } },
      { returnDocument: "after" }
    ).lean();
    if (!doc) fail("Menu đã được sửa ở nơi khác. Tải lại trước khi lưu.", 409);
    return menu(true);
  }
  function cleanOrder(input) {
    record(input);
    if (typeof input.token !== "string" || !/^[a-f0-9]{64}$/.test(input.token)) fail("food_order.errors.invalid_key");
    const c = record(input.customer),
      mode = c.mode;
    if (!MODES.includes(mode)) fail("food_order.errors.invalid_mode");
    const customer = {
      name: text(c.name ?? "", 80),
      phone: text(c.phone ?? "", 25),
      mode,
      table: text(c.table || "", 40),
      address: text(c.address || "", 300, mode === "delivery"),
      note: text(c.note || "", 500)
    };
    if ((mode === "delivery" || (mode === "dine_in" && !customer.table)) && !customer.phone)
      fail(mode === "delivery" ? "food_order.errors.delivery_phone" : "food_order.errors.table_or_phone");
    if (customer.phone && (!/^[+\d(). -]{6,25}$/.test(customer.phone) || customer.phone.replace(/\D/g, "").length < 6))
      fail("food_order.errors.invalid_phone");
    if (mode !== "dine_in") customer.table = "";
    if (mode !== "delivery") customer.address = "";
    const items = list(input.items, 40).map(item => {
      record(item);
      const quantity = number(item.quantity, 30);
      if (!quantity) fail("food_order.errors.positive_quantity");
      const selections = list(item.selections || [], 60)
        .map(s => {
          record(s);
          const quantity = number(s.quantity === undefined ? 1 : s.quantity, Number.MAX_SAFE_INTEGER);
          if (!quantity) fail("food_order.errors.positive_topping");
          // Omit one in the canonical request so v1.0 carts and order retries keep their hash.
          return { groupId: id(s.groupId), optionId: id(s.optionId), ...(quantity === 1 ? {} : { quantity }) };
        })
        .sort((a, b) => (a.groupId + ":" + a.optionId).localeCompare(b.groupId + ":" + b.optionId));
      unique(selections.map(s => s.groupId + ":" + s.optionId));
      return { productId: id(item.productId), quantity, selections, note: text(item.note || "", 300) };
    });
    if (!items.length || items.reduce((sum, item) => sum + item.quantity, 0) > 100)
      fail("food_order.errors.item_limit");
    const code = couponCode(input.couponCode);
    return {
      token: input.token,
      menuRevision: number(input.menuRevision),
      customer,
      items,
      ...(code ? { couponCode: code } : {})
    };
  }
  function receipt(order) {
    return {
      id: order._id,
      code: order.code,
      customer: order.customer,
      items: order.items.map(({ notifyUserId, ...item }) => item),
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      grossTotal: order.grossTotal ?? order.subtotal + order.deliveryFee,
      discount: order.discount || 0,
      coupon: order.coupon || null,
      total: order.total,
      status: order.status,
      nextStatuses: nextStatuses(order),
      canFeedback: canFeedback(order),
      feedback: (order.feedback || []).map(({ productId, productName, rating, comment, at }) => ({
        productId,
        productName,
        rating,
        comment,
        at
      })),
      createdAt: order.createdAt,
      updatedAt: order.updatedAt
    };
  }
  function priceOrder(current, cleaned) {
    const r = current.restaurant;
    if (cleaned.menuRevision !== current.revision) fail("food_order.errors.menu_changed", 409);
    if (!r.acceptOrders) fail("food_order.errors.paused", 409);
    if (!r.modes.includes(cleaned.customer.mode)) fail("food_order.errors.mode_unavailable");
    const items = cleaned.items.map(item => {
      const product = current.products.find(p => p.id === item.productId);
      if (!product || !product.available) fail("food_order.errors.item_unavailable", 409);
      const selections = item.selections.map(s => {
        const group = product.groups.find(g => g.id === s.groupId),
          option = group?.options.find(o => o.id === s.optionId);
        if (!option) fail("food_order.errors.option_unavailable");
        const quantity = s.quantity ?? 1;
        if (group.kind === "size" && quantity !== 1) fail("food_order.errors.single_size");
        return {
          groupId: group.id,
          group: group.name,
          optionId: option.id,
          name: option.name,
          price: option.price,
          unit: option.unit,
          quantity
        };
      });
      for (const group of product.groups) {
        if (group.kind === "size" && selections.filter(s => s.groupId === group.id).length !== 1)
          fail("food_order.errors.choose_size");
      }
      const unitPrice = checkedPrice(
        product.price + selections.reduce((sum, s) => sum + checkedPrice(s.price * s.quantity), 0)
      );
      return {
        productId: product.id,
        notifyUserId: product.notifyUserId,
        name: product.name,
        quantity: item.quantity,
        selections,
        note: item.note,
        unitPrice,
        total: checkedPrice(unitPrice * item.quantity)
      };
    });
    const subtotal = checkedPrice(items.reduce((sum, item) => sum + item.total, 0));
    if (subtotal < r.minimumOrder) fail("food_order.errors.minimum");
    const deliveryFee = cleaned.customer.mode === "delivery" ? r.deliveryFee : 0;
    const grossTotal = checkedPrice(subtotal + deliveryFee);
    let coupon = null,
      discount = 0;
    if (cleaned.couponCode) {
      const config = current.coupons.find(c => c.code === cleaned.couponCode && c.enabled);
      if (!config) fail("food_order.errors.coupon_unavailable");
      if (grossTotal < config.minimum) fail("food_order.errors.coupon_minimum", 400, { amount: config.minimum });
      discount =
        config.type === "percent"
          ? Number((BigInt(grossTotal) * BigInt(config.value) + 50n) / 100n)
          : Math.min(config.value, grossTotal);
      coupon = { code: config.code, type: config.type, value: config.value, minimum: config.minimum };
    }
    return { items, subtotal, deliveryFee, grossTotal, discount, coupon, total: checkedPrice(grossTotal - discount) };
  }
  async function quote(input) {
    record(input);
    const cleaned = cleanOrder({
      ...input,
      token: "0".repeat(64),
      customer: { mode: input.mode, table: "preview", phone: "000000", address: "preview" }
    });
    const { items, ...result } = priceOrder(await menu(true), cleaned);
    return result;
  }
  function orderChanged(order) {
    host.services.realtime?.emitLocalRoles(["admin", "moderator"], "food-order:changed", {
      id: String(order._id),
      status: order.status
    });
  }
  async function checkout(input, guestId) {
    const cleaned = cleanOrder(input),
      keyHash = hash(cleaned.token),
      requestHash = hash(
        JSON.stringify({
          menuRevision: cleaned.menuRevision,
          customer: cleaned.customer,
          items: cleaned.items,
          ...(cleaned.couponCode ? { couponCode: cleaned.couponCode } : {})
        })
      );
    const repeat = order => {
      if (order.requestHash !== requestHash) fail("food_order.errors.key_conflict", 409);
      return receipt(order);
    };
    const existing = await Order.findOne({ keyHash }).lean();
    if (existing) {
      const result = repeat(existing);
      void flushNotices();
      return result;
    }
    const priced = priceOrder(await menu(true), cleaned);
    const { items } = priced;
    try {
      const order = await Order.create({
        _id: crypto.randomUUID(),
        code: "QD-" + crypto.randomBytes(5).toString("hex").toUpperCase(),
        keyHash,
        requestHash,
        customer: cleaned.customer,
        customerKey: cleaned.customer.phone
          ? phoneKey(cleaned.customer.phone)
          : /^[a-f0-9]{32}$/.test(guestId || "")
            ? "b:" + hash(guestId)
            : "o:" + keyHash,
        ...priced,
        status: "new",
        history: [{ status: "new", at: new Date() }],
        notices: [...new Set(items.map(item => item.notifyUserId).filter(Boolean))].map(userId => ({
          userId,
          state: "pending"
        }))
      });
      orderChanged(order);
      void flushNotices();
      return receipt(order);
    } catch (error) {
      if (error.code === 11000) {
        const order = await Order.findOne({ keyHash }).lean();
        if (order) {
          const result = repeat(order);
          void flushNotices();
          return result;
        }
      }
      throw error;
    }
  }
  function logNoticeError(error) {
    host.services.logger.warn("food-order.notification_failed", { addon: host.id, error });
  }
  async function deliverNotices() {
    // Old orders without an outbox are deliberately not replayed after an upgrade.
    const orders = await Order.find({ "notices.state": "pending" }).sort({ createdAt: 1 }).limit(100).lean();
    for (const order of orders) {
      for (const notice of order.notices.filter(n => n.state === "pending")) {
        if (stopped) return;
        try {
          const user = await host.models.User.exists({ ...eligible, _id: notice.userId });
          if (user) {
            const lines = order.items
              .filter(item => item.notifyUserId === notice.userId)
              .map(item => {
                const toppings = item.selections
                  .map(s => `${s.name} ×${s.quantity ?? 1}${s.unit ? " " + s.unit : ""}/phần`)
                  .join(", ");
                return `${item.quantity} × ${item.name}${toppings ? " (" + toppings + ")" : ""}`;
              });
            const mode = { dine_in: "Tại bàn", takeaway: "Mang về", delivery: "Giao hàng" }[order.customer.mode];
            await host.services.notification.create({
              userId: notice.userId,
              dedupeKey: `food-order:${order._id}`,
              type: "food-order",
              title: `Đơn mới ${order.code}`,
              message:
                `${mode}${order.customer.table ? " · Bàn " + order.customer.table : ""}\n${lines.join("\n")}`.slice(
                  0,
                  2000
                ),
              data: { addon: host.id, orderId: order._id, url: `/addons/food-order?order=${order._id}` }
            });
          }
          await Order.updateOne(
            { _id: order._id, "notices.userId": notice.userId },
            {
              $set: { "notices.$.state": user ? "sent" : "skipped", "notices.$.at": new Date() }
            }
          );
        } catch (error) {
          logNoticeError(error);
        }
      }
    }
  }
  async function flushNotices() {
    if (stopped) return;
    if (pumping) {
      await pumping;
      if (stopped) return;
    }
    if (!pumping) {
      pumping = deliverNotices()
        .catch(logNoticeError)
        .finally(() => {
          pumping = null;
        });
    }
    await pumping;
  }
  async function privateOrder(orderId, token) {
    if (
      typeof orderId !== "string" ||
      !/^[a-f0-9-]{36}$/.test(orderId) ||
      typeof token !== "string" ||
      !/^[a-f0-9]{64}$/.test(token)
    )
      fail("food_order.errors.not_found", 404);
    const doc = await Order.findOne({ _id: orderId, keyHash: hash(token) }).lean();
    if (!doc) fail("food_order.errors.not_found", 404);
    return doc;
  }
  async function getOrder(orderId, token) {
    return receipt(await privateOrder(orderId, token));
  }
  async function feedback(orderId, token, input) {
    const order = await privateOrder(orderId, token);
    if (!canFeedback(order)) fail("food_order.errors.feedback_unavailable", 409);
    record(input);
    const productId = id(input.productId),
      product = order.items.find(item => item.productId === productId);
    if (!product) fail("food_order.errors.feedback_item");
    const rating = number(input.rating, 5),
      comment = text(input.comment, 1000, true);
    if (rating < 1) fail("food_order.errors.rating");
    const previous = (order.feedback || []).find(item => item.productId === productId);
    if (previous) {
      if (previous.rating !== rating || previous.comment !== comment) fail("food_order.errors.feedback_exists", 409);
      return receipt(order);
    }
    const doc = await Order.findOneAndUpdate(
      {
        _id: order._id,
        keyHash: order.keyHash,
        status: { $in: ["delivered", "completed"] },
        "feedback.productId": { $ne: productId }
      },
      { $push: { feedback: { productId, productName: product.name, rating, comment, at: new Date() } } },
      { returnDocument: "after" }
    ).lean();
    if (!doc) {
      const current = await privateOrder(orderId, token),
        saved = (current.feedback || []).find(item => item.productId === productId);
      if (saved && saved.rating === rating && saved.comment === comment) return receipt(current);
      fail("food_order.errors.feedback_changed", 409);
    }
    return receipt(doc);
  }
  async function setFeedbackVisibility(orderId, productId, input, actor) {
    if (actor.role !== "admin") fail("Chỉ Admin được duyệt góp ý.", 403);
    record(input);
    if (typeof input.visible !== "boolean") fail("Trạng thái hiển thị không hợp lệ.");
    if (typeof orderId !== "string" || !/^[a-f0-9-]{36}$/.test(orderId)) fail("Không tìm thấy góp ý.", 404);
    const result = await Order.updateOne(
      { _id: orderId, "feedback.productId": id(productId) },
      { $set: { "feedback.$.visible": input.visible } }
    );
    if (!result.matchedCount) fail("Không tìm thấy góp ý.", 404);
    return { visible: input.visible };
  }
  async function publicFeedback() {
    return Order.aggregate([
      { $match: { "feedback.visible": true } },
      { $unwind: "$feedback" },
      { $match: { "feedback.visible": true } },
      { $sort: { "feedback.at": -1, _id: -1, "feedback.productId": 1 } },
      { $limit: 12 },
      {
        $project: {
          _id: 0,
          productName: "$feedback.productName",
          rating: "$feedback.rating",
          comment: "$feedback.comment",
          at: "$feedback.at"
        }
      }
    ]);
  }
  async function feedbackList(query) {
    const page = Number(query.page || 1);
    if (!Number.isInteger(page) || page < 1 || page > 1000) fail("Trang không hợp lệ.");
    const limit = query.limit === undefined ? 30 : Number(query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail("Số dòng không hợp lệ.");
    const pipeline = [{ $unwind: "$feedback" }];
    if (query.productId) pipeline.push({ $match: { "feedback.productId": id(query.productId) } });
    const [result] = await Order.aggregate([
      ...pipeline,
      {
        $facet: {
          items: [
            { $sort: { "feedback.at": -1, _id: -1, "feedback.productId": 1 } },
            { $skip: (page - 1) * limit },
            { $limit: limit },
            {
              $project: {
                _id: 0,
                orderId: "$_id",
                code: 1,
                customerName: "$customer.name",
                productId: "$feedback.productId",
                productName: "$feedback.productName",
                rating: "$feedback.rating",
                comment: "$feedback.comment",
                at: "$feedback.at",
                visible: { $eq: ["$feedback.visible", true] }
              }
            }
          ],
          total: [{ $count: "count" }]
        }
      }
    ]);
    const total = result.total[0]?.count || 0;
    return { items: result.items, total, page, pages: Math.max(1, Math.ceil(total / limit)) };
  }
  async function orders(query) {
    const page = Number(query.page || 1);
    if (!Number.isInteger(page) || page < 1 || page > 1000) fail("Trang không hợp lệ.");
    const limit = query.limit === undefined ? 30 : Number(query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail("Số dòng không hợp lệ.");
    const filter = {};
    if (query.mode) {
      if (!MODES.includes(query.mode)) fail("food_order.errors.invalid_mode");
      filter["customer.mode"] = query.mode;
    }
    if (query.id) {
      if (typeof query.id !== "string" || !/^[a-f0-9-]{36}$/.test(query.id)) fail("food_order.errors.not_found", 404);
      filter._id = query.id;
    }
    const active = { ...filter, status: { $in: ACTIVE } };
    if (query.status === "active") filter.status = active.status;
    else if (query.status && query.status !== "all") {
      if (typeof query.status !== "string" || !Object.hasOwn(TRANSITIONS, query.status))
        fail("Trạng thái không hợp lệ.");
      filter.status = query.status;
    }
    // Keep historical API ordering. The counter asks for oldest first and counts only open orders.
    const direction = query.sort === "oldest" ? 1 : -1;
    const [rows, total, summary] = await Promise.all([
      Order.find(filter)
        .sort({ createdAt: direction, _id: direction })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Order.countDocuments(filter),
      page === 1 && query.summary === "1"
        ? Order.aggregate([{ $match: active }, { $group: { _id: "$status", count: { $sum: 1 } } }])
        : null
    ]);
    const result = { items: rows.map(receipt), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
    if (summary) result.counts = Object.fromEntries(summary.map(row => [row._id, row.count]));
    return result;
  }
  async function status(orderId, input, user) {
    record(input);
    if (typeof orderId !== "string" || !/^[a-f0-9-]{36}$/.test(orderId)) fail("food_order.errors.not_found", 404);
    const previous = await Order.findById(orderId).lean();
    if (!previous) fail("food_order.errors.not_found", 404);
    if (
      !Object.hasOwn(TRANSITIONS, input.from) ||
      !nextStatuses({ ...previous, status: input.from }).includes(input.status)
    )
      fail("Bước chuyển trạng thái không hợp lệ.");
    const now = new Date(),
      changes = { status: input.status };
    if (["delivered", "completed"].includes(input.status) && !previous.fulfilledAt) changes.fulfilledAt = now;
    const doc = await Order.findOneAndUpdate(
      { _id: orderId, status: input.from },
      {
        $set: changes,
        $push: { history: { status: input.status, at: now, by: String(user._id) } }
      },
      { returnDocument: "after" }
    ).lean();
    if (!doc) fail("Đơn đã được cập nhật. Tải lại danh sách.", 409);
    orderChanged(doc);
    return receipt(doc);
  }
  return {
    initialize,
    stop,
    menu,
    saveMenu,
    checkout,
    getOrder,
    orders,
    status,
    recipients,
    cleanMenu,
    cleanOrder,
    quote,
    tableName,
    tableQr,
    flushNotices,
    feedback,
    feedbackList,
    setFeedbackVisibility,
    statistics: require("./statistics")({ Order, AppError })
  };
};
