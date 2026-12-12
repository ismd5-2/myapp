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

  async function editingLimits(share) {
    if (!share.allowEdit) return {};
    const owner = await host.models.User.findById(share.owner).select("role").lean();
    const values = host.limits.values(owner);
    return Object.fromEntries(
      ["noteTitleChars", "noteBodyChars", "noteImages", "noteImageChars", "noteSourceImageBytes"].map(key => [
        key,
        values[key]
      ])
    );
  }

  async function unlockShare(share, password) {
    if (!(await publicShares.verifyPassword(share, password))) throw new AppError(401, "addons.share_password_invalid");
    return {
      data: share.data,
      limits: await editingLimits(share),
      protected: Boolean(share.passwordHash),
      allowEdit: share.allowEdit === true
    };
  }

  legacy.get("/:slug", (req, res) => res.redirect(301, "/share/notes/" + encodeURIComponent(req.params.slug)));

  publicPages.get("/:slug", async (req, res, next) => {
    try {
      res.set("X-Robots-Tag", "noindex, nofollow");
      const { doc, share } = await publicShare("personal-notes", req.params.slug);
      if (share.data?.kind !== "note") throw new AppError(404, "addons.share_not_found");
      const protectedShare = Boolean(share.passwordHash);
      return view.page(
        "addons/public-note",
        protectedShare ? doc.manifest.name : share.data?.title || doc.manifest.name,
        {
          addon: { id: doc._id, name: doc.manifest.name },
          share: {
            slug: share.slug,
            protected: protectedShare,
            allowEdit: share.allowEdit === true,
            updatedAt: share.updatedAt
          },
          publicData: protectedShare ? null : share.data,
          publicLimits: protectedShare ? {} : await editingLimits(share)
        }
      )(req, res, next);
    } catch (error) {
      next(error);
    }
  });

  publicPages.post("/:slug/unlock", async (req, res) => {
    const { share } = await publicShare("personal-notes", req.params.slug);
    if (share.data?.kind !== "note") throw new AppError(404, "addons.share_not_found");
    return res.apiSuccess(await unlockShare(share, req.body?.password));
  });

  publicPages.post("/:slug/edit", async (req, res) => {
    const { doc, share } = await publicShare("personal-notes", req.params.slug);
    if (share.data?.kind !== "note") throw new AppError(404, "addons.share_not_found");
    if (!share.allowEdit) throw new AppError(403, "addons.share_edit_disabled");
    await unlockShare(share, req.body?.password);

    const owner = await host.models.User.findById(share.owner).select("role active status permissions").lean();
    if (
      !owner ||
      owner.active === false ||
      owner.status !== "active" ||
      owner.permissions?.login === false ||
      !manager.allowed(doc, owner)
    )
      throw new AppError(404, "addons.not_found");
    const result = await manager.execute(
      "personal-notes",
      {
        body: {
          action: "publicEdit",
          id: share.key,
          slug: share.slug,
          title: req.body?.title,
          text: req.body?.text,
          html: req.body?.html,
          images: req.body?.images
        },
        user: { id: String(share.owner), role: owner.role },
        lang: req.lang
      },
      doc
    );
    if (result?.error) return res.apiSuccess(result);
    const refreshed = await publicShares.find("personal-notes", share.slug);
    return res.apiSuccess({
      data: refreshed.data,
      allowEdit: refreshed.allowEdit === true,
      limits: await editingLimits(refreshed)
    });
  });

  return { publicPages, legacy };
};
