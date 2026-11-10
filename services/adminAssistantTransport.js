"use strict";
const http = require("node:http");
const https = require("node:https");
const dns = require("node:dns/promises");
const net = require("node:net");
const { isPublicAddress } = require("./cronHttp");
const AppError = require("./appError");
const MAX_BYTES = 2 * 1024 * 1024;

function blocked(address) {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a >= 224 || (a === 169 && b === 254) || ip === "100.100.100.200";
  }
  return !net.isIP(ip) || ip === "::" || ip === "fd00:ec2::254" || /^(?:fe[89ab]|ff|::ffff:)/i.test(ip);
}
function validateUrl(value, network = "public", allowStreamQuery = false) {
  let url;
  try {
    if (typeof value !== "string" || value.length > 1000) throw Error();
    url = new URL(value);
  } catch {
    throw new AppError(400, "admin_ai.invalid_endpoint");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    url.username ||
    url.password ||
    (url.search && !(allowStreamQuery && url.search === "?alt=sse")) ||
    url.hash ||
    !["https:", ...(network === "trusted" ? ["http:"] : [])].includes(url.protocol) ||
    (net.isIP(host) && (blocked(host) || (network !== "trusted" && !isPublicAddress(host)))) ||
    /(?:^|\.)(?:metadata|metadata\.google\.internal)$/.test(host)
  )
    throw new AppError(400, "admin_ai.invalid_endpoint");
  return url;
}
async function resolve(url, network, resolver = dns.lookup) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = net.isIP(host)
    ? [{ address: host, family: net.isIP(host) }]
    : await resolver(host, { all: true, verbatim: true });
  if (
    !addresses.length ||
    addresses.some(item => blocked(item.address) || (network !== "trusted" && !isPublicAddress(item.address)))
  )
    throw new AppError(400, "admin_ai.invalid_endpoint");
  return addresses;
}
async function request(raw, options, { network = "public", resolver } = {}) {
  const url = validateUrl(raw, network, true);
  const signal = options.signal || AbortSignal.timeout(options.timeoutMs || 60000);
  signal.throwIfAborted();
  const addresses = await new Promise((accept, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    resolve(url, network, resolver).then(
      value => {
        signal.removeEventListener("abort", abort);
        accept(value);
      },
      error => {
        signal.removeEventListener("abort", abort);
        reject(error);
      }
    );
  });
  signal.throwIfAborted();
  return new Promise((accept, reject) => {
    let response,
      bytes = 0;
    const client = url.protocol === "https:" ? https : http;
    const req = client.request(
      url,
      {
        method: options.method || "POST",
        headers: { ...options.headers, "Accept-Encoding": "identity" },
        agent: false,
        signal,
        lookup: (_host, lookupOptions, done) => {
          const family = typeof lookupOptions === "number" ? lookupOptions : lookupOptions?.family;
          const eligible = family ? addresses.filter(item => item.family === family) : addresses;
          if (!eligible.length) return done(new Error("address_family_unavailable"));
          if (lookupOptions?.all) done(null, eligible);
          else done(null, eligible[0].address, eligible[0].family);
        }
      },
      res => {
        response = res;
        if ((res.statusCode || 0) >= 300 && (res.statusCode || 0) < 400) {
          res.destroy();
          reject(new AppError(502, "admin_ai.provider_redirect"));
          return;
        }
        async function* chunks() {
          for await (const chunk of res) {
            bytes += chunk.length;
            if (bytes > MAX_BYTES) {
              req.destroy();
              throw new AppError(502, "admin_ai.provider_too_large");
            }
            yield chunk;
          }
        }
        const body = chunks();
        accept({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          headers: { get: name => res.headers[name.toLowerCase()] || "" },
          body,
          async json() {
            const pieces = [];
            for await (const chunk of body) pieces.push(Buffer.from(chunk));
            return JSON.parse(Buffer.concat(pieces).toString("utf8"));
          },
          cancel: () => req.destroy()
        });
      }
    );
    // A total deadline also covers a provider that keeps sending tiny chunks.
    const timer = setTimeout(
      () => req.destroy(new AppError(504, "admin_ai.provider_timeout")),
      options.timeoutMs || 60000
    );
    req.on("close", () => clearTimeout(timer));
    req.on("error", error => {
      response?.destroy();
      reject(error);
    });
    req.end(options.body);
  });
}
module.exports = { request, validateUrl, resolve, blocked, MAX_BYTES };
