const commerce = require("./commerce");
const affiliate = require("./affiliate");
const addonCatalog = require("./addons/catalog");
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
    notification.inbox(req.user._id, req.lang, { limit: 5 }, req.user)
  ]);
  return { client: "web", user: principal(req.user), wallet: balance, notifications: inbox };
}

async function mobile(req) {
  const [balance, inbox] = await Promise.all([
    wallet.get(req.user._id),
    notification.inbox(req.user._id, req.lang, { limit: 10 }, req.user)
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

// Read the existing service contracts; keep each independent card available if
// another source fails. Never expose provider messages or private addon fields.
async function dashboard(req) {
  const section = async read => {
    let timer;
    try {
      const data = await Promise.race([
        Promise.resolve().then(read),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("dashboard_timeout")), 2500);
        })
      ]);
      return { status: "ok", data };
    } catch {
      return { status: "unavailable", data: null };
    } finally {
      clearTimeout(timer);
    }
  };
  const [balance, cart, referrals, addons] = await Promise.all([
    section(async () => {
      const value = await wallet.get(req.user._id);
      return { balance: value.balance, currency: value.currency };
    }),
    section(async () => {
      const value = await commerce.getCart(req);
      return { quantity: value.items.reduce((sum, item) => sum + item.quantity, 0), total: value.total };
    }),
    section(async () => {
      const value = await affiliate.summary(req);
      return { users: value.users, clicks: value.clicks };
    }),
    section(async () => {
      const values = (await addonCatalog.list(req))
        .filter(item => item.userEnabled === true)
        .sort(
          (a, b) =>
            Number(b.pinned === true) - Number(a.pinned === true) ||
            new Date(b.lastOpenedAt || 0) - new Date(a.lastOpenedAt || 0)
        );
      return { total: values.length, items: values.slice(0, 4) };
    })
  ]);
  return { client: "web", wallet: balance, cart, affiliate: referrals, addons };
}

module.exports = { principal, web, mobile, admin, dashboard };
