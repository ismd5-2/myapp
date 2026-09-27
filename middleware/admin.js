module.exports = (
  req,
  res,
  next
) => {

  if (
    !req.user ||
    req.user.role !== "admin"
  ) {

    return res.apiError(
      403,
      "errors.forbidden"
    );
  }

  next();
};