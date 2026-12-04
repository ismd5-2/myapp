const config = require("./config");
const AppError = require("./appError");
const Config = require("../models/Config");

const CONFIG_KEY = "security_request_limits";
const MAX_REQUESTS = 10_000;
const MAX_WINDOW_MINUTES = 60;
const defaults = Object.freeze({
  dynamic: { requests: 360, windowMinutes: 1 },
  auth: { requests: 30, windowMinutes: 15 },
  "auth-account": { requests: 10, windowMinutes: 15 },
  "auth-sensitive": { requests: 10, windowMinutes: 15 },
  "auth-2fa-challenge": { requests: 5, windowMinutes: 5 },
  "auth-verification-account": { requests: 3, windowMinutes: 15 },
  "telegram-otp-account": { requests: 3, windowMinutes: 15 },
  "api-key": { requests: 120, windowMinutes: 1 }
});

function valid(policy) {
  return (
    Number.isInteger(policy?.requests) &&
    policy.requests >= 1 &&
    policy.requests <= MAX_REQUESTS &&
    Number.isInteger(policy.windowMinutes) &&
    policy.windowMinutes >= 1 &&
    policy.windowMinutes <= MAX_WINDOW_MINUTES
  );
}

function get(scope) {
  const base = defaults[scope];
  const configured = config.get(CONFIG_KEY)?.limits?.[scope];
  const policy = valid(configured) ? configured : base;
  return { requests: policy.requests, windowMinutes: policy.windowMinutes, defaultWindowMinutes: base.windowMinutes };
}

function settings() {
  return {
    revision: config.get(CONFIG_KEY)?.revision ?? 0,
    limits: Object.keys(defaults).map(scope => ({ scope, ...get(scope), defaults: { ...defaults[scope] } })),
    maxRequests: MAX_REQUESTS,
    maxWindowMinutes: MAX_WINDOW_MINUTES
  };
}

async function update({ limits, revision }) {
  const scopes = Object.keys(defaults);
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !limits ||
    typeof limits !== "object" ||
    Array.isArray(limits) ||
    Object.keys(limits).length !== scopes.length
  )
    throw new AppError(400, "errors.validation");
  const value = {};
  for (const scope of scopes) {
    const policy = limits[scope];
    if (!Object.hasOwn(limits, scope) || !valid(policy)) throw new AppError(400, "errors.validation");
    value[scope] = { requests: policy.requests, windowMinutes: policy.windowMinutes };
  }
  const conflict = () => new AppError(409, "security_defense.request_limits_conflict");
  try {
    const { matchedCount, upsertedCount } = await Config.updateOne(
      { key: CONFIG_KEY, "value.revision": revision || { $exists: false } },
      {
        $set: { value: { revision: revision + 1, limits: value }, type: "object", public: false },
        $inc: { revision: 1 }
      },
      { upsert: revision === 0, runValidators: true }
    );
    if (!matchedCount && !upsertedCount) throw conflict();
  } catch (error) {
    if (error.code === 11000) throw conflict();
    throw error;
  }
  await config.refresh();
  return settings();
}

module.exports = { get, settings, update };
