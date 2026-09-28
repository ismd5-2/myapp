/**
 * Ép chạy trình cài đặt lần đầu: khi hệ thống chưa có user nào, mọi request
 * đều bị chuyển về /setup (API trả 503) trừ chính các endpoint cài đặt và health check.
 */
const setup = require("../services/setup");

module.exports = async (req, res, next) => {
  try {
    if (
      req.path === "/setup" ||
      req.path === "/api/setup" ||
      req.path.startsWith("/api/system") ||
      !(await setup.isRequired())
    )
      return next();

    if (req.path.startsWith("/api/")) {
      return res.apiError(503, "setup.required");
    }
    return res.redirect(302, "/setup");
  } catch (error) {
    next(error);
  }
};
