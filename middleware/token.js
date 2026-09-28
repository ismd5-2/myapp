/**
 * Trích xuất JWT của phiên đăng nhập từ request.
 * Ưu tiên cookie `auth_token` (trình duyệt), sau đó tới header `Authorization: Bearer ...` (API client).
 */
function getAuthToken(req) {
  if (req.cookies?.auth_token) {
    return req.cookies.auth_token;
  }

  const authHeader = req.headers.authorization;

  if (
    authHeader &&
    authHeader.startsWith("Bearer ")
  ) {
    return authHeader.slice(7).trim();
  }

  return null;
}

module.exports = {
  getAuthToken
};
