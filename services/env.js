const crypto = require("crypto");

function isWeakSecret(value) {
  if (!value || value.length < 32) return true;
  return /replace|change|secret|password/i.test(value);
}

function validate() {
  const errors = [];
  if (!process.env.MONGO_URI) errors.push("MONGO_URI is required");
  if (!String(process.env.APP_NAME || "").trim()) errors.push("APP_NAME is required");
  if (!String(process.env.APP_URL || "").trim()) errors.push("APP_URL is required");
  if (isWeakSecret(process.env.JWT_SECRET)) errors.push("JWT_SECRET must be at least 32 characters and must not use a placeholder value");
  if (errors.length) {
    const error = new Error(`Invalid environment configuration: ${errors.join("; ")}`);
    error.code = "ENV_INVALID";
    throw error;
  }
}

function generateSecret(bytes = 48) {
  return crypto.randomBytes(bytes).toString("base64url");
}

module.exports = { validate, generateSecret };
