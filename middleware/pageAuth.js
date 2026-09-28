/**
 * Bảo vệ các TRANG (SSR) yêu cầu đăng nhập — khác middleware/auth.js vốn dành cho API.
 *
 * Chưa đăng nhập thì:
 *   - Request AJAX (header X-Requested-Page: ajax) -> trả JSON 401 kèm `data.redirect`
 *     để frontend tự chuyển hướng mà không phá layout đang hiển thị.
 *   - Request thường -> redirect 302 tới trang đăng nhập.
 *
 * Trong cả hai trường hợp, URL hiện tại được đính kèm dạng ?redirect=... (đã encode)
 * để người dùng quay lại đúng trang sau khi đăng nhập. Giá trị này được kiểm tra lại
 * ở routers/pages.js (chỉ chấp nhận đường dẫn nội bộ) nhằm chống open redirect.
 */
module.exports = (req, res, next) => {
  if (req.user) return next();

  const redirect = encodeURIComponent(req.originalUrl || "/");
  const loginUrl = `/auth/login?redirect=${redirect}`;

  if (req.get("X-Requested-Page") === "ajax") {
    return res.status(401).json({
      status: false,
      code: 401,
      message: req.t("errors.unauthorized"),
      data: { redirect: loginUrl }
    });
  }

  return res.redirect(loginUrl);
};
