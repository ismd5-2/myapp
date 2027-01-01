const mongoose = require("mongoose"),
  crypto = require("crypto");
const Product = require("../models/CommerceProduct"),
  Cart = require("../models/CommerceCart"),
  Order = require("../models/CommerceOrder"),
  Entitlement = require("../models/CommerceEntitlement"),
  Policy = require("../models/CommerceAddonPolicy");
const Addon = require("../models/Addon"),
  UserAddon = require("../models/UserAddon"),
  User = require("../models/User"),
  Wallet = require("../models/Wallet"),
  Transaction = require("../models/WalletTransaction"),
  Audit = require("../models/AuditLog"),
  Notification = require("../models/Notification");
const wallet = require("./wallet"),
  affiliate = require("./affiliate"),
  access = require("./commerceAccess"),
  permissions = require("./adminPermissions"),
  realtime = require("./realtime"),
  preferences = require("./notificationPreferences"),
  AppError = require("./appError"),
  logger = require("./logger"),
  apiPagination = require("./apiPagination");
const tablePresentation = require("./tablePresentation");
const id = value => {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) throw new AppError(400, "errors.validation");
  return value;
};
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const { escapeRegex } = require("./validation");
const categories = require("./commerceCategories");
function productInput(x) {
  const sku = typeof x?.sku === "string" ? x.sku.trim().toLowerCase() : "";
  if (!/^[a-z0-9][a-z0-9_-]{1,59}$/.test(sku)) throw new AppError(400, "shop.code_hint");
  if (
    x.active === true &&
    ["digital", "service"].includes(x.kind) &&
    (typeof x.delivery !== "string" || !x.delivery.trim())
  )
    throw new AppError(400, "shop.delivery_required");
  if (
    typeof x.name !== "string" ||
    !x.name.trim() ||
    x.name.trim().length > 160 ||
    typeof x.description !== "string" ||
    x.description.length > 2000 ||
    !["digital", "service", "addon"].includes(x.kind) ||
    !Number.isSafeInteger(x.price) ||
    x.price < 1 ||
    x.price > wallet.MAX_BALANCE ||
    typeof x.active !== "boolean" ||
    typeof x.delivery !== "string" ||
    x.delivery.length > 10000 ||
    typeof x.addon !== "string" ||
    !Number.isSafeInteger(x.days) ||
    x.days < 0 ||
    x.days > 3650 ||
    typeof x.requirePurchase !== "boolean" ||
    (x.kind === "digital" && x.days !== 0) ||
    (x.kind === "addon" && !/^[a-z][a-z0-9-]{2,49}$/.test(x.addon)) ||
    (x.kind !== "addon" && (x.addon || x.requirePurchase))
  )
    throw new AppError(400, "shop.invalid_product");
  return {
    sku,
    name: x.name.trim(),
    description: x.description.trim(),
    kind: x.kind,
    price: x.price,
    active: x.active,
    delivery: x.delivery.trim(),
    addon: x.addon,
    days: x.days,
    requirePurchase: x.requirePurchase,
    ...(Object.hasOwn(x, "category") ? { category: x.category === null ? null : id(x.category) } : {})
  };
}
function productView(p, admin = false) {
  return {
    id: String(p._id),
    sku: p.sku,
    name: p.name,
    description: p.description,
    imageUrl: p.hasImage ? `/api/${admin ? "admin/commerce" : "shop"}/products/${p._id}/image?v=${p.revision}` : null,
    category: p.category ? String(p.category) : null,
    kind: p.kind,
    price: p.price,
    currency: "VND",
    active: p.active,
    addon: p.addon,
    days: p.days,
    requirePurchase: p.requirePurchase,
    revision: p.revision,
    ...(admin ? { delivery: p.delivery, sales: p.sales } : {})
  };
}
async function prepare() {
  await affiliate.prepare();
  await Promise.all(
    [
      Product,
      require("../models/CommerceCategory"),
      Cart,
      Order,
      Entitlement,
      Policy,
      Addon,
      UserAddon,
      Wallet,
      Transaction,
      Audit,
      Notification
    ].map(m => m.init())
  );
  const h = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!h.setName && h.msg !== "isdbgrid") throw new AppError(503, "wallet.transactions_unavailable");
}
async function atomic(work) {
  await prepare();
  for (let attempt = 0; attempt < 4; attempt++) {
    const session = await mongoose.startSession();
    try {
      let result;
      await require("./backgroundWrites").transaction(
        session,
        async () => {
          result = await work(session);
        },
        { writeConcern: { w: "majority" }, readConcern: { level: "snapshot" }, maxCommitTimeMS: 10000 }
      );
      return result;
    } catch (e) {
      if (e.code === 11000 && e.keyPattern?.sku) throw new AppError(409, "shop.duplicate_sku");
      if (e.code === 11000 && attempt < 3) continue;
      throw e;
    } finally {
      await session.endSession();
    }
  }
}
async function audit(req, action, target, metadata, session) {
  await Audit.create(
    [
      {
        actor: req.user._id,
        action: "shop." + action,
        resource: "commerce",
        target: String(target),
        requestId: String(req.id || "").slice(0, 160),
        metadata
      }
    ],
    { session }
  );
}
function changed(userId, topic = "shop:changed") {
  try {
    if (userId) realtime.emitLocalUser(userId, topic, {});
    realtime.emitLocalPermission("commerce.read", "admin:commerce-changed", {});
    realtime.emitLocalPermission("audit.read", "admin:audit", { resource: "commerce" });
  } catch (e) {
    logger.warn("commerce.realtime_failed", { error: e.message });
  }
}
async function visibleAddonIds(user, products, session) {
  const filter = { enabled: true };
  if (products) {
    const ids = products.filter(product => product.kind === "addon").map(product => product.addon);
    if (!ids.length) return new Set();
    filter._id = { $in: ids };
  }
  const query = Addon.find(filter);
  if (session) query.session(session);
  const installed = await query.lean();
  return new Set(installed.filter(doc => require("./addons/manager").allowed(doc, user)).map(doc => doc._id));
}
async function catalog(req, admin = false) {
  const filter = { _trash: { $exists: false }, ...(admin ? {} : { active: true }) };
  const query = req.query || {};
  const remote =
    ["limit", "cursor", "kind", "sort", "q", "category"].some(key => query[key] !== undefined) ||
    (admin && query.page !== undefined);
  const paging = remote ? apiPagination.parse(query) : null;
  const pageLimit = paging?.limit || 200;
  const direction = apiPagination.order(query);
  if (query.kind !== undefined) {
    if (typeof query.kind !== "string" || !["digital", "service", "addon"].includes(query.kind))
      throw new AppError(400, "errors.validation");
    filter.kind = query.kind;
  }
  if (query.category !== undefined) filter.category = id(query.category);
  if (!admin) {
    const visible = await visibleAddonIds(req.user);
    filter.$or = [{ kind: { $ne: "addon" } }, { addon: { $in: [...visible] } }];
  }
  if (query.q !== undefined) {
    if (typeof query.q !== "string" || query.q.length > 100) throw new AppError(400, "errors.validation");
    const term = query.q.trim();
    if (term) {
      const match = { $regex: escapeRegex(term), $options: "i" };
      filter.$and = [{ $or: ["name", "sku", "description"].map(field => ({ [field]: match })) }];
    }
  }

  const before = paging?.before || (query.before === undefined ? null : id(query.before));
  if (before) filter._id = { [direction === 1 ? "$gt" : "$lt"]: before };
  const start = admin ? tablePresentation.offset(query, pageLimit) : null;
  if (start !== null) {
    const [rows, total] = await Promise.all([
      Product.find(filter).select("+delivery").sort({ _id: direction }).skip(start).limit(pageLimit).lean(),
      Product.countDocuments(filter)
    ]);
    return { items: rows.map(product => productView(product, true)), total };
  }
  const rows = await Product.find(filter)
    .select(admin ? "+delivery" : "")
    .sort({ _id: direction })
    .limit(remote ? pageLimit + 1 : 200)
    .lean();
  // Keep the extra lookahead record out of both the result and visibility filtering.
  // Otherwise a hidden addon can pull the lookahead record into this page and
  // duplicate it on the next cursor page.
  const pageRows = rows.slice(0, pageLimit);
  let visible = pageRows;
  if (!admin) {
    const addons = await visibleAddonIds(req.user, pageRows);
    visible = pageRows.filter(p => p.kind !== "addon" || addons.has(p.addon));
  }
  const items = visible.map(p => productView(p, admin));
  if (!remote) return items;
  const nextCursor = rows.length > pageLimit ? String(rows[pageLimit - 1]._id) : null;
  return { items, nextCursor, hasMore: Boolean(nextCursor) };
}
async function visibleProduct(req, productId, admin, image = false) {
  if (admin && !permissions.can(req.user, "commerce.read")) throw new AppError(403, "errors.forbidden");
  const query = Product.findOne({ _id: id(productId), ...(!admin && { active: true }), _trash: { $exists: false } });
  if (image) query.select("kind addon +image");
  const product = await query.exec();
  if (!product) throw new AppError(404, "errors.fragment_not_found");
  if (!admin && product.kind === "addon" && !(await visibleAddonIds(req.user, [product])).has(product.addon))
    throw new AppError(404, "errors.fragment_not_found");
  return product;
}
async function customerProduct(req, productId) {
  return productView(await visibleProduct(req, productId, false));
}
async function productImage(req, productId, admin = false) {
  const product = await visibleProduct(req, productId, admin, true);
  if (!product.image?.length) throw new AppError(404, "errors.fragment_not_found");
  return product.image;
}
async function processImage(upload) {
  if (upload === null) return { image: null, hasImage: false };
  const invalid = () => new AppError(400, "shop.image_invalid");
  if (typeof upload !== "string" || upload.length > 2800000) throw invalid();
  const match = /^data:image\/(jpeg|png|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(upload);
  if (!match) throw invalid();
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length > 2 * 1024 * 1024) throw invalid();
  try {
    const source = require("sharp")(bytes, { limitInputPixels: 16000000, failOn: "warning" });
    const info = await source.metadata();
    if (info.format !== match[1] || info.pages > 1) throw invalid();
    const image = await source
      .rotate()
      .resize(1200, 900, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer();
    return { image, hasImage: true };
  } catch {
    throw invalid();
  }
}
async function adminProduct(req, productId) {
  if (!permissions.can(req.user, "commerce.read")) throw new AppError(403, "errors.forbidden");
  const product = await Product.findOne({ _id: id(productId), _trash: { $exists: false } })
    .select("+delivery")
    .lean();
  if (!product) throw new AppError(404, "errors.not_found");
  return productView(product, true);
}
async function saveProduct(req, productId, input) {
  if (!permissions.can(req.user, "commerce.write")) throw new AppError(403, "errors.forbidden");
  const values = productInput(input);
  if (productId) id(productId);
  if (Object.hasOwn(input, "imageUpload")) Object.assign(values, await processImage(input.imageUpload));
  const result = await atomic(async session => {
    const old = productId
      ? await Product.findOne({ _id: productId, _trash: { $exists: false } })
          .select("+delivery")
          .session(session)
          .lean()
      : null;
    if (productId && !old) throw new AppError(404, "errors.not_found");
    if (old && input.revision !== old.revision) throw new AppError(409, "shop.stale");
    const category = Object.hasOwn(values, "category") ? values.category : old?.category;
    await categories.fence(category, session);
    if (old?.sales && ["sku", "kind", "addon"].some(k => values[k] !== old[k]))
      throw new AppError(409, "shop.identity_locked");
    if (values.kind === "addon") {
      const addon = await Addon.findById(values.addon).session(session).lean();
      if (!addon) throw new AppError(400, "shop.addon_unavailable");
      if (
        values.requirePurchase &&
        (addon.manifest.native?.homepage ||
          addon.manifest.native?.routes?.some(route => route.public && !route.prefix.startsWith("/share/")))
      )
        throw new AppError(400, "shop.addon_public");
    }
    const key = old ? old._id : new mongoose.Types.ObjectId();
    if (values.kind === "addon") {
      const policy = await Policy.findById(values.addon).session(session).lean();
      if (policy && String(policy.product) !== String(key)) throw new AppError(409, "shop.addon_assigned");
      await Policy.findOneAndUpdate(
        { _id: values.addon },
        { $set: { required: values.requirePurchase, product: key } },
        { upsert: true, session, runValidators: true }
      );
    }
    if (old?.addon && old.addon !== values.addon)
      await Policy.deleteOne({ _id: old.addon, product: key }).session(session);
    const saved = old
      ? await Product.findOneAndUpdate(
          { _id: key, revision: old.revision, _trash: { $exists: false } },
          { $set: values, $inc: { revision: 1 } },
          { returnDocument: "after", session, runValidators: true }
        )
          .select("+delivery")
          .lean()
      : (await Product.create([{ _id: key, ...values }], { session }))[0].toObject();
    await audit(req, "product_saved", key, { sku: values.sku, price: values.price, active: values.active }, session);
    return productView(saved, true);
  });
  changed(null);
  return result;
}
async function discardProduct(req, productId, input = {}) {
  if (!permissions.can(req.user, "commerce.write") || !permissions.can(req.user, "trash.write"))
    throw new AppError(403, "errors.forbidden");
  const unpublish = input?.unpublish === true;
  const revision = input?.revision;
  if ((unpublish || revision !== undefined) && (!Number.isSafeInteger(revision) || revision < 1))
    throw new AppError(400, "errors.validation");
  const _id = new mongoose.Types.ObjectId(id(productId));
  // Index creation on a cold start must finish before the product write lock.
  const trash = require("./trash");
  await trash.ensureProvider("core.products");
  let afterCommit;
  return atomic(async session => {
    // Fence Affiliate policy creation and product edits against the same document.
    const row = await Product.findOne({
      _id,
      _trash: { $exists: false },
      active: unpublish,
      ...(revision !== undefined && { revision }),
      sales: 0,
      kind: { $in: ["digital", "service"] }
    })
      .session(session)
      .lean();
    if (!row) throw new AppError(409, "shop.delete_locked");
    if (
      await require("../models/AffiliatePolicy")
        .exists({ _id: String(_id) })
        .session(session)
    )
      throw new AppError(409, "shop.affiliate_locked");
    if (unpublish) await Product.updateOne({ _id, revision }, { $set: { active: false } }, { session });
    return trash.discard("core.products", { _id }, req, false, {
      session,
      afterCommit: cb => {
        afterCommit = cb;
      }
    });
  }).then(async result => {
    await afterCommit?.();
    changed(null);
    return result;
  });
}
function cartInput(x) {
  if (!x || !Number.isSafeInteger(x.revision) || x.revision < 0 || !Array.isArray(x.items) || x.items.length > 20)
    throw new AppError(400, "shop.invalid_cart");
  const seen = new Set();
  return x.items.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new AppError(400, "shop.invalid_cart");
    const product = id(item.productId).toLowerCase();
    if (seen.has(product) || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 99)
      throw new AppError(400, "shop.invalid_cart");
    seen.add(product);
    return { product, quantity: item.quantity };
  });
}
async function quote(user, session = null, strict = false) {
  const userId = user._id;
  let q = Cart.findOne({ user: userId });
  if (session) q = q.session(session);
  const cart = (await q.lean()) || { revision: 0, items: [] };
  let pq = Product.find({ _id: { $in: cart.items.map(i => i.product) }, _trash: { $exists: false } }).select(
    "+delivery"
  );
  if (session) pq = pq.session(session);
  const products = await pq.lean();
  const addons = await visibleAddonIds(user, products, session);
  const map = new Map(products.filter(p => p.kind !== "addon" || addons.has(p.addon)).map(p => [String(p._id), p]));
  let total = 0,
    available = true;
  const items = cart.items.map(i => {
    const p = map.get(String(i.product));
    const ok = !!p?.active && (p.kind === "digital" || i.quantity === 1);
    available = available && ok;
    const subtotal = (p?.price || 0) * i.quantity;
    total += subtotal;
    return {
      productId: String(i.product),
      quantity: i.quantity,
      available: ok,
      ...(p ? productView(p) : { name: String(i.product), price: 0 }),
      subtotal
    };
  });
  const limitsExceeded = !Number.isSafeInteger(total) || total > wallet.MAX_BALANCE;
  if (limitsExceeded && strict) throw new AppError(400, "shop.total_limit");
  if (limitsExceeded) available = false;
  if (strict && (!items.length || !available)) throw new AppError(409, "shop.unavailable");
  const quoteHash = hash([
    String(userId),
    cart.revision,
    items.map(i => [i.productId, i.quantity, i.price, i.revision, i.available]),
    total,
    "VND"
  ]);
  return {
    userId: String(userId),
    revision: cart.revision,
    items,
    total,
    currency: "VND",
    limitsExceeded,
    available: available && items.length > 0,
    quoteHash,
    products
  };
}
async function getCart(req) {
  const q = await quote(req.user);
  delete q.products;
  return q;
}
async function setCart(req, input) {
  const items = cartInput(input);
  await atomic(async session => {
    const old = await Cart.findOne({ user: req.user._id }).session(session).lean();
    if ((old?.revision || 0) !== input.revision) throw new AppError(409, "shop.stale");
    const products = await Product.find({ _id: { $in: items.map(i => i.product) }, _trash: { $exists: false } })
      .session(session)
      .lean();
    if (products.length !== items.length || products.some(p => !p.active)) throw new AppError(409, "shop.unavailable");
    const addons = await visibleAddonIds(req.user, products, session);
    if (products.some(p => p.kind === "addon" && !addons.has(p.addon)))
      throw new AppError(409, "shop.addon_unavailable");
    const byId = new Map(products.map(p => [String(p._id), p]));
    let total = 0;
    for (const item of items) {
      const p = byId.get(item.product);
      if (!p) throw new AppError(409, "shop.unavailable");
      if (p.kind !== "digital" && item.quantity !== 1) throw new AppError(400, "shop.invalid_cart");
      total += p.price * item.quantity;
    }
    if (!Number.isSafeInteger(total) || total > wallet.MAX_BALANCE) throw new AppError(400, "shop.total_limit");
    if (old)
      await Cart.updateOne(
        { _id: old._id, revision: input.revision },
        { $set: { items }, $inc: { revision: 1 } },
        { session }
      );
    else await Cart.create([{ user: req.user._id, items, revision: 1 }], { session });
  });
  changed(req.user._id);
  return getCart(req);
}
function orderView(o, admin = false) {
  return {
    id: String(o._id),
    reference: o.reference,
    total: o.total,
    currency: o.currency,
    status: o.status,
    createdAt: o.createdAt,
    paymentId: String(o.payment),
    refundId: o.refund ? String(o.refund) : null,
    refundReason: o.refundReason,
    items: o.items.map(i => ({ ...i, delivery: o.status === "fulfilled" ? i.delivery : "" })),
    ...(admin ? { userId: String(o.user), userName: o.user?.name || "" } : {})
  };
}
async function orderNotice(req, o, key, session) {
  const user = await User.findById(o.user)
    .select("settings.notification settings.notificationPreferences")
    .session(session)
    .lean();
  if (!user) throw new AppError(404, "errors.user_not_found");
  await Notification.create(
    [
      {
        user: o.user,
        category: "account",
        source: "system",
        visible: preferences.effective(user).account.inApp,
        titleKey: "shop.orders",
        messageKey: "shop.notice_" + key,
        params: { reference: o.reference, amount: o.total },
        data: { url: "/shop?tab=orders&order=" + o._id, orderId: String(o._id) },
        dedupeKey: "order:" + o._id + ":" + key
      }
    ],
    { session }
  );
}
function checkoutInput(x) {
  if (
    !x ||
    !Number.isSafeInteger(x.revision) ||
    x.revision < 0 ||
    typeof x.quoteHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(x.quoteHash) ||
    typeof x.idempotencyKey !== "string" ||
    !/^[a-zA-Z0-9_-]{16,100}$/.test(x.idempotencyKey)
  )
    throw new AppError(400, "shop.invalid_checkout");
  return { key: x.idempotencyKey, fingerprint: hash([x.revision, x.quoteHash]) };
}
function posting(req, userId, o, type, reason, source) {
  const v = wallet.validate(String(userId), String(req.user._id), {
    type,
    amount: o.total,
    reason: reason.slice(0, 500),
    idempotencyKey: source + "_" + o._id
  });
  v.source = source;
  v.sourceId = o._id;
  v.fingerprint = hash([v.fingerprint, source, String(o._id)]);
  return v;
}
async function checkout(req, input) {
  const values = checkoutInput(input);
  const result = await atomic(async session => {
    const old = await Order.findOne({ user: req.user._id, idempotencyKey: values.key })
      .select("+fingerprint")
      .session(session)
      .lean();
    if (old) {
      if (old.fingerprint !== values.fingerprint) throw new AppError(409, "wallet.request_conflict");
      return { order: orderView(old), replayed: true };
    }
    const q = await quote(req.user, session, true);
    if (q.revision !== input.revision || q.quoteHash !== input.quoteHash) throw new AppError(409, "shop.stale");
    const _id = new mongoose.Types.ObjectId(),
      reference = "ORD" + String(_id).toUpperCase();
    const snapshots = [];
    for (const item of q.items) {
      const p = q.products.find(p => String(p._id) === item.productId);
      if (
        p.kind !== "digital" &&
        (await Entitlement.exists({
          user: req.user._id,
          product: p._id,
          status: "active",
          ...access.current()
        }).session(session))
      )
        throw new AppError(409, "shop.already_owned");
      const touched = await Product.updateOne(
        {
          _id: p._id,
          active: true,
          revision: p.revision,
          _trash: { $exists: false },
          ...(p.availableUnits != null
            ? {
                availableUnits: { $gte: item.quantity },
                $or: [{ stockUntil: null }, { stockUntil: { $gt: new Date() } }],
                $expr: {
                  $gte: [
                    {
                      $subtract: [
                        "$availableUnits",
                        {
                          $size: {
                            $filter: {
                              input: { $ifNull: ["$holds", []] },
                              as: "h",
                              cond: { $gt: ["$$h.until", new Date()] }
                            }
                          }
                        }
                      ]
                    },
                    item.quantity
                  ]
                }
              }
            : { availableUnits: { $exists: false } })
        },
        {
          $inc: {
            sales: item.quantity,
            ...(p.availableUnits != null && { availableUnits: -item.quantity, stockRevision: 1 })
          }
        },
        { session }
      );
      if (touched.modifiedCount !== 1) throw new AppError(409, "shop.stale");
      if (p.kind === "addon") {
        const addon = await Addon.findById(p.addon).session(session).lean();
        if (!addon || !require("./addons/manager").allowed(addon, req.user))
          throw new AppError(409, "shop.addon_unavailable");
        await Addon.updateOne({ _id: addon._id }, { $inc: { commerceRevision: 1 } }, { session });
      }
      snapshots.push({
        productId: item.productId,
        sku: p.sku,
        name: p.name,
        kind: p.kind,
        addon: p.addon,
        price: p.price,
        quantity: item.quantity,
        subtotal: item.subtotal,
        delivery: p.delivery,
        days: p.days,
        expiresAt: p.days ? new Date(Date.now() + p.days * 86400000) : null
      });
    }
    const shell = { _id, total: q.total };
    const posted = await wallet.postInSession(
      req,
      posting(req, req.user._id, shell, "debit", reference, "order_payment"),
      session
    );
    const order = (
      await Order.create(
        [
          {
            _id,
            user: req.user._id,
            reference,
            total: q.total,
            status: "fulfilled",
            items: snapshots,
            payment: posted.result.transaction.id,
            idempotencyKey: values.key,
            fingerprint: values.fingerprint
          }
        ],
        { session }
      )
    )[0].toObject();
    const commission = await affiliate.onCheckout(req, order, session);
    for (const item of snapshots) {
      await Entitlement.create(
        [
          {
            user: req.user._id,
            order: _id,
            product: item.productId,
            sku: item.sku,
            kind: item.kind,
            addon: item.addon,
            units: item.quantity,
            expiresAt: item.expiresAt || null
          }
        ],
        { session }
      );
      if (item.kind === "addon")
        await UserAddon.findOneAndUpdate(
          { user: req.user._id, addon: item.addon },
          { $set: { enabled: true, lastOpenedAt: new Date() } },
          { upsert: true, session }
        );
    }
    const emptied = await Cart.updateOne(
      { user: req.user._id, revision: input.revision },
      { $set: { items: [] }, $inc: { revision: 1 } },
      { session }
    );
    if (emptied.modifiedCount !== 1) throw new AppError(409, "shop.stale");
    await audit(req, "checkout", _id, { total: order.total, reference }, session);
    await orderNotice(req, order, "paid", session);
    return { order: orderView(order), replayed: false, posted, commission };
  });
  if (!result.replayed) {
    changed(req.user._id);
    if (result.commission) await affiliate.publish(result.commission.c, req, null, result.commission.n);
    await wallet.publish(
      { user: req.user._id, sequence: result.posted.result.transaction.sequence },
      result.posted.notice,
      req
    );
  }
  delete result.posted;
  delete result.commission;
  return result;
}
async function orders(req, query = {}, admin = false) {
  const { limit, before, modern } = apiPagination.parse(query);
  const direction = apiPagination.order(query);
  const filter = admin ? {} : { user: req.user._id };
  if (admin && query.order) filter._id = { $eq: id(query.order) };
  if (before) filter._id = { ...filter._id, [direction === 1 ? "$gt" : "$lt"]: before };
  if (query.status !== undefined) {
    if (typeof query.status !== "string" || !["fulfilled", "refunded"].includes(query.status))
      throw new AppError(400, "errors.validation");
    filter.status = query.status;
  }
  const rows = await Order.find(filter)
    .sort({ _id: direction })
    .limit(limit + 1)
    .lean();
  return apiPagination.result(rows, limit, o => orderView(o, admin), modern);
}
async function customerOrder(req, orderId) {
  const order = await Order.findOne({ _id: id(orderId), user: req.user._id }).lean();
  if (!order) throw new AppError(404, "errors.fragment_not_found");
  return orderView(order);
}
async function entitlements(req) {
  const query = req.query || {};
  const filter = { user: req.user._id, status: "active", ...access.current() };
  const modern = query.limit !== undefined || query.cursor !== undefined;
  if (!modern) return Entitlement.find(filter).select("sku kind addon units expiresAt order").lean();
  const { limit, before } = apiPagination.parse(query);
  if (before) filter._id = { $lt: before };
  const rows = await Entitlement.find(filter)
    .select("sku kind addon units expiresAt order")
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const nextCursor = rows.length > limit ? String(rows[limit - 1]._id) : null;
  return { items: rows.slice(0, limit), nextCursor, hasMore: Boolean(nextCursor) };
}
async function refund(req, orderId, input) {
  if (!permissions.can(req.user, "commerce.write")) throw new AppError(403, "errors.forbidden");
  id(orderId);
  if (typeof input?.reason !== "string" || !input.reason.trim() || input.reason.trim().length > 500)
    throw new AppError(400, "shop.reason_required");
  const result = await atomic(async session => {
    const order = await Order.findById(orderId).session(session).lean();
    if (!order) throw new AppError(404, "errors.not_found");
    if (order.currency !== "VND" || order.paymentSource === "telegram_stars")
      throw new AppError(409, "shop.unavailable");
    if (order.status === "refunded") return { order: orderView(order, true), replayed: true };
    const posted = await wallet.postInSession(
      req,
      posting(req, order.user, order, "credit", order.reference + " · " + input.reason.trim(), "order_refund"),
      session
    );
    await Entitlement.updateMany({ order: order._id, user: order.user }, { $set: { status: "revoked" } }, { session });
    for (const item of order.items.filter(i => i.kind === "addon")) {
      if (
        !(await Entitlement.exists({
          user: order.user,
          addon: item.addon,
          status: "active",
          ...access.current()
        }).session(session))
      )
        await UserAddon.updateOne({ user: order.user, addon: item.addon }, { $set: { enabled: false } }, { session });
    }
    order.status = "refunded";
    order.refund = posted.result.transaction.id;
    order.refundReason = input.reason.trim();
    order.refundedAt = new Date();
    await Order.updateOne(
      { _id: order._id, status: "fulfilled" },
      {
        $set: {
          status: order.status,
          refund: order.refund,
          refundReason: order.refundReason,
          refundedAt: order.refundedAt
        }
      },
      { session }
    );
    const commission = await affiliate.onRefund(req, order, session);
    await audit(req, "refund", order._id, { total: order.total, reason: order.refundReason }, session);
    await orderNotice(req, order, "refunded", session);
    return { order: orderView(order, true), replayed: false, posted, commission, userId: order.user };
  });
  if (!result.replayed) {
    changed(result.userId);
    if (result.commission)
      await affiliate.publish(result.commission.c, req, result.commission.posted, result.commission.n);
    await wallet.publish(
      { user: result.userId, sequence: result.posted.result.transaction.sequence },
      result.posted.notice,
      req
    );
  }
  delete result.posted;
  delete result.commission;
  delete result.userId;
  return result;
}
module.exports = {
  catalog,
  customerProduct,
  productImage,
  adminProduct,
  saveProduct,
  discardProduct,
  productInput,
  cartInput,
  checkoutInput,
  getCart,
  setCart,
  checkout,
  orders,
  customerOrder,
  entitlements,
  refund
};
