"use strict";
const AppError = require("./appError");
const invalid = () => {
  throw new AppError(400, "errors.validation");
};
const object = value =>
  value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const safeKey = key =>
  /^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$/.test(key) && !["__proto__", "constructor", "prototype"].includes(key);
function parts(field) {
  if (typeof field !== "string" || field.length > 150) invalid();
  const path = field.split(".");
  if (path.length > 8 || !["id", "event", "source", "createdAt", "data"].includes(path[0]) || !path.every(safeKey))
    invalid();
  return path;
}
function lookup(envelope, field) {
  let current = envelope;
  for (const key of parts(field)) {
    if (!current || typeof current !== "object" || !Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return current;
}
// Values are inserted as data, never interpreted as expressions or reparsed as JSON.
function render(value, envelope, depth = 0) {
  if (depth > 8) invalid();
  if (Array.isArray(value)) return value.map(item => render(item, envelope, depth + 1));
  if (object(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        if (!safeKey(key)) invalid();
        return [key, render(item, envelope, depth + 1)];
      })
    );
  if (typeof value !== "string") return value;
  const token = /\{\{([^{}]+)\}\}/g;
  if (value.replace(token, "").includes("{{")) invalid();
  const exact = /^\{\{([^{}]+)\}\}$/.exec(value);
  if (exact) return lookup(envelope, exact[1]) ?? null;
  return value.replace(token, (_, field) => {
    const item = lookup(envelope, field);
    return item == null || typeof item === "object" ? "" : String(item);
  });
}
function normalize(input) {
  if (
    !object(input) ||
    Buffer.byteLength(JSON.stringify(input)) > 4096 ||
    Object.keys(input).some(
      k => !["headers", "conditions", "template", "alertAfter", "pauseAfter", "probeMinutes", "preset"].includes(k)
    )
  )
    invalid();
  const {
    headers = {},
    conditions = [],
    template = null,
    alertAfter = 0,
    pauseAfter = 0,
    probeMinutes = 5,
    preset = ""
  } = input;
  if (
    !["", "n8n", "make", "discord", "mcp"].includes(preset) ||
    ![alertAfter, pauseAfter].every(n => Number.isInteger(n) && n >= 0 && n <= 50) ||
    !Number.isInteger(probeMinutes) ||
    probeMinutes < 1 ||
    probeMinutes > 1440 ||
    (pauseAfter && alertAfter > pauseAfter)
  )
    invalid();
  if (!object(headers) || Object.keys(headers).length > 8) invalid();
  const seen = new Set();
  for (const [key, value] of Object.entries(headers)) {
    if (
      !/^X-[A-Za-z0-9-]{1,48}$/i.test(key) ||
      /^X-(webhook|forwarded|real-ip|http-method|original|rewrite|proxy|host|client-ip)/i.test(key) ||
      /auth|token|cookie|secret|pass|key|signature/i.test(key) ||
      seen.has(key.toLowerCase()) ||
      typeof value !== "string" ||
      !/^[ -~]{1,256}$/.test(value)
    )
      invalid();
    seen.add(key.toLowerCase());
  }
  if (!Array.isArray(conditions) || conditions.length > 8) invalid();
  for (const rule of conditions) {
    if (!object(rule) || Object.keys(rule).some(k => !["field", "op", "value"].includes(k))) invalid();
    parts(rule.field);
    if (!["eq", "ne", "contains", "exists", "gt", "lt"].includes(rule.op)) invalid();
    if (rule.op === "exists") {
      if (rule.value !== undefined) invalid();
    } else if (
      !["string", "boolean", "number"].includes(typeof rule.value) ||
      (["gt", "lt"].includes(rule.op) && !Number.isFinite(rule.value)) ||
      (rule.op === "contains" && typeof rule.value !== "string")
    )
      invalid();
  }
  if (template !== null) {
    if (!object(template)) invalid();
    render(template, {});
  }
  return { headers, conditions, template, alertAfter, pauseAfter, probeMinutes, preset };
}
function matches(rules, envelope) {
  return (rules?.conditions || []).every(({ field, op, value }) => {
    const actual = lookup(envelope, field);
    if (actual === undefined) return false;
    switch (op) {
      case "exists":
        return true;
      case "eq":
        return actual === value;
      case "ne":
        return actual !== value;
      case "contains":
        return typeof actual === "string" && actual.includes(value);
      case "gt":
        return typeof actual === "number" && actual > value;
      case "lt":
        return typeof actual === "number" && actual < value;
      default:
        return false;
    }
  });
}
module.exports = { normalize, matches, render };
