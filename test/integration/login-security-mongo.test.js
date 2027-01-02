const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const User = require("../../models/User");
const AuthSession = require("../../models/AuthSession");
const LoginApproval = require("../../models/LoginApproval");
const Notification = require("../../models/Notification");
const notifications = require("../../services/notification");
const auth = require("../../services/auth");
const security = require("../../services/loginSecurity");
const email = require("../../services/email");
const totp = require("../../services/totp");
const secretCrypto = require("../../services/secretCrypto");
const config = require("../../services/config");

const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri);
test("login location resolves IPv4 and mapped addresses but omits private and proxy IPs", async () => {
  const { location } = require("../../services/loginApprovalInfo");
  for (const ip of ["invalid", "127.0.0.1", "::ffff:192.168.0.1", "fc00::1", "104.16.1.1", "2606:4700::1"]) {
    assert.equal(await location(ip), "");
  }
  const [v4, mapped] = await Promise.all([location("8.8.8.8", "en"), location("::ffff:8.8.8.8", "en")]);
  assert.match(v4, /United States$/);
  assert.equal(mapped, v4);
});

test(
  "login approval, email fallback, 2FA, isolation and bounded device history",
  {
    skip: !isolated && "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_login_security"));
    await mongoose.connection.dropDatabase();
    await LoginApproval.init();
    globalThis.configs = Object.freeze({ setup_completed: true, analytics_enabled: false });
    const originalSend = email.send;
    const originalSettings = email.smtpSettings;
    const sent = [];
    email.smtpSettings = () => ({ host: "smtp.test.invalid", from: "test@example.invalid" });
    email.send = async payload => {
      sent.push(payload);
      return {};
    };
    const server = createApp().listen(0, "127.0.0.1");
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const password = "test-login-security-password";
      const user = await User.create({
        name: "Security user",
        username: "security_user",
        email: "security@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        settings: { loginAlerts: false }
      });
      const other = await User.create({
        name: "Other",
        username: "security_other",
        email: "other@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        settings: { loginAlerts: false }
      });
      async function client(agent) {
        const jar = {};
        const request = async (path, body, method = body ? "POST" : "GET") => {
          const response = await fetch(base + "/api/auth" + path, {
            method,
            headers: {
              "content-type": "application/json",
              "user-agent": agent,
              "x-csrf-token": jar.csrf_token || "",
              cookie: Object.entries(jar)
                .map(([k, v]) => k + "=" + v)
                .join("; ")
            },
            body: body ? JSON.stringify(body) : undefined
          });
          for (const cookie of response.headers.getSetCookie()) {
            const pair = cookie.split(";")[0],
              index = pair.indexOf("=");
            jar[pair.slice(0, index)] = pair.slice(index + 1);
          }
          return { status: response.status, data: (await response.json()).data, response };
        };
        const csrf = await fetch(base + "/api/system/csrf-token");
        jar.csrf_token = (await csrf.json()).data.csrfToken;
        return { request, jar };
      }
      const old = await client("Chrome old device");
      const nextUA =
        "Mozilla/5.0 (Linux; Android 16; SM-A576B) AppleWebKit/537.36 Chrome/159.0.0.0 Mobile Safari/537.36";
      const next = await client(nextUA);
      const outsider = await client("Other device");
      assert.equal((await old.request("/login", { identifier: user.username, password })).status, 200);
      await outsider.request("/login", { identifier: other.username, password });
      assert.equal(
        (
          await old.request(
            "/login-security",
            { loginAlerts: false, loginApproval: true, currentPassword: "incorrect" },
            "PATCH"
          )
        ).status,
        400
      );
      assert.equal(
        (
          await old.request(
            "/login-security",
            { loginAlerts: false, loginApproval: true, currentPassword: password },
            "PATCH"
          )
        ).status,
        200
      );
      let login = await next.request("/login", { identifier: user.username, password });
      assert.equal(login.data.requiresLoginApproval, true);
      assert.ok(!next.jar.auth_token, "pending login never gets an auth cookie");
      assert.equal((await old.request("/me")).status, 200, "old session survives pending approval");
      let pending = (await old.request("/login-security")).data.pending[0];
      assert.ok(pending);
      assert.equal(pending.deviceLabel, "Samsung Galaxy A57 · Android 16 · Chrome 159");
      const watchReq = { ip: pending.ip, get: () => nextUA };
      const state = await security.watchApproval(login.data.challenge, watchReq);
      assert.equal(state.state, "pending");
      assert.equal(state.id, String(pending._id));
      assert.equal(state.codeHash, undefined);
      await assert.rejects(
        security.watchApproval(login.data.challenge, { ip: "192.0.2.10", get: watchReq.get }),
        /login_security.invalid/
      );
      await assert.rejects(
        security.watchApproval(login.data.challenge, { ip: watchReq.ip, get: () => "Different device" }),
        /login_security.invalid/
      );
      await assert.rejects(security.watchApproval("invalid", watchReq), /login_security.invalid/);
      assert.equal(pending.codeHash, undefined);
      const notices = await notifications.inbox(user._id, "vi");
      const notice = notices.items.find(item => item.data.approvalId === String(pending._id));
      assert.ok(notice);
      assert.equal(notice.message, "Bạn có một yêu cầu đăng nhập cần được phê duyệt");
      assert.equal(notice.data.url, "/login-approvals/" + pending._id);
      assert.equal(notice.data.approvalState, "pending");
      const details = await security.approvalDetails(user._id, pending._id);
      assert.equal(details.userAgent, nextUA);
      assert.equal(details.challengeHash, undefined);
      assert.equal(details.codeHash, undefined);
      assert.equal(details.credentialHash, undefined);
      await assert.rejects(security.approvalDetails(other._id, pending._id), /notifications.not_found/);
      const cookie = jar =>
        Object.entries(jar)
          .map(([k, v]) => k + "=" + v)
          .join("; ");
      const detailPage = await fetch(base + "/login-approvals/" + pending._id, {
        headers: { cookie: cookie(old.jar) }
      });
      assert.equal(detailPage.status, 200);
      const markup = await detailPage.text();
      assert.doesNotMatch(markup, /Mozilla\/5/);
      assert.match(markup, /data-approval-device>Samsung Galaxy A57 · Android 16 · Chrome 159</);
      assert.match(markup, /data-approval-location/);
      const locationPath = "/login-approvals/" + pending._id + "/location";
      const location = await old.request(locationPath + "?ip=8.8.8.8");
      assert.equal(location.status, 200);
      assert.match(location.response.headers.get("cache-control"), /no-store/);
      assert.deepEqual(location.data, { location: "" }, "only the original loopback address is used");
      assert.equal((await outsider.request(locationPath)).status, 404);
      assert.equal((await fetch(base + "/api/auth" + locationPath)).status, 401);
      const foreignPage = await fetch(base + "/login-approvals/" + pending._id, {
        headers: { cookie: cookie(outsider.jar) }
      });
      assert.equal(foreignPage.status, 404);
      assert.equal(
        (await outsider.request("/login-approvals/" + pending._id + "/decision", { approve: true })).status,
        409
      );
      assert.equal(
        (await old.request("/login-approvals/" + pending._id + "/decision", { approve: false })).status,
        200
      );
      const decidedNotice = (await notifications.inbox(user._id, "vi")).items.find(
        item => item.id.toString() === notice.id.toString()
      );
      assert.equal(decidedNotice.data.approvalState, "rejected");
      assert.equal(decidedNotice.read, true);
      assert.equal((await next.request("/login/approval", { challenge: login.data.challenge })).status, 401);
      assert.equal((await old.request("/me")).status, 200);
      login = await next.request("/login", { identifier: user.username, password });
      pending = (await old.request("/login-security")).data.pending[0];
      await old.request("/login-approvals/" + pending._id + "/decision", { approve: true });
      assert.equal(
        (await outsider.request("/login/approval", { challenge: login.data.challenge })).status,
        401,
        "challenge is bound to initiating user agent/IP"
      );
      assert.equal((await next.request("/login/approval", { challenge: login.data.challenge })).status, 200);
      assert.ok(next.jar.auth_token);
      assert.equal((await old.request("/me")).status, 401, "approved replacement invalidates old session");
      assert.equal(
        (await next.request("/login/approval", { challenge: login.data.challenge })).status,
        401,
        "cannot replay"
      );
      const another = await client("Safari iPhone");
      login = await another.request("/login", { identifier: user.username, password });
      const code = sent.at(-1).text.match(/Mã phê duyệt đăng nhập: (\d{6})/)[1];
      assert.equal(
        (await another.request("/login/approval", { challenge: login.data.challenge, code })).status,
        200,
        "email fallback works without approving from old session"
      );
      // Service-level edge cases use fresh requests without consuming account login quota.
      const req = { ip: "127.0.0.1", get: () => "test agent" };
      let fresh = await User.findById(user._id);
      let approval = await security.begin(fresh, req);
      await LoginApproval.updateMany({ user: user._id, state: "pending" }, { $set: { expiresAt: new Date(0) } });
      await assert.rejects(security.finish(approval.challenge, undefined, req), /login_security.invalid/);
      const expiredNotices = await notifications.inbox(user._id, "vi");
      assert.ok(expiredNotices.items.some(item => item.data.approvalState === "expired"));
      approval = await security.begin(fresh, req);
      const validCode = sent.at(-1).text.match(/Mã phê duyệt đăng nhập: (\d{6})/)[1];
      const wrongCode = validCode === "111111" ? "222222" : "111111";
      for (let i = 0; i < 5; i++)
        await assert.rejects(security.finish(approval.challenge, wrongCode, req), /code_invalid/);
      await assert.rejects(security.finish(approval.challenge, validCode, req), /login_security.invalid/);
      approval = await security.begin(fresh, req);
      const raceCode = sent.at(-1).text.match(/Mã phê duyệt đăng nhập: (\d{6})/)[1];
      const race = await Promise.allSettled([
        security.finish(approval.challenge, raceCode, req),
        security.finish(approval.challenge, raceCode, req)
      ]);
      assert.equal(
        race.filter(result => result.status === "fulfilled").length,
        1,
        "concurrent submissions can only consume an approval once"
      );
      const successfulSender = email.send;
      email.send = async () => {
        throw new Error("SMTP delivery failed");
      };
      await assert.rejects(security.begin(fresh, req), /SMTP delivery failed/);
      email.send = successfulSender;
      assert.equal(await LoginApproval.countDocuments({ user: user._id, state: "pending" }), 0);
      approval = await security.begin(fresh, req);
      const beforePassword = sent.at(-1).text.match(/Mã phê duyệt đăng nhập: (\d{6})/)[1];
      await User.updateOne({ _id: user._id }, { $set: { passwordHash: await bcrypt.hash(password, 8) } });
      await assert.rejects(security.finish(approval.challenge, beforePassword, req), /login_security.invalid/);
      // 2FA still precedes approval and does not issue a session on its own.
      const secret = totp.generateSecret();
      await User.updateOne(
        { _id: user._id },
        {
          $set: {
            "settings.f2a.active": true,
            "settings.f2a.secret": secretCrypto.encrypt(secret)
          }
        }
      );
      const two = await client("Firefox Windows 2FA");
      login = await two.request("/login", { identifier: user.username, password });
      assert.equal(login.data.requiresTwoFactor, true);
      const verified = await two.request("/login/2fa", {
        challenge: login.data.challenge,
        code: totp.totpAt(secret, Date.now())
      });
      assert.equal(verified.data.requiresLoginApproval, true);
      assert.ok(!two.jar.auth_token);
      // New login notifications contain no code/challenge, even with approval enabled.
      fresh = await User.findById(user._id);
      fresh.settings.loginAlerts = true;
      await security.loginAlert(fresh, req);
      const warning = await Notification.findOne({ user: user._id, title: "Đăng nhập mới vào tài khoản" });
      assert.ok(warning);
      assert.equal(warning.data.url, "/profile?tab=security#login-security");
      await config.set(
        "email_template_login_approval",
        {
          subject: "Custom approval {{appName}}",
          body: "Mã phê duyệt đăng nhập: {{code}} · {{ip}} · {{userAgent}} · {{expiry}}"
        },
        "object"
      );
      await security.begin(fresh, req);
      assert.match(sent.at(-1).subject, /Custom approval/);
      assert.match(sent.at(-1).text, /127.0.0.1 · test agent · 10 phút/);
      assert.equal(sent.at(-1).sensitive, true);
      assert.ok(sent.at(-1).html);
      await config.set(
        "email_template_login_alert",
        { subject: "Custom login {{name}}", body: "{{ip}} · {{userAgent}} · {{link}}" },
        "object"
      );
      await security.loginAlert(fresh, req);
      assert.match(sent.at(-1).subject, /Custom login Security user/);
      assert.match(sent.at(-1).text, /127.0.0.1 · test agent/);
      assert.equal(sent.at(-1).sensitive, false);
      // Exactly five successful login records survive session TTL cleanup.
      fresh.settings.loginAlerts = false;
      for (let i = 0; i < 7; i++) await auth.createSession(fresh, { ip: "127.0.0.1", get: () => "Device " + i });
      const stored = await User.findById(user._id).select("+loginHistory +activeSessionId");
      assert.equal(stored.loginHistory.length, 5);
      assert.equal(stored.loginHistory[0].userAgent, "Device 2");
      assert.equal(stored.loginHistory[4].userAgent, "Device 6");
      assert.equal(stored.toJSON().loginHistory, undefined);
      await AuthSession.deleteMany({ user: user._id });
      const overview = await security.overview(user._id, stored.activeSessionId);
      assert.equal(overview.items.length, 5);
      assert.equal(overview.items[0].userAgent, "Device 6");
      assert.ok(overview.items.every(item => !item.active));
      assert.equal((await security.overview(other._id, null)).items.length, 1);
    } finally {
      email.send = originalSend;
      email.smtpSettings = originalSettings;
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
