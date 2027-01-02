/**
 * Tạo và truy vấn thông báo, đồng thời phân phối theo tùy chọn in-app/email/push.
 */
const Notification = require("../models/Notification");
const LoginApproval = require("../models/LoginApproval");
const i18n = require("./i18n");
const siteTime = require("./siteTime");
const realtime = require("./realtime");
const preferences = require("./notificationPreferences");
const logger = require("./logger");
const validation = require("./validation");
const AppError = require("./appError");
const taskAccess = require("./tasks/access");

function visibleTo(userId, user) {
  const scopes = [null];
  const journalScopes = [null];
  if (user && String(user._id || user.id) === String(userId)) {
    for (const scope of ["backup", "update"]) {
      if (taskAccess.canReadCategory(user, scope)) scopes.push(scope);
    }
    const journal = require("./journalAlerts");
    journalScopes.push(...journal.eventNames.filter(event => journal.authorized(user, event)));
  }
  return {
    user: userId,
    visible: { $ne: false },
    _trash: { $exists: false },
    taskScope: { $in: scopes },
    journalScope: { $in: journalScopes }
  };
}

async function approvalStates(items, userId) {
  const ids = items
    .map(item => item.data?.approvalId)
    .filter(id => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id));
  if (!ids.length) return items;
  const requests = await LoginApproval.find({ _id: { $in: ids }, user: userId })
    .select("_id state expiresAt")
    .lean();
  for (const item of items) {
    if (!item.data?.approvalId) continue;
    const request = requests.find(r => String(r._id) === item.data.approvalId);
    item.data = {
      ...item.data,
      approvalMissing: !request,
      approvalState: request
        ? request.state === "pending" && request.expiresAt <= new Date()
          ? "expired"
          : request.state
        : "expired"
    };
  }
  return items;
}

function serialize(item, lang = "vi") {
  const params =
    item.journalScope && item.params?.at
      ? { ...item.params, at: siteTime.formatDateTime(item.params.at) }
      : item.params;
  return {
    id: item._id,
    type: item.type,
    category: item.category || (item.source === "user" ? "messages" : "system"),
    sender:
      item.source === "user" || item.sender
        ? {
            type: "user",
            name: item.sender?.name || i18n.translate(lang, "notifications.user_sender"),
            avatar: item.sender?.avatar || ""
          }
        : {
            type: "system",
            name: String(globalThis.configs?.app_name || process.env.APP_NAME || "ISMD5"),
            avatar: globalThis.configs?.site_logo || ""
          },
    title: item.data?.approvalId
      ? i18n.translate(lang, "login_security.request_title")
      : item.title || i18n.translate(lang, item.titleKey, params),
    message:
      item.data?.approvalId || (item.source !== "user" && item.title === "Yêu cầu phê duyệt đăng nhập")
        ? i18n.translate(lang, "login_security.request_message")
        : item.message || i18n.translate(lang, item.messageKey, params),
    data: item.data || {},
    trashable:
      Boolean(item.readAt) &&
      ["messages", "addons"].includes(item.category) &&
      item.visible !== false &&
      !Object.hasOwn(item, "dedupeKey") &&
      !Object.hasOwn(item.data || {}, "approvalId"),
    read: Boolean(item.readAt),
    readAt: item.readAt,
    createdAt: item.createdAt
  };
}

async function populateSender(item) {
  if (item.sender) await Notification.populate(item, { path: "sender", select: "name avatar" });
  return item;
}

function canDeliverExternally(user) {
  return Boolean(user && user.active !== false && user.status === "active" && user.permissions?.login !== false);
}

async function deliverEmail(user, payload) {
  if (!user?.email || !canDeliverExternally(user)) return;
  try {
    await require("./email").send({
      to: user.email,
      subject: payload.title,
      text: [payload.message, payload.data?.url ? String(payload.data.url) : ""].filter(Boolean).join("\n\n")
    });
  } catch (error) {
    logger.warn("notification.email_delivery_failed", {
      userId: String(user._id || ""),
      code: error.code,
      statusCode: error.statusCode
    });
  }
}

// Assign the cursor at the end of the insert transaction. The per-recipient
// clock serializes commits across workers and keeps the existing millis:id protocol.
async function store(values, dedupeKey, ordered) {
  const user = values.user;
  if (dedupeKey !== undefined) {
    if (typeof dedupeKey !== "string" || !dedupeKey.length || dedupeKey.length > 200)
      throw new TypeError("Invalid notification deduplication key");
  }
  if (ordered || dedupeKey !== undefined) await Notification.init();
  async function insert(session) {
    let item;
    if (dedupeKey !== undefined) {
      const result = await Notification.findOneAndUpdate(
        { user, dedupeKey },
        { $setOnInsert: { ...values, dedupeKey, createdAt: new Date(), updatedAt: new Date() } },
        {
          upsert: true,
          returnDocument: "after",
          runValidators: true,
          includeResultMetadata: true,
          timestamps: false,
          session
        }
      );
      item = result.value;
      if (result.lastErrorObject.updatedExisting) return { item, replayed: true };
    } else if (session) {
      [item] = await Notification.create([values], { session });
    } else {
      item = await Notification.create(values);
    }
    if (session) {
      const clock = await Notification.db.collection("users").findOneAndUpdate(
        { _id: item.user },
        [
          {
            $set: { notifyVnClock: { $max: ["$$NOW", { $add: [{ $ifNull: ["$notifyVnClock", new Date(0)] }, 1] }] } }
          }
        ],
        { session, projection: { notifyVnClock: 1 }, returnDocument: "after" }
      );
      if (!clock) throw new AppError(404, "errors.not_found");
      const stamp = clock.notifyVnClock;
      await Notification.collection.updateOne(
        { _id: item._id },
        { $set: { createdAt: stamp, updatedAt: stamp } },
        { session }
      );
      item.set({ createdAt: stamp, updatedAt: stamp }, null, { overwriteImmutable: true });
    }
    return { item, replayed: false };
  }
  try {
    return await (ordered ? require("./optionalTransaction")(Notification.db, insert) : insert(null));
  } catch (error) {
    if (error.code !== 11000 || dedupeKey === undefined) throw error;
    const item = await Notification.findOne({ user, dedupeKey });
    if (!item) throw error;
    return { item, replayed: true };
  }
}
async function create({
  userId,
  senderId = null,
  type = "info",
  category,
  titleKey = "notifications.system_title",
  messageKey = "notifications.system_message",
  title = "",
  message = "",
  params = {},
  data = {},
  lang = "vi",
  dedupeKey,
  taskScope,
  journalScope,
  skipEmail = false,
  skipPush = false,
  forceInApp = false
}) {
  const safeCategory = category || (senderId ? "messages" : "system");
  if (!preferences.CATEGORIES.includes(safeCategory)) throw new TypeError("Invalid notification category");

  const recipient = await preferences.resolve(userId);
  const channel = recipient.preferences[safeCategory];
  if ((taskScope || journalScope) && channel.inApp !== true) return null;
  const values = {
    user: userId,
    source: senderId ? "user" : "system",
    sender: senderId,
    type,
    category: safeCategory,
    visible: channel.inApp === true || forceInApp === true,
    titleKey,
    messageKey,
    title,
    message,
    params,
    data,
    ...(taskScope ? { taskScope } : {}),
    ...(journalScope ? { journalScope } : {})
  };

  const ordered =
    values.visible &&
    !senderId &&
    !data?.approvalId &&
    ((type === "notifyvn" && safeCategory === "messages") || ["system", "addons"].includes(safeCategory));
  const { item, replayed } = await store(values, dedupeKey, ordered);
  if (replayed) return serialize(await populateSender(item), lang);
  if (
    !senderId &&
    !journalScope &&
    !taskScope &&
    !data?.zaloBudget &&
    !data?.telegramBudget &&
    type !== "notifyvn" &&
    (safeCategory !== "messages" || data?.approvalId)
  )
    require("./zaloBot/signals").emit("personal", {
      owner: userId,
      category: data?.approvalId ? "security" : safeCategory,
      titleKey,
      ref: String(item._id)
    });

  const payload = serialize(await populateSender(item), lang);
  if (values.visible)
    await realtime.emit(realtime.userChannel(userId), "notification:new", taskScope || journalScope ? {} : payload);

  if (
    values.visible &&
    !senderId &&
    !data?.approvalId &&
    (type === "notifyvn" || ["system", "addons"].includes(safeCategory))
  ) {
    require("./notifyVnFcm").signal(userId);
  }

  if (channel.email === true && !skipEmail) await deliverEmail(recipient.user, payload);

  if (channel.push === true && !skipPush && canDeliverExternally(recipient.user)) {
    try {
      await require("./push").deliver(userId, { category: safeCategory, notification: item });
    } catch (error) {
      logger.warn("push.dispatch_failed", { code: error.code, statusCode: error.statusCode });
    }
  }

  return payload;
}

async function list(userId, lang, { limit = 30, unreadOnly = false } = {}, user) {
  const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const query = visibleTo(userId, user);
  if (unreadOnly) query.readAt = null;
  const items = await Notification.find(query)
    .sort({ createdAt: -1 })
    .limit(safeLimit)
    .populate("sender", "name avatar")
    .lean();
  return (await approvalStates(items, userId)).map(item => serialize(item, lang));
}

async function markRead(userId, id, user, read = true) {
  const item = await Notification.findOneAndUpdate(
    { _id: id, ...visibleTo(userId, user) },
    { $set: { readAt: read ? new Date() : null } },
    { returnDocument: "after" }
  );
  if (item) await refreshInbox(userId);
  return item;
}

async function refreshInbox(userId) {
  await realtime.emit(realtime.userChannel(userId), "notifications:refresh", {}).catch(error => {
    logger.warn("notification.refresh_failed", { code: error.code });
  });
}

async function markAllRead(userId, user) {
  const result = await Notification.updateMany(
    { ...visibleTo(userId, user), readAt: null },
    { $set: { readAt: new Date() } }
  );
  if (result.modifiedCount) await refreshInbox(userId);
  return result;
}

// Search literal text and the localized templates used by core producers.
// Never match a stored login approval body that serialize() would redact.
function searchFilter(value, lang) {
  if (value === undefined || value === "") return {};
  if (typeof value !== "string" || value.length > 100 || value.includes("\0"))
    throw new AppError(400, "errors.validation");
  const text = value.trim();
  if (!text) return {};
  const pattern = new RegExp(validation.escapeRegex(text), "i");
  const keys = [
    "notifications.system_title",
    "notifications.system_message",
    ...Object.keys(i18n.baseDictionary("vi").notifications)
      .filter(key => key.startsWith("task_"))
      .map(key => "notifications." + key),
    "admin_journal_v2.test_alert",
    "admin_journal_v2.test_alert_message",
    "admin_journal_v2.alert_message",
    ...require("./journalAlerts").eventNames.map(event => "admin_journal_v2.alert_" + event),
    "login_security.request_title",
    "login_security.request_message"
  ];
  const translations = i18n.bundle(lang, keys);
  const matches = keys.filter(key => pattern.test(translations[key]));
  const approval = {
    $or: [{ "data.approvalId": { $exists: true } }, { source: { $ne: "user" }, title: "Yêu cầu phê duyệt đăng nhập" }]
  };
  const messages = [{ message: pattern }];
  const alternatives = [{ title: pattern }];
  if (matches.length) {
    alternatives.push({ title: { $in: [null, ""] }, titleKey: { $in: matches } });
    messages.push({ message: { $in: [null, ""] }, messageKey: { $in: matches } });
    if (matches.includes("login_security.request_message") || matches.includes("login_security.request_title"))
      alternatives.push(approval);
  }
  alternatives.push({ $nor: [approval], $or: messages });
  return { $or: alternatives };
}

async function inbox(userId, lang, params = {}, user) {
  const apiPagination = require("./apiPagination");
  const { limit, before } = apiPagination.parse(params, { defaultLimit: 20, maxLimit: 50 });
  if (
    params.category !== undefined &&
    !["security", "account", "system", "messages", "addons"].includes(params.category)
  )
    throw new AppError(400, "errors.validation");
  if (params.important !== undefined && !["0", "1"].includes(params.important))
    throw new AppError(400, "errors.validation");
  if (params.unread !== undefined && !["0", "1"].includes(params.unread)) throw new AppError(400, "errors.validation");
  if (params.important === "1" && params.category) throw new AppError(400, "errors.validation");
  const count = limit;
  const important = params.important === "1" ? { category: { $in: ["security", "system"] } } : {};
  const query = {
    ...visibleTo(userId, user),
    ...searchFilter(params.q, lang),
    ...(params.unread === "1" ? { readAt: null } : {}),
    ...(before ? { _id: { $lt: before } } : {}),
    ...(params.category ? { category: params.category } : {}),
    ...important
  };
  const [items, unread] = await Promise.all([
    Notification.find(query)
      .sort({ _id: -1 })
      .limit(count + 1)
      .populate("sender", "name avatar")
      .lean(),
    Notification.countDocuments({
      ...visibleTo(userId, user),
      readAt: null,
      ...important
    })
  ]);
  return {
    items: (await approvalStates(items.slice(0, count), userId)).map(item => serialize(item, lang)),
    unread,
    nextCursor: items.length > count ? String(items[count - 1]._id) : null,
    ...(params.cursor !== undefined || params.category !== undefined ? { hasMore: items.length > count } : {})
  };
}

async function discard(req, id) {
  return require("./trash").discard(
    "core.notifications",
    { _id: new (require("mongoose").Types.ObjectId)(String(id)) },
    req,
    true
  );
}
module.exports = { visibleTo, create, inbox, list, markRead, markAllRead, serialize, discard };
