/**
 * Router quản trị: /api/admin/*
 * Toàn bộ endpoint yêu cầu đăng nhập + quyền admin (router.use(auth, admin) ở đầu file).
 * Nhóm chức năng: thống kê tổng quan, quản lý người dùng, cấu hình website, SMTP,
 * custom code, backup/restore, cron job, email template, log hệ thống và nhật ký kiểm toán.
 * Mọi hành động thay đổi dữ liệu đều ghi audit log qua services.audit.record.
 */
const express = require("express");
const versions = require("../services/websiteRevisions");
const User = require("../models/User");
const deviceInfo = require("../services/deviceInfo");
const CronJob = require("../models/CronJob");
const CronRun = require("../models/CronRun");
const EmailLog = require("../models/EmailLog");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const services = require("../services");
const validation = require("../services/validation");
const releaseIdentity = require("../services/releaseIdentity");
const mobileApp = require("../services/mobileApp");
const AppError = require("../services/appError");
const AuditLog = require("../models/AuditLog");
const cronSchedule = require("../services/cronSchedule");
const cronHttp = require("../services/cronHttp");

const recentAuth = require("../middleware/recentAuth");
const { requireAction } = require("../middleware/adminAction");
const tablePresentation = require("../services/tablePresentation");
const adminPermissions = require("../services/adminPermissions");
const registerSystemLogRoutes = require("./adminSystemLogs");
const downloadLimit = require("../middleware/rateLimit")({
  scope: "backup-download",
  windowMs: 60000,
  max: 3,
  keyBy: req => String(req.user._id),
  store: "mongo",
  failClosed: true,
  exemptAdmin: false
});
const router = express.Router();
router.use(auth, admin);
router.use("/egress", require("./egress"));
router.use("/nginx", require("./nginx"));
router.use("/cloudflare-manager", require("./cloudflareManager"));
router.use("/email-batches", require("./emailBatches"));
router.get("/permissions", async (req, res) =>
  res.apiSuccess({
    grants: services.permissionEngine.grants(),
    allowed: services.permissionEngine.effective(req.user).grants,
    roles: await services.permissionEngine.listRoles()
  })
);
const delivery = require("../services/websiteDelivery");
router.get("/notifications/history", async (req, res) => res.apiSuccess(await delivery.list(req.user._id)));
router.get("/notifications/audience", async (req, res) => {
  const { total, stamp } = await delivery.audience(req.user, req.query.role);
  return res.apiSuccess({ total, stamp });
});
router.post("/notifications/:id/cancel", async (req, res) => res.apiSuccess(await delivery.cancel(req)));
router.post(
  "/notifications",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 20, scope: "admin-notify" }),
  (req, res, next) => (req.body?.role ? recentAuth(req, res, next) : next()),
  async (req, res) => {
    if (req.body?.requestId !== undefined || req.body?.role || req.body?.runAt)
      return res.apiSuccess(await delivery.submit(req), 202);
    const draft = require("../services/notificationDraft").normalize(req.body || {});
    if (!(await User.exists({ _id: draft.userId }))) throw new AppError(404, "errors.user_not_found");
    const item = await services.notification.create({
      ...draft,
      senderId: draft.category === "system" ? null : req.user._id,
      data: { url: draft.url },
      lang: req.lang
    });
    await services.audit.record(req, {
      action: "notification.send",
      resource: "notification",
      target: item.id,
      metadata: { userId: draft.userId, category: draft.category, type: draft.type }
    });
    return res.apiSuccess(item, 201);
  }
);

router.get("/mobile-app/installs", async (req, res) => {
  if (!adminPermissions.can(req.user, "analytics.read")) throw new AppError(403, "errors.forbidden");
  res.apiSuccess(await require("../services/websiteMetrics").installs());
});
router.get("/mobile-app", (req, res) => res.apiSuccess(mobileApp.status()));
router.put("/mobile-app", async (req, res) => {
  const before = mobileApp.get();
  const after = await mobileApp.update(req.body || {});
  await services.audit.record(req, {
    action: "mobile-app.twa-binding",
    resource: "mobile-app",
    before,
    after,
    metadata: { packageName: after.packageName, fingerprints: after.fingerprints.length }
  });
  return res.apiSuccess(mobileApp.status());
});

router.get("/site-settings", (req, res) => {
  return res.apiSuccess({ ...services.siteSettings.get(), websiteRevisions: versions.revisions() });
});
router.get("/site-settings/history", async (req, res) => res.apiSuccess(await versions.list()));
router.get("/site-settings/history/:id", async (req, res) => {
  const item = await versions.read(req.params.id);
  return res.apiSuccess({ scope: item.scope, previous: item.previous, changed: item.changed });
});

router.get("/table-presentation", async (req, res) => {
  const table = req.query.table;
  const grant = table === undefined ? "settings.read" : tablePresentation.grant(table);
  if (!grant || ![grant].flat().every(value => adminPermissions.can(req.user, value)))
    throw new AppError(403, "errors.forbidden");
  const current = await tablePresentation.get();
  if (table !== undefined) return res.apiSuccess(tablePresentation.resolve(current.value, table));
  return res.apiSuccess({
    ...current,
    defaults: tablePresentation.defaults,
    modes: tablePresentation.modes,
    presets: tablePresentation.presets,
    sizes: tablePresentation.sizes,
    sections: tablePresentation.sections,
    tables: tablePresentation.tables,
    variants: tablePresentation.variants
  });
});

router.put("/table-presentation", recentAuth, async (req, res) => {
  if (!adminPermissions.can(req.user, "settings.write")) throw new AppError(403, "errors.forbidden");
  const { after } = await services.audit.transaction(
    req,
    ({ before, after }) => ({ action: "table-presentation.update", resource: "table-presentation", before, after }),
    options => tablePresentation.update(req.body, options)
  );
  return res.apiSuccess(after);
});

router.put("/site-settings", async (req, res) => {
  const before = services.siteSettings.get();
  const scope =
    req.body?.loginMethods !== undefined
      ? "login"
      : Object.keys(req.body || {}).some(k => k.startsWith("announcement"))
        ? "announcement"
        : "general";
  if (req.body?.websiteRevision !== undefined)
    await versions.guard(req, scope, tx => services.siteSettings.update(req.body, tx));
  else await services.siteSettings.update(req.body || {});
  const settings = services.siteSettings.get();
  await services.audit.record(req, {
    action: "site-settings.update",
    resource: "site-settings",
    before,
    after: settings,
    metadata: {
      appName: settings.appName,
      theme: settings.theme,
      pageLoader: settings.pageLoader,
      timeZone: settings.timeZone,
      dateTimeFormat: settings.dateTimeFormat,
      language: settings.language,
      maintenance: settings.maintenance,
      registrationEnabled: settings.registrationEnabled,
      requireEmailVerification: settings.requireEmailVerification,
      singleLoginSession: settings.singleLoginSession,
      announcementEnabled: settings.announcement.enabled
    }
  });
  return res.apiSuccess({ ...settings, websiteRevisions: versions.revisions() });
});

router.post("/site-settings/telegram-webhook", async (req, res) => {
  const result = await services.telegramLogin.installWebhook();
  await services.audit.record(req, { action: "site-settings.telegram_webhook", resource: "site-settings" });
  res.apiSuccess(result);
});
router.post("/site-settings/logo", async (req, res) => {
  const before = { logo: services.siteSettings.get().logo };
  const settings = await services.siteSettings.updateLogo(req.body?.data);
  await services.audit.record(req, {
    action: "site-settings.logo",
    resource: "site-settings",
    before,
    after: { logo: settings.logo },
    metadata: { logo: settings.logo }
  });
  return res.apiSuccess(settings);
});

router.post("/site-settings/favicon", async (req, res) => {
  const before = { favicon: services.siteSettings.get().favicon };
  const settings = await services.siteSettings.updateFavicon(req.body?.data, req.body?.pwa || {});
  await services.audit.record(req, {
    action: "site-settings.favicon",
    resource: "site-settings",
    before,
    after: { favicon: settings.favicon },
    metadata: { favicon: settings.favicon }
  });
  return res.apiSuccess(settings);
});

router.get("/smtp", (req, res) => {
  const { password, ...settings } = services.email.smtpSettings();
  return res.apiSuccess({ ...settings, hasPassword: Boolean(password), websiteRevision: versions.mail() });
});

router.put("/smtp", async (req, res) => {
  const before = services.email.smtpSettings();
  if (req.body?.websiteRevision !== undefined)
    await versions.guard(req, "mail", tx => services.email.updateSmtp(req.body, tx));
  else await services.email.updateSmtp(req.body || {});
  const settings = services.email.smtpSettings();
  await services.audit.record(req, {
    action: "smtp.update",
    resource: "smtp",
    before,
    after: settings,
    metadata: {
      host: settings.host,
      port: settings.port,
      username: settings.username,
      secure: settings.secure,
      fromName: settings.fromName,
      fromEmail: settings.fromEmail,
      from: settings.from
    }
  });
  const { password, ...safeSettings } = settings;
  return res.apiSuccess({ ...safeSettings, hasPassword: Boolean(password), websiteRevision: versions.mail() });
});

router.post("/smtp/test", async (req, res) => {
  const to = validation.text(req.body?.to, { min: 3, max: 320 });
  if (!to) throw new AppError(400, "errors.validation");
  await services.email.sendTest(to);
  await services.audit.record(req, {
    action: "smtp.test",
    resource: "smtp",
    metadata: { to }
  });
  return res.apiSuccess({ to });
});

router.get("/site-code", async (req, res) => {
  return res.apiSuccess(await services.customCode.getAll());
});

router.post("/site-code/format", async (req, res) => {
  const type = String(req.body?.type || "").toLowerCase();
  const code = await services.customCode.format(type, req.body?.code);
  return res.apiSuccess({ type, code });
});

router.put("/site-code/:type", async (req, res) => {
  const type = String(req.params.type || "").toLowerCase();
  const state = await require("../services/siteLayout").get();
  const code = await services.customCode.format(type, req.body?.code);
  const result = await require("../services/siteLayout").mutate(
    { revision: req.body.revision, draft: { ...state.draft, [type]: code } },
    req.user._id,
    "save"
  );
  await services.audit.record(req, { action: "site-code.draft", resource: "site-code", target: type });
  return res.apiSuccess({ code, revision: result.revision, version: result.revision, draft: true });
});

router.get("/", async (req, res) => {
  const can = grant => require("../services/adminPermissions").can(req.user, grant);
  const [users, admins, cronJobs, backups] = await Promise.all([
    can("users.read") ? User.countDocuments() : null,
    can("users.read") ? User.countDocuments({ role: "admin" }) : null,
    can("cron.read") ? CronJob.countDocuments() : null,
    can("backups.read") ? services.backup.count() : null
  ]);
  return res.apiSuccess({ users, admins, cronJobs, backups: backups ?? null, user: req.user });
});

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

const library = require("../services/backupLibrary");
router.get("/backups/library", async (req, res) => res.apiSuccess(await library.page(req)));
router.get("/backups/library/dashboard", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  return res.apiSuccess(await require("../services/backupMaintenance").dashboard(req));
});
router.post("/backups/library/annotation", recentAuth, async (req, res) => res.apiSuccess(await library.annotate(req)));
router.post("/backups/library/bulk", recentAuth, async (req, res) => res.apiSuccess(await library.bulk(req)));
router.post("/backups/library/retention", recentAuth, async (req, res) => res.apiSuccess(await library.retention(req)));
router.post("/backups/library/contents", recentAuth, async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  return res.apiSuccess(await require("../services/backupSelection").preview(req));
});
router.get("/backups/library/points", async (req, res) =>
  res.apiSuccess(await require("../services/backupIncremental").list())
);
router.post("/backups/library/points", recentAuth, async (req, res) =>
  res.apiSuccess(await require("../services/backupIncremental").execute(req))
);

router.get("/backups/upload-policy", async (req, res) =>
  res.apiSuccess(await require("../services/backupTransfer").admissionPolicy())
);
router.use("/backups/uploads", (req, res, next) =>
  req.method === "GET" ? next() : require("../middleware/recentAuth")(req, res, next)
);
router.get("/backups/uploads", async (req, res) =>
  res.apiSuccess(await require("../services/backupTransfer").listUploads(req.user._id))
);
router.post("/backups/uploads", async (req, res) => {
  const result = await require("../services/backupTransfer").create(req.body, req.user._id);
  await services.audit.record(req, { action: "backup.upload_start", resource: "backup", target: result.id });
  return res.apiSuccess(result, 201);
});
// Source-only upload prepares a backup-format gzip tar; independent isolated
// verification, operator approval and code provenance checks remain required.
router.post("/backups/source-uploads", recentAuth, async (req, res) => {
  const result = await require("../services/backupTransfer").create({ ...req.body, kind: "source" }, req.user._id);
  await services.audit.record(req, { action: "backup.source_upload_start", resource: "backup", target: result.id });
  return res.apiSuccess(result, 201);
});
router.get("/backups/uploads/:uploadId", async (req, res) =>
  res.apiSuccess(await require("../services/backupTransfer").status(req.params.uploadId, req.user._id))
);
router.put("/backups/uploads/:uploadId", async (req, res) =>
  res.apiSuccess(await require("../services/backupTransfer").append(req.params.uploadId, req.user._id, req.body))
);
router.delete("/backups/uploads/:uploadId", async (req, res) =>
  res.apiSuccess(await require("../services/backupTransfer").remove(req.params.uploadId, req.user._id))
);
router.post("/backups/uploads/:uploadId/finish", async (req, res) => {
  const result = await services.audit.operation(
    req,
    { action: "backup.upload_import", resource: "backup-upload", target: req.params.uploadId },
    () => require("../services/backupUploadJobs").enqueue(req.params.uploadId, req.user._id)
  );
  return res.apiSuccess(result, 202);
});
router.get("/backups/recovery", async (req, res) => {
  const control = require("../services/backupControl");
  await control.watch();
  const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
  const cursor = req.query.cursor;
  if (cursor !== undefined && (typeof cursor !== "string" || cursor.length > 256))
    throw new AppError(400, "errors.validation");
  const offset = tablePresentation.offset(req.query, limit);
  const pattern = tablePresentation.pattern(req.query.q);
  return res.apiSuccess(await control.history({ limit, cursor, offset, pattern }));
});
// BK6: sanitized diagnostics for a recovery job (failure code + step).
router.get("/backups/recovery/:jobId/diagnostics", async (req, res) => {
  const control = require("../services/backupControl");
  return res.apiSuccess(await control.diagnostics(req.params.jobId));
});
async function restorePreview(req) {
  const control = require("../services/backupControl");
  const selected = control.explicitSelection(req.body);
  if (selected.partial) require("../services/backupLibrary").grant(req, "backups.download", "backups.restore");
  return control.plan(req.params.id, selected.scope, selected.components, { includeImpact: true });
}
router.post("/backups/:id/plan", async (req, res) => {
  const plan = await restorePreview(req);
  res.set("Cache-Control", "private, no-store");
  return res.apiSuccess(require("../services/backupControl").operatorApproval(plan, req.user._id));
});
router.post("/backups/:id/prepare", async (req, res) =>
  res.apiSuccess(await require("../services/backupPreparation").start(req), 202)
);
router.get("/backups/:id/prepare/:taskId", async (req, res) =>
  res.apiSuccess(await require("../services/backupPreparation").status(req))
);
// Resolve and hash a source reference without creating a backup. The digest
// is not a provenance proof and this endpoint cannot authorize deployment.
router.post("/backups/source-resolve", recentAuth, async (req, res) => {
  const resolver = require("../services/backupSourceResolver");
  const reference = req.body?.sourceReference ? String(req.body.sourceReference) : "";
  if (!reference) throw new AppError(400, "errors.validation");
  const stagingRoot = require("../services/backup").BACKUP_ROOT;
  const result = await resolver.withReferenceLease(stagingRoot, async lease => {
    const downloaded = await resolver.resolve({ reference, stagingRoot, assert: lease.assert });
    try {
      lease.assert();
      return { reference: downloaded.reference, ref: downloaded.ref, sha256: downloaded.sha256 };
    } finally {
      await require("node:fs/promises")
        .rm(require("node:path").dirname(downloaded.archive), { recursive: true, force: true })
        .catch(() => {});
    }
  });
  return res.apiSuccess(result);
});
// This read-only preview cannot authorize a recovery.
router.post("/backups/:id/diff", async (req, res) => {
  const plan = await restorePreview(req);
  const target = plan.target?.release?.releaseSha || "";
  res.set("Cache-Control", "private, no-store");
  return res.apiSuccess({
    backupId: plan.backupId,
    scope: plan.scope,
    components: plan.components,
    current: plan.current.releaseSha,
    target,
    targetAvailable: /^[a-f0-9]{40}$/.test(target),
    dataAt: plan.dataAt,
    impact: plan.impact,
    host: plan.host,
    capacity: plan.capacity,
    blockers: plan.blockers,
    allowed: plan.allowed
  });
});
router.post("/backups/:id/recover", recentAuth, async (req, res) => {
  const control = require("../services/backupControl");
  if (
    !/^[a-f0-9]{64}$/.test(req.body.digest || "") ||
    !/^[a-f0-9]{40}$/.test(req.body.currentSha || "") ||
    !/^[a-f0-9]{64}$/.test(req.body.previewToken || "")
  )
    throw new AppError(400, "errors.validation");
  const selected = control.explicitSelection(req.body);
  if (selected.partial) require("../services/backupLibrary").grant(req, "backups.download", "backups.restore");
  // Serialize enqueues across processes; never replay an unknown destructive request.
  const result = await require("../services/operationLock").run("recovery-enqueue", async () => {
    const record = { resource: "backup", target: req.params.id };
    const admission = await services.audit.record(
      req,
      { ...record, action: "backup.recovery_requested", metadata: { scope: req.body.scope } },
      { strict: true }
    );
    const job = await control.enqueue(
      req.params.id,
      selected.scope,
      req.body.confirmation,
      req.user._id,
      {
        digest: req.body.digest,
        currentSha: req.body.currentSha,
        token: req.body.previewToken,
        requireBound: true,
        requestKey: req.body.requestKey,
        expiresAt: req.body.expiresAt
      },
      req.body.components ?? null
    );
    await services.audit.record(req, {
      ...record,
      action: "backup.recovery_requested.result",
      metadata: { admissionId: String(admission._id), jobId: job.id, status: job.status }
    });
    return job;
  });
  return res.apiSuccess(result, 202);
});

router.get("/backups/overview", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  return res.apiSuccess(await require("../services/recoveryOverview").overview());
});
router.post("/backups/disaster-recovery/acceptance", recentAuth, async (req, res) =>
  res.apiSuccess(await require("../services/recoveryEvidence").accept(req))
);
router.get("/backups/disaster-recovery/status", async (req, res) =>
  res.apiSuccess(await services.disasterRecovery.status())
);
// Source references prepare a backup only. They cannot manufacture their own
// recovery approval: isolated verification and the ordinary operator-reviewed
// preview/confirmation are required before the host coordinator is queued.
router.post("/backups/source-deploy", recentAuth, async (req, res) => {
  const resolver = require("../services/backupSourceResolver");
  const backup = require("../services/backup");
  const sourceReference = req.body?.sourceReference ? String(req.body.sourceReference) : "";
  const expectedSha256 = req.body?.expectedSha256 ?? null;
  const scope = req.body?.scope === "database" ? "database" : "full";
  if (
    !sourceReference ||
    (expectedSha256 !== null && (typeof expectedSha256 !== "string" || !/^[a-f0-9]{64}$/.test(expectedSha256)))
  )
    throw new AppError(400, "errors.validation");
  let result,
    publishedId = null;
  try {
    result = await resolver.withReferenceLease(backup.BACKUP_ROOT, async sourceLease => {
      let resolved;
      try {
        resolved = await resolver.resolve({
          reference: sourceReference,
          stagingRoot: backup.BACKUP_ROOT,
          expectedSha256,
          assert: sourceLease.assert
        });
      } catch (error) {
        if (error.message === "source_checksum_mismatch")
          throw new AppError(409, "admin.backup_source_archive_unsupported");
        throw error;
      }
      let prepared;
      try {
        // This is a consistency check for the running release, not provenance
        // or CI approval. The coordinator still independently checks the image.
        let source;
        const releaseSha = require("../services/releaseIdentity").current().releaseSha;
        try {
          source = await require("../services/backupGitHubSource").normalize({
            archive: resolved.archive,
            sha256: resolved.sha256,
            expectedGitCommit: releaseSha,
            assert: sourceLease.assert
          });
        } catch (error) {
          if (error instanceof AppError && error.i18nKey !== "errors.validation") throw error;
          throw new AppError(409, "admin.backup_source_archive_unsupported");
        }
        if (source.applicationVersion !== require("../package.json").version)
          throw new AppError(409, "admin.backup_source_archive_unsupported");
        // Capture is fenced by both the reference lease and the backup lease.
        let item;
        try {
          item = await backup.create(
            {
              pruneAfter: false,
              reason: "source-deploy:" + sourceReference,
              sourceArchive: source.archive,
              sourceArchiveSha256: source.sha256,
              // Do not wait on this very request in the shared write-drain gate.
              request: req
            },
            { assert: sourceLease.assert }
          );
        } catch (error) {
          // Releasing the outer lease can itself fail and mask this error.
          // Retain the known ID until all cleanup and releases have completed.
          publishedId = error.publishedBackupId || null;
          throw error;
        }
        if (!item.id) throw new AppError(409, "admin.backup_invalid_upload");
        publishedId = item.id;
        prepared = {
          state: "prepared",
          backupId: item.id,
          scope,
          source: {
            reference: resolved.reference,
            ref: resolved.ref,
            sha256: resolved.sha256,
            releaseSha,
            normalizedSha256: source.sha256
          },
          next: "verify_and_preview"
        };
      } finally {
        await require("node:fs/promises")
          .rm(require("node:path").dirname(resolved.archive), { recursive: true, force: true })
          .catch(() => {});
      }
      sourceLease.assert();
      await services.audit.record(req, {
        action: "backup.source_prepare",
        resource: "backup",
        target: prepared.backupId,
        metadata: { scope, sourceReference }
      });
      sourceLease.assert();
      return prepared;
    });
  } catch (error) {
    if (!publishedId || error.publishedBackupId) throw error;
    const uncertain = new AppError(409, "admin.backup_publish_unconfirmed", { id: publishedId }, { cause: error });
    uncertain.publishedBackupId = publishedId;
    throw uncertain;
  }
  return res.apiSuccess(result, 201);
});
router.post(
  "/backups/disaster-recovery/drill",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 5, scope: "admin-dr-drill" }),
  async (req, res) => {
    const source = req.body?.source === "offsite" ? "offsite" : "local";
    const backupId = req.body?.backupId ? String(req.body.backupId) : "";
    return res.apiSuccess(
      await services.disasterRecovery.drill({
        source,
        backupId,
        actor: req.user._id,
        request: req,
        scheduled: false
      })
    );
  }
);

router.get("/backups/offsite/settings", (req, res) => res.apiSuccess(services.backupOffsite.settings()));
router.put("/backups/offsite/settings", async (req, res) => {
  const result = await services.backupOffsite.update(req.body);
  await services.audit.record(req, { action: "backup.offsite_settings", resource: "backup" });
  res.apiSuccess(result);
});
router.post("/backups/offsite/test", async (req, res) => res.apiSuccess(await services.backupOffsite.test()));
router.get("/backups/offsite/list", async (req, res) => {
  if (req.query.limit === undefined && req.query.cursor === undefined && req.query.q === undefined)
    return res.apiSuccess(await services.backupOffsite.list());
  const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
  const cursor = req.query.cursor;
  if (cursor !== undefined && (typeof cursor !== "string" || !cursor || cursor.length > 8192))
    throw new AppError(400, "errors.validation");
  const controller = new AbortController();
  const onClose = () => controller.abort();
  res.once("close", onClose);
  try {
    const query = req.query.q;
    if (query !== undefined && (typeof query !== "string" || query.length > 64))
      throw new AppError(400, "errors.validation");
    return res.apiSuccess(await services.backupOffsite.page({ limit, cursor, q: query, signal: controller.signal }));
  } finally {
    res.off("close", onClose);
  }
});
router.post("/backups/offsite/prune", recentAuth, async (req, res) => {
  const keep = validation.integer(req.body.keep, { min: 1, max: 365, fallback: null });
  if (!keep) throw new AppError(400, "errors.validation");
  const result = await require("../services/backupRetentionPlan").execute(req, "offsite", keep);
  if (req.body.preview === true) return res.apiSuccess(result);
  await services.audit.record(req, {
    action: "backup.offsite_prune",
    resource: "backup",
    metadata: { keep, removed: result.removed }
  });
  return res.apiSuccess(result);
});
router.post("/backups/offsite/:id/verify", async (req, res) => {
  const result = await services.backupOffsite.verify(req.params.id);
  await services.audit.record(req, {
    action: "backup.offsite_verify",
    resource: "backup",
    target: req.params.id
  });
  return res.apiSuccess(result);
});
router.get("/backups/offsite/trash", async (req, res) =>
  res.apiSuccess(await services.backupOffsite.trashList(req, req.query))
);
router.post("/backups/offsite/trash/purge", recentAuth, async (req, res) => {
  const result = await services.backupOffsite.trashPurgeBatch(req);
  return res.apiSuccess(result, result.taskId ? 202 : 200);
});
router.post("/backups/offsite/trash/:id", recentAuth, async (req, res) =>
  res.apiSuccess(await services.backupOffsite.trashChange(req, req.params.id))
);
router.post("/backups/offsite/trash/:id/restore", recentAuth, async (req, res) =>
  res.apiSuccess(await services.backupOffsite.trashChange(req, req.params.id, true))
);
router.post("/backups/offsite/trash/:id/purge", recentAuth, async (req, res) =>
  res.apiSuccess(await services.backupOffsite.trashPurge(req, req.params.id))
);
router.delete("/backups/offsite/:id", async (req, res) => {
  if (services.backupOffsite.settings().provider === "cloudflare-r2") throw new AppError(409, "errors.validation");
  await services.backupOffsite.remove(req.params.id);
  await services.audit.record(req, {
    action: "backup.offsite_delete",
    resource: "backup",
    target: req.params.id
  });
  return res.apiSuccess(null);
});
router.post("/backups/offsite/:id/import", async (req, res) => {
  const result = await services.backupOffsite.importBackup(req.params.id);
  await services.audit.record(req, { action: "backup.offsite_import", resource: "backup", target: req.params.id });
  res.apiSuccess(result);
});
router.post("/backups/:id/offsite", async (req, res) => {
  const result = await services.systemTasks.run(
    { kind: "backup_offsite", title: "Upload offsite " + req.params.id, actor: req.user._id },
    task => services.backupOffsite.upload(req.params.id, task)
  );
  await services.audit.record(req, { action: "backup.offsite_upload", resource: "backup", target: req.params.id });
  res.apiSuccess(result);
});
router.post("/backups/:id/verify", async (req, res) => {
  const result = await services.systemTasks.run(
    {
      kind: "backup_verify",
      title: "Verify backup " + req.params.id,
      actor: req.user._id,
      metadata: { backupId: req.params.id }
    },
    async task => {
      await task.update({ stage: "backup_verifying" });
      return services.backupVerification.verify(req.params.id);
    }
  );
  await services.audit.record(req, { action: "backup.verify", resource: "backup", target: req.params.id });
  res.apiSuccess(result);
});
router.get("/backups/trash-retention", async (req, res) =>
  res.apiSuccess(await require("../services/backupTrashRetention").preview(req, req.query.kind))
);
router.get("/backups/trash", async (req, res) =>
  res.apiSuccess(await require("../services/backupTrash").list(req, req.query))
);
router.post("/backups/trash/purge", recentAuth, async (req, res) => {
  const result = await require("../services/backupTrash").purgeBatch(req);
  return res.apiSuccess(result, result.taskId ? 202 : 200);
});
router.post("/backups/trash/early-purge", requireAction, async (req, res) => {
  const result = await require("../services/backupTrash").purgeBatch(req, true);
  return res.apiSuccess(result, result.taskId ? 202 : 200);
});
router.post("/backups/trash/:handle/restore", recentAuth, async (req, res) =>
  res.apiSuccess(await require("../services/backupTrash").recover(req, req.params.handle))
);
router.post("/backups/trash/:handle/purge", recentAuth, async (req, res) =>
  res.apiSuccess(await require("../services/backupTrash").purge(req, req.params.handle, req.body?.confirm))
);
router.get("/backups/trash/:handle/early-purge-preview", async (req, res) =>
  res.apiSuccess(await require("../services/backupTrash").previewEarlyPurge(req, req.params.handle))
);
router.post("/backups/trash/:handle/early-purge", requireAction, async (req, res) =>
  res.apiSuccess(
    await require("../services/backupTrash").earlyPurge(
      req,
      req.params.handle,
      req.body?.confirm,
      req.body?.replacement
    )
  )
);
router.get("/backups", async (req, res) => {
  if (req.query.limit === undefined && req.query.cursor === undefined && req.query.page === undefined)
    return res.apiSuccess(await services.backup.list());
  const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
  const cursor = req.query.cursor;
  if (cursor !== undefined && (typeof cursor !== "string" || !/^[0-9T.Z-]{10,64}$/.test(cursor)))
    throw new AppError(400, "errors.validation");
  const offset = tablePresentation.offset(req.query, limit);
  const pattern = tablePresentation.pattern(req.query.q);
  const filters = ["origin", "sha", "since", "until"].some(key => req.query[key] !== undefined) ? req.query : null;
  const result = await services.backup.page({ limit, cursor, offset, pattern, ...(filters && { filters }) });
  if (req.query.trashAvailability === "1")
    result.items = await require("../services/backupTrash").archiveAvailability(req, result.items);
  return res.apiSuccess(result);
});
router.get("/backups/:id/download", recentAuth, downloadLimit, async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const archive = await services.backup.download(req, req.params.id);
  if (!archive) throw new AppError(404, "admin.backup_not_found");
  try {
    if (res.destroyed) return;
    await new Promise((resolve, reject) => {
      const done = error => {
        res.off("close", closed);
        if (error) reject(error);
        else resolve();
      };
      const closed = () => done();
      res.once("close", closed);
      res.download(archive.path, archive.filename, done);
    });
  } finally {
    await archive
      .cleanup()
      .catch(error =>
        services.logger.warn("backup.download_cleanup_failed", { backupId: archive.id, code: error.code })
      );
  }
});
router.delete("/backups/:id", recentAuth, async (req, res) =>
  res.apiSuccess(await require("../services/backupTrash").archive(req, req.params.id))
);
router.get("/backups/:id/inspect", async (req, res) => {
  const result = await services.backup.inspect(req.params.id);
  result.verification = await require("../services/backupControl").verification(req.params.id);
  if (!result.exists) throw new AppError(404, "admin.backup_not_found");
  return res.apiSuccess(result);
});
router.post("/backups/:id/restore", recentAuth, async (req, res) => {
  throw new AppError(409, "admin.backup_use_recovery_workflow");
});
router.post("/backups", async (req, res) => {
  let created = null;
  try {
    const backup = await services.systemTasks.run(
      { kind: "backup", title: "Create system backup", actor: req.user._id },
      async task => {
        await task.update({ stage: "backup_exporting" });
        created = await services.backup.create({ request: req });
        await task.update({ stage: "finalizing" });
        return created;
      }
    );
    await services.audit.record(req, {
      action: "backup.create",
      resource: "backup",
      target: backup?.id || backup?.name || "",
      metadata: { id: backup?.id, createdAt: backup?.createdAt }
    });
    return res.apiSuccess(backup, 201, "admin.backup_completed");
  } catch (error) {
    if (!created?.id || error.publishedBackupId) throw error;
    const uncertain = new AppError(409, "admin.backup_publish_unconfirmed", { id: created.id }, { cause: error });
    uncertain.publishedBackupId = created.id;
    throw uncertain;
  }
});
router.post("/backups/prune", recentAuth, async (req, res) => {
  const keep = validation.integer(req.body.keep, { min: 1, max: 365, fallback: null });
  if (!keep) throw new AppError(400, "errors.validation");
  const result = await require("../services/backupRetentionPlan").execute(req, "local", keep);
  if (req.body.preview === true) return res.apiSuccess(result);
  const { removed, retained, replacement } = result;
  await services.audit.record(req, {
    action: "backup.prune",
    resource: "backup",
    metadata: { keep, removed, retained, replacement }
  });
  return res.apiSuccess({ removed, retained, replacement });
});

const CRON_TASKS = [
  "backup",
  "backup_verify",
  "disaster_recovery_drill",
  "http",
  "tmproxy",
  "backup_cleanup",
  "audit_cleanup",
  "analytics_cleanup",
  "email_cleanup",
  "system_log_cleanup",
  "retention_cleanup"
];
const CLEANUP_TASKS = ["backup_cleanup", "audit_cleanup", "analytics_cleanup", "email_cleanup", "system_log_cleanup"];

function auditCron(job) {
  return {
    name: job.name,
    task: job.task,
    enabled: job.enabled,
    schedule: job.schedule,
    cleanup: job.cleanup
  };
}
const outboundPolicy = require("../services/egress/policy");
const outboundStore = require("../services/egress/store");
async function cronRoute(req, request, previous = "inherit") {
  const next = request?.outbound || "inherit";
  if (previous === next) return;
  if (req.user?.role !== "admin") throw new AppError(403, "errors.forbidden");
  if (
    !["direct", "inherit"].includes(next) &&
    !outboundPolicy.choices(await outboundStore.load()).some(row => row.id === next)
  )
    throw new AppError(400, "egress.invalid");
}
router.get("/cron/outbound", async (req, res) => {
  if (req.user?.role !== "admin") throw new AppError(403, "errors.forbidden");
  return res.apiSuccess(outboundPolicy.choices(await outboundStore.load()));
});
router.get("/cron", async (req, res) => {
  // Unpaged legacy contract is kept for older integrations; current UI uses cursor paging.
  if (
    req.query.limit === undefined &&
    req.query.cursor === undefined &&
    req.query.task === undefined &&
    req.query.overview !== "1" &&
    req.query.page === undefined
  )
    return res.apiSuccess(await CronJob.find({ archivedAt: null }).sort({ name: 1 }).lean());

  const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
  const task = req.query.task ? String(req.query.task) : null;
  if (task && !CRON_TASKS.includes(task)) throw new AppError(400, "errors.validation");
  let after = null;
  if (req.query.cursor !== undefined) {
    try {
      const raw = String(req.query.cursor);
      if (!/^[a-zA-Z0-9_-]{1,512}$/.test(raw)) throw new Error("Invalid cursor");
      after = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
      if (
        !after ||
        typeof after.name !== "string" ||
        !after.name ||
        after.name.length > 120 ||
        typeof after.id !== "string"
      )
        throw new Error("Invalid cursor");
      validation.objectId(after.id);
    } catch (_) {
      throw new AppError(400, "errors.validation");
    }
  }
  const filter = { _trash: { $exists: false }, archivedAt: req.query.archived === "1" ? { $ne: null } : null };
  // Scope counts to the collection before filtering or advancing the cursor.
  const overview = {};
  if (req.query.overview === "1" && !after) {
    const [counts] = await CronJob.aggregate([
      { $match: { ...filter } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          enabled: { $sum: { $cond: ["$enabled", 1, 0] } },
          running: { $sum: { $cond: [{ $eq: ["$lastStatus", "running"] }, 1, 0] } },
          failed: { $sum: { $cond: [{ $eq: ["$lastStatus", "failed"] }, 1, 0] } }
        }
      },
      { $project: { _id: 0 } }
    ]);
    overview.summary = counts || { total: 0, enabled: 0, running: 0, failed: 0 };
  }
  if (req.query.q)
    filter.name = {
      $regex: String(req.query.q)
        .slice(0, 100)
        .replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&"),
      $options: "i"
    };
  if (["true", "false"].includes(req.query.enabled)) filter.enabled = req.query.enabled === "true";
  if (["idle", "running", "success", "failed"].includes(req.query.status)) filter.lastStatus = req.query.status;
  if (task) filter.task = task;
  const offset = tablePresentation.offset(req.query, limit);
  if (offset !== null) {
    const [items, total] = await Promise.all([
      CronJob.find(filter).sort({ name: 1, _id: 1 }).skip(offset).limit(limit).lean(),
      CronJob.countDocuments(filter)
    ]);
    return res.apiSuccess({ items, total, ...overview });
  }
  if (after) filter.$or = [{ name: { $gt: after.name } }, { name: after.name, _id: { $gt: after.id } }];
  const records = await CronJob.find(filter)
    .sort({ name: 1, _id: 1 })
    .limit(limit + 1)
    .lean();
  const items = records.slice(0, limit);
  const last = items[items.length - 1];
  return res.apiSuccess({
    items,
    ...overview,
    nextCursor:
      records.length > limit && last
        ? Buffer.from(JSON.stringify({ name: last.name, id: String(last._id) })).toString("base64url")
        : null
  });
});
router.get("/cron/:id/runs", async (req, res) => {
  validation.objectId(req.params.id);
  const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 25 });
  if (!(await CronJob.exists({ _id: req.params.id }))) throw new AppError(404, "admin.cron_not_found");
  // Preserve legacy history arrays while newer views request a paged cursor.
  if (req.query.paged !== "1" && req.query.cursor === undefined && req.query.page === undefined)
    return res.apiSuccess(await CronRun.find({ job: req.params.id }).sort({ createdAt: -1 }).limit(limit).lean());
  let after = null;
  if (req.query.cursor !== undefined) {
    try {
      const raw = String(req.query.cursor);
      if (!/^[a-zA-Z0-9_-]{1,512}$/.test(raw)) throw new Error("Invalid cursor");
      after = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
      if (!after || typeof after.at !== "string" || typeof after.id !== "string") throw new Error("Invalid cursor");
      validation.objectId(after.id);
      const date = new Date(after.at);
      if (!Number.isFinite(date.valueOf()) || date.toISOString() !== after.at) throw new Error("Invalid cursor");
      after.at = date;
    } catch (_) {
      throw new AppError(400, "errors.validation");
    }
  }
  const filter = { job: req.params.id };
  for (const [key, allowed] of Object.entries({
    status: ["running", "success", "failed", "interrupted"],
    trigger: ["manual", "scheduled"]
  })) {
    const value = req.query[key];
    if (value === undefined || value === "") continue;
    if (!allowed.includes(value)) throw new AppError(400, "errors.validation");
    filter[key] = value;
  }
  const pattern = tablePresentation.pattern(req.query.q);
  if (pattern) filter.$and = [{ $or: [{ status: pattern }, { message: pattern }] }];
  const offset = tablePresentation.offset(req.query, limit);
  if (offset !== null) {
    const [items, total] = await Promise.all([
      CronRun.find(filter).sort({ createdAt: -1, _id: -1 }).skip(offset).limit(limit).lean(),
      CronRun.countDocuments(filter)
    ]);
    return res.apiSuccess({ items, total });
  }
  if (after) filter.$or = [{ createdAt: { $lt: after.at } }, { createdAt: after.at, _id: { $lt: after.id } }];
  const records = await CronRun.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const items = records.slice(0, limit);
  const last = items[items.length - 1];
  return res.apiSuccess({
    items,
    nextCursor:
      records.length > limit && last
        ? Buffer.from(JSON.stringify({ at: new Date(last.createdAt).toISOString(), id: String(last._id) })).toString(
            "base64url"
          )
        : null
  });
});
router.post("/cron/preview", (req, res) => {
  return res.apiSuccess({ times: cronSchedule.preview(req.body.schedule) });
});
router.post("/cron", async (req, res) => {
  const name = validation.text(req.body.name, { min: 1, max: 120 });
  const task = req.body.task || "backup";
  if (!name || !CRON_TASKS.includes(task)) throw new AppError(400, "errors.validation");
  const schedule = cronSchedule.normalizeSchedule(req.body.schedule || { type: "daily", time: "03:00" });
  const request = task === "http" ? cronHttp.normalizeRequest(req.body.request) : undefined;
  if (request) await cronRoute(req, request);
  const cleanup = CLEANUP_TASKS.includes(task)
    ? {
        retentionDays: validation.integer(req.body.cleanup?.retentionDays, {
          min: 1,
          max: 3650,
          fallback: services.retention.days(services.retention.LEGACY_TASK_MAP[task])
        })
      }
    : undefined;
  if (task === "retention_cleanup" && (await CronJob.exists({ task })))
    throw new AppError(409, "errors.duplicate_data");
  const job = new CronJob({
    name,
    task,
    enabled: req.body.enabled !== false,
    schedule,
    request,
    cleanup,
    misfirePolicy: req.body.misfirePolicy || "once"
  });
  job.nextRunAt = job.enabled ? cronSchedule.nextRun(job) : null;
  if (job.enabled && !job.nextRunAt) throw new AppError(400, "errors.validation");
  await job.save();
  if (cleanup && req.body.cleanup) await services.retention.setDaysByTask(task, cleanup.retentionDays);
  require("../services/realtime").emitLocalPermission("cron.read", "cron:changed", { id: String(job._id) });
  await services.audit.record(req, {
    action: "cron.create",
    resource: "cron",
    target: job._id,
    metadata: auditCron(job)
  });
  return res.apiSuccess(job, 201);
});
router.patch("/cron/:id", async (req, res) => {
  validation.objectId(req.params.id);
  const job = await CronJob.findOne({ _id: req.params.id, _trash: { $exists: false } });
  if (!job) throw new AppError(404, "admin.cron_not_found");
  if (job.lastStatus === "running") throw new AppError(409, "errors.validation");
  // Editing a seeded schedule hands timing back to its administrator.
  if (job.recoveryPolicy || ["backup", "disaster_recovery_drill"].includes(job.task)) {
    job.recoveryPolicy = "manual";
    job.recoveryFailures = 0;
  }
  if (req.body.name !== undefined) {
    const name = validation.text(req.body.name, { min: 1, max: 120 });
    if (!name) throw new AppError(400, "errors.validation");
    job.name = name;
  }
  if (req.body.task !== undefined) {
    if (!CRON_TASKS.includes(req.body.task)) throw new AppError(400, "errors.validation");
    if (
      req.body.task === "retention_cleanup" &&
      (await CronJob.exists({ task: "retention_cleanup", _id: { $ne: job._id } }))
    )
      throw new AppError(409, "errors.duplicate_data");
    job.task = req.body.task;
  }
  if (req.body.enabled !== undefined) job.enabled = req.body.enabled === true;
  if (req.body.misfirePolicy !== undefined) {
    if (!["once", "skip"].includes(req.body.misfirePolicy)) throw new AppError(400, "errors.validation");
    job.misfirePolicy = req.body.misfirePolicy;
  }
  if (req.body.archived === false) job.archivedAt = null;
  if (req.body.schedule !== undefined) {
    job.schedule = cronSchedule.normalizeSchedule({ ...job.toObject().schedule, ...req.body.schedule });
  }
  if (job.task === "http") {
    const next = cronHttp.normalizeRequest(req.body.request !== undefined ? req.body.request : job.toObject().request);
    if (req.body.request?.outbound === undefined && job.request?.outbound) next.outbound = job.request.outbound;
    await cronRoute(req, next, job.request?.outbound);
    job.request = next;
  } else {
    job.request = undefined;
  }
  if (CLEANUP_TASKS.includes(job.task)) {
    const currentDays = services.retention.days(services.retention.LEGACY_TASK_MAP[job.task]);
    job.cleanup = {
      retentionDays: validation.integer(req.body.cleanup?.retentionDays, { min: 1, max: 3650, fallback: currentDays })
    };
  } else {
    job.cleanup = undefined;
  }
  job.nextRunAt = job.enabled ? cronSchedule.nextRun(job) : null;
  if (job.enabled && !job.nextRunAt) throw new AppError(400, "errors.validation");
  const values = job.toObject();
  delete values._id;
  delete values.createdAt;
  delete values.updatedAt;
  if (job.task !== "http") delete values.request;
  const changed = await CronJob.findOneAndUpdate(
    { _id: job._id, _trash: { $exists: false }, updatedAt: job.updatedAt, lastStatus: { $ne: "running" } },
    { $set: values, ...(job.task !== "http" ? { $unset: { request: "" } } : {}) },
    { returnDocument: "after", runValidators: true }
  );
  if (!changed) throw new AppError(409, "errors.validation");
  require("../services/realtime").emitLocalPermission("cron.read", "cron:changed", { id: String(job._id) });
  if (job.cleanup?.retentionDays && req.body.cleanup)
    await services.retention.setDaysByTask(job.task, job.cleanup.retentionDays);
  await services.audit.record(req, {
    action: "cron.update",
    resource: "cron",
    target: job._id,
    metadata: auditCron(job)
  });
  return res.apiSuccess(job);
});
router.post("/cron/:id/run", async (req, res) => {
  validation.objectId(req.params.id);
  const job = await CronJob.findOne({ _id: req.params.id, _trash: { $exists: false } });
  if (!job) throw new AppError(404, "admin.cron_not_found");
  if (req.body?.background === true) {
    const audited = await services.audit.record(req, {
      action: "cron.run_requested",
      resource: "cron",
      target: job._id,
      metadata: { name: job.name }
    });
    if (!audited) throw new AppError(503, "errors.audit_unavailable");
    return res.apiSuccess(await services.cron.enqueue(job, { request: req }), 202);
  }
  const result = await services.cron.execute(job, { request: req });
  if (!result) throw new AppError(409, "errors.validation");
  await services.audit.record(req, {
    action: "cron.run",
    resource: "cron",
    target: job._id,
    metadata: { name: job.name, lastStatus: result.lastStatus }
  });
  return res.apiSuccess(result);
});
router.delete("/cron/:id", async (req, res) => {
  validation.objectId(req.params.id);
  const current = await CronJob.findOne({ _id: req.params.id, _trash: { $exists: false } }).lean();
  if (!current) throw new AppError(404, "admin.cron_not_found");
  if (
    current.task === "http" &&
    !current.archivedAt &&
    require("../services/adminPermissions").can(req.user, "trash.write")
  ) {
    await services.trash.discard("core.cron-jobs", { _id: current._id }, req);
    return res.apiSuccess(null);
  }
  const job = await CronJob.findOneAndUpdate(
    { _id: req.params.id, _trash: { $exists: false }, lastStatus: { $ne: "running" } },
    { $set: { enabled: false, nextRunAt: null, archivedAt: new Date() } },
    { returnDocument: "after" }
  );
  if (!job) throw new AppError(409, "errors.validation");
  require("../services/realtime").emitLocalPermission("cron.read", "cron:changed", { id: String(job._id) });
  await services.audit.record(req, {
    action: "cron.delete",
    resource: "cron",
    target: job._id,
    metadata: { name: job.name }
  });
  return res.apiSuccess(null);
});

router.get("/email-templates", (req, res) => {
  return res.apiSuccess(
    Object.fromEntries(
      Object.keys(services.emailTemplates.DEFAULTS).map(kind => [kind, services.emailTemplates.get(kind)])
    )
  );
});
router.put("/email-templates/:kind", recentAuth, async (req, res) => {
  const templates = require("../services/documentTemplates"),
    id = "email:" + req.params.kind;
  if (!Number.isSafeInteger(req.body?.revision)) throw new (require("../services/appError"))(409, "layout.conflict");
  const saved = await templates.mutate(req, id, "save", {
    revision: req.body.revision,
    draft: { ...req.body, mode: req.body.mode || "text", html: req.body.html || { vi: "", en: "" } }
  });
  await templates.mutate(req, id, "publish", { revision: saved.revision });
  return res.apiSuccess(services.emailTemplates.get(req.params.kind));
});
router.post("/email-templates/:kind/preview", (req, res) => {
  const sample = {
    name: "Nguyễn Văn A",
    appName: services.siteSettings.get().appName,
    link:
      req.params.kind === "login_approval"
        ? "https://example.com/login-approvals/0123456789abcdef01234567"
        : req.params.kind === "login_alert"
          ? "https://example.com/profile?tab=security#login-security"
          : "https://example.com/confirm?token=preview",
    expiry: req.params.kind === "login_approval" ? "10 phút" : "30 phút",
    time: new Date().toISOString(),
    message: "Ví dụ lỗi hệ thống",
    ip: "192.0.2.10",
    userAgent: "Chrome · Android (thiết bị ví dụ)",
    code: "123456"
  };
  if (req.params.kind === "critical")
    sample.incident = {
      time: sample.time,
      message: sample.message,
      method: "GET",
      path: "/api/example",
      statusCode: 503,
      requestId: "preview-request",
      error: {
        name: "ExampleError",
        code: "RESOURCE_UNAVAILABLE",
        message: "Example diagnostic message",
        stack: "ExampleError: diagnostic preview at handler (/app/example.js:10:2)"
      }
    };
  const variables = require("../services/documentPreview").emailSample(req.params.kind, sample);
  return res.apiSuccess(services.emailTemplates.render(req.params.kind, variables, req.body));
});
router.get("/system/preflight", async (req, res) => res.apiSuccess(await require("../services/preflight").run()));
router.get("/system/diagnostics", async (req, res) => {
  const report = {
    preflight: await require("../services/preflight").run(),
    health: await services.systemHealth.snapshot(),
    monitor: await require("../services/operationalMonitor").latest()
  };
  res.attachment("app-diagnostics.json").json(services.logger.clean(report));
});
router.get("/system/monitor", async (req, res) =>
  res.apiSuccess({
    settings: require("../services/operationalMonitor").settings(),
    latest: await require("../services/operationalMonitor").latest()
  })
);
router.get("/system/monitor/history", async (req, res) => {
  if (!services.permissionEngine.can(req.user, "system.read")) throw new AppError(403, "errors.forbidden");
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await require("../services/operationalMonitor").history(req.query));
});
router.put("/system/monitor", async (req, res) => {
  const result = await require("../services/operationalMonitor").update(req.body);
  await services.audit.record(req, { action: "operations.settings", resource: "system" });
  res.apiSuccess(result);
});
router.post("/system/monitor/check", async (req, res) =>
  res.apiSuccess(await require("../services/operationalMonitor").check())
);
// Legacy endpoints remain available with their original response shape. They are
// intentionally restricted to system.read; the v2 read model applies domain scope.
router.get("/system/tasks", async (req, res) => {
  if (!services.permissionEngine.can(req.user, "system.read")) throw new AppError(403, "errors.forbidden");
  const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 50 });
  return res.apiSuccess(await services.systemTasks.snapshot(limit));
});

router.get("/system/tasks/summary", async (req, res) =>
  res.apiSuccess(await services.tasks.readModel.summary({ user: req.user }))
);
router.post("/system/tasks/restore-review", recentAuth, async (req, res) =>
  res.apiSuccess(await require("../services/tasks/restoreReview").acknowledge(req))
);
router.post("/system/tasks/restore-resume", recentAuth, async (req, res) =>
  res.apiSuccess(await require("../services/recoveryDispatch").resume(req))
);
router.get("/system/tasks/list", async (req, res) =>
  res.apiSuccess(await services.tasks.readModel.list({ user: req.user, query: req.query }))
);
router.get("/system/tasks/coverage", async (req, res) =>
  res.apiSuccess(await services.tasks.readModel.coverageSummary({ user: req.user }))
);
router.get("/system/tasks/coverage/:id", async (req, res) => {
  if (!services.tasks.access.canCoverage(req.user)) throw new AppError(403, "errors.forbidden");
  const item = services.tasks.coverage.detail(req.params.id);
  if (!item) throw new AppError(404, "errors.not_found");
  return res.apiSuccess(item);
});
router.get("/system/tasks/locks", async (req, res) =>
  res.apiSuccess(await services.tasks.readModel.locksSummary({ user: req.user, query: req.query }))
);
router.get("/system/tasks/analytics", async (req, res) =>
  res.apiSuccess(await services.tasks.readModel.analyticsSummary({ user: req.user, query: req.query }))
);
router.get("/system/tasks/stuck", async (req, res) =>
  res.apiSuccess(await services.tasks.readModel.stuck({ user: req.user, query: req.query }))
);
router.get("/system/tasks/notifications/preview", (req, res) => {
  if (!services.tasks.access.canSettings(req.user)) throw new AppError(403, "errors.forbidden");
  return res.apiSuccess(services.tasks.notifications.preview());
});
router.get("/system/tasks/settings", async (req, res) => {
  if (!services.tasks.access.canSettings(req.user)) throw new AppError(403, "errors.forbidden");
  return res.apiSuccess(await services.tasks.settings.get());
});
router.put("/system/tasks/settings", async (req, res) => {
  if (!services.tasks.access.canSettings(req.user)) throw new AppError(403, "errors.forbidden");
  const result = await services.tasks.settings.update(req.body || {});
  await services.audit.record(req, {
    action: "task_center.settings.update",
    resource: "task-center",
    metadata: result
  });
  return res.apiSuccess(result);
});
router.post("/system/tasks/bulk-actions", async (req, res) => {
  const action = String(req.body?.action || "");
  if (action !== "archive") throw new AppError(409, "errors.validation");
  const result = await services.tasks.actions.archiveMany({ req, ids: req.body?.ids });
  await services.audit.record(req, {
    action: "task_center.bulk_archive",
    resource: "task-center",
    metadata: { count: result.results.length, succeeded: result.succeeded, failed: result.failed }
  });
  return res.apiSuccess(result);
});
router.post(
  "/system/tasks/delete-records",
  recentAuth,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 10, scope: "task-center-delete" }),
  async (req, res) => {
    const { ids, filters, cursor, confirmation } = req.body || {};
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.tasks.actions.deleteMany({ req, ids, filters, cursor, confirmation }));
  }
);
router.get("/system/tasks/history", async (req, res) => {
  if (!services.permissionEngine.can(req.user, "system.read")) throw new AppError(403, "errors.forbidden");
  const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
  const cursor = req.query.cursor ? validation.objectId(req.query.cursor) : null;
  return res.apiSuccess(await services.systemTasks.history({ limit, cursor }));
});
router.get("/system/tasks/:id/events", async (req, res) =>
  res.apiSuccess(await services.tasks.readModel.events({ user: req.user, id: req.params.id, query: req.query }))
);
router.get("/system/tasks/:id/logs", async (req, res) =>
  res.apiSuccess(await services.tasks.readModel.events({ user: req.user, id: req.params.id, query: req.query }))
);
router.get("/system/tasks/:id/steps", async (req, res) =>
  res.apiSuccess(await services.tasks.readModel.steps({ user: req.user, id: req.params.id, query: req.query }))
);
router.get("/system/tasks/:id/relations", async (req, res) =>
  res.apiSuccess(await services.tasks.readModel.relations({ user: req.user, id: req.params.id }))
);
router.get("/system/tasks/:id", async (req, res) =>
  res.apiSuccess(
    await services.tasks.readModel.get({
      user: req.user,
      id: req.params.id,
      nativeProgress: req.query.nativeProgress === "true",
      preview: req.query.preview === "true"
    })
  )
);
router.post("/system/tasks/:id/diagnostics", async (req, res) => {
  const result = await services.tasks.readModel.diagnostics({ user: req.user, id: req.params.id });
  const recorded = await services.audit.record(req, {
    action: "task_center.diagnostics",
    resource: "system-task",
    target: req.params.id,
    metadata: { eventCount: result.events.length, stepCount: result.steps.length, format: "json" }
  });
  if (!recorded) throw new AppError(503, "errors.service_unavailable");
  res.set("Cache-Control", "private, no-store, max-age=0, must-revalidate").set("Expires", "0");
  return res.apiSuccess(result);
});
router.get("/system/tasks/:id/diagnostics.zip", async (req, res) => {
  const result = await services.tasks.readModel.diagnostics({ user: req.user, id: req.params.id });
  const archive = await services.tasks.diagnosticsArchive.build(result);
  const recorded = await services.audit.record(req, {
    action: "task_center.diagnostics",
    resource: "system-task",
    target: req.params.id,
    metadata: {
      eventCount: result.events.length,
      stepCount: result.steps.length,
      format: "zip",
      archiveBytes: archive.length,
      serverRetention: "none"
    }
  });
  if (!recorded) throw new AppError(503, "errors.service_unavailable");
  const safeId =
    String(result.task.id || "task")
      .replace(/[^a-f0-9]/gi, "")
      .slice(0, 24) || "task";
  res.set({
    "Content-Type": "application/zip",
    "Content-Disposition": `attachment; filename="task-diagnostics-${safeId}.zip"`,
    "Content-Length": String(archive.length),
    "Cache-Control": "private, no-store, max-age=0, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
    "X-Content-Type-Options": "nosniff"
  });
  return res.send(archive);
});
const taskNativeRate = require("../middleware/rateLimit")({
  windowMs: 60000,
  max: 8,
  scope: "task-center-native-action"
});
const nativeTaskVerb = req => ["cancel", "retry", "failed_jobs"].includes(req.params.action);
router.post(
  "/system/tasks/:id/actions/:action",
  (req, res, next) => (nativeTaskVerb(req) ? recentAuth(req, res, next) : next()),
  (req, res, next) => (nativeTaskVerb(req) ? taskNativeRate(req, res, next) : next()),
  async (req, res) => {
    const task = await services.tasks.readModel.getVisibleTask({ user: req.user, id: req.params.id });
    const action = await services.tasks.actions.execute({
      req,
      task,
      action: req.params.action
    });
    await services.audit.record(req, {
      action: "task_center.action." + req.params.action,
      resource: "system-task",
      target: req.params.id,
      metadata: { status: action.status }
    });
    return res.apiSuccess(action, action.nativeAction ? 202 : 200);
  }
);
router.delete("/system/tasks/:id", async (req, res) => {
  const permissions = require("../services/adminPermissions");
  if (!permissions.can(req.user, "system.write") || !permissions.can(req.user, "trash.write"))
    throw new AppError(403, "errors.forbidden");
  await services.systemTasks.discardFailed(req, validation.objectId(req.params.id));
  res.apiSuccess(null);
});

router.get(
  "/system/updates/github",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 20, scope: "admin-github-center" }),
  async (req, res) => {
    const { kind = "branches", page = "1" } = req.query;
    if (
      typeof kind !== "string" ||
      !/^(branches|commits|issues|pulls|runs|releases|tags|workflows)$/.test(kind) ||
      typeof page !== "string" ||
      !/^[1-9][0-9]{0,2}$/.test(page) ||
      Number(page) > 100
    )
      throw new AppError(400, "errors.validation");
    return res.apiSuccess(await services.systemUpdates.run("github-center " + kind + " " + page));
  }
);
router.post(
  "/system/updates/github/issues",
  recentAuth,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 5, scope: "admin-github-issue" }),
  async (req, res) => {
    if (!require("../services/adminPermissions").can(req.user, "updates.write"))
      throw new AppError(403, "errors.forbidden");
    const title = validation.text(req.body?.title, { min: 1, max: 120 });
    if (!title || Buffer.byteLength(title) > 240) throw new AppError(400, "errors.validation");
    const recorded = await services.audit.record(req, {
      action: "system.github_issue_requested",
      resource: "system",
      target: "github"
    });
    if (!recorded) throw new AppError(503, "errors.service_unavailable");
    return res.apiSuccess(await services.systemUpdates.run("github-center-issue", JSON.stringify({ title })), 201);
  }
);
router.get("/system/updates", async (req, res) => {
  return res.apiSuccess(await services.systemUpdates.status());
});
router.get(
  "/system/updates/scope/files",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 20, scope: "admin-release-scope" }),
  async (req, res) => {
    if (!require("../services/adminPermissions").can(req.user, "updates.read"))
      throw new AppError(403, "errors.forbidden");
    const { analysis, offset, page, q } = req.query;
    if (typeof analysis !== "string" || !/^[a-f0-9]{64}$/.test(analysis)) throw new AppError(400, "errors.validation");
    res.set("Cache-Control", "no-store");
    if (page !== undefined) {
      const { limit } = require("../services/apiPagination").parse(req.query, { defaultLimit: 50 });
      const start = require("../services/tablePresentation").offset(req.query, limit);
      if (offset !== undefined || (q !== undefined && (typeof q !== "string" || q.length > 100)))
        throw new AppError(400, "errors.validation");
      const encoded = Buffer.from(q?.trim() || "").toString("base64url") || "-";
      return res.apiSuccess(
        await services.systemUpdates.run(
          "production-scope-table " + analysis + " " + start + " " + limit + " " + encoded
        )
      );
    }
    if (
      typeof offset !== "string" ||
      !/^(0|[1-9][0-9]{0,3})$/.test(offset) ||
      Number(offset) >= 5000 ||
      Number(offset) % 40 !== 0
    )
      throw new AppError(400, "errors.validation");
    return res.apiSuccess(await services.systemUpdates.run("production-scope-files " + analysis + " " + offset));
  }
);
router.get(
  "/system/updates/github/config",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 12, scope: "admin-github-config" }),
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.systemUpdates.readSetup());
  }
);
router.get("/system/updates/github/webhooks", async (req, res) =>
  res.apiSuccess(await require("../services/githubWebhook").status())
);
router.post(
  "/system/updates/github/webhooks",
  recentAuth,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 4, scope: "admin-github-webhook-setup" }),
  async (req, res) => {
    const permissions = require("../services/adminPermissions");
    if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
      throw new AppError(403, "errors.forbidden");
    const { secret } = req.body || {};
    if (typeof secret !== "string" || secret.length < 16 || secret.length > 255 || /\s/.test(secret))
      throw new AppError(400, "errors.validation");
    const event = await services.audit.record(req, {
      action: "system.github_webhook_configuration",
      resource: "system",
      target: "github"
    });
    if (!event) throw new AppError(503, "errors.service_unavailable");
    await services.config.set(require("../services/githubWebhook").secretSetting, secret, "string", "", false);
    return res.apiSuccess({ configured: true });
  }
);
router.get(
  "/system/updates/github/run/:id",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 16, scope: "admin-github-run" }),
  async (req, res) => {
    if (!/^[1-9][0-9]{0,14}$/.test(req.params.id)) throw new AppError(400, "errors.validation");
    return res.apiSuccess(await services.systemUpdates.run("github-center-run " + req.params.id));
  }
);
router.get(
  "/system/updates/github/details",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 18, scope: "admin-github-detail" }),
  async (req, res) => {
    const { kind, base, head, number, page = "1", revision = "" } = req.query;
    let input;
    if (kind === "compare") {
      const ref = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,139}$/;
      if (typeof base === "string" && typeof head === "string" && ref.test(base) && ref.test(head))
        input = { kind, base, head };
    } else if (
      kind === "pull" &&
      typeof number === "string" &&
      /^[1-9][0-9]{0,9}$/.test(number) &&
      Number(number) <= 1000000000 &&
      typeof page === "string" &&
      /^[1-9][0-9]{0,2}$/.test(page) &&
      Number(page) <= 150 &&
      typeof revision === "string" &&
      /^(?:[a-f0-9]{40})?$/.test(revision)
    )
      input = { kind, number: Number(number), page: Number(page), revision };
    if (!input) throw new AppError(400, "errors.validation");
    return res.apiSuccess(await services.systemUpdates.run("github-center-detail", JSON.stringify(input)));
  }
);
router.post(
  "/system/updates/github/actions",
  recentAuth,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 8, scope: "admin-github-action" }),
  async (req, res) => {
    if (!require("../services/adminPermissions").can(req.user, "updates.write"))
      throw new AppError(403, "errors.forbidden");
    const { action, branch, base, sha, head, title, number, body, runId, runAttempt, runSha } = req.body || {};
    if (
      ![
        "branch_create",
        "draft_pr",
        "issue_close",
        "issue_reopen",
        "issue_comment",
        "run_rerun_failed",
        "run_cancel"
      ].includes(action)
    )
      throw new AppError(400, "errors.validation");
    const run = action === "run_rerun_failed" || action === "run_cancel";
    if (
      run &&
      (!Number.isSafeInteger(runId) ||
        runId < 1 ||
        !Number.isInteger(runAttempt) ||
        runAttempt < 1 ||
        runAttempt > 9999 ||
        typeof runSha !== "string" ||
        !/^[a-f0-9]{40}$/.test(runSha))
    )
      throw new AppError(400, "errors.validation");
    const input = JSON.stringify(
      run ? { action, runId, runAttempt, runSha } : { action, branch, base, sha, head, title, number, body }
    );
    if (Buffer.byteLength(input) > 8192) throw new AppError(400, "errors.validation");
    const recorded = await services.audit.record(req, {
      action: "system.github_action_requested",
      resource: "system",
      target: "github",
      metadata: { operation: action }
    });
    if (!recorded) throw new AppError(503, "errors.service_unavailable");
    try {
      return res.apiSuccess(await services.systemUpdates.run("github-center-action", input));
    } catch (error) {
      if (run && error.message === "github_workflow_state_changed")
        throw new AppError(409, "github_center.run_changed");
      throw error;
    }
  }
);
router.post(
  "/system/updates/check",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 6, scope: "admin-updates-check" }),
  async (req, res) => {
    if (!require("../services/adminPermissions").can(req.user, "updates.write"))
      throw new AppError(403, "errors.forbidden");
    const data = await services.systemUpdates.check();
    await services.audit.record(req, {
      action: "system.update_check",
      resource: "system",
      target: "updates",
      metadata: {
        updateAvailable: data.updateAvailable === true,
        ahead: data.behind ?? null,
        state: data.release?.state,
        reason: data.release?.reason,
        baselineSha: data.release?.analysis?.baselineSha,
        targetSha: data.release?.remoteSha,
        analysisHash: data.release?.analysis?.analysisHash
      }
    });
    return res.apiSuccess(data);
  }
);
router.get(
  "/system/updates/ci/registry",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 20, scope: "admin-ci-registry" }),
  async (req, res) => {
    if (!require("../services/adminPermissions").can(req.user, "updates.read"))
      throw new AppError(403, "errors.forbidden");
    const { priority = "", page = "1", query = "", limit = "50" } = req.query;
    const pageSize = validation.integer(limit, { min: 1, max: 100 });
    if (
      typeof priority !== "string" ||
      !["", "P0", "P1", "P2"].includes(priority) ||
      typeof page !== "string" ||
      !/^[1-9][0-9]{0,2}$/.test(page) ||
      typeof query !== "string" ||
      query.length > 100 ||
      typeof limit !== "string" ||
      !/^[1-9][0-9]{0,2}$/.test(limit) ||
      pageSize === null
    )
      throw new AppError(400, "errors.validation");
    return res.apiSuccess(require("../services/ciEconomy").registry({ priority, page: Number(page), query, pageSize }));
  }
);
router.get(
  "/system/updates/ci/coordinator",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 6, scope: "admin-ci-coordinator" }),
  async (req, res) => {
    if (!require("../services/adminPermissions").can(req.user, "updates.read"))
      throw new AppError(403, "errors.forbidden");
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await require("../services/ciCoordinator").observed());
  }
);
router.get(
  "/system/updates/ci/cost",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 3, scope: "admin-ci-cost" }),
  async (req, res) => {
    if (!require("../services/adminPermissions").can(req.user, "updates.read"))
      throw new AppError(403, "errors.forbidden");
    const { budget = "0" } = req.query;
    if (typeof budget !== "string" || !/^(0|[1-9][0-9]{0,5})$/.test(budget))
      throw new AppError(400, "errors.validation");
    return res.apiSuccess(await require("../services/ciEconomy").report(Number(budget)));
  }
);
router.get(
  "/system/updates/ci",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 6, scope: "admin-ci-status" }),
  async (req, res) => res.apiSuccess(await services.systemUpdates.ciStatus())
);
router.post(
  "/system/updates/ci",
  require("../middleware/recentAuth"),
  require("../middleware/rateLimit")({ windowMs: 60000, max: 2, scope: "admin-ci-run" }),
  async (req, res) => {
    if (req.body?.confirm !== "FULL_CI") throw new AppError(400, "errors.validation");
    const { retry } = req.body;
    if (
      retry !== undefined &&
      (!Number.isSafeInteger(retry?.runId) ||
        retry.runId < 1 ||
        retry.runId > 999999999999999 ||
        !Number.isInteger(retry.attempt) ||
        retry.attempt < 1 ||
        retry.attempt > 9999)
    )
      throw new AppError(400, "errors.validation");
    const confirmed = await services.audit.record(req, {
      action: "system.full_ci_request_confirmed",
      resource: "system",
      target: releaseIdentity.current().releaseSha || "",
      metadata: { confirmation: "FULL_CI", ...(retry ? { retryRunId: retry.runId, retryAttempt: retry.attempt } : {}) }
    });
    if (!confirmed) throw new AppError(503, "errors.audit_unavailable");
    const result = await services.systemUpdates.ciTrigger({ retry });
    await services.audit.record(req, {
      action: "system.full_ci_requested",
      resource: "system",
      target: result.fullCi?.sha || "",
      metadata: { started: result.started === true, runId: result.fullCi?.runId || null }
    });
    return res.apiSuccess(result, result.started ? 202 : 200);
  }
);
router.get("/system/updates/github-app", async (req, res) => {
  const permissions = require("../services/adminPermissions");
  if (!permissions.can(req.user, "updates.read") || !permissions.can(req.user, "secrets.read"))
    throw new AppError(403, "errors.forbidden");
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await require("../services/githubAppConfig").read());
});
router.get(
  "/system/updates/repositories",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 20, scope: "admin-production-repositories" }),
  async (req, res) => {
    const permissions = require("../services/adminPermissions");
    if (!permissions.can(req.user, "updates.read") || !permissions.can(req.user, "secrets.read"))
      throw new AppError(403, "errors.forbidden");
    const { source = "active", page = "1", repositoryId } = req.query;
    const actor = String(req.user._id);
    if (
      !["active", "draft"].includes(source) ||
      !/^[a-f0-9]{24}$/.test(actor) ||
      typeof page !== "string" ||
      !/^[1-9][0-9]{0,2}$/.test(page) ||
      (repositoryId !== undefined &&
        (page !== "1" || typeof repositoryId !== "string" || !/^[1-9][0-9]{0,15}$/.test(repositoryId)))
    )
      throw new AppError(400, "errors.validation");
    if (
      source === "draft" &&
      (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
    )
      throw new AppError(403, "errors.forbidden");
    const command = ["production-repositories", source, actor, page];
    if (repositoryId) command.push(repositoryId);
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.systemUpdates.run(command.join(" ")));
  }
);
router.get("/system/updates/repository-source", async (req, res) => {
  const permissions = require("../services/adminPermissions");
  if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
    throw new AppError(403, "errors.forbidden");
  const actor = String(req.user._id);
  if (!/^[a-f0-9]{24}$/.test(actor)) throw new AppError(400, "errors.validation");
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.systemUpdates.run("production-source read " + actor));
});
router.post(
  "/system/updates/repository-source",
  recentAuth,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 8, scope: "admin-production-repository-source" }),
  async (req, res) => {
    const permissions = require("../services/adminPermissions");
    if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
      throw new AppError(403, "errors.forbidden");
    const { action, operationId, revision, source, repositoryId, selection } = req.body || {};
    const actor = String(req.user._id);
    if (
      !/^[a-f0-9]{24}$/.test(actor) ||
      !["save", "discard", "verify-current", "prepare-transition", "check-destination", "check-actions"].includes(
        action
      ) ||
      typeof operationId !== "string" ||
      !/^[a-f0-9]{32}$/.test(operationId) ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      revision > 9999999999 ||
      (["prepare-transition", "check-destination", "check-actions"].includes(action) && revision < 1)
    )
      throw new AppError(400, "errors.validation");

    const command =
      action === "verify-current"
        ? ["production-source", action, actor, operationId]
        : ["production-source", action, actor, revision, operationId];
    if (action === "save") {
      if (
        !["active", "draft"].includes(source) ||
        typeof repositoryId !== "string" ||
        !/^[1-9][0-9]{0,15}$/.test(repositoryId) ||
        typeof selection !== "string" ||
        !/^[a-f0-9]{64}$/.test(selection)
      )
        throw new AppError(400, "errors.validation");
      command.push(source, repositoryId, selection);
    }
    const recorded = await services.audit.record(req, {
      action: "system.repository_source_requested",
      resource: "system",
      target: operationId,
      metadata: { operation: action, ...(action === "save" ? { repositoryId } : {}), revision }
    });
    if (!recorded) throw new AppError(503, "errors.service_unavailable");
    const result = await services.systemUpdates.run(command.join(" "));
    await services.audit.record(req, {
      action: "system.repository_source_completed",
      resource: "system",
      target: operationId,
      metadata: {
        operation: action,
        revision: result.revision,
        ...(action === "check-actions" ? { actionsStatus: result.transition?.actions?.status || null } : {})
      }
    });
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(result);
  }
);
router.post(
  "/system/updates/github-app",
  recentAuth,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 6, scope: "admin-github-app" }),
  async (req, res) => {
    const permissions = require("../services/adminPermissions");
    if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
      throw new AppError(403, "errors.forbidden");
    const service = require("../services/githubAppConfig");
    const input = service.validate(req.body);
    const recorded = await services.audit.record(req, {
      action: "system.github_app_requested",
      resource: "system",
      target: input.operationId,
      metadata: { operation: input.action, revision: input.revision }
    });
    if (!recorded) throw new AppError(503, "errors.service_unavailable");
    const result = await service.write(input, String(req.user._id));
    await services.audit.record(req, {
      action: "system.github_app_completed",
      resource: "system",
      target: input.operationId,
      metadata: { operation: input.action, revision: result.revision }
    });
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(result);
  }
);
router.get("/system/updates/profiles", async (req, res) => {
  const permissions = require("../services/adminPermissions");
  if (!permissions.can(req.user, "updates.read") || !permissions.can(req.user, "secrets.read"))
    throw new AppError(403, "errors.forbidden");
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.systemUpdates.run("production-profiles preview"));
});
router.post("/system/updates/profiles", recentAuth, async (req, res) => {
  const permissions = require("../services/adminPermissions");
  if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
    throw new AppError(403, "errors.forbidden");
  if (req.body?.confirm !== "PRODUCTION_PROFILE_CLEANUP") throw new AppError(400, "errors.validation");
  const recorded = await services.audit.record(req, {
    action: "system.production_profiles_cleanup_requested",
    resource: "system",
    target: "public",
    metadata: { scope: "public" }
  });
  if (!recorded) throw new AppError(503, "errors.service_unavailable");
  return res.apiSuccess(await services.systemUpdates.run("production-profiles cleanup"));
});
router.post(
  "/system/updates/setup",
  recentAuth,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 4, scope: "admin-update-setup" }),
  async (req, res) => {
    const permissions = require("../services/adminPermissions");
    if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
      throw new AppError(403, "errors.forbidden");
    const { repository, action, confirm, candidateId, requestId, operationId, restoreRevision, sourceRevision } =
      req.body || {};
    const actor = String(req.user._id);
    const fresh = ["stage", "check", "replace", "restore"].includes(action);
    const dispatch = fresh || action === "retry";
    if (
      typeof repository !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repository) ||
      !["stage", "check", "replace", "restore", "retry", "activate", "cancel"].includes(action) ||
      (!fresh &&
        (typeof candidateId !== "string" || !/^(?:ISMD5|QUANGIT)_PROD_(?:PUBLIC_)?[A-F0-9]{16}_$/.test(candidateId))) ||
      (operationId !== undefined && (typeof operationId !== "string" || !/^[a-f0-9]{32}$/.test(operationId))) ||
      (dispatch && (typeof requestId !== "string" || !/^[a-f0-9]{32}$/.test(requestId))) ||
      (action === "restore" &&
        (!Number.isSafeInteger(restoreRevision) || restoreRevision < 0 || restoreRevision > 9999999999)) ||
      (sourceRevision !== undefined &&
        (!["stage", "restore"].includes(action) ||
          !/^[a-f0-9]{24}$/.test(actor) ||
          !Number.isSafeInteger(sourceRevision) ||
          sourceRevision < 1 ||
          sourceRevision > 9999999999)) ||
      confirm !== "PRODUCTION_SETUP"
    )
      throw new AppError(400, "errors.validation");
    const recorded = await services.audit.record(req, {
      action: "system.production_setup_requested",
      resource: "system",
      target: repository,
      metadata: {
        operation: action,
        candidateId: fresh ? null : candidateId,
        requestId: dispatch ? requestId : null,
        ...(action === "restore" ? { restoreRevision } : {}),
        ...(sourceRevision !== undefined ? { sourceRevision } : {})
      }
    });
    if (!recorded) throw new AppError(503, "errors.service_unavailable");
    const command = ["production-setup", action, repository];
    if (!fresh) command.push(candidateId);
    if (dispatch) command.push(requestId);
    else if (operationId) command.push(operationId);
    if (action === "restore") command.push(restoreRevision);
    if (sourceRevision !== undefined) command.push(actor, sourceRevision);
    const started = Date.now();
    let result;
    try {
      result = await services.systemUpdates.productionAction(command.join(" "));
    } catch (error) {
      await services.audit.record(req, {
        action: "system.production_setup_failed",
        resource: "system",
        target: repository,
        metadata: {
          operation: action,
          candidateId: fresh ? null : candidateId,
          requestId: dispatch ? requestId : null,
          durationMs: Date.now() - started,
          reason: error.vars?.reason || "update_management.reasons.host_operation_failed"
        }
      });
      throw error;
    }
    await services.audit.record(req, {
      action: "system.production_setup_completed",
      resource: "system",
      target: repository,
      metadata: {
        operation: action,
        status: result.setup.status,
        candidateId: result.setup.candidateId,
        runId: result.setup.runId,
        runUrl: result.setup.runId ? "https://github.com/" + repository + "/actions/runs/" + result.setup.runId : null,
        attempt: result.setup.attempt,
        reason: result.setup.setupError?.reason || null,
        durationMs: Date.now() - started
      }
    });
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(result, dispatch && result.setup.status !== "active" ? 202 : 200);
  }
);
router.get("/system/updates/center", async (req, res) => {
  if (!adminPermissions.can(req.user, "updates.read")) throw new AppError(403, "errors.forbidden");
  res.set("Cache-Control", "no-store");
  const data = await require("../services/releaseCenter").snapshot(req.query);
  return res.apiSuccess({
    ...data,
    canAnalyze: req.user.role === "admin" && adminPermissions.can(req.user, "updates.write")
  });
});
for (const action of ["policy", "advice"]) {
  router.post(
    "/system/updates/center/" + action,
    require("../middleware/recentAuth"),
    require("../middleware/rateLimit")({ windowMs: 60000, max: 3, scope: "admin-updates-center-" + action }),
    async (req, res) => {
      if (!adminPermissions.can(req.user, "updates.write")) throw new AppError(403, "errors.forbidden");
      res.set("Cache-Control", "no-store");
      const center = require("../services/releaseCenter");
      return res.apiSuccess(await (action === "policy" ? center.save(req) : center.analyze(req)));
    }
  );
}
router.post(
  "/system/updates/deploy",
  require("../middleware/recentAuth"),
  require("../middleware/rateLimit")({ windowMs: 60000, max: 2, scope: "admin-updates-deploy" }),
  async (req, res) => {
    if (!require("../services/adminPermissions").can(req.user, "updates.write"))
      throw new AppError(403, "errors.forbidden");
    const sha = req.body?.sha;
    if (req.body?.confirm !== "DEPLOY" || typeof sha !== "string" || !/^[a-f0-9]{40}$/.test(sha))
      throw new AppError(400, "errors.validation");
    const recorded = await services.audit.record(req, {
      action: "system.deploy_confirmed",
      resource: "system",
      target: sha,
      metadata: { baselineSha: releaseIdentity.current().releaseSha }
    });
    if (!recorded) throw new AppError(503, "errors.service_unavailable");
    const result = await services.systemUpdates.trigger("deploy", sha);
    await services.audit.record(req, {
      action: "system.deploy_requested",
      resource: "system",
      target: result?.job?.sha || result?.job?.target || sha,
      metadata: {
        admissionId: String(recorded._id),
        baselineSha: recorded.metadata?.baselineSha || "",
        jobId: result?.job?.id || result?.job?.runId || "",
        ...(Number.isSafeInteger(result?.job?.repositoryId) ? { repositoryId: result.job.repositoryId } : {}),
        ...(Number.isSafeInteger(result?.job?.attempt) ? { runAttempt: result.job.attempt } : {}),
        correlationId: /^[a-f0-9]{24}$/.test(result?.job?.correlation || "") ? result.job.correlation : "",
        started: result?.started === true
      }
    });
    return res.apiSuccess(result, result?.started === true ? 202 : 200);
  }
);
router.get(
  "/system/updates/rollback/:commit/check",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 8, scope: "admin-updates-rollback-check" }),
  async (req, res) => {
    if (!adminPermissions.can(req.user, "updates.write")) throw new AppError(403, "errors.forbidden");
    const commit = (req.params.commit || "").toLowerCase();
    if (!/^[a-f0-9]{40}$/.test(commit)) throw new AppError(400, "errors.validation");
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.systemUpdates.checkRollback(commit));
  }
);
router.post(
  "/system/updates/rollback",
  require("../middleware/recentAuth"),
  require("../middleware/rateLimit")({ windowMs: 60000, max: 2, scope: "admin-updates-rollback" }),
  async (req, res) => {
    if (!adminPermissions.can(req.user, "updates.write")) throw new AppError(403, "errors.forbidden");
    const commit = validation.text(req.body?.commit, { min: 40, max: 40 });
    if (!commit || !/^[0-9a-f]{40}$/i.test(commit) || req.body?.confirm !== "ROLLBACK")
      throw new AppError(400, "errors.validation");
    if (
      req.body.baselineSha !== undefined &&
      (!/^[0-9a-f]{40}$/.test(req.body.baselineSha) || req.body.baselineSha !== releaseIdentity.current().releaseSha)
    )
      throw new AppError(409, "update_management.reasons.rollback_context_changed");
    const confirmed = await services.audit.record(req, {
      action: "system.rollback_confirmed",
      resource: "system",
      target: commit.toLowerCase(),
      metadata: { baselineSha: releaseIdentity.current().releaseSha }
    });
    if (!confirmed) throw new AppError(503, "errors.service_unavailable");
    let result;
    try {
      result = await services.systemUpdates.trigger("rollback", commit);
    } catch (error) {
      await services.audit.record(req, {
        action: "system.rollback_blocked",
        resource: "system",
        target: commit.toLowerCase(),
        metadata: { admissionId: String(confirmed._id), reason: error.diagnosticCode || "HOST_OPERATION_FAILED" }
      });
      throw error;
    }
    await services.audit.record(req, {
      action: "system.rollback_requested",
      resource: "system",
      target: commit.toLowerCase(),
      metadata: {
        admissionId: String(confirmed._id),
        baselineSha: confirmed.metadata?.baselineSha || "",
        jobId: result?.job?.id || "",
        started: result?.started === true
      }
    });
    return res.apiSuccess(result, result?.started === true ? 202 : 200);
  }
);

router.get(
  "/system/csp-reports",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 30, scope: "admin-csp-reports" }),
  (req, res) => res.apiSuccess(services.cspReports.snapshot())
);

router.get(
  "/system/capacity",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 30, scope: "admin-capacity" }),
  async (req, res) => {
    const historyHours = validation.integer(req.query.hours, { min: 1, max: 168, fallback: 24 });
    return res.apiSuccess(await services.sloCapacity.snapshot({ historyHours }));
  }
);
router.put(
  "/system/capacity/settings",
  require("../middleware/recentAuth"),
  require("../middleware/rateLimit")({ windowMs: 60000, max: 6, scope: "admin-capacity-settings" }),
  async (req, res) => {
    const before = services.sloCapacity.settings();
    const settings = await services.sloCapacity.updateSettings(req.body || {});
    await services.audit.record(req, {
      action: "system.capacity_settings",
      resource: "system",
      target: "slo-capacity",
      before,
      after: settings
    });
    return res.apiSuccess(settings);
  }
);
router.get(
  "/system/health",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 30, scope: "admin-health" }),
  async (req, res) =>
    res.apiSuccess(
      req.query.refresh === "1" ? await services.systemHealth.refresh() : await services.systemHealth.snapshot()
    )
);
router.get("/system/health/smtp/history", async (req, res) =>
  res.apiSuccess(await require("../services/smtpHealth").history(req.query))
);
router.post("/system/health/smtp/acknowledge", recentAuth, async (req, res) => {
  await require("../services/smtpHealth").acknowledge(req);
  return res.apiSuccess(await services.systemHealth.refresh());
});
router.post(
  "/system/health/smtp",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 3, scope: "admin-health-smtp" }),
  async (req, res) => {
    const data = await services.systemHealth.checkSmtp();
    await services.audit.record(req, {
      action: "system.health.smtp_check",
      resource: "system",
      target: "smtp",
      metadata: { status: data.smtp.status }
    });
    return res.apiSuccess(data);
  }
);

router.get(
  "/system/release-smoke",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 30, scope: "admin-release-smoke" }),
  async (req, res) => res.apiSuccess(await services.releaseSmoke.snapshot())
);
router.post(
  "/system/release-smoke/run",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 2, scope: "admin-release-smoke-all" }),
  async (req, res) => {
    const result = await services.systemTasks.run(
      {
        kind: "release_smoke",
        title: "Release provider smoke matrix",
        actor: req.user._id,
        metadata: services.releaseSmoke.release()
      },
      task =>
        services.releaseSmoke.runRequired({
          actor: req.user._id,
          progress: (progress, message) => task.update(progress, message)
        })
    );
    await services.audit.record(req, {
      action: "system.release_smoke",
      resource: "system",
      target: result.release.releaseSha || result.release.coreVersion,
      metadata: { status: result.status, results: result.results }
    });
    return res.apiSuccess(result);
  }
);
router.post(
  "/system/release-smoke/:provider/run",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 5, scope: "admin-release-smoke-provider" }),
  async (req, res) => {
    const provider = String(req.params.provider || "");
    if (!services.releaseSmoke.PROVIDERS.some(item => item.id === provider && !item.external))
      throw new AppError(400, "errors.validation");
    let result;
    try {
      result = await services.releaseSmoke.run(provider, {
        actor: req.user._id,
        allowInactive: req.body?.allowInactive === true
      });
    } finally {
      await services.audit.record(req, {
        action: "system.release_smoke_provider",
        resource: "provider",
        target: provider
      });
    }
    return res.apiSuccess(result);
  }
);
registerSystemLogRoutes(router);
router.get("/outbox", async (req, res) => {
  const EmailOutbox = require("../models/EmailOutbox");
  // Preserve the legacy array response for callers without paging parameters.
  if (req.query.limit === undefined && req.query.cursor === undefined && req.query.q === undefined) {
    const items = await EmailOutbox.find({ batchParent: null }).sort({ _id: -1 }).limit(100).lean();
    return res.apiSuccess(await require("../services/emailBatches").summaries(items));
  }
  const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
  const cursor = req.query.cursor ? validation.objectId(req.query.cursor) : null;
  const filter = { batchParent: null };
  if (cursor) filter._id = { $lt: cursor };
  const pattern = tablePresentation.pattern(req.query.q);
  if (pattern) {
    const search = req.query.q.trim();
    filter.$or = [{ subject: pattern }, { to: pattern }];
    if (/^[0-9a-f]{24}$/i.test(search)) filter.$or.push({ _id: search });
  }
  const items = await EmailOutbox.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  return res.apiSuccess({
    items: await require("../services/emailBatches").summaries(items.slice(0, limit)),
    nextCursor: items.length > limit ? String(items[limit - 1]._id) : null
  });
});
router.get("/outbox/:id", async (req, res) => {
  validation.objectId(req.params.id);
  return res.apiSuccess(await require("../services/emailOutbox").details(req.params.id));
});
router.post("/outbox/:id/send-now", async (req, res) => {
  validation.objectId(req.params.id);
  const result = await require("../services/emailOutbox").sendNow(req.params.id);
  await services.audit.record(req, {
    action: "email.outbox_send_now",
    resource: "email",
    target: req.params.id,
    metadata: result.delivery
  });
  return res.apiSuccess(result);
});
router.delete("/outbox/:id", async (req, res) => {
  validation.objectId(req.params.id);
  const result = await require("../services/emailOutbox").remove(req.params.id);
  await services.audit.record(req, {
    action: "email.outbox_delete",
    resource: "email",
    target: req.params.id
  });
  return res.apiSuccess(result);
});
router.post("/outbox/:id/:action", async (req, res) => {
  validation.objectId(req.params.id);
  if (!["retry", "cancel"].includes(req.params.action)) throw new AppError(400, "errors.validation");
  const item = await services.audit.operation(
    req,
    { action: "email.outbox_" + req.params.action, resource: "email", target: req.params.id },
    () =>
      require("../services/emailOutbox").act(req.params.id, req.params.action, {
        acknowledgeDuplicateRisk: req.body?.acknowledgeDuplicateRisk === true
      })
  );
  await services.audit.record(req, {
    action: "email.outbox_" + req.params.action,
    resource: "email",
    target: item._id
  });
  res.apiSuccess(item);
});
router.get("/emails", async (req, res) => {
  const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 50 });
  const before = req.query.before ? validation.objectId(req.query.before) : null;
  const filter = before ? { _id: { $lt: before } } : {};
  const pattern = tablePresentation.pattern(req.query.q);
  if (pattern) filter.$or = ["to", "from", "subject", "messageId"].map(field => ({ [field]: pattern }));
  const offset = tablePresentation.offset(req.query, limit);
  if (offset !== null) {
    const [items, total] = await Promise.all([
      EmailLog.find(filter).sort({ _id: -1 }).skip(offset).limit(limit).select("-text -html").lean(),
      EmailLog.countDocuments(filter)
    ]);
    return res.apiSuccess({ items, total });
  }
  const items = await EmailLog.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .select("-text -html")
    .lean();
  return res.apiSuccess({
    items: items.slice(0, limit),
    nextCursor: items.length > limit ? String(items[limit - 1]._id) : null
  });
});
router.get("/emails/:id", async (req, res) => {
  validation.objectId(req.params.id);
  const item = await EmailLog.findById(req.params.id).lean();
  if (!item) throw new AppError(404, "errors.page_not_found");
  return res.apiSuccess(await require("../services/emailContent").resolve(item));
});
router.get("/system/alerts", (req, res) => res.apiSuccess(services.systemAlerts.settings()));
router.put("/system/alerts", async (req, res) => {
  const settings = await services.systemAlerts.update(req.body || {});
  await services.audit.record(req, {
    action: "system-alerts.update",
    resource: "system-alerts",
    metadata: { enabled: settings.enabled, recipient: settings.recipient }
  });
  return res.apiSuccess(settings);
});

router.get("/audit", async (req, res) => {
  const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 25 }),
    filter = {};
  for (const [key, max] of [
    ["action", 120],
    ["resource", 80],
    ["target", 240]
  ]) {
    const value = validation.text(req.query[key], { max });
    if (value) filter[key] = value;
  }
  if (req.query.auditId !== undefined) filter._id = validation.objectId(req.query.auditId);
  if (req.query.journalResource !== undefined) {
    const type = req.query.journalResource;
    const key = validation.text(req.query.journalTarget, { min: 1, max: 160 });
    if (!key || !["config", "user", "document-template"].includes(type)) throw new AppError(400, "errors.validation");
    const grant = type === "config" ? "settings.read" : type === "user" ? "users.read" : "email.read";
    if (!adminPermissions.can(req.user, grant)) throw new AppError(403, "errors.forbidden");
    if (type === "user") validation.objectId(key);
    if (type === "document-template" && !/^email:[a-z0-9_]+$/.test(key)) throw new AppError(400, "errors.validation");
    filter.resource = type;
    if (type === "config") {
      filter.$and = [{ $or: [{ target: key }, { action: "config.group_apply", "metadata.keys": key }] }];
    } else filter.target = key;
  }
  if (req.query.actor) {
    validation.objectId(req.query.actor);
    filter.actor = req.query.actor;
  }
  const requestId = validation.text(req.query.requestId, { max: 160 });
  if (requestId) filter.requestId = requestId;
  for (const [key, operator] of [
    ["from", "$gte"],
    ["to", "$lte"]
  ]) {
    if (!req.query[key]) continue;
    const date = new Date(String(req.query[key]));
    if (!Number.isFinite(date.getTime())) throw new AppError(400, "errors.validation");
    filter.createdAt = { ...filter.createdAt, [operator]: date };
  }
  if (filter.createdAt?.$gte > filter.createdAt?.$lte) throw new AppError(400, "errors.validation");
  const q = validation.text(req.query.q, { max: 120 });
  if (q) {
    const pattern = new RegExp(validation.escapeRegex(q), "i");
    filter.$or = [
      "action",
      "resource",
      "target",
      "requestId",
      "ip",
      "actorSnapshot.name",
      "actorSnapshot.email",
      "actorSnapshot.username"
    ].map(key => ({ [key]: pattern }));
  }
  const summary = req.query.view === "summary";
  const read = () => {
    const query = AuditLog.find(filter).populate("actor", "name email username");
    return summary ? query.select("actor actorSnapshot action resource target requestId createdAt") : query;
  };
  if (req.query.page !== undefined) {
    if (req.query.cursor || req.query.after) throw new AppError(400, "errors.validation");
    const page = validation.integer(req.query.page, { min: 1, max: 100000 });
    if (page === null) throw new AppError(400, "errors.validation");
    const [items, total, recordsTotal] = await Promise.all([
      read()
        .sort({ _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AuditLog.countDocuments(filter),
      Object.keys(filter).length ? AuditLog.countDocuments({}) : null
    ]);
    return res.apiSuccess({
      items: items.map(services.audit.sanitizeEntry),
      total,
      recordsTotal: recordsTotal ?? total
    });
  }
  if (req.query.cursor && req.query.after) throw new AppError(400, "errors.validation");
  const cursor = req.query.after || req.query.cursor;
  if (cursor) {
    if (filter._id) throw new AppError(400, "errors.validation");
    validation.objectId(cursor);
    filter._id = { [req.query.after ? "$gt" : "$lt"]: cursor };
  }
  const items = await read()
    .sort({ _id: req.query.after ? 1 : -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = items.length > limit;
  if (hasMore) items.pop();
  return res.apiSuccess({
    items: items.map(services.audit.sanitizeEntry),
    nextCursor: hasMore ? String(items.at(-1)._id) : null
  });
});
router.get("/audit/overdue", async (req, res) =>
  res.apiSuccess(await require("../services/journalOperations").overdue(req.user))
);
router.get("/audit/alert-policy", async (req, res) => {
  if (!adminPermissions.can(req.user, "system.write")) throw new AppError(403, "errors.forbidden");
  return res.apiSuccess(await require("../services/journalAlerts").read());
});
router.put("/audit/alert-policy", recentAuth, async (req, res) =>
  res.apiSuccess(await require("../services/journalAlerts").save(req, req.body))
);
router.post(
  "/audit/alert-policy/test",
  recentAuth,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 3, scope: "journal-alert-test" }),
  async (req, res) => res.apiSuccess(await require("../services/journalAlerts").test(req, req.body))
);
router.get("/audit/:id", async (req, res) => {
  validation.objectId(req.params.id);
  const item = await AuditLog.findById(req.params.id).populate("actor", "name email username").lean();
  if (!item) throw new AppError(404, "errors.not_found");
  const { evidenceHolds, ...visible } = item;
  const result = services.audit.sanitizeEntry(visible);
  if (result.userAgent) result.deviceLabel = deviceInfo.describe(result.userAgent, result.deviceHints).label;
  const operation = await require("../services/journalOperations").resolve(item, req.user);
  if (
    !operation &&
    result.metadata &&
    [
      "backup.recovery_requested.result",
      "backup.recovery_journal_relinked",
      "system.deploy_requested",
      "system.rollback_requested"
    ].includes(item.action)
  ) {
    for (const key of [
      "jobId",
      "taskId",
      "admissionId",
      "correlationId",
      "baselineSha",
      "status",
      "repositoryId",
      "runAttempt"
    ])
      delete result.metadata[key];
  }
  if (
    item.action === "config.group_apply" &&
    item.metadata?.historyId &&
    typeof req.query.configKey === "string" &&
    item.metadata.keys?.includes(req.query.configKey) &&
    adminPermissions.can(req.user, "settings.read")
  ) {
    const change = await require("../services/configCenter")
      .inspectHistory(req, item.metadata.historyId)
      .catch(error => {
        if (error.status === 404 || error.statusCode === 404) return null;
        throw error;
      });
    const resource = change?.changes.find(row => row.key === req.query.configKey);
    if (resource) {
      result.changes = [{ field: resource.key, before: resource.before, after: resource.after }];
      result.metadata = { ...result.metadata, note: services.logger.clean(change.note) };
    }
  }
  return res.apiSuccess(operation ? { ...result, operation } : result);
});
module.exports = router;
