/**
 * Chặn mọi request không phải admin.
 *
 * Luôn đặt SAU middleware/auth (hoặc pageAuth) vì nó dựa vào `req.user` đã được nạp.
 * Trả về 403 thay vì 404 để log kiểm toán phân biệt được "không có quyền" và "không tồn tại".
 */
const permissions = require("../services/adminPermissions");
module.exports = (req, res, next) => {
  const grant = permissions.forRequest(req);
  if (!(grant ? permissions.can(req.user, grant) : permissions.any(req.user))) {
    return res.apiError(403, "errors.forbidden");
  }
  next();
};
