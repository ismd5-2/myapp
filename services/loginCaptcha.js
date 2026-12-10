const crypto = require("crypto");
const LoginAttempt = require("../models/LoginAttempt");
const settings = require("./loginMethodsSettings");
const http = require("./authHttp");
const AppError = require("./appError");

const key = value => crypto.createHmac("sha256", process.env.JWT_SECRET).update(value).digest("hex");
const ACTIONS = new Set(["login", "register", "telegram_login", "forgot_password", "support_access"]);

function keys(identifier, req) {
  return [
    key(
      "account:" +
        String(identifier || "")
          .trim()
          .toLowerCase()
    ),
    key("ip:" + String(req.ip || ""))
  ];
}

async function required(identifier, req) {
  if (!settings.publicSettings().captcha) return false;
  return !!(await LoginAttempt.exists({
    key: { $in: keys(identifier, req) },
    expiresAt: { $gt: new Date() },
    failures: { $gte: 4 }
  }));
}

async function failed(identifier, req) {
  const now = new Date();
  for (const item of keys(identifier, req)) {
    // Pipeline resets an expired window atomically, including concurrent failures.
    try {
      await LoginAttempt.updateOne(
        { key: item },
        [
          {
            $set: {
              key: item,
              failures: { $cond: [{ $gt: ["$expiresAt", now] }, { $add: [{ $ifNull: ["$failures", 0] }, 1] }, 1] },
              expiresAt: { $cond: [{ $gt: ["$expiresAt", now] }, "$expiresAt", new Date(Date.now() + 15 * 60000)] }
            }
          }
        ],
        { upsert: true, updatePipeline: true }
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      await LoginAttempt.updateOne({ key: item }, { $inc: { failures: 1 } });
    }
  }
}

async function passed(identifier, req) {
  await LoginAttempt.deleteMany({ key: { $in: keys(identifier, req) } });
}

function validHost(data) {
  try {
    return data.hostname === new URL(settings.origin()).hostname;
  } catch {
    return false;
  }
}

function validTime(value, maxAgeMs) {
  const time = new Date(value).getTime();
  return Number.isFinite(time) && Date.now() - time <= maxAgeMs && time <= Date.now() + 30000;
}

async function verifyGoogle(token, req, action, selected, s) {
  const data = await http.json("https://www.google.com/recaptcha/api/siteverify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      secret: selected.secret,
      response: token,
      remoteip: String(req.ip || "")
    })
  });

  if (selected.provider === "recaptcha_v2") {
    if (data.success !== true || !validHost(data) || !validTime(data.challenge_ts, 120000))
      throw new AppError(400, "login_methods.captcha_invalid");
    return;
  }

  const score = Number(data.score);
  const minScore = Number.isFinite(Number(s.captchaMinScore)) ? Number(s.captchaMinScore) : 0.5;
  if (
    data.success !== true ||
    !validHost(data) ||
    data.action !== action ||
    !Number.isFinite(score) ||
    score < minScore ||
    !validTime(data.challenge_ts, 120000)
  )
    throw new AppError(400, "login_methods.captcha_invalid");
}

async function verifyTurnstile(token, req, action, selected) {
  const data = await http.json("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      secret: selected.secret,
      response: token,
      remoteip: String(req.ip || "")
    })
  });

  if (data.success !== true || !validHost(data) || data.action !== action || !validTime(data.challenge_ts, 5 * 60000))
    throw new AppError(400, "login_methods.captcha_invalid");
}

async function verify(token, req, action) {
  const s = settings.read("captcha");
  if (!s.captchaEnabled) return;
  if (!ACTIONS.has(action)) throw new AppError(400, "login_methods.captcha_invalid");
  if (!token && action === "forgot_password") throw new AppError(400, "login_methods.captcha_recovery_required");
  if (typeof token !== "string" || !token || token.length > 4096)
    throw new AppError(400, "login_methods.captcha_required");

  const selected = settings.captchaSelection(s);
  if (!selected.siteKey || !selected.secret) throw new AppError(503, "login_methods.configuration_required");
  if (selected.provider === "turnstile") return verifyTurnstile(token, req, action, selected);
  return verifyGoogle(token, req, action, selected, s);
}

module.exports = { ACTIONS, required, failed, passed, verify, validHost, validTime };
