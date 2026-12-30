"use strict";
const mongoose = require("mongoose");
const { day, wrap, unwrap, hash, id, validation } = require("../zaloBot/common");
module.exports = function records(model, channel, bind) {
  const { check } = validation(channel);
  // Expiring audit rows, previews, opt-in inbox and short-lived encrypted upload parts.
  // No request bodies or bot tokens are kept in the call history.
  const entry = new mongoose.Schema(
    {
      _id: String,
      bot: { type: String, required: true },
      owner: { type: String, required: true },
      kind: { type: String, required: true },
      name: String,
      status: String,
      actor: String,
      revision: String,
      digest: String,
      part: Number,
      size: Number,
      payload: { type: String, select: false },
      expires: { type: Date, required: true }
    },
    { timestamps: true, versionKey: false }
  );
  entry.index({ expires: 1 }, { expireAfterSeconds: 0 });
  entry.index({ bot: 1, owner: 1, kind: 1, createdAt: -1, _id: -1 });
  const Record = mongoose.model(model, entry);
  const scope = (bot, kind) => ({ bot: bot._id, owner: String(bot.owner), kind });
  const sessionKey = req => hash(String(req.user._id), String(req.authSessionId));
  const fresh = () => ({ $gt: new Date() });
  async function issue(req, bot, name, digest) {
    const ticket = id();
    await Record.create({
      ...scope(bot, "intent"),
      _id: ticket,
      name,
      digest,
      actor: sessionKey(req),
      revision: bind(bot),
      expires: new Date(Date.now() + 90000)
    });
    return ticket;
  }
  async function consume(req, bot, name, digest, ticket) {
    const row = await Record.findOneAndDelete({
      ...scope(bot, "intent"),
      _id: ticket,
      name,
      digest,
      actor: sessionKey(req),
      revision: bind(bot),
      expires: fresh()
    });
    check(row, "stale");
  }
  async function remember(bot, kind, name, data) {
    const key = hash(bot._id, String(bot.owner), kind, name);
    check(Buffer.byteLength(JSON.stringify(data)) <= 80000, "invalid", 400);
    if (kind === "template" && !(await Record.exists({ _id: key })))
      check((await Record.countDocuments(scope(bot, kind))) < 40, "rateLimited", 429);
    await Record.updateOne(
      { _id: key },
      {
        $set: {
          ...scope(bot, kind),
          name,
          payload: wrap(data),
          expires: new Date(Date.now() + day * (kind === "template" ? 180 : 30))
        }
      },
      { upsert: true }
    );
  }
  async function list(bot, kind, after, event) {
    const filter = { ...scope(bot, kind), expires: fresh() };
    if (event) filter.name = event;
    if (after) {
      const last = await Record.findOne({ ...filter, _id: after }).lean();
      check(last, "stale");
      filter.$or = [{ createdAt: { $lt: last.createdAt } }, { createdAt: last.createdAt, _id: { $lt: after } }];
    }
    const rows = await Record.find(filter).sort({ createdAt: -1, _id: -1 }).limit(31).lean();
    return {
      rows: rows.slice(0, 30).map(row => ({ ref: row._id, name: row.name, status: row.status, at: row.createdAt })),
      next: rows.length > 30 ? rows[29]._id : null
    };
  }
  async function open(bot, kind, key) {
    const row = await Record.findOne({ ...scope(bot, kind), _id: key, expires: fresh() })
      .select("+payload")
      .lean();
    check(row?.payload, "stale");
    return unwrap(row.payload);
  }
  return { Record, scope, sessionKey, issue, consume, remember, list, open, bind, fresh };
};
