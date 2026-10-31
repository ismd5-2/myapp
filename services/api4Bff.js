const wallet = require("./wallet");
const notification = require("./notification");
const preferences = require("./notificationPreferences");
const permissions = require("./adminPermissions");
const jobs = require("./jobQueue");
const slo = require("./sloCapacity");
const health = require("./health");

function principal(user) {
  return {
    id: String(user._id),
    displayName: String(user.name || user.username || "").slice(0, 160),
    role: user.role
  };
}

async function web(req) {
  const [balance, inbox] = await Promise.all([
    wallet.get(req.user._id),
    notification.inbox(req.user._id, req.lang, { limit: 5 })
  ]);
  return { client: "web", user: principal(req.user), wallet: balance, notifications: inbox };
}

async function mobile(req) {
  const [balance, inbox] = await Promise.all([
    wallet.get(req.user._id),
    notification.inbox(req.user._id, req.lang, { limit: 10 })
  ]);
  return {
    client: "mobile",
    user: principal(req.user),
    wallet: balance,
    notifications: inbox,
    notificationPreferences: preferences.effective(req.user)
  };
}

async function admin(req) {
  const can = grant => permissions.can(req.user, grant);
  const [queue, capacity] = await Promise.all([
    can("jobs.read") ? jobs.list({ limit: 5, status: "failed" }) : Promise.resolve(null),
    can("system.read") ? slo.snapshot() : Promise.resolve(null)
  ]);
  return {
    client: "admin",
    user: principal(req.user),
    health: health.ready(),
    ...(queue ? { jobs: { failed: queue.items, total: queue.total } } : {}),
    ...(capacity ? { capacity: { status: capacity.status, cluster: capacity.cluster?.status, slo: capacity.slo } } : {})
  };
}

module.exports = { principal, web, mobile, admin };
