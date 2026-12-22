"use strict";
const v = require("./services/validation");
const audio = require("./services/audio");
module.exports = host => {
  const { Profile, Selection, Audio } = require("./models")(host);
  const service = require("./services/profile")({ host, Profile, Selection, Audio });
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
  const binary = "application/octet-stream";
  const raw = host.express.raw({ type: binary, limit: audio.maxBytes, inflate: false });
  let uploads = 0;
  api.post(
    "/audio/:version",
    json(async req => {
      if (!req.is(binary) || !/^\d+$/.test(req.params.version)) throw new v.ProfileError("badAudio", 415);
      if (uploads >= 3) throw new v.ProfileError("audioBusy", 429);
      uploads++;
      try {
        await new Promise((resolve, reject) =>
          raw(req, req.res, error =>
            error
              ? reject(new v.ProfileError(error.status === 413 ? "audioSize" : "badAudio", error.status || 400))
              : resolve()
          )
        );
        const limit = host.limits.get("fileMaxBytes", audio.maxBytes, req.user);
        if (limit && req.body?.length > limit) throw new v.ProfileError("audioSize", 413);
        return await service.upload(req.user, Number(req.params.version), req.body);
      } finally {
        uploads--;
      }
    }, "audio")
  );
  api.get("/audio/:id", async (req, res) =>
    audio.send(req, res, await service.audio.read(req.params.id, req.user._id))
  );
  publicPages.get("/:slug/audio/:id", async (req, res) =>
    audio.send(req, res, await service.audio.read(req.params.id, null, req.params.slug))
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
  const page = (req, profile, preview) => {
    const res = req.res;
    for (const header of ["Content-Security-Policy", "Content-Security-Policy-Report-Only"]) {
      const existing = res.get(header);
      if (existing) {
        const sources = " https://www.youtube.com/iframe_api https://www.youtube.com/s/player/";
        const directives = existing
          .split(";")
          .map(item => item.trim())
          .filter(item => item && !/^frame-src\s/i.test(item));
        const videos = profile.videos.some(row => row.visible);
        if (videos && !directives.some(item => /^script-src\s/i.test(item))) directives.push("script-src 'self'");
        res.set(
          header,
          [
            ...directives.map(item => (videos && /^script-src(?:-elem)?\s/i.test(item) ? item + sources : item)),
            "frame-src https://www.youtube-nocookie.com"
          ].join("; ")
        );
      }
    }
    return { profile, preview, embed: v.embed };
  };
  api.get(
    "/preview",
    host.view.document(
      "views/public.ejs",
      req => req.t("public_profile.preview"),
      async req => page(req, await service.preview(req.user), true)
    )
  );
  publicPages.get(
    "/",
    host.view.document(
      "views/public.ejs",
      req => req.t("public_profile.title"),
      async req => page(req, await service.home(), false)
    )
  );
  publicPages.get(
    "/:slug",
    host.view.document(
      "views/public.ejs",
      req => req.t("public_profile.title"),
      async req => page(req, await service.public(req.params.slug), false)
    )
  );
  return {
    api,
    publicPages,
    async init() {
      await Promise.all([Profile.init(), Selection.init(), Audio.init()]);
      const addon = await host.services.manager.get(host.id);
      const previous = (addon.history || []).findLast(item => item.settings?.homepageOwner);
      const owner = previous?.settings?.homepageOwner;
      if (/^[a-f0-9]{24}$/.test(owner || ""))
        await Selection.updateOne({ _id: "homepage" }, { $setOnInsert: { owner } }, { upsert: true });
    },
    stop() {},
    removeData: () => Promise.all([Profile.deleteMany({}), Selection.deleteMany({}), Audio.deleteMany({})])
  };
};
