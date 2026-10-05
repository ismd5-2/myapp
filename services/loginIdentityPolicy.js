const crypto = require("crypto");
const User = require("../models/User");
const SocialIdentity = require("../models/SocialIdentity");
const Passkey = require("../models/Passkey");
const settings = require("./loginMethodsSettings");
const AppError = require("./appError");
async function assertAlternative(userId, excluded) {
  const user = await User.findById(userId).select("+telegram.chatId");
  if (!user) throw new AppError(401, "errors.user_not_found");
  if (user.passwordSet !== false || (await Passkey.exists({ user: userId }))) return;
  const available = settings.publicSettings();
  const providers = ["google", "facebook"].filter(provider => provider !== excluded && available[provider]);
  if (providers.length && (await SocialIdentity.exists({ user: userId, provider: { $in: providers } }))) return;
  if (excluded !== "telegram" && available.telegram && user.telegram?.chatId) return;
  throw new AppError(409, "login_methods.last_method");
}
async function remove(userId, provider, action) {
  const token = crypto.randomUUID();
  const lease = await User.findOneAndUpdate(
    {
      _id: userId,
      $or: [{ "loginMethodLease.until": { $exists: false } }, { "loginMethodLease.until": { $lte: new Date() } }]
    },
    { $set: { loginMethodLease: { token, until: new Date(Date.now() + 20000) } } }
  ).select("_id");
  if (!lease) throw new AppError(409, "login_methods.flow_invalid");
  try {
    await assertAlternative(userId, provider);
    return await action();
  } finally {
    await User.updateOne({ _id: userId, "loginMethodLease.token": token }, { $unset: { loginMethodLease: 1 } });
  }
}
module.exports = { remove };
