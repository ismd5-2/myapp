"use strict";
const dns = require("node:dns/promises");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const { BankingError } = require("./validation");
const operations = new Set([
  "capabilities",
  "login",
  "login-otp",
  "refresh",
  "balance",
  "transactions",
  "transfer-prepare",
  "transfer-confirm",
  "transfer-status",
  "transfer-cancel"
]);
function url(value) {
  let target;
  try {
    target = new URL(value);
  } catch {
    throw new BankingError();
  }
  const allowed = (process.env.BANKING_CONNECTOR_ORIGINS || "").split(",").map(item => item.trim());
  if (
    target.username ||
    target.password ||
    target.search ||
    target.hash ||
    (target.protocol !== "https:" && !(target.protocol === "http:" && allowed.includes(target.origin)))
  )
    throw new BankingError();
  return target;
}
function publicIp(value) {
  if (net.isIP(value) === 4) {
    const [a, b, c] = value.split(".").map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  return net.isIP(value) === 6 && /^[23]/i.test(value) && !/^2001:db8:/i.test(value);
}
module.exports = () => {
  let closing = false;
  const pending = new Set();
  async function call(settings, bank, operation, payload = {}, idempotencyKey = "") {
    if (closing) throw new BankingError("disabled", 503);
    if (!settings?.enabled || !settings.url || !settings.apiKey) throw new BankingError("connector_required", 409);
    if (!operations.has(operation) || !new Set(["tcb", "mb", "vcb"]).has(bank)) throw new BankingError();
    const endpoint = url(settings.url);
    endpoint.pathname = endpoint.pathname.replace(/\/$/, "") + "/v1/banking/" + bank + "/" + operation;
    const body = Buffer.from(JSON.stringify(payload));
    if (body.length > 256 * 1024) throw new BankingError();
    const controller = new AbortController();
    pending.add(controller);
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const records = await Promise.race([
        dns.lookup(endpoint.hostname, { all: true, verbatim: true }),
        new Promise((_, reject) =>
          controller.signal.addEventListener("abort", () => reject(new BankingError("connector_failed", 502)), {
            once: true
          })
        )
      ]);
      const trusted = (process.env.BANKING_CONNECTOR_ORIGINS || "")
        .split(",")
        .map(item => item.trim())
        .includes(endpoint.origin);
      if (!records.length || (!trusted && records.some(item => !publicIp(item.address))))
        throw new BankingError("forbidden", 403);
      if (closing || controller.signal.aborted) throw new BankingError("disabled", 503);
      return await new Promise((resolve, reject) => {
        const target = records[0];
        const req = (endpoint.protocol === "https:" ? https : http).request(
          endpoint,
          {
            method: "POST",
            signal: controller.signal,
            headers: {
              "content-type": "application/json",
              "content-length": body.length,
              authorization: "Bearer " + settings.apiKey,
              ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {})
            },
            lookup: (_host, options, done) =>
              done(null, options.all ? [target] : target.address, options.all ? undefined : target.family)
          },
          res => {
            let bytes = 0;
            const chunks = [];
            res.on("data", chunk => {
              bytes += chunk.length;
              if (bytes > 1024 * 1024) req.destroy(new BankingError("connector_invalid", 502));
              else chunks.push(chunk);
            });
            res.on("error", () => reject(new BankingError("connector_failed", 502)));
            res.on("end", () => {
              let result;
              try {
                result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              } catch {
                return reject(new BankingError("connector_invalid", 502));
              }
              if (res.statusCode !== 200 || result.ok !== true) {
                const uncertain = res.statusCode >= 500 || (res.statusCode >= 300 && res.statusCode < 400);
                return reject(
                  new BankingError(uncertain ? "connector_failed" : "connector_rejected", uncertain ? 502 : 400)
                );
              }
              if (!result.data || typeof result.data !== "object" || Array.isArray(result.data))
                return reject(new BankingError("connector_invalid", 502));
              resolve(result.data);
            });
          }
        );
        req.on("error", error =>
          reject(error instanceof BankingError ? error : new BankingError("connector_failed", 502))
        );
        req.end(body);
      });
    } catch (error) {
      if (error instanceof BankingError) throw error;
      throw new BankingError("connector_failed", 502);
    } finally {
      clearTimeout(timeout);
      pending.delete(controller);
    }
  }
  return {
    call,
    stop() {
      closing = true;
      for (const controller of pending) controller.abort();
    }
  };
};
module.exports.url = url;
module.exports.publicIp = publicIp;
