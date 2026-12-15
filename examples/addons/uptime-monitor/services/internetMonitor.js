module.exports = host => {
  /** Background monitors for user-facing Internet utility addons. */
  const { InternetMonitor, User } = host.models;

  const { manager, notification, logger, AppError, validation } = host.services;
  const internet = host.tools;

  let timer = null;
  let ticking = false;
  let stopped = true;
  const checks = new Set();
  const ticks = new Set();

  function name(value) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > 120)
      throw new AppError(400, "errors.validation");
    return value.trim();
  }

  function interval(value) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > 1440) throw new AppError(400, "errors.validation");
    return number;
  }

  async function target(value) {
    const parsed = internet.safeHttpUrl(value);
    await internet.resolveHost(parsed.hostname);
    return parsed.toString();
  }

  function serialize(item) {
    return {
      id: String(item._id),
      kind: item.kind,
      name: item.name,
      target: item.target,
      intervalMinutes: item.intervalMinutes,
      enabled: item.enabled,
      nextRunAt: item.nextRunAt,
      lastRunAt: item.lastRunAt,
      lastStatus: item.lastStatus,
      lastStatusCode: item.lastStatusCode,
      lastDurationMs: item.lastDurationMs,
      lastMessage: item.lastMessage,
      history: item.history || [],
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    };
  }

  async function owned(owner, id) {
    validation.objectId(id);
    const item = await InternetMonitor.findOne({ _id: id, owner });
    if (!item) throw new AppError(404, "internet_tools.monitor_not_found");
    return item;
  }

  async function list(owner, kind = "uptime") {
    const items = await InternetMonitor.find({ owner, kind }).sort({ createdAt: -1 }).limit(100).lean();
    return items.map(serialize);
  }

  async function create(owner, input = {}) {
    const cleanTarget = await target(input.target);
    const item = await InternetMonitor.create({
      owner,
      kind: "uptime",
      name: name(input.name),
      target: cleanTarget,
      intervalMinutes: interval(input.intervalMinutes || 5),
      enabled: input.enabled !== false,
      nextRunAt: new Date()
    });
    return serialize(item);
  }

  async function update(owner, id, input = {}) {
    const item = await owned(owner, id);
    if (input.name !== undefined) item.name = name(input.name);
    if (input.target !== undefined) item.target = await target(input.target);
    if (input.intervalMinutes !== undefined) item.intervalMinutes = interval(input.intervalMinutes);
    if (typeof input.enabled === "boolean") item.enabled = input.enabled;
    item.nextRunAt = item.enabled ? new Date() : null;
    await item.save();
    return serialize(item);
  }

  async function remove(owner, id) {
    const item = await owned(owner, id);
    await InternetMonitor.deleteOne({ _id: item._id, owner });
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

  function execute(id, options = {}) {
    if (stopped) return Promise.resolve(null);
    const pending = checkTarget(id, options);
    checks.add(pending);
    pending.finally(() => checks.delete(pending)).catch(() => {});
    return pending;
  }
  async function checkTarget(id, { force = false } = {}) {
    const item = await InternetMonitor.findOneAndUpdate(
      { _id: id, running: false },
      { $set: { running: true } },
      { returnDocument: "after" }
    );
    if (!item) return null;

    const previous = item.lastStatus;
    const now = new Date();
    let status = "down";
    let statusCode = null;
    let durationMs = null;
    let message = "";

    try {
      const result = await internet.httpInspect(item.target, { maxRedirects: 5, maxBytes: 4096 });
      statusCode = result.statusCode;
      durationMs = result.totalDurationMs;
      status = statusCode >= 200 && statusCode < 500 ? "up" : "down";
      message = "HTTP " + statusCode + (result.finalUrl !== item.target ? " · " + result.finalUrl : "");
    } catch (error) {
      status = "down";
      message = String(error.i18nKey || error.message || "Check failed").slice(0, 500);
    }

    const nextRunAt = item.enabled ? new Date(now.getTime() + Math.max(1, item.intervalMinutes) * 60000) : null;
    const history = {
      at: now,
      status,
      statusCode,
      durationMs,
      message
    };

    const updated = await InternetMonitor.findByIdAndUpdate(
      item._id,
      {
        $set: {
          running: false,
          lastRunAt: now,
          lastStatus: status,
          lastStatusCode: statusCode,
          lastDurationMs: durationMs,
          lastMessage: message,
          nextRunAt
        },
        $push: { history: { $each: [history], $slice: -50 } }
      },
      { returnDocument: "after" }
    );

    if (!force && previous !== "unknown" && previous !== status) {
      await notification
        .create({
          userId: item.owner,
          type: status === "up" ? "success" : "warning",
          title: "Uptime Monitor",
          message:
            item.name +
            " · " +
            (status === "up" ? "UP" : "DOWN") +
            (statusCode ? " · HTTP " + statusCode : "") +
            " · " +
            item.target,
          data: { monitorId: String(item._id), status, target: item.target }
        })
        .catch(error => logger.warn("internet_monitor.notification_failed", { monitorId: String(item._id), error }));
    }

    return updated ? serialize(updated) : null;
  }

  async function runNow(owner, id) {
    const item = await owned(owner, id);
    const result = await execute(item._id, { force: true });
    if (!result) throw new AppError(409, "internet_tools.monitor_busy");
    return result;
  }

  function tick() {
    if (stopped || ticking) return Promise.resolve();
    const pending = scan();
    ticks.add(pending);
    pending.finally(() => ticks.delete(pending)).catch(() => {});
    return pending;
  }
  async function scan() {
    ticking = true;
    try {
      let addon;
      try {
        addon = await manager.get("uptime-monitor");
      } catch {
        return;
      }
      if (!addon.enabled) return;

      const due = await InternetMonitor.find({
        kind: "uptime",
        enabled: true,
        running: false,
        $or: [{ nextRunAt: null }, { nextRunAt: { $lte: new Date() } }]
      })
        .sort({ nextRunAt: 1 })
        .limit(20);

      for (const item of due) {
        if (stopped) break;
        if (!(await allowedOwner(item, addon))) {
          item.nextRunAt = new Date(Date.now() + Math.max(1, item.intervalMinutes) * 60000);
          await item.save();
          continue;
        }
        execute(item._id).catch(error =>
          logger.error("internet_monitor.execute_failed", { monitorId: String(item._id), error })
        );
      }
    } finally {
      ticking = false;
    }
  }

  async function init() {
    stopped = false;
    await InternetMonitor.updateMany({ running: true }, { $set: { running: false } });
    if (!timer) {
      timer = setInterval(() => tick().catch(error => logger.error("internet_monitor.tick_failed", { error })), 30000);
      timer.unref?.();
    }
    await tick();
  }

  async function stop() {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
    await Promise.allSettled([...ticks]);
    await Promise.allSettled([...checks]);
  }

  async function removeAddon() {
    return InternetMonitor.deleteMany({ kind: "uptime" });
  }

  return { list, create, update, remove, runNow, tick, init, stop, serialize, removeAddon };
};
