"use strict";
const { forChannels } = require("./channels");
const { brand } = require("./common");
const { id, hash, day, unwrap, personal } = require("./common");
const authorizeByChannel = require("./authorize");
const outboxByChannel = require("./outbox");
const webhookByChannel = require("./webhook");
const linksByChannel = require("./links");
const commands = require("./commands");
const templates = require("./templates");
const signalsByChannel = require("./signals");
const queue = require("../jobQueue");
const logger = require("../logger");
const writes = require("../backgroundWrites");
const telemetry = require("./waitTelemetry");

module.exports = forChannels(({ channel, label, models, select }) => {
  const { Bot, Target, Inbox, Meter } = models;
  const { authorize, actor } = select(authorizeByChannel);
  const outbox = select(outboxByChannel);
  const webhook = select(webhookByChannel);
  const links = select(linksByChannel);
  const { events, change } = select(signalsByChannel);
  const labels = {
    login: ["Bảo mật đăng nhập", "Sign-in security"],
    account: ["Tài khoản", "Account"],
    commerce: ["Đơn hàng", "Orders"],
    wallet: ["Giao dịch ví", "Wallet"],
    system: ["Hệ thống", "System"],
    addons: ["Tiện ích", "Addons"],
    capacity: ["Tài nguyên VPS", "Server resources"],
    incident: ["Giám sát vận hành", "Operations"],
    security: ["Phòng thủ", "Defense"],
    desk: ["Số vấn đề trong báo cáo MCP", "MCP report issues"],
    addon: ["Sự kiện tiện ích", "Addon events"]
  };
  const warn = () => logger.warn(channel + ".worker_failed");
  function tracked(fn) {
    return (...args) => {
      if (!enabled && nextCheck > Date.now()) return;
      void writes.run(() => fn(...args)).catch(warn);
    };
  }
  function quiet(bot, now = Date.now()) {
    const a = bot.quietStart,
      b = bot.quietEnd;
    const h = new Date(now + 7 * 3600000).getUTCHours();
    return a >= 0 && b >= 0 && (a < b ? h >= a && h < b : h >= a || h < b) && a !== b;
  }
  const topicLabel = (bot, key) => brand() + " · " + labels[key][bot.language === "en" ? 1 : 0];
  async function notifyOwner(bot, mark) {
    if (!(await outbox.count("mark." + outbox.budget(bot) + "." + mark, 1, new Date(Date.now() + 40 * day)))) return;
    await require("../notification").create({
      userId: bot.owner,
      title: brand() + " · " + label + " Bot",
      message: bot.name + " · " + mark + "%",
      dedupeKey: channel + "." + outbox.budget(bot) + "." + mark,
      data: { [channel + "Budget"]: true }
    });
  }
  async function failed(bot, row) {
    if (row.source !== "alert" || bot.fallback === "none" || String(row.owner) !== String(bot.owner)) return;
    const dest = await outbox.destination(row);
    if (!dest || !(await authorize(row, dest))) return;
    const user = await require("../../models/User")
      .findById(bot.owner)
      .select("email emailVerification telegram.linkedAt +telegram.chatId")
      .lean();
    const text =
      bot.language === "vi"
        ? "Có cảnh báo vận hành chưa gửi được qua " + label + ". Xem nhật ký trên trang quản trị."
        : "An operations alert could not be sent via " + label + ". Check your admin log.";
    if (bot.fallback === "push") await require("../push").deliver(bot.owner, { category: "system" });
    if (bot.fallback === "email" && user.email && user.emailVerification?.verified)
      await require("../email").send({ to: user.email, subject: brand() + " · " + label + " Bot", text });
    if (bot.fallback === "telegram" && user.telegram?.linkedAt && user.telegram.chatId)
      await require("../telegram").sendMessage(user.telegram.chatId, text);
  }
  async function deliver({ requestId }, lease) {
    const allowed = async (row, dest) => {
      lease?.assertLease();
      const ok = await authorize(row, dest);
      lease?.assertLease();
      return ok;
    };
    await outbox.processOne(requestId, {
      authorize: allowed,
      notify: (b, m) => void notifyOwner(b, m).catch(warn),
      failed
    });
  }
  async function incoming(row) {
    const bot = await Bot.findOne({ _id: row.bot, revision: row.revision }).select("+token").lean();
    if (!links.current(bot)) return;
    const msg = unwrap(row.body);
    const senderKey = hash(bot._id, msg.from);
    if (
      !(await outbox.count("in." + senderKey + "." + Math.floor(Date.now() / 60000), 10, new Date(Date.now() + 120000)))
    )
      return;
    if (/^\/(link|bind) /.test(msg.text)) {
      const owner = await links.bind(bot, msg);
      if (owner) change(owner);
      return;
    }
    if (msg.kind !== "PRIVATE") return;
    const key = commands.intent(msg.text, bot);
    if (!key || !bot.actions.includes(key)) return;
    const target = await Target.findOne({
      bot: bot._id,
      senderKey,
      chatKey: hash(bot._id, msg.chat),
      kind: "PRIVATE",
      state: "active"
    }).lean();
    if (!target || (!bot.privateLink && !links.own(bot, target.owner))) return;
    const user = await actor(target.owner);
    if (!commands.allowed(user, bot, key)) return;
    const text = await commands.answer(user, bot, key);
    await outbox.record({
      bot,
      target,
      source: "command",
      eventId: row._id,
      topic: key,
      payload: { text },
      proof: msg.text.startsWith("/ask ") ? { local: true } : null
    });
  }
  async function drain() {
    const now = new Date();
    for (let i = 0; i < 20; i++) {
      const row = await Inbox.findOneAndUpdate(
        { state: "queued", expires: { $gt: now } },
        { $set: { state: "claimed" } },
        { sort: { createdAt: 1 } }
      )
        .select("+body")
        .lean();
      if (!row) break;
      try {
        await incoming(row);
      } catch {
        warn();
      }
      await Inbox.updateOne({ _id: row._id }, { $unset: { body: 1 }, $set: { state: "done" } });
    }
  }
  async function privateEvent({ owner, category, titleKey, ref }) {
    const key =
      { "shop.orders": "commerce", "deposits.title": "wallet", "wallet.notice_title": "wallet" }[titleKey] ||
      (category === "security" ? "login" : category);
    if (!personal.includes(key)) return;
    const targets = await Target.find({ owner, kind: "PRIVATE", state: "active", topics: key }).lean();
    for (const target of targets) {
      const bot = await Bot.findById(target.bot).lean();
      if (!links.current(bot) || (!links.own(bot, owner) && !bot.privateLink) || (key !== "login" && quiet(bot)))
        continue;
      await outbox.record({
        bot,
        target,
        source: "personal",
        eventId: ref,
        topic: key,
        payload: {
          text:
            topicLabel(bot, key) +
            (bot.language === "vi" ? " · Xem thông báo trong tài khoản." : " · Open your account notifications.")
        }
      });
    }
  }
  async function transition(bot, target, key, active, scope) {
    const _id = "state." + hash(target._id, key, scope);
    // One notification for incident onset, one for recovery. Never announce an initial healthy snapshot.
    const before = await Meter.findOneAndUpdate(
      { _id },
      { $set: { count: active ? 1 : 0, expires: new Date(Date.now() + 30 * day) } },
      { upsert: true, returnDocument: "before" }
    ).lean();
    if (Boolean(before?.count) === active) return;
    const status =
      bot.language === "vi" ? (active ? "Cần kiểm tra" : "Đã phục hồi") : active ? "Check required" : "Recovered";
    return { text: topicLabel(bot, key) + " · " + status, eventId: id() };
  }
  async function alerts(event) {
    const { topic } = event;
    if (!topic) return;
    const filter = {
      kind: "GROUP",
      state: "active",
      topics: topic,
      ...(event.owner ? { owner: event.owner } : {}),
      ...(event.addon ? { addon: event.addon, addonVersion: event.digest } : {}),
      ...(event.agent ? { agent: event.agent } : {})
    };
    const targets = Target.find(filter).lean().cursor();
    for await (const target of targets) {
      try {
        const bot = await Bot.findById(target.bot).lean();
        if (!links.current(bot) || !bot.groups || (!["security", "incident"].includes(topic) && quiet(bot))) continue;
        let data;
        if (event.task) {
          if (
            !event.task.finishedAt ||
            Date.now() - new Date(event.task.finishedAt).getTime() > 300000 ||
            event.task.finishedAt < target.verifiedAt
          )
            continue;
          const item = templates.project(await actor(target.owner), event.task, bot.language);
          data = { ...item, eventId: item.shared, proof: { taskId: item.taskId } };
        } else if (topic === "desk" || topic === "addon") {
          data = { text: topicLabel(bot, topic) + " · " + event.count, eventId: event.eventId, proof: event.proof };
        } else {
          const active = topic === "capacity" ? ["cpu", "ram", "disk"].some(k => event[k] >= bot[k]) : event.active;
          if (!active && topic === "capacity" && ![event.cpu, event.ram, event.disk].every(Number.isFinite)) continue;
          data = await transition(bot, target, topic, active, event.scope);
        }
        if (data)
          await outbox.record({
            bot,
            target,
            source: "alert",
            topic,
            eventId: data.eventId,
            payload: { text: data.text },
            shared: data.shared,
            proof: data.proof
          });
      } catch {
        warn();
      }
    }
  }
  function monitor({ checks, issues, source }) {
    const os = require("node:os");
    const cpu = Math.round((100 * os.loadavg()[0]) / Math.max(1, os.availableParallelism()));
    const scope = hash(source);
    return Promise.all([
      alerts({ topic: "capacity", cpu, ram: checks.memory?.value, disk: checks.disk?.value, scope }),
      alerts({ topic: "incident", scope, active: issues.some(k => !["disk_usage", "memory_usage"].includes(k)) })
    ]);
  }
  let timer,
    loop,
    enabled = false,
    nextCheck = 0,
    lastRecovery = 0;
  async function tick() {
    if (Date.now() >= nextCheck) {
      enabled = Boolean(await Bot.exists({ active: true }));
      nextCheck = Date.now() + (enabled ? 30000 : 60000);
    }
    if (!enabled && !(await models.Delivery.exists({ state: { $in: ["queued", "pending_approval", "sending"] } })))
      return;
    await writes.run(async () => {
      if (enabled) await Promise.all([drain(), webhook.drain(), channel === "zalo" && telemetry.monitor()]);
      if (channel === "telegram" && enabled) await require("../telegramBot/dispatch").tick();
      if (Date.now() - lastRecovery >= (enabled ? 10000 : 60000)) {
        await outbox.recover();
        lastRecovery = Date.now();
      }
    });
  }
  const handlers = {
    changed: owner => {
      nextCheck = 0;
      require("../realtime").emitLocalUser(String(owner), channel + ":changed", {});
    },
    personal: tracked(privateEvent),
    task: task => {
      const topic = templates.classify(task);
      if (topic) tracked(alerts)({ topic, task });
    },
    monitor: tracked(monitor),
    alert: tracked(alerts)
  };
  function start() {
    if (timer) return;
    queue.register(outbox.job, deliver);
    for (const [event, handler] of Object.entries(handlers)) events.on(event, handler);
    timer = setInterval(() => {
      if (!loop && (enabled || Date.now() >= nextCheck))
        loop = tick()
          .catch(warn)
          .finally(() => {
            loop = null;
          });
    }, 2000);
    timer.unref();
  }
  async function stop() {
    clearInterval(timer);
    timer = null;
    for (const [name, handler] of Object.entries(handlers)) events.off(name, handler);
    await loop;
  }
  return { start, stop, alerts, privateEvent, drain, quiet, deliver };
});
