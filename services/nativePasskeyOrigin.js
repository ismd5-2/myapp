"use strict";
const AppError = require("./appError"),
  certificate = require("../android/native/review-certificate.json");
function available() {
  return process.env.PASSKEY_NATIVE_REVIEW_ENABLED === "true";
}
function origin(req, webOrigin) {
  if (req?.get?.("x-native-passkey") !== "review") return webOrigin;
  if (
    !available() ||
    !/^https:\/\//.test(webOrigin) ||
    certificate.packageName !== "com.ismd5.app" ||
    !/^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(certificate.sha256)
  )
    throw new AppError(503, "passkey.unavailable");
  return "android:apk-key-hash:" + Buffer.from(certificate.sha256.replaceAll(":", ""), "hex").toString("base64url");
}
module.exports = { origin, available };
