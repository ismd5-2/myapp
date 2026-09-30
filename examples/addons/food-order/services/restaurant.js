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
  completed: [],
  cancelled: []
};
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
  const fail = (message, status = 400) => {
    throw new AppError(status, message);
  };
  const record = value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("Dữ liệu không hợp lệ.");
    return value;
  };
  const text = (value, max, required = false) => {
    if (typeof value !== "string" || value.length > max) fail("Vui lòng kiểm tra nội dung và độ dài thông tin.");
    const result = value.trim();
    if (required && !result) fail("Vui lòng điền đầy đủ thông tin.");
    return result;
  };
  const bool = value => {
    if (typeof value !== "boolean") fail("Trạng thái không hợp lệ.");
    return value;
  };
  const number = (value, max = 10000000) => {
    if (!Number.isSafeInteger(value) || value < 0 || value > max) fail("Số lượng hoặc giá không hợp lệ.");
    return value;
  };
  const id = value => {
    if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,60}$/.test(value)) fail("Mã món hoặc lựa chọn không hợp lệ.");
    return value;
  };
  const list = (value, max) => {
    if (!Array.isArray(value) || value.length > max) fail("Danh sách vượt giới hạn.");
    return value;
  };
  const unique = values => {
    if (new Set(values).size !== values.length) fail("Mã bị trùng lặp.");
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
  function cleanMenu(input) {
    record(input);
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
      const groups = list(p.groups || [], 6).map(g => {
        record(g);
        const quantityEnabled = g.quantityEnabled === undefined ? false : bool(g.quantityEnabled);
        const options = list(g.options, 12).map(o => ({
          id: id(record(o).id),
          name: text(o.name, 80, true),
          price: number(o.price),
          maxQuantity: quantityEnabled ? number(o.maxQuantity ?? 30, 30) : 1
        }));
        unique(options.map(o => o.id));
        const min = number(g.min, quantityEnabled ? 100 : 12),
          max = number(g.max, quantityEnabled ? 100 : 12);
        const capacity = options.reduce((sum, o) => sum + o.maxQuantity, 0);
        if (!options.length || options.some(o => !o.maxQuantity) || max < 1 || max < min || max > capacity)
          fail("Giới hạn lựa chọn size/topping không hợp lệ.");
        return { id: id(g.id), name: text(g.name, 80, true), min, max, quantityEnabled, options };
      });
      unique(groups.map(g => g.id));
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
    const result = { restaurant, categories, products };
    if (Buffer.byteLength(JSON.stringify(result)) > 2 * 1024 * 1024)
      fail("Menu vượt quá 2 MiB. Giảm số lượng hoặc dung lượng ảnh.");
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
    if (!doc) fail("Menu chưa sẵn sàng.", 503);
    const products = doc.products.map(p => {
      const { postedBy, notifyUserId, ...publicProduct } = p;
      return privateView
        ? {
            ...publicProduct,
            postedBy: postedBy || fallbackOwner,
            notifyUserId: notifyUserId || postedBy || fallbackOwner
          }
        : publicProduct;
    });
    return { revision: doc.revision, restaurant: doc.restaurant, categories: doc.categories, products };
  }
  async function saveMenu(input, actor) {
    const cleaned = cleanMenu(input);
    const revision = number(input.revision);
    const current = await menu(true);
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
      { new: true }
    ).lean();
    if (!doc) fail("Menu đã được sửa ở nơi khác. Tải lại trước khi lưu.", 409);
    return menu(true);
  }
  function cleanOrder(input) {
    record(input);
    if (typeof input.token !== "string" || !/^[a-f0-9]{64}$/.test(input.token)) fail("Khóa đặt đơn không hợp lệ.");
    const c = record(input.customer),
      mode = c.mode;
    if (!MODES.includes(mode)) fail("Hình thức nhận món không hợp lệ.");
    const customer = {
      name: text(c.name, 80, true),
      phone: text(c.phone ?? "", 25, mode !== "dine_in"),
      mode,
      table: text(c.table || "", 40, mode === "dine_in"),
      address: text(c.address || "", 300, mode === "delivery"),
      note: text(c.note || "", 500)
    };
    if (customer.phone && !/^[+\d(). -]{6,25}$/.test(customer.phone)) fail("Số điện thoại không hợp lệ.");
    if (mode !== "dine_in") customer.table = "";
    if (mode !== "delivery") customer.address = "";
    const items = list(input.items, 40).map(item => {
      record(item);
      const quantity = number(item.quantity, 30);
      if (!quantity) fail("Số lượng phải lớn hơn 0.");
      const selections = list(item.selections || [], 60)
        .map(s => {
          record(s);
          const quantity = number(s.quantity === undefined ? 1 : s.quantity, 30);
          if (!quantity) fail("Số lượng topping phải lớn hơn 0.");
          // Omit one in the canonical request so v1.0 carts and order retries keep their hash.
          return { groupId: id(s.groupId), optionId: id(s.optionId), ...(quantity === 1 ? {} : { quantity }) };
        })
        .sort((a, b) => (a.groupId + ":" + a.optionId).localeCompare(b.groupId + ":" + b.optionId));
      unique(selections.map(s => s.groupId + ":" + s.optionId));
      return { productId: id(item.productId), quantity, selections, note: text(item.note || "", 300) };
    });
    if (!items.length || items.reduce((sum, item) => sum + item.quantity, 0) > 100)
      fail("Chọn từ 1 đến 100 món cho mỗi đơn.");
    return { token: input.token, menuRevision: number(input.menuRevision), customer, items };
  }
  function receipt(order) {
    return {
      id: order._id,
      code: order.code,
      customer: order.customer,
      items: order.items.map(({ notifyUserId, ...item }) => item),
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      total: order.total,
      status: order.status,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt
    };
  }
  async function checkout(input) {
    const cleaned = cleanOrder(input),
      keyHash = hash(cleaned.token),
      requestHash = hash(
        JSON.stringify({ menuRevision: cleaned.menuRevision, customer: cleaned.customer, items: cleaned.items })
      );
    const repeat = order => {
      if (order.requestHash !== requestHash) fail("Khóa đơn đã dùng cho nội dung khác. Vui lòng thử lại.", 409);
      return receipt(order);
    };
    const existing = await Order.findOne({ keyHash }).lean();
    if (existing) {
      const result = repeat(existing);
      void flushNotices();
      return result;
    }
    const current = await menu(true),
      r = current.restaurant;
    if (cleaned.menuRevision !== current.revision)
      fail("Menu đã thay đổi. Vui lòng tải lại trang, kiểm tra giá mới rồi đặt lại.", 409);
    if (!r.acceptOrders) fail("Quán đang tạm ngừng nhận đơn.", 409);
    if (!r.modes.includes(cleaned.customer.mode)) fail("Quán chưa hỗ trợ hình thức nhận món này.");
    const items = cleaned.items.map(item => {
      const product = current.products.find(p => p.id === item.productId);
      if (!product || !product.available) fail("Một món đã hết hoặc thay đổi. Vui lòng tải lại menu.", 409);
      const selections = item.selections.map(s => {
        const group = product.groups.find(g => g.id === s.groupId),
          option = group?.options.find(o => o.id === s.optionId);
        if (!option) fail("Size/topping không còn hợp lệ.");
        const quantity = s.quantity ?? 1;
        if (quantity > (group.quantityEnabled ? (option.maxQuantity ?? 30) : 1))
          fail("Số lượng topping vượt giới hạn cho phép.");
        return {
          groupId: group.id,
          group: group.name,
          optionId: option.id,
          name: option.name,
          price: option.price,
          quantity
        };
      });
      for (const group of product.groups) {
        const count = selections.filter(s => s.groupId === group.id).reduce((sum, s) => sum + s.quantity, 0);
        if (count < group.min || count > group.max) fail("Vui lòng chọn đủ size/topping theo yêu cầu.");
      }
      const unitPrice = product.price + selections.reduce((sum, s) => sum + s.price * s.quantity, 0);
      return {
        productId: product.id,
        notifyUserId: product.notifyUserId,
        name: product.name,
        quantity: item.quantity,
        selections,
        note: item.note,
        unitPrice,
        total: unitPrice * item.quantity
      };
    });
    const subtotal = items.reduce((sum, item) => sum + item.total, 0);
    if (subtotal < r.minimumOrder) fail("Đơn chưa đạt giá trị tối thiểu của quán.");
    const deliveryFee = cleaned.customer.mode === "delivery" ? r.deliveryFee : 0;
    try {
      const order = await Order.create({
        _id: crypto.randomUUID(),
        code: "QD-" + crypto.randomBytes(5).toString("hex").toUpperCase(),
        keyHash,
        requestHash,
        customer: cleaned.customer,
        items,
        subtotal,
        deliveryFee,
        total: subtotal + deliveryFee,
        status: "new",
        history: [{ status: "new", at: new Date() }],
        notices: [...new Set(items.map(item => item.notifyUserId).filter(Boolean))].map(userId => ({
          userId,
          state: "pending"
        }))
      });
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
                const toppings = item.selections.map(s => `${s.name} ×${s.quantity ?? 1}/phần`).join(", ");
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
  async function getOrder(orderId, token) {
    if (
      typeof orderId !== "string" ||
      !/^[a-f0-9-]{36}$/.test(orderId) ||
      typeof token !== "string" ||
      !/^[a-f0-9]{64}$/.test(token)
    )
      fail("Không tìm thấy đơn.", 404);
    const doc = await Order.findOne({ _id: orderId, keyHash: hash(token) }).lean();
    if (!doc) fail("Không tìm thấy đơn.", 404);
    return receipt(doc);
  }
  async function orders(query) {
    const page = Number(query.page || 1);
    if (!Number.isInteger(page) || page < 1 || page > 1000) fail("Trang không hợp lệ.");
    const filter = {};
    if (query.status && query.status !== "all") {
      if (!Object.hasOwn(TRANSITIONS, query.status)) fail("Trạng thái không hợp lệ.");
      filter.status = query.status;
    }
    const [rows, total] = await Promise.all([
      Order.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * 30)
        .limit(30)
        .lean(),
      Order.countDocuments(filter)
    ]);
    return { items: rows.map(receipt), total, page, pages: Math.max(1, Math.ceil(total / 30)) };
  }
  async function status(orderId, input, user) {
    record(input);
    if (!Object.hasOwn(TRANSITIONS, input.from) || !TRANSITIONS[input.from].includes(input.status))
      fail("Bước chuyển trạng thái không hợp lệ.");
    const doc = await Order.findOneAndUpdate(
      { _id: orderId, status: input.from },
      {
        $set: { status: input.status },
        $push: { history: { status: input.status, at: new Date(), by: String(user._id) } }
      },
      { new: true }
    ).lean();
    if (!doc) fail("Đơn đã được cập nhật. Tải lại danh sách.", 409);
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
    flushNotices
  };
};
