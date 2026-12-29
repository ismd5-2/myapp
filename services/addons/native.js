/** Only enabled, installed packages may attach their own routers, models and lifecycle hooks. */
const fs = require("node:fs/promises");
const path = require("node:path");
const mongoose = require("mongoose");
const ejs = require("ejs");
const Addon = require("../../models/Addon");
const AppError = require("../appError");
const pkg = require("./package");
const addonI18n = require("./i18n");
const navigation = require("../pageNavigation");
const governance = require("./governance");
const limitService = require("./limits");
const sessions = new Map();

// Mongo omits empty Mixed objects; hydrated documents restore defaults while lean rows do not.
function revision(doc) {
  return governance.fingerprint({ digest: doc.digest, settings: doc.settings ?? {}, trust: doc.trust ?? {} });
}

async function bounded(action, timeoutMs, key = "addons.timeout") {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(action),
      new Promise((_, reject) => {
        timer = require("./limitTimer").schedule(timeoutMs, () => reject(new AppError(504, key)));
      })
    ]);
  } finally {
    require("./limitTimer").cancel(timer);
  }
}

function context(doc, directory) {
  const names = new Set();
  const permissions = new Set(doc.manifest?.permissions || []);
  const limits = new Proxy({}, { get: (_target, key) => governance.budget(doc.manifest || {})[key] });
  const cronTimers = new Map();
  let cronSequence = 0;
  const modelName = name => {
    if (!pkg.key(name)) throw new AppError(400, "addons.invalid_package");
    return `${doc._id}:${name}`;
  };
  const host = {
    id: doc._id,
    directory,
    get budget() {
      return Object.freeze(governance.budget(doc.manifest || {}));
    },
    limits: Object.freeze({
      get: (key, fallback, actor) => limitService.number(doc.manifest, key, fallback, actor),
      upper: (key, fallback, actor) => limitService.upper(doc.manifest, key, fallback, actor),
      values: actor => governance.budget(doc.manifest, actor)
    }),
    dataRoot: path.resolve(process.env.ADDON_ROOT || path.join(__dirname, "../../addon-data")),
    express: require("express"),
    mongoose,
    nodeId: require("../runtimeIdentity").nodeId(),
    libraries: {
      get editorContent() {
        return require("./editorContent");
      },
      get htmlparser2() {
        return require("htmlparser2");
      },
      get domSerializer() {
        return require("dom-serializer");
      },
      get postcssValueParser() {
        return require("postcss-value-parser");
      },
      get esModuleLexer() {
        return require("es-module-lexer");
      },
      get puppeteer() {
        return require("puppeteer-core");
      },
      get sharp() {
        return require("sharp");
      },
      get yazl() {
        return require("yazl");
      },
      get qrcode() {
        return require("qrcode");
      },
      get prettier() {
        return require("prettier");
      }
    },
    modelName,
    trash: {
      async register(name, options) {
        if (!pkg.key(name) || !names.has(options.model?.modelName)) throw new AppError(403, "errors.forbidden");
        return require("../trash").register("addon:" + doc._id + ":" + name, {
          ...options,
          addon: String(doc._id),
          readGrant: "",
          writeGrant: ""
        });
      }
    },
    model(name, schema, collection) {
      const qualified = modelName(name);
      names.add(qualified);
      return (
        mongoose.models[qualified] ||
        mongoose.model(qualified, schema, collection || `addon_${doc._id}_${name.toLowerCase()}`)
      );
    },
    models: { User: require("../../models/User") },
    middleware: {
      auth: require("../../middleware/auth"),
      rateLimit: options => (req, res, next) => {
        const max = limitService.number(doc.manifest, "requestsPerMinute", options.max, req.user);
        if (!max) return next();
        return require("../../middleware/rateLimit")({
          ...options,
          max,
          scope: doc._id + ":" + (options.scope || "api") + ":" + (req.user?.role === "admin" ? "admin" : "standard")
        })(req, res, next);
      },
      analytics: require("../../middleware/analytics")
    },
    i18n: {
      bundle: lang => addonI18n.bundle(doc, lang),
      translator: lang => addonI18n.translator(doc, lang),
      translate: (lang, key, vars) => addonI18n.translate(doc, lang, key, vars)
    },
    services: {
      manager: require("./manager"),
      outboundAgent: permissions.has("network:outbound")
        ? (secure, signal) =>
            require("../egress/transport").agent(
              doc._id === "website-crawler" ? "crawler" : "addon:" + doc._id,
              secure,
              signal
            )
        : undefined,
      backgroundWrites: require("../backgroundWrites"),
      publicShares: require("./publicShares"),
      AppError,
      audit: require("../audit"),
      logger: require("../logger"),
      zalo: permissions.has("zalo:notify")
        ? Object.freeze({
            report(input) {
              const { z, parse, event, hash } = require("../zaloBot/common");
              const { eventId, count } = parse(
                z.strictObject({ eventId: event, count: z.number().int().min(0).max(1000000) }),
                input
              );
              const proof = { addon: doc._id, digest: doc.digest };
              require("../zaloBot/signals").emit("alert", {
                topic: "addon",
                ...proof,
                proof,
                count,
                eventId: hash(proof, eventId)
              });
            }
          })
        : undefined,
      telegram: permissions.has("telegram:notify")
        ? Object.freeze({
            report(input) {
              const { z, validation, event, hash } = require("../zaloBot/common");
              const { eventId, count } = validation("telegram").parse(
                z.strictObject({ eventId: event, count: z.number().int().min(0).max(1000000) }),
                input
              );
              const proof = { addon: doc._id, digest: doc.digest };
              require("../zaloBot/signals").telegram.emit("alert", {
                topic: "addon",
                ...proof,
                proof,
                count,
                eventId: hash(proof, eventId)
              });
            }
          })
        : undefined,
      telegramWebhook:
        doc._id === "telegram-bot"
          ? Object.freeze({
              authorized: token => require("../telegramBot/ownership").authorizedAddon(token),
              reserve: token => require("../telegramBot/ownership").reserve("addon", token),
              release: token => require("../telegramBot/ownership").release("addon", token)
            })
          : undefined,
      notification: {
        create: options => require("../notification").create({ ...options, category: "addons" })
      },
      realtime: require("../realtime"),
      permissions: require("../permissionEngine"),
      events: require("../eventBus"),
      jobs: permissions.has("jobs:enqueue") ? require("./jobs")(doc._id, limits) : undefined,
      cron: permissions.has("cron:manage")
        ? {
            every(seconds, handler) {
              const interval = Number(seconds);
              if (!Number.isInteger(interval) || interval < 5 || interval > 86400 || typeof handler !== "function")
                throw new AppError(400, "errors.validation");
              if (limits.cronEntries && cronTimers.size >= limits.cronEntries)
                throw new AppError(429, "addons.budget_exceeded");
              const id = "cron-" + ++cronSequence;
              const tick = () =>
                require("../addonTimer")
                  .run(String(doc._id) + ":" + id, interval, handler)
                  .catch(error => require("../logger").error("addon.cron_failed", { addon: doc._id, error }));
              // The timer may be registered by an admin request. It outlives that request.
              const timer = limitService.context.run(undefined, () => setInterval(tick, interval * 1000));
              timer.unref?.();
              cronTimers.set(id, timer);
              return id;
            },
            clear(id) {
              const timer = cronTimers.get(String(id));
              if (!timer) return false;
              clearInterval(timer);
              cronTimers.delete(String(id));
              return true;
            }
          }
        : undefined,
      features: require("../featureFlags"),
      incidents: require("../incidents"),
      validation: require("../validation"),
      secrets: require("../secretCrypto")
    },
    view: {
      document(name, title, options = {}) {
        return async (req, res, next) => {
          try {
            if (!pkg.filePath(name) || !name.endsWith(".ejs")) throw new AppError(404, "errors.view_not_found");
            const custom = typeof options === "function" ? await options(req) : options;
            const messages = await addonI18n.bundle(doc, req.lang);
            const data = require("../view").commonData(req, {
              ...custom,
              title: typeof title === "function" ? await title(req) : title,
              tAddon: await addonI18n.translator(doc, req.lang),
              addonI18n: { language: req.lang, messages }
            });
            const rendered = await ejs.renderFile(path.join(directory, name), data, {
              views: [path.join(directory, "views")]
            });
            const html = await require("../standaloneCookieUi").decorate(rendered, data);
            req.frontendI18nNative = {
              id: String(doc._id),
              digest: doc.digest,
              assets: doc.manifest.display?.assets || []
            };
            return navigation.sendHtml(req, res, html, { layout: "standalone" });
          } catch (error) {
            next(error);
          }
        };
      },
      page(name, title, options = {}) {
        return require("../view").content(title, options, async (data, req) => {
          const relative = name.replace(/^addons\//, "views/") + ".ejs";
          if (!pkg.filePath(relative)) throw new AppError(404, "errors.view_not_found");
          const messages = await addonI18n.bundle(doc, req.lang);
          return ejs.renderFile(
            path.join(directory, relative),
            {
              ...data,
              tAddon: await addonI18n.translator(doc, req.lang),
              addonI18n: { language: req.lang, messages }
            },
            { views: [path.join(directory, "views")] }
          );
        });
      }
    },
    release() {
      host.services.jobs?.release();
      for (const timer of cronTimers.values()) clearInterval(timer);
      cronTimers.clear();
      require("../trash").release(String(doc._id));
      for (const name of names) if (mongoose.models[name]) mongoose.deleteModel(name);
      names.clear();
      const prefix = directory + path.sep;
      for (const [file, module] of Object.entries(require.cache)) {
        module.children = module.children.filter(child => !child.filename?.startsWith(prefix));
        if (file.startsWith(prefix)) delete require.cache[file];
      }
      addonI18n.clear(doc._id);
    }
  };
  return host;
}

async function create(doc, directory) {
  const definition = pkg.manifest(doc.manifest);
  if (definition.native.execution === "process") {
    const runner = require("./processRunner");
    await runner.run(directory, definition, {}, { phase: "validate" });
    const instance = {};
    for (const route of definition.native.routes)
      instance[route.export] = (req, res, next) => {
        runner
          .run(
            directory,
            definition,
            {
              method: req.method,
              path: req.url,
              query: req.query,
              body: req.body || {},
              lang: req.lang,
              settings: doc.settings || {},
              user: req.user ? { id: String(req.user._id || req.user.id), role: req.user.role } : null
            },
            { route: route.export, measurement: limitService.context.getStore()?.measurement }
          )
          .then(value => {
            if (res.writableEnded || res.destroyed) return;
            if (res.apiSuccess) res.apiSuccess(value);
            else res.json(value);
          })
          .catch(next);
      };
    instance.init = () => runner.run(directory, definition, {}, { phase: "init" });
    instance.removeData = () => runner.run(directory, definition, {}, { phase: "removeData" });
    instance.migrate = input => runner.run(directory, definition, input, { phase: "migrate" });
    return {
      manifest: doc.manifest,
      digest: doc.digest,
      revision: revision(doc),
      host: {
        release() {
          runner.cancel(doc._id);
          addonI18n.clear(doc._id);
        }
      },
      instance,
      active: false,
      closing: false,
      requests: new Set()
    };
  }
  const host = context(doc, directory);
  try {
    const factory = require(path.join(directory, definition.native.entry));
    if (typeof factory !== "function") throw new Error("Addon native entry must export a factory(host)");
    const instance = await factory(host);
    if (!instance || typeof instance !== "object") throw new Error("Invalid addon native module");
    for (const route of definition.native.routes)
      if (typeof instance[route.export] !== "function") throw new Error("Missing addon router export");
    for (const hook of ["init", "stop", "removeData", "migrate"])
      if (instance[hook] !== undefined && typeof instance[hook] !== "function")
        throw new Error("Invalid addon lifecycle hook");
    return {
      manifest: doc.manifest,
      digest: doc.digest,
      revision: revision(doc),
      host,
      instance,
      active: false,
      closing: false,
      requests: new Set()
    };
  } catch (error) {
    host.release();
    throw error;
  }
}

async function load(doc, { activate = true } = {}) {
  if (!doc.manifest.native) return null;
  await require("./replicas").ensure(doc);
  if (activate && !doc.enabled) throw new AppError(404, "addons.not_found");
  let session = sessions.get(doc._id) && (await sessions.get(doc._id));
  if (session?.closing) throw new AppError(409, "addons.busy");
  if (session && session.revision !== revision(doc)) {
    await unload(doc._id);
    session = null;
  }
  if (!session) {
    const pending = create(doc, require("./manager").directory(doc._id, doc.digest));
    sessions.set(doc._id, pending);
    try {
      session = await pending;
    } catch (error) {
      if (sessions.get(doc._id) === pending) sessions.delete(doc._id);
      throw error;
    }
  }
  if (activate && !session.active) {
    if (!session.starting)
      session.starting = bounded(
        () => session.instance.init?.(),
        governance.budget(doc.manifest).lifecycleMs,
        "addons.lifecycle_timeout"
      ).then(() => {
        session.active = true;
      });
    try {
      await session.starting;
    } catch (error) {
      await unload(doc._id);
      throw error;
    }
  }
  return session;
}

async function unload(id, digest) {
  const pending = sessions.get(id);
  if (!pending) return;
  const session = await pending;
  if (digest && session.digest !== digest) return;
  if (session.closing) return session.closing;
  session.closing = (async () => {
    require("./processRunner").cancel(id);
    try {
      await bounded(
        () => session.instance.stop?.(),
        governance.budget(session.manifest || {}).shutdownMs,
        "addons.lifecycle_timeout"
      );
    } catch (error) {
      require("../logger").error("addon.stop_failed", { addon: id, error });
    }
    await Promise.all([...session.requests]);
    session.host.release();
    if (sessions.get(id) === pending) sessions.delete(id);
  })();
  return session.closing;
}

async function validate(doc) {
  if (!doc.manifest.native) return;
  const session = await load(doc, { activate: false });
  await unload(doc._id);
  return Boolean(session);
}

async function removeData(doc) {
  if (!doc.manifest.native) return;
  const session = await load(doc, { activate: false });
  try {
    await bounded(
      () => session.instance.removeData?.(),
      governance.budget(doc.manifest).lifecycleMs,
      "addons.lifecycle_timeout"
    );
  } finally {
    await unload(doc._id);
  }
}

async function migrate(doc, from, to) {
  if (from === to) return;
  if (!doc.manifest.native) throw new AppError(409, "addons.migration_required");
  const session = await load(doc, { activate: false });
  try {
    if (typeof session.instance.migrate !== "function") throw new AppError(409, "addons.migration_required");
    await bounded(
      () => session.instance.migrate({ from, to }),
      governance.budget(doc.manifest).lifecycleMs,
      "addons.lifecycle_timeout"
    );
  } finally {
    await unload(doc._id);
  }
}

function boundJson(res, bytes) {
  if (!bytes || typeof res.json !== "function") return () => {};
  const original = res.json;
  const limited = function (value) {
    if (Buffer.byteLength(JSON.stringify(value) || "null") > bytes) throw new AppError(413, "errors.payload_too_large");
    return original.call(this, value);
  };
  res.json = limited;
  return () => {
    if (res.json === limited) res.json = original;
  };
}

function contains(prefix, url) {
  return url === prefix || url.startsWith(prefix + "/");
}
async function available(definition, ignoreIds = []) {
  if (!definition.native) return;
  const excluded = [definition.id, ...ignoreIds];
  const installed = await Addon.find({ _id: { $nin: excluded }, "manifest.native": { $exists: true } }).lean();
  for (const doc of installed)
    for (const existing of doc.manifest.native.routes)
      for (const incoming of definition.native.routes) {
        if (contains(existing.prefix, incoming.prefix) || contains(incoming.prefix, existing.prefix))
          throw new AppError(409, "addons.route_conflict");
      }
}

function checkCapacity(session, doc, user, limits) {
  if (limits.maxConcurrent && session.requests.size >= limits.maxConcurrent) {
    const measurement = require("./performance").start(doc, user);
    measurement?.rejectCapacity?.();
    measurement?.finish(true);
    throw governance.capacityError();
  }
}

async function middleware(req, res, next) {
  try {
    const url = req.path;
    const home = url === "/" && ["GET", "HEAD"].includes(req.method);
    // Public aliases only dispatch child paths; /addons/:id remains the authenticated addon page.
    const alias = /^\/addons\/[a-z][a-z0-9-]{2,49}\/.+/.test(url);
    if (!home && !alias && !url.startsWith("/api/addons/") && !url.startsWith("/share/")) return next();
    if (home && mongoose.connection.readyState !== 1) return next();
    const prefixes = url
      .split("/")
      .map((_, index, parts) => parts.slice(0, index + 1).join("/"))
      .filter(Boolean);
    const docs = await Addon.find(
      home
        ? {
            enabled: true,
            homepage: true,
            "health.status": { $ne: "quarantined" },
            "manifest.native.homepage": { $exists: true }
          }
        : {
            enabled: true,
            "health.status": { $ne: "quarantined" },
            "manifest.native.routes.prefix": { $in: prefixes }
          }
    ).lean();
    const matches = docs.flatMap(doc =>
      home
        ? [{ doc, route: { prefix: "", export: doc.manifest.native.homepage, public: true } }]
        : doc.manifest.native.routes.filter(route => contains(route.prefix, url)).map(route => ({ doc, route }))
    );
    const match = matches.sort((a, b) => b.route.prefix.length - a.route.prefix.length)[0];
    if (!match) return next();
    const { doc, route } = match;
    res.set("Cache-Control", "no-store");
    const manager = require("./manager");
    const dispatch = async () => {
      const current = await manager.get(doc._id);
      if (
        !current.enabled ||
        current.health?.status === "quarantined" ||
        (!route.public && !manager.allowed(current, req.user))
      )
        throw new AppError(404, "addons.not_found");
      if (
        route.public &&
        !route.prefix.startsWith("/share/") &&
        (await require("../../models/CommerceAddonPolicy").findById(current._id).lean())?.required
      )
        throw new AppError(403, "shop.addon_public");
      if (!route.public) await require("../commerceAccess").enforce(current._id, req.user);
      if (home && !current.homepage) return next();
      // A replacement must be selected by a fresh request, never by a stale route descriptor.
      if (current.digest !== doc.digest) throw new AppError(409, "addons.busy");
      if (await require("../../models/AddonLock").exists({ _id: doc._id, expiresAt: { $gt: new Date() } }))
        throw new AppError(409, "addons.busy");
      const limits = governance.budget(current.manifest, req.user);
      const length = Number(req.get("content-length") || req.addonBodyBytes || 0);
      if (limits.uploadBytes && Number.isFinite(length) && length > limits.uploadBytes)
        throw new AppError(413, "errors.payload_too_large");

      // Session startup and recurring jobs can outlive the initiating request.
      const session = await limitService.context.run(undefined, () => load(current));
      if (session.closing) throw new AppError(409, "addons.busy");
      checkCapacity(session, current, req.user, limits);
      let done;
      let measurement;
      let completed = false;
      const completion = new Promise(resolve => {
        done = resolve;
      });
      session.requests.add(completion);
      let timer;
      const restoreJson = boundJson(res, limits.responseBytes);
      const finish = (error, aborted = false) => {
        if (completed) return;
        completed = true;
        const rejected = governance.isCapacityError(error);
        if (rejected) measurement?.rejectCapacity?.();
        measurement?.finish(Boolean(error) || aborted || res.statusCode >= 400);
        restoreJson();
        require("./limitTimer").cancel(timer);
        session.requests.delete(completion);
        res.off("finish", onFinish);
        res.off("close", onClose);
        const status = error ? Number(error.statusCode || error.status) : res.statusCode;
        // A process can exceed its own execution budget after admission.
        // Ordinary HTTP throttling must leave the failure streak intact.
        const overBudget =
          current.manifest.native.execution === "process" && error?.i18nKey === "addons.budget_exceeded";
        if (overBudget || status >= 500 || (error && !Number.isFinite(status)))
          governance
            .markFailure(current._id, error || new Error("HTTP " + res.statusCode), "native", current.digest)
            .then(result => result.quarantined && unload(current._id, current.digest).catch(() => {}))
            .catch(() => {});
        else if (status !== 429 && !aborted)
          governance.markHealthy(current._id, current.digest, current.health?.failureCount || 0).catch(() => {});
        done();
      };
      const onFinish = () => finish();
      const onClose = () => finish(null, !res.writableFinished);
      res.once("finish", onFinish);
      res.once("close", onClose);
      if (res.destroyed || res.writableEnded) {
        finish(null, true);
        return;
      }
      if (limits.runtimeMs)
        timer = require("./limitTimer").schedule(limits.runtimeMs, () => {
          const error = new AppError(504, "addons.timeout");
          if (!res.headersSent) res.apiError ? res.apiError(504, "addons.timeout") : res.status(504).end();
          else if (!res.writableEnded) res.end();
          finish(error);
        });
      timer?.unref?.();

      const originalUrl = req.url;
      const originalBaseUrl = req.baseUrl;
      const remainder = req.url.slice(route.prefix.length);
      req.url = !remainder || remainder.startsWith("?") ? "/" + remainder : remainder;
      req.baseUrl = (originalBaseUrl || "") + route.prefix;
      try {
        measurement = require("./performance").start(current, req.user);
        limitService.withSnapshot(
          req.user,
          () =>
            session.instance[route.export](req, res, error => {
              req.url = originalUrl;
              req.baseUrl = originalBaseUrl;
              if (error) finish(error);
              next(error);
            }),
          measurement
        );
      } catch (error) {
        req.url = originalUrl;
        req.baseUrl = originalBaseUrl;
        finish(error);
        throw error;
      }
    };
    const invoke = () => limitService.withSnapshot(req.user, dispatch);
    if (route.public) await invoke();
    else
      require("../../middleware/auth")(req, res, error => {
        if (error) next(error);
        else invoke().catch(next);
      });
  } catch (error) {
    next(error);
  }
}

async function asset(doc, name, user) {
  if (
    !doc.enabled ||
    !doc.manifest.display?.assets.includes(name) ||
    (!doc.manifest.display.publicAssets.includes(name) && !require("./manager").allowed(doc, user))
  )
    throw new AppError(404, "addons.not_found");
  if (!doc.manifest.display.publicAssets.includes(name)) await require("../commerceAccess").enforce(doc._id, user);
  await require("./replicas").ensure(doc);
  return fs.readFile(path.join(require("./manager").directory(doc._id, doc.digest), name));
}

async function init() {
  const manager = require("./manager");
  // Legacy file migrations are a single-node preparation step before any R8 rollout.
  if ((Number(process.env.CLUSTER_EXPECTED_NODES) || 1) === 1) {
    await manager.migrateLegacy();
    await manager.migrateComposites();
    await manager.reconcileGovernance();
  }
  await require("./reconcile").start();
}
async function stop() {
  await require("./reconcile").stop();
  require("./processRunner").stop();
  await Promise.all([...sessions.keys()].map(id => unload(id)));
}
/** Executed by the authenticated API-key gateway only, never by a public URL. */
function external(doc, req, res, next) {
  return limitService.withSnapshot(req.user, () => dispatchExternal(doc, req, res, next));
}
async function dispatchExternal(doc, req, res, next) {
  await require("../commerceAccess").enforce(doc._id, req.user);
  const session = await limitService.context.run(undefined, () => load(doc));
  if (session.closing) throw new AppError(409, "addons.busy");
  const handler = session.instance.externalApi;
  if (typeof handler !== "function") throw new AppError(404, "addons.not_found");
  if (await require("../../models/AddonLock").exists({ _id: doc._id, expiresAt: { $gt: new Date() } }))
    throw new AppError(409, "addons.busy");

  const limits = governance.budget(doc.manifest, req.user);
  checkCapacity(session, doc, req.user, limits);
  let done;
  const pending = new Promise(resolve => {
    done = resolve;
  });
  session.requests.add(pending);
  let finished = false;
  let timer;
  const restoreJson = boundJson(res, limits.responseBytes);
  let measurement;
  const onClose = () => finish(!res.writableFinished);
  const finish = (failed = false) => {
    if (finished) return;
    finished = true;
    measurement?.finish(failed || res.statusCode >= 400);
    restoreJson();
    require("./limitTimer").cancel(timer);
    res.off("finish", finish);
    res.off("close", onClose);
    session.requests.delete(pending);
    done();
  };
  res.once("finish", finish);
  res.once("close", onClose);
  if (res.destroyed || res.writableEnded) {
    finish();
    return;
  }
  timer = require("./limitTimer").schedule(limits.externalRuntimeMs, () => {
    if (!res.headersSent) res.apiError ? res.apiError(504, "addons.timeout") : res.status(504).end();
    else if (!res.writableEnded) res.end();
    finish(true);
  });
  timer?.unref?.();
  try {
    measurement = require("./performance").start(doc, req.user);
    handler(req, res, error => {
      finish(true);
      next(error || new AppError(404, "addons.not_found"));
    });
  } catch (error) {
    finish(true);
    throw error;
  }
}
module.exports = {
  revision,
  external,
  context,
  load,
  unload,
  sessionIds: () => [...sessions.keys()],
  validate,
  migrate,
  removeData,
  available,
  middleware,
  asset,
  init,
  stop
};
