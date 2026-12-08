const AppError = require("./appError");

const safetyCap = 250;

function report(rules, policy = {}, hosts = []) {
  const limits = new Map((policy.hosts || []).map(item => [item.host, item]));
  const totalLimit = policy.total ?? safetyCap;
  const rows = new Map(
    [...hosts, ...rules.map(rule => rule.host)].map(host => {
      const limit = limits.get(host);
      return [
        host,
        { host, used: 0, limit: limit?.limit ?? totalLimit, automatic: 0, autoLimit: limit?.autoLimit ?? totalLimit }
      ];
    })
  );
  for (const rule of rules) {
    const row = rows.get(rule.host);
    row.used++;
    if (rule.source === "automatic") row.automatic++;
  }
  const percent = (used, limit) => (limit ? Math.floor((used / limit) * 100) : used ? 100 : 0);
  return {
    total: { used: rules.length, limit: totalLimit, percent: percent(rules.length, totalLimit) },
    hosts: [...rows.values()].map(row => ({
      ...row,
      percent: percent(row.used, row.limit),
      autoPercent: percent(row.automatic, row.autoLimit)
    }))
  };
}

function validate(rules, policy) {
  const { total, hosts } = report(rules, policy);
  if (total.used > total.limit || hosts.some(row => row.used > row.limit || row.automatic > row.autoLimit))
    throw new AppError(409, "url_blocklist.capacity_exhausted");
}

function configure(input, allowed) {
  const { total, hosts } = input;
  if (
    !Number.isInteger(total) ||
    total < 1 ||
    total > safetyCap ||
    !Array.isArray(hosts) ||
    hosts.length > allowed.length
  )
    throw new AppError(400, "errors.validation");
  const used = new Set();
  for (const item of hosts) {
    if (
      !item ||
      !allowed.includes(item.host) ||
      used.has(item.host) ||
      !Number.isInteger(item.limit) ||
      item.limit < 1 ||
      item.limit > total ||
      !Number.isInteger(item.autoLimit) ||
      item.autoLimit < 0 ||
      item.autoLimit > item.limit
    )
      throw new AppError(400, "errors.validation");
    used.add(item.host);
  }
  return { total, hosts: hosts.map(({ host, limit, autoLimit }) => ({ host, limit, autoLimit })) };
}

module.exports = { safetyCap, report, validate, configure };
