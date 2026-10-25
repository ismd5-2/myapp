const net = require("node:net");
const os = require("node:os");
const config = require("./config");
const logger = require("./logger");
const AppError = require("./appError");
const Quarantine = require("../models/SecurityQuarantine");
const DefenseEvent = require("../models/SecurityDefenseEvent");

const WINDOW_MS = 10_000;
const HISTORY_LIMIT = 120;
const AUTH_PATH = /\/(?:auth\/login|login|2fa|forgot|reset|login-approvals)(?:\/|$)/i;

const ipWindows = new Map();
const quarantineCache = new Map();
const history = [];
let globalWindow = freshWindow();
let baselineRps = 0;
let level = "normal";
let previousLevel = "normal";
let stableSince = 0;
let timer = null;
let cleanupPending = false;
let lastCriticalAction = 0;
let cloudflareObservedAt = 0;

function freshWindow(now = Date.now()) {
  return {
    startedAt: now,
    count: 0,
    statuses: { auth: 0, notFound: 0, blocked: 0, server: 0 },
    ips: new Set(),
    attackedIps: new Set()
  };
}

function settings() {
  const number = (key, fallback, min, max) => {
    const value = Number(config.get(key, fallback));
    return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
  };
  return {
    enabled: config.get("security_defense_enabled", true) !== false,
    autoLocal: config.get("security_defense_auto_local", true) !== false,
    perIpRps: number("security_defense_per_ip_rps", 12, 2, 1000),
    globalRps: number("security_defense_global_rps", 80, 10, 100000),
    quarantineMinutes: number("security_defense_quarantine_minutes", 30, 1, 1440),
    recoveryMinutes: number("security_defense_recovery_minutes", 15, 1, 180),
    suspiciousScore: number("security_defense_suspicious_score", 30, 10, 100),
    throttleScore: number("security_defense_throttle_score", 50, 20, 120),
    quarantineScore: number("security_defense_quarantine_score", 70, 30, 150),
    criticalScore: number("security_defense_critical_score", 90, 50, 200),
    allowlist: Array.isArray(config.get("security_defense_allowlist", []))
      ? config.get("security_defense_allowlist", []).map(String).filter(Boolean).slice(0, 200)
      : []
  };
}

async function updateSettings(input = {}) {
  const current = settings();
  const next = {
    enabled: input.enabled === undefined ? current.enabled : input.enabled === true,
    autoLocal: input.autoLocal === undefined ? current.autoLocal : input.autoLocal === true,
    perIpRps: input.perIpRps ?? current.perIpRps,
    globalRps: input.globalRps ?? current.globalRps,
    quarantineMinutes: input.quarantineMinutes ?? current.quarantineMinutes,
    recoveryMinutes: input.recoveryMinutes ?? current.recoveryMinutes,
    suspiciousScore: input.suspiciousScore ?? current.suspiciousScore,
    throttleScore: input.throttleScore ?? current.throttleScore,
    quarantineScore: input.quarantineScore ?? current.quarantineScore,
    criticalScore: input.criticalScore ?? current.criticalScore,
    allowlist: Array.isArray(input.allowlist) ? input.allowlist : current.allowlist
  };

  for (const [field, min, max] of [
    ["perIpRps", 2, 1000],
    ["globalRps", 10, 100000],
    ["quarantineMinutes", 1, 1440],
    ["recoveryMinutes", 1, 180],
    ["suspiciousScore", 10, 100],
    ["throttleScore", 20, 120],
    ["quarantineScore", 30, 150],
    ["criticalScore", 50, 200]
  ]) {
    const value = Number(next[field]);
    if (!Number.isFinite(value) || value < min || value > max) throw new AppError(400, "errors.validation");
    next[field] = value;
  }
  if (!(
    next.suspiciousScore < next.throttleScore &&
    next.throttleScore < next.quarantineScore &&
    next.quarantineScore < next.criticalScore
  ))
    throw new AppError(400, "errors.validation");

  next.allowlist = [...new Set(next.allowlist.map(value => String(value).trim()).filter(Boolean))];
  if (next.allowlist.length > 200 || next.allowlist.some(value => !net.isIP(value)))
    throw new AppError(400, "errors.validation");

  await config.setMany([
    { key: "security_defense_enabled", value: next.enabled, type: "boolean" },
    { key: "security_defense_auto_local", value: next.autoLocal, type: "boolean" },
    { key: "security_defense_per_ip_rps", value: next.perIpRps, type: "number" },
    { key: "security_defense_global_rps", value: next.globalRps, type: "number" },
    { key: "security_defense_quarantine_minutes", value: next.quarantineMinutes, type: "number" },
    { key: "security_defense_recovery_minutes", value: next.recoveryMinutes, type: "number" },
    { key: "security_defense_suspicious_score", value: next.suspiciousScore, type: "number" },
    { key: "security_defense_throttle_score", value: next.throttleScore, type: "number" },
    { key: "security_defense_quarantine_score", value: next.quarantineScore, type: "number" },
    { key: "security_defense_critical_score", value: next.criticalScore, type: "number" },
    { key: "security_defense_allowlist", value: next.allowlist, type: "array" }
  ]);
  return settings();
}

function clientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || "")
    .replace(/^::ffff:/, "")
    .trim();
}

function privateIp(ip) {
  if (!net.isIP(ip)) return true;
  if (ip === "127.0.0.1" || ip === "::1") return true;
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) return true;
  if (/^(fc|fd|fe80):/i.test(ip)) return true;
  return false;
}

function allowed(ip) {
  return privateIp(ip) || settings().allowlist.includes(ip);
}

function ipState(ip, now = Date.now()) {
  let state = ipWindows.get(ip);
  if (!state || now - state.startedAt >= WINDOW_MS) {
    state = {
      startedAt: now,
      count: 0,
      paths: new Set(),
      authFails: 0,
      rateLimited: 0,
      notFound: 0,
      forbidden: 0,
      serverErrors: 0,
      lastPath: "",
      country: "",
      score: 0,
      throttledUntil: 0
    };
    ipWindows.set(ip, state);
  }
  return state;
}

function requestScore(state, policy) {
  const seconds = Math.max(1, (Date.now() - state.startedAt) / 1000);
  const rps = state.count / seconds;
  let score = 0;
  score += Math.min(60, state.authFails * 20);
  score += Math.min(45, state.rateLimited * 15);
  if (state.count >= 20 && (state.notFound + state.forbidden) / state.count >= 0.6) score += 20;
  if (state.paths.size >= 25) score += 20;
  if (rps >= policy.perIpRps) score += 25;
  if (rps >= policy.perIpRps * 2) score += 25;
  if (state.serverErrors >= 5) score += 10;
  return Math.min(200, score);
}

function globalScore(policy) {
  const elapsed = Math.max(1, (Date.now() - globalWindow.startedAt) / 1000);
  const rps = globalWindow.count / elapsed;
  const ratio = baselineRps > 0 ? rps / Math.max(0.1, baselineRps) : 1;
  const bad =
    globalWindow.statuses.auth +
    globalWindow.statuses.notFound +
    globalWindow.statuses.blocked +
    globalWindow.statuses.server;
  const errorRate = globalWindow.count ? bad / globalWindow.count : 0;
  let score = 0;
  if (rps >= policy.globalRps) score += 20;
  if (rps >= policy.globalRps * 2) score += 20;
  if (rps >= policy.globalRps * 4) score += 30;
  if (ratio >= 3 && rps >= 10) score += 25;
  if (ratio >= 6 && rps >= 10) score += 20;
  if (errorRate >= 0.35 && globalWindow.count >= 30) score += 20;
  if (globalWindow.statuses.blocked >= 10) score += 15;
  if (globalWindow.attackedIps.size >= 10) score += 30;
  const attackType =
    globalWindow.statuses.auth >= 10
      ? "auth_abuse"
      : globalWindow.statuses.notFound >= 20
        ? "scanner_bot"
        : rps >= policy.globalRps * 2 && globalWindow.ips.size >= 10
          ? "http_ddos"
          : rps >= policy.globalRps
            ? "traffic_flood"
            : globalWindow.statuses.blocked >= 10
              ? "rate_abuse"
              : "none";
  return {
    score: Math.min(200, score),
    rps: Math.round(rps * 10) / 10,
    ratio: Math.round(ratio * 10) / 10,
    errorRate: Math.round(errorRate * 1000) / 10,
    uniqueIps: globalWindow.ips.size,
    attackedIps: globalWindow.attackedIps.size,
    attackType
  };
}

function scoreLevel(score, policy = settings()) {
  if (score >= policy.criticalScore) return "critical";
  if (score >= policy.quarantineScore) return "attack";
  if (score >= policy.suspiciousScore) return "suspicious";
  return "normal";
}

async function record(type, data = {}) {
  const item = {
    type,
    level: data.level || "info",
    ip: String(data.ip || ""),
    path: String(data.path || "").slice(0, 500),
    score: Number(data.score || 0),
    message: String(data.message || "").slice(0, 500),
    metadata: logger.clean(data.metadata || {})
  };
  await DefenseEvent.create(item).catch(error => logger.warn("security.event_store_failed", { error }));
  require("./realtime").emitLocalPermission?.("security.read", "security:defense", item);
  return item;
}

async function quarantine(
  ip,
  { minutes, reason = "", score = 0, source = "automatic", mode, actor = null, country = "" } = {}
) {
  if (!net.isIP(ip) || allowed(ip)) throw new AppError(400, "errors.validation");
  const policy = settings();
  const duration = Math.max(1, Math.min(1440, Number(minutes) || policy.quarantineMinutes));
  const cf = require("./cloudflareDefense");
  const cfSettings = cf.settings();
  const selectedMode = mode || (cfSettings.edgeQuarantine ? cfSettings.edgeMode : "local");
  let cloudflareRuleId = "";
  const existing = await Quarantine.findOne({ ip }).lean();
  if (existing?.cloudflareRuleId) {
    try {
      await cf.deleteIpRule(existing.cloudflareRuleId);
    } catch (error) {
      logger.warn("security.cloudflare_ip_replace_failed", { error, ip });
      throw error;
    }
  }

  if (selectedMode !== "local" && cfSettings.enabled && cfSettings.hasToken && cfSettings.zoneId) {
    try {
      const rule = await cf.createIpRule(ip, selectedMode);
      cloudflareRuleId = rule.id;
    } catch (error) {
      logger.warn("security.cloudflare_ip_rule_failed", { error, ip });
    }
  }

  const expiresAt = new Date(Date.now() + duration * 60_000);
  const item = await Quarantine.findOneAndUpdate(
    { ip },
    {
      $set: {
        reason: String(reason || "Automatic security quarantine").slice(0, 500),
        score: Math.max(0, Number(score) || 0),
        source,
        mode: cloudflareRuleId ? selectedMode : "local",
        country: String(country || "").slice(0, 8),
        cloudflareRuleId,
        expiresAt,
        createdBy: actor || null
      }
    },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );

  quarantineCache.set(ip, {
    id: String(item._id),
    expiresAt: item.expiresAt.getTime(),
    score: item.score,
    mode: item.mode,
    reason: item.reason
  });

  await record("ip.quarantined", {
    level: score >= policy.criticalScore ? "critical" : "attack",
    ip,
    score,
    message: item.reason,
    metadata: { source, mode: item.mode, expiresAt: item.expiresAt }
  });
  return item.toObject();
}

async function release(ip, { actor = null, automatic = false } = {}) {
  const item = await Quarantine.findOne({ ip }).lean();
  if (!item) {
    quarantineCache.delete(ip);
    return null;
  }

  if (item.cloudflareRuleId) {
    try {
      await require("./cloudflareDefense").deleteIpRule(item.cloudflareRuleId);
    } catch (error) {
      logger.warn("security.cloudflare_ip_release_failed", { error, ip });
      if (automatic) return null;
      throw error;
    }
  }

  await Quarantine.deleteOne({ _id: item._id });
  quarantineCache.delete(ip);
  await record("ip.released", {
    level: automatic ? "recovery" : "info",
    ip,
    message: automatic ? "Automatic quarantine expired" : "Quarantine released by administrator",
    metadata: { actor: actor ? String(actor) : "", previousMode: item.mode }
  });
  return item;
}

async function loadQuarantines() {
  quarantineCache.clear();
  const items = await Quarantine.find({ expiresAt: { $gt: new Date() } }).lean();
  for (const item of items) {
    quarantineCache.set(item.ip, {
      id: String(item._id),
      expiresAt: new Date(item.expiresAt).getTime(),
      score: item.score,
      mode: item.mode,
      reason: item.reason
    });
  }
  return items.length;
}

function currentQuarantine(ip) {
  const item = quarantineCache.get(ip);
  if (!item) return null;
  if (item.expiresAt <= Date.now()) {
    quarantineCache.delete(ip);
    release(ip, { automatic: true }).catch(() => {});
    return null;
  }
  return item;
}

async function evaluateIp(ip, state) {
  const policy = settings();
  state.score = requestScore(state, policy);
  if (state.score >= policy.throttleScore) {
    state.throttledUntil = Date.now() + 60_000;
    globalWindow.attackedIps.add(ip);
  }

  if (
    policy.enabled &&
    policy.autoLocal &&
    state.score >= policy.quarantineScore &&
    !currentQuarantine(ip) &&
    !allowed(ip)
  ) {
    await quarantine(ip, {
      score: state.score,
      reason: state.authFails
        ? "Repeated authentication failures and abusive traffic"
        : state.paths.size >= 25
          ? "High request rate across many routes"
          : "Excessive abusive traffic",
      source: "automatic",
      country: state.country
    }).catch(error => logger.warn("security.auto_quarantine_failed", { error, ip }));
  }
}

function rotateWindow(policy = settings(), now = Date.now()) {
  const metrics = globalScore(policy);
  history.push({
    at: new Date(now).toISOString(),
    ...metrics,
    requests: globalWindow.count
  });
  if (history.length > HISTORY_LIMIT) history.shift();

  if (metrics.score < policy.throttleScore && metrics.rps > 0) {
    baselineRps = baselineRps ? baselineRps * 0.85 + metrics.rps * 0.15 : metrics.rps;
  }

  globalWindow = freshWindow(now);
  if (ipWindows.size > 20_000) {
    for (const [ip, state] of ipWindows) {
      if (now - state.startedAt > 5 * WINDOW_MS) ipWindows.delete(ip);
    }
  }
  return metrics;
}

function middleware(req, res, next) {
  const policy = settings();
  if (!policy.enabled) return next();

  const ip = clientIp(req);
  if (!net.isIP(ip) || allowed(ip)) return next();
  if (req.get("cf-ray") || req.get("cf-connecting-ip")) cloudflareObservedAt = Date.now();

  const quarantined = currentQuarantine(ip);
  if (quarantined) {
    res.set("Retry-After", String(Math.max(1, Math.ceil((quarantined.expiresAt - Date.now()) / 1000))));
    if (req.path.startsWith("/api/") && res.apiError) return res.apiError(403, "security.quarantined");
    return res.status(403).type("text/plain").send("Request blocked by Security Defense Center.");
  }

  const now = Date.now();
  if (now - globalWindow.startedAt >= WINDOW_MS) rotateWindow(policy, now);
  const state = ipState(ip, now);
  state.count += 1;
  state.lastPath = req.path;
  state.paths.add(req.path);
  state.country = String(req.get("cf-ipcountry") || "").slice(0, 8);

  globalWindow.count += 1;
  globalWindow.ips.add(ip);

  const currentScore = requestScore(state, policy);
  state.score = currentScore;
  if (currentScore >= policy.throttleScore && state.throttledUntil > now) {
    globalWindow.statuses.blocked += 1;
    res.set("Retry-After", "30");
    if (req.path.startsWith("/api/") && res.apiError) return res.apiError(429, "errors.rate_limited");
    return res.status(429).type("text/plain").send("Too many suspicious requests.");
  }

  res.once("finish", () => {
    const status = res.statusCode;
    if (status === 401 && AUTH_PATH.test(req.path)) {
      state.authFails += 1;
      globalWindow.statuses.auth += 1;
    }
    if (status === 403) {
      state.forbidden += 1;
      if (AUTH_PATH.test(req.path)) globalWindow.statuses.auth += 1;
    }
    if (status === 404) {
      state.notFound += 1;
      globalWindow.statuses.notFound += 1;
    }
    if (status === 429) {
      state.rateLimited += 1;
      globalWindow.statuses.blocked += 1;
    }
    if (status >= 500) {
      state.serverErrors += 1;
      globalWindow.statuses.server += 1;
    }
    evaluateIp(ip, state).catch(() => {});
  });

  return next();
}

async function evaluateGlobal() {
  const policy = settings();
  if (!policy.enabled) return;

  if (Date.now() - globalWindow.startedAt >= WINDOW_MS) rotateWindow(policy);
  const metrics = globalScore(policy);
  const next = scoreLevel(metrics.score, policy);
  previousLevel = level;

  const cloudflare = require("./cloudflareDefense");
  const cf = cloudflare.settings();

  if (next === "critical") {
    level = "critical";
    stableSince = 0;
    if (previousLevel !== "critical") {
      await record("attack.critical", {
        level: "critical",
        score: metrics.score,
        message: "Critical traffic anomaly detected",
        metadata: metrics
      });
      logger.error("security.attack_critical", { ...metrics, alert: true });
    }

    if (cf.enabled && cf.autoUnderAttack && cf.hasToken && cf.zoneId && Date.now() - lastCriticalAction > 5 * 60_000) {
      lastCriticalAction = Date.now();
      try {
        await cloudflare.setUnderAttack(true);
        await record("cloudflare.under_attack_enabled", {
          level: "critical",
          score: metrics.score,
          message: "Cloudflare Under Attack mode enabled automatically",
          metadata: metrics
        });
      } catch (error) {
        logger.error("security.cloudflare_under_attack_failed", { error, alert: true });
      }
    }
    return;
  }

  if (next === "attack") {
    level = "attack";
    stableSince = 0;
    if (previousLevel !== "attack") {
      await record("attack.detected", {
        level: "attack",
        score: metrics.score,
        message: "Attack pattern detected",
        metadata: metrics
      });
    }
    return;
  }
  if (next === "suspicious") {
    level = "suspicious";
    stableSince = 0;
    if (previousLevel === "normal") {
      await record("traffic.suspicious", {
        level: "suspicious",
        score: metrics.score,
        message: "Suspicious traffic anomaly detected",
        metadata: metrics
      });
    }
    return;
  }

  if (cf.managedUnderAttack) {
    level = "recovery";
    if (!stableSince) stableSince = Date.now();
    if (Date.now() - stableSince >= policy.recoveryMinutes * 60_000) {
      try {
        await cloudflare.setUnderAttack(false);
        level = "normal";
        stableSince = 0;
        await record("cloudflare.under_attack_disabled", {
          level: "recovery",
          message: "Cloudflare Under Attack mode disabled after stable recovery"
        });
      } catch (error) {
        logger.warn("security.cloudflare_recovery_failed", { error });
      }
    }
    return;
  }

  level = "normal";
  stableSince = 0;
}

async function cleanupExpired() {
  if (cleanupPending) return;
  cleanupPending = true;
  try {
    const expired = await Quarantine.find({ expiresAt: { $lte: new Date() } })
      .limit(100)
      .lean();
    for (const item of expired) await release(item.ip, { automatic: true });
  } finally {
    cleanupPending = false;
  }
}

async function init() {
  await loadQuarantines();
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    evaluateGlobal()
      .then(() => {
        require("./realtime").emitLocalPermission?.("security.read", "security:defense:metrics", snapshot());
      })
      .catch(error => logger.warn("security.evaluate_failed", { error }));
    cleanupExpired().catch(error => logger.warn("security.cleanup_failed", { error }));
  }, 5000);
  timer.unref?.();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

function snapshot() {
  const policy = settings();
  const metrics = globalScore(policy);

  return {
    state: {
      level,
      score: metrics.score,
      previousLevel,
      stableSince: stableSince ? new Date(stableSince).toISOString() : null,
      cloudflareProxyObserved: Date.now() - cloudflareObservedAt < 15 * 60_000
    },
    metrics: {
      ...metrics,
      baselineRps: Math.round(baselineRps * 10) / 10,
      requestsInWindow: globalWindow.count,
      windowSeconds: WINDOW_MS / 1000,
      quarantined: quarantineCache.size,
      memoryRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      loadAverage: os.loadavg().map(value => Math.round(value * 100) / 100)
    },
    settings: policy,
    cloudflare: require("./cloudflareDefense").settings(),
    history: history.slice(-60)
  };
}

async function dashboard({ limit = 20, summary = false } = {}) {
  if (summary) return snapshot();
  const [quarantines, events] = await Promise.all([
    Quarantine.find({ expiresAt: { $gt: new Date() } })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean(),
    DefenseEvent.find({})
      .sort({ _id: -1 })
      .limit(Math.max(1, Math.min(100, Number(limit) || 20)))
      .lean()
  ]);
  return { ...snapshot(), quarantines, events };
}

async function page(kind, { limit = 10, cursor } = {}) {
  const model = kind === "quarantines" ? Quarantine : DefenseEvent;
  const filter = kind === "quarantines" ? { expiresAt: { $gt: new Date() } } : {};
  if (cursor) filter._id = { $lt: cursor };
  const rows = await model
    .find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? String(items.at(-1)._id) : null };
}

async function resetBaseline() {
  baselineRps = 0;
  history.length = 0;
  globalWindow = freshWindow();
  ipWindows.clear();
  await record("baseline.reset", { level: "info", message: "Traffic baseline reset by administrator" });
  return dashboard();
}

module.exports = {
  init,
  stop,
  middleware,
  settings,
  updateSettings,
  dashboard,
  snapshot,
  page,
  quarantine,
  release,
  resetBaseline,
  clientIp,
  requestScore,
  globalScore,
  scoreLevel
};
