"use strict";
const https = require("node:https");
const { BankingError } = require("./validation");
const origins = new Set([
  "https://onlinebanking.techcombank.com.vn",
  "https://identity-tcb.techcombank.com.vn",
  "https://digiapp.vietcombank.com.vn",
  "https://online.mbbank.com.vn"
]);
function target(value) {
  const url = new URL(value);
  if (!origins.has(url.origin) || url.username || url.password || url.hash) throw new BankingError("forbidden", 403);
  return url;
}
// Fixed bank origins; TLS verification stays enabled. Never follow redirects.
module.exports = () => {
  const pending = new Set();
  let stopped = false;
  async function request(value, options = {}) {
    if (stopped) throw new BankingError("disabled", 503);
    const endpoint = target(value);
    const body = options.body === undefined ? null : Buffer.from(options.body);
    if (body?.length > 256 * 1024) throw new BankingError();
    const controller = new AbortController();
    pending.add(controller);
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      return await new Promise((resolve, reject) => {
        const req = https.request(
          endpoint,
          {
            method: options.method || (body ? "POST" : "GET"),
            signal: controller.signal,
            headers: {
              accept: "application/json",
              ...options.headers,
              ...(body ? { "content-length": body.length } : {})
            }
          },
          res => {
            let size = 0;
            const chunks = [];
            res.on("data", chunk => {
              size += chunk.length;
              if (size > 1024 * 1024) req.destroy(new BankingError("api_invalid", 502));
              else chunks.push(chunk);
            });
            res.on("error", () => reject(new BankingError("api_failed", 502)));
            res.on("end", () => {
              if (res.statusCode < 200 || res.statusCode >= 300)
                return reject(
                  new BankingError(
                    res.statusCode >= 400 && res.statusCode < 500 ? "api_rejected" : "api_failed",
                    res.statusCode >= 400 && res.statusCode < 500 ? 400 : 502
                  )
                );
              const bytes = Buffer.concat(chunks);
              if (options.binary) return resolve({ data: bytes, headers: res.headers });
              try {
                resolve({ data: JSON.parse(bytes.toString("utf8")), headers: res.headers });
              } catch {
                reject(new BankingError("api_invalid", 502));
              }
            });
          }
        );
        req.on("error", error => reject(error instanceof BankingError ? error : new BankingError("api_failed", 502)));
        req.end(body);
      });
    } finally {
      clearTimeout(timer);
      pending.delete(controller);
    }
  }
  return {
    request,
    stop() {
      stopped = true;
      for (const item of pending) item.abort();
    }
  };
};
module.exports.target = target;
