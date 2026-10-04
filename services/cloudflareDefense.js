const net = require("node:net");
const config = require("./config");
const secrets = require("./secretCrypto");
const AppError = require("./appError");

const API = "https://api.cloudflare.com/client/v4";

function decryptToken() {
  const stored = String(config.get("security_cloudflare_api_token", "") || "");
  if (!stored) return "";
  if (stored.startsWith("v1.")) return secrets.decrypt(stored);
  return stored;
}

function settings() {
  return {
    enabled: config.get("security_cloudflare_enabled", false) === true,
    zoneId: String(config.get("security_cloudflare_zone_id", "") || "").trim(),
    hasToken: Boolean(config.get("security_cloudflare_api_token", "")),
    autoUnderAttack: config.get("security_cloudflare_auto_under_attack", false) === true,
    edgeQuarantine: config.get("security_cloudflare_edge_quarantine", false) === true,
    edgeMode: ["managed_challenge", "block"].includes(config.get("security_cloudflare_edge_mode"))
      ? config.get("security_cloudflare_edge_mode")
      : "managed_challenge",
    managedUnderAttack: config.get("security_cloudflare_managed_under_attack", false) === true,
    previousSecurityLevel: String(config.get("security_cloudflare_previous_level", "") || "")
  };
}

async function update(input = {}) {
  const current = settings();
  const enabled = input.enabled === undefined ? current.enabled : input.enabled === true;
  const zoneId = String(input.zoneId ?? current.zoneId ?? "").trim();
  if (zoneId && !/^[a-f0-9]{32}$/i.test(zoneId)) throw new AppError(400, "errors.validation");

  const autoUnderAttack =
    input.autoUnderAttack === undefined ? current.autoUnderAttack : input.autoUnderAttack === true;
  const edgeQuarantine = input.edgeQuarantine === undefined ? current.edgeQuarantine : input.edgeQuarantine === true;
  const edgeMode = String(input.edgeMode ?? current.edgeMode);
  if (!["managed_challenge", "block"].includes(edgeMode)) throw new AppError(400, "errors.validation");

  const rows = [
    { key: "security_cloudflare_enabled", value: enabled, type: "boolean", description: "Cloudflare defense enabled" },
    { key: "security_cloudflare_zone_id", value: zoneId, type: "string", description: "Cloudflare zone id" },
    {
      key: "security_cloudflare_auto_under_attack",
      value: autoUnderAttack,
      type: "boolean",
      description: "Automatically enable Cloudflare Under Attack mode"
    },
    {
      key: "security_cloudflare_edge_quarantine",
      value: edgeQuarantine,
      type: "boolean",
      description: "Mirror quarantined IPs to Cloudflare"
    },
    {
      key: "security_cloudflare_edge_mode",
      value: edgeMode,
      type: "string",
      description: "Cloudflare edge quarantine mode"
    }
  ];

  if (input.clearToken === true) {
    rows.push({
      key: "security_cloudflare_api_token",
      value: "",
      type: "string",
      description: "Encrypted Cloudflare API token"
    });
  } else if (typeof input.apiToken === "string" && input.apiToken.trim()) {
    if (input.apiToken.trim().length > 1000) throw new AppError(400, "errors.validation");
    rows.push({
      key: "security_cloudflare_api_token",
      value: secrets.encrypt(input.apiToken.trim()),
      type: "string",
      description: "Encrypted Cloudflare API token"
    });
  }

  await config.setMany(rows);
  return settings();
}

async function request(path, { method = "GET", body } = {}) {
  const state = settings();
  const token = decryptToken();
  if (!state.enabled || !state.zoneId || !token) throw new AppError(409, "errors.validation");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  timeout.unref?.();
  let response;
  try {
    response = await fetch(API + path, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json"
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    });
  } catch (error) {
    throw new AppError(502, "errors.external_service", { provider: "Cloudflare", detail: error.message });
  } finally {
    clearTimeout(timeout);
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success !== true) {
    const message =
      data.errors
        ?.map(item => item.message)
        .filter(Boolean)
        .join("; ") || "Cloudflare API error";
    throw new AppError(response.status >= 400 && response.status < 500 ? 400 : 502, "errors.external_service", {
      provider: "Cloudflare",
      detail: message
    });
  }
  return data.result;
}

async function securityLevel() {
  const { zoneId } = settings();
  const result = await request("/zones/" + zoneId + "/settings/security_level");
  return {
    value: result?.value || "",
    editable: result?.editable !== false,
    modifiedOn: result?.modified_on || null
  };
}

async function setSecurityLevel(value) {
  if (!["off", "essentially_off", "low", "medium", "high", "under_attack"].includes(value))
    throw new AppError(400, "errors.validation");
  const { zoneId } = settings();
  const result = await request("/zones/" + zoneId + "/settings/security_level", {
    method: "PATCH",
    body: { value }
  });
  return { value: result?.value || value, modifiedOn: result?.modified_on || null };
}

async function setUnderAttack(enabled) {
  const state = settings();
  if (enabled) {
    const current = await securityLevel();
    if (current.value !== "under_attack") {
      await config.setMany([
        {
          key: "security_cloudflare_previous_level",
          value: current.value || "high",
          type: "string",
          description: "Security level before automated Under Attack"
        },
        {
          key: "security_cloudflare_managed_under_attack",
          value: true,
          type: "boolean",
          description: "Under Attack was enabled by this application"
        }
      ]);
      await setSecurityLevel("under_attack");
    }
    return { enabled: true, previous: current.value || state.previousSecurityLevel || "high" };
  }

  const next =
    state.previousSecurityLevel && state.previousSecurityLevel !== "under_attack"
      ? state.previousSecurityLevel
      : "high";
  if (state.managedUnderAttack) await setSecurityLevel(next);
  await config.setMany([
    {
      key: "security_cloudflare_managed_under_attack",
      value: false,
      type: "boolean",
      description: "Under Attack was enabled by this application"
    },
    {
      key: "security_cloudflare_previous_level",
      value: "",
      type: "string",
      description: "Security level before automated Under Attack"
    }
  ]);
  return { enabled: false, restored: next };
}

function ipTarget(ip) {
  const version = net.isIP(String(ip || ""));
  if (!version) throw new AppError(400, "errors.validation");
  return version === 6 ? "ip6" : "ip";
}

async function createIpRule(ip, mode = null) {
  const state = settings();
  const action = mode || state.edgeMode;
  if (!["managed_challenge", "block"].includes(action)) throw new AppError(400, "errors.validation");
  const result = await request("/zones/" + state.zoneId + "/firewall/access_rules/rules", {
    method: "POST",
    body: {
      mode: action,
      configuration: { target: ipTarget(ip), value: ip },
      notes: "Security Defense Center automatic quarantine"
    }
  });
  return { id: result?.id || "", mode: result?.mode || action, ip };
}

async function deleteIpRule(ruleId) {
  if (!ruleId) return null;
  const { zoneId } = settings();
  return request("/zones/" + zoneId + "/firewall/access_rules/rules/" + encodeURIComponent(ruleId), {
    method: "DELETE"
  });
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
  deleteIpRule
};
