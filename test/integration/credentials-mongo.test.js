const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const CredentialCheck = require("../../models/CredentialCheck");
const Audit = require("../../models/AuditLog");
const services = require("../../services");
const secretCrypto = require("../../services/secretCrypto");
const { httpClient, socketClient, until } = require("../helpers/core-client");

test(
  "credentials enforce grants, encrypt existing stores, CAS, safe validation, masked inventory and scoped realtime",
  {
    timeout: 90000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(process.env.MONGO_URI || "") && "requires disposable app_ci"
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_credentials" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const sockets = [];
    const originalFetch = global.fetch;
    const originalVerify = services.email.verify;
    const master = process.env.TOTP_ENCRYPTION_KEY;
    const envToken = process.env.TMPROXY_API_KEY;
    const path = "/api/admin/core/credentials";
    const secrets = [
      "legacy-smtp-fixture",
      "new-smtp-fixture",
      "access-fixture",
      "s3-fixture",
      "cloudflare-fixture",
      "provider-error-fixture"
    ];
    try {
      await new Promise(resolve => server.once("listening", resolve));
      await Promise.all([Config.init(), CredentialCheck.init()]);
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "smtp_password", value: secrets[0], type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const users = await User.create(
        ["owner", "writer", "reader", "outsider"].map(name => ({
          name,
          username: "credentials_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "owner" ? "admin" : "user",
          permissions: {
            admin:
              name === "writer"
                ? ["secrets.write"]
                : name === "reader"
                  ? ["secrets.read"]
                  : name === "outsider"
                    ? ["system.read"]
                    : []
          },
          settings: { loginAlerts: false }
        }))
      );
      const clients = [];
      for (const user of users) {
        const session = await services.auth.createSession(user, { get: () => "Credentials test", ip: "127.0.0.1" });
        const base = "http://127.0.0.1:" + server.address().port;
        const client = await httpClient(base, session.token);
        client.live = await socketClient(base, session.token, services.realtime);
        sockets.push(client.live);
        clients.push(client);
      }
      const [admin, writer, reader, outsider] = clients;
      const find = async (client, id) => {
        const result = await client.request(
          path +
            "?search=" +
            encodeURIComponent(
              id === "smtp_password"
                ? "SMTP"
                : id === "tmproxy_api_key"
                  ? "TMProxy"
                  : id.includes("cloudflare")
                    ? "Cloudflare"
                    : "Telegram"
            )
        );
        assert.equal(result.status, 200);
        return result.payload.data.items.find(item => item.id === id);
      };
      let list = await reader.request(path + "?limit=100");
      assert.equal(list.status, 200);
      const credentialTotal = list.payload.data.total;
      assert.ok(credentialTotal >= 19);
      assert.equal(list.payload.data.limit, 100);
      assert.equal(list.payload.data.items.length, Math.min(100, credentialTotal));
      const { summary } = list.payload.data;
      assert.equal(summary.total, credentialTotal);
      assert.equal(summary.legacy, 1);
      assert.ok(list.payload.data.items.every(item => item.canValidate === false));
      const legacy = await reader.request(
        path + "?scope=needsCheck&storage=legacy&validation=unverified&provider=SMTP&search=SMTP_PASSWORD"
      );
      assert.deepEqual(
        legacy.payload.data.items.map(item => item.id),
        ["smtp_password"]
      );
      assert.deepEqual(legacy.payload.data.summary, summary);
      assert.equal((await reader.request(path + "?storage=unknown")).status, 400);
      assert.equal((await reader.request(path + "?scope=legacy&scope=missing")).status, 400);
      assert.equal((await outsider.request(path + "?validation=unknown")).status, 403);
      const pagedIds = [];
      for (let page = 1; page <= Math.ceil(Math.min(100, credentialTotal) / 10); page++) {
        const result = await reader.request(path + "?page=" + page);
        assert.equal(result.status, 200);
        assert.equal(result.payload.data.limit, 10);
        assert.equal(result.payload.data.items.length, Math.min(10, credentialTotal - pagedIds.length));
        pagedIds.push(...result.payload.data.items.map(item => item.id));
      }
      assert.deepEqual(
        pagedIds,
        list.payload.data.items.map(item => item.id)
      );
      assert.equal((await outsider.request(path)).status, 403);
      let smtp = await find(reader, "smtp_password");
      assert.equal(smtp.mask, "••••••••");
      assert.equal(smtp.storage, "legacy");
      assert.equal(smtp.editable, false);
      assert.equal(
        (await reader.request(path + "/smtp_password", "PATCH", { value: secrets[1], version: smtp.version })).status,
        403
      );
      assert.equal(
        (await reader.request(path + "/smtp_password/validate", "POST", { version: smtp.version })).status,
        403
      );
      assert.equal(
        (await reader.request(path + "/smtp_password/protect", "POST", { version: smtp.version })).status,
        403
      );
      assert.equal(
        (await writer.request(path + "/env.jwt", "PATCH", { value: "ignored", version: smtp.version })).status,
        404
      );
      assert.equal(
        (await writer.request(path + "/smtp_password", "PATCH", { value: "", version: smtp.version })).status,
        400
      );
      assert.equal(
        (await writer.request(path + "/smtp_password", "PATCH", { value: "v1.fake", version: smtp.version })).status,
        400
      );
      assert.equal(
        (await writer.request(path + "/smtp_password/protect", "POST", { version: smtp.version })).status,
        200
      );
      const protectedDoc = await Config.findOne({ key: "smtp_password" }).lean();
      assert.match(protectedDoc.value, /^v1\./);
      assert.equal(secretCrypto.decrypt(protectedDoc.value), secrets[0]);
      smtp = await find(writer, "smtp_password");
      assert.equal(smtp.storage, "encrypted");
      assert.equal(smtp.editable, true);
      assert.equal(smtp.canValidate, true);
      const protectedList = await writer.request(path + "?scope=legacy");
      assert.equal(protectedList.payload.data.total, 0);
      assert.equal(protectedList.payload.data.summary.legacy, 0);
      await until(() => reader.live.events.some(([name]) => name === "admin:credentials"));
      assert.equal(
        outsider.live.events.some(([name]) => name === "admin:credentials"),
        false
      );
      for (const [, payload] of reader.live.events.filter(([name]) => name === "admin:credentials"))
        assert.deepEqual(payload, {});
      const concurrent = await Promise.all([
        writer.request(path + "/smtp_password", "PATCH", { value: secrets[1], version: smtp.version }),
        writer.request(path + "/smtp_password", "PATCH", { value: "racing-smtp-fixture", version: smtp.version })
      ]);
      assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 409]);
      assert.equal(
        (await writer.request(path + "/smtp_password", "PATCH", { value: secrets[1], version: smtp.version })).status,
        409
      );
      await services.config.setMany([
        { key: "smtp_password", value: secrets[1] },
        { key: "backup_s3_access_key", value: secrets[2] },
        { key: "backup_s3_secret_key", value: secrets[3] }
      ]);
      assert.equal(services.email.smtpSettings().password, secrets[1]);
      for (const [key, plaintext] of [
        ["smtp_password", secrets[1]],
        ["backup_s3_access_key", secrets[2]],
        ["backup_s3_secret_key", secrets[3]]
      ]) {
        const doc = await Config.findOne({ key }).lean();
        assert.match(doc.value, /^v1\./);
        assert.equal(secretCrypto.decrypt(doc.value), plaintext);
        const result = await admin.request("/api/admin/configs/" + key);
        assert.equal(result.payload.data.value, "");
        assert.equal(result.payload.data.hasValue, true);
      }
      assert.equal(
        (
          await admin.request("/api/admin/configs", "POST", {
            key: "backup_s3_access_key",
            value: "unsafe",
            public: true
          })
        ).status,
        409
      );
      const publicSecret = await admin.request("/api/admin/configs", "POST", {
        key: "smtp_fixture_password",
        value: "unsafe",
        public: true
      });
      assert.equal(publicSecret.status, 400);
      assert.equal(publicSecret.payload.messageKey, "config.sensitive_not_public");
      assert.equal(await Config.exists({ key: "smtp_fixture_password" }), null);
      const encrypted = await Config.findOne({ key: "smtp_password" }).lean();
      await services.config.set("smtp_password", encrypted.value);
      assert.equal(services.config.get("smtp_password"), secrets[1], "ciphertext is not double encrypted");
      process.env.TMPROXY_API_KEY = "environment-proxy-fixture";
      let proxy = await find(writer, "tmproxy_api_key");
      assert.equal(proxy.source, "environment");
      assert.equal(proxy.mask.includes("environment"), false);
      assert.equal(
        (await writer.request(path + "/tmproxy_api_key", "PATCH", { value: "proxy-fixture", version: proxy.version }))
          .status,
        200
      );
      proxy = await find(writer, "tmproxy_api_key");
      assert.equal(proxy.source, "config");
      assert.equal(services.config.get("tmproxy_api_key"), "proxy-fixture");
      let result = await writer.request(path + "/tmproxy_api_key/validate", "POST", { version: proxy.version });
      assert.equal(result.payload.data.status, "valid");
      assert.equal(result.payload.data.mode, "local");
      assert.equal((await find(writer, "tmproxy_api_key")).validation.status, "valid");
      const verified = await reader.request(path + "?scope=needsCheck&provider=TMProxy");
      assert.equal(verified.payload.data.total, 0);
      await services.config.set("tmproxy_api_key", "changed-proxy-fixture");
      assert.equal((await find(writer, "tmproxy_api_key")).validation.status, "stale");
      const stale = await reader.request(path + "?scope=needsCheck&provider=TMProxy&validation=stale");
      assert.equal(stale.payload.data.total, 1);
      assert.equal(stale.payload.data.summary.needsCheck, verified.payload.data.summary.needsCheck + 1);
      await services.config.set("security_cloudflare_api_token", secrets[4]);
      const cloudflare = await find(writer, "security_cloudflare_api_token");
      let providerUrl;
      global.fetch = async (url, options) => {
        if (String(url).startsWith("https://api.cloudflare.com/")) {
          providerUrl = url;
          assert.equal(options.headers.authorization, "Bearer " + secrets[4]);
          throw new Error(secrets[5]);
        }
        return originalFetch(url, options);
      };
      result = await writer.request(path + "/security_cloudflare_api_token/validate", "POST", {
        version: cloudflare.version
      });
      assert.equal(result.status, 200);
      assert.equal(result.payload.data.status, "invalid");
      assert.equal(providerUrl, "https://api.cloudflare.com/client/v4/user/tokens/verify");
      assert.equal(JSON.stringify(result).includes(secrets[5]), false);
      let started, release;
      const startedPromise = new Promise(resolve => {
        started = resolve;
      });
      const gate = new Promise(resolve => {
        release = resolve;
      });
      global.fetch = async (url, options) => {
        if (String(url).startsWith("https://api.cloudflare.com/")) {
          started();
          await gate;
          return new Response(JSON.stringify({ success: true, result: { status: "active" } }));
        }
        return originalFetch(url, options);
      };
      const validating = writer.request(path + "/security_cloudflare_api_token/validate", "POST", {
        version: cloudflare.version
      });
      await startedPromise;
      await services.config.set("security_cloudflare_api_token", "rotated-cloudflare-fixture");
      release();
      assert.equal((await validating).status, 409);
      assert.equal((await find(writer, "security_cloudflare_api_token")).validation.status, "stale");
      global.fetch = originalFetch;
      assert.equal(
        (
          await writer.request(path + "/security_cloudflare_api_token/validate", "POST", {
            version: cloudflare.version
          })
        ).status,
        409,
        "third validation attempt still reaches revision check"
      );
      assert.equal(
        (
          await writer.request(path + "/security_cloudflare_api_token/validate", "POST", {
            version: cloudflare.version
          })
        ).status,
        429,
        "validation limit is per account / credential"
      );
      services.email.verify = async () => true;
      smtp = await find(admin, "smtp_password");
      result = await admin.request(path + "/smtp_password/validate", "POST", { version: smtp.version });
      assert.equal(result.payload.data.status, "valid");
      assert.equal(result.payload.data.mode, "provider");
      await services.config.set("smtp_host", "changed.example.invalid");
      assert.equal((await find(admin, "smtp_password")).validation.status, "stale");
      const botToken = "123456:" + "fixture_".repeat(4);
      await services.config.set("telegram_bot_token", botToken);
      const telegram = await find(admin, "telegram_bot_token");
      global.fetch = async (url, options) =>
        String(url).startsWith("https://api.telegram.org/")
          ? new Response(JSON.stringify({ ok: true, result: { is_bot: true } }))
          : originalFetch(url, options);
      result = await admin.request(path + "/telegram_bot_token/validate", "POST", { version: telegram.version });
      assert.equal(result.payload.data.status, "valid");
      global.fetch = originalFetch;
      const before = await Config.findOne({ key: "smtp_password" }).lean();
      delete process.env.TOTP_ENCRYPTION_KEY;
      list = await reader.request(path);
      assert.equal(list.status, 200, "inventory does not decrypt secrets");
      assert.equal(list.payload.data.encryptionReady, false);
      assert.equal(
        list.payload.data.items.some(item => item.editable),
        false
      );
      const missingKey = await find(writer, "smtp_password");
      assert.equal(missingKey.canValidate, false);
      assert.equal(
        (
          await writer.request(path + "/smtp_password", "PATCH", {
            value: "rejected-fixture",
            version: missingKey.version
          })
        ).status,
        503
      );
      assert.equal((await Config.findOne({ key: "smtp_password" }).lean()).value, before.value);
      process.env.TOTP_ENCRYPTION_KEY = master;
      await Config.updateOne({ key: "smtp_password" }, { $set: { value: "v1.corrupt.payload.fixture" } });
      await services.config.refresh();
      assert.throws(
        () => services.email.smtpSettings(),
        error => error.status === 503 || error.statusCode === 503
      );
      smtp = await find(admin, "smtp_password");
      result = await admin.request(path + "/smtp_password/validate", "POST", { version: smtp.version });
      assert.equal(result.payload.data.status, "invalid");
      const outputs = [
        await reader.request(path),
        await reader.request(path + "?page=2"),
        await Audit.find({ resource: "credential" }).lean(),
        await CredentialCheck.find({}).select("+fingerprint").lean(),
        reader.live.events,
        outsider.live.events
      ];
      for (const plaintext of [...secrets, botToken, "proxy-fixture", protectedDoc.value])
        assert.equal(JSON.stringify(outputs).includes(plaintext), false, "no secret/ciphertext in outputs");
      assert.ok(await Audit.exists({ action: "credential.update" }));
      assert.ok(await Audit.exists({ action: "credential.protect" }));
      assert.ok(await Audit.exists({ action: "credential.validate" }));
    } finally {
      global.fetch = originalFetch;
      services.email.verify = originalVerify;
      process.env.TOTP_ENCRYPTION_KEY = master;
      if (envToken === undefined) delete process.env.TMPROXY_API_KEY;
      else process.env.TMPROXY_API_KEY = envToken;
      for (const socket of sockets) socket.ws.close();
      if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
