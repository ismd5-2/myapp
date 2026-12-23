"use strict";
const { createHash } = require("node:crypto");
const jwt = require("jsonwebtoken");
const config = require("./config");
const { requestJson } = require("./authHttp");
const validation = require("./seoValidation");
const rendering = require("./seoRendering");
const AppError = require("./appError");

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const MAX_AGE = 15 * 60000;
const cache = new Map();
let token, inflight;

function configuration() {
  try {
    const savedProperty = config.get("seo_search_console_property");
    const savedCredential = config.get("seo_search_console_service_account_credential");
    const hasSaved = savedProperty !== null || savedCredential !== null;
    const property = (hasSaved ? savedProperty : process.env.SEARCH_CONSOLE_PROPERTY)?.trim();
    const encoded = (hasSaved ? savedCredential : process.env.SEARCH_CONSOLE_SERVICE_ACCOUNT_B64)?.trim();
    const origin = rendering.origin();
    if (!origin || !property || !encoded || encoded.length > 16384) return null;
    const value = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
    if (
      value.type !== "service_account" ||
      typeof value.client_email !== "string" ||
      !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.iam\.gserviceaccount\.com$/i.test(value.client_email) ||
      typeof value.private_key !== "string"
    )
      return null;
    const site = new URL(origin);
    if (property.startsWith("sc-domain:")) {
      const domain = property.slice(10);
      if (!/^[a-z0-9.-]+$/.test(domain) || (site.hostname !== domain && !site.hostname.endsWith("." + domain)))
        return null;
    } else if (property !== site.origin + "/") return null;
    const revision = createHash("sha256")
      .update(JSON.stringify([site.origin, property, value.client_email, value.private_key]))
      .digest("hex");
    return { property, origin: site.origin, email: value.client_email, key: value.private_key, revision };
  } catch {
    return null;
  }
}

function providerError(status) {
  return Object.assign(new Error("search_console_provider"), { providerStatus: status });
}

async function access(cfg) {
  if (token?.expiresAt > Date.now() && token.revision === cfg.revision) return token.value;
  const assertion = jwt.sign({ scope: SCOPE }, cfg.key, {
    algorithm: "RS256",
    audience: TOKEN_URL,
    issuer: cfg.email,
    expiresIn: 3600
  });
  const { ok, status, data } = await module.exports.request(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion })
  });
  if (!ok || typeof data.access_token !== "string" || !data.access_token) throw providerError(status);
  token = {
    value: data.access_token,
    revision: cfg.revision,
    expiresAt: Date.now() + Math.min(3500, Number(data.expires_in) || 3500) * 1000 - 30000
  };
  return token.value;
}

async function post(cfg, url, payload) {
  const auth = await access(cfg);
  const { ok, status, data } = await module.exports.request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + auth },
    body: JSON.stringify(payload)
  });
  if (!ok) {
    if (status === 401 && token?.revision === cfg.revision) token = null;
    throw providerError(status);
  }
  return data;
}

function range(days, now = new Date()) {
  if (![7, 28, 90].includes(days)) throw new AppError(400, "seo_manager.invalid");
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
  const final = new Date(date + "T00:00:00Z");
  final.setUTCDate(final.getUTCDate() - 2);
  const start = new Date(final);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { startDate: start.toISOString().slice(0, 10), endDate: final.toISOString().slice(0, 10) };
}

function rows(input) {
  const number = value => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  return (Array.isArray(input) ? input : []).slice(0, 25).map(row => ({
    key: typeof row?.keys?.[0] === "string" ? row.keys[0].slice(0, 500) : "",
    clicks: number(row?.clicks),
    impressions: number(row?.impressions),
    ctr: number(row?.ctr),
    position: number(row?.position)
  }));
}

async function compareQueries(days) {
  const dates = range(days);
  const cfg = configuration();
  if (!cfg) return { state: "unconfigured" };
  const previous = {
    startDate: new Date(Date.parse(dates.startDate) - days * 86400000).toISOString().slice(0, 10),
    endDate: new Date(Date.parse(dates.startDate) - 86400000).toISOString().slice(0, 10)
  };
  const current = await analytics(days);
  if (current.state !== "fresh" || current.startDate !== dates.startDate)
    return { state: current.state === "fresh" ? "unavailable" : current.state };
  const url =
    "https://www.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(cfg.property) + "/searchAnalytics/query";
  try {
    const data = await post(cfg, url, {
      ...previous,
      type: "web",
      dataState: "final",
      dimensions: ["query"],
      rowLimit: 25
    });
    const ranks = new Map(rows(data.rows).map(r => [r.key, r.position]));
    return {
      state: "fresh",
      previous,
      ...dates,
      queries: current.queries.map(r => ({ ...r, prior: ranks.get(r.key) ?? null }))
    };
  } catch (e) {
    return { state: reason(e) };
  }
}
async function fetchAnalytics(cfg, dates) {
  const url =
    "https://www.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(cfg.property) + "/searchAnalytics/query";
  const body = { ...dates, type: "web", dataState: "final" };
  const all = await post(cfg, url, { ...body, rowLimit: 1 });
  const [pages, queries] = await Promise.all(
    ["page", "query"].map(dimension => post(cfg, url, { ...body, dimensions: [dimension], rowLimit: 25 }))
  );
  return {
    checkedAt: new Date().toISOString(),
    totals: rows(all.rows)[0] || null,
    pages: rows(pages.rows),
    queries: rows(queries.rows)
  };
}

function reason(error) {
  return [401, 403].includes(error?.providerStatus) ? "permission_denied" : "unavailable";
}

async function analytics(days) {
  const dates = range(days);
  const cfg = configuration();
  if (!cfg) return { state: "unconfigured", ...dates };
  const saved = cache.get(days);
  const previous = saved?.revision === cfg.revision ? saved.result : null;
  if (previous?.endDate === dates.endDate && Date.now() - Date.parse(previous.checkedAt) < MAX_AGE) return previous;
  if (inflight) {
    // Rate-limit concurrent window refreshes, while allowing repeated views of the same window.
    if (inflight.revision === cfg.revision && inflight.days === days) return inflight.promise;
    return { state: "busy", property: cfg.property, ...dates };
  }
  const promise = fetchAnalytics(cfg, dates)
    .then(
      result => {
        const value = { state: result.totals ? "fresh" : "no_data", property: cfg.property, ...dates, ...result };
        cache.set(days, { revision: cfg.revision, result: value });
        return value;
      },
      error => {
        const failure = reason(error);
        return previous
          ? { ...previous, state: "stale", failure }
          : { state: failure, property: cfg.property, ...dates };
      }
    )
    .finally(() => {
      inflight = null;
    });
  inflight = { revision: cfg.revision, days, promise };
  return promise;
}

const hostCache = new Map();
async function hostnameAnalytics(host) {
  const cfg = configuration();
  const dates = range(7);
  if (!cfg) return { state: "unconfigured" };
  const expected = cfg.property.startsWith("sc-domain:") ? cfg.property.slice(10) : new URL(cfg.property).hostname;
  if (host !== expected && !(cfg.property.startsWith("sc-domain:") && host.endsWith("." + expected)))
    return { state: "differentScope" };
  if (!/^[a-z0-9.-]+$/.test(host)) throw new AppError(400, "errors.validation");
  const key = cfg.revision + ":" + host;
  const previous = hostCache.get(key);
  if (previous?.to === dates.endDate && Date.now() - Date.parse(previous.asOf) < MAX_AGE) return previous;
  const url =
    "https://www.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(cfg.property) + "/searchAnalytics/query";
  try {
    const data = await post(cfg, url, {
      ...dates,
      type: "web",
      dataState: "final",
      rowLimit: 1,
      dimensionFilterGroups: [
        {
          filters: [
            {
              dimension: "page",
              operator: "includingRegex",
              expression: "^https?://" + host.split(".").join("[.]") + "/"
            }
          ]
        }
      ]
    });
    const total = rows(data.rows)[0];
    const result = {
      state: total ? "fresh" : "no_data",
      from: dates.startDate,
      to: dates.endDate,
      asOf: new Date().toISOString(),
      clicks: total?.clicks ?? null
    };
    if (hostCache.size >= 64) hostCache.delete(hostCache.keys().next().value);
    hostCache.set(key, result);
    return result;
  } catch (e) {
    return previous ? { ...previous, state: "stale" } : { state: reason(e) };
  }
}
async function inspect(path, language) {
  const requested = validation.path(path);
  const cfg = configuration();
  if (!cfg) return { state: "unconfigured" };
  try {
    const reply = await post(cfg, "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
      inspectionUrl: new URL(requested, cfg.origin).href,
      siteUrl: cfg.property,
      languageCode: language === "vi" ? "vi-VN" : "en-US"
    });
    const index = reply.inspectionResult?.indexStatusResult;
    const fields = [
      "verdict",
      "coverageState",
      "robotsTxtState",
      "indexingState",
      "pageFetchState",
      "lastCrawlTime",
      "googleCanonical",
      "userCanonical"
    ];
    return {
      state: index ? "fresh" : "no_data",
      path: requested,
      checkedAt: new Date().toISOString(),
      index: Object.fromEntries(
        fields.filter(key => typeof index?.[key] === "string").map(key => [key, index[key].slice(0, 500)])
      )
    };
  } catch (error) {
    return { state: reason(error), path: requested };
  }
}

module.exports = { compareQueries, analytics, hostnameAnalytics, inspect, range, configuration, request: requestJson };
