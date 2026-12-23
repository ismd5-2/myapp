/**
 * Chế độ bảo trì: chặn truy cập khi cấu hình `maintenance` được bật.
 * Admin (hoặc người đi qua "admin lane" - xem services/maintenancePolicy.js) vẫn vào được
 * để đăng nhập và tắt bảo trì. Health check luôn được bỏ qua.
 */
const policy = require("../services/maintenancePolicy");

module.exports = (req, res, next) => {
  if (!policy.enabled()) return next();

  if (policy.adminEntryRequested(req)) policy.openAdminLane(res);
  if (policy.bypass(req)) return next();

  const updating = require("../services/productionUpdate").active();
  res.set("Cache-Control", "private, no-store");
  if (updating) res.set("X-Production-Update", "1");
  res.set("Retry-After", updating ? "20" : String(policy.retryAfter()));
  const wantsPage =
    req.method === "GET" &&
    (!updating || !req.path.startsWith("/api/")) &&
    (req.accepts(["html", "json"]) === "html" || req.get("X-Requested-Page") === "ajax");

  if (wantsPage) {
    const { commonData, renderPageFull } = require("../services/view");
    const data = commonData(req, { title: req.t("maintenance.title") });
    return Promise.resolve(renderPageFull("maintenance", data))
      .then(html => res.status(503).send(html))
      .catch(next);
  }

  return res.apiError(503, "maintenance.message");
};
