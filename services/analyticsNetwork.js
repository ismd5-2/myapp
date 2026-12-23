"use strict";

// Descriptive only. Never use these lists or request headers to select a trusted client IP.
const { BlockList, isIP } = require("node:net");
const networks = require("./analyticsNetworks.json");
const logger = require("./logger");

function ranges(cidrs) {
  const list = new BlockList();
  for (const cidr of cidrs) {
    const [ip, bits] = cidr.split("/");
    list.addSubnet(ip, Number(bits), isIP(ip) === 6 ? "ipv6" : "ipv4");
  }
  return list;
}

// https://www.cloudflare.com/ips/ — cold start or upstream unavailable.
let edge = ranges([
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "108.162.192.0/18",
  "131.0.72.0/22",
  "141.101.64.0/18",
  "162.158.0.0/15",
  "172.64.0.0/13",
  "173.245.48.0/20",
  "188.114.96.0/20",
  "190.93.240.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32"
]);
// These address pools can also carry privacy relay traffic. Show estimates only.
const warp = ranges(["2a09:bac0::/29", "104.28.0.0/16"]);
const local = ranges([
  "0.0.0.0/8",
  "127.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "::/128",
  "::1/128",
  "fe80::/10",
  "fc00::/7"
]);
const providers = networks.map(({ cidrs, kind, provider, asn }) => ({ list: ranges(cidrs), kind, provider, asn }));
const family = ip => (isIP(ip) === 6 ? "ipv6" : "ipv4");
const isEdge = ip => Boolean(isIP(ip)) && edge.check(ip, family(ip));

function describe(ip) {
  if (!isIP(ip)) return { kind: "unknown" };
  const type = family(ip);
  if (local.check(ip, type)) return { kind: "local" };
  if (edge.check(ip, type)) return { kind: "edge", provider: "Cloudflare" };
  if (warp.check(ip, type)) return { kind: "warp", provider: "Cloudflare" };
  for (const { list, kind, provider, asn } of providers) if (list.check(ip, type)) return { kind, provider, asn };
  return { kind: "client" };
}

function parseFeed(data) {
  const cidrs = [];
  for (const v of [4, 6]) {
    const entries = data?.result?.["ipv" + v + "_cidrs"];
    if (data?.success !== true || !Array.isArray(entries) || !entries.length || entries.length > 256)
      throw Error("invalid ranges");
    for (const entry of entries) {
      const [ip, bits, ...extra] = String(entry).split("/");
      if (
        extra.length ||
        isIP(ip) !== v ||
        !/^\d{1,3}$/.test(bits || "") ||
        Number(bits) < (v === 4 ? 8 : 16) ||
        local.check(ip, family(ip))
      )
        throw Error("invalid prefix");
      cidrs.push(entry);
    }
  }
  return ranges(cidrs);
}

let refreshAt = 0;
async function refresh() {
  const response = await fetch("https://api.cloudflare.com/client/v4/ips", {
    redirect: "error",
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw Error("unavailable");
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    if ((size += chunk.length) > 16384) throw Error("oversize");
    chunks.push(chunk);
  }
  edge = parseFeed(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  refreshAt = Date.now() + 6 * 3600000;
}

function createObserver(report) {
  let alertAfter = 0;
  return (ip, now = Date.now()) => {
    if (!isEdge(ip)) return false;
    if (now >= alertAfter) {
      alertAfter = now + 15 * 60000;
      report("analytics.cloudflare_proxy_ip", {
        alert: true,
        check: "Nginx CF-Connecting-IP / X-Forwarded-For / TRUST_PROXY"
      });
    }
    return true;
  };
}
const observe = createObserver((message, details) => logger.error(message, details));

function recorded(ip) {
  // Background refresh on consented traffic only. Keep the last valid list on failure.
  if (process.env.NODE_ENV === "production" && Date.now() >= refreshAt) {
    refreshAt = Date.now() + 15 * 60000;
    void refresh().catch(() => logger.warn("analytics.cloudflare_ranges_unavailable"));
  }
  return observe(ip);
}

module.exports = { describe, recorded, createObserver, parseFeed };
