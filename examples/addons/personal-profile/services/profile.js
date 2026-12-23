"use strict";
const { isDeepStrictEqual } = require("node:util");
const v = require("./validation");
const audioStore = require("./audio");
module.exports = ({ host, Profile, Selection, Audio }) => {
  const audio = audioStore.store({ Profile, Audio });
  const manager = host.services.manager;
  const conflict = () => new v.ProfileError("conflict", 409);
  const version = value => {
    if (!Number.isSafeInteger(value) || value < 0) throw conflict();
    return value;
  };
  const owned = async owner => Profile.findById(owner).lean();
  const homeOwner = async addon => {
    const selected = await Selection.findById("homepage").lean();
    return String(selected?.owner || addon.installedBy || "");
  };
  const withCover = content => content && { cover: "none", ...content };
  async function view(user) {
    const [doc, addon] = await Promise.all([owned(user._id), manager.get(host.id)]);
    return {
      version: doc?.version || 0,
      hasDraft: Boolean(doc?.draft),
      hasUnpublishedChanges: Boolean(doc?.draft && !isDeepStrictEqual(withCover(doc.draft), withCover(doc.published))),
      draft: withCover(doc?.draft) || v.defaults(user),
      publishedAt: doc?.publishedAt || null,
      published: Boolean(doc?.published),
      publicUrl: doc?.published ? "/share/personal-profile/" + doc.published.slug : "",
      homepage: addon.homepage && (await homeOwner(addon)) === String(user._id),
      canSetHomepage: user.role === "admin"
    };
  }
  async function clearHomepage(owner) {
    const addon = await manager.get(host.id);
    if (addon.homepage && (await homeOwner(addon)) === String(owner)) await manager.homepage(host.id, false);
  }
  async function mutate(owner, expected, update, upsert = false) {
    try {
      const doc = await Profile.findOneAndUpdate(
        { _id: owner, version: version(expected) },
        { ...update, $inc: { version: 1 } },
        { returnDocument: "after", upsert, setDefaultsOnInsert: false }
      ).lean();
      if (!doc) throw conflict();
      await audio.collect(doc);
      return doc;
    } catch (error) {
      if (error.code === 11000) throw new v.ProfileError("unavailable", 409);
      throw error;
    }
  }
  return {
    view,
    audio,
    upload(user, revision, bytes) {
      return audio.stage(user._id, version(revision), bytes);
    },
    async save(user, input) {
      const draft = v.content(input.content);
      await audio.claim(user._id, version(input.version), draft);
      await mutate(user._id, input.version, { $set: { draft } }, input.version === 0);
      return view(user);
    },
    async publish(user, input) {
      if (input.confirm !== true) throw new v.ProfileError("publishRequired");
      const doc = await owned(user._id);
      if (!doc?.draft) throw new v.ProfileError("saveFirst", 409);
      if (doc.version !== version(input.version)) throw conflict();
      await mutate(user._id, input.version, { $set: { published: v.content(doc.draft), publishedAt: new Date() } });
      // Make the first admin publication available to the standard addon homepage menu.
      if (user.role === "admin")
        await Selection.updateOne({ _id: "homepage" }, { $setOnInsert: { owner: user._id } }, { upsert: true });
      return view(user);
    },
    async unpublish(user, input) {
      if (input.confirm !== true) throw new v.ProfileError("hideRequired");
      await mutate(user._id, input.version, { $unset: { published: 1, publishedAt: 1 } });
      await clearHomepage(user._id);
      return view(user);
    },
    async remove(user, input) {
      if (input.confirm !== true) throw new v.ProfileError("deleteRequired");
      // Retain only the revision so stale windows cannot overwrite a recreated profile.
      await mutate(user._id, input.version, { $unset: { draft: 1, published: 1, publishedAt: 1 } });
      await clearHomepage(user._id);
      return view(user);
    },
    async preview(user) {
      const doc = await owned(user._id);
      return v.content(doc?.draft || v.defaults(user));
    },
    async public(slug) {
      const doc = await Profile.findOne({ "published.slug": v.slug(slug) }).lean();
      if (!doc?.published) throw new v.ProfileError("missing", 404);
      return doc.published;
    },
    async home() {
      const addon = await manager.get(host.id);
      const owner = await homeOwner(addon);
      const doc = /^[a-f0-9]{24}$/.test(owner || "") ? await owned(owner) : null;
      if (!doc?.published) throw new v.ProfileError("noHome", 404);
      return doc.published;
    },
    async setHomepage(user, input) {
      if (user.role !== "admin") throw new v.ProfileError("adminOnly", 403);
      if (typeof input.enabled !== "boolean" || input.confirm !== true) throw new v.ProfileError();
      if (input.enabled) {
        const doc = await owned(user._id);
        if (!doc?.published) throw new v.ProfileError("publishFirst", 409);
        await Selection.updateOne({ _id: "homepage" }, { $set: { owner: user._id } }, { upsert: true });
      }
      await manager.homepage(host.id, input.enabled);
      return view(user);
    }
  };
};
