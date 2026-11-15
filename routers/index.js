/**
 * Bảng định tuyến trung tâm: gắn toàn bộ router API và router trang vào app.
 */
const authRoutes = require("./auth");
const adminRoutes = require("./admin");
const analyticsRoutes = require("./analytics");
const configRoutes = require("./config");
const pageRoutes = require("./pages");
const systemRoutes = require("./system");
const fragmentRoutes = require("./fragments");
const notificationRoutes = require("./notifications");
const integrationRoutes = require("./integrations");
const searchRoutes = require("./search");

module.exports = app => {
  // Collect real mounted first-party routers for the API catalogue.
  const monitor = require("../services/apiMonitor");
  const originalUse = app.use;
  app.use = function (path, ...handlers) {
    monitor.addMount(path, handlers);
    return originalUse.call(this, path, ...handlers);
  };
  // ================================
  // API
  // ================================

  const addons = require("./addons");
  app.use("/api/addons", addons.assets);
  app.use(require("../services/addons/native").middleware);
  app.use("/api/admin/addons", addons.administration);
  app.use("/api/addons", addons.api);
  app.use("/addons", addons.pages);

  const affiliate = require("./affiliate");
  app.use(affiliate.links);
  app.use("/api/affiliate", affiliate.api);
  app.use("/api/admin/affiliate", affiliate.admin);
  const commerce = require("./commerce");
  app.use("/api/shop", commerce.api);
  app.use("/api/admin/commerce", commerce.admin);
  const deposits = require("./walletDeposits");
  app.use("/api/wallet/deposits", deposits.api);
  app.use("/api/admin/deposits", deposits.admin);
  app.use("/api/wallet", require("./wallet").api);
  app.use("/api/admin/wallets", require("./wallet").admin);
  app.use("/api/auth/native", require("./nativeAuth"));
  app.use("/api/auth", authRoutes);
  app.use("/api/core", require("./coreApi"));
  app.use("/api/bff/v1", require("./api4Bff"));

  app.use("/api/admin/languages", require("./languages"));
  app.use("/api/admin/layout", require("./siteLayout"));
  app.use("/api/admin/code-editor", require("./codeEditor"));
  app.use("/api/admin/vps", require("./vpsFleet"));
  app.use("/api/admin/seo", require("./seoAdmin"));
  app.use("/api/admin/error-pages", require("./errorPages"));
  app.use("/api/admin/document-templates", require("./documentTemplates"));
  app.use("/api/admin/operation-inspector", require("./operationInspector"));
  app.use("/api/admin/repair-dispatch", require("./repairDispatch"));
  app.use("/api/admin/management", require("./management"));
  app.use("/api/admin/site-assets", require("./siteAssets"));
  app.use("/api/admin/core/webhooks", require("./webhooks"));
  app.use("/api/admin/core", require("./coreAdmin"));
  app.use("/api/admin/security-defense", require("./securityDefense"));
  app.use("/api/admin/android-devices", require("./androidDevices"));
  app.use("/api/admin/android-automation", require("./androidAutomation"));
  app.use("/api/android-automation/hooks", require("./androidAutomationHooks"));
  app.use("/api/admin", adminRoutes);

  app.use("/api/admin/analytics", analyticsRoutes);

  app.use("/api/admin/configs", configRoutes);

  app.use("/api/system", systemRoutes);

  app.use("/api/fragments", fragmentRoutes);

  app.use("/api/notifications", notificationRoutes);
  app.use("/api/integrations", integrationRoutes);
  app.use("/api/search", searchRoutes);

  // ================================
  // WEBSITE PAGES
  // ================================

  app.use("/", pageRoutes);
  app.use = originalUse;
  monitor.finalize();
};
// Registered before session, setup and maintenance guards, like static assets.
module.exports.public = app => {
  app.use(require("./seo"));
  app.use("/api/system/ci-progress", require("./ciProgress"));
  // Public app bootstrap contract, registered ahead of maintenance/setup guards.
  app.get("/api/system/native-status", require("../middleware/csrf"), (req, res) => {
    res.set("Cache-Control", "no-store");
    res.apiSuccess({
      maintenance: require("../services/maintenancePolicy").enabled(),
      siteName: require("../services/siteSettings").get().appName
    });
  });
  app.use(require("./pwa"));
  app.use("/api/security/csp-report", require("./securityReports"));
};
