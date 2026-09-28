/**
 * Tích hợp dịch vụ proxy TMProxy.
 */
const config = require("./config");
const AppError = require("./appError");
function apiKey() {
  return config.get("tmproxy_api_key", process.env.TMPROXY_API_KEY);
}
async function request(path, body = {}) {
  const key = apiKey();
  if (!key) throw new AppError(503, "tmproxy.not_configured");
  const response = await fetch(`https://tmproxy.com/api/proxy/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ api_key: key, ...body }),
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new AppError(502, "tmproxy.request_failed");
  return data;
}
async function getNewProxy(location = "random") {
  return request("get-new-proxy", { location });
}
async function getCurrentProxy() {
  return request("get-current-proxy");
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
module.exports = { request, getNewProxy, getCurrentProxy, normalizeProxy, testProxy };
