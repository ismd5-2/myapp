"use strict";
const { isIP, SocketAddress } = require("node:net");
const AppError = require("./appError");
const http = require("./cronHttp");

function canonical(ip) {
  if (typeof ip !== "string" || ip.length > 45 || ip.includes("%")) return "";
  const family = isIP(ip);
  if (family === 6) return new SocketAddress({ address: ip, family: "ipv6" }).address.replace(/^::ffff:/, "");
  return family === 4 ? ip : "";
}

async function lookup(value) {
  const ip = canonical(value);
  if (!http.isPublicAddress(ip)) throw new AppError(400, "analytics_v2.ip_public_only");

  let data;
  try {
    const { response } = await http.runHttp({
      url: "https://ipinfo.io/" + ip + "/json",
      headers: { Accept: "application/json" },
      timeoutSeconds: 5
    });
    data = JSON.parse(response);
  } catch (error) {
    if (error.statusCode === 429) throw new AppError(429, "analytics_v2.ip_quota");
    throw new AppError(502, "analytics_v2.ip_unavailable");
  }
  if (canonical(data?.ip) !== ip || data.bogon || data.error) throw new AppError(502, "analytics_v2.ip_unavailable");
  const result = { ip };
  for (const field of ["hostname", "org", "city", "region", "country", "postal", "loc", "timezone"]) {
    const text = data[field];
    if (typeof text === "string" && text.trim()) result[field] = text.replace(/\s+/g, " ").trim().slice(0, 255);
  }
  if (Object.keys(result).length === 1) throw new AppError(502, "analytics_v2.ip_unavailable");
  return result;
}

module.exports = { lookup };
