module.exports = host => {
  const crypto = require("node:crypto");
  const { DnsSslMonitor, User } = host.models;
  const { manager, notification, logger, AppError, validation } = host.services;
  const tools = host.tools;

  let timer = null;
  let stopped = true;
  let ticking = false;
  const pending = new Set();

  function cleanName(value) {
    const text = String(value || "").trim();
    if (!text || text.length > 120) throw new AppError(400, "errors.validation");
    return text;
  }

  function cleanInterval(value) {
    const number = Number(value || 60);
    if (!Number.isInteger(number) || number < 5 || number > 1440) throw new AppError(400, "errors.validation");
    return number;
  }

  async function cleanDomain(value) {
    const domain = tools.domain(value);
    await tools.resolveHost(domain);
    return domain;
  }

  function issuerText(value) {
    if (!value || typeof value !== "object") return "";
    return Object.values(value)
      .filter(item => typeof item === "string" || typeof item === "number")
      .join(", ")
      .slice(0, 500);
  }

  function snapshot(dnsResult, sslResult) {
    const dns = {
      a: [...(dnsResult.records?.A || [])].sort(),
      aaaa: [...(dnsResult.records?.AAAA || [])].sort(),
      ns: [...(dnsResult.records?.NS || [])].sort()
    };
    const certificate = sslResult.certificate || {};
    const validTo = certificate.validTo || "";
    const expires = Date.parse(validTo);
    const daysRemaining = Number.isFinite(expires) ? Math.ceil((expires - Date.now()) / 86400000) : null;
    const ssl = {
      authorized: sslResult.authorized === true,
      fingerprint256: certificate.fingerprint256 || "",
      validFrom: certificate.validFrom || "",
      validTo,
      issuer: issuerText(certificate.issuer),
      daysRemaining
    };
    const signature = crypto
      .createHash("sha256")
      .update(JSON.stringify({ dns, ssl: { ...ssl, daysRemaining: undefined } }))
      .digest("hex");
    return { dns, ssl, signature };
  }

  function serialize(item) {
    return {
      id: String(item._id),
      name: item.name,
      domain: item.domain,
      intervalMinutes: item.intervalMinutes,
      enabled: item.enabled,
      nextRunAt: item.nextRunAt,
      lastRunAt: item.lastRunAt,
      status: item.status,
      lastMessage: item.lastMessage,
      dns: item.dns,
      ssl: item.ssl,
      history: item.history || [],
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    };
  }

  async function owned(owner, id) {
    validation.objectId(id);
    const item = await DnsSslMonitor.findOne({ _id: id, owner });
    if (!item) throw new AppError(404, "addons.not_found");
    return item;
  }

  async function list(owner) {
    return (await DnsSslMonitor.find({ owner }).sort({ createdAt: -1 }).limit(100).lean()).map(serialize);
  }

  async function create(owner, input = {}) {
    const item = await DnsSslMonitor.create({
      owner,
      name: cleanName(input.name),
      domain: await cleanDomain(input.domain),
      intervalMinutes: cleanInterval(input.intervalMinutes),
      enabled: input.enabled !== false,
      nextRunAt: new Date()
    });
    return serialize(item);
  }

  async function update(owner, id, input = {}) {
    const item = await owned(owner, id);
    if (input.name !== undefined) item.name = cleanName(input.name);
    if (input.domain !== undefined) {
      item.domain = await cleanDomain(input.domain);
      item.signature = "";
      item.status = "unknown";
    }
    if (input.intervalMinutes !== undefined) item.intervalMinutes = cleanInterval(input.intervalMinutes);
    if (typeof input.enabled === "boolean") item.enabled = input.enabled;
    item.nextRunAt = item.enabled ? new Date() : null;
    await item.save();
    return serialize(item);
  }

  async function remove(owner, id) {
    const item = await owned(owner, id);
    await DnsSslMonitor.deleteOne({ _id: item._id, owner });
    return { deleted: true, id: String(item._id) };
  }

  async function allowedOwner(item, addon) {
    const user = await User.findById(item.owner).select("role active status permissions").lean();
    return Boolean(
      user &&
      user.active !== false &&
      user.status === "active" &&
      user.permissions?.login !== false &&
      manager.allowed(addon, user)
    );
  }

  function notify(item, type, message) {
    return notification
      .create({
        userId: item.owner,
        type: type === "recovery" ? "success" : "warning",
        title: "DNS / SSL Monitor",
        message: item.name + " · " + message,
        data: { monitorId: String(item._id), domain: item.domain, event: type }
      })
      .catch(error => logger.warn("dns_ssl_monitor.notification_failed", { monitorId: String(item._id), error }));
  }

  async function check(id, { manual = false } = {}) {
    const item = await DnsSslMonitor.findOneAndUpdate(
      { _id: id, running: false },
      { $set: { running: true } },
      { returnDocument: "after" }
    );
    if (!item) return null;

    const previousStatus = item.status;
    const previousSignature = item.signature;
    const now = new Date();
    let status = "ok";
    let lastMessage = "";
    let current = null;
    let eventType = "check";

    try {
      const [dnsResult, sslResult] = await Promise.all([
        tools.domainDns(item.domain),
        tools.sslCheck(item.domain, 443)
      ]);
      current = snapshot(dnsResult, sslResult);
      if (previousStatus === "error") {
        eventType = "recovery";
        lastMessage = "Monitoring recovered";
      } else if (previousSignature && previousSignature !== current.signature) {
        eventType = "change";
        lastMessage = "DNS or SSL certificate changed";
      } else {
        lastMessage = "No DNS/SSL change";
      }
      if (current.ssl.daysRemaining !== null && current.ssl.daysRemaining <= 30)
        lastMessage += " · SSL " + current.ssl.daysRemaining + " days remaining";
    } catch (error) {
      status = "error";
      eventType = "error";
      lastMessage = String(error.i18nKey || error.message || "Check failed").slice(0, 1000);
    }

    const expiryThresholds = new Set([14, 7, 3, 1, 0]);
    const expiryAlert =
      current?.ssl?.daysRemaining != null &&
      expiryThresholds.has(current.ssl.daysRemaining) &&
      item.lastExpiryAlertDays !== current.ssl.daysRemaining;

    const set = {
      running: false,
      lastRunAt: now,
      nextRunAt: item.enabled ? new Date(now.getTime() + item.intervalMinutes * 60000) : null,
      status,
      lastMessage,
      ...(expiryAlert
        ? { lastExpiryAlertDays: current.ssl.daysRemaining }
        : current?.ssl?.daysRemaining > 14
          ? { lastExpiryAlertDays: null }
          : {})
    };
    if (current) {
      set.signature = current.signature;
      set.dns = current.dns;
      set.ssl = current.ssl;
    }

    const updated = await DnsSslMonitor.findByIdAndUpdate(
      item._id,
      {
        $set: set,
        $push: {
          history: {
            $each: [{ at: now, type: eventType, message: lastMessage }],
            $slice: -50
          }
        }
      },
      { returnDocument: "after" }
    );

    if (!manual) {
      if (eventType === "change") await notify(item, "change", lastMessage);
      if (eventType === "error" && previousStatus !== "error")
        await notify(item, "error", "Check failed · " + lastMessage);
      if (eventType === "recovery") await notify(item, "recovery", "Monitoring recovered");
      if (expiryAlert) await notify(item, "change", "SSL expires in " + current.ssl.daysRemaining + " days");
    }
    return updated ? serialize(updated) : null;
  }

  function execute(id, options) {
    if (stopped) return Promise.resolve(null);
    const task = check(id, options);
    pending.add(task);
    task.finally(() => pending.delete(task)).catch(() => {});
    return task;
  }

  async function runNow(owner, id) {
    const item = await owned(owner, id);
    const result = await execute(item._id, { manual: true });
    if (!result) throw new AppError(409, "addons.busy");
    return result;
  }

  async function scan() {
    if (stopped || ticking) return;
    ticking = true;
    try {
      let addon;
      try {
        addon = await manager.get(host.id);
      } catch {
        return;
      }
      if (!addon.enabled) return;
      const due = await DnsSslMonitor.find({
        enabled: true,
        running: false,
        $or: [{ nextRunAt: null }, { nextRunAt: { $lte: new Date() } }]
      })
        .sort({ nextRunAt: 1 })
        .limit(20);
      for (const item of due) {
        if (stopped) break;
        if (!(await allowedOwner(item, addon))) {
          item.nextRunAt = new Date(Date.now() + item.intervalMinutes * 60000);
          await item.save();
          continue;
        }
        execute(item._id).catch(error =>
          logger.error("dns_ssl_monitor.check_failed", { monitorId: String(item._id), error })
        );
      }
    } finally {
      ticking = false;
    }
  }

  async function init() {
    stopped = false;
    await DnsSslMonitor.updateMany({ running: true }, { $set: { running: false } });
    if (!timer) {
      timer = setInterval(() => scan().catch(error => logger.error("dns_ssl_monitor.tick_failed", { error })), 60000);
      timer.unref?.();
    }
    await scan();
  }

  async function stop() {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
    await Promise.allSettled([...pending]);
  }

  async function removeData() {
    await DnsSslMonitor.deleteMany({});
    return true;
  }

  return { list, create, update, remove, runNow, init, stop, removeData };
};
