module.exports = host => {
  const { express, view } = host;
  const { manager, publicShares, AppError } = host.services;
  const { rateLimit } = host.middleware;
  const publicPages = express.Router();
  const legacy = express.Router();
  publicPages.use(rateLimit({ windowMs: 60000, max: 120, scope: "addon-public-share" }));
  async function publicShare(addonId, slug) {
    const doc = await manager.get(addonId);
    if (!doc.enabled || !doc.manifest.permissions.includes("public:share")) throw new AppError(404, "addons.not_found");
    const share = await publicShares.find(addonId, slug);
    if (!share) throw new AppError(404, "addons.share_not_found");
    return { doc, share };
  }

  async function unlockShare(share, password) {
    if (!(await publicShares.verifyPassword(share, password))) throw new AppError(401, "addons.share_password_invalid");
    return {
      data: share.data,
      protected: Boolean(share.passwordHash),
      allowEdit: share.allowEdit === true
    };
  }

  publicPages.get("/:slug", async (req, res, next) => {
    try {
      res.set("X-Robots-Tag", "noindex, nofollow");
      const { doc, share } = await publicShare("url-shortener", req.params.slug);
      if (share.data?.kind !== "url") throw new AppError(404, "addons.share_not_found");
      const protectedShare = Boolean(share.passwordHash);
      return view.page("addons/public-url", share.data?.title || doc.manifest.name, {
        addon: { id: doc._id, name: doc.manifest.name },
        share: { slug: share.slug, protected: protectedShare, updatedAt: share.updatedAt },
        publicData: protectedShare ? null : share.data
      })(req, res, next);
    } catch (error) {
      next(error);
    }
  });

  publicPages.post("/:slug/unlock", async (req, res) => {
    const { share } = await publicShare("url-shortener", req.params.slug);
    if (share.data?.kind !== "url") throw new AppError(404, "addons.share_not_found");
    return res.apiSuccess(await unlockShare(share, req.body?.password));
  });

  return { publicPages, legacy };
};
