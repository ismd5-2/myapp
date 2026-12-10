/**
 * Chặn mọi request không phải admin.
 *
 * Luôn đặt SAU middleware/auth (hoặc pageAuth) vì nó dựa vào `req.user` đã được nạp.
 * Trả về 403 thay vì 404 để log kiểm toán phân biệt được "không có quyền" và "không tồn tại".
 */
const permissions = require("../services/adminPermissions");
const AppError = require("../services/appError");
module.exports = async (req, res, next) => {
  try {
    const grant = permissions.forRequest(req);
    if (!(grant ? permissions.can(req.user, grant) : permissions.any(req.user))) {
      if (
        ["GET", "HEAD"].includes(req.method) &&
        !/^\/api(?:\/|$)/.test((req.originalUrl || req.path).split("?")[0]) &&
        req.get("X-Requested-Page") !== "ajax" &&
        req.accepts("html")
      )
        return next(new AppError(403, "errors.forbidden"));
      return res.apiError(403, "errors.forbidden");
    }
    const api = /^\/api(?:\/|$)/.test((req.originalUrl || req.path).split("?")[0]);
    // HTML serves the entry verification card; all Admin APIs enforce the same gate.
    if (api && !(await require("../services/adminDeviceTrust").authorize(req, res)))
      throw new AppError(403, "admin_device.required");
    res.locals.adminErrorDetails = true;
    require("../services/adminEditorPolicy").run(req.user, next);
  } catch (error) {
    next(error);
  }
};
