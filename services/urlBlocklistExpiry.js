function deadline(rule) {
  if (!rule.enabled || !rule.expiresAt) return Infinity;
  const value = new Date(rule.expiresAt).getTime();
  return Number.isFinite(value) ? value : Infinity;
}

function next(rules) {
  return rules.reduce((earliest, rule) => Math.min(earliest, deadline(rule)), Infinity);
}

function apply(rules, now = Date.now()) {
  const expired = [];
  const updated = rules.map(rule => {
    if (deadline(rule) > now) return rule;
    expired.push(rule.id);
    return { ...rule, enabled: false, expiredAt: new Date(rule.expiresAt) };
  });
  return { rules: updated, expired };
}

function pendingForTarget(rules, site, layer, now = Date.now()) {
  return rules.some(rule => rule.host === site && rule.layers.includes(layer) && deadline(rule) <= now);
}

module.exports = { next, apply, pendingForTarget };
