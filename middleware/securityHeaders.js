/**
 * Gắn các HTTP header bảo mật cho mọi response (kể cả file tĩnh, vì middleware này
 * được đăng ký trước express.static trong app.js). HSTS chỉ bật ở môi trường production.
 */
module.exports = (req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin"
  });
  if (process.env.NODE_ENV === "production") {
    res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
};
