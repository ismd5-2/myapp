const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const config = require("../../services/config");
const email = require("../../services/email");
const smoke = require("../../services/releaseSmoke");
const ProviderSmoke = require("../../models/ProviderSmoke");

const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri);

test(
  "P7 stores sanitized live-provider evidence bound to the exact release",
  { skip: !isolated && "requires disposable app_ci MongoDB", timeout: 30000 },
  async () => {
    const originalFetch = global.fetch;
    const originalVerify = email.verify;
    const originalSha = process.env.RELEASE_SHA;
    await mongoose.connect(uri, { dbName: "app_ci_release_smoke" });
    await mongoose.connection.dropDatabase();
    try {
      process.env.RELEASE_SHA = "a".repeat(40);
      await config.setMany([
        { key: "site_url", value: "http://localhost:3000", type: "string" },
        { key: "login_google_enabled", value: true, type: "boolean" },
        { key: "login_google_client_id", value: "google-client", type: "string" },
        { key: "login_google_client_secret", value: "google-secret", type: "string" },
        { key: "login_facebook_enabled", value: true, type: "boolean" },
        { key: "login_facebook_app_id", value: "facebook-app", type: "string" },
        { key: "login_facebook_app_secret", value: "facebook-secret", type: "string" },
        { key: "login_captcha_enabled", value: true, type: "boolean" },
        { key: "login_captcha_provider", value: "recaptcha_v2", type: "string" },
        { key: "login_captcha_v2_site_key", value: "captcha-site", type: "string" },
        { key: "login_captcha_v2_secret", value: "captcha-secret", type: "string" },
        { key: "smtp_host", value: "smtp.example.test", type: "string" },
        { key: "smtp_port", value: 465, type: "number" },
        { key: "smtp_secure", value: true, type: "boolean" },
        { key: "smtp_username", value: "smtp-user", type: "string" },
        { key: "smtp_password", value: "smtp-secret", type: "string" },
        { key: "smtp_from_email", value: "smoke@example.test", type: "string" }
      ]);

      global.fetch = async url => {
        const value = String(url);
        if (value.includes("oauth2.googleapis.com"))
          return new Response(JSON.stringify({ error: "invalid_grant" }), {
            status: 400,
            headers: { "content-type": "application/json" }
          });
        if (value.includes("graph.facebook.com"))
          return new Response(JSON.stringify({ access_token: "must-never-be-persisted" }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        if (value.includes("recaptcha"))
          return new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), {
            status: 200,
            headers: { "content-type": "application/json" }
          });
        throw new Error("unexpected provider");
      };
      email.verify = async () => true;

      const providerState = smoke.state();
      for (const id of ["google_oauth", "facebook_oauth", "recaptcha_v2", "smtp"])
        assert.equal(providerState[id].enabled, true, id + " should be active");

      for (const id of ["google_oauth", "facebook_oauth", "recaptcha_v2", "smtp"]) {
        const evidence = await smoke.run(id);
        assert.equal(evidence.status, "pass");
        assert.equal(evidence.releaseSha, "a".repeat(40));
      }

      const serialized = JSON.stringify(await ProviderSmoke.find().lean());
      for (const secret of [
        "google-secret",
        "facebook-secret",
        "captcha-secret",
        "smtp-secret",
        "must-never-be-persisted"
      ])
        assert.equal(serialized.includes(secret), false, secret + " leaked into evidence");

      await smoke.recordBrowserCi({
        status: "pass",
        releaseSha: "a".repeat(40),
        details: { verified: true, workflowRunId: "123", matrix: ["desktop", "mobile", "admin"] }
      });
      await smoke.recordBrowserPublic({
        status: "pass",
        releaseSha: "a".repeat(40),
        details: { verified: true, workflowRunId: "123", matrix: ["production", "desktop", "mobile", "captcha"] }
      });
      let snapshot = await smoke.snapshot();
      assert.equal(snapshot.providers.find(item => item.id === "browser_ci").status, "pass");
      assert.equal(snapshot.providers.find(item => item.id === "browser_public").status, "pass");
      assert.equal(snapshot.providers.find(item => item.id === "google_oauth").status, "pass");
      assert.equal(snapshot.ready, true);

      await ProviderSmoke.updateOne({ provider: "smtp" }, { $set: { status: "fail" } });
      snapshot = await smoke.gate();
      assert.equal(snapshot.ready, false);
      assert.equal(snapshot.state, "failed");
      assert.equal(await require("../../models/Incident").countDocuments({ title: "Release evidence not ready" }), 1);
      await ProviderSmoke.updateOne({ provider: "smtp" }, { $set: { status: "pass" } });
      const originalNodeEnv = process.env.NODE_ENV;
      await config.setMany([{ key: "site_url", value: "https://example.test", type: "string" }]);
      process.env.NODE_ENV = "production";
      delete process.env.RELEASE_SHA;
      snapshot = await smoke.gate();
      assert.equal(snapshot.state, "unknown");
      assert.equal(snapshot.ready, false);
      await assert.rejects(
        smoke.recordBrowserCi({ status: "pass", releaseSha: "a".repeat(40), details: { verified: true } })
      );
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;

      process.env.RELEASE_SHA = "b".repeat(40);
      snapshot = await smoke.snapshot();
      assert.equal(snapshot.providers.find(item => item.id === "google_oauth").status, "stale");
      assert.equal(snapshot.providers.find(item => item.id === "browser_ci").status, "stale");
      assert.equal(snapshot.providers.find(item => item.id === "browser_public").status, "stale");
    } finally {
      global.fetch = originalFetch;
      email.verify = originalVerify;
      if (originalSha === undefined) delete process.env.RELEASE_SHA;
      else process.env.RELEASE_SHA = originalSha;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);

test(
  "release evidence CLI exits after PASS and FAIL with Redis incident publication",
  { skip: !isolated && "requires disposable app_ci MongoDB", timeout: 60000 },
  async () => {
    const { spawnSync } = require("node:child_process");
    const Config = require("../../models/Config");
    const sha = "c".repeat(40);
    const dbName = "app_ci_release_cli";
    await mongoose.connect(uri, { dbName });
    await mongoose.connection.dropDatabase();
    try {
      await Config.create({ key: "site_url", value: "https://example.test", type: "string" });
      const env = {
        ...process.env,
        NODE_ENV: "production",
        RELEASE_SHA: sha,
        MONGO_URI: uri.replace(/app_ci$/, dbName),
        CACHE_DRIVER: "redis",
        REALTIME_DRIVER: "redis",
        REDIS_URL: process.env.REDIS_URL || "redis://127.0.0.1:6379",
        REDIS_PREFIX: "release-cli-" + process.pid
      };
      for (const status of ["pass", "fail", "pass"]) {
        const child = spawnSync(
          process.execPath,
          [
            "scripts/release-smoke.js",
            "record-verified-run",
            "--sha",
            sha,
            "--run-id",
            "123",
            "--attempt",
            "1",
            "--status",
            status,
            "--completed-at",
            new Date().toISOString()
          ],
          { env, encoding: "utf8", timeout: 15000 }
        );
        assert.equal(child.error, undefined, child.stderr + child.stdout);
        assert.equal(child.status, status === "pass" ? 0 : 1, child.stderr + child.stdout);
        const result = JSON.parse(child.stdout);
        assert.equal(result.ready, status === "pass");
        assert.equal(result.state, status === "pass" ? "ready" : "failed");
        assert.equal(result.release.releaseSha, sha);
      }
      assert.equal(await ProviderSmoke.countDocuments(), 6);
      assert.equal(await require("../../models/Incident").countDocuments({ title: "Release evidence not ready" }), 1);
    } finally {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
