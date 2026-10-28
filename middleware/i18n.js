/**
 * Gắn ngôn ngữ hiện tại (req.lang) và hàm dịch (req.t) vào mỗi request.
 */
const i18n = require("../services/i18n");

module.exports = (req, res, next) => {
  const lang = i18n.detect(req);
  req.lang = lang;
  req.t = i18n.translator(lang);
  res.locals.languages = i18n.languages().map(({ code, name }) => ({ code, name }));
  res.locals.lang = lang;
  res.locals.t = req.t;
  next();
};
