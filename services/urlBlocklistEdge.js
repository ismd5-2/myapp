const { createHash } = require("node:crypto");
const cloudflare = require("./cloudflareDefense");
const { hostname, edgeCompatible } = require("./urlBlocklistMatcher");
const AppError = require("./appError");

function status(host) {
  const connection = cloudflare.settings();
  return {
    nginx: { state: "unsupported", error: "nginx_owner_unverified", host, verified: null, checkedAt: null },
    cloudflare: {
      state: "unavailable",
      error: connection.enabled && connection.zoneId && connection.hasToken ? "zone_unverified" : "zone_not_configured",
      host,
      zone: connection.zoneId || null,
      verified: null,
      checkedAt: null
    }
  };
}

function assertSupported(rules) {
  if (rules.some(rule => !edgeCompatible(rule))) throw new AppError(400, "url_blocklist.unsupported_edge_rule");
}

function nginx(host, rules, revision) {
  assertSupported(rules);
  // The vhost uses the unmodified request target. Using $uri would collapse
  // escaped segments, dot segments and repeated slashes before comparison.
  const key = "url_block_" + createHash("sha256").update(host).digest("hex").slice(0, 20);
  const entries = rules.map(rule => {
    const escaped = value => value.replaceAll(".", "[.]");
    const method = rule.method === "*" ? "[^:]+" : rule.method;
    return `    "~^${escaped(host)}:${method}:${escaped(rule.path)}(?:[?].*)?$" 1;`;
  });
  return {
    http: [
      "# URL Blocklist revision " + revision,
      'map "$host:$request_method:$request_uri" $' + key + " {",
      "    default 0;",
      ...entries,
      "}",
      'map "$' + key + ':$upstream_http_x_origin_url_blocklist" $' + key + "_log {",
      "    default 1;",
      '    "~^1:" 0;',
      '    "0:1" 0;',
      "}"
    ].join("\n"),
    server: "if ($" + key + ") { return 403; }",
    accessLogCondition: "if=$" + key + "_log",
    publicProxy: "proxy_hide_header X-Origin-URL-Blocklist;",
    publicRequest: 'proxy_set_header X-Origin-URL-Blocklist "";'
  };
}

function expressions(host, rules) {
  assertSupported(rules);
  const max = 4096;
  const grouped = new Map();
  for (const rule of rules) {
    if (!grouped.has(rule.method)) grouped.set(rule.method, []);
    grouped.get(rule.method).push(JSON.stringify(rule.path));
  }
  const results = [];
  for (const [method, paths] of grouped) {
    const prefix =
      "(http.host eq " +
      JSON.stringify(host) +
      (method === "*" ? "" : " and http.request.method eq " + JSON.stringify(method)) +
      " and raw.http.request.uri.path in {";
    let body = "";
    const add = () => results.push({ action: "block", expression: prefix + body + "})" });
    for (const path of paths.sort()) {
      if (prefix.length + body.length + path.length + 3 > max) {
        add();
        body = "";
      }
      body += (body ? " " : "") + path;
    }
    if (body) add();
  }
  return results;
}

async function inspectZone(host, zone, guard) {
  const endpoint = "/zones/" + zone;
  guard.assert();
  const info = await cloudflare.request(endpoint);
  const zoneHost = hostname(info?.name);
  if (!zoneHost || (host !== zoneHost && !host.endsWith("." + zoneHost))) {
    return { error: "zone_hostname_mismatch", proxied: false };
  }
  const records = await cloudflare.request(endpoint + "/dns_records?name=" + encodeURIComponent(host));
  const proxied = records.some(row => hostname(row.name) === host && row.proxied === true);
  const plan = info.plan?.legacy_id || info.plan?.name || "";
  const quota = /enterprise/i.test(plan)
    ? 1000
    : /business/i.test(plan)
      ? 100
      : /pro/i.test(plan)
        ? 20
        : /free/i.test(plan)
          ? 5
          : null;
  const entry = await cloudflare
    .request(endpoint + "/rulesets/phases/http_request_firewall_custom/entrypoint")
    .catch(error => {
      if (error.providerStatus === 404) return { id: null, rules: [] };
      throw error;
    });
  const rules = entry.rules || [];
  return {
    entry: { ...entry, rules },
    plan,
    quota,
    used: rules.length,
    proxied,
    skipRules: rules.filter(rule => rule.action === "skip" && rule.enabled !== false).length,
    error: !proxied ? "hostname_not_proxied" : "edge_write_and_probe_unverified"
  };
}

async function inspect(host) {
  const connection = cloudflare.settings();
  if (!connection.enabled || !connection.zoneId || !connection.hasToken)
    throw new AppError(409, "url_blocklist.edge_unavailable");
  return cloudflare.withZoneLock(async guard => {
    const zone = cloudflare.settings().zoneId;
    if (!/^[a-f0-9]{32}$/i.test(zone)) throw new AppError(409, "url_blocklist.edge_unavailable");
    const report = { ...status(host).cloudflare, zone, checkedAt: new Date() };
    try {
      const { entry, ...inspection } = await inspectZone(host, zone, guard);
      return { ...report, ...inspection };
    } catch (error) {
      return {
        ...report,
        error: [401, 403].includes(error.providerStatus)
          ? "zone_permission_denied"
          : error.providerStatus === 429
            ? "zone_rate_limited"
            : "zone_check_failed"
      };
    }
  });
}

function managedNginx(host, rules, revision) {
  const suffix = createHash("sha256").update(host).digest("hex").slice(0, 20);
  const prefix = "/.well-known/url-blocklist-probe/" + suffix;
  const variable = "$url_block_" + suffix + "_revision";
  const policy = nginx(host, [...rules, { method: "GET", path: prefix + "/blocked" }], revision);
  return {
    ...policy,
    http: [
      "# URL Blocklist managed site " + host,
      policy.http,
      "map $host " + variable + ' { default ""; "' + host + '" "' + revision + '"; }',
      ""
    ].join("\n"),
    counterHttp: [
      'map "$url_block_' + suffix + ':$request_uri" $url_block_' + suffix + "_count {",
      "    default 0;",
      '    "~^1:' + prefix.replaceAll(".", "[.]") + '/blocked(?:[?]|$)" 0;',
      '    "~^1:" 1;',
      "}",
      "log_format url_block_" + suffix + " 'blocklist_count " + suffix + " $msec';",
      ""
    ].join("\n"),
    counterAccessLog:
      "access_log syslog:server=unix:/run/app-url-blocklist-counter.sock,tag=qblock,nohostname url_block_" +
      suffix +
      " if=$url_block_" +
      suffix +
      "_count;",
    binding: "# URL Blocklist virtual host " + host,
    probes: [
      "location = " +
        prefix +
        "/ready { add_header X-URL-Blocklist-Revision " +
        variable +
        ' always; return 200 "ready"; }',
      "location = " + prefix + '/blocked { return 200 "unfiltered"; }'
    ]
  };
}

const reviewInterval = 15 * 60000;
function readbackStale(checkedAt, now = Date.now()) {
  const age = now - new Date(checkedAt || 0).getTime();
  return !checkedAt || !Number.isFinite(age) || age < 0 || age > 2 * reviewInterval;
}

module.exports = { reviewInterval, readbackStale, expressions, inspect, inspectZone, managedNginx, nginx, status };
