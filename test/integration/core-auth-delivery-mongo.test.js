const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const webpush = require("web-push");
const createApp = require("../../app");
const User = require("../../models/User");
const AuthToken = require("../../models/AuthToken");
const AuthSession = require("../../models/AuthSession");
const Subscription = require("../../models/PushSubscription");
const auth = require("../../services/auth");
const push = require("../../services/push");
const email = require("../../services/email");
const realtime = require("../../services/realtime");
const limiter = require("../../middleware/rateLimit");
const { until, httpClient, socketClient } = require("../helpers/core-client");
const uri = process.env.MONGO_URI || "";
const hash = value => crypto.createHash("sha256").update(value).digest("hex");

test(
  "single-use tokens, authenticated verification resend and push respect core session policy",
  {
    skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_core_auth_delivery"));
    await mongoose.connection.dropDatabase();
    await AuthToken.init();
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false,
      site_url: "https://example.invalid"
    });
    const originalSend = email.send;
    const originalSettings = email.smtpSettings;
    const originalPush = webpush.sendNotification;
    const sent = [];
    const delivered = [];
    email.smtpSettings = () => ({ host: "smtp.test.invalid", from: "test@example.invalid" });
    email.send = async payload => {
      sent.push(payload);
      return {};
    };
    webpush.sendNotification = async subscription => {
      delivered.push(subscription.endpoint);
      return {};
    };
    const server = createApp().listen(0, "127.0.0.1");
    realtime.init(server);
    const sockets = [];
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const password = "core-delivery-password";
      const user = await User.create({
        name: "Core",
        username: "core_delivery",
        email: "delivery@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        settings: { loginAlerts: false }
      });
      const sessions = await Promise.all([
        auth.createSession(user, { ip: "127.0.0.1", get: () => "A" }),
        auth.createSession(user, { ip: "127.0.0.1", get: () => "B" })
      ]);
      for (const session of sessions) {
        const verified = await auth.verifySession(session.token);
        sockets.push(await socketClient(base, session.token, realtime));
      }
      const raw = crypto.randomBytes(32).toString("hex");
      await AuthToken.create({
        user: user._id,
        type: "password_reset",
        tokenHash: hash(raw),
        expiresAt: new Date(Date.now() + 60_000)
      });
      const resets = await Promise.all(
        Array.from({ length: 4 }, (_, i) => auth.resetPassword(raw, "R3set!Voyage-Azure-" + i))
      );
      assert.equal(resets.filter(Boolean).length, 1, "one request wins the MongoDB token claim");
      assert.equal(await auth.resetPassword(raw, "cannot-reuse-password"), false);
      for (const live of sockets)
        assert.equal(
          live.socket.data.sessionInvalid,
          true,
          "reset password invalidates sockets as well as DB sessions"
        );
      assert.equal(await AuthSession.countDocuments({ user: user._id, revokedAt: null }), 0);
      const expired = crypto.randomBytes(32).toString("hex");
      await AuthToken.create({
        user: user._id,
        type: "password_reset",
        tokenHash: hash(expired),
        expiresAt: new Date(Date.now() - 1000)
      });
      assert.equal(await auth.resetPassword(expired, "expired-token-password"), false);

      await User.updateOne(
        { _id: user._id },
        { $set: { "emailVerification.required": true, "emailVerification.verified": false } }
      );
      const old = crypto.randomBytes(32).toString("hex");
      await AuthToken.create({
        user: user._id,
        type: "email_verify",
        tokenHash: hash(old),
        expiresAt: new Date(Date.now() + 60_000)
      });
      const guest = await httpClient(base);
      limiter.reset();
      assert.equal(
        (await guest.request("/api/auth/email/verification/send", "POST", { identifier: user.email })).status,
        401
      );
      await User.updateOne({ _id: user._id }, { $set: { passwordHash: await bcrypt.hash(password, 8) } });
      const login = await guest.request("/api/auth/login", "POST", { username: user.email, password });
      assert.equal(login.status, 200);
      assert.equal(login.payload.data.redirect, "/auth/verify-email");
      const pending = { token: guest.jar.auth_token };
      await assert.rejects(
        auth.verifySession(pending.token),
        error => error.message === "auth.email_verification_required"
      );
      const signedIn = await httpClient(base, pending.token);
      assert.equal((await signedIn.request("/profile")).status, 302);
      assert.equal((await signedIn.request("/api/auth/keys")).status, 403);
      const notice = await signedIn.request("/auth/verify-email");
      assert.equal(notice.status, 200);
      assert.match(notice.payload, /data-resend-verification/);
      const resend = identifier => signedIn.request("/api/auth/email/verification/send", "POST", { identifier });
      const known = await resend("someone-else@example.invalid");
      assert.equal(known.status, 200);
      await until(() => sent.length === 1);
      assert.equal(sent[0].to, user.email, "resend is bound to the signed-in account");
      assert.equal(await auth.verifyEmail(old), false, "resend invalidates the old link");
      await resend(user.username);
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(sent.length, 1, "atomic account cooldown applies");
      const token = /verify-email\?token=([a-f0-9]{64})/.exec(sent[0].html || sent[0].text)?.[1];
      assert.ok(token);
      assert.equal(await auth.verifyEmail(token), true);
      assert.equal(await auth.verifyEmail(token), false);
      assert.doesNotMatch((await signedIn.request("/auth/verify-email")).payload, /data-resend-verification/);
      assert.equal((await signedIn.request("/api/system/csrf-token")).status, 200);
      limiter.reset();
      assert.deepEqual((await resend(user.email)).payload, known.payload, "verified account gets the same reply");
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(sent.length, 1);
      const smtpFailureUser = await User.create({
        name: "SMTP",
        username: "smtp_failure",
        email: "smtp@example.invalid",
        passwordHash: "unused"
      });
      const smtpSession = await auth.createSession(smtpFailureUser, { ip: "127.0.0.1", get: () => "SMTP" });
      const smtpClient = await httpClient(base, smtpSession.token);
      let failedDelivery = false;
      email.send = async () => {
        failedDelivery = true;
        throw new Error("SMTP unavailable");
      };
      assert.deepEqual(
        (await smtpClient.request("/api/auth/email/verification/send", "POST", {})).payload,
        known.payload,
        "SMTP failure does not expose account existence"
      );
      await until(() => failedDelivery);
      email.send = async payload => {
        sent.push(payload);
        return {};
      };

      const fresh = [];
      for (const name of ["First", "Second"]) {
        const session = await auth.createSession(user, { ip: "127.0.0.1", get: () => name });
        const verified = await auth.verifySession(session.token);
        const key = crypto.createECDH("prime256v1");
        key.generateKeys();
        await push.subscribe(
          user._id,
          verified.sessionId,
          {
            endpoint: "https://fcm.googleapis.com/fcm/send/" + name,
            keys: {
              p256dh: key.getPublicKey().toString("base64url"),
              auth: crypto.randomBytes(16).toString("base64url")
            }
          },
          "vi"
        );
        fresh.push(verified.sessionId);
      }
      await push.deliver(user._id);
      assert.equal(delivered.length, 2, "both valid devices receive push in multiple-session mode");
      assert.equal(await Subscription.countDocuments({ user: user._id }), 2);
      await AuthSession.updateOne({ _id: fresh[0] }, { $set: { revokedAt: new Date() } });
      delivered.length = 0;
      await push.deliver(user._id);
      assert.deepEqual(delivered, ["https://fcm.googleapis.com/fcm/send/Second"]);
      assert.equal(await Subscription.countDocuments({ user: user._id }), 1);
      // Legacy valid subscriptions are still filtered by the latest-session pointer in single mode.
      await AuthSession.updateOne({ _id: fresh[0] }, { $set: { revokedAt: null } });
      await Subscription.create({
        user: user._id,
        session: fresh[0],
        endpoint: "https://fcm.googleapis.com/fcm/send/Legacy",
        keys: { p256dh: "unused", auth: "unused" },
        expiresAt: new Date(Date.now() + 60_000)
      });
      globalThis.configs = Object.freeze({ ...globalThis.configs, single_login_session: true });
      delivered.length = 0;
      await push.deliver(user._id);
      assert.deepEqual(delivered, ["https://fcm.googleapis.com/fcm/send/Second"]);
      assert.equal(await Subscription.countDocuments({ user: user._id }), 1);
    } finally {
      email.send = originalSend;
      email.smtpSettings = originalSettings;
      webpush.sendNotification = originalPush;
      for (const live of sockets) live.ws.close();
      realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
