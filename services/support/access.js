const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Access = require("../../models/SupportAccess");
const Ticket = require("../../models/SupportTicket");
const AppError = require("../appError");
const config = require("../config");
const templates = require("../emailTemplates");
const noticeEmail = require("../noticeEmail");
const outbox = require("../emailOutbox");
const { isId } = require("./settings");

const cookie = "support_session";
const day = 86400000;
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const newToken = () => crypto.randomBytes(32).toString("base64url");
const digest = token => crypto.createHash("sha256").update(token).digest("hex");
const sessionOptions = req => ({
  path: "/api/support",
  httpOnly: true,
  sameSite: "lax",
  secure: req.secure || process.env.NODE_ENV === "production"
});

function origin() {
  for (const value of [process.env.APP_URL, config.get("site_url")]) {
    if (!value) continue;
    try {
      const parsed = new URL(value);
      if (parsed.protocol === "https:" || (process.env.NODE_ENV !== "production" && parsed.protocol === "http:"))
        return parsed.origin;
    } catch {
      // A relative site setting can coexist with an absolute deployment URL.
    }
  }
  throw new AppError(503, "support.unavailable");
}
function link(path) {
  return origin() + path;
}
function normalizeEmail(body) {
  const value = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  return value.length <= 200 && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value) ? value : null;
}
function challengeLink(token) {
  return link("/support/access#token=" + token);
}
function emailMessage(kind, recipient, variables, confidential = false) {
  return {
    to: recipient,
    ...templates.render(kind, variables),
    preformatted: true,
    sensitive: confidential
  };
}

async function request(email, code, language) {
  if (!email || (code && !isId(code))) throw new AppError(400, "errors.validation");
  const ticket = code && (await Ticket.findOne({ _id: code, guestEmail: email }).select("_id").lean());
  if (code && !ticket) return;
  const token = newToken();
  const expiresAt = new Date(Date.now() + 30 * 60000);
  const record = await Access.create({
    _id: digest(token),
    purpose: ticket ? "follow" : "verify",
    email,
    ticket: ticket?._id,
    request: ticket ? undefined : new mongoose.Types.ObjectId(),
    expiresAt
  });
  try {
    const message = emailMessage(
      "support_verify",
      email,
      { language, link: challengeLink(token), notice: noticeEmail.verification(language, Boolean(ticket)) },
      true
    );
    await outbox.enqueue(message, { kind: "support_verify", expiresAt });
  } catch (error) {
    await Access.deleteOne({ _id: record._id });
    throw error;
  }
}
async function follow(ticket, event) {
  const expiresAt = new Date(event.at.getTime() + 7 * day);
  if (expiresAt <= new Date()) return null;
  const token = crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update("support-mail:" + ticket._id + ":" + event._id)
    .digest("base64url");
  await Access.updateOne(
    { _id: digest(token) },
    { $setOnInsert: { purpose: "follow", email: ticket.guestEmail, ticket: ticket._id, expiresAt } },
    { upsert: true }
  );
  return challengeLink(token);
}

async function exchange(req, res, token) {
  if (typeof token !== "string" || !tokenPattern.test(token)) throw new AppError(401, "support.invalid_link");
  const sessionId = newToken();
  const expiresAt = new Date(Date.now() + day);
  const transaction = await mongoose.startSession();
  let record;
  try {
    record = await transaction.withTransaction(async () => {
      const challenge = await Access.findOneAndUpdate(
        {
          _id: digest(token),
          purpose: { $in: ["verify", "follow"] },
          expiresAt: { $gt: new Date() },
          consumedAt: null
        },
        { $set: { consumedAt: new Date() } },
        { returnDocument: "after", session: transaction }
      );
      if (!challenge) throw new AppError(401, "support.invalid_link");
      const { email, ticket, request } = challenge;
      await Access.create([{ _id: digest(sessionId), purpose: "session", email, ticket, request, expiresAt }], {
        session: transaction
      });
      return { ticket: ticket ? String(ticket) : null };
    });
  } finally {
    await transaction.endSession();
  }
  res.cookie(cookie, sessionId, { ...sessionOptions(req), maxAge: day });
  return record;
}
async function session(req) {
  const token = req.cookies?.[cookie];
  if (typeof token !== "string" || !tokenPattern.test(token)) return null;
  const record = await Access.findOne({
    _id: digest(token),
    purpose: "session",
    expiresAt: { $gt: new Date() }
  }).lean();
  if (record?.request && !record.ticket) {
    const ticket = await Ticket.findOne({ guestRequest: record.request }).select("_id").lean();
    record.ticket = ticket?._id;
  }
  return record;
}
async function signOut(req, res) {
  const token = req.cookies?.[cookie];
  if (typeof token === "string" && tokenPattern.test(token))
    await Access.deleteOne({ _id: digest(token), purpose: "session" });
  res.clearCookie(cookie, sessionOptions(req));
}

module.exports = { normalizeEmail, request, exchange, session, signOut, follow, link, emailMessage };
