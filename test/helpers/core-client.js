const assert = require("node:assert/strict");

async function until(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() >= deadline) throw new Error("Condition timed out");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function httpClient(base, token) {
  const jar = token ? { auth_token: token } : {};
  const csrf = await fetch(base + "/api/system/csrf-token");
  jar.csrf_token = (await csrf.json()).data.csrfToken;
  async function request(path, method = "GET", body) {
    const response = await fetch(base + path, {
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
  return { request, jar };
}

async function socketClient(base, token, realtime) {
  const ws = new WebSocket(base.replace(/^http/, "ws") + "/socket.io/?EIO=4&transport=websocket");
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
      if (packet.startsWith("0")) ws.send("40" + JSON.stringify({ token }));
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

module.exports = { until, httpClient, socketClient };
