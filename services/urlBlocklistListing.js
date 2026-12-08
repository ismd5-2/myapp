const AppError = require("./appError");
const { hostname, layers } = require("./urlBlocklistMatcher");

const sorts = ["host", "path", "method", "enabled", "source"];
const invalid = () => new AppError(400, "errors.validation");

function ruleState(rule, now) {
  if (rule.expiredAt) return "expired";
  if (!rule.enabled) return "disabled";
  return rule.expiresAt && new Date(rule.expiresAt).getTime() <= now ? "expired" : "active";
}

function summarize(rules, now = Date.now()) {
  const total = { total: 0, active: 0, disabled: 0, expired: 0, automatic: 0, manual: 0 };
  const hosts = Object.create(null);
  for (const rule of rules) {
    const host = (hosts[rule.host] ??= { total: 0, active: 0, disabled: 0, expired: 0, automatic: 0, manual: 0 });
    const state = ruleState(rule, now);
    for (const counts of [total, host]) {
      counts.total++;
      counts[state]++;
      counts[rule.source === "automatic" ? "automatic" : "manual"]++;
    }
  }
  return { total, hosts };
}

function number(value, min, max) {
  if (
    !["number", "string"].includes(typeof value) ||
    !/^\d+$/.test(String(value)) ||
    !Number.isSafeInteger(Number(value))
  )
    throw invalid();
  const result = Number(value);
  if (result < min || result > max) throw invalid();
  return result;
}

function list(snapshot, query = {}) {
  const limit = number(query.length ?? query.limit ?? 50, 1, 100);
  const page = number(query.page ?? 1, 1, 5001);
  const offset = number(query.start ?? (page - 1) * limit, 0, 5000);
  const draw = number(query.draw ?? 0, 0, 2147483647);
  const text = query["search[value]"] ?? query.search?.value ?? query.q ?? "";
  const regex = query["search[regex]"] ?? query.search?.regex;
  const column = query["order[0][column]"] ?? query.order?.[0]?.column;
  const sort = query.sort ?? (column === undefined ? "host" : sorts[number(column, 0, sorts.length - 1)]);
  const direction = query.direction ?? query["order[0][dir]"] ?? query.order?.[0]?.dir ?? "asc";
  const { host = "", layer = "", state = "" } = query;
  if (
    typeof text !== "string" ||
    text.length > 100 ||
    (regex !== undefined && regex !== "false" && regex !== false) ||
    !sorts.includes(sort) ||
    !["asc", "desc"].includes(direction) ||
    (host && hostname(host) !== host) ||
    (layer && !layers.includes(layer)) ||
    !["", "enabled", "active", "disabled", "expired"].includes(state)
  )
    throw invalid();

  const needle = text.trim().toLowerCase();
  const now = Date.now();
  const rows = snapshot.rules.filter(rule => {
    if (host && rule.host !== host) return false;
    if (layer && !rule.layers.includes(layer)) return false;
    if (state === "enabled" && !rule.enabled) return false;
    if (state === "disabled" && rule.enabled) return false;
    if ((state === "active" || state === "expired") && ruleState(rule, now) !== state) return false;
    const fields = [rule.host, rule.path, rule.method, rule.note, rule.source, ...rule.layers];
    return (
      !needle ||
      fields.some(field =>
        String(field || "")
          .toLowerCase()
          .includes(needle)
      )
    );
  });
  rows.sort((left, right) => {
    const compared = String(left[sort] ?? "").localeCompare(String(right[sort] ?? ""), "en");
    return compared * (direction === "asc" ? 1 : -1) || left.id.localeCompare(right.id, "en");
  });
  return {
    revision: snapshot._id,
    draw,
    recordsTotal: snapshot.rules.length,
    recordsFiltered: rows.length,
    data: rows.slice(offset, offset + limit),
    start: offset,
    hasMore: offset + limit < rows.length
  };
}

module.exports = { list, summarize };
