/**
 * Chặn mọi request không phải admin.
 *
 * Luôn đặt SAU middleware/auth (hoặc pageAuth) vì nó dựa vào `req.user` đã được nạp.
 * Trả về 403 thay vì 404 để log kiểm toán phân biệt được "không có quyền" và "không tồn tại".
 */
module.exports = (req, res, next) => {
  if (!req.user || req.user.role !== "admin") {
    return res.apiError(403, "errors.forbidden");
  }
  next();
};
