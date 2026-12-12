const net = require("node:net");
const config = require("./config");
const secrets = require("./secretCrypto");
const AppError = require("./appError");
const operationLock = require("./operationLock");
const Quarantine = require("../models/SecurityQuarantine");
const Delivery = require("../models/UrlBlocklistDelivery");
const Config = require("../models/Config");

const API = "https://api.cloudflare.com/client/v4";
const LEVELS = ["off", "essentially_off", "low", "medium", "high", "under_attack"];

function decryptToken() {
  const stored = String(config.get("security_cloudflare_api_token", "") || "");
  if (!stored) return "";
  return secrets.isEncrypted(stored) ? secrets.decrypt(stored) : stored;
}

function transition() {
  const value = config.get("security_cloudflare_transition", {});
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function settings() {
  const action = transition();
  const integer = (key, fallback, max) => {
    const value = config.get(key, fallback);
    return Number.isSafeInteger(value) && value >= 1 && value <= max ? value : fallback;
  };
  return {
    enabled: config.get("security_cloudflare_enabled", false) === true,
    zoneId: String(config.get("security_cloudflare_zone_id", "") || "").trim(),
    hasToken: Boolean(config.get("security_cloudflare_api_token", "")),
    autoUnderAttack: config.get("security_cloudflare_auto_under_attack", false) === true,
    edgeQuarantine: config.get("security_cloudflare_edge_quarantine", false) === true,
    escalateBlockedRequests: config.get("security_cloudflare_escalate_blocked_requests", false) === true,
    escalationThreshold: integer("security_cloudflare_escalation_threshold", 50, 10000),
    escalationMinutes: integer("security_cloudflare_escalation_minutes", 300, 1440),
    edgeMode: ["managed_challenge", "block"].includes(config.get("security_cloudflare_edge_mode"))
      ? config.get("security_cloudflare_edge_mode")
      : "managed_challenge",
    managedUnderAttack:
      typeof action.managed === "boolean"
        ? action.managed
        : config.get("security_cloudflare_managed_under_attack", false) === true,
    previousSecurityLevel: String(config.get("security_cloudflare_previous_level", "") || ""),
    actionStatus: ["pending", "unknown", "confirmed", "error"].includes(action.status) ? action.status : "idle",
    desiredUnderAttack: typeof action.desired === "boolean" ? action.desired : null,
    observedSecurityLevel: LEVELS.includes(action.observed) ? action.observed : "",
    observedAt: action.observedAt || null,
    lastError: action.error || ""
  };
}

// The same lease protects provider mutations and credential/zone changes.
async function withZoneLock(work) {
  try {
    return await operationLock.run(
      "security.cloudflare",
      async guard => {
        await config.refresh();
        guard.assert();
        return work(guard);
      },
      { key: "security:cloudflare" }
    );
  } catch (error) {
    if (error.code === "operation_lock_busy" || error.i18nKey === "admin.backup_busy")
      throw new AppError(409, "errors.conflict");
    throw error;
  }
}

async function update(input = {}, req = null) {
  return withZoneLock(async guard => {
    const current = settings();
    const enabled = input.enabled === undefined ? current.enabled : input.enabled === true;
    const zoneId = String(input.zoneId ?? current.zoneId ?? "").trim();
    if (zoneId && !/^[a-f0-9]{32}$/i.test(zoneId)) throw new AppError(400, "errors.validation");
    const autoUnderAttack =
      input.autoUnderAttack === undefined ? current.autoUnderAttack : input.autoUnderAttack === true;
    const edgeQuarantine = input.edgeQuarantine === undefined ? current.edgeQuarantine : input.edgeQuarantine === true;
    const escalateBlockedRequests =
      input.escalateBlockedRequests === undefined
        ? current.escalateBlockedRequests
        : input.escalateBlockedRequests === true;
    const escalationThreshold = input.escalationThreshold ?? current.escalationThreshold;
    const escalationMinutes = input.escalationMinutes ?? current.escalationMinutes;
    if (
      !Number.isSafeInteger(escalationThreshold) ||
      escalationThreshold < 1 ||
      escalationThreshold > 10000 ||
      !Number.isSafeInteger(escalationMinutes) ||
      escalationMinutes < 1 ||
      escalationMinutes > 1440
    )
      throw new AppError(400, "errors.validation");
    const edgeMode = String(input.edgeMode ?? current.edgeMode);
    if (!["managed_challenge", "block"].includes(edgeMode)) throw new AppError(400, "errors.validation");

    if ((!enabled && current.enabled) || zoneId !== current.zoneId || input.clearToken === true) {
      const owned = await Quarantine.exists({
        $or: [{ cloudflareRuleId: { $nin: ["", null] } }, { edgePending: true }]
      });
      const blocklist = await Delivery.exists({
        layer: "cloudflare",
        target: current.zoneId,
        $or: [{ "observed.rules.0": { $exists: true } }, { pending: { $exists: true } }]
      });
      if (owned || blocklist || current.managedUnderAttack || ["pending", "unknown"].includes(current.actionStatus))
        throw new AppError(409, "security_defense.release_edge_first");
    }
    const rows = [
      { key: "security_cloudflare_enabled", value: enabled, type: "boolean" },
      { key: "security_cloudflare_zone_id", value: zoneId, type: "string" },
      { key: "security_cloudflare_auto_under_attack", value: autoUnderAttack, type: "boolean" },
      { key: "security_cloudflare_edge_quarantine", value: edgeQuarantine, type: "boolean" },
      { key: "security_cloudflare_escalate_blocked_requests", value: escalateBlockedRequests, type: "boolean" },
      { key: "security_cloudflare_escalation_threshold", value: escalationThreshold, type: "number" },
      { key: "security_cloudflare_escalation_minutes", value: escalationMinutes, type: "number" },
      { key: "security_cloudflare_edge_mode", value: edgeMode, type: "string" }
    ];
    if (input.clearToken === true) {
      rows.push({ key: "security_cloudflare_api_token", value: "", type: "string" });
    } else if (typeof input.apiToken === "string" && input.apiToken.trim()) {
      if (input.apiToken.trim().length > 1000) throw new AppError(400, "errors.validation");
      rows.push({
        key: "security_cloudflare_api_token",
        value: secrets.encrypt(input.apiToken.trim()),
        type: "string"
      });
    }
    if (zoneId !== current.zoneId) rows.push({ key: "security_cloudflare_transition", value: {}, type: "object" });
    guard.assert();
    if (req) {
      const after = {
        enabled,
        zoneId,
        autoUnderAttack,
        edgeQuarantine,
        escalateBlockedRequests,
        escalationThreshold,
        escalationMinutes,
        edgeMode,
        hasToken:
          input.clearToken === true
            ? false
            : Boolean((typeof input.apiToken === "string" && input.apiToken.trim()) || current.hasToken)
      };
      await require("./audit").transaction(
        req,
        {
          action: "security.cloudflare_settings",
          resource: "security",
          before: Object.fromEntries(Object.keys(after).map(key => [key, current[key]])),
          after,
          metadata: {
            tokenUpdated:
              input.clearToken !== true && typeof input.apiToken === "string" && Boolean(input.apiToken.trim()),
            tokenCleared: input.clearToken === true
          }
        },
        async tx => {
          guard.assert();
          await config.setMany(rows, tx);
          guard.assert();
        }
      );
    } else await config.setMany(rows);
    return settings();
  });
}

function providerFailure(response) {
  const error = new AppError(response.status >= 400 && response.status < 500 ? 400 : 502, "errors.external_service", {
    provider: "Cloudflare",
    detail: "Cloudflare API rejected the request"
  });
  error.providerStatus = response.status;
  if (response.status === 429) {
    const value = response.headers?.get?.("retry-after");
    const delay = /^\d+$/.test(value || "") ? Number(value) * 1000 : Date.parse(value) - Date.now();
    if (Number.isSafeInteger(delay) && delay > 0 && delay <= 86400000 * 30) error.retryAfterMs = delay;
  }
  return error;
}

async function request(path, { method = "GET", body } = {}) {
  const state = settings();
  const token = decryptToken();
  if (!state.enabled || !state.zoneId || !token) throw new AppError(409, "errors.validation");
  return requestWithToken(token, path, { method, body });
}

async function requestWithToken(token, path, { method = "GET", body, envelope = false } = {}) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new AppError(502, "errors.external_service", { provider: "Cloudflare", detail: "Request timed out" }));
    }, 8000);
    timer.unref?.();
  });
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch(API + path, {
          method,
          redirect: "error",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal
        });
        if (!response.ok) {
          await response.body?.cancel?.().catch(() => {});
          throw providerFailure(response);
        }
        let data;
        if (response.body?.getReader) {
          const reader = response.body.getReader();
          const chunks = [];
          let size = 0;
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              size += value.length;
              if (size > 512 * 1024) {
                await reader.cancel();
                throw new Error("Cloudflare response too large");
              }
              chunks.push(Buffer.from(value));
            }
          } finally {
            reader.releaseLock();
          }
          data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } else data = await response.json();
        if (path === "/graphql") {
          if (!data.data || data.errors?.length) throw providerFailure(response);
          return data.data;
        }
        if (data.success !== true) throw providerFailure(response);
        return envelope ? data : data.result;
      })(),
      deadline
    ]);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(502, "errors.external_service", { provider: "Cloudflare", detail: "Cloudflare request failed" });
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function securityLevel(zoneId = settings().zoneId) {
  const result = await request("/zones/" + zoneId + "/settings/security_level");
  return {
    value: result?.value || "",
    editable: result?.editable !== false,
    modifiedOn: result?.modified_on || null
  };
}

async function setSecurityLevel(value, zoneId = settings().zoneId) {
  if (!LEVELS.includes(value)) throw new AppError(400, "errors.validation");
  const result = await request("/zones/" + zoneId + "/settings/security_level", {
    method: "PATCH",
    body: { value }
  });
  return { value: result?.value || value, modifiedOn: result?.modified_on || null };
}

async function saveTransition(action, managed, guard) {
  guard.assert();
  await config.setMany([
    { key: "security_cloudflare_transition", value: { ...action, managed }, type: "object" },
    { key: "security_cloudflare_managed_under_attack", value: managed, type: "boolean" },
    {
      key: "security_cloudflare_previous_level",
      value: managed || action.status === "unknown" ? action.previous : "",
      type: "string"
    }
  ]);
}

async function observeTransition(action, guard, failure) {
  let observed;
  try {
    observed = await securityLevel(action.zoneId);
  } catch (error) {
    await saveTransition({ ...action, status: "unknown", error: "cloudflare_unconfirmed" }, action.wasManaged, guard);
    throw failure || error;
  }
  guard.assert();
  const reached = observed.value === action.target;
  // An enable action only owns Under Attack when it had to change the level.
  const managed = action.desired
    ? reached && action.ownsChange
    : !reached && action.wasManaged && observed.value === "under_attack";
  await saveTransition(
    {
      ...action,
      observed: observed.value,
      observedAt: new Date().toISOString(),
      status: reached ? "confirmed" : "error",
      error: reached ? "" : "cloudflare_target_not_observed"
    },
    managed,
    guard
  );
  if (!reached) throw failure || new AppError(502, "errors.external_service", { provider: "Cloudflare" });
  return { enabled: observed.value === "under_attack", managed, securityLevel: observed.value, confirmed: true };
}

async function noteThreat() {
  await Config.updateOne(
    { key: "security_cloudflare_last_threat_at" },
    {
      $max: { value: Date.now() },
      $setOnInsert: { key: "security_cloudflare_last_threat_at", type: "number", public: false }
    },
    { upsert: true }
  );
}

async function setUnderAttack(enabled, { automatic = false, recoveryMinutes = 15 } = {}) {
  return withZoneLock(async guard => {
    let state = settings();
    if (
      !enabled &&
      automatic &&
      Date.now() - Number(config.get("security_cloudflare_last_threat_at", 0)) < recoveryMinutes * 60000
    )
      throw new AppError(409, "errors.conflict");
    if (["pending", "unknown"].includes(state.actionStatus)) {
      await observeTransition(transition(), guard);
      await config.refresh();
      state = settings();
    }
    const current = await securityLevel();
    guard.assert();
    const target = enabled
      ? "under_attack"
      : state.previousSecurityLevel && state.previousSecurityLevel !== "under_attack"
        ? state.previousSecurityLevel
        : "high";
    // Never take ownership of an existing provider-side setting, or restore over an external change.
    if (
      (enabled && current.value === "under_attack") ||
      (!enabled && (!state.managedUnderAttack || current.value !== "under_attack"))
    ) {
      const managed = enabled && state.managedUnderAttack;
      await saveTransition(
        {
          zoneId: state.zoneId,
          desired: enabled,
          target: current.value,
          previous: state.previousSecurityLevel,
          observed: current.value,
          observedAt: new Date().toISOString(),
          status: "confirmed",
          error: ""
        },
        managed,
        guard
      );
      return { enabled: current.value === "under_attack", managed, securityLevel: current.value, confirmed: true };
    }
    const action = {
      zoneId: state.zoneId,
      desired: enabled,
      target,
      previous: enabled ? current.value : state.previousSecurityLevel || "high",
      wasManaged: state.managedUnderAttack,
      ownsChange: enabled,
      status: "pending",
      observed: current.value,
      observedAt: new Date().toISOString(),
      error: ""
    };
    await saveTransition(action, state.managedUnderAttack, guard);
    let failure;
    try {
      guard.assert();
      await setSecurityLevel(target, state.zoneId);
    } catch (error) {
      failure = error;
    }
    return observeTransition(action, guard, failure);
  });
}

async function reconcile() {
  if (!settings().enabled || !["pending", "unknown"].includes(settings().actionStatus)) return;
  return withZoneLock(guard => observeTransition(transition(), guard));
}

function ipTarget(ip) {
  const version = net.isIP(String(ip || ""));
  if (!version) throw new AppError(400, "errors.validation");
  return version === 6 ? "ip6" : "ip";
}

function ownedNote(operationId) {
  if (!/^[a-f0-9-]{36}$/i.test(operationId)) throw new AppError(400, "errors.validation");
  return "Core Defense " + operationId;
}

async function createIpRule(ip, mode = null, { zoneId = settings().zoneId, operationId } = {}) {
  const action = mode || settings().edgeMode;
  if (!["managed_challenge", "block"].includes(action)) throw new AppError(400, "errors.validation");
  const result = await request("/zones/" + zoneId + "/firewall/access_rules/rules", {
    method: "POST",
    body: {
      mode: action,
      configuration: { target: ipTarget(ip), value: ip },
      notes: operationId ? ownedNote(operationId) : "Security Defense Center automatic quarantine"
    }
  });
  if (!result?.id) throw new AppError(502, "errors.external_service", { provider: "Cloudflare" });
  return { id: result.id, mode: result.mode || action, ip };
}

async function findIpRules(ip, { zoneId, operationId }) {
  const note = ownedNote(operationId);
  const rules = [];
  for (let page = 1; page <= 10; page++) {
    const query = new URLSearchParams({
      "configuration.target": ipTarget(ip),
      "configuration.value": ip,
      per_page: "50",
      page: String(page)
    });
    const items = await request("/zones/" + zoneId + "/firewall/access_rules/rules?" + query);
    if (!Array.isArray(items)) throw new AppError(502, "errors.external_service", { provider: "Cloudflare" });
    rules.push(...items.filter(item => item.notes === note && item.configuration?.value === ip));
    if (items.length < 50) return rules;
  }
  throw new AppError(502, "errors.external_service", { provider: "Cloudflare", detail: "Rule lookup limit reached" });
}

async function deleteIpRule(ruleId, { zoneId = settings().zoneId } = {}) {
  if (!ruleId) return null;
  try {
    return await request("/zones/" + zoneId + "/firewall/access_rules/rules/" + encodeURIComponent(ruleId), {
      method: "DELETE"
    });
  } catch (error) {
    if (error.providerStatus === 404) return null;
    throw error;
  }
}

async function test() {
  const level = await securityLevel();
  return { connected: true, securityLevel: level.value, editable: level.editable };
}

module.exports = {
  settings,
  update,
  test,
  securityLevel,
  setSecurityLevel,
  setUnderAttack,
  createIpRule,
  deleteIpRule,
  findIpRules,
  withZoneLock,
  request,
  requestWithToken,
  reconcile,
  noteThreat
};
