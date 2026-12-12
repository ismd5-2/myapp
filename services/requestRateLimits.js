const config = require("./config");
const AppError = require("./appError");
const Config = require("../models/Config");

const CONFIG_KEY = "security_request_limits";
const MAX_REQUESTS = 10_000;
const MAX_WINDOW_MINUTES = 60;
const additionalScopes = ["public-api", "file-upload"];
const defaults = Object.freeze({
  dynamic: { requests: 360, windowMinutes: 1 },
  auth: { requests: 30, windowMinutes: 15 },
  "auth-account": { requests: 10, windowMinutes: 15 },
  "auth-sensitive": { requests: 10, windowMinutes: 15 },
  "auth-2fa-challenge": { requests: 5, windowMinutes: 5 },
  "auth-verification-account": { requests: 3, windowMinutes: 15 },
  "telegram-otp-account": { requests: 3, windowMinutes: 15 },
  "api-key": { requests: 120, windowMinutes: 1 },
  "public-api": { requests: 360, windowMinutes: 1 },
  "file-upload": { requests: 90, windowMinutes: 1 }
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
  return {
    requests: policy.requests,
    windowMinutes: policy.windowMinutes,
    defaultWindowMinutes: base.windowMinutes,
    ...(additionalScopes.includes(scope) ? { configured: valid(configured) } : {})
  };
}

let observedRevision;
let observed = {};
function observe(scope, revision) {
  if (revision !== config.get(CONFIG_KEY)?.revision) return;
  if (observedRevision !== revision) {
    observedRevision = revision;
    observed = {};
  }
  observed[scope] = (observed[scope] || 0) + 1;
}
function proposal(scope) {
  const saved = config.get(CONFIG_KEY);
  const policy = saved?.proposal?.[scope];
  return valid(policy) ? { ...policy, revision: saved.revision } : null;
}
function applies(scope) {
  const saved = config.get(CONFIG_KEY);
  return valid(saved?.limits?.[scope]) || valid(saved?.proposal?.[scope]);
}

function settings() {
  const saved = config.get(CONFIG_KEY) || {};
  return {
    revision: config.get(CONFIG_KEY)?.revision ?? 0,
    limits: Object.keys(defaults).map(scope => ({ scope, ...get(scope), defaults: { ...defaults[scope] } })),
    proposal: saved.proposal || null,
    history: (saved.history || []).map(({ revision, at }) => ({ revision, at })),
    observed: observedRevision === saved.revision ? { ...observed } : {},
    maxRequests: MAX_REQUESTS,
    maxWindowMinutes: MAX_WINDOW_MINUTES
  };
}

async function update({ limits, revision, mode = "enforce", restoreRevision }, tx = null) {
  const saved = config.get(CONFIG_KEY) || {};
  if (!["enforce", "observe"].includes(mode)) throw new AppError(400, "errors.validation");
  if (restoreRevision !== undefined) {
    const snapshot = saved.history?.find(row => row.revision === restoreRevision);
    if (!snapshot) throw new AppError(404, "layout.version_missing");
    limits = snapshot.limits;
  }
  const scopes = Object.keys(defaults);
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !limits ||
    typeof limits !== "object" ||
    Array.isArray(limits) ||
    Object.keys(limits).some(scope => !Object.hasOwn(defaults, scope))
  )
    throw new AppError(400, "errors.validation");
  const value = {};
  for (const scope of scopes) {
    if (!Object.hasOwn(limits, scope) && additionalScopes.includes(scope)) continue;
    const policy = limits[scope];
    if (!Object.hasOwn(limits, scope) || !valid(policy)) throw new AppError(400, "errors.validation");
    value[scope] = { requests: policy.requests, windowMinutes: policy.windowMinutes };
  }
  const active = Object.fromEntries(
    scopes
      .filter(scope => !additionalScopes.includes(scope) || valid(saved.limits?.[scope]))
      .map(scope => {
        const { requests, windowMinutes } = get(scope);
        return [scope, { requests, windowMinutes }];
      })
  );
  const history = [...(saved.history || []), { revision, at: new Date(), limits: active }].slice(-20);
  const nextValue = {
    revision: revision + 1,
    limits: mode === "observe" ? active : restoreRevision === undefined ? { ...active, ...value } : value,
    proposal: mode === "observe" ? value : null,
    history
  };
  const conflict = () => new AppError(409, "security_defense.request_limits_conflict");
  try {
    const { matchedCount, upsertedCount } = await Config.updateOne(
      { key: CONFIG_KEY, "value.revision": revision || { $exists: false } },
      {
        $set: { value: nextValue, type: "object", public: false },
        $inc: { revision: 1 }
      },
      { upsert: revision === 0, runValidators: true, ...(tx && { session: tx.session }) }
    );
    if (!matchedCount && !upsertedCount) throw conflict();
  } catch (error) {
    if (error.code === 11000) throw conflict();
    throw error;
  }
  if (tx) {
    tx.afterCommit(() => config.refresh());
    return nextValue;
  }
  await config.refresh();
  return settings();
}

module.exports = { get, settings, update, proposal, observe, applies };
