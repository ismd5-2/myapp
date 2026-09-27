const bcrypt = require("bcrypt");
const User = require("../models/User");
const config = require("./config");
const AppError = require("./appError");

async function isRequired() {
  if (config.get("setup_completed", false) === true) return false;
  return !(await User.exists({}));
}

async function complete({ name, username, email, password, siteDescription = "", siteKeywords = "" }) {
  if (!(await isRequired())) throw new AppError(409, "setup.already_completed");

  const normalizedUsername = String(username || "").trim().toLowerCase();
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const displayName = String(name || "").trim();

  if (!displayName || normalizedUsername.length < 3 || !normalizedEmail || String(password || "").length < 12) {
    throw new AppError(400, "setup.invalid_fields");
  }

  await config.set("site_description", String(siteDescription || "").trim(), "string", "", true);
  await config.set("site_keywords", String(siteKeywords || "").trim(), "string", "", true);

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.create({
    name: displayName,
    username: normalizedUsername,
    email: normalizedEmail,
    passwordHash,
    role: "admin",
    status: "active",
    active: true,
    permissions: { login: true }
  });

  await config.set("setup_completed", true, "boolean", "First-run setup completed", false);
  return { userId: String(user._id) };
}

module.exports = { isRequired, complete };
