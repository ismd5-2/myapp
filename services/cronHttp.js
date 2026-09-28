const https = require("node:https");
const dns = require("node:dns");
const net = require("node:net");
const AppError = require("./appError");

function isPublicAddress(address) {
  if (net.isIP(address) === 4) {
    const [a, b, c] = address.split(".").map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || b === 2)) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (net.isIP(address) === 6) {
    const lower = address.toLowerCase();
    return /^[23][0-9a-f]/.test(lower) && !lower.startsWith("2001:db8:");
  }
  return false;
}
function validateUrl(raw) {
  if (typeof raw !== "string" || raw.length > 2048) throw new AppError(400, "errors.validation");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError(400, "errors.validation");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== "443") ||
    net.isIP(url.hostname) ||
    !url.hostname.includes(".") ||
    /\.(localhost|local|internal|test|invalid)$/i.test(url.hostname)
  ) {
    throw new AppError(400, "errors.validation");
  }
  return url;
}
function normalizeRequest(source = {}) {
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new AppError(400, "errors.validation");
  const url = validateUrl(source.url).toString();
  const method = String(source.method || "GET").toUpperCase();
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new AppError(400, "errors.validation");
  const timeoutSeconds = Number(source.timeoutSeconds ?? 10);
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 30)
    throw new AppError(400, "errors.validation");
  const body = String(source.body || "");
  if (body.length > 8192 || ((method === "GET" || method === "HEAD") && body))
    throw new AppError(400, "errors.validation");
  const supplied = source.headers || {};
  const headers = supplied instanceof Map ? Object.fromEntries(supplied) : supplied;
  if (!headers || typeof headers !== "object" || Array.isArray(headers) || Object.keys(headers).length > 20)
    throw new AppError(400, "errors.validation");
  const safeHeaders = {};
  const forbidden = new Set([
    "host",
    "connection",
    "content-length",
    "transfer-encoding",
    "proxy-authorization",
    "upgrade"
  ]);
  for (const [name, value] of Object.entries(headers)) {
    if (
      !/^[A-Za-z0-9-]{1,64}$/.test(name) ||
      forbidden.has(name.toLowerCase()) ||
      typeof value !== "string" ||
      value.length > 2048 ||
      /[\r\n]/.test(value)
    )
      throw new AppError(400, "errors.validation");
    safeHeaders[name] = value;
  }
  return {
    url,
    method,
    body,
    headers: safeHeaders,
    timeoutSeconds,
    redirectSuccess: source.redirectSuccess === true,
    saveResponse: source.saveResponse !== false
  };
}
async function runHttp(source) {
  const settings = normalizeRequest(source);
  const url = new URL(settings.url);
  const started = Date.now();
  const result = await new Promise((resolve, reject) => {
    const request = https.request(
      url,
      {
        method: settings.method,
        headers: settings.headers,
        timeout: settings.timeoutSeconds * 1000,
        lookup(hostname, options, callback) {
          dns.lookup(hostname, { all: true }, (error, addresses) => {
            if (error) return callback(error);
            if (!addresses.length || addresses.some(item => !isPublicAddress(item.address))) {
              return callback(new Error("HTTP cron destination is not public"));
            }
            const chosen = addresses.find(item => !options.family || item.family === options.family) || addresses[0];
            callback(null, chosen.address, chosen.family);
          });
        }
      },
      response => {
        let bytes = 0;
        const chunks = [];
        response.on("data", chunk => {
          bytes += chunk.length;
          if (bytes > 65536) return request.destroy(new Error("HTTP response exceeded 64 KB"));
          if (settings.saveResponse && chunks.reduce((sum, item) => sum + item.length, 0) < 16384)
            chunks.push(Buffer.from(chunk));
        });
        response.on("end", () =>
          resolve({
            statusCode: response.statusCode || 0,
            response: settings.saveResponse ? Buffer.concat(chunks).subarray(0, 16384).toString("utf8") : ""
          })
        );
        response.on("error", reject);
      }
    );
    const deadline = setTimeout(
      () => request.destroy(new Error("HTTP request timed out")),
      settings.timeoutSeconds * 1000
    );
    request.on("close", () => clearTimeout(deadline));
    request.on("timeout", () => request.destroy(new Error("HTTP request timed out")));
    request.on("error", reject);
    request.end(settings.body || undefined);
  });
  const success =
    (result.statusCode >= 200 && result.statusCode < 300) ||
    (settings.redirectSuccess && result.statusCode >= 300 && result.statusCode < 400);
  if (!success) {
    const error = new Error("HTTP " + result.statusCode);
    error.statusCode = result.statusCode;
    error.responseBody = result.response;
    throw error;
  }
  return { statusCode: result.statusCode, durationMs: Date.now() - started, response: result.response };
}
module.exports = { normalizeRequest, runHttp, isPublicAddress, validateUrl };
