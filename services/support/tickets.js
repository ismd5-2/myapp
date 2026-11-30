const mongoose = require("mongoose");
const Ticket = require("../../models/SupportTicket");
const User = require("../../models/User");
const Attachment = require("../../models/SupportAttachment");
const AppError = require("../appError");
const routing = require("./settings");
const audit = require("../audit");
const richContent = require("./richContent");
const tablePresentation = require("../tablePresentation");
const validation = require("../validation");

const day = 86400000;
const hour = day / 24;
const active = ["new", "working", "waiting"];
const statuses = [...active, "resolved", "closed"];
const priorities = ["low", "normal", "high", "urgent"];
const transitions = {
  new: ["working", "waiting", "resolved"],
  working: ["waiting", "resolved"],
  waiting: ["working", "resolved"],
  resolved: ["working", "closed"],
  closed: []
};

function bad(key = "errors.validation") {
  throw new AppError(400, key);
}
function requestKey(value) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^[a-f0-9-]{36}$/i.test(value)) bad();
  return value;
}
function missing() {
  throw new AppError(404, "support.not_found");
}
function conflict(key = "support.updated") {
  throw new AppError(409, key);
}
function text(value, maximum) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum) bad();
  return value.trim();
}
function actorId(actor) {
  return actor.user?._id;
}
function uploader(actor) {
  return actor.user ? "user:" + actorId(actor) : "guest:" + (actor.guest.request || actor.guest.ticket);
}
function access(actor, id) {
  if (!routing.isId(id)) missing();
  if (actor.staff) return { _id: id };
  if (actor.user) return { _id: id, owner: actorId(actor) };
  if (String(actor.guest?.ticket || "") !== id) missing();
  return { _id: id, guestEmail: actor.guest.email };
}
function event(ticket, kind, at, assignee = null) {
  ticket.events.push({ kind, at, assignee });
}
function history(ticket, action, actor, at, related) {
  // Preserve an audit trail for privileged mutations separately from the compact ticket history.
  ticket.history.push({
    action,
    actor: actorId(actor),
    at,
    status: ticket.status,
    priority: ticket.priority,
    assignee: ticket.assignee,
    related
  });
  if (ticket.history.length > 300) ticket.history.splice(0, ticket.history.length - 300);
}

function summary(ticket) {
  return {
    id: String(ticket._id),
    code: String(ticket._id).toUpperCase(),
    subject: ticket.subject,
    status: ticket.status,
    category: ticket.category,
    priority: ticket.priority,
    assignee: ticket.assignee ? String(ticket.assignee) : null,
    rating: ticket.rating,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    firstReplyAt: ticket.firstReplyAt,
    replyDueAt: ticket.replyDueAt,
    escalatedAt: ticket.escalatedAt,
    resolvedAt: ticket.resolvedAt,
    mergedInto: ticket.mergedInto ? String(ticket.mergedInto) : null
  };
}

function selectAttachments(input) {
  const ids = input.attachments ?? [];
  if (!Array.isArray(ids) || ids.length > 5 || !ids.every(routing.isId) || new Set(ids).size !== ids.length)
    bad("support.invalid_attachment");
  return ids;
}

async function append(ticket, actor, input, kind, now, session) {
  const message =
    input.html === undefined
      ? { text: text(input.text, 10000) }
      : richContent.clean(input.html, { full: actor.user?.role === "admin" });
  if (ticket.messages.length >= 200) conflict("support.message_limit");
  if (ticket.events.length >= 250) conflict("support.queue_busy");
  const ids = selectAttachments(input);
  if (ids.length) {
    const owners = [uploader(actor)];
    if (actor.guest?.request && actor.guest.ticket) owners.push("guest:" + actor.guest.ticket);
    const result = await Attachment.updateMany(
      {
        _id: { $in: ids },
        uploader: { $in: owners },
        expiresAt: { $gt: now },
        ticket: { $exists: false },
        uploadSize: { $exists: false }
      },
      { $set: { ticket: ticket._id }, $unset: { expiresAt: 1 } },
      { session }
    );
    if (result.modifiedCount !== ids.length) bad("support.invalid_attachment");
  }
  ticket.messages.push({
    author: actorId(actor),
    requestKey: requestKey(input.requestKey),
    kind,
    ...message,
    attachments: ids,
    at: now
  });
}

async function transaction(work) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

async function create(actor, input, language) {
  if (actor.guest && !actor.guest.request) missing();
  const settings = await routing.get();
  const category = settings.categories.find(item => item.id === input.category);
  if (!category) bad();
  const team = category.assignees.length ? await routing.staff() : [];
  const eligible = team.filter(user => category.assignees.includes(String(user._id)));
  const guestRequest = actor.guest?.request;
  const key = actor.user ? requestKey(input.requestKey) : undefined;
  const dedupe = guestRequest ? { guestRequest } : key ? { owner: actorId(actor), requestKey: key } : null;
  if (dedupe) {
    const existing = await Ticket.findOne(dedupe).lean();
    if (existing) return summary(existing);
  }
  try {
    return await transaction(async session => {
      const now = new Date();
      const ticket = new Ticket({
        owner: actorId(actor),
        guestRequest,
        requestKey: key,
        guestEmail: actor.guest?.email,
        language,
        subject: text(input.subject, 160),
        category: category.id,
        replyDueAt: new Date(now.getTime() + settings.replyHours * hour),
        remindAt: new Date(now.getTime() + settings.replyHours * hour * 0.75),
        assignee: eligible.length ? eligible[Math.floor(Math.random() * eligible.length)]._id : null
      });
      await append(ticket, actor, input, "requester", now, session);
      history(ticket, "created", actor, now);
      event(ticket, "created", now);
      if (ticket.assignee) event(ticket, "assigned", now, ticket.assignee);
      await ticket.save({ session });
      return summary(ticket);
    });
  } catch (error) {
    const existing = dedupe && (await Ticket.findOne(dedupe).lean());
    if (!existing) throw error;
    return summary(existing);
  }
}

async function loadForWrite(actor, id, session) {
  const item = await Ticket.findOne(access(actor, id)).select("+events +guestEmail").session(session);
  if (!item) missing();
  return item;
}

async function read(actor, id) {
  const ticket = await Ticket.findOne(access(actor, id))
    .select(actor.staff ? "+guestEmail" : "")
    .lean();
  if (!ticket) missing();
  const requester = actor.staff && ticket.owner ? await User.findById(ticket.owner).select("name email").lean() : null;
  const messages = ticket.messages.filter(item => actor.staff || item.kind !== "note");
  const images = await Attachment.find({
    _id: { $in: messages.flatMap(item => item.attachments) },
    ticket: ticket._id
  }).lean();
  const attachments = new Map(images.map(image => [String(image._id), { id: String(image._id), name: image.name }]));
  return {
    ...summary(ticket),
    ...(actor.staff
      ? {
          requester:
            (requester ? { name: requester.name, email: requester.email } : null) ||
            (ticket.guestEmail ? { email: ticket.guestEmail } : null),
          history: ticket.history
        }
      : {}),
    messages: messages.map(item => ({
      id: String(item._id),
      kind: item.kind,
      text: item.text,
      ...(item.html ? { html: item.html } : {}),
      at: item.at,
      attachments: item.attachments.map(id => attachments.get(String(id))).filter(Boolean)
    }))
  };
}

async function counts(actor) {
  const query = actor.staff ? {} : { owner: new mongoose.Types.ObjectId(actorId(actor)) };
  const rows = await Ticket.aggregate([{ $match: query }, { $group: { _id: "$status", count: { $sum: 1 } } }]);
  const counts = Object.fromEntries(statuses.map(status => [status, 0]));
  for (const row of rows) if (Object.hasOwn(counts, row._id)) counts[row._id] = row.count;
  return { ...counts, all: Object.values(counts).reduce((total, count) => total + count, 0) };
}

async function list(actor, params) {
  const limit =
    params.table === "1" || params.page !== undefined
      ? validation.integer(params.limit, { min: 1, max: 100, fallback: 20 })
      : 20;
  const offset = tablePresentation.offset(params, limit);
  const filter = actor.staff ? {} : { owner: actorId(actor) };
  if (params.status) {
    if (!statuses.includes(params.status)) bad();
    filter.status = params.status;
  }
  if (params.cursor) {
    if (!routing.isId(params.cursor)) bad();
    filter._id = { $lt: params.cursor };
  }
  if (params.search !== undefined && params.search !== "") {
    const search = text(params.search, 160);
    const pattern = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [{ subject: { $regex: pattern, $options: "i" } }];
    const code = search.replace(/^#/, "");
    if (routing.isId(code)) filter.$or.push({ _id: code });
  }
  if (params.category) {
    if (typeof params.category !== "string" || !/^[a-z][a-z0-9-]{0,29}$/.test(params.category)) bad();
    filter.category = params.category;
  }
  if (actor.staff) {
    if (params.priority) {
      if (!priorities.includes(params.priority)) bad();
      filter.priority = params.priority;
    }
    if (params.assignee === "unassigned") filter.assignee = null;
    else if (params.assignee === "me") filter.assignee = actorId(actor);
    else if (params.assignee) {
      if (!routing.isId(params.assignee)) bad();
      filter.assignee = params.assignee;
    }
    if (params.code) {
      if (!routing.isId(params.code))
        return offset === null ? { items: [], nextCursor: null } : { items: [], total: 0 };
      filter._id = params.code;
    }
  }
  const query = Ticket.find(filter).select("-messages -history").sort({ _id: -1 });
  if (offset !== null) {
    const [items, total] = await Promise.all([query.skip(offset).limit(limit).lean(), Ticket.countDocuments(filter)]);
    return { items: items.map(summary), total };
  }
  const items = await query.limit(limit + 1).lean();
  return {
    items: items.slice(0, limit).map(summary),
    nextCursor: items.length > limit ? String(items[limit - 1]._id) : null
  };
}

function setStatus(ticket, status, settings, now) {
  if (!transitions[ticket.status].includes(status)) conflict("support.invalid_transition");
  ticket.status = status;
  if (status === "resolved") {
    ticket.resolvedAt = now;
    ticket.autoCloseAt = new Date(now.getTime() + settings.autoCloseDays * day);
    ticket.replyDueAt = undefined;
    ticket.remindAt = undefined;
    event(ticket, "resolved", now);
  } else if (status === "working") {
    ticket.resolvedAt = undefined;
    ticket.autoCloseAt = undefined;
    if (!ticket.firstReplyAt && !ticket.escalatedAt && !ticket.replyDueAt) {
      ticket.replyDueAt = new Date(now.getTime() + settings.replyHours * hour);
      ticket.remindAt = new Date(now.getTime() + settings.replyHours * hour * 0.75);
    }
  } else if (status === "closed") {
    ticket.autoCloseAt = undefined;
  }
}

async function reply(actor, id, input) {
  const kind = actor.staff ? (input.note === true ? "note" : "staff") : "requester";
  const key = requestKey(input.requestKey);
  const mentions = input.mentions ?? [];
  if (
    !Array.isArray(mentions) ||
    mentions.length > 5 ||
    !mentions.every(routing.isId) ||
    new Set(mentions).size !== mentions.length ||
    (mentions.length && kind !== "note")
  )
    bad();
  if (mentions.length) {
    const eligible = new Set((await routing.staff()).map(user => String(user._id)));
    if (!mentions.every(userId => eligible.has(userId))) bad();
  }
  const settings = await routing.get();
  return transaction(async session => {
    const ticket = await loadForWrite(actor, id, session);
    const now = new Date();
    if (
      key &&
      ticket.messages.some(
        message =>
          message.kind === kind &&
          message.requestKey === key &&
          String(message.author || "") === String(actorId(actor) || "")
      )
    )
      return summary(ticket);
    if (ticket.status === "closed" || ticket.mergedInto) conflict("support.closed");
    await append(ticket, actor, input, kind, now, session);
    for (const recipient of mentions) event(ticket, "note_mention", now, recipient);
    if (kind === "staff") {
      if (!ticket.firstReplyAt) ticket.firstReplyAt = now;
      ticket.replyDueAt = undefined;
      ticket.remindAt = undefined;
      if (ticket.status === "new") setStatus(ticket, "working", settings, now);
      event(ticket, "staff_reply", now);
    } else if (kind === "requester") {
      const reopened = ticket.status === "resolved";
      if (reopened || ticket.status === "waiting") setStatus(ticket, "working", settings, now);
      if (reopened) history(ticket, "reopened", actor, now);
      event(ticket, "requester_reply", now, ticket.assignee);
    }
    await ticket.save({ session });
    return summary(ticket);
  });
}

async function manage(req, actor, id, input) {
  const settings = await routing.get();
  const assign = Object.hasOwn(input, "assignee");
  let assignee;
  if (assign && input.assignee !== null) {
    if (!routing.isId(input.assignee)) bad();
    assignee = (await routing.staff()).find(user => String(user._id) === input.assignee);
    if (!assignee) bad();
  }
  if (input.priority !== undefined && !priorities.includes(input.priority)) bad();
  if (input.status !== undefined && !statuses.includes(input.status)) bad();
  if (!assign && input.priority === undefined && input.status === undefined) bad();
  return audit
    .transaction(
      req,
      result => ({
        action: "support.ticket_update",
        resource: "support",
        target: id,
        before: result.before,
        after: result.after
      }),
      async ({ session }) => {
        const ticket = await loadForWrite(actor, id, session);
        if (ticket.status === "closed" || ticket.mergedInto) conflict("support.closed");
        const before = summary(ticket);
        const now = new Date();
        if (assign && String(ticket.assignee) !== String(assignee?._id ?? null)) {
          ticket.assignee = assignee?._id ?? null;
          if (ticket.assignee) event(ticket, "assigned", now, ticket.assignee);
        }
        if (input.priority) ticket.priority = input.priority;
        if (input.status && input.status !== ticket.status) setStatus(ticket, input.status, settings, now);
        history(ticket, "updated", actor, now);
        await ticket.save({ session });
        return { before: auditState(before), after: auditState(summary(ticket)), item: summary(ticket) };
      }
    )
    .then(result => result.item);
}
function auditState({ status, priority, assignee }) {
  return { status, priority, assignee };
}

async function respond(actor, id, action, value) {
  const settings = await routing.get();
  return transaction(async session => {
    const ticket = await loadForWrite(actor, id, session);
    const now = new Date();
    if (ticket.mergedInto) conflict("support.closed");
    if (action === "rate") {
      if (!Number.isInteger(value) || value < 1 || value > 5) bad();
      if (!["resolved", "closed"].includes(ticket.status) || ticket.rating) conflict();
      ticket.rating = value;
    } else {
      if (ticket.status !== "resolved") conflict("support.invalid_transition");
      setStatus(ticket, "working", settings, now);
      history(ticket, "reopened", actor, now);
      event(ticket, "requester_reply", now, ticket.assignee);
    }
    await ticket.save({ session });
    return summary(ticket);
  });
}

async function merge(req, actor, from, into) {
  if (from === into) bad();
  return audit.transaction(
    req,
    { action: "support.merge", resource: "support", target: from, metadata: { into } },
    async ({ session }) => {
      const source = await loadForWrite(actor, from, session);
      const target = await loadForWrite(actor, into, session);
      const sameOwner = source.owner
        ? String(source.owner) === String(target.owner)
        : Boolean(source.guestEmail && source.guestEmail === target.guestEmail);
      if (
        !sameOwner ||
        !active.includes(target.status) ||
        !active.includes(source.status) ||
        source.mergedInto ||
        target.mergedInto
      )
        conflict("support.merge_invalid");
      const now = new Date();
      source.mergedInto = target._id;
      source.status = "closed";
      source.replyDueAt = undefined;
      source.remindAt = undefined;
      source.autoCloseAt = undefined;
      history(source, "merged", actor, now, target._id);
      history(target, "merged_from", actor, now, source._id);
      await source.save({ session });
      await target.save({ session });
      return summary(source);
    }
  );
}

async function image(actor, id, attachmentId) {
  if (!routing.isId(attachmentId)) missing();
  const query = access(actor, id);
  query.messages = { $elemMatch: { attachments: attachmentId, ...(actor.staff ? {} : { kind: { $ne: "note" } }) } };
  if (!(await Ticket.exists(query))) missing();
  const result = await Attachment.findOne({ _id: attachmentId, ticket: id }).select("+bytes");
  if (!result) missing();
  return result;
}

async function report(params) {
  const to = params.to ? new Date(params.to) : new Date();
  const from = params.from ? new Date(params.from) : new Date(to.getTime() - 30 * day);
  if (!Number.isFinite(+from) || !Number.isFinite(+to) || to <= from || to - from > 366 * day) bad();
  const filter = { createdAt: { $gte: from, $lt: to }, mergedInto: { $exists: false } };
  if (params.category && typeof params.category === "string") filter.category = params.category.slice(0, 30);
  if (params.assignee) {
    if (!routing.isId(params.assignee)) bad();
    filter.assignee = new mongoose.Types.ObjectId(params.assignee);
  }
  const [result] = await Ticket.aggregate([
    { $match: filter },
    {
      $group: {
        _id: null,
        tickets: { $sum: 1 },
        answered: { $sum: { $cond: [{ $ifNull: ["$firstReplyAt", false] }, 1, 0] } },
        resolved: { $sum: { $cond: [{ $ifNull: ["$resolvedAt", false] }, 1, 0] } },
        firstReplyMs: { $avg: { $subtract: ["$firstReplyAt", "$createdAt"] } },
        resolutionMs: { $avg: { $subtract: ["$resolvedAt", "$createdAt"] } },
        satisfaction: { $avg: "$rating" },
        rated: { $sum: { $cond: [{ $ifNull: ["$rating", false] }, 1, 0] } }
      }
    },
    { $project: { _id: 0 } }
  ]);
  return (
    result ?? {
      tickets: 0,
      answered: 0,
      resolved: 0,
      firstReplyMs: null,
      resolutionMs: null,
      satisfaction: null,
      rated: 0
    }
  );
}

module.exports = {
  create,
  read,
  list,
  counts,
  reply,
  manage,
  respond,
  merge,
  image,
  report,
  uploader,
  attachmentError: () => bad("support.invalid_attachment")
};
