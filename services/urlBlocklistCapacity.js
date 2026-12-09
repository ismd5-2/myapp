const AppError = require("./appError");
const { calculateObjectSize } = require("bson");

const legacySnapshotRuleLimit = 250;
const snapshotByteLimit = 8 * 1024 * 1024;

function snapshotBudget(snapshot) {
  const used = calculateObjectSize(snapshot);
  return {
    used,
    limit: snapshotByteLimit,
    remaining: snapshotByteLimit - used,
    percent: Math.floor((used / snapshotByteLimit) * 100)
  };
}

function report(rules, policy = {}, hosts = []) {
  const limits = new Map((policy.hosts || []).map(item => [item.host, item]));
  const totalLimit = policy.total ?? null;
  const rows = new Map(
    [...hosts, ...rules.map(rule => rule.host)].map(host => {
      const limit = limits.get(host);
      return [
        host,
        {
          host,
          used: 0,
          limit: limit?.limit ?? totalLimit,
          automatic: 0,
          autoLimit: limit?.autoLimit ?? limit?.limit ?? totalLimit
        }
      ];
    })
  );
  for (const rule of rules) {
    const row = rows.get(rule.host);
    row.used++;
    if (rule.source === "automatic") row.automatic++;
  }
  const percent = (used, limit) => (limit === null ? null : limit ? Math.floor((used / limit) * 100) : used ? 100 : 0);
  return {
    total: { used: rules.length, limit: totalLimit, percent: percent(rules.length, totalLimit) },
    hosts: [...rows.values()].map(row => ({
      ...row,
      percent: percent(row.used, row.limit),
      autoPercent: percent(row.automatic, row.autoLimit)
    }))
  };
}

function exceeds(used, limit) {
  return limit !== null && used > limit;
}

function validate(rules, policy) {
  const { total, hosts } = report(rules, policy);
  if (
    exceeds(total.used, total.limit) ||
    hosts.some(row => exceeds(row.used, row.limit) || exceeds(row.automatic, row.autoLimit))
  )
    throw new AppError(409, "url_blocklist.capacity_exhausted");
}

function configure(input, allowed) {
  const { total, hosts } = input;
  const validLimit = (value, minimum) => value === null || (Number.isSafeInteger(value) && value >= minimum);
  if (!validLimit(total, 1) || !Array.isArray(hosts) || hosts.length > allowed.length)
    throw new AppError(400, "errors.validation");
  const used = new Set();
  for (const item of hosts) {
    if (
      !item ||
      !allowed.includes(item.host) ||
      used.has(item.host) ||
      !validLimit(item.limit, 1) ||
      exceeds(item.limit, total) ||
      !validLimit(item.autoLimit, 0) ||
      exceeds(item.autoLimit, item.limit ?? total)
    )
      throw new AppError(400, "errors.validation");
    used.add(item.host);
  }
  return { total, hosts: hosts.map(({ host, limit, autoLimit }) => ({ host, limit, autoLimit })) };
}

module.exports = { legacySnapshotRuleLimit, report, validate, configure, snapshotBudget };
