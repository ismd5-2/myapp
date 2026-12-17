"use strict";
const v = require("./services/validation");
module.exports = host => {
  const { Profile, Selection } = require("./models")(host);
  const service = require("./services/profile")({ host, Profile, Selection });
  const api = host.express.Router(),
    publicPages = host.express.Router();
  const json = (handler, action) => async (req, res, next) => {
    try {
      const result = await handler(req);
      if (action)
        await host.services.audit.record(req, {
          action: "personal-profile." + action,
          resource: "addon",
          target: host.id
        });
      res.apiSuccess(result);
    } catch (error) {
      if (error instanceof v.ProfileError)
        return res.apiError(error.statusCode, await host.i18n.translate(req.lang, error.key));
      next(error);
    }
  };
  api.use(host.middleware.auth, host.middleware.rateLimit({ windowMs: 60000, max: 60, scope: "personal-profile" }));
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.get(
    "/me",
    json(req => service.view(req.user))
  );
  api.put(
    "/draft",
    json(req => service.save(req.user, req.body || {}), "save")
  );
  api.post(
    "/publish",
    json(req => service.publish(req.user, req.body || {}), "publish")
  );
  api.post(
    "/unpublish",
    json(req => service.unpublish(req.user, req.body || {}), "unpublish")
  );
  api.delete(
    "/me",
    json(req => service.remove(req.user, req.body || {}), "remove")
  );
  api.put(
    "/homepage",
    json(req => service.setHomepage(req.user, req.body || {}), "homepage")
  );
  const policy = (req, res, next) => {
    for (const header of ["Content-Security-Policy", "Content-Security-Policy-Report-Only"]) {
      const existing = res.get(header);
      if (existing)
        res.set(
          header,
          existing.replace(/(?:^|;)\s*frame-src[^;]*/g, "") + "; frame-src https://www.youtube-nocookie.com"
        );
    }
    next();
  };
  api.get(
    "/preview",
    policy,
    host.view.document(
      "views/public.ejs",
      req => req.t("public_profile.preview"),
      async req => ({
        profile: await service.preview(req.user),
        preview: true,
        embed: v.embed
      })
    )
  );
  publicPages.use(policy);
  publicPages.get(
    "/",
    host.view.document(
      "views/public.ejs",
      req => req.t("public_profile.title"),
      async () => ({
        profile: await service.home(),
        preview: false,
        embed: v.embed
      })
    )
  );
  publicPages.get(
    "/:slug",
    host.view.document(
      "views/public.ejs",
      req => req.t("public_profile.title"),
      async req => ({
        profile: await service.public(req.params.slug),
        preview: false,
        embed: v.embed
      })
    )
  );
  return {
    api,
    publicPages,
    async init() {
      await Promise.all([Profile.init(), Selection.init()]);
      const addon = await host.services.manager.get(host.id);
      const previous = (addon.history || []).findLast(item => item.settings?.homepageOwner);
      const owner = previous?.settings?.homepageOwner;
      if (/^[a-f0-9]{24}$/.test(owner || ""))
        await Selection.updateOne({ _id: "homepage" }, { $setOnInsert: { owner } }, { upsert: true });
    },
    stop() {},
    removeData: () => Promise.all([Profile.deleteMany({}), Selection.deleteMany({})])
  };
};
