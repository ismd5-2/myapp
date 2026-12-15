const Ticket = require("../../models/SupportTicket");
const User = require("../../models/User");
const notifications = require("../notification");
const outbox = require("../emailOutbox");
const i18n = require("../i18n");
const logger = require("../logger");
const routing = require("./settings");
const access = require("./access");
const noticeEmail = require("../noticeEmail");

let timer;
let running;
const day = 86400000;

function active(user) {
  return user && user.status === "active" && user.active !== false && user.permissions?.login !== false;
}

async function emailEligible(item) {
  const user = await User.findById(item.recipientUser).select("email role status active permissions").lean();
  return active(user) && user.email === item.to && (item.kind !== "support_staff" || routing.isStaff(user));
}

function audience(item, team) {
  return item.assignee ? team.find(user => String(user._id) === String(item.assignee)) : null;
}

async function notification(user, path, key, ticket, event) {
  const kind = "support.event_" + event.kind;
  await notifications.create({
    userId: user._id,
    titleKey: "support.title",
    messageKey: kind,
    params: { code: String(ticket._id).toUpperCase() },
    data: { url: path },
    lang: i18n.normalize(user.settings?.language),
    dedupeKey: key,
    forceInApp: true,
    skipEmail: true,
    skipPush: true
  });
}

async function email({ user, guest, kind, path, key, ticket, event, settings }) {
  const address = user?.email || guest;
  if (!address) return;
  const language =
    user?.settings?.language === "en" || (!user?.settings?.language && ticket.language === "en") ? "en" : "vi";
  const code = String(ticket._id).toUpperCase();
  const summary = i18n.translate(language, "support.event_" + event.kind, { code });
  const category = settings.categories.find(item => item.id === ticket.category);
  const notice = noticeEmail.support(language, {
    code,
    category: category?.[language] || ticket.category,
    status: ticket.status,
    kind: event.kind,
    at: event.at,
    guest,
    staff: kind === "support_staff"
  });
  const message = access.emailMessage(
    "support_update",
    address,
    { language, link: path, message: summary + "\n\n" + noticeEmail.details(notice), notice },
    Boolean(guest)
  );
  const expiresAt = new Date(event.at.getTime() + 7 * day);
  if (expiresAt <= new Date()) return;
  await outbox.enqueue(message, { kind, expiresAt, requestKey: key, recipientUser: user?._id });
}

async function deliver(ticket, event, team, settings) {
  const eventKey = "support:" + event._id;
  const activityPath = "/admin?tab=support&ticket=" + ticket._id;
  const ownerPath = "/support/tickets/" + ticket._id;
  const selected = audience(event, team);
  const notifyStaff = group =>
    Promise.all(group.map(user => notification(user, activityPath, eventKey + ":in-app:" + user._id, ticket, event)));
  const emailStaff = group =>
    Promise.all(
      group.map(user =>
        email({
          user,
          kind: "support_staff",
          path: access.link(activityPath),
          key: eventKey + ":email:" + user._id,
          ticket,
          event,
          settings
        })
      )
    );
  if (["assigned", "note_mention"].includes(event.kind)) {
    if (selected) await notifyStaff([selected]);
  } else if (event.kind === "reminder") {
    await notifyStaff(selected ? [selected] : routing.recipients(team, settings.inApp));
  } else if (event.kind === "escalated") {
    const group = routing.recipients(team, settings.escalation);
    await notifyStaff(group);
    await emailStaff(group);
  } else if (["created", "requester_reply"].includes(event.kind)) {
    const assignee = event.kind === "requester_reply" && selected;
    await notifyStaff(assignee ? [assignee] : routing.recipients(team, settings.inApp));
    await emailStaff(assignee ? [assignee] : routing.recipients(team, settings.email));
  }
  if (!["created", "staff_reply", "resolved"].includes(event.kind)) return;
  if (ticket.owner) {
    const user = await User.findById(ticket.owner).select("email active status permissions settings").lean();
    if (!active(user)) return;
    if (event.kind !== "created") await notification(user, ownerPath, eventKey + ":in-app:" + user._id, ticket, event);
    await email({
      user,
      kind: "support_requester",
      path: access.link(ownerPath),
      key: eventKey + ":email:owner:" + user._id,
      ticket,
      event,
      settings
    });
  } else {
    const path = await access.follow(ticket, event);
    if (path)
      await email({
        guest: ticket.guestEmail,
        kind: "support_guest",
        path,
        key: eventKey + ":email:guest",
        ticket,
        event,
        settings
      });
  }
}

async function due() {
  const now = new Date();
  await Ticket.updateMany(
    { status: "resolved", autoCloseAt: { $lte: now } },
    {
      $set: { status: "closed", updatedAt: now },
      $unset: { autoCloseAt: 1 },
      $push: { history: { $each: [{ action: "auto_closed", at: now, status: "closed" }], $slice: -300 } },
      $inc: { __v: 1 }
    }
  );
  const open = { status: { $in: ["new", "working", "waiting"] }, firstReplyAt: null };
  const reminders = await Ticket.find({ ...open, remindAt: { $lte: now }, replyDueAt: { $gt: now } })
    .select("assignee")
    .limit(100)
    .lean();
  for (const item of reminders) {
    await Ticket.updateOne(
      { _id: item._id, ...open, remindAt: { $lte: now }, replyDueAt: { $gt: now } },
      {
        $unset: { remindAt: 1 },
        $push: { events: { kind: "reminder", at: now, assignee: item.assignee } },
        $inc: { __v: 1 }
      },
      { timestamps: false }
    );
  }
  await Ticket.updateMany(
    {
      status: { $in: ["new", "working", "waiting"] },
      firstReplyAt: null,
      replyDueAt: { $lte: now },
      escalatedAt: null
    },
    {
      $set: { escalatedAt: now },
      $unset: { replyDueAt: 1, remindAt: 1 },
      $push: {
        events: { kind: "escalated", at: now },
        history: { $each: [{ action: "escalated", at: now }], $slice: -300 }
      },
      $inc: { __v: 1 }
    },
    { timestamps: false }
  );
}

async function work() {
  if (await require("../recoveryDispatch").held()) return;
  await due();
  const pending = await Ticket.find({ "events.at": { $exists: true } })
    .select("owner language category status +events +guestEmail")
    .sort({ "events.at": 1 })
    .limit(30)
    .lean();
  if (!pending.length) return;
  const [team, settings] = await Promise.all([routing.staff(), routing.get()]);
  for (const ticket of pending) {
    const event = ticket.events[0];
    try {
      await deliver(ticket, event, team, settings);
      await Ticket.updateOne(
        { _id: ticket._id, "events._id": event._id },
        { $pull: { events: { _id: event._id } }, $inc: { __v: 1 } },
        { timestamps: false }
      );
    } catch (error) {
      logger.warn("support.delivery_failed", {
        ticketId: String(ticket._id),
        event: event.kind,
        code: error.code,
        statusCode: error.statusCode
      });
    }
  }
}
function tick() {
  if (!running) {
    running = work()
      .catch(error => logger.warn("support.worker_failed", { code: error.code, statusCode: error.statusCode }))
      .finally(() => (running = null));
  }
  return running;
}
async function start() {
  if (timer) return;
  await Promise.all([
    Ticket.init(),
    require("../../models/SupportAttachment").init(),
    require("../../models/SupportAccess").init(),
    require("../../models/SupportSettings").init()
  ]);
  timer = setInterval(tick, 15000);
  timer.unref();
  tick();
}
async function stop() {
  clearInterval(timer);
  timer = null;
  await running;
}

module.exports = { start, stop, tick, emailEligible };
