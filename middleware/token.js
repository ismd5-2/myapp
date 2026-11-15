/**
 * Trích xuất JWT của phiên đăng nhập từ request.
 * Ưu tiên cookie phiên (trình duyệt), sau đó tới header `Authorization: Bearer ...` (API client).
 *
 * Tên cookie dùng tiền tố `__Host-`: trình duyệt chỉ chấp nhận cookie này khi
 *   - được set với `Secure`,
 *   - KHÔNG có thuộc tính `Domain`,
 *   - `Path=/`.
 * Nhờ vậy một subdomain bị chiếm (hoặc một trang chèn `<img>` từ host khác) không thể
 * ghi đè cookie phiên của mình — chặn kỹ thuật "cookie tossing".
 *
 * Trong giai đoạn chuyển đổi, phiên cũ vẫn đọc được qua tên legacy cho tới khi hết
 * hạn/đăng xuất. Cookie __Host- được phát hành ở lần đăng nhập mới; không tự
 * chuyển đổi cookie trên mọi request để tránh làm thay đổi thời hạn remember-me.
 */
const SESSION_COOKIE = "__Host-auth_token";
const LEGACY_SESSION_COOKIE = "auth_token";

/** Tên cookie phiên hiện hành. */
function sessionCookieName() {
  return SESSION_COOKIE;
}

/**
 * Cookie phiên đọc được từ request, đã tính cả tên cũ.
 * Trả về `{ name, value }` để nơi gọi biết phải xoá cookie nào.
 */
function readSessionCookie(cookies = {}) {
  if (cookies?.[SESSION_COOKIE]) return { name: SESSION_COOKIE, value: cookies[SESSION_COOKIE] };
  if (cookies?.[LEGACY_SESSION_COOKIE]) return { name: LEGACY_SESSION_COOKIE, value: cookies[LEGACY_SESSION_COOKIE] };
  return null;
}

function getAuthToken(req) {
  const cookie = readSessionCookie(req.cookies);
  if (cookie) return cookie.value;

  const authHeader = req.headers.authorization;

  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }

  return null;
}

module.exports = {
  getAuthToken,
  readSessionCookie,
  sessionCookieName,
  SESSION_COOKIE,
  LEGACY_SESSION_COOKIE
};
