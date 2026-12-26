"use strict";
const config = require("./config");
const AppError = require("./appError");
const { hostName } = require("./egress/policy");
const cache = new Map(),
  pending = new Map();
function apiKey() {
  return config.get("tmproxy_api_key", process.env.TMPROXY_API_KEY);
}
async function request(path, body = {}, key = apiKey(), signal) {
  if (!key) throw new AppError(503, "tmproxy.not_configured");
  const response = await fetch("https://tmproxy.com/api/proxy/" + path, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ api_key: key, ...body }),
    signal: AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])])
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || Number(data.code) !== 0 || !data.data) throw new AppError(502, "tmproxy.request_failed");
  return data;
}
function parameter(value) {
  const n = value === "random" ? 0 : Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > 999999) throw new AppError(400, "errors.validation");
  return n;
}
async function getNewProxy(location = "random", isp = 0, key = apiKey(), signal) {
  const result = await request(
    "get-new-proxy",
    { id_location: parameter(location), id_isp: parameter(isp) },
    key,
    signal
  );
  cache.delete(key);
  return result;
}
async function getCurrentProxy(key = apiKey(), signal) {
  return request("get-current-proxy", {}, key, signal);
}
function normalizeProxy(data) {
  const raw = data?.data?.https || data?.data?.socks5 || data?.https || data?.proxy;
  return raw ? String(raw) : null;
}
async function testProxy(proxy) {
  if (!proxy) throw new AppError(400, "tmproxy.proxy_required");
  const value = String(proxy).trim();
  const valid = /^(?:(?:https?|socks5):\/\/)?[^:\s]+:\d{2,5}$/.test(value);
  if (!valid) throw new AppError(400, "tmproxy.invalid_proxy");
  return { valid: true, proxy: value };
}
function parse(data, protocol) {
  const raw = protocol === "socks5" ? data.socks5 : data.https;
  const match = typeof raw === "string" && /^(?:(?:https?|socks5):\/\/)?(\[[\da-f:]+\]|[^\s:/@]+):(\d+)$/i.exec(raw);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 65535) throw new AppError(502, "tmproxy.invalid_proxy");
  const ttl = Number(data.timeout),
    wait = Number(data.next_request);
  if (!Number.isFinite(ttl) || ttl < 0 || !Number.isFinite(wait) || wait < 0)
    throw new AppError(502, "tmproxy.request_failed");
  return {
    type: protocol,
    host: hostName(match[1].replace(/^\[|\]$/g, "")),
    port: Number(match[2]),
    username: String(data.username || ""),
    password: String(data.password || ""),
    expires: ttl > 0 ? Date.now() + ttl * 1000 : 0,
    rotateAt: Date.now() + wait * 1000
  };
}
async function resolve(profile, action = "use", signal) {
  const key = profile.apiKey || apiKey();
  if (!key) throw new AppError(503, "tmproxy.not_configured");
  const saved = cache.get(key);
  if (action === "use" && saved?.until > Date.now()) return parseCached(saved, profile);
  if (pending.has(key)) {
    if (action === "rotate") throw new AppError(409, "egress.cooldown");
    return parseCached(await pending.get(key), profile);
  }
  const task = (async () => {
    let current;
    try {
      current = await getCurrentProxy(key, signal);
    } catch (error) {
      if (action !== "rotate" || error.i18nKey !== "tmproxy.request_failed") throw error;
      // A newly purchased key may have no assigned endpoint yet.
      current = { data: { timeout: 0, next_request: 0 } };
    }
    let data = current.data;
    const ttl = Number(data.timeout),
      wait = Number(data.next_request);
    if (
      action === "rotate" ||
      (action === "check" && profile.auto && ((ttl > 0 && ttl <= 150) || !normalizeProxy(current)))
    ) {
      if (wait === 0) data = (await getNewProxy(profile.location, profile.isp, key, signal)).data;
      else if (action === "rotate") throw new AppError(409, "egress.cooldown");
    }
    const parsed = parse(data, profile.protocol);
    const saved = {
      data,
      expires: parsed.expires,
      rotateAt: parsed.rotateAt,
      until: Math.min(Date.now() + 45000, parsed.expires || Infinity)
    };
    if (cache.size > 32) cache.clear();
    cache.set(key, saved);
    return saved;
  })();
  pending.set(key, task);
  try {
    return parseCached(await task, profile);
  } finally {
    pending.delete(key);
  }
}
function parseCached(saved, p) {
  return { ...parse(saved.data, p.protocol), expires: saved.expires, rotateAt: saved.rotateAt };
}
module.exports = { request, getNewProxy, getCurrentProxy, normalizeProxy, testProxy, parse, resolve };
