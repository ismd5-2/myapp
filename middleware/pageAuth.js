module.exports = (
  req,
  res,
  next
) => {

  if (req.user) {
    return next();
  }


  // ========================================
  // AJAX REQUEST
  // ========================================

  const isAjax =
    req.get(
      "X-Requested-Page"
    ) === "ajax";


  if (isAjax) {

    const redirect =
      encodeURIComponent(
        req.originalUrl || "/"
      );


    return res
      .status(401)
      .json({
        status: false,
        code: 401,
        message: req.t("errors.unauthorized"),
        data: {
          redirect:
            `/auth/login?redirect=${redirect}`
        }
      });

  }


  // ========================================
  // NORMAL SSR REQUEST
  // ========================================

  const redirect =
    encodeURIComponent(
      req.originalUrl || "/"
    );


  return res.redirect(
    `/auth/login?redirect=${redirect}`
  );

};