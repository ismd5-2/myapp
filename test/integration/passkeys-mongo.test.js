const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const User = require("../../models/User");
const Passkey = require("../../models/Passkey");
const Challenge = require("../../models/PasskeyChallenge");
const AuthSession = require("../../models/AuthSession");
const LoginApproval = require("../../models/LoginApproval");
const UserActivity = require("../../models/UserActivity");
const auth = require("../../services/auth");
const realtime = require("../../services/realtime");
const email = require("../../services/email");
const totp = require("../../services/totp");
const secrets = require("../../services/secretCrypto");
const limiter = require("../../middleware/rateLimit");
const { httpClient, socketClient, until } = require("../helpers/core-client");
const { authenticator } = require("../helpers/passkey-authenticator");
const uri = process.env.MONGO_URI || "";

test(
  "passkeys use real WebAuthn signatures and preserve core account/session policies",
  {
    skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async t => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_passkeys"));
    await mongoose.connection.dropDatabase();
    await Promise.all([Passkey.init(), Challenge.init(), LoginApproval.init()]);
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const originalUrl = process.env.APP_URL;
    const originalSend = email.send,
      originalSettings = email.smtpSettings;
    email.smtpSettings = () => ({ host: "smtp.test.invalid", from: "test@example.invalid" });
    const sent = [];
    email.send = async payload => {
      sent.push(payload);
      return {};
    };
    const server = createApp().listen(0, "127.0.0.1");
    realtime.init(server);
    const sockets = [];
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const origin = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = origin;
      const password = "passkey-test-password";
      const passwordHash = await bcrypt.hash(password, 8);
      const [user, other] = await User.create(
        ["owner", "other"].map(name => ({
          name,
          username: "passkey_" + name,
          email: name + "@example.invalid",
          passwordHash,
          settings: { loginAlerts: false }
        }))
      );
      const device = async person => {
        const session = await auth.createSession(person, { ip: "127.0.0.1", get: () => "" });
        const client = await httpClient(origin, session.token);
        const verified = await auth.verifySession(session.token);
        return { ...client, token: session.token, sessionId: verified.sessionId };
      };
      const owner = await device(user),
        outsider = await device(other);
      const key = authenticator();
      let passkey;
      const enroll = async (client = owner, authenticatorDevice = authenticator(), extra = {}) => {
        limiter.reset();
        const options = await client.request("/api/auth/passkeys/options", "POST", {
          name: "My device",
          currentPassword: password,
          ...extra
        });
        assert.equal(options.status, 200, JSON.stringify(options.payload));
        const body = {
          challengeId: options.payload.data.challengeId,
          response: authenticatorDevice.register(options.payload.data.options, origin)
        };
        return { options: options.payload.data, body, key: authenticatorDevice };
      };
      const assertion = async (client, authenticatorDevice = key, extra = {}) => {
        limiter.reset();
        const options = await client.request("/api/auth/login/passkey/options", "POST", {});
        assert.equal(options.status, 200, JSON.stringify(options.payload));
        return {
          challengeId: options.payload.data.challengeId,
          response: authenticatorDevice.assert(options.payload.data.options, origin, extra)
        };
      };

      await t.test(
        "enrollment requires reauthentication, hides key material and is scoped to the session",
        async () => {
          const bad = await owner.request("/api/auth/passkeys/options", "POST", {
            name: "Bad",
            currentPassword: "incorrect"
          });
          assert.equal(bad.status, 400);
          const guest = await httpClient(origin);
          assert.equal(
            (await guest.request("/api/auth/passkeys/options", "POST", { name: "Bad", currentPassword: password }))
              .status,
            401
          );
          const registration = await enroll(owner, key);
          const options = registration.options.options;
          assert.equal(options.authenticatorSelection.residentKey, "required");
          assert.equal(options.authenticatorSelection.userVerification, "required");
          assert.equal(Buffer.from(options.user.id, "base64url").length, 32);
          assert.notEqual(options.user.id, String(user._id));
          const sameUserOtherSession = await device(user);
          assert.equal(
            (await sameUserOtherSession.request("/api/auth/passkeys/verify", "POST", registration.body)).status,
            401
          );
          assert.equal((await outsider.request("/api/auth/passkeys/verify", "POST", registration.body)).status, 401);
          const added = await owner.request("/api/auth/passkeys/verify", "POST", registration.body);
          assert.equal(added.status, 201, JSON.stringify(added.payload));
          passkey = added.payload.data.passkey;
          const repeated = await owner.request("/api/auth/passkeys/verify", "POST", registration.body);
          assert.equal(repeated.status, 401);
          const listing = await owner.request("/api/auth/passkeys");
          assert.equal(listing.payload.data.items.length, 1);
          for (const hidden of ["publicKey", "credentialID", "counter", "slot", "userHandle"])
            assert.equal(listing.payload.data.items[0][hidden], undefined);
          assert.equal((await outsider.request("/api/auth/passkeys")).payload.data.items.length, 0);
          assert.equal(
            (await outsider.request("/api/auth/passkeys/" + passkey.id, "PATCH", { name: "Not mine" })).status,
            404
          );
          assert.equal((await owner.request("/api/auth/me")).payload.data.user.passkeyUserHandle, undefined);
          const asset = await fetch(origin + "/js/vendor/simplewebauthn.js");
          assert.equal(asset.status, 200);
          assert.match(await asset.text(), /SimpleWebAuthnBrowser/);
        }
      );

      await t.test("Passkey reauthentication refreshes only the requesting account session, once", async () => {
        limiter.reset();
        const path = "/api/auth/reauthenticate";
        const status = async client => (await client.request("/api/auth/reauth-status")).payload.data;
        const second = await device(user);
        const stale = new Date(0);
        await AuthSession.updateMany({ user: user._id }, { $set: { reauthenticatedAt: stale } });
        assert.equal((await status(owner)).passkey, true);
        assert.equal((await status(outsider)).passkey, false);
        assert.equal((await outsider.request(path + "/passkey/options", "POST", {})).status, 400);
        const login = await assertion(owner);
        assert.equal((await owner.request(path, "POST", { method: "passkey", ...login })).status, 401);
        const options = await owner.request(path + "/passkey/options", "POST", {});
        assert.equal(options.status, 200);
        const challenge = options.payload.data;
        assert.deepEqual(
          challenge.options.allowCredentials.map(item => item.id),
          [key.id]
        );
        assert.equal(challenge.options.userVerification, "required");
        const proof = {
          method: "passkey",
          challengeId: challenge.challengeId,
          response: key.assert(challenge.options, origin)
        };
        assert.equal((await owner.request("/api/auth/login/passkey/verify", "POST", proof)).status, 401);
        second.jar.csrf_token = owner.jar.csrf_token;
        assert.equal((await second.request(path, "POST", proof)).status, 401);
        assert.equal((await status(owner)).recent, false);
        const verified = await owner.request(path, "POST", proof);
        assert.equal(verified.status, 200);
        assert.equal(verified.payload.data.recent, true);
        assert.equal((await owner.request(path, "POST", proof)).status, 401);
        assert.equal((await status(owner)).recent, true);
        assert.equal((await status(second)).recent, false);
        const session = await AuthSession.findById(owner.sessionId);
        assert.equal(new Date(verified.payload.data.expiresAt).getTime(), session.reauthenticatedAt.getTime() + 300000);
        assert.ok(!session.adminActionAt && !session.adminDevice);
        assert.equal(owner.jar.auth_token, owner.token);
      });

      await t.test(
        "discoverable login issues an ordinary cookie session and consumes each challenge once",
        async () => {
          const guest = await httpClient(origin);
          const body = await assertion(guest);
          const results = await Promise.all(
            Array.from({ length: 4 }, () => guest.request("/api/auth/login/passkey/verify", "POST", body))
          );
          assert.equal(results.filter(result => result.status === 200).length, 1);
          assert.equal(results.filter(result => result.status === 401).length, 3);
          assert.ok(guest.jar.auth_token);
          assert.equal((await auth.verifySession(guest.jar.auth_token)).userId, String(user._id));
          assert.equal((await guest.request("/api/auth/me")).status, 200);
          assert.ok((await Passkey.findById(passkey.id)).lastUsedAt);
          assert.equal((await guest.request("/api/auth/login/passkey/verify", "POST", body)).status, 401);
          assert.equal((await guest.request("/api/auth/logout", "POST", {})).status, 200);
          assert.equal((await guest.request("/api/auth/me")).status, 401);
        }
      );

      await t.test(
        "bad signatures, origin/RP, UV, user handles, counters and cross-origin data are rejected",
        async () => {
          for (const change of [
            body => {
              body.response.response.signature = crypto.randomBytes(70).toString("base64url");
            },
            body => {
              body.response.response.userHandle = "another-user";
            },
            body => {
              body.response.rawId = "different";
            },
            body => {
              body.response.type = "password";
            }
          ]) {
            const guest = await httpClient(origin),
              body = await assertion(guest);
            change(body);
            assert.equal((await guest.request("/api/auth/login/passkey/verify", "POST", body)).status, 401);
            assert.equal(guest.jar.auth_token, undefined);
          }
          for (const extra of [
            { client: { origin: "https://evil.example" } },
            { rpID: "evil.example" },
            { flags: 0x01 },
            { flags: 0x04 },
            { flags: 0x1d },
            { count: 0 },
            { client: { challenge: "wrong" } },
            { client: { crossOrigin: true } }
          ]) {
            const guest = await httpClient(origin),
              body = await assertion(guest, key, extra);
            assert.equal(
              (await guest.request("/api/auth/login/passkey/verify", "POST", body)).status,
              401,
              JSON.stringify(extra)
            );
          }
        }
      );

      await t.test(
        "expiry, browser binding, CSRF, account restrictions and maintenance apply before session creation",
        async () => {
          const guest = await httpClient(origin),
            second = await httpClient(origin);
          const body = await assertion(guest);
          assert.equal((await second.request("/api/auth/login/passkey/verify", "POST", body)).status, 401);
          await Challenge.updateOne({ _id: body.challengeId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
          assert.equal((await guest.request("/api/auth/login/passkey/verify", "POST", body)).status, 401);
          const missingCsrf = await fetch(origin + "/api/auth/login/passkey/options", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}"
          });
          assert.equal(missingCsrf.status, 403);
          for (const [field, value, status] of [
            ["status", "banned", 403],
            ["active", false, 403],
            ["permissions.login", false, 403],
            ["accountControl.lockedUntil", new Date(Date.now() + 60000), 423]
          ]) {
            const body = await assertion(guest);
            const before = await AuthSession.countDocuments({ user: user._id });
            await User.updateOne({ _id: user._id }, { $set: { [field]: value } });
            assert.equal((await guest.request("/api/auth/login/passkey/verify", "POST", body)).status, status);
            assert.equal(await AuthSession.countDocuments({ user: user._id }), before);
            await User.updateOne(
              { _id: user._id },
              {
                $set: { [field]: field === "status" ? "active" : field === "accountControl.lockedUntil" ? null : true }
              }
            );
          }
          await User.updateOne({ _id: user._id }, { $set: { "emailVerification.required": true } });
          assert.equal(
            (await guest.request("/api/auth/login/passkey/verify", "POST", await assertion(guest))).status,
            200
          );
          assert.equal((await guest.request("/api/auth/passkeys")).status, 403, "unverified sessions remain confined");
          assert.equal((await guest.request("/api/auth/logout", "POST", {})).status, 200);
          await User.updateOne(
            { _id: user._id },
            { $set: { "emailVerification.required": false, "accountControl.forcePasswordChange": true } }
          );
          assert.equal(
            (await guest.request("/api/auth/login/passkey/verify", "POST", await assertion(guest))).status,
            200
          );
          assert.equal(
            (await guest.request("/api/auth/me")).payload.data.user.accountControl.forcePasswordChange,
            true
          );
          assert.equal((await guest.request("/api/auth/passkeys")).status, 403);
          await User.updateOne({ _id: user._id }, { $set: { "accountControl.forcePasswordChange": false } });
          const adminLane = await httpClient(origin);
          globalThis.configs = Object.freeze({ ...globalThis.configs, maintenance: true });
          adminLane.jar.maintenance_admin = "1";
          const pending = await assertion(adminLane);
          assert.equal((await adminLane.request("/api/auth/login/passkey/verify", "POST", pending)).status, 403);
          assert.equal(adminLane.jar.auth_token, undefined);
          globalThis.configs = Object.freeze({ ...globalThis.configs, maintenance: false });
        }
      );

      await t.test(
        "enrollment rejects non-verified authenticators, stale security state and duplicate credentials",
        async () => {
          const fresh = await device(user);
          for (const extra of [
            { flags: 0x41 },
            { rpID: "evil.example" },
            { client: { origin: "https://evil.example" } }
          ]) {
            const next = await enroll(fresh),
              response = next.key.register(next.options.options, origin, extra);
            assert.equal(
              (await fresh.request("/api/auth/passkeys/verify", "POST", { ...next.body, response })).status,
              401
            );
          }
          let next = await enroll(fresh);
          await User.updateOne(
            { _id: user._id },
            { $set: { passwordHash: await bcrypt.hash("temporary-password", 8) } }
          );
          assert.equal((await fresh.request("/api/auth/passkeys/verify", "POST", next.body)).status, 401);
          await User.updateOne({ _id: user._id }, { $set: { passwordHash } });
          next = await enroll(fresh, key);
          assert.equal((await fresh.request("/api/auth/passkeys/verify", "POST", next.body)).status, 409);
          assert.equal(await Passkey.countDocuments({ user: user._id }), 1);
        }
      );

      await t.test("concurrent enrollment cannot exceed the account's ten credential slots", async () => {
        const source = (
          await Passkey.findById(passkey.id).select("+credentialID +publicKey +counter +slot")
        ).toObject();
        const { _id, ...fields } = source;
        for (let slot = 1; slot < 9; slot++)
          await Passkey.create({ ...fields, slot, credentialID: crypto.randomBytes(32).toString("base64url") });
        try {
          const first = await device(user),
            second = await device(user);
          const one = await enroll(first),
            two = await enroll(second);
          const results = await Promise.all([
            first.request("/api/auth/passkeys/verify", "POST", one.body),
            second.request("/api/auth/passkeys/verify", "POST", two.body)
          ]);
          assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
          assert.equal(await Passkey.countDocuments({ user: user._id }), 10);
          assert.equal(
            (await first.request("/api/auth/passkeys/options", "POST", { name: "Too many", currentPassword: password }))
              .status,
            409
          );
        } finally {
          await Passkey.deleteMany({ user: user._id, _id: { $ne: passkey.id } });
        }
      });

      await t.test("synced passkeys accept zero counters and obey single-session policy", async () => {
        const person = await User.create({
          name: "Synced",
          username: "passkey_synced",
          email: "synced@example.invalid",
          passwordHash,
          settings: { loginAlerts: false }
        });
        const manage = await device(person);
        const synced = authenticator();
        const registration = await enroll(manage, synced);
        const response = synced.register(registration.options.options, origin, { flags: 0x5d });
        const added = await manage.request("/api/auth/passkeys/verify", "POST", { ...registration.body, response });
        assert.equal(added.status, 201);
        assert.equal(added.payload.data.passkey.deviceType, "multiDevice");
        assert.equal(added.payload.data.passkey.backedUp, true);
        globalThis.configs = Object.freeze({ ...globalThis.configs, single_login_session: true });
        try {
          const first = await httpClient(origin),
            second = await httpClient(origin);
          const one = await assertion(first, synced, { flags: 0x1d, count: 0 });
          assert.equal((await first.request("/api/auth/login/passkey/verify", "POST", one)).status, 200);
          const two = await assertion(second, synced, { flags: 0x0d, count: 0 });
          assert.equal((await second.request("/api/auth/login/passkey/verify", "POST", two)).status, 200);
          assert.equal((await first.request("/api/auth/me")).status, 401);
          assert.equal((await second.request("/api/auth/me")).status, 200);
          assert.equal((await Passkey.findById(added.payload.data.passkey.id)).backedUp, false);
        } finally {
          globalThis.configs = Object.freeze({ ...globalThis.configs, single_login_session: false });
        }
      });

      await t.test(
        "2FA and approval remain required, with browser binding and deleted-key continuation checks",
        async () => {
          const secret = totp.generateSecret();
          await User.updateOne(
            { _id: user._id },
            {
              $set: {
                "settings.f2a.active": true,
                "settings.f2a.secret": secrets.encrypt(secret),
                "settings.f2a.lastUsedCounter": 0,
                "settings.loginApproval": true
              }
            }
          );
          const guest = await httpClient(origin),
            second = await httpClient(origin);
          let login = await guest.request("/api/auth/login/passkey/verify", "POST", await assertion(guest));
          assert.equal(login.payload.data.requiresTwoFactor, true);
          assert.equal(guest.jar.auth_token, undefined);
          const challenge = login.payload.data.challenge;
          assert.equal(
            (await second.request("/api/auth/login/2fa", "POST", { challenge, code: totp.totpAt(secret, Date.now()) }))
              .status,
            401
          );
          assert.equal(
            (await guest.request("/api/auth/login/2fa", "POST", { challenge, code: "bad-code" })).status,
            401
          );
          login = await guest.request("/api/auth/login/2fa", "POST", {
            challenge,
            code: totp.totpAt(secret, Date.now())
          });
          assert.equal(login.payload.data.requiresLoginApproval, true, JSON.stringify(login.payload));
          assert.equal(guest.jar.auth_token, undefined);
          const approvalChallenge = login.payload.data.challenge;
          const approval = await LoginApproval.findOne({ user: user._id, state: "pending" });
          assert.equal(String(approval.passkey), passkey.id);
          await LoginApproval.updateOne({ _id: approval._id }, { $set: { state: "approved" } });
          assert.equal(
            (await second.request("/api/auth/login/approval", "POST", { challenge: approvalChallenge })).status,
            401
          );
          const completed = await guest.request("/api/auth/login/approval", "POST", { challenge: approvalChallenge });
          assert.equal(completed.status, 200, JSON.stringify(completed.payload));
          assert.ok(guest.jar.auth_token);
          const manage = await device(user);
          limiter.reset();
          assert.equal(
            (await manage.request("/api/auth/passkeys/options", "POST", { name: "Second", currentPassword: password }))
              .status,
            400
          );
          assert.equal(
            (await manage.request("/api/auth/passkeys/" + passkey.id, "DELETE", { currentPassword: password })).status,
            400
          );
          const recovery = value => crypto.createHash("sha256").update(value).digest("hex");
          await User.updateOne(
            { _id: user._id },
            {
              $set: { "settings.f2a.recoveryCodeHashes": ["B", "C", "D", "E"].map(value => recovery(value.repeat(24))) }
            }
          );
          const pending2fa = await httpClient(origin);
          const firstFactor = await pending2fa.request(
            "/api/auth/login/passkey/verify",
            "POST",
            await assertion(pending2fa)
          );
          const stored = (
            await Passkey.findById(passkey.id).select("+credentialID +publicKey +counter +slot")
          ).toObject();
          await Passkey.deleteOne({ _id: passkey.id });
          assert.equal(
            (
              await pending2fa.request("/api/auth/login/2fa", "POST", {
                challenge: firstFactor.payload.data.challenge,
                code: "B".repeat(24)
              })
            ).status,
            401
          );
          const unused = await User.findById(user._id).select("+settings.f2a.recoveryCodeHashes");
          assert.ok(unused.settings.f2a.recoveryCodeHashes.includes(recovery("B".repeat(24))));
          await Passkey.create(stored);
          const extra = await enroll(manage, authenticator(), { code: "C".repeat(24) });
          const added = await manage.request("/api/auth/passkeys/verify", "POST", extra.body);
          assert.equal(added.status, 201);
          assert.equal(
            (
              await manage.request("/api/auth/passkeys/" + added.payload.data.passkey.id, "DELETE", {
                currentPassword: password,
                code: "D".repeat(24)
              })
            ).status,
            200
          );
          const claims = await Promise.allSettled(
            Array.from({ length: 3 }, () =>
              auth.reauthenticate(user._id, { currentPassword: password, code: "E".repeat(24) })
            )
          );
          assert.equal(
            claims.filter(result => result.status === "fulfilled").length,
            1,
            "one recovery code authorizes only one concurrent action"
          );
          await User.updateOne({ _id: user._id }, { $set: { "settings.f2a.active": false } });
          const waiting = await httpClient(origin);
          login = await waiting.request("/api/auth/login/passkey/verify", "POST", await assertion(waiting));
          assert.equal(login.payload.data.requiresLoginApproval, true);
          const pending = await LoginApproval.findOne({ user: user._id, state: "pending" });
          await Passkey.deleteOne({ _id: passkey.id });
          await LoginApproval.updateOne({ _id: pending._id }, { $set: { state: "approved" } });
          assert.equal(
            (await waiting.request("/api/auth/login/approval", "POST", { challenge: login.payload.data.challenge }))
              .status,
            401
          );
          await User.updateOne({ _id: user._id }, { $set: { "settings.loginApproval": false } });
          assert.ok(sent.length >= 2);
        }
      );

      await t.test(
        "rename/remove refresh only the owner, revoke other sessions and invalidate the removed key",
        async () => {
          const manage = await device(user);
          const next = await enroll(manage, key);
          const added = await manage.request("/api/auth/passkeys/verify", "POST", next.body);
          assert.equal(added.status, 201);
          const id = added.payload.data.passkey.id;
          const live = await socketClient(origin, manage.token, realtime);
          sockets.push(live);
          const outsiderLive = await socketClient(origin, outsider.token, realtime);
          sockets.push(outsiderLive);
          const previous = await device(user);
          limiter.reset();
          assert.equal(
            (await manage.request("/api/auth/passkeys/" + id, "PATCH", { name: "Renamed device" })).status,
            200
          );
          await until(() => live.events.some(([name]) => name === "account:passkeys"));
          assert.equal(
            outsiderLive.events.some(([name]) => name === "account:passkeys"),
            false
          );
          assert.equal(
            (await manage.request("/api/auth/passkeys/" + id, "DELETE", { currentPassword: "bad" })).status,
            400
          );
          assert.equal(
            (await outsider.request("/api/auth/passkeys/" + id, "DELETE", { currentPassword: password })).status,
            404
          );
          assert.equal(
            (await manage.request("/api/auth/passkeys/" + id, "DELETE", { currentPassword: password })).status,
            200
          );
          assert.equal((await manage.request("/api/auth/me")).status, 200);
          assert.equal((await previous.request("/api/auth/me")).status, 401);
          const guest = await httpClient(origin);
          assert.equal(
            (await guest.request("/api/auth/login/passkey/verify", "POST", await assertion(guest))).status,
            401
          );
          const events = await UserActivity.find({ user: user._id }).lean();
          for (const type of ["passkey_added", "passkey_renamed", "passkey_removed"])
            assert.ok(events.some(item => item.type === type));
          assert.equal(JSON.stringify(events).includes(password), false);
        }
      );

      await t.test("passkey options have a per-IP rate limit without revealing account existence", async () => {
        limiter.reset();
        const guest = await httpClient(origin);
        for (let i = 0; i < 30; i++)
          assert.equal((await guest.request("/api/auth/login/passkey/options", "POST", {})).status, 200);
        assert.equal((await guest.request("/api/auth/login/passkey/options", "POST", {})).status, 429);
      });
    } finally {
      if (originalUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = originalUrl;
      email.send = originalSend;
      email.smtpSettings = originalSettings;
      for (const live of sockets) live.ws.close();
      await new Promise(resolve => realtime.io.close(resolve));
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
