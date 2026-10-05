/** Only enabled, installed packages may attach their own routers, models and lifecycle hooks. */
const fs = require("node:fs/promises");
const path = require("node:path");
const mongoose = require("mongoose");
const ejs = require("ejs");
const Addon = require("../../models/Addon");
const AppError = require("../appError");
const pkg = require("./package");
const addonI18n = require("./i18n");
const sessions = new Map();

function context(doc, directory) {
  const names = new Set();
  const modelName = name => {
    if (!pkg.key(name)) throw new AppError(400, "addons.invalid_package");
    return `${doc._id}:${name}`;
  };
  const host = {
    id: doc._id,
    directory,
    dataRoot: path.resolve(process.env.ADDON_ROOT || path.join(__dirname, "../../addon-data")),
    express: require("express"),
    mongoose,
    libraries: {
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
      rateLimit: require("../../middleware/rateLimit"),
      analytics: require("../../middleware/analytics")
    },
    i18n: {
      bundle: lang => addonI18n.bundle(doc, lang),
      translator: lang => addonI18n.translator(doc, lang),
      translate: (lang, key, vars) => addonI18n.translate(doc, lang, key, vars)
    },
    services: {
      manager: require("./manager"),
      publicShares: require("./publicShares"),
      AppError,
      audit: require("../audit"),
      logger: require("../logger"),
      notification: {
        create: options => require("../notification").create({ ...options, category: "addons" })
      },
      realtime: require("../realtime"),
      permissions: require("../permissionEngine"),
      events: require("../eventBus"),
      jobs: require("../jobQueue"),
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
            res.send(
              await ejs.renderFile(path.join(directory, name), data, { views: [path.join(directory, "views")] })
            );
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
  const host = context(doc, directory);
  try {
    const factory = require(path.join(directory, definition.native.entry));
    if (typeof factory !== "function") throw new Error("Addon native entry must export a factory(host)");
    const instance = await factory(host);
    if (!instance || typeof instance !== "object") throw new Error("Invalid addon native module");
    for (const route of definition.native.routes)
      if (typeof instance[route.export] !== "function") throw new Error("Missing addon router export");
    for (const hook of ["init", "stop", "removeData"])
      if (instance[hook] !== undefined && typeof instance[hook] !== "function")
        throw new Error("Invalid addon lifecycle hook");
    return { digest: doc.digest, host, instance, active: false, closing: false, requests: new Set() };
  } catch (error) {
    host.release();
    throw error;
  }
}

async function load(doc, { activate = true } = {}) {
  if (!doc.manifest.native) return null;
  if (activate && !doc.enabled) throw new AppError(404, "addons.not_found");
  let session = sessions.get(doc._id) && (await sessions.get(doc._id));
  if (session?.closing) throw new AppError(409, "addons.busy");
  if (session && session.digest !== doc.digest) {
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
      session.starting = Promise.resolve()
        .then(() => session.instance.init?.())
        .then(() => {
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

async function unload(id) {
  const pending = sessions.get(id);
  if (!pending) return;
  const session = await pending;
  if (session.closing) return session.closing;
  session.closing = (async () => {
    try {
      await session.instance.stop?.();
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
    await session.instance.removeData?.();
  } finally {
    await unload(doc._id);
  }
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
        ? { enabled: true, homepage: true, "manifest.native.homepage": { $exists: true } }
        : { enabled: true, "manifest.native.routes.prefix": { $in: prefixes } }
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
      if (!current.enabled || (!route.public && !manager.allowed(current, req.user)))
        throw new AppError(404, "addons.not_found");
      if (home && !current.homepage) return next();
      // A replacement must be selected by a fresh request, never by a stale route descriptor.
      if (current.digest !== doc.digest) throw new AppError(409, "addons.busy");
      if (await require("../../models/AddonLock").exists({ _id: doc._id, expiresAt: { $gt: new Date() } }))
        throw new AppError(409, "addons.busy");
      const session = await load(current);
      if (session.closing) throw new AppError(409, "addons.busy");
      let done;
      const completion = new Promise(resolve => {
        done = resolve;
      });
      session.requests.add(completion);
      const finish = () => {
        session.requests.delete(completion);
        res.off("finish", finish);
        res.off("close", finish);
        done();
      };
      res.once("finish", finish);
      res.once("close", finish);
      const originalUrl = req.url;
      const originalBaseUrl = req.baseUrl;
      const remainder = req.url.slice(route.prefix.length);
      req.url = !remainder || remainder.startsWith("?") ? "/" + remainder : remainder;
      req.baseUrl = (originalBaseUrl || "") + route.prefix;
      try {
        session.instance[route.export](req, res, error => {
          req.url = originalUrl;
          req.baseUrl = originalBaseUrl;
          finish();
          next(error);
        });
      } catch (error) {
        req.url = originalUrl;
        req.baseUrl = originalBaseUrl;
        finish();
        throw error;
      }
    };
    if (route.public) await dispatch();
    else
      require("../../middleware/auth")(req, res, error => {
        if (error) next(error);
        else dispatch().catch(next);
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
  return fs.readFile(path.join(require("./manager").directory(doc._id, doc.digest), name));
}

async function init() {
  const manager = require("./manager");
  await manager.migrateLegacy();
  await manager.migrateComposites();
  for (const doc of await Addon.find({ enabled: true, "manifest.native": { $exists: true } }).lean()) {
    try {
      await load(doc);
    } catch (error) {
      require("../logger").error("addon.startup_failed", { addon: doc._id, error });
      await Addon.updateOne(
        { _id: doc._id, digest: doc.digest },
        { $set: { enabled: false, lastError: "addons.execution_failed" } }
      );
    }
  }
}
async function stop() {
  await Promise.all([...sessions.keys()].map(unload));
}
module.exports = { context, load, unload, validate, removeData, available, middleware, asset, init, stop };
