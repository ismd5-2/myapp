"use strict";

const User = require("../models/User");
const deviceInfo = require("../services/deviceInfo");
const services = require("../services");
const validation = require("../services/validation");
const AppError = require("../services/appError");
const recentAuth = require("../middleware/recentAuth");

module.exports = function registerUsersRoutes(router) {
  router.get("/users", async (req, res) => {
    const page = validation.integer(req.query.page, { min: 1, fallback: 1 });
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 25 });
    const q = validation.text(req.query.q, { max: 100 }) || "";
    const safe = validation.escapeRegex(q);
    const filter = {
      archivedAt: null,
      ...(q ? { $or: ["name", "username", "email"].map(field => ({ [field]: new RegExp(safe, "i") })) } : {})
    };
    for (const [field, allowed] of [
      ["role", ["user", "moderator", "admin"]],
      ["status", ["active", "disabled", "banned"]]
    ]) {
      if (req.query[field] === undefined) continue;
      if (!allowed.includes(req.query[field])) throw new AppError(400, "errors.validation");
      filter[field] = req.query[field];
    }
    const now = new Date();
    const [items, total, totalAll, admins, moderators, restricted] = await Promise.all([
      User.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
      User.countDocuments({ archivedAt: null }),
      User.countDocuments({ role: "admin" }),
      User.countDocuments({ role: "moderator" }),
      User.countDocuments({
        archivedAt: null,
        $or: [
          { active: false },
          { status: { $in: ["disabled", "banned"] } },
          { "permissions.login": false },
          { "accountControl.lockedUntil": { $gt: now } }
        ]
      })
    ]);
    return res.apiSuccess({
      items: items.map(user => ({ ...user, presence: services.userPresence.snapshot(user._id) })),
      page,
      limit,
      total,
      summary: {
        total: totalAll,
        online: services.userPresence.onlineCount(),
        admins,
        moderators,
        restricted
      }
    });
  });

  router.post("/users/:id/archive", recentAuth, async (req, res) => {
    validation.objectId(req.params.id);
    if (req.user.role !== "admin") throw new AppError(403, "errors.forbidden");
    const target = new User.base.Types.ObjectId(req.params.id);
    const result = await services.trash.discard("core.users", { _id: target }, req);
    await services.accountControl.revokeSessions(target);
    res.apiSuccess(result);
  });
  router.use("/users/:id", async (req, res, next) => {
    if (
      !["GET", "HEAD"].includes(req.method) &&
      /^[a-f0-9]{24}$/i.test(req.params.id) &&
      (await User.exists({ _id: req.params.id, archivedAt: { $ne: null } }))
    )
      throw new AppError(409, "errors.validation");
    next();
  });
  router.get("/users/:id/summary", async (req, res) =>
    res.apiSuccess(await require("../services/adminReview").userSummary(req, req.params.id))
  );
  router.post("/users/:id/permissions/preview", async (req, res) =>
    res.apiSuccess(await require("../services/adminReview").previewPermissions(req, req.params.id, req.body))
  );
  router.get("/users/:id/activity", async (req, res) => {
    validation.objectId(req.params.id);
    const user = await User.findById(req.params.id).select("+settings.f2a.secret +loginHistory");
    if (!user) throw new AppError(404, "errors.user_not_found");
    const safe = user.toJSON();
    const presence = services.userPresence.snapshot(user._id);
    return res.apiSuccess({
      presence,
      lastLoginAt: safe.lastLoginAt,
      lastLoginIp: safe.lastLoginIp,
      lastLoginUserAgent: safe.lastLoginUserAgent,
      browser: deviceInfo.browserInfo(safe.lastLoginUserAgent || ""),
      deviceLabel: presence.online
        ? deviceInfo.describe(presence.userAgent, presence.client).label
        : deviceInfo.describe(safe.lastLoginUserAgent, user.loginHistory?.at(-1)?.deviceHints).label,
      lastSeenAt: safe.lastSeenAt,
      lastPath: safe.lastPath,
      lastClient: safe.lastClient || {},
      twoFactor: { active: safe.settings?.f2a?.active === true, enrolled: Boolean(user.settings?.f2a?.secret) }
    });
  });

  router.patch("/users/:id/account-control", recentAuth, async (req, res) => {
    validation.objectId(req.params.id);
    if (String(req.params.id) === String(req.user._id)) throw new AppError(400, "admin.self_admin_protected");

    const user = await User.findById(req.params.id);
    if (!user) throw new AppError(404, "errors.user_not_found");
    services.accountControl.assertManage(req.user, user);
    const before = services.accountControl.state(user);
    const input = {};

    if (Object.hasOwn(req.body || {}, "lockedUntil")) {
      if (req.body.lockedUntil === null) input.lockedUntil = null;
      else {
        const value = validation.text(req.body.lockedUntil, { min: 1, max: 80 });
        if (!value) throw new AppError(400, "admin.account_lock_until_invalid");
        input.lockedUntil = new Date(value);
        input.lockReason = validation.text(req.body.lockReason, { min: 1, max: 500 }) || "";
      }
    }
    if (Object.hasOwn(req.body || {}, "forcePasswordChange")) {
      if (typeof req.body.forcePasswordChange !== "boolean") throw new AppError(400, "errors.validation");
      input.forcePasswordChange = req.body.forcePasswordChange;
    }

    const result = await services.accountControl.update(req.params.id, input, req.user._id);
    await services.audit.record(req, {
      action: "user.account_control",
      resource: "user",
      target: req.params.id,
      before,
      after: result,
      metadata: {
        locked: result.locked,
        lockedUntil: result.lockedUntil,
        forcePasswordChange: result.forcePasswordChange
      }
    });
    return res.apiSuccess(result, 200, "admin.account_control_saved");
  });

  router.post("/users/:id/revoke-sessions", recentAuth, async (req, res) => {
    validation.objectId(req.params.id);
    if (String(req.params.id) === String(req.user._id)) throw new AppError(400, "admin.self_admin_protected");
    const target = await User.findById(req.params.id).select("role");
    if (!target) throw new AppError(404, "errors.user_not_found");
    services.accountControl.assertManage(req.user, target);

    const result = await services.accountControl.revokeSessions(req.params.id);
    await services.audit.record(req, {
      action: "user.sessions_revoke_all",
      resource: "user",
      target: req.params.id,
      metadata: result
    });
    return res.apiSuccess(result, 200, "admin.sessions_revoked");
  });

  router.post("/users/:id/password", recentAuth, async (req, res) => {
    validation.objectId(req.params.id);
    if (String(req.params.id) === String(req.user._id)) throw new AppError(400, "admin.self_admin_protected");
    const password = validation.text(req.body?.password, {
      min: require("../services/passwordPolicy").MIN_CHARS,
      max: 128,
      trim: false
    });
    if (!password) throw new AppError(400, "errors.validation");
    await services.auth.adminSetPassword(req.params.id, password, req.user);
    await services.audit.record(req, { action: "user.password_reset", resource: "user", target: req.params.id });
    return res.apiSuccess(null);
  });

  router.patch("/users/:id/2fa", recentAuth, async (req, res) => {
    validation.objectId(req.params.id);
    if (String(req.params.id) === String(req.user._id)) throw new AppError(400, "admin.self_admin_protected");
    if (typeof req.body?.active !== "boolean") throw new AppError(400, "errors.validation");
    const previous = await User.findById(req.params.id).select("settings.f2a.active").lean();
    const before = { active: previous?.settings?.f2a?.active === true };
    const result = await services.auth.adminSetTwoFactor(req.params.id, req.body.active, req.user);
    await services.audit.record(req, {
      action: "user.two_factor_toggle",
      resource: "user",
      target: req.params.id,
      before,
      after: { active: result.active },
      metadata: { active: result.active }
    });
    return res.apiSuccess(result);
  });

  router.patch("/users/:id/email", recentAuth, async (req, res) => {
    const user = await require("../services/adminEmail").change(req, req.params.id, req.body?.email);
    return res.apiSuccess({ user }, 200, "profile.email_updated");
  });

  router.patch("/users/:id", async (req, res) => {
    validation.objectId(req.params.id);
    const user = await User.findById(req.params.id);
    if (!user) throw new AppError(404, "errors.user_not_found");

    const userState = value => ({
      name: value.name,
      role: value.role,
      status: value.status,
      active: value.active,
      permissions: value.permissions?.toObject?.() || { ...value.permissions }
    });
    const before = userState(user);
    if (
      (req.body.role !== undefined && req.body.role !== user.role) ||
      (req.body.permissions?.admin !== undefined &&
        JSON.stringify(req.body.permissions.admin) !== JSON.stringify(user.permissions.admin))
    )
      await new Promise((resolve, reject) =>
        require("../middleware/recentAuth")(req, res, error => (error ? reject(error) : resolve()))
      );
    if (
      req.user.role !== "admin" &&
      (user.role === "admin" ||
        (req.body.role !== undefined && req.body.role !== user.role) ||
        req.body.permissions?.admin !== undefined)
    )
      throw new AppError(403, "errors.forbidden");
    if (req.body.permissions?.admin !== undefined)
      user.permissions.admin = require("../services/adminPermissions").normalize(req.body.permissions.admin);
    if (req.body.name !== undefined) {
      const name = validation.text(req.body.name, { min: 1, max: 200 });
      if (!name) throw new AppError(400, "errors.validation");
      user.name = name;
    }
    if (req.body.role !== undefined) {
      const role = validation.enumValue(req.body.role, ["admin", "moderator", "user"]);
      if (!role) throw new AppError(400, "errors.validation");
      user.role = role;
    }
    if (req.body.status !== undefined) {
      const status = validation.enumValue(req.body.status, ["active", "disabled", "banned"]);
      if (!status) throw new AppError(400, "errors.validation");
      user.status = status;
    }
    if (req.body.active !== undefined) user.active = req.body.active === true;
    if (req.body.permissions?.login !== undefined) user.permissions.login = req.body.permissions.login === true;

    if (
      req.user.role === "admin" &&
      String(user._id) === String(req.user._id) &&
      (user.role !== "admin" || !user.active || user.status !== "active" || !user.permissions.login)
    ) {
      throw new AppError(400, "admin.self_admin_protected");
    }
    user.$where = { archivedAt: null, updatedAt: user.updatedAt };
    try {
      await user.save();
    } catch (error) {
      if (error.name === "DocumentNotFoundError") throw new AppError(409, "errors.validation");
      throw error;
    }
    services.user.remove?.(user._id);
    if (
      before.role !== user.role ||
      before.status !== user.status ||
      before.active !== user.active ||
      before.permissions?.login !== user.permissions?.login ||
      JSON.stringify(before.permissions?.admin) !== JSON.stringify(user.permissions?.admin)
    ) {
      await services.accountControl.revokeSessions(user._id);
    }
    await services.audit.record(req, {
      action: "user.update",
      resource: "user",
      target: user._id,
      before,
      after: userState(user),
      metadata: {
        name: user.name,
        role: user.role,
        status: user.status,
        active: user.active,
        permissions: user.permissions
      }
    });
    return res.apiSuccess(user);
  });
};
