"use strict";
const { valid, fail, kind } = require("./catalog");
const defaults = {
  enabled: false,
  interval: 24,
  hour: 2,
  wait: 72,
  limit: 5,
  locked: [],
  skip: [],
  only: [],
  minor: true
};
function policy(input) {
  if (
    !input ||
    typeof input.enabled !== "boolean" ||
    typeof input.minor !== "boolean" ||
    ![6, 12, 24].includes(input.interval)
  )
    fail();
  const { enabled, interval, hour, wait, limit, minor } = input;
  const value = { enabled, interval, hour, wait, limit, minor };
  for (const [n, min, max] of [
    [hour, 0, 23],
    [wait, 0, 720],
    [limit, 1, 20]
  ])
    if (!Number.isInteger(n) || n < min || n > max) fail();
  for (const field of ["locked", "skip", "only"]) {
    const list = input[field];
    if (!Array.isArray(list) || list.length > 300 || !list.every(valid)) fail();
    value[field] = [...new Set(list)].sort();
  }
  return value;
}
function select(src, scan, p, now) {
  if (!p.enabled || src.digest !== scan.digest || !scan.audit || scan.missing.length) return [];
  const candidates = [];
  for (const row of src.packages) {
    if (
      row.section === "indirect" ||
      p.locked.includes(row.name) ||
      p.skip.includes(row.name) ||
      (p.only.length && !p.only.includes(row.name))
    )
      continue;
    const item = scan.items.find(i => i.name === row.name);
    if (!item || !item.at || now - item.at < p.wait * 3600000 || item.deprecated) continue;
    const type = kind(row.version, item.latest);
    if (type === "patch" || (type === "minor" && p.minor))
      candidates.push({
        name: row.name,
        action: "set",
        version: item.latest,
        type,
        issue: scan.audit.some(a => a.name === row.name)
      });
  }
  candidates.sort((a, b) => Number(b.issue) - Number(a.issue) || a.type.localeCompare(b.type) * -1);
  return candidates
    .filter(c => c.type === candidates[0].type)
    .slice(0, p.limit)
    .map(({ name, version, action }) => ({ name, version, action }));
}
module.exports = { defaults, policy, select };
