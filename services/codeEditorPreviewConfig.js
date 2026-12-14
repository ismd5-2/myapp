"use strict";

const { adminOrigin, managedOrigin, zoneName } = require("../ops/code-editor-preview-target.json");

const httpsHost = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
function validOrigin(value) {
  return typeof value === "string" && value.length <= 261 && httpsHost.test(value);
}
function validTarget({ adminOrigin, managedOrigin, zoneName }) {
  return (
    validOrigin(adminOrigin) &&
    validOrigin(managedOrigin) &&
    adminOrigin === "https://" + zoneName &&
    managedOrigin.endsWith("." + zoneName)
  );
}

function automatic(env = process.env) {
  const explicit = env.CODE_EDITOR_PREVIEW_ORIGIN;
  return (
    validTarget({ adminOrigin, managedOrigin, zoneName }) &&
    env.NODE_ENV === "production" &&
    env.STAGING_SANDBOX !== "true" &&
    String(env.APP_URL || "").replace(/\/$/, "") === adminOrigin &&
    (!explicit || explicit === managedOrigin)
  );
}

function origin(env = process.env) {
  const value = env.CODE_EDITOR_PREVIEW_ORIGIN || (automatic(env) ? managedOrigin : "");
  return validOrigin(value) ? value : "";
}

module.exports = { validTarget, automatic, origin, managedOrigin, zoneName };
