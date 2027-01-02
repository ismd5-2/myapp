const assert = require("node:assert/strict");
const WebSocket = require("ws");
const deviceCookies = new Map();
const entries = new Map();
const browserSessions = new Set();

// These fixture servers bind IPv4, including VPS hosts whose localhost is IPv6-only.
function fixtureFetch(target, options) {
  const url = new URL(target);
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  return fetch(url, options);
}

// Feature fixtures explicitly enroll synthetic credential sessions. Real login requests
// and deviceProof:false clients exercise the production entry gate without this setup.
async function fixtureDevice(token, jar) {
  if (!token) return;
  const verified = await require("../../services/auth").verifySession(token);
  if (!verified || !require("../../services/adminPermissions").any(verified.user)) return;
  const trust = require("../../services/adminDeviceTrust");
  if (jar[trust.cookieName(verified.user)]) return;
  const session = await require("../../models/AuthSession").findById(verified.sessionId).lean();
  const age = Date.now() - new Date(session?.credentialVerifiedAt || 0).getTime();
  if (!session || session.adminDevice || age < 0 || age >= 5 * 60000) return;
  await trust.trust(
    {
      user: verified.user,
      authSessionId: verified.sessionId,
      cookies: jar,
      get: () => "test fixture",
      ip: "127.0.0.1"
    },
    {
      cookie: (name, value) => {
        jar[name] = value;
      }
    }
  );
}

// Native HTTP/WS fixtures retain the same HttpOnly device proof as browsers.
async function deviceFetch(url, options = {}) {
  const headers = new Headers(options.headers);
  const token =
    headers.get("authorization")?.replace(/^Bearer /, "") ||
    /(?:^|;\s*)auth_token=([^;]+)/.exec(headers.get("cookie") || "")?.[1];
  const jar = deviceCookies.get(token) || {};
  if (token) deviceCookies.set(token, jar);
  if (token && new URL(url).pathname.toLowerCase().startsWith("/api/admin") && !entries.has(token)) {
    entries.set(
      token,
      (async () => {
        await fixtureDevice(token, jar);
        const response = await fixtureFetch(new URL("/api/auth/admin-access/status", url), {
          headers: { authorization: "Bearer " + token }
        });
        for (const cookie of response.headers.getSetCookie()) {
          const pair = cookie.split(";")[0],
            index = pair.indexOf("=");
          if (pair.startsWith("admin_device_")) jar[pair.slice(0, index)] = pair.slice(index + 1);
        }
      })()
    );
  }
  if (entries.has(token)) await entries.get(token);
  const existing = headers.get("cookie") || "";
  const saved = Object.entries(jar)
    .filter(([key]) => key.startsWith("admin_device_") && !existing.includes(key + "="))
    .map(([key, value]) => key + "=" + value)
    .join("; ");
  if (saved) headers.set("cookie", [existing, saved].filter(Boolean).join("; "));
  const response = await fixtureFetch(url, { ...options, headers });
  if (token)
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0],
        index = pair.indexOf("="),
        key = pair.slice(0, index);
      if (key.startsWith("admin_device_")) jar[key] = pair.slice(index + 1);
    }
  return response;
}

async function until(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() >= deadline) throw new Error("Condition timed out");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function httpClient(base, token, { deviceProof = true } = {}) {
  const jar = token ? { ...(deviceProof ? deviceCookies.get(token) : {}), auth_token: token } : {};
  if (token) deviceCookies.set(token, jar);
  const csrf = await fixtureFetch(base + "/api/system/csrf-token");
  jar.csrf_token = (await csrf.json()).data.csrfToken;
  async function request(path, method = "GET", body) {
    const response = await fixtureFetch(base + path, {
      method,
      redirect: "manual",
      headers: {
        "content-type": "application/json",
        "x-csrf-token": jar.csrf_token,
        cookie: Object.entries(jar)
          .map(([key, value]) => key + "=" + value)
          .join("; ")
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0],
        index = pair.indexOf("=");
      jar[pair.slice(0, index)] = pair.slice(index + 1);
    }
    const text = await response.text();
    return {
      status: response.status,
      payload: response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text
    };
  }
  try {
    const verified = token && (await require("../../services/auth").verifySession(token));
    if (verified && require("../../services/adminPermissions").any(verified.user)) {
      if (deviceProof) await fixtureDevice(token, jar);
      await request("/api/auth/admin-access/status");
    }
  } catch (_) {}
  return { request, jar };
}

async function socketClient(base, token, realtime, auth = {}) {
  try {
    const verified = await require("../../services/auth").verifySession(token);
    if (require("../../services/adminPermissions").any(verified.user)) {
      const jar = deviceCookies.get(token) || {};
      deviceCookies.set(token, jar);
      await fixtureDevice(token, jar);
      await deviceFetch(base + "/api/auth/admin-access/status", { headers: { authorization: "Bearer " + token } });
    }
  } catch (_) {}
  const cookie = Object.entries(deviceCookies.get(token) || {})
    .map(([key, value]) => key + "=" + value)
    .join("; ");
  const ws = new WebSocket(
    base.replace(/^http/, "ws").replace("://localhost:", "://127.0.0.1:") + "/socket.io/?EIO=4&transport=websocket",
    {
      headers: cookie ? { cookie } : {}
    }
  );
  const events = [];
  let id;
  let counter = 0;
  const acknowledgements = new Map();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error("Socket handshake timed out"));
    }, 5000);
    ws.addEventListener("error", reject, { once: true });
    ws.addEventListener("message", event => {
      const packet = String(event.data);
      if (packet.startsWith("0")) ws.send("40" + JSON.stringify({ ...auth, token }));
      else if (packet.startsWith("40")) {
        id = JSON.parse(packet.slice(2)).sid;
        clearTimeout(timer);
        resolve();
      } else if (packet.startsWith("42")) events.push(JSON.parse(packet.slice(2)));
      else if (packet.startsWith("43")) {
        const match = /^43(\d+)(.*)$/.exec(packet);
        acknowledgements.get(Number(match[1]))?.(JSON.parse(match[2])[0]);
      } else if (packet === "2") ws.send("3");
    });
  });
  const socket = realtime.io.sockets.sockets.get(id);
  assert.ok(socket);
  return {
    ws,
    events,
    socket,
    send: (event, value) => ws.send("42" + JSON.stringify([event, value])),
    request(event, value) {
      const n = ++counter;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          acknowledgements.delete(n);
          reject(new Error("Socket ack timed out"));
        }, 5000);
        acknowledgements.set(n, result => {
          clearTimeout(timer);
          acknowledgements.delete(n);
          resolve(result);
        });
        ws.send("42" + n + JSON.stringify([event, value]));
      });
    }
  };
}

async function sessionCookies(base, token) {
  if (!browserSessions.has(token)) {
    await httpClient(base, token);
    browserSessions.add(token);
  }
  const session = Object.entries(deviceCookies.get(token) || { auth_token: token })
    .filter(([key]) => key === "auth_token" || key.startsWith("admin_device_"))
    .map(([name, value]) => ({
      name,
      value,
      url: base,
      httpOnly: true,
      sameSite: name === "auth_token" ? "Lax" : "Strict"
    }));
  // Authenticated workflows start after the user has chosen essential cookies.
  return [...session, { name: "qit_cookie_consent", value: "v1_necessary", url: base }];
}

module.exports = { until, httpClient, socketClient, deviceFetch, sessionCookies };
