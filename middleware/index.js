const auth = require("./auth");
const admin = require("./admin");
const analytics = require("./analytics");
const optionalAuth = require("./optionalAuth");
const pageAuth = require("./pageAuth");
const response = require("./response");
const errorHandler = require("./errorHandler");
const apiKeyAuth = require("./apiKeyAuth");
const i18n = require("./i18n");
const csrf = require("./csrf");
const requestContext = require("./requestContext");
const securityHeaders = require("./securityHeaders");
const maintenance = require("./maintenance");
const sensitivePaths = require("./sensitivePaths");

/**
 * Đăng ký các middleware dùng chung cho phần động của ứng dụng.
 * Lưu ý: requestContext và securityHeaders được đăng ký sớm hơn trong app.js
 * (trước express.static) nên KHÔNG lặp lại ở đây.
 */
function setup(app) {
  // Cookie/i18n/response are installed before body parsing in app.js.
  app.use(csrf);
  app.use(optionalAuth);
  app.use(maintenance);
  app.use(analytics);
}

function errors(app) {
  app.use(errorHandler);
}

module.exports = setup;
module.exports.auth = auth;
module.exports.admin = admin;
module.exports.analytics = analytics;
module.exports.optionalAuth = optionalAuth;
module.exports.pageAuth = pageAuth;
module.exports.response = response;
module.exports.errorHandler = errorHandler;
module.exports.errors = errors;
module.exports.apiKeyAuth = apiKeyAuth;
module.exports.i18n = i18n;
module.exports.csrf = csrf;
module.exports.requestContext = requestContext;

module.exports.securityHeaders = securityHeaders;
module.exports.maintenance = maintenance;
module.exports.sensitivePaths = sensitivePaths;
