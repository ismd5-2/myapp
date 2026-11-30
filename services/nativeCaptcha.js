const crypto = require("crypto");
const Ticket = require("../models/NativeCaptcha");
const captcha = require("./loginCaptcha");
const settings = require("./loginMethodsSettings");
const AppError = require("./appError");

const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const keyed = value => crypto.createHmac("sha256", process.env.JWT_SECRET).update(value).digest("hex");
const identifier = value => (typeof value === "string" ? value.trim().toLowerCase().slice(0, 320) : "");
const invalid = () => new AppError(400, "login_methods.captcha_invalid");
function idHash(id) {
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) throw invalid();
  return digest(id);
}
function owner(req) {
  const value = req.cookies?.csrf_token;
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw invalid();
  return keyed("native-captcha-owner:" + value);
}
function policy() {
  if (!settings.publicSettings().captcha) throw invalid();
  return keyed("native-captcha-policy:" + JSON.stringify(settings.read("captcha")));
}
function live(id) {
  return { idHash: idHash(id), policyHash: policy(), expiresAt: { $gt: new Date() }, usedAt: null };
}
async function start(req) {
  const { action, proofChallenge } = req.body || {};
  if (
    !["login", "register", "forgot_password"].includes(action) ||
    typeof proofChallenge !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(proofChallenge)
  )
    throw invalid();
  const id = crypto.randomBytes(32).toString("hex");
  await Ticket.create({
    idHash: digest(id),
    policyHash: policy(),
    proofHash: proofChallenge,
    ownerHash: owner(req),
    action,
    identifierHash: keyed("native-captcha-identifier:" + identifier(req.body?.identifier)),
    expiresAt: new Date(Date.now() + 5 * 60000)
  });
  return { id };
}
async function info(id) {
  const row = await Ticket.findOne(live(id)).lean();
  if (!row) throw invalid();
  return { action: row.action, ...settings.publicSettings() };
}
async function complete(req) {
  const filter = { ...live(req.body?.id), verifiedAt: null };
  const row = await Ticket.findOne(filter).lean();
  if (!row) throw invalid();
  // Always use existing provider verification: hostname, time, action and score stay authoritative.
  await captcha.verify(req.body?.captchaToken, req, row.action);
  const result = await Ticket.updateOne(filter, { $set: { verifiedAt: new Date() } });
  if (result.modifiedCount !== 1) throw invalid();
}
async function consume(req, action) {
  const ticket = req.body?.nativeCaptcha;
  if (!ticket || typeof ticket.proof !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(ticket.proof)) throw invalid();
  const proofHash = crypto.createHash("sha256").update(ticket.proof, "ascii").digest("base64url");
  const row = await Ticket.findOneAndUpdate(
    {
      ...live(ticket.id),
      action,
      proofHash,
      ownerHash: owner(req),
      identifierHash: keyed(
        "native-captcha-identifier:" +
          identifier(
            action === "register" ? req.body?.email : (req.body?.identifier ?? req.body?.username ?? req.body?.email)
          )
      ),
      verifiedAt: { $ne: null }
    },
    { $set: { usedAt: new Date() } }
  ).lean();
  if (!row) throw invalid();
}
module.exports = { start, info, complete, consume };
