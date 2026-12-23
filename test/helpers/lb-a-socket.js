const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const WS = require("ws");
const base = process.env.R8_SOCKET_BASE || "http://127.0.0.1:13000";
const fixture = "/fixture";
const { setTimeout: delay } = require("node:timers/promises");
async function connect(token) {
  const first = await fetch(base + "/socket.io/?EIO=4&transport=polling");
  assert.equal(first.status, 200);
  const owner = first.headers.get("x-r8-upstream")?.endsWith(":13001") ? "a" : "b";
  const body = await first.text();
  assert.ok(body.startsWith("0"));
  const { sid } = JSON.parse(body.slice(1));
  const url = base + "/socket.io/?EIO=4&transport=polling&sid=" + sid;
  const post = await fetch(url, {
    method: "POST",
    body: "40" + JSON.stringify({ token }),
    headers: { "content-type": "text/plain" }
  });
  assert.equal(post.status, 200);
  const poll = await fetch(url, { signal: AbortSignal.timeout(10000) });
  assert.equal(poll.status, 200);
  assert.match(await poll.text(), /40\{/);
  const events = [];
  const probe = Promise.withResolvers();
  const ws = new WS(base.replace("http", "ws") + "/socket.io/?EIO=4&transport=websocket&sid=" + sid);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("upgrade_timeout")), 10000);
    ws.on("error", reject);
    ws.on("open", () => ws.send("2probe"));
    ws.on("message", value => {
      const packet = String(value);
      if (packet === "3probe") {
        ws.send("5");
        clearTimeout(timer);
        resolve();
      } else if (packet === "2") ws.send("3");
      else if (packet.startsWith("42")) {
        const event = JSON.parse(packet.slice(2));
        events.push(event);
        if (event[0] === "r8:probe") probe.resolve(true);
      }
    });
  });
  ws.once("close", () => probe.resolve(false));
  return { ws, events, owner, probe };
}
(async () => {
  const input = JSON.parse(await fs.readFile(fixture + "/socket-fixture.json"));
  const admin = await connect(input.token);
  const peer = await connect(input.peerToken);
  await fs.writeFile(fixture + "/socket-ready.json", JSON.stringify({ owner: admin.owner, upgraded: true }));
  const timer = setTimeout(() => admin.probe.resolve(false), 45000);
  const received = await admin.probe.promise;
  clearTimeout(timer);
  assert.ok(received, "private_event_timeout_or_disconnect");
  // Keep the observation window for duplicate or misdirected events.
  await delay(300);
  assert.equal(admin.events.filter(e => e[0] === "r8:probe").length, 1);
  assert.equal(peer.events.filter(e => e[0] === "r8:probe").length, 0);
  if (process.argv[2] === "drain") {
    await fs.writeFile(fixture + "/socket-event.json", JSON.stringify({ privateEvent: true, owner: admin.owner }));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("drain_did_not_close_transport")), 45000);
      admin.ws.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    const reconnected = await connect(input.token);
    assert.notEqual(reconnected.owner, admin.owner);
    reconnected.ws.close();
    await fs.writeFile(
      fixture + "/socket-result.json",
      JSON.stringify({
        polling: true,
        upgrade: true,
        privateEvent: true,
        reconnect: true,
        oldOwner: admin.owner,
        newOwner: reconnected.owner
      })
    );
  } else
    await fs.writeFile(
      fixture + "/socket-result.json",
      JSON.stringify({ polling: true, upgrade: true, privateEvent: true })
    );
  admin.ws.close();
  peer.ws.close();
})()
  .then(() => process.exit(0))
  .catch(e => {
    console.error(e.stack);
    process.exit(1);
  });
