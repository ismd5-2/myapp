"use strict";

const { adminOrigin, managedOrigin, zoneName } = require("../ops/code-editor-preview-target.json");

function automatic(env = process.env) {
  const explicit = env.CODE_EDITOR_PREVIEW_ORIGIN;
  return (
    env.NODE_ENV === "production" &&
    env.STAGING_SANDBOX !== "true" &&
    String(env.APP_URL || "").replace(/\/$/, "") === adminOrigin &&
    (!explicit || explicit === managedOrigin)
  );
}

function origin(env = process.env) {
  const value = env.CODE_EDITOR_PREVIEW_ORIGIN || (automatic(env) ? managedOrigin : "");
  return /^https:\/\/[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}$/.test(value) ? value : "";
}

module.exports = { automatic, origin, managedOrigin, zoneName };
