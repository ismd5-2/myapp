"use strict";
const AppError = require("./appError");
const certificate = require("../android/native/review-certificate.json");

// This association belongs to the signed production application only. Never infer
// the relying party from Host or forwarded headers on a customer installation.
function nativeEnabled() {
  if (process.env.PASSKEY_NATIVE_ENABLED !== undefined) return process.env.PASSKEY_NATIVE_ENABLED === "true";
  try {
    const configured = new URL(process.env.APP_URL || globalThis.configs?.site_url || "");
    return (
      !configured.username &&
      !configured.password &&
      configured.protocol === "https:" &&
      configured.origin === certificate.nativeOrigin
    );
  } catch {
    return false;
  }
}

function fingerprint(client) {
  // The client may select a configured build, never supply a signing hash.
  if (client === "native" && nativeEnabled()) return certificate.nativeSha256;
  if (client === "review" && process.env.PASSKEY_NATIVE_REVIEW_ENABLED === "true") return certificate.sha256;
  return null;
}
function available(client = "review") {
  return certificate.packageName === "com.ismd5.app" && /^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(fingerprint(client));
}
function fingerprints() {
  return ["native", "review"].filter(available).map(fingerprint);
}
function origin(req, webOrigin) {
  const client = req?.get?.("x-native-passkey");
  if (client == null) return webOrigin;
  if (!available(client) || !/^https:\/\//.test(webOrigin)) throw new AppError(503, "passkey.unavailable");
  return "android:apk-key-hash:" + Buffer.from(fingerprint(client).replaceAll(":", ""), "hex").toString("base64url");
}
module.exports = { origin, available, fingerprints };
