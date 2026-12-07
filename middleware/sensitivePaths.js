"use strict";

const { isProbePath } = require("../services/trafficClassification");
const urlBlocklist = require("../services/urlBlocklist");
const defense = require("../services/securityDefense");

module.exports = async (req, res, next) => {
  if (!isProbePath(req.path)) return next();
  urlBlocklist.observeSensitive(req.headers?.host, req.url, "sensitive_probe");
  req.log?.warn?.("security.sensitive_path_probe", { path: req.path, ip: req.ip });
  await defense.observeSensitivePath(req);
  return defense.enforceQuarantine(req, res, () => {
    res.set("Cache-Control", "no-store");
    return res.status(404).type("text/plain").send("Not Found");
  });
};
