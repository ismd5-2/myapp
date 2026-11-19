"use strict";
const { getCookie } = require("../middleware/analyticsIds");

const COOKIE_NAME = "qit_cookie_consent";
const ANALYTICS_VALUE = "v1_analytics";
const NECESSARY_VALUE = "v1_necessary";

function analyticsAllowed(req) {
  return (req.cookies?.[COOKIE_NAME] || getCookie(req, COOKIE_NAME)) === ANALYTICS_VALUE;
}

function clearAnalyticsCookies(req, res) {
  if (analyticsAllowed(req)) return;
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/"
  };
  for (const name of ["visitor_id", "session_id"]) {
    if (req.cookies?.[name] || getCookie(req, name)) res.clearCookie(name, options);
  }
}

module.exports = { COOKIE_NAME, ANALYTICS_VALUE, NECESSARY_VALUE, analyticsAllowed, clearAnalyticsCookies };
