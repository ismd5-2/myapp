"use strict";
const { randomUUID, randomBytes } = require("node:crypto");
const { isIP } = require("node:net");
const ip = require("ipaddr.js");
const AppError = require("../appError");
const scopes = ["default", "cron", "google", "lara", "mymemory", "webhook", "addon", "crawler", "zalo", "telegram"];
const validId = value => typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const vpn = p => ["wireguard", "openvpn"].includes(p.type);
const invalid = () => {
  throw new AppError(400, "egress.invalid");
};
const defaultVpnLimit = 6;
const empty = () => ({ profiles: [], groups: [], rules: {}, revision: 0, maxActiveVpn: defaultVpnLimit });
const activeVpn = state => state.profiles.filter(p => p.enabled && vpn(p)).length;
function checkCapacity(state) {
  if (state.maxActiveVpn !== null && activeVpn(state) > number(state.maxActiveVpn, 0, Number.MAX_SAFE_INTEGER))
    throw new AppError(409, "egress.vpnLimit", { limit: state.maxActiveVpn });
}
function publicIp(address) {
  if (!isIP(address)) return false;
  const parsed = ip.parse(address);
  if (parsed.range() !== "unicast") return false;
  if (parsed.kind() === "ipv4") return true;
  const [a, b] = parsed.parts;
  return a >= 0x2000 && a < 0x4000 && a !== 0x2002 && a !== 0x3fff && !(a === 0x2001 && (b <= 0x1ff || b === 0xdb8));
}
function hostName(value) {
  if (typeof value !== "string" || value.length > 253) invalid();
  if (isIP(value)) return publicIp(value) ? value : invalid();
  if (
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value) ||
    /\.(?:local|internal|localhost|test|invalid)$/i.test(value)
  )
    invalid();
  return value.toLowerCase();
}
function number(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid();
  return value;
}
function text(value, max = 255) {
  if (typeof value !== "string" || /[\u0000-\u001f\u007f]/.test(value) || Buffer.byteLength(value) > max) invalid();
  return value;
}
function profile(row, old) {
  const type = row.type;
  if (!["http", "https", "socks5", "tmproxy", "wireguard", "openvpn"].includes(type)) invalid();
  if (old && type !== old.type) invalid();
  const p = { id: old?.id || randomUUID(), name: text(row.name, 120).trim(), type, enabled: row.enabled === true };
  if (!p.name || /[<>]/.test(p.name)) invalid();
  if (type === "tmproxy") {
    p.apiKey = text(row.apiKey || old?.apiKey || "", 512).trim();
    p.location = number(row.location ?? 0, 0, 999999);
    p.isp = number(row.isp ?? 0, 0, 999999);
    p.protocol = row.protocol === "http" ? "http" : "socks5";
    p.auto = row.auto === true;
  } else {
    if (vpn(p)) {
      const conf = row.conf || old?.conf;
      if (typeof conf !== "string" || !conf.trim() || Buffer.byteLength(conf) > 65536 || conf.includes("\0")) invalid();
      if (type === "wireguard") {
        if (
          !/^\[Interface\]\s*$/im.test(conf) ||
          !/^\[Peer\]\s*$/im.test(conf) ||
          /^\s*(?:Pre|Post)(?:Up|Down)\s*=/im.test(conf)
        )
          invalid();
      } else if (
        !/^\s*remote\s+/im.test(conf) ||
        /^\s*(?:--)?(?:up|down|plugin|script-security|config|management|route-up|ipchange|tls-verify)\b/im.test(conf)
      )
        invalid();
      p.conf = conf;
      p.token = row.conf || !old ? randomBytes(32).toString("hex") : old.token;
    } else {
      p.host = hostName(row.host);
      p.port = number(row.port, 1, 65535);
    }
    if (type !== "wireguard") {
      p.username = text(row.username ?? old?.username ?? "");
      p.password = row.clearAuth ? "" : text(row.password || old?.password || "");
      if (row.clearAuth) p.username = "";
      if (!!p.username !== !!p.password || p.username.includes(":")) invalid();
      if (
        old &&
        old.password &&
        !row.password &&
        !row.clearAuth &&
        (old.host !== p.host || old.port !== p.port || old.username !== p.username || row.conf)
      )
        throw new AppError(400, "egress.reenter");
    }
  }
  p.generation = randomUUID();
  return p;
}
function choices(state) {
  return [...state.profiles, ...state.groups].map(({ id, name }) => ({ id, name }));
}
function summary({ apiKey, password, conf, token, ...row }) {
  return { ...row, configured: !!(apiKey || password || conf || row.configured) };
}
function publicProfile(p) {
  const { generation, ...row } = summary(p);
  return row;
}
function view(state) {
  return {
    ...state,
    profiles: state.profiles.map(publicProfile)
  };
}
function change(state, action, row, original) {
  if (!row || typeof row !== "object" || Array.isArray(row)) invalid();
  const next = { ...state, profiles: state.profiles.slice(), groups: state.groups.slice(), rules: { ...state.rules } };
  const { groups, profiles, rules } = next;
  const exists = id => profiles.some(p => p.id === id) || groups.some(g => g.id === id);
  if (action === "settings") {
    next.maxActiveVpn = row.maxActiveVpn === null ? null : number(row.maxActiveVpn, 0, Number.MAX_SAFE_INTEGER);
  } else if (action === "rule") {
    const { scope, target, mode } = row;
    if (!scopes.includes(scope) && !(typeof scope === "string" && /^addon:[a-z][a-z0-9-]{0,62}$/.test(scope)))
      invalid();
    if (target === "inherit") delete rules[scope];
    else {
      if (target !== "direct" && !exists(target)) invalid();
      if (!["strict", "failover", "direct"].includes(mode)) invalid();
      rules[scope] = { target, mode };
    }
  } else if (action === "delete") {
    if (
      !exists(row.id) ||
      groups.some(g => g.members.includes(row.id)) ||
      Object.values(rules).some(r => r.target === row.id)
    )
      throw new AppError(409, "egress.inUse");
    next.profiles = profiles.filter(p => p.id !== row.id);
    next.groups = groups.filter(g => g.id !== row.id);
  } else if (action === "profile" || action === "group") {
    const list = action === "profile" ? profiles : groups;
    const old = list.find(x => x.id === row.id);
    if (row.id && !old) invalid();
    let value;
    if (action === "group") {
      const { strategy, members } = row;
      const ids = new Set(profiles.map(p => p.id));
      if (
        !["priority", "roundRobin", "latency"].includes(strategy) ||
        !Array.isArray(members) ||
        !members.length ||
        new Set(members).size !== members.length ||
        !members.every(id => ids.has(id))
      )
        invalid();
      value = { id: old?.id || randomUUID(), name: text(row.name, 120).trim(), strategy, members: members.slice() };
    } else value = profile(row, original || old);
    if (
      !value.name ||
      /[<>]/.test(value.name) ||
      [profiles, groups].some(items => items.some(x => x.name === value.name && x.id !== value.id))
    )
      invalid();
    if (old) list[list.indexOf(old)] = value;
    else list.push(value);
  } else invalid();
  checkCapacity(next);
  next.revision++;
  return next;
}
const cursors = new WeakMap();
function routeFor({ rules }, scope, override) {
  return override && override !== "inherit"
    ? { target: override, mode: "failover" }
    : rules[scope] || (scope.startsWith("addon:") || scope === "crawler" ? rules.addon : null) || rules.default;
}
function select(state, scope, override, health = {}) {
  const { profiles, groups } = state;
  const route = routeFor(state, scope, override);
  if (!route || route.target === "direct") return [null];
  const group = groups.find(g => g.id === route.target);
  const targets = group ? group.members : [route.target];
  const byId = new Map(profiles.map(p => [p.id, p]));
  let list = targets.map(id => byId.get(id)).filter(p => p?.enabled);
  if (!group && !byId.has(route.target)) throw new AppError(503, "egress.unavailable");
  if (group?.strategy === "roundRobin" && list.length) {
    const start = (cursors.get(group) || 0) % list.length;
    cursors.set(group, start + 1);
    list = list.slice(start).concat(list.slice(0, start));
  }
  const score = p =>
    health[p.id]?.ok === false ? Infinity : group?.strategy === "latency" ? (health[p.id]?.ms ?? 1e8) : 0;
  list.sort((a, b) => score(a) - score(b));
  if (route.mode === "strict") list = list.slice(0, 1);
  if (route.mode === "direct") list.push(null);
  if (!list.length) throw new AppError(503, "egress.unavailable");
  return list;
}
module.exports = {
  publicIp,
  hostName,
  scopes,
  vpn,
  empty,
  validId,
  choices,
  change,
  routeFor,
  select,
  view,
  publicProfile,
  summary,
  activeVpn,
  checkCapacity,
  defaultVpnLimit
};
