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

module.exports = app => {
  // ================================
  // API
  // ================================

  const addons = require("./addons");
  const qrStudio = require("./qrStudio");
  const fileManager = require("./files");
  const internetTools = require("./internetTools");
  app.use("/api/admin/addons", addons.administration);
  app.use("/api/addons/qr-studio", qrStudio.api);
  app.use("/api/addons/file-manager/files", fileManager);
  app.use("/api/addons/internet-tools", internetTools);
  app.use("/api/addons", addons.api);
  app.use("/addons", addons.pages);
  app.use("/share/qr", qrStudio.publicPages);
  app.use("/share/files", fileManager.publicPages);
  app.use("/share", addons.publicPages);

  app.use("/api/auth", authRoutes);

  app.use("/api/admin/layout", require("./siteLayout"));
  app.use("/api/admin", adminRoutes);

  app.use("/api/admin/analytics", analyticsRoutes);

  app.use("/api/admin/configs", configRoutes);

  app.use("/api/system", systemRoutes);

  app.use("/api/fragments", fragmentRoutes);

  app.use("/api/notifications", notificationRoutes);
  app.use("/api/integrations", integrationRoutes);

  // ================================
  // WEBSITE PAGES
  // ================================

  app.use("/", pageRoutes);
};
// Registered before session, setup and maintenance guards, like static assets.
module.exports.public = app => app.use(require("./pwa"));
