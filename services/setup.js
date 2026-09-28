/**
 * Cài đặt lần đầu: kiểm tra hệ thống đã cài chưa và tạo tài khoản admin đầu tiên
 * (dùng khoá chống chạy song song bằng unique index).
 */
const bcrypt = require("bcrypt");
const User = require("../models/User");
const config = require("./config");
const AppError = require("./appError");
const Config = require("../models/Config");

async function isRequired() {
  if (config.get("setup_completed", false) === true) return false;
  return !(await User.exists({}));
}

async function complete({ name, username, email, password, siteDescription = "", siteKeywords = "" }) {
  if (!(await isRequired())) throw new AppError(409, "setup.already_completed");

  try {
    await Config.create({
      key: "setup_install_lock",
      value: true,
      type: "boolean",
      description: "First-run setup lock",
      public: false
    });
  } catch (error) {
    if (error?.code === 11000) throw new AppError(409, "setup.already_completed");
    throw error;
  }

  try {
    const normalizedUsername = String(username || "")
      .trim()
      .toLowerCase();
    const normalizedEmail = String(email || "")
      .trim()
      .toLowerCase();
    const displayName = String(name || "").trim();

    if (!displayName || normalizedUsername.length < 3 || !normalizedEmail || String(password || "").length < 12) {
      throw new AppError(400, "setup.invalid_fields");
    }

    await config.set("siteDescription", String(siteDescription || "").trim(), "string", "", true);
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
  } catch (error) {
    await Config.deleteOne({ key: "setup_install_lock" }).catch(() => {});
    await config.refresh().catch(() => {});
    throw error;
  }
}

module.exports = { isRequired, complete };
