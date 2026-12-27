const crypto = require("crypto");
const User = require("../models/User");
const LoginFlow = require("../models/LoginFlow");
const AuthSession = require("../models/AuthSession");
const settings = require("./loginMethodsSettings");
const telegram = require("./telegram");
const accountControl = require("./accountControl");
const userService = require("./user");
const AppError = require("./appError");
const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const browserHash = req => hash(req.cookies?.csrf_token || req.csrfToken?.() || "");
const freshUser = id => User.findById(id).select("+passwordHash +settings.f2a.secret +telegram.chatId");
const credentialHash = user =>
  hash(
    [
      user.passwordHash,
      user.settings?.f2a?.active,
      user.settings?.f2a?.secret || "",
      user.telegram?.chatId || "",
      user.telegram?.linkedAt?.toISOString() || ""
    ].join(":")
  );
const otpHash = (challenge, code) =>
  crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update(challenge + ":" + code)
    .digest("hex");
function enabled() {
  if (!settings.publicSettings().telegram) throw new AppError(403, "login_methods.disabled");
}
async function status(userId) {
  const user = await freshUser(userId);
  return {
    linked: !!user?.telegram?.chatId,
    username: user?.telegram?.username || "",
    linkedAt: user?.telegram?.linkedAt || null
  };
}
async function link(userId, req) {
  enabled();
  const user = await freshUser(userId);
  accountControl.assertAccess(user);
  if (user.telegram?.chatId) throw new AppError(409, "login_methods.already_linked");
  const result = await telegram.call("getMe");
  const username = result.result?.username;
  if (result.ok !== true || typeof username !== "string" || !/^[a-zA-Z0-9_]{5,32}$/.test(username))
    throw new AppError(503, "login_methods.provider_unavailable");
  await LoginFlow.deleteMany({ type: "telegram_link", user: userId });
  const token = crypto.randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + 5 * 60000);
  await LoginFlow.create({
    type: "telegram_link",
    user: userId,
    session: req.authSessionId,
    tokenHash: hash(token),
    credentialHash: credentialHash(user),
    expiresAt
  });
  return { url: "https://t.me/" + username + "?start=link_" + token, expiresAt };
}
async function handleLink(message) {
  const match = /^\/start(?:@[a-zA-Z0-9_]+)?\s+link_([a-f0-9]{48})$/.exec(String(message?.text || "").trim());
  if (!match) return false;
  // A group/chat administrator cannot attach a group or a different sender to an account.
  if (
    message.chat?.type !== "private" ||
    !Number.isSafeInteger(message.chat.id) ||
    message.chat.id <= 0 ||
    message.chat.id !== message.from?.id ||
    !settings.publicSettings().telegram
  )
    return true;
  const flow = await LoginFlow.findOneAndUpdate(
    { type: "telegram_link", tokenHash: hash(match[1]), usedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { usedAt: new Date() } },
    { returnDocument: "after" }
  ).select("+credentialHash");
  if (!flow) return true;
  const user = await freshUser(flow.user);
  const session = await AuthSession.exists({
    _id: flow.session,
    user: flow.user,
    revokedAt: null,
    expiresAt: { $gt: new Date() }
  });
  try {
    accountControl.assertAccess(user);
  } catch {
    return true;
  }
  if (!session || credentialHash(user) !== flow.credentialHash || user.telegram?.chatId) return true;
  try {
    const updated = await User.updateOne(
      { _id: flow.user, "telegram.chatId": { $in: [null, ""] } },
      {
        $set: {
          "telegram.chatId": String(message.chat.id),
          "telegram.username": typeof message.from.username === "string" ? message.from.username.slice(0, 64) : "",
          "telegram.linkedAt": new Date()
        }
      }
    );
    if (!updated.modifiedCount) return true;
  } catch (error) {
    if (error.code === 11000) return true;
    throw error;
  }
  userService.remove(String(flow.user));
  await require("./audit").record(
    { user: { _id: flow.user }, ip: "", get: () => "" },
    { action: "auth.telegram_link", resource: "user", target: String(flow.user) }
  );
  require("./realtime").emitLocalUser(String(flow.user), "auth:methods", {});
  await telegram.sendMessage(message.chat.id, "Đã liên kết tài khoản. Bạn có thể đăng nhập website bằng OTP Telegram.");
  return true;
}
async function unlink(userId, req) {
  await require("./loginIdentityPolicy").remove(userId, "telegram", async () => {
    await User.updateOne({ _id: userId }, { $unset: { telegram: 1 } });
  });
  await LoginFlow.deleteMany({ user: userId, type: { $in: ["telegram_otp", "telegram_link"] } });
  userService.remove(String(userId));
  require("./realtime").emitLocalUser(String(userId), "auth:methods", {});
  await require("./audit").record(req, { action: "auth.telegram_unlink", resource: "user", target: String(userId) });
}
function prepareOtp() {
  enabled();
  return { challenge: crypto.randomBytes(32).toString("hex"), expiresAt: new Date(Date.now() + 5 * 60000) };
}
async function deliverOtp(identifier, challenge, expiresAt, req) {
  enabled();
  const value = String(identifier).trim().toLowerCase();
  const user = await User.findOne({ $or: [{ email: value }, { username: value }] }).select(
    "+passwordHash +settings.f2a.secret +telegram.chatId"
  );
  let allowed = !!user?.telegram?.chatId;
  try {
    accountControl.assertAccess(user, { allowPasswordChange: true });
  } catch {
    allowed = false;
  }
  const code = String(crypto.randomInt(100000, 1000000));
  const item = await LoginFlow.create({
    type: "telegram_otp",
    tokenHash: hash(challenge),
    user: allowed ? user._id : null,
    codeHash: otpHash(challenge, code),
    browserHash: browserHash(req),
    credentialHash: allowed ? credentialHash(user) : null,
    expiresAt
  });
  if (!allowed) return; // Same public response for absent, unlinked and blocked accounts.
  try {
    const result = await telegram.sendMessage(
      user.telegram.chatId,
      "Mã đăng nhập " +
        require("./siteSettings").get().appName +
        ": " +
        code +
        "\nCó hiệu lực trong 5 phút, dùng một lần. Chỉ nhập mã khi chính bạn đang đăng nhập."
    );
    if (result.ok !== true) throw new Error("delivery");
  } catch {
    await LoginFlow.updateOne({ _id: item._id }, { $set: { usedAt: new Date() } });
  }
}
async function verifyOtp(input, req) {
  enabled();
  if (
    typeof input?.challenge !== "string" ||
    !/^[a-f0-9]{64}$/.test(input.challenge) ||
    typeof input?.code !== "string" ||
    !/^\d{6}$/.test(input.code)
  )
    throw new AppError(401, "login_methods.otp_invalid");
  const filter = {
    type: "telegram_otp",
    tokenHash: hash(input.challenge),
    browserHash: browserHash(req),
    usedAt: null,
    expiresAt: { $gt: new Date() }
  };
  const flow = await LoginFlow.findOneAndUpdate(
    { ...filter, attempts: { $lt: 5 } },
    { $inc: { attempts: 1 } },
    { returnDocument: "after" }
  ).select("+codeHash +credentialHash");
  if (
    !flow ||
    !flow.user ||
    !crypto.timingSafeEqual(Buffer.from(flow.codeHash), Buffer.from(otpHash(input.challenge, input.code)))
  )
    throw new AppError(401, "login_methods.otp_invalid");
  const user = await freshUser(flow.user);
  accountControl.assertAccess(user, { allowPasswordChange: true });
  if (!user.telegram?.chatId || credentialHash(user) !== flow.credentialHash)
    throw new AppError(401, "login_methods.otp_invalid");
  const consumed = await LoginFlow.updateOne({ ...filter, _id: flow._id }, { $set: { usedAt: new Date() } });
  if (consumed.modifiedCount !== 1) throw new AppError(401, "login_methods.otp_invalid");
  return user;
}
async function installWebhook() {
  enabled();
  const secret = settings.read("telegram").telegramWebhookSecret;
  const ownership = require("./telegramBot/ownership");
  const token = ownership.loginToken();
  const who = await telegram.call("getMe");
  if (
    !Number.isSafeInteger(who.result?.id) ||
    who.result.is_bot !== true ||
    require("./zaloBot/common").hash(who.result.id) !== ownership.account(token)
  )
    throw new AppError(503, "login_methods.provider_unavailable");
  const url = settings.origin() + "/api/integrations/telegram/webhook/" + encodeURIComponent(secret);
  const previous = await telegram.call("getWebhookInfo");
  if (typeof previous.result?.url !== "string" || (previous.result.url && previous.result.url !== url))
    throw new AppError(409, "telegram.conflict");
  await ownership.reserve("login", token);
  if (token !== ownership.loginToken()) throw new AppError(409, "telegram.conflict");
  const result = await telegram.call("setWebhook", {
    url,
    secret_token: secret,
    allowed_updates: ["message"]
  });
  if (result.ok !== true) throw new AppError(503, "login_methods.provider_unavailable");
  return { installed: true };
}
module.exports = { status, link, handleLink, unlink, prepareOtp, deliverOtp, verifyOtp, installWebhook };
