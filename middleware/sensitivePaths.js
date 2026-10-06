"use strict";

const { isProbePath } = require("../services/trafficClassification");

module.exports = (req, res, next) => {
  if (!isProbePath(req.path)) return next();
  req.log?.warn?.("security.sensitive_path_probe", { path: req.path, ip: req.ip });
  res.set("Cache-Control", "no-store");
  return res.status(404).type("text/plain").send("Not Found");
};
