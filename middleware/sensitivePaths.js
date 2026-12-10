"use strict";

const { isProbePath } = require("../services/trafficClassification");
const urlBlocklist = require("../services/urlBlocklist");
const defense = require("../services/securityDefense");
const logger = require("../services/logger");
let lastWarningAt = 0;

module.exports = async (req, res, next) => {
  if (!isProbePath(req.path)) return next();
  urlBlocklist.observeSensitive(req.headers?.host, req.url, "sensitive_probe");
  const now = Date.now();
  if (now - lastWarningAt >= 60000) {
    lastWarningAt = now;
    logger.warn("security.sensitive_path_probe");
  }
  if (await defense.observeSensitivePath(req)) {
    res.set("Cache-Control", "no-store");
    return res.status(403).type("text/plain").send("Forbidden");
  }
  return defense.enforceQuarantine(req, res, () => {
    res.set("Cache-Control", "no-store");
    return res.status(404).type("text/plain").send("Not Found");
  });
};
