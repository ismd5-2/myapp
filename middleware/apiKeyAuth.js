const authService = require("../services/auth");

module.exports = async (req, res, next) => {
  try {
    const rawKey =
      req.get("X-Tool-Key") ||
      req.get("X-API-Key") ||
      req.body?.api_key ||
      req.query?.api_key;

    if (!rawKey) {
      return res.apiError(401, "api_key.required");
    }

    const user = await authService.authenticateApiKey(rawKey);

    if (!user) {
      return res.apiError(401, "api_key.invalid");
    }

    req.user = user;
    res.locals.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
};
