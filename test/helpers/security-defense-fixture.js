"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const AppError = require("../../services/appError");
const source = file => fs.readFileSync(path.join(__dirname, "../../services", file), "utf8");
const flush = () => new Promise(resolve => setImmediate(resolve));
function configFixture(values = {}) {
  const valuesMap = new Map(Object.entries(values));
  return {
    values: valuesMap,
    get: (key, fallback) => (valuesMap.has(key) ? valuesMap.get(key) : fallback),
    refresh: async () => {},
    setMany: async rows => {
      for (const row of rows) valuesMap.set(row.key, row.value);
    }
  };
}
function locks() {
  const held = new Set();
  return {
    async run(_kind, work, { key }) {
      if (held.has(key)) throw new AppError(409, "errors.conflict");
      held.add(key);
      try {
        return await work({ assert() {} });
      } finally {
        held.delete(key);
      }
    }
  };
}
function defenseFixture(values = {}, database) {
  const zaloSignals = new (require("node:events").EventEmitter)();
  let now = 1000000,
    sequence = 0;
  const rows = database || new Map(),
    config = configFixture(values);
  const copy = x => (x ? structuredClone(x) : null);
  const match = (item, filter) =>
    Object.entries(filter).every(([k, v]) => {
      if (k === "$or") return v.some(f => match(item, f));
      const field = item[k];
      if (v && typeof v === "object" && !(v instanceof Date)) {
        return Object.entries(v).every(([op, value]) =>
          op === "$gt"
            ? field > value
            : op === "$lte"
              ? field <= value
              : op === "$exists"
                ? (field !== undefined) === value
                : false
        );
      }
      return field === v;
    });
  const query = producer => ({
    lean: async () => copy(producer()),
    limit() {
      return this;
    }
  });
  const Q = {
    db: { readyState: 1 },
    find: filter => query(() => [...rows.values()].filter(x => match(x, filter))),
    findOne: filter => query(() => [...rows.values()].find(x => match(x, filter))),
    async create(item) {
      const row = { _id: String(++sequence), ...item };
      rows.set(row.ip, row);
      return { toObject: () => copy(row) };
    },
    findOneAndUpdate: (filter, update) =>
      query(() => {
        const row = [...rows.values()].find(x => match(x, filter));
        if (!row) return null;
        Object.assign(row, update.$set);
        return row;
      }),
    async updateOne(filter, update) {
      const row = [...rows.values()].find(x => match(x, filter));
      if (row) Object.assign(row, update.$set);
      return { matchedCount: row ? 1 : 0 };
    },
    async deleteOne(filter) {
      const row = [...rows.values()].find(x => match(x, filter));
      if (row) rows.delete(row.ip);
      return { deletedCount: row ? 1 : 0 };
    }
  };
  const events = [],
    intervals = [],
    rebuilders = new Map();
  const cf = {
    settings: () => ({ enabled: false }),
    withZoneLock: work => work({ assert() {} }),
    reconcile: async () => {}
  };
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  }
  const context = {
    module: { exports: {} },
    Date: Clock,
    URL,
    process: { memoryUsage: () => ({ rss: 1024 }) },
    setInterval: fn => {
      intervals.push(fn);
      return { unref() {} };
    },
    clearInterval() {},
    require(id) {
      if (id.startsWith("node:")) return require(id);
      if (id === "./defenseIncidents") return { fromResponse() {} };
      if (id === "./errorPages") return { runtime: async () => null };
      if (id === "./defenseBlockPage") return require("../../services/defenseBlockPage");
      if (id === "./config") return config;
      if (id === "./operationLock") return locksValue;
      if (id === "./cache")
        return { configure() {}, clear() {}, registerRebuilder: (name, fn) => rebuilders.set(name, fn) };
      if (id === "./appError") return AppError;
      if (id === "./logger") return { clean: x => x, warn() {}, error() {} };
      if (id === "../models/SecurityQuarantine") return Q;
      if (id === "./sensitivePathCounter") return { hit: async () => false, status: () => ({ source: "unmeasured" }) };
      if (id === "./quarantineEvents") {
        const buffer = require("../../services/quarantineEvents");
        return {
          ...buffer,
          writeBatch: async (_collection, batch) => {
            for (const item of batch)
              events.push({ type: "quarantine.request", requestId: item.requestId, metadata: item.metadata });
          }
        };
      }
      if (id === "./quarantineEscalation") return require("../../services/quarantineEscalation");
      if (id === "../models/SecurityDefenseEvent") return { db: { readyState: 1 }, create: async x => events.push(x) };
      if (id === "./zaloBot/signals") return zaloSignals;
      if (id === "./cloudflareDefense") return cf;
      if (id === "./realtime") return { emitLocalPermission() {} };
      throw Error(id);
    }
  };
  const locksValue = locks();
  vm.runInNewContext(
    source("securityDefense.js") +
      "\nmodule.exports.testState = { evaluateGlobal, tick, loadQuarantines, promoteQuarantine, cleanupExpired, ipWindows, window: () => globalWindow };",
    context
  );
  const defense = context.module.exports;
  function request({ ip = "203.0.113.25", status = 200, path = "/fixture", deferred = false, language = "vi" } = {}) {
    let next = false,
      finish;
    const headers = {};
    const res = {
      statusCode: status,
      set(key, value) {
        headers[key] = value;
        return this;
      },
      get(key) {
        return headers[key];
      },
      apiError(code, key) {
        this.body = { code, key };
        this.statusCode = code;
        return this;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      type() {
        return this;
      },
      send(body) {
        this.body = body;
        return this;
      },
      once: (_event, fn) => {
        finish = fn;
      }
    };
    const req = { ip, path, id: "fixture-request", language, get: () => "" };
    const completed = defense.enforceQuarantine(req, res, () =>
      defense.middleware(req, res, () => {
        next = true;
      })
    );
    if (next && !deferred) finish?.();
    return {
      get status() {
        return res.statusCode;
      },
      next,
      completed,
      get body() {
        return res.body;
      },
      headers,
      finish
    };
  }
  return {
    defense,
    zaloSignals,
    config,
    cf,
    rows,
    events,
    Q,
    rebuilders,
    intervals,
    request,
    advance: ms => {
      now += ms;
    }
  };
}
function cloudflareFixture(fetcher, { blocklistActive = false } = {}) {
  const config = configFixture({
    security_cloudflare_enabled: true,
    security_cloudflare_zone_id: "f".repeat(32),
    security_cloudflare_api_token: "synthetic-fixture-token"
  });
  const timeouts = new Set();
  const context = {
    module: { exports: {} },
    Buffer,
    AbortController,
    URLSearchParams,
    Date,
    fetch: fetcher,
    setTimeout(fn) {
      const item = { fn, unref() {} };
      timeouts.add(item);
      return item;
    },
    clearTimeout(item) {
      timeouts.delete(item);
    },
    require(id) {
      if (id === "node:net") return require(id);
      if (id === "./config") return config;
      if (id === "./secretCrypto")
        return { isEncrypted: value => /^v[12]\./.test(value), decrypt: x => x, encrypt: x => x };
      if (id === "./appError") return AppError;
      if (id === "./operationLock") return lockValue;
      if (id === "../models/SecurityQuarantine") return { exists: async () => null };
      if (id === "../models/UrlBlocklistDelivery") return { exists: async () => blocklistActive };
      if (id === "../models/Config") return { updateOne: async () => {} };
      throw Error(id);
    }
  };
  const lockValue = locks();
  vm.runInNewContext(source("cloudflareDefense.js"), context);
  return {
    cf: context.module.exports,
    config,
    timeout: () => {
      for (const item of timeouts) item.fn();
    }
  };
}
module.exports = { defenseFixture, cloudflareFixture, flush };
