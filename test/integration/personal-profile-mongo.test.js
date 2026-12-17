"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const express = require("express");
const path = require("node:path");
const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/.test(uri);
test(
  "personal profile draft/publication, ownership, conflicts, homepage and HTTP isolation",
  { skip: !isolated && "requires disposable CI MongoDB" },
  async t => {
    await mongoose.connect(uri, { dbName: "app_ci_personal_profile", serverSelectionTimeoutMS: 15000 });
    const owner = { _id: new mongoose.Types.ObjectId(), name: "Owner", role: "admin" };
    const other = { _id: new mongoose.Types.ObjectId(), name: "Other", role: "user" };
    const addon = {
      _id: "personal-profile",
      manifest: require("../../examples/addons/personal-profile/addon.json"),
      digest: "a".repeat(64),
      enabled: true,
      settings: { homepageOwner: "" },
      homepage: false
    };
    const host = require("../../services/addons/native").context(
      addon,
      path.resolve(__dirname, "../../examples/addons/personal-profile")
    );
    host.services.manager = {
      get: async () => addon,
      configure: async (id, input) => {
        addon.settings = input;
      },
      homepage: async (id, value) => {
        addon.homepage = value;
      }
    };
    host.services.audit = { record: async () => {} };
    host.middleware.auth = (req, res, next) => {
      req.user =
        req.get("x-test-owner") === String(owner._id)
          ? owner
          : req.get("x-test-owner") === String(other._id)
            ? other
            : null;
      return req.user ? next() : res.apiError(401, "Login required");
    };
    host.middleware.rateLimit = () => (req, res, next) => next();
    // Resolve the package's own locale files from the fixture just like an installed package.
    t.mock.method(require("../../services/addons/manager"), "directory", () =>
      path.resolve(__dirname, "../../examples/addons/personal-profile")
    );
    const instance = require("../../examples/addons/personal-profile/host")(host);
    const Profile = mongoose.models["personal-profile:Profile"];
    const service = require("../../examples/addons/personal-profile/services/profile")({
      host,
      Profile,
      Selection: mongoose.models["personal-profile:Homepage"]
    });
    const app = express();
    app.use(express.json());
    app.use(require("../../middleware/response"));
    app.use((req, res, next) => {
      res.set("Content-Security-Policy", "default-src 'self'; object-src 'none'");
      req.lang = req.get("x-test-language") || "vi";
      req.t = key => key;
      next();
    });
    app.use("/api/addons/personal-profile", instance.api);
    app.use("/share/personal-profile", instance.publicPages);
    app.use((error, req, res, next) => res.status(error.statusCode || 500).json({ message: error.message }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    try {
      await instance.init();
      let state = await service.view(owner);
      assert.equal(state.hasDraft, false);
      assert.equal(state.hasUnpublishedChanges, false);
      state.draft.slug = "owner-page";
      state.draft.title = "Published title";
      state.draft.sections = [{ heading: "About", body: "Draft text", visible: true }];
      state.draft.videos = [
        { title: "Demo", url: "https://youtu.be/dQw4w9WgXcQ", autoplay: true, loop: true, visible: true }
      ];
      state = await service.save(owner, { version: state.version, content: state.draft });
      assert.equal(state.hasDraft, true);
      assert.equal(state.hasUnpublishedChanges, true);
      await assert.rejects(service.public("owner-page"), { statusCode: 404 });
      const guest = await fetch(base + "/api/addons/personal-profile/me");
      assert.equal(guest.status, 401);
      const invalid = await fetch(base + "/api/addons/personal-profile/draft", {
        method: "PUT",
        headers: { "x-test-owner": String(owner._id), "x-test-language": "en", "content-type": "application/json" },
        body: JSON.stringify({ version: state.version, content: { ...state.draft, slug: "-bad" } })
      });
      assert.equal(invalid.status, 400);
      assert.equal(
        (await invalid.json()).message,
        require("../../examples/addons/personal-profile/locales/en.json").slugHint
      );
      const preview = await fetch(base + "/api/addons/personal-profile/preview", {
        headers: { "x-test-owner": String(owner._id) }
      });
      assert.equal(preview.status, 200);
      assert.match(preview.headers.get("content-security-policy"), /frame-src https:\/\/www.youtube-nocookie.com/);
      assert.match(preview.headers.get("cache-control"), /no-store/);
      assert.match(await preview.text(), /Draft text/);
      state = await service.publish(owner, { version: state.version, confirm: true });
      assert.equal(state.hasUnpublishedChanges, false);
      assert.equal((await service.home()).title, "Published title");
      assert.deepEqual(addon.manifest.settings, []);
      state = await service.setHomepage(owner, { enabled: true, confirm: true });
      assert.equal(state.homepage, true);
      assert.equal((await service.home()).title, "Published title");
      const oldVersion = state.version;
      state.draft.cover = "night";
      state.draft.title = "Private change";
      state.draft.sections = [];
      state = await service.save(owner, { version: state.version, content: state.draft });
      assert.equal(state.hasUnpublishedChanges, true);
      assert.equal((await service.preview(owner)).cover, "night");
      assert.equal((await service.public("owner-page")).cover, "lake");
      assert.equal((await service.public("owner-page")).title, "Published title");
      assert.equal((await service.public("owner-page")).sections.length, 1);
      await assert.rejects(service.save(owner, { version: oldVersion, content: state.draft }), { statusCode: 409 });
      const another = await service.view(other);
      assert.equal(another.published, false);
      assert.notEqual(another.draft.slug, "owner-page");
      await assert.rejects(service.publish(other, { version: state.version, confirm: true }), { statusCode: 409 });
      await assert.rejects(service.setHomepage(other, { enabled: true, confirm: true }), { statusCode: 403 });
      another.draft.slug = "owner-page";
      const duplicate = await service.save(other, { version: 0, content: another.draft });
      await assert.rejects(service.publish(other, { version: duplicate.version, confirm: true }), { statusCode: 409 });
      assert.equal((await service.public("owner-page")).name, "Owner");
      const page = await fetch(base + "/share/personal-profile/owner-page");
      assert.equal(page.status, 200);
      assert.match(await page.text(), /Published title/);
      const home = await fetch(base + "/share/personal-profile");
      assert.equal(home.status, 200);
      await assert.rejects(service.unpublish(owner, { version: state.version, confirm: false }), { statusCode: 400 });
      state = await service.unpublish(owner, { version: state.version, confirm: true });
      assert.equal(addon.homepage, false);
      await assert.rejects(service.public("owner-page"), { statusCode: 404 });
      assert.equal((await fetch(base + "/share/personal-profile/owner-page")).status, 404);
      await service.remove(owner, { version: state.version, confirm: true });
      assert.equal((await service.view(owner)).hasDraft, false);
      const removed = await Profile.findById(owner._id).lean();
      assert.equal(removed.draft, undefined);
      assert.equal(removed.published, undefined);
      await assert.rejects(service.save(owner, { version: state.version, content: state.draft }), { statusCode: 409 });
      assert.equal(await Profile.countDocuments({ _id: other._id }), 1);
      await instance.removeData();
      assert.equal(await Profile.countDocuments({}), 0);
      assert.equal(await mongoose.models["personal-profile:Homepage"].countDocuments({}), 0);
    } finally {
      await instance.stop();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      host.release();
      await mongoose.disconnect();
    }
  }
);
