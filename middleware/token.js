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
