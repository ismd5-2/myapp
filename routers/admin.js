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
const CronJob = require("../models/CronJob");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const services = require("../services");
const validation = require("../services/validation");
const mobileApp = require("../services/mobileApp");
const AppError = require("../services/appError");
const recentAuth = require("../middleware/recentAuth");
const tablePresentation = require("../services/tablePresentation");
const adminPermissions = require("../services/adminPermissions");
const registerSystemLogRoutes = require("./adminSystemLogs");
const registerUsersRoutes = require("./adminUsers");
const registerBackupsRoutes = require("./adminBackups");
const registerCronRoutes = require("./adminCron");
const registerTasksRoutes = require("./adminTasks");
const registerUpdatesRoutes = require("./adminUpdates");
const registerEmailRoutes = require("./adminEmail");
const registerAuditRoutes = require("./adminAudit");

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

registerUsersRoutes(router);
registerBackupsRoutes(router);
registerCronRoutes(router);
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
registerTasksRoutes(router);
registerUpdatesRoutes(router);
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
registerEmailRoutes(router);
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

registerAuditRoutes(router);
module.exports = router;
