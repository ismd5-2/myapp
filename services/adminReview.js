"use strict";
const mongoose = require("mongoose");
const { objectId } = require("./validation");
const permissions = require("./permissionEngine");
const AppError = require("./appError");
const User = require("../models/User");
const Order = require("../models/CommerceOrder");
const Ledger = require("../models/WalletTransaction");
const Entitlement = require("../models/CommerceEntitlement");

function requireGrant(req, grant) {
  if (!permissions.can(req.user, grant)) throw new AppError(403, "errors.forbidden");
}

async function userSummary(req, id) {
  requireGrant(req, "users.read");
  objectId(id);
  const user = await User.findById(id).select("name username role status permissions").lean();
  if (!user) throw new AppError(404, "errors.not_found");
  const can = grant => permissions.can(req.user, grant);
  const promises = {};
  const list = (model, filter, fields) =>
    model.find(filter).select(fields).sort({ _id: -1 }).limit(10).maxTimeMS(1500).lean();
  if (can("support.write"))
    promises.tickets = list(require("../models/SupportTicket"), { owner: id }, "subject status priority updatedAt");
  if (can("commerce.read")) {
    promises.orders = list(Order, { user: id }, "reference total currency status createdAt");
    promises.entitlements = list(Entitlement, { user: id }, "order sku kind addon units status expiresAt");
  }
  if (can("wallets.read")) {
    promises.wallet = list(Ledger, { user: id }, "type source sourceId amount currency createdAt");
  }
  if (can("addons.manage")) {
    promises.addons = list(require("../models/UserAddon"), { user: id }, "addon enabled lastOpenedAt");
  }
  if (can("permissions.read")) promises.permissions = Promise.resolve(permissions.explain(user));
  if (can("users.write")) {
    promises.sessions = list(
      require("../models/AuthSession"),
      { user: id, revokedAt: null, expiresAt: { $gt: new Date() } },
      "createdAt lastUsedAt expiresAt -_id"
    );
  }
  const sections = await Promise.all(Object.entries(promises).map(async ([name, work]) => [name, await work]));
  return {
    id,
    user: { name: user.name, username: user.username, role: user.role, status: user.status },
    sections: Object.fromEntries(sections)
  };
}

async function previewPermissions(req, id, input) {
  requireGrant(req, "permissions.read");
  requireGrant(req, "users.write");
  objectId(id);
  const user = await User.findById(id).select("role permissions").lean();
  if (!user) throw new AppError(404, "errors.not_found");
  if (
    req.user.role !== "admin" &&
    (user.role === "admin" ||
      input?.role !== user.role ||
      JSON.stringify(input?.grants) !== JSON.stringify(user.permissions?.admin || []))
  )
    throw new AppError(403, "errors.forbidden");
  if (!["admin", "moderator", "user"].includes(input?.role)) throw new AppError(400, "errors.validation");
  const proposed = {
    role: input.role,
    permissions: {
      admin: permissions.normalize(input.grants),
      roles: input.roles === undefined ? user.permissions?.roles : permissions.normalizeRoles(input.roles)
    }
  };
  const before = permissions.explain(user),
    after = permissions.explain(proposed);
  const names = list => new Set(list.map(item => item.grant));
  const old = names(before),
    next = names(after);
  return {
    before,
    after,
    added: [...next].filter(key => !old.has(key)),
    removed: [...old].filter(key => !next.has(key))
  };
}

function discrepancies(order) {
  const issues = [];
  function valid(transaction, type, reference) {
    return (
      transaction &&
      String(transaction._id) === String(reference) &&
      String(transaction.user) === String(order.user) &&
      transaction.type === type &&
      transaction.amount === order.total &&
      transaction.currency === order.currency
    );
  }
  const payment = order.ledger.filter(row => row.source === "order_payment");
  const refund = order.ledger.filter(row => row.source === "order_refund");
  if (payment.length !== 1 || !valid(payment[0], "debit", order.payment)) issues.push("payment");
  const refunded = order.status === "refunded";
  if (refunded ? refund.length !== 1 || !valid(refund[0], "credit", order.refund) : refund.length || order.refund)
    issues.push("refund");
  const grants = order.entitlements;
  if (
    grants.length !== order.items.length ||
    order.items.some(
      item =>
        grants.filter(
          grant =>
            String(grant.product) === String(item.productId) &&
            String(grant.user) === String(order.user) &&
            grant.units === item.quantity &&
            grant.sku === item.sku &&
            grant.kind === item.kind &&
            (grant.addon || "") === (item.addon || "") &&
            Number(new Date(grant.expiresAt || 0)) === Number(new Date(item.expiresAt || 0)) &&
            grant.status === (refunded ? "revoked" : "active")
        ).length !== 1
    )
  )
    issues.push("entitlements");
  return issues;
}

async function reconcile(req, input = {}) {
  requireGrant(req, "commerce.read");
  requireGrant(req, "wallets.read");
  const limit = 25;
  const cursor = input.before ? new mongoose.Types.ObjectId(objectId(input.before)) : null;
  const directive = input.order ? new mongoose.Types.ObjectId(objectId(input.order)) : null;
  const filter = directive ? { _id: directive } : cursor ? { _id: { $lt: cursor } } : {};
  // All three inputs are observed from one committed snapshot, including concurrent refunds.
  filter.paymentSource = { $ne: "telegram_stars" };
  const docs = await Order.aggregate([
    { $match: filter },
    { $sort: { _id: -1 } },
    { $limit: limit + 1 },
    {
      $project: {
        reference: 1,
        user: 1,
        total: 1,
        currency: 1,
        status: 1,
        payment: 1,
        refund: 1,
        items: { productId: 1, quantity: 1, kind: 1, addon: 1, sku: 1, expiresAt: 1 }
      }
    },
    {
      $lookup: {
        from: Ledger.collection.name,
        localField: "_id",
        foreignField: "sourceId",
        pipeline: [
          { $match: { source: { $in: ["order_payment", "order_refund"] } } },
          { $project: { user: 1, source: 1, type: 1, amount: 1, currency: 1 } },
          { $limit: 5 }
        ],
        as: "ledger"
      }
    },
    {
      $lookup: {
        from: Entitlement.collection.name,
        localField: "_id",
        foreignField: "order",
        pipeline: [
          { $project: { user: 1, product: 1, units: 1, kind: 1, sku: 1, addon: 1, status: 1, expiresAt: 1 } },
          { $limit: 50 }
        ],
        as: "entitlements"
      }
    }
  ])
    .readConcern("snapshot")
    .option({ maxTimeMS: 3000 });
  const page = docs.slice(0, limit);
  return {
    checked: page.length,
    items: page.map(order => ({
      id: String(order._id),
      reference: order.reference,
      status: order.status,
      total: order.total,
      currency: order.currency,
      issues: discrepancies(order),
      payments: order.ledger.map(({ _id, source }) => ({ id: String(_id), source })),
      entitlements: order.entitlements.map(({ sku, status }) => ({ sku, status }))
    })),
    nextCursor: docs.length > limit ? String(page.at(-1)._id) : null
  };
}
module.exports = { userSummary, previewPermissions, reconcile, discrepancies };
