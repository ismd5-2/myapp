"use strict";
const { AsyncLocalStorage } = require("node:async_hooks");
const express = require("express");
const auth = require("../../middleware/auth");
const Addon = require("../../models/Addon");
const AppError = require("../appError");
/** Authenticate before allocating a configurable JSON body. Raw File Manager uploads stay streams. */
module.exports = (req, res, next) => {
  const match = /^\/api\/addons\/([a-z][a-z0-9-]{2,49})(?:\/|$)/.exec(req.path);
  if (!match || !req.is("application/json")) return next();
  auth(req, res, error => {
    if (error) return next(error);
    (async () => {
      const doc = await Addon.findById(match[1]).lean();
      if (!doc || !require("./manager").allowed(doc, req.user)) throw new AppError(404, "addons.not_found");
      await require("../commerceAccess").enforce(doc._id, req.user);
      const limits = require("./limits");
      await limits.init();
      limits.withSnapshot(req.user, () => {
        const bytes = require("./governance").budget(doc.manifest, req.user).bodyBytes;
        express.json({
          limit: bytes || Infinity,
          verify: (request, _response, buffer) => {
            request.addonBodyBytes = buffer.length;
          }
        })(req, res, AsyncLocalStorage.bind(next));
      });
    })().catch(next);
  });
};
