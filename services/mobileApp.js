"use strict";
/**
 * Android TWA binding and network-first PWA policy.
 * Web content is released by the existing website deploy pipeline; this module
 * deliberately NEVER downloads or executes Android/native code.
 */
const config = require("./config");
const AppError = require("./appError");
const releaseIdentity = require("./releaseIdentity");

const PACKAGE_NAME = "pro.quangit.app";
const KEY = "mobile_android_twa";
const FINGERPRINT = /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;

function normalize(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AppError(400, "errors.validation");
  // The package name is immutable: changing it requires a newly signed app.
  if (input.packageName !== undefined && input.packageName !== PACKAGE_NAME)
    throw new AppError(400, "errors.validation");
  if (input.applyMode !== undefined && input.applyMode !== "on-launch") throw new AppError(400, "errors.validation");
  if (input.checkMode !== undefined && input.checkMode !== "on-launch") throw new AppError(400, "errors.validation");
  if (!Array.isArray(input.fingerprints) || input.fingerprints.length > 5) throw new AppError(400, "errors.validation");
  const fingerprints = [...new Set(input.fingerprints.map(value => String(value).trim().toUpperCase()))];
  if (fingerprints.some(value => !FINGERPRINT.test(value))) throw new AppError(400, "errors.validation");
  return { packageName: PACKAGE_NAME, fingerprints, applyMode: "on-launch", checkMode: "on-launch" };
}

function get() {
  let saved = config.get(KEY, null);
  try {
    return normalize({
      packageName: PACKAGE_NAME,
      fingerprints: Array.isArray(saved?.fingerprints) ? saved.fingerprints : [],
      applyMode: "on-launch",
      checkMode: "on-launch"
    });
  } catch (_) {
    return normalize({ fingerprints: [] });
  }
}

async function update(input) {
  const value = normalize(input);
  await config.set(KEY, value, "object", "Android TWA signing certificate binding (not secret)", false);
  return get();
}

function assetLinks() {
  const { packageName, fingerprints } = get();
  if (!fingerprints.length) return [];
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: packageName, sha256_cert_fingerprints: fingerprints }
    }
  ];
}

function status() {
  const settings = get();
  return {
    ...settings,
    verificationReady: settings.fingerprints.length > 0,
    manifestUrl: "/manifest.webmanifest",
    assetLinksUrl: "/.well-known/assetlinks.json",
    currentRelease: releaseIdentity.current(),
    webContent: "network-first",
    nativeAppBuilt: false,
    rollback: "Use Admin > System > Updates to restore a verified website release; this also affects web users."
  };
}

module.exports = { PACKAGE_NAME, normalize, get, update, assetLinks, status };
