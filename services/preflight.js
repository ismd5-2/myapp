/** Diagnostics intentionally report presence/validity, never credential values or connection strings. */
const fs = require("fs/promises");
const path = require("path");
const mongoose = require("mongoose");
const env = require("./env");
const ROOT = path.resolve(__dirname, "..");
async function run() {
  const checks = [];
  const add = (name, status, detail) => checks.push({ name, status, detail });
  let smtpConfigured = Boolean(process.env.SMTP_HOST || globalThis.configs?.smtp_host);
  let smtpDetail = "Configure SMTP before using email-based account recovery";
  try {
    env.validate();
    add("environment", "pass", "Required environment settings are valid");
  } catch (error) {
    add("environment", "fail", error.message);
  }
  add("node", Number(process.versions.node.split(".")[0]) >= 22 ? "pass" : "fail", "Node.js 22 or newer is required");
  try {
    const url = new URL(process.env.APP_URL || "");
    const valid =
      url.protocol === "https:" ||
      (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
    add(
      "https-passkey",
      valid && !url.username && !url.password ? "pass" : "fail",
      "APP_URL must use HTTPS; localhost HTTP is supported for development"
    );
  } catch {
    add("https-passkey", "fail", "APP_URL must be an absolute public website URL");
  }
  for (const directory of ["backups", "public/uploads/avatars", "public/uploads/site", "public/custom", "addon-data"]) {
    try {
      await fs.access(path.join(ROOT, directory), require("fs").constants.W_OK);
      add("storage:" + directory, "pass", "Writable persistent directory");
    } catch (error) {
      add(
        "storage:" + directory,
        "warn",
        error.code === "ENOENT"
          ? "Directory will be created on first use; confirm its persistent volume"
          : "Directory is not writable"
      );
    }
  }
  let own;
  try {
    const connection =
      mongoose.connection.readyState === 1
        ? mongoose.connection
        : (own = await mongoose
            .createConnection(process.env.MONGO_URI, { serverSelectionTimeoutMS: 3000, maxPoolSize: 1 })
            .asPromise());
    await connection.db.admin().command({ ping: 1 });
    add("mongodb", "pass", "Database is reachable");
    add(
      "setup",
      "pass",
      (await connection.db.collection("users").countDocuments({}, { limit: 1 }))
        ? "Account data exists"
        : "First-run setup is required"
    );
    if (!smtpConfigured) {
      try {
        const smtp = await connection.db
          .collection("configs")
          .findOne({ key: "smtp_host" }, { projection: { value: 1 } });
        smtpConfigured = typeof smtp?.value === "string" && Boolean(smtp.value.trim());
      } catch {
        smtpDetail = "SMTP settings could not be read from the application database";
      }
    }
  } catch {
    add("mongodb", "fail", "Database is unavailable; check MONGO_URI, network and credentials");
  } finally {
    if (own) await own.close();
  }
  const keyPath = process.env.UPDATE_SSH_PRIVATE_KEY || "/run/secrets/system_update_key";
  const hostAgentEnabled = String(process.env.UPDATE_SSH_ENABLED || "true").toLowerCase() !== "false";
  if (!hostAgentEnabled) {
    add("updater-key", "pass", "Host agent access is disabled on this tier (UPDATE_SSH_ENABLED=false)");
    add("updater-fingerprint", "pass", "Host agent access is disabled on this tier");
    add("smtp", smtpConfigured ? "pass" : "warn", smtpConfigured ? "SMTP host is configured" : smtpDetail);
    return {
      checkedAt: new Date().toISOString(),
      version: require("../package.json").version,
      status: checks.some(item => item.status === "fail")
        ? "fail"
        : checks.some(item => item.status === "warn")
          ? "warn"
          : "pass",
      checks
    };
  }
  try {
    const stat = await fs.stat(keyPath);
    add("updater-key", stat.isFile() && stat.size ? "pass" : "warn", "Updater key must be a non-empty regular file");
  } catch {
    add("updater-key", "warn", "Optional internal updater is not configured");
  }
  add(
    "updater-fingerprint",
    process.env.UPDATE_SSH_FINGERPRINT ? "pass" : "warn",
    "Host fingerprint is required for the internal updater"
  );
  add("smtp", smtpConfigured ? "pass" : "warn", smtpConfigured ? "SMTP host is configured" : smtpDetail);
  return {
    checkedAt: new Date().toISOString(),
    version: require("../package.json").version,
    status: checks.some(item => item.status === "fail")
      ? "fail"
      : checks.some(item => item.status === "warn")
        ? "warn"
        : "pass",
    checks
  };
}
module.exports = { run };
