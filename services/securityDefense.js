const net = require("node:net");
const crypto = require("node:crypto");
const cache = require("./cache");
const operationLock = require("./operationLock");
const os = require("node:os");
const config = require("./config");
const logger = require("./logger");
const AppError = require("./appError");
const sensitiveCounter = require("./sensitivePathCounter");
const Quarantine = require("../models/SecurityQuarantine");
const DefenseEvent = require("../models/SecurityDefenseEvent");
const quarantineEvents = require("./quarantineEvents");
const { INTERVAL_MS, createEscalationQueue } = require("./quarantineEscalation");

const WINDOW_MS = 10_000;
const PROBE_QUARANTINE_MINUTES = 300;
const HISTORY_LIMIT = 120;
const NODE_HOST = os.hostname();
const AUTH_PATH = /\/(?:auth\/login|login|2fa|forgot|reset|login-approvals)(?:\/|$)/i;

const ipWindows = new Map();
let quarantineCache = new Map();
let quarantineGeneration = 0;
let quarantineSyncedAt = 0;
let quarantineSyncError = false;
let tickPending = null;
let quarantinePollPending = null;
let previousWindow = null;
const evaluatingIps = new Set();
const pendingSensitiveQuarantines = new Set();
const history = [];
let globalWindow = freshWindow();
let baselineRps = 0;
let level = "normal";
let previousLevel = "normal";
let stableSince = 0;
let timer = null;
let eventTimer = null;
let escalationTimer = null;
let escalationEnabled = false;
let escalationZoneId = "";
let escalationFlushing = false;
let escalationPending = null;
let escalationRetryAt = 0;
let cleanupPending = false;
let lastCriticalAction = 0;
let cloudflareObservedAt = 0;
const blockedEvents = quarantineEvents.createBuffer({
  write: batch => quarantineEvents.writeBatch(DefenseEvent.collection, batch)
});
const escalationQueue = createEscalationQueue(
  (...args) => cache.runSharedScript(...args),
  () => require("./cloudflareDefense").settings().escalationThreshold
);

async function flushQuarantineEvents() {
  if (DefenseEvent.db?.readyState !== 1) return;
  try {
    if (await blockedEvents.flush())
      require("./realtime").emitLocalPermission?.("security.read", "security:defense", { type: "quarantine.request" });
  } catch (error) {
    logger.warn("security.event_store_failed", { error });
  }
}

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

async function updateSettings(input = {}, tx = null) {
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

  next.allowlist = [...new Set(next.allowlist.map(normalizeIp).filter(Boolean))];
  if (next.allowlist.length > 200 || next.allowlist.some(value => !net.isIP(value)))
    throw new AppError(400, "errors.validation");

  await config.setMany(
    [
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
    ],
    tx
  );
  return tx ? next : settings();
}

function normalizeIp(value) {
  const ip = String(value || "")
    .replace(/^::ffff:/i, "")
    .trim();
  if (net.isIP(ip) === 6) return new URL("http://[" + ip + "]").hostname.slice(1, -1);
  return ip;
}

function clientIp(req) {
  return normalizeIp(req.ip || req.socket?.remoteAddress);
}

function privateIp(ip) {
  if (!net.isIP(ip)) return true;
  if (ip.startsWith("127.") || ip === "::1") return true;
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) return true;
  if (/^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/i.test(ip)) return true;
  return false;
}

function allowed(ip) {
  return privateIp(ip) || settings().allowlist.map(normalizeIp).includes(ip);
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
      throttledUntil: state?.throttledUntil || 0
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

function globalScore(policy, window = globalWindow) {
  const elapsed = Math.max(1, ((window.endedAt || Date.now()) - window.startedAt) / 1000);
  const rps = window.count / elapsed;
  const ratio = baselineRps > 0 ? rps / Math.max(0.1, baselineRps) : 1;
  const bad = window.statuses.auth + window.statuses.notFound + window.statuses.blocked + window.statuses.server;
  const errorRate = window.count ? bad / window.count : 0;
  let score = 0;
  if (rps >= policy.globalRps) score += 20;
  if (rps >= policy.globalRps * 2) score += 20;
  if (rps >= policy.globalRps * 4) score += 30;
  if (ratio >= 3 && rps >= 10) score += 25;
  if (ratio >= 6 && rps >= 10) score += 20;
  if (errorRate >= 0.35 && window.count >= 30) score += 20;
  if (window.statuses.blocked >= 10) score += 15;
  if (window.attackedIps.size >= 10) score += 30;
  const attackType =
    window.statuses.auth >= 10
      ? "auth_abuse"
      : window.statuses.notFound >= 20
        ? "scanner_bot"
        : rps >= policy.globalRps * 2 && window.ips.size >= 10
          ? "http_ddos"
          : rps >= policy.globalRps
            ? "traffic_flood"
            : window.statuses.blocked >= 10
              ? "rate_abuse"
              : "none";
  return {
    score: Math.min(200, score),
    rps: Math.round(rps * 10) / 10,
    ratio: Math.round(ratio * 10) / 10,
    errorRate: Math.round(errorRate * 1000) / 10,
    uniqueIps: window.ips.size,
    attackedIps: window.attackedIps.size,
    attackType
  };
}

function threatMetrics(policy = settings()) {
  const current = globalScore(policy);
  if (previousWindow && Date.now() - previousWindow.endedAt < WINDOW_MS) {
    const completed = globalScore(policy, previousWindow);
    if (completed.score > current.score) return completed;
  }
  return current;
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

function quarantineValue(item) {
  return {
    id: String(item._id),
    revision: item.revision || 0,
    expiresAt: new Date(item.expiresAt).getTime(),
    score: item.score,
    mode: item.mode,
    reason: item.reason,
    edgePending: item.edgePending === true,
    escalated: item.edgeEscalationMinutes > 0
  };
}

function changedQuarantine(ip, item) {
  quarantineGeneration += 1;
  if (item) quarantineCache.set(ip, quarantineValue(item));
  else quarantineCache.delete(ip);
  cache.clear("security-defense");
}

async function withIpLock(ip, work) {
  try {
    return await operationLock.run("security.quarantine", work, { key: "security:ip:" + ip });
  } catch (error) {
    if (error.statusCode === 409 || error.code === 11000) throw new AppError(409, "errors.conflict");
    throw error;
  }
}

function revisionFilter(item) {
  return {
    _id: item._id,
    ...(item.revision ? { revision: item.revision } : { $or: [{ revision: 0 }, { revision: { $exists: false } }] })
  };
}

// Persist ownership before provider calls so unknown POST outcomes remain recoverable.
async function removeEdge(item, guard) {
  const cf = require("./cloudflareDefense");
  const zoneId = item.cloudflareZoneId || cf.settings().zoneId;
  const rules = new Set(item.cloudflareRuleId ? [item.cloudflareRuleId] : []);
  if (item.edgeOperationId) {
    guard.assert();
    for (const rule of await cf.findIpRules(item.ip, { zoneId, operationId: item.edgeOperationId })) rules.add(rule.id);
  }
  for (const id of rules) {
    guard.assert();
    await cf.deleteIpRule(id, { zoneId });
  }
}

async function syncEdge(item, guard) {
  if (!item.edgePending) return item;
  const cf = require("./cloudflareDefense");
  try {
    guard.assert();
    const options = { zoneId: item.cloudflareZoneId, operationId: item.edgeOperationId };
    const existing = await cf.findIpRules(item.ip, options);
    guard.assert();
    const rule = existing[0] || (await cf.createIpRule(item.ip, item.desiredMode, options));
    for (const duplicate of existing.slice(1)) {
      guard.assert();
      await cf.deleteIpRule(duplicate.id, options);
    }
    guard.assert();
    const edgeExpiry = item.edgeEscalationMinutes ? new Date(Date.now() + item.edgeEscalationMinutes * 60_000) : null;
    const changed = await Quarantine.findOneAndUpdate(
      revisionFilter(item),
      {
        $set: {
          cloudflareRuleId: rule.id,
          mode: item.desiredMode,
          edgePending: false,
          edgeError: "",
          edgeRetryAt: null,
          ...(edgeExpiry
            ? { edgeExpiresAt: edgeExpiry, expiresAt: new Date(Math.max(+new Date(item.expiresAt), +edgeExpiry)) }
            : {})
        }
      },
      { returnDocument: "after" }
    ).lean();
    if (!changed) throw new AppError(409, "errors.conflict");
    return changed;
  } catch (error) {
    guard.assert();
    if (error.statusCode === 409 && error.i18nKey === "errors.conflict") throw error;
    await Quarantine.updateOne(revisionFilter(item), {
      $set: {
        edgeError: "cloudflare_unconfirmed",
        edgeRetryAt: new Date(Date.now() + Math.max(60_000, error.retryAfterMs || 0))
      }
    });
    logger.warn("security.cloudflare_ip_rule_pending", { ip: item.ip, error });
    return { ...item, edgeError: "cloudflare_unconfirmed" };
  }
}

async function quarantine(
  ip,
  {
    minutes,
    reason = "",
    score = 0,
    source = "automatic",
    mode,
    actor = null,
    country = "",
    onlyIfInactive = false
  } = {}
) {
  ip = normalizeIp(ip);
  if (!net.isIP(ip) || allowed(ip)) throw new AppError(400, "errors.validation");
  return withIpLock(ip, async ipGuard => {
    const cf = require("./cloudflareDefense");
    const existing = await Quarantine.findOne({ ip }).lean();
    if (onlyIfInactive && existing && new Date(existing.expiresAt).getTime() > Date.now()) {
      changedQuarantine(ip, existing);
      return existing;
    }
    const perform = async edgeGuard => {
      const guard = {
        assert: () => {
          ipGuard.assert();
          edgeGuard?.assert();
        }
      };
      const policy = settings(),
        cfSettings = cf.settings();
      const selectedMode = mode || (cfSettings.edgeQuarantine ? cfSettings.edgeMode : "local");
      if (!["local", "managed_challenge", "block"].includes(selectedMode)) throw new AppError(400, "errors.validation");
      const edge = selectedMode !== "local" && cfSettings.enabled && cfSettings.hasToken && cfSettings.zoneId;
      if (existing) await removeEdge(existing, guard);
      guard.assert();
      const expiresAt = new Date(
        Date.now() + Math.max(1, Math.min(1440, Number(minutes) || policy.quarantineMinutes)) * 60_000
      );
      const patch = {
        ip,
        revision: (existing?.revision || 0) + 1,
        reason: String(reason || "Automatic security quarantine").slice(0, 500),
        score: Math.min(200, Math.max(0, Number(score) || 0)),
        source,
        mode: "local",
        desiredMode: selectedMode,
        country: String(country || "").slice(0, 8),
        cloudflareRuleId: "",
        cloudflareZoneId: edge ? cfSettings.zoneId : "",
        edgeOperationId: edge ? crypto.randomUUID() : "",
        edgePending: Boolean(edge),
        edgeEscalationMinutes: 0,
        edgeExpiresAt: null,
        edgeRetryAt: null,
        edgeError: selectedMode !== "local" && !edge ? "cloudflare_not_configured" : "",
        expiresAt,
        createdBy: actor || null
      };
      let item;
      if (existing) {
        item = await Quarantine.findOneAndUpdate(
          revisionFilter(existing),
          { $set: patch },
          { returnDocument: "after" }
        ).lean();
        if (!item) throw new AppError(409, "errors.conflict");
      } else item = (await Quarantine.create(patch)).toObject();
      changedQuarantine(ip, item);
      if (edge) {
        item = await syncEdge(item, guard);
        changedQuarantine(ip, item);
      }
      await record("ip.quarantined", {
        level: score >= policy.criticalScore ? "critical" : "attack",
        ip,
        score,
        message: item.reason,
        metadata: {
          source,
          mode: item.mode,
          desiredMode: item.desiredMode,
          edgePending: item.edgePending,
          expiresAt: item.expiresAt
        }
      });
      return item;
    };
    return existing?.cloudflareRuleId ||
      existing?.edgePending ||
      (mode ? mode !== "local" : cf.settings().edgeQuarantine)
      ? cf.withZoneLock(perform)
      : perform();
  });
}

async function release(ip, { actor = null, automatic = false, expectedId, expectedRevision } = {}) {
  ip = normalizeIp(ip);
  return withIpLock(ip, async ipGuard => {
    const item = await Quarantine.findOne({ ip }).lean();
    if (expectedId && (String(item?._id) !== expectedId || (item?.revision || 0) !== expectedRevision))
      throw new AppError(409, "errors.conflict");
    if (!item) {
      changedQuarantine(ip, null);
      return null;
    }
    if (automatic && new Date(item.expiresAt).getTime() > Date.now()) return null;
    const perform = async edgeGuard => {
      const guard = {
        assert: () => {
          ipGuard.assert();
          edgeGuard?.assert();
        }
      };
      await removeEdge(item, guard);
      guard.assert();
      const result = await Quarantine.deleteOne(revisionFilter(item));
      if (result.deletedCount !== 1) throw new AppError(409, "errors.conflict");
      changedQuarantine(ip, null);
      await record("ip.released", {
        level: automatic ? "recovery" : "info",
        ip,
        message: automatic ? "Automatic quarantine expired" : "Quarantine released by administrator",
        metadata: { actor: actor ? String(actor) : "", previousMode: item.mode }
      });
      return item;
    };
    return item.cloudflareRuleId || item.edgePending ? require("./cloudflareDefense").withZoneLock(perform) : perform();
  });
}

async function loadQuarantines() {
  const generation = ++quarantineGeneration;
  try {
    const items = await Quarantine.find({ expiresAt: { $gt: new Date() } }).lean();
    if (generation === quarantineGeneration) {
      quarantineCache = new Map(items.map(item => [item.ip, quarantineValue(item)]));
      quarantineSyncedAt = Date.now();
      quarantineSyncError = false;
    }
    return items.length;
  } catch (error) {
    if (generation === quarantineGeneration) quarantineSyncError = true;
    throw error;
  }
}

function currentQuarantine(ip) {
  const item = quarantineCache.get(ip);
  if (!item || item.expiresAt <= Date.now()) return null;
  return item;
}

async function observeSensitivePath(req) {
  const policy = settings();
  if (!policy.enabled || !policy.autoLocal) return false;
  const ip = clientIp(req);
  if (allowed(ip) || currentQuarantine(ip)) return false;
  if (!(await sensitiveCounter.hit(ip))) return false;
  if (Quarantine.db.readyState !== 1 || pendingSensitiveQuarantines.size >= 32) return false;
  if (pendingSensitiveQuarantines.has(ip)) return true;
  pendingSensitiveQuarantines.add(ip);
  void quarantine(ip, {
    minutes: PROBE_QUARANTINE_MINUTES,
    reason: "security_defense.sensitive_path_quarantine",
    mode: "local",
    onlyIfInactive: true
  })
    .catch(error => {
      if (error.statusCode !== 409)
        logger.warn("security.sensitive_path_quarantine_failed", { code: error.code || "quarantine_failed" });
    })
    .finally(() => pendingSensitiveQuarantines.delete(ip));
  return true;
}

async function evaluateIp(ip, state) {
  const policy = settings();
  state.score = requestScore(state, policy);
  if (policy.enabled && policy.autoLocal && state.score >= policy.throttleScore) {
    state.throttledUntil = Date.now() + 60_000;
    globalWindow.attackedIps.add(ip);
  }

  if (
    policy.enabled &&
    policy.autoLocal &&
    state.score >= policy.quarantineScore &&
    !currentQuarantine(ip) &&
    !evaluatingIps.has(ip) &&
    !allowed(ip)
  ) {
    evaluatingIps.add(ip);
    await quarantine(ip, {
      score: state.score,
      reason: state.authFails
        ? "Repeated authentication failures and abusive traffic"
        : state.paths.size >= 25
          ? "High request rate across many routes"
          : "Excessive abusive traffic",
      source: "automatic",
      onlyIfInactive: true,
      country: state.country
    })
      .catch(error => {
        if (error.statusCode !== 409) logger.warn("security.auto_quarantine_failed", { error, ip });
      })
      .finally(() => evaluatingIps.delete(ip));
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

  globalWindow.endedAt = now;
  previousWindow = globalWindow;
  globalWindow = freshWindow(now);
  if (ipWindows.size > 20_000) {
    for (const [ip, state] of ipWindows) {
      if (now - state.startedAt > 5 * WINDOW_MS && state.throttledUntil <= now) ipWindows.delete(ip);
    }
  }
  return metrics;
}

async function enforceQuarantine(req, res, next) {
  if (quarantineCache.size === 0 || !settings().enabled) return next();
  const ip = clientIp(req);
  const quarantined = currentQuarantine(ip);
  if (!quarantined || allowed(ip)) return next();
  res.status(403);
  const isApi = /^\/api(?:\/|$)/i.test(req.path);
  const endpointGroup = /^\/api\/auth\//i.test(req.path)
    ? "auth"
    : /^\/api\/core\/v1\//i.test(req.path)
      ? "core-api"
      : /^\/api\/addons\/file-manager\/files\/upload\/?$/i.test(req.path)
        ? "file-upload"
        : isApi
          ? "api"
          : "web";
  blockedEvents.hit({ ip, quarantine: quarantined, requestId: req.id, endpointGroup, host: NODE_HOST });
  if (escalationEnabled && quarantined.mode === "local" && !quarantined.edgePending && !quarantined.escalated)
    escalationQueue.hit({ ip, quarantine: quarantined, scope: escalationZoneId });
  res.set("Retry-After", String(Math.max(1, Math.ceil((quarantined.expiresAt - Date.now()) / 1000))));
  if (isApi && res.apiError) return res.apiError(403, "security.quarantined");
  const pages = require("./errorPages");
  const block = require("./defenseBlockPage");
  const language = req.language || req.lang || req.acceptsLanguages("vi", "en") || "vi";
  const render = (page, custom) =>
    block.render(page, language, req.id || "", res.get("Retry-After"), req.cspNonce, custom);
  let html;
  try {
    const published = await pages.runtime("403-defense");
    if (published) {
      const valid = pages.validate(published);
      html = render(valid, pages.fullDocument(403, valid, language, undefined, req.id));
    }
  } catch (error) {
    logger.warn("security.block_page_unavailable", { requestId: req.id, error: error.message });
  }
  return res
    .set("Cache-Control", "private, no-store")
    .status(403)
    .type("html")
    .send(html || render(block.defaults));
}

function middleware(req, res, next) {
  if (req.method === "POST" && /^\/api\/addons\/file-manager\/files\/upload\/?$/i.test(req.path)) {
    const gate = require("./defenseEmergency").state("file-upload");
    if (gate.active) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((gate.until - Date.now()) / 1000))));
      return res.apiError(503, "security_defense.temporarily_paused");
    }
  }
  const policy = settings();
  if (!policy.enabled) return next();

  const ip = clientIp(req);
  if (allowed(ip)) return next();
  if (req.get("cf-ray") || req.get("cf-connecting-ip")) cloudflareObservedAt = Date.now();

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
  if (policy.autoLocal && state.throttledUntil > now) {
    globalWindow.statuses.blocked += 1;
    res.set("Retry-After", String(Math.max(1, Math.ceil((state.throttledUntil - now) / 1000))));
    if (req.path.startsWith("/api/") && res.apiError) return res.apiError(429, "errors.rate_limited");
    res.status(429);
    return next(new AppError(429, "errors.rate_limited", { wait: res.get("Retry-After") }));
  }

  const responseWindow = globalWindow;
  const entryPath = req.path;
  res.once("finish", () => {
    const status = res.statusCode;
    if ([401, 403, 429].includes(status)) void require("./defenseIncidents").fromResponse(req, entryPath, status);
    if (status === 401 && AUTH_PATH.test(req.path)) {
      state.authFails += 1;
      responseWindow.statuses.auth += 1;
    }
    if (status === 403) {
      state.forbidden += 1;
      if (AUTH_PATH.test(req.path)) responseWindow.statuses.auth += 1;
    }
    if (status === 404) {
      state.notFound += 1;
      responseWindow.statuses.notFound += 1;
    }
    if (status === 429) {
      state.rateLimited += 1;
      responseWindow.statuses.blocked += 1;
    }
    if (status >= 500) {
      state.serverErrors += 1;
      responseWindow.statuses.server += 1;
    }
    evaluateIp(ip, state).catch(() => {});
  });

  return next();
}

async function evaluateGlobal() {
  const policy = settings();
  if (!policy.enabled) return;

  if (Date.now() - globalWindow.startedAt >= WINDOW_MS) rotateWindow(policy);
  const metrics = threatMetrics(policy);
  const next = scoreLevel(metrics.score, policy);
  previousLevel = level;
  const cloudflare = require("./cloudflareDefense");
  const cf = cloudflare.settings();
  if (["attack", "critical"].includes(next) && !["attack", "critical"].includes(level))
    require("./zaloBot/signals").emit("alert", { topic: "security", active: true, scope: NODE_HOST });
  if (next === "normal" && level !== "normal" && !cf.managedUnderAttack)
    require("./zaloBot/signals").emit("alert", { topic: "security", active: false, scope: NODE_HOST });

  if (next !== "normal" && cf.enabled && (cf.autoUnderAttack || cf.managedUnderAttack)) await cloudflare.noteThreat();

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
      const previousAction = lastCriticalAction;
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
        if (error.statusCode === 409) lastCriticalAction = previousAction;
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
        await cloudflare.setUnderAttack(false, { automatic: true, recoveryMinutes: policy.recoveryMinutes });
        level = "normal";
        require("./zaloBot/signals").emit("alert", { topic: "security", active: false, scope: NODE_HOST });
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

function canEscalate(policy) {
  return policy.enabled && policy.hasToken && policy.zoneId && policy.escalateBlockedRequests && settings().enabled;
}

async function promoteQuarantine(ip, group, zoneId, count) {
  const cf = require("./cloudflareDefense");
  return withIpLock(ip, ipGuard =>
    cf.withZoneLock(async edgeGuard => {
      const policy = cf.settings();
      if (policy.zoneId !== zoneId) return true;
      if (!canEscalate(policy) || count < policy.escalationThreshold) return false;
      const item = await Quarantine.findOne({ ip }).lean();
      if (
        !item ||
        group !== "quarantine.request:" + item._id + ":" + (item.revision || 0) + ":" + zoneId ||
        +new Date(item.expiresAt) <= Date.now() ||
        allowed(ip) ||
        item.mode !== "local" ||
        item.edgePending ||
        item.edgeEscalationMinutes > 0
      )
        return true;
      const guard = {
        assert: () => {
          ipGuard.assert();
          edgeGuard.assert();
        }
      };
      guard.assert();
      const claimed = await Quarantine.findOneAndUpdate(
        revisionFilter(item),
        {
          $set: {
            desiredMode: "block",
            cloudflareZoneId: policy.zoneId,
            edgeOperationId: crypto.randomUUID(),
            edgePending: true,
            edgeRetryAt: null,
            edgeError: "",
            edgeEscalationMinutes: policy.escalationMinutes
          }
        },
        { returnDocument: "after" }
      ).lean();
      if (!claimed) return false;
      changedQuarantine(ip, claimed);
      const changed = await syncEdge(claimed, guard);
      changedQuarantine(ip, changed);
      await record(changed.edgePending ? "ip.edge_pending" : "ip.edge_confirmed", {
        ip,
        level: "attack",
        message: changed.edgePending ? "Cloudflare quarantine pending" : "Cloudflare quarantine verified",
        metadata: { mode: "block", occurrences: count, expiresAt: changed.edgeExpiresAt || null }
      });
      return true;
    })
  );
}

function processEscalations() {
  if (escalationPending) return escalationPending;
  if (!escalationEnabled || Date.now() < escalationRetryAt) return Promise.resolve();
  escalationPending = (async () => {
    for (const member of await escalationQueue.list()) {
      const [ip, group, zoneId] = JSON.parse(member);
      const count = await escalationQueue.check(member, group);
      if (!count) continue;
      try {
        if (await promoteQuarantine(ip, group, zoneId, count)) await escalationQueue.ack(member);
      } catch (error) {
        if (error.statusCode !== 409) throw error;
      }
    }
  })()
    .catch(error => {
      escalationRetryAt = Date.now() + 5000;
      logger.warn("security.quarantine_escalation_failed", { code: error.code });
    })
    .finally(() => {
      escalationPending = null;
    });
  return escalationPending;
}

async function tickEscalation() {
  const policy = require("./cloudflareDefense").settings();
  escalationEnabled = Boolean(canEscalate(policy));
  escalationZoneId = escalationEnabled ? policy.zoneId : "";
  if (!escalationEnabled || escalationFlushing || Date.now() < escalationRetryAt) return;
  escalationFlushing = true;
  try {
    if (await escalationQueue.flush()) void processEscalations();
  } catch (error) {
    escalationRetryAt = Date.now() + 5000;
    logger.warn("security.quarantine_escalation_failed", { code: error.code });
  } finally {
    escalationFlushing = false;
  }
}

async function expireEscalatedEdge(candidate) {
  const cf = require("./cloudflareDefense");
  return withIpLock(candidate.ip, ipGuard =>
    cf.withZoneLock(async edgeGuard => {
      const item = await Quarantine.findOne(revisionFilter(candidate)).lean();
      if (!item?.edgeExpiresAt || +new Date(item.edgeExpiresAt) > Date.now()) return;
      const guard = {
        assert: () => {
          ipGuard.assert();
          edgeGuard.assert();
        }
      };
      await removeEdge(item, guard);
      guard.assert();
      const changed = await Quarantine.findOneAndUpdate(
        revisionFilter(item),
        {
          $set: {
            mode: "local",
            desiredMode: "local",
            cloudflareRuleId: "",
            cloudflareZoneId: "",
            edgeOperationId: "",
            edgeExpiresAt: null
          }
        },
        { returnDocument: "after" }
      ).lean();
      if (!changed) return;
      changedQuarantine(item.ip, changed);
      await record("ip.edge_expired", { ip: item.ip, level: "recovery", message: "Cloudflare quarantine expired" });
    })
  );
}

async function cleanupExpired() {
  if (cleanupPending) return;
  cleanupPending = true;
  try {
    const expired = await Quarantine.find({ expiresAt: { $lte: new Date() } })
      .limit(100)
      .lean();
    for (const item of expired) {
      await release(item.ip, { automatic: true }).catch(error => {
        if (error.statusCode !== 409) logger.warn("security.cleanup_failed", { error });
      });
    }
    const expiredEdges = await Quarantine.find({ edgeExpiresAt: { $lte: new Date() }, expiresAt: { $gt: new Date() } })
      .limit(10)
      .lean();
    for (const item of expiredEdges) {
      await expireEscalatedEdge(item).catch(error => {
        if (error.statusCode !== 409) logger.warn("security.cleanup_failed", { error });
      });
    }
    const pending = await Quarantine.find({
      edgePending: true,
      expiresAt: { $gt: new Date() },
      $or: [{ edgeRetryAt: null }, { edgeRetryAt: { $lte: new Date() } }]
    })
      .limit(10)
      .lean();
    for (const candidate of pending) {
      await withIpLock(candidate.ip, async ipGuard => {
        const item = await Quarantine.findOne({
          _id: candidate._id,
          revision: candidate.revision,
          edgePending: true
        }).lean();
        if (!item || +new Date(item.expiresAt) <= Date.now()) return;
        return require("./cloudflareDefense").withZoneLock(async edgeGuard => {
          const guard = {
            assert: () => {
              ipGuard.assert();
              edgeGuard.assert();
            }
          };
          const changed = await syncEdge(item, guard);
          changedQuarantine(item.ip, changed);
          if (!changed.edgePending)
            await record("ip.edge_confirmed", {
              ip: item.ip,
              message: "Cloudflare quarantine verified",
              metadata: { mode: changed.mode }
            });
        });
      }).catch(error => {
        if (error.statusCode !== 409) logger.warn("security.edge_reconcile_failed", { error });
      });
    }
  } finally {
    cleanupPending = false;
  }
}

async function tick() {
  // Keep cache convergence independent of slow external-provider work.
  if (!quarantinePollPending)
    quarantinePollPending = loadQuarantines()
      .catch(error => logger.warn("security.quarantine_sync_failed", { error }))
      .finally(() => {
        quarantinePollPending = null;
      });
  await quarantinePollPending;
  if (tickPending) return tickPending;
  tickPending = (async () => {
    void processEscalations();
    await require("./cloudflareDefense")
      .reconcile()
      .catch(error => {
        if (error.statusCode !== 409) logger.warn("security.cloudflare_reconcile_failed", { error });
      });
    await evaluateGlobal();
    require("./realtime").emitLocalPermission?.("security.read", "security:defense:metrics", snapshot());
    await cleanupExpired();
  })().finally(() => {
    tickPending = null;
  });
  return tickPending;
}

async function init() {
  await loadQuarantines();
  if (timer) clearInterval(timer);
  if (eventTimer) clearInterval(eventTimer);
  if (escalationTimer) clearInterval(escalationTimer);
  timer = setInterval(() => tick().catch(error => logger.warn("security.evaluate_failed", { error })), 5000);
  timer.unref?.();
  eventTimer = setInterval(() => void flushQuarantineEvents(), quarantineEvents.FLUSH_MS);
  eventTimer.unref?.();
  escalationTimer = setInterval(() => void tickEscalation(), INTERVAL_MS);
  escalationTimer.unref?.();
}

async function stop() {
  if (timer) clearInterval(timer);
  if (eventTimer) clearInterval(eventTimer);
  if (escalationTimer) clearInterval(escalationTimer);
  timer = null;
  eventTimer = null;
  escalationTimer = null;
  escalationEnabled = false;
  await Promise.all([quarantinePollPending, tickPending, escalationPending, flushQuarantineEvents()]);
}

function quarantineStatus(now = Date.now()) {
  const stale = quarantineSyncError || !quarantineSyncedAt || now - quarantineSyncedAt > 15000;
  return {
    state: stale ? "stale" : "ready",
    checkedAt: quarantineSyncedAt ? new Date(quarantineSyncedAt) : null,
    count: [...quarantineCache.values()].filter(item => item.expiresAt > now).length
  };
}

function snapshot() {
  const policy = settings();
  const metrics = threatMetrics(policy);
  const quarantine = quarantineStatus();

  return {
    state: {
      level: policy.enabled ? level : "disabled",
      mode: !policy.enabled ? "disabled" : policy.autoLocal ? "active" : "monitor",
      scope: "process",
      nodeId: os.hostname(),
      quarantineSyncedAt: quarantine.checkedAt?.toISOString() || null,
      quarantineSyncStatus: quarantine.state,
      quarantineEvents: blockedEvents.status(),
      quarantineEscalation: { ...escalationQueue.status(), degraded: escalationRetryAt > Date.now() },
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
      quarantined: quarantine.count,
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

async function page(kind, query = {}) {
  const { limit = 10, cursor, ip, period } = query;
  const quarantines = kind === "quarantines";
  const model = quarantines ? Quarantine : DefenseEvent;
  const filter = quarantines ? { expiresAt: { $gt: new Date() } } : {};
  if (cursor) filter._id = { $lt: cursor };
  if (ip !== undefined && ip !== "") {
    if (typeof ip !== "string" || !net.isIP(ip)) throw new AppError(400, "errors.validation");
    // Incident logs may retain the mapped address while quarantine stores the IPv4 address.
    const ipv4 = ip.replace(/^::ffff:/i, "");
    filter.ip = net.isIPv4(ipv4) ? { $in: [ipv4, "::ffff:" + ipv4, "::FFFF:" + ipv4, ip] } : ip;
  }
  for (const field of ["level", "source", "mode"]) {
    const value = query[field];
    if (value === undefined || value === "") continue;
    if (!model.schema.path(field)?.enumValues.includes(value)) throw new AppError(400, "errors.validation");
    filter[field] = value;
  }
  if (period !== undefined && period !== "") {
    const hours = { "1h": 1, "24h": 24, "7d": 168 };
    if (quarantines || typeof period !== "string" || !Object.hasOwn(hours, period))
      throw new AppError(400, "errors.validation");
    const now = Date.now();
    filter.createdAt = { $gte: new Date(now - hours[period] * 3600000), $lte: new Date(now) };
  }
  const tablePresentation = require("./tablePresentation");
  const match = tablePresentation.pattern(query.q);
  if (match) {
    const fields = quarantines
      ? ["ip", "reason", "mode"]
      : ["ip", "type", "level", "message", "requestId", "requestIds"];
    filter.$or = fields.map(field => ({ [field]: match }));
  }
  return tablePresentation.mongoPage(model, filter, query, { limit });
}

async function resetBaseline() {
  baselineRps = 0;
  history.length = 0;
  globalWindow = freshWindow();
  previousWindow = null;
  ipWindows.clear();
  await record("baseline.reset", { level: "info", message: "Traffic baseline reset by administrator" });
  return dashboard();
}

cache.configure("security-defense", { ttlMs: 0, maxEntries: 2 });
cache.registerRebuilder("security-defense", loadQuarantines, 25);

module.exports = {
  init,
  stop,
  middleware,
  enforceQuarantine,
  flushQuarantineEvents,
  observeSensitivePath,
  sensitiveCounterStatus: sensitiveCounter.status,
  quarantineStatus,
  settings,
  updateSettings,
  dashboard,
  snapshot,
  page,
  quarantine,
  release,
  resetBaseline,
  clientIp,
  normalizeIp,
  requestScore,
  globalScore,
  scoreLevel
};
