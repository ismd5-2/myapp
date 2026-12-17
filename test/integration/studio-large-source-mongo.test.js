"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const { httpClient } = require("../helpers/core-client");
const { sourceLimit } = require("../../services/studioSnapshots");

test(
  "Studio saves, publishes and restores 16 MiB UTF-8 code fields through bounded transfers",
  {
    timeout: 180000,
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "disposable replica required"
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_studio_large_source" });
    let server;
    try {
      await mongoose.connection.dropDatabase();
      const services = require("../../services");
      const User = require("../../models/User");
      const Layout = require("../../models/SiteLayout");
      const ErrorPage = require("../../models/ErrorPage");
      const Template = require("../../models/DocumentTemplate");
      const config = require("../../models/Config");
      await services.config.setMany([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" }
      ]);
      const admin = await User.create({
        username: "studio_large_fixture",
        name: "Studio fixture",
        email: "studio-large@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      const auth = await services.auth.createSession(admin, { get: () => "Studio source fixture", ip: "127.0.0.1" });
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const client = await httpClient(base, auth.token);
      const request = (path, method, body) => client.request("/api/admin/" + path, method, body);
      async function ok(path, method, body) {
        const result = await request(path, method, body);
        assert.ok(result.status < 300, path + " " + JSON.stringify(result.payload?.message));
        return result.payload.data;
      }
      async function stage(path, value) {
        const data = Buffer.from(JSON.stringify(value));
        const { transfer, chunkBytes } = await ok("studio-transfer/start", "POST", {
          target: "/api/admin/" + path,
          bytes: data.length
        });
        for (let offset = 0; offset < data.length; offset += chunkBytes)
          await ok("studio-transfer/chunk", "POST", {
            transfer,
            position: offset / chunkBytes,
            base64: data.subarray(offset, offset + chunkBytes).toString("base64")
          });
        return { studioTransfer: transfer };
      }
      const pad = (prefix, suffix = "") =>
        prefix + " ".repeat(sourceLimit - Buffer.byteLength(prefix + suffix)) + suffix;
      const initial = await ok("layout");
      const original = "<article>{{pageTitle}}" + "ế".repeat(180000) + "</article>";
      const builder = require("../../admin-assets/js/studio-blocks").tree.fromHtml(original, "large");
      const draft = {
        ...initial.draft,
        pages: [{ title: "Large", slug: "large", enabled: true, mode: "full", html: original, builder }],
        header: { enabled: true, mode: "full", html: pad("<header>Studio HTML</header>") },
        css: pad('body{background-image:url("/uploads/site/studio/studio-fixture.png")}/* CSS ', "*/"),
        js: pad("/* JS ", "*/")
      };
      const transfer = await stage("layout/save", { revision: initial.revision, draft });
      assert.equal((await request("layout/preview", "POST", transfer)).status, 400);
      const saved = await ok("layout/save", "POST", transfer);
      for (const source of [saved.draft.header.html, saved.draft.css, saved.draft.js])
        assert.equal(Buffer.byteLength(source), sourceLimit);
      assert.equal((await Layout.findById("site").lean()).draft.format, "studio-snapshot-v1");
      assert.equal((await request("layout/save", "POST", transfer)).status, 400);
      const published = await ok("layout/publish", "POST", { revision: saved.revision });
      assert.equal(Buffer.byteLength(published.published.js), sourceLimit);
      const live = await fetch(base + "/custom/custom.js");
      assert.equal(live.status, 200);
      assert.equal((await live.arrayBuffer()).byteLength, sourceLimit);
      const refs = await require("../../services/repairTools").referencedMedia();
      assert.ok(refs.has("/uploads/site/studio/studio-fixture.png"));
      const replaced = await ok("layout/save", "POST", { revision: published.revision, draft: initial.draft });
      const replacedLive = await ok("layout/publish", "POST", { revision: replaced.revision });
      const restored = await ok("layout/restore", "POST", {
        revision: replacedLive.revision,
        id: replacedLive.history[0].id
      });
      assert.equal(Buffer.byteLength(restored.draft.css), sourceLimit);
      assert.deepEqual(restored.draft.pages[0].builder, builder);
      assert.equal(restored.draft.pages[0].html, original);

      const defense = "error-pages/403-defense";
      const before = await ok(defense);
      const block = { ...before.draft, enabled: true, mode: "full", html: before.starterHtml, css: pad("/*", "*/") };
      const blockSaved = await ok(
        defense + "/save",
        "POST",
        await stage(defense + "/save", { revision: before.revision, draft: block })
      );
      assert.equal(Buffer.byteLength(blockSaved.draft.css), sourceLimit);
      assert.equal((await ErrorPage.findById(-403).lean()).draft.format, "studio-snapshot-v1");
      const blockPublished = await ok(defense + "/publish", "POST", { revision: blockSaved.revision });
      assert.equal(Buffer.byteLength(blockPublished.published.css), sourceLimit);
      const rejected = await request(
        defense + "/save",
        "POST",
        await stage(defense + "/save", {
          revision: blockPublished.revision,
          draft: { ...block, css: block.css + "ế" }
        })
      );
      assert.equal(rejected.status, 413);
      assert.equal(rejected.payload.messageKey, "layout.document_css_size");

      const http = "document-templates/http%3Alayout";
      const common = await ok(http);
      const commonDraft = {
        ...common.draft,
        mode: "full",
        html: { vi: pad("<main>{{body}}</main>"), en: "<main>{{body}}</main>" }
      };
      const commonSaved = await ok(
        http + "/save",
        "POST",
        await stage(http + "/save", { revision: common.revision, draft: commonDraft })
      );
      const commonPublished = await ok(http + "/publish", "POST", { revision: commonSaved.revision });
      assert.equal(Buffer.byteLength(commonPublished.published.html.vi), sourceLimit);
      assert.equal((await Template.findById("http:layout").lean()).published.format, "studio-snapshot-v1");
      assert.equal(
        (await config.findOne({ key: "document_template_http_layout" }).lean()).value.format,
        "studio-snapshot-v1"
      );
      assert.equal(Buffer.byteLength(require("../../services/documentTemplates").common("http").html.vi), sourceLimit);

      const email = "document-templates/email%3Averification";
      const emailBefore = await ok(email);
      const emailDraft = {
        ...emailBefore.draft,
        mode: "full",
        html: { vi: '<a href="{{link}}">Verify</a>', en: '<a href="{{link}}">Verify</a>' },
        css: pad("/* email CSS ", "*/")
      };
      const emailSaved = await ok(
        email + "/save",
        "POST",
        await stage(email + "/save", {
          revision: emailBefore.revision,
          draft: emailDraft
        })
      );
      const emailPublished = await ok(email + "/publish", "POST", { revision: emailSaved.revision });
      assert.equal(Buffer.byteLength(emailPublished.published.css), sourceLimit);
      assert.equal(Buffer.byteLength(services.emailTemplates.get("verification").css), sourceLimit);
      assert.equal(
        (await config.findOne({ key: "email_template_verification" }).lean()).value.format,
        "studio-snapshot-v1"
      );
    } finally {
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await require("../../services/cache").stop();
      if (mongoose.connection.name === "app_ci_studio_large_source") await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
