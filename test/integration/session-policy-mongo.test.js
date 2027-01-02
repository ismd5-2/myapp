const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const User = require("../../models/User");
const auth = require("../../services/auth");
const security = require("../../services/loginSecurity");
const site = require("../../services/siteSettings");
const realtime = require("../../services/realtime");
const uri = process.env.MONGO_URI || "";
test(
  "admin session switch, multiple sessions, owner revocation and no resurrection",
  {
    skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_session_policy"));
    await mongoose.connection.dropDatabase();
    globalThis.configs = Object.freeze({ setup_completed: true });
    const server = createApp().listen(0, "127.0.0.1");
    realtime.init(server);
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const password = "test-session-password";
      const admin = await User.create({
        name: "Admin",
        username: "session_admin",
        email: "admin@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        role: "admin",
        settings: { loginAlerts: false }
      });
      const user = await User.create({
        name: "User",
        username: "session_user",
        email: "user@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        settings: { loginAlerts: false }
      });
      const outsider = await User.create({
        name: "Other",
        email: "other@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        settings: { loginAlerts: false }
      });
      async function client(name, account = user) {
        const jar = {};
        const csrf = await fetch(base + "/api/system/csrf-token");
        jar.csrf_token = (await csrf.json()).data.csrfToken;
        const request = async (path, method = "GET", body) => {
          const response = await fetch(base + path, {
            method,
            headers: {
              "content-type": "application/json",
              "user-agent": name,
              "x-csrf-token": jar.csrf_token,
              cookie: Object.entries(jar)
                .map(([k, v]) => k + "=" + v)
                .join("; ")
            },
            body: body ? JSON.stringify(body) : undefined
          });
          for (const c of response.headers.getSetCookie()) {
            const pair = c.split(";")[0],
              i = pair.indexOf("=");
            jar[pair.slice(0, i)] = pair.slice(i + 1);
          }
          return { status: response.status, data: (await response.json()).data, headers: response.headers };
        };
        const login = await request("/api/auth/login", "POST", { identifier: account.email, password });
        assert.equal(login.status, 200);
        if (account.role === "admin")
          assert.equal(
            (await request("/api/auth/admin-access/password", "POST", { currentPassword: password })).status,
            200
          );
        return { request, jar };
      }
      const a = await client("Admin", admin),
        old = await client("Old");
      const defaults = await a.request("/api/admin/site-settings");
      assert.equal(defaults.data.singleLoginSession, true);
      assert.equal((await old.request("/api/admin/site-settings", "PUT", { singleLoginSession: false })).status, 403);
      assert.equal((await a.request("/api/admin/site-settings", "PUT", { singleLoginSession: "false" })).status, 400);
      assert.equal((await a.request("/api/admin/site-settings", "PUT", { singleLoginSession: false })).status, 200);
      const next = await client("Next");
      assert.equal((await old.request("/api/auth/me")).status, 200);
      assert.equal((await next.request("/api/auth/me")).status, 200);
      async function socketClient(client, agent) {
        const cookie = Object.entries(client.jar)
          .map(([k, v]) => k + "=" + v)
          .join("; ");
        const headers = { cookie, "user-agent": agent };
        const endpoint = base + "/socket.io/?EIO=4&transport=polling";
        const opened = await fetch(endpoint, { headers });
        const sid = JSON.parse((await opened.text()).slice(1)).sid;
        await fetch(endpoint + "&sid=" + sid, {
          method: "POST",
          headers: { ...headers, "content-type": "text/plain" },
          body: "40"
        });
        const connected = await fetch(endpoint + "&sid=" + sid, { headers });
        assert.match(await connected.text(), /40/, "Socket.IO namespace authenticates the valid cookie");
        const socket = [...realtime.io.sockets.sockets.values()].find(s => s.data.userAgent === agent);
        assert.equal(socket.data.userId, String(user._id));
        return socket;
      }
      const oldSocket = await socketClient(old, "Old socket");
      const nextSocket = await socketClient(next, "Next socket");
      let overview = (await next.request("/api/auth/login-security")).data;
      assert.equal(overview.singleLoginSession, false);
      assert.equal(overview.sessions.length, 2);
      assert.equal(overview.items.filter(item => item.active).length, 2);
      const oldId = overview.sessions.find(s => s.userAgent === "Old").id;
      const other = await client("Other", outsider);
      assert.equal((await other.request("/api/auth/sessions/" + oldId, "DELETE")).status, 404);
      assert.equal((await old.request("/api/auth/me")).status, 200);
      assert.equal((await next.request("/api/auth/sessions/" + oldId, "DELETE")).status, 200);
      assert.equal((await old.request("/api/auth/me")).status, 401);
      assert.equal(oldSocket.rooms.has(realtime.userChannel(user._id)), false, "revoked socket leaves private room");
      assert.equal(
        nextSocket.rooms.has(realtime.userChannel(user._id)),
        true,
        "other valid socket remains authenticated"
      );
      assert.equal((await next.request("/api/auth/me")).status, 200);
      assert.equal((await next.request("/api/auth/sessions/" + oldId, "DELETE")).status, 404);
      // Every active session is manageable, even when more than five logins exist.
      const tokens = [];
      for (let i = 0; i < 7; i++) {
        const session = await auth.createSession(user, { ip: "127.0.0.1", get: () => "Device " + i });
        tokens.push(session.token);
        await auth.verifySession(session.token);
      }
      assert.ok(await auth.verifySession(tokens[0]));
      overview = await security.overview(user._id, null);
      assert.equal(overview.items.length, 5);
      assert.equal(overview.sessions.length, 8);
      assert.equal(overview.sessions[0].tokenHash, undefined);
      assert.equal((await a.request("/api/admin/site-settings", "PUT", { singleLoginSession: true })).status, 200);
      await assert.rejects(auth.verifySession(tokens[0]));
      assert.ok(await auth.verifySession(tokens.at(-1)));
      assert.equal((await security.overview(user._id, null)).sessions.length, 1);
      assert.equal((await next.request("/api/auth/me")).status, 401);
      assert.equal((await a.request("/api/admin/site-settings", "PUT", { singleLoginSession: false })).status, 200);
      await assert.rejects(auth.verifySession(tokens[0]), "turning off does not revive revoked sessions");
      assert.ok(await auth.verifySession(tokens.at(-1)));
      // Single mode still logs out old sessions on each new login.
      await site.update({ singleLoginSession: true });
      const latest = await client("Latest");
      await assert.rejects(auth.verifySession(tokens.at(-1)));
      // Current-session logout clears its cookie and invalidates its credential.
      overview = (await latest.request("/api/auth/login-security")).data;
      const own = overview.sessions.find(s => s.current).id;
      const signedOut = await latest.request("/api/auth/sessions/" + own, "DELETE");
      assert.equal(signedOut.status, 200);
      assert.equal(signedOut.data.current, true);
      assert.equal(latest.jar.auth_token, "");
      assert.equal((await latest.request("/api/auth/me")).status, 401);
      await site.update({ singleLoginSession: false });
      await assert.rejects(auth.verifySession(tokens.at(-1)));
      await site.update({ singleLoginSession: true });
      // A different worker can produce a numerically larger ObjectId first.
      const sessions = require("../../models/AuthSession");
      const high = new mongoose.Types.ObjectId("ffffffffffffffffffffffff");
      await sessions.create({
        _id: high,
        user: user._id,
        tokenHash: "previous-worker",
        expiresAt: new Date(Date.now() + 60000)
      });
      await User.updateOne({ _id: user._id }, { $set: { activeSessionId: high } });
      const fresh = await auth.createSession(user, { ip: "127.0.0.1", get: () => "New worker" });
      assert.equal(String((await auth.verifySession(fresh.token)).sessionId), fresh.sessionId);
      assert.ok((await sessions.findById(high)).revokedAt);
      const raced = await Promise.all([
        auth.createSession(user, { ip: "127.0.0.1", get: () => "Concurrent A" }),
        auth.createSession(user, { ip: "127.0.0.1", get: () => "Concurrent B" })
      ]);
      const checked = await Promise.allSettled(raced.map(session => auth.verifySession(session.token)));
      assert.equal(checked.filter(result => result.status === "fulfilled").length, 1);
      assert.equal(await sessions.countDocuments({ user: user._id, revokedAt: null }), 1);
    } finally {
      realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
