"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const dns = require("node:dns/promises");
const { once } = require("node:events");
const { spawnSync } = require("node:child_process");
const policy = require("../../services/egress/policy");
const store = require("../../services/egress/store");
const transport = require("../../services/egress/transport");
const cron = require("../../services/cronHttp");
const tm = require("../../services/tmproxy");
const base = {
  name: "East",
  type: "http",
  host: "proxy.example.org",
  port: 8080,
  username: "fixture",
  password: "not-a-real-key",
  enabled: true
};
const fixture = () => {
  let state = policy.change(policy.empty(), "profile", base);
  state = policy.change(state, "profile", { ...base, name: "West" });
  const [p, q] = state.profiles;
  state = policy.change(state, "group", { name: "Pool", members: [p.id, q.id], strategy: "roundRobin" });
  const g = state.groups[0];
  state = policy.change(state, "rule", { scope: "default", target: g.id, mode: "failover" });
  return { state, p: state.profiles[0], q: state.profiles[1], g: state.groups[0] };
};
test("routes inherit, rotate, select healthy low latency and fail closed", () => {
  const { state, p, q, g } = fixture();
  assert.deepEqual(policy.select(policy.empty(), "cron"), [null]);
  assert.deepEqual(policy.select(state, "cron"), [p, q]);
  assert.deepEqual(policy.select(state, "cron"), [q, p]);
  assert.deepEqual(policy.select(state, "cron", "direct"), [null]);
  assert.deepEqual(policy.select(state, "cron", p.id), [p]);
  assert.throws(() => policy.select(state, "cron", "unknown"), /egress.unavailable/);
  g.strategy = "latency";
  assert.deepEqual(policy.select(state, "cron", null, { [p.id]: { ok: true, ms: 20 }, [q.id]: { ok: true, ms: 5 } }), [
    q,
    p
  ]);
  state.rules.default.mode = "strict";
  assert.deepEqual(policy.select(state, "cron", null, { [p.id]: { ok: false } }), [q]);
  p.enabled = q.enabled = false;
  assert.throws(() => policy.select(state, "webhook"), /egress.unavailable/);
  state.rules.default.mode = "direct";
  assert.deepEqual(policy.select(state, "webhook"), [null]);
});
test("cannot export or redirect saved credentials or delete a referenced target", () => {
  const { state, p, g } = fixture();
  assert.equal(JSON.stringify(policy.view(state)).includes(base.password), false);
  assert.throws(() => policy.change(state, "profile", { ...p, host: "new.example.com", password: "" }), /reenter/);
  assert.throws(() => policy.change(state, "delete", { id: g.id }), /inUse/);
  assert.throws(() => policy.change(state, "delete", { id: p.id }), /inUse/);
  assert.throws(() => policy.change(state, "rule", { scope: "__proto__", target: "direct", mode: "direct" }));
  assert.throws(() => policy.change(state, "profile", { ...base, host: "127.0.0.1" }));
  assert.throws(() =>
    policy.change(state, "profile", { type: "wireguard", name: "VPN", conf: "[Interface]\nPostUp = bad\n[Peer]" })
  );
  assert.throws(() => cron.normalizeRequest({ url: "https://example.com", outbound: "foo" }));
});
test("TMProxy maps location and ISP, expiry and cooldown without exposing keys", async t => {
  let body;
  t.mock.method(global, "fetch", async (url, options) => {
    body = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({ code: 0, data: { socks5: "8.8.8.8:9000", timeout: 40, next_request: 12 } })
    };
  });
  await tm.getNewProxy(4, 7, "fixture");
  assert.equal(body.id_location, 4);
  assert.equal(body.id_isp, 7);
  const p = { apiKey: "fixture", protocol: "socks5" };
  const result = await tm.resolve(p, "check");
  assert.equal(result.port, 9000);
  assert.ok(result.expires > Date.now());
  await assert.rejects(tm.resolve(p, "rotate"), /cooldown/);
  assert.throws(() => tm.parse({ socks5: "10.0.0.1:90", timeout: 10, next_request: 0 }, "socks5"));
});
test("mixed DNS, metadata, mapped IP, documentation prefixes and 6to4 never enter the proxy", async t => {
  for (const ip of [
    "127.0.0.1",
    "0.0.0.0",
    "::1",
    "::ffff:127.0.0.1",
    "169.254.169.254",
    "10.0.0.2",
    "100.64.0.1",
    "2001:db8::1",
    "2002:abcd::1",
    "3fff::2"
  ])
    assert.equal(policy.publicIp(ip), false, ip);
  t.mock.method(dns, "lookup", async () => [{ address: "8.8.8.8" }, { address: "::1" }]);
  await assert.rejects(transport.pin("api.example.org", AbortSignal.timeout(3000)), /destination/);
});
test("concurrent DNS lookups share work but isolate cancellation, failures and later address changes", async t => {
  const host = "proxy.example.org";
  const abort = new AbortController();
  const signal = AbortSignal.timeout(3000);
  let calls = 0;
  t.mock.method(dns, "lookup", async () => {
    calls++;
    if (calls === 2) throw new Error("unavailable");
    return calls === 1 ? [{ address: "8.8.8.8" }] : [{ address: "8.8.8.8" }, { address: "127.0.0.1" }];
  });
  const cancelled = transport.pin(host, abort.signal);
  const batch = Array.from({ length: 32 }, () => transport.pin(host, signal));
  abort.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.deepEqual(await Promise.all(batch), Array(32).fill("8.8.8.8"));
  assert.equal(calls, 1);
  await assert.rejects(transport.pin(host, signal), /unavailable/);
  await assert.rejects(transport.pin(host, signal), /destination/);
  await assert.rejects(transport.pin(host, abort.signal), { name: "AbortError" });
  assert.equal(calls, 3);
});

test("public and private gateway resolution never share DNS answers", async t => {
  const signal = AbortSignal.timeout(3000);
  const lookups = [];
  t.mock.method(dns, "lookup", async (host, opts) => {
    lookups.push([host, opts.family]);
    return [{ address: opts.family === 4 ? "8.8.8.8" : "127.0.0.1" }];
  });
  const gateway = () => transport.tunnel({ type: "wireguard" }, { host: "8.8.8.8", port: 443 }, signal);
  await Promise.all([
    assert.rejects(transport.pin("qit-vpn-gateway", signal), /destination/),
    assert.rejects(gateway(), /unavailable/),
    assert.rejects(gateway(), /unavailable/)
  ]);
  assert.deepEqual(lookups, [
    ["qit-vpn-gateway", 0],
    ["qit-vpn-gateway", 4]
  ]);
});

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return server.address().port;
}
test("CONNECT pins target IP, keeps Host, isolates auth, retries only before sending a POST", async t => {
  const { state, p, q } = fixture();
  state.groups[0].strategy = "priority";
  let deliveries = 0,
    attempts = 0;
  const target = http.createServer((req, res) => {
    deliveries++;
    assert.equal(req.headers.host, "target.example.org");
    assert.equal(req.headers["proxy-authorization"], undefined);
    res.end("arrived");
  });
  const port = await listen(t, target);
  const proxy = http.createServer();
  proxy.on("connect", (req, client) => {
    assert.equal(req.url, "8.8.8.8:80");
    assert.ok(req.headers["proxy-authorization"]?.startsWith("Basic "));
    attempts++;
    if (attempts === 1) return client.end("HTTP/1.1 407 Unauthorized\r\n\r\n");
    const upstream = net.connect(port, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 OK\r\n\r\n");
      upstream.pipe(client);
      client.pipe(upstream);
    });
    client.on("close", () => upstream.destroy());
  });
  const local = await listen(t, proxy);
  const original = http.request;
  t.mock.method(http, "request", function (options, ...args) {
    if (options.method === "CONNECT") options = { ...options, hostname: "127.0.0.1", port: local };
    return original(options, ...args);
  });
  t.mock.method(dns, "lookup", async () => [{ address: "8.8.8.8", family: 4 }]);
  t.mock.method(store, "load", async () => state);
  t.mock.method(store, "statuses", async () => ({}));
  const result = await cron.runHttp(
    { url: "http://target.example.org/action", method: "POST", body: "hi", timeoutSeconds: 3 },
    { scope: "cron" }
  );
  assert.equal(result.response, "arrived");
  assert.equal(deliveries, 1);
  assert.equal(attempts, 2);
  p.enabled = q.enabled = false;
  await assert.rejects(cron.runHttp({ url: "http://target.example.org/" }, { scope: "cron" }), /unavailable/);
  assert.equal(deliveries, 1);
});
test("SDK transport remains injectable and does not share agents", () => {
  const { Translator, AccessKey } = require("@translated/lara");
  const client = new Translator(new AccessKey("fixture", "fixture"));
  const other = new Translator(new AccessKey("fixture", "fixture"));
  assert.ok(client.client.agent instanceof require("node:https").Agent);
  assert.notEqual(client.client.agent, other.client.agent);
});
test("VPN importer reconstructs a restricted profile and rejects scripts and private endpoints", () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  const conf =
    "[Interface]\nPrivateKey = " +
    key +
    "\nAddress = 10.2.0.2/32\nDNS = 10.2.0.1\n[Peer]\nPublicKey = " +
    key +
    "\nAllowedIPs = 0.0.0.0/0, ::/0\nEndpoint = 8.8.8.8:51820";
  const check = (type, conf) =>
    spawnSync("python3", ["-I", "scripts/vpn_gateway.py", "check"], { input: JSON.stringify({ type, conf }) }).status;
  assert.equal(check("wireguard", conf), 0);
  assert.notEqual(check("wireguard", conf.replace("8.8.8.8", "10.0.0.1")), 0);
  assert.notEqual(check("wireguard", conf + "\nPreUp = ignored"), 0);
  const ovpn = "client\ndev tun\nproto udp\nremote vpn.example.org 1194\n<ca>\nQUJD\n</ca>";
  assert.equal(check("openvpn", ovpn), 0);
  for (const unsafe of [
    "up x",
    "config file",
    "plugin file",
    "auth-user-pass file",
    "management 127.0.0.1 99",
    "log filename"
  ])
    assert.notEqual(check("openvpn", ovpn + "\n" + unsafe), 0);
});

test("SOCKS5 uses the pinned destination without resolving its name on the proxy", async t => {
  const proxy = net.createServer(socket => {
    socket.once("data", bytes => {
      assert.equal(bytes[0], 5);
      socket.write(Buffer.from([5, 0]));
      socket.once("data", data => {
        assert.deepEqual([...data], [5, 1, 0, 1, 8, 8, 8, 8, 1, 187]);
        socket.write(Buffer.from([5, 0, 0, 1, 8, 8, 8, 8, 1, 187]));
      });
    });
  });
  const port = await listen(t, proxy);
  const socket = await transport.tunnel(
    { type: "socks5", ip: "127.0.0.1", port },
    { host: "8.8.8.8", port: 443 },
    AbortSignal.timeout(2000)
  );
  socket.destroy();
});
test("a proxy rejecting CONNECT cannot silently send HTTPS via the VPS", async t => {
  const proxy = http.createServer();
  let calls = 0;
  proxy.on("connect", (req, client) => {
    calls++;
    assert.equal(req.url, "8.8.8.8:443");
    client.end("HTTP/1.1 407 Unauthorized\r\n\r\n");
  });
  const port = await listen(t, proxy);
  t.mock.method(dns, "lookup", async () => [{ address: "8.8.8.8", family: 4 }]);
  const signal = AbortSignal.timeout(3000);
  const agent = transport.agentFor(true, [{ ...base, ip: "127.0.0.1", port }], null, signal);
  await assert.rejects(transport.fetchJSON("https://target.example.org", { signal }, agent), {
    i18nKey: "egress.auth",
    tunnelFailed: true
  });
  assert.equal(calls, 1);
});

test("saved profiles, members, groups and scopes have no inventory quota, only enabled VPNs count", () => {
  let state = policy.empty();
  for (let i = 0; i < 64; i++) state = policy.change(state, "profile", { ...base, name: "Proxy-" + i });
  const members = state.profiles.map(p => p.id);
  for (let i = 0; i < 24; i++)
    state = policy.change(state, "group", { name: "Pool-" + i, strategy: "priority", members });
  for (let i = 0; i < 105; i++)
    state = policy.change(state, "rule", {
      scope: "addon:service-" + i,
      target: state.groups.at(-1).id,
      mode: "failover"
    });
  assert.equal(policy.select(state, "addon:service-104").length, 64);
  assert.throws(() =>
    policy.change(state, "group", { name: "Duplicate", strategy: "priority", members: [members[0], members[0]] })
  );
  const vpn = { type: "openvpn", conf: "remote vpn.example.org 1194", enabled: false };
  for (let i = 0; i < 12; i++) state = policy.change(state, "profile", { ...vpn, name: "VPN-" + i });
  assert.equal(policy.activeVpn(state), 0);
  for (const limit of [-1, "6", 1.5, Number.MAX_SAFE_INTEGER + 1, undefined])
    assert.throws(() => policy.change(state, "settings", { maxActiveVpn: limit }), /invalid/);
  state = policy.change(state, "settings", { maxActiveVpn: 0 });
  const activate = s => policy.change(s, "profile", { ...s.profiles.find(p => !p.enabled), enabled: true });
  assert.throws(() => activate(state), /vpnLimit/);
  state = policy.change(state, "settings", { maxActiveVpn: 1 });
  state = activate(state);
  assert.throws(() => activate(state), /vpnLimit/);
  assert.throws(() => policy.change(state, "settings", { maxActiveVpn: 0 }), /vpnLimit/);
  state = policy.change(state, "settings", { maxActiveVpn: null });
  for (let i = 1; i < 12; i++) state = activate(state);
  assert.equal(policy.activeVpn(state), 12);
  assert.equal(state.groups.length, 24);
  assert.equal(Object.keys(state.rules).length, 105);
});

test("shared gateway routes CONNECT by profile and generation and rejects ambiguous DNS", async t => {
  const credentials = [];
  const addresses = [{ address: "172.18.0.4", family: 4 }];
  t.mock.method(dns, "lookup", async name => {
    assert.equal(name, "qit-vpn-gateway");
    return addresses;
  });
  const proxy = http.createServer();
  proxy.on("connect", (req, client) => {
    credentials.push(Buffer.from(req.headers["proxy-authorization"].split(" ")[1], "base64").toString());
    client.end("HTTP/1.1 200 Connection Established\r\n\r\n");
  });
  const port = await listen(t, proxy);
  const original = http.request;
  t.mock.method(http, "request", opts => {
    assert.equal(opts.hostname, "172.18.0.4");
    assert.equal(opts.port, 8181);
    return original({ ...opts, hostname: "127.0.0.1", port });
  });
  const open = p => transport.tunnel(p, { host: "8.8.8.8", port: 443 }, AbortSignal.timeout(3000));
  const p = { type: "wireguard", id: "first", generation: "old", token: "one" };
  (await open(p)).destroy();
  (await open({ type: "openvpn", id: "second", generation: "new", token: "two" })).destroy();
  addresses.push({ address: "172.18.0.5", family: 4 });
  await assert.rejects(open(p), /egress.unavailable/);
  addresses.splice(0, 2, { address: "8.8.8.8", family: 4 });
  await assert.rejects(open(p), /egress.unavailable/);
  assert.deepEqual(credentials, ["first.old:one", "second.new:two"]);
});

test("VPN host reconciliation, worker isolation and recovery", () => {
  const result = spawnSync("python3", ["-IB", "test/unit/vpn_workers.py"], { encoding: "utf8", timeout: 20000 });
  assert.equal(result.status, 0, result.stderr);
});

test("host refresh replaces only an installed helper owned by the healthy Compose project", () => {
  const result = spawnSync(
    "python3",
    [
      "-IB",
      "-c",
      `
import runpy,tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
source=Path("standalone-installer/vpn_host.py")
refresh=runpy.run_path(str(source))["refresh"]
stat=Path.stat
def owned(path,*args,**kwargs):
    return SimpleNamespace(st_mode=stat(path,*args,**kwargs).st_mode,st_uid=0)
def refuse(project):
    try:
        refresh(project)
        raise AssertionError("unsafe refresh")
    except ValueError:
        pass
with tempfile.TemporaryDirectory() as folder:
    root=Path(folder)
    helper=root/"host.py"
    (root/"owner").write_text("fixture")
    checked=[]
    refresh.__globals__.update(ROOT=root,current=checked.append)
    with patch.object(Path,"stat",owned):
        refuse("fixture")
        assert not helper.exists()
        helper.write_text("installed")
        refuse("other")
        root.chmod(0o755)
        refuse("fixture")
        root.chmod(0o700)
        assert helper.read_text()=="installed" and not checked
        refresh("fixture")
        assert checked==["fixture"] and helper.read_text()==source.read_text()
        assert (root/"owner").read_text()=="fixture"
`
    ],
    { encoding: "utf8" }
  );
  assert.equal(result.status, 0, result.stderr);
});

test("monitor drains multiple bounded batches, counts concurrent work and survives one probe error", async t => {
  const monitor = require("../../services/egress/monitor");
  const requested = [];
  const records = Array.from({ length: monitor.batchSize * 2 + 1 }, (_, index) => ({ id: String(index) }));
  let active = 0,
    peak = 0,
    finished = 0;
  t.mock.method(store, "due", async (_, limit) => {
    requested.push(limit);
    return records.splice(0, limit);
  });
  t.mock.method(store, "claim", async p => ({ _id: p.id }));
  t.mock.method(transport, "fetchJSON", async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return { ok: true, json: async () => ({ ip: "8.8.8.8" }) };
  });
  t.mock.method(store, "report", async () => {
    finished++;
    return true;
  });
  await monitor.run(new AbortController().signal);
  assert.deepEqual(requested, [12, 12, 12]);
  assert.equal(peak, 3);
  assert.equal(finished, 25);
  records.push({ id: "broken" }, { id: "next" });
  t.mock.method(store, "claim", async p => {
    if (p.id === "broken") throw Error("fixture");
    return { _id: p.id };
  });
  await assert.rejects(monitor.run(new AbortController().signal), /monitor_failed/);
  assert.equal(finished, 26);
});

test("shared HTTP rejects unsafe service keys and resolves a route before JSON or addon network calls", async t => {
  const { state, p, q, g } = fixture();
  for (const scope of [
    "constructor",
    "prototype",
    "__proto__",
    "toString",
    "addon:",
    "addon:/x",
    g.id,
    "x".repeat(64),
    "https://secret.example/"
  ]) {
    assert.throws(() => policy.change(state, "rule", { scope, target: "direct", mode: "strict" }), /egress.invalid/);
    await assert.rejects(transport.agent(scope, true), /egress.invalid/);
  }
  p.enabled = q.enabled = false;
  const calls = [];
  t.mock.method(store, "load", async request => {
    calls.push(request);
    return state;
  });
  const send = t.mock.method(require("node:https"), "request", () => {
    throw Error("unexpected send");
  });
  await assert.rejects(transport.fetchJSON("https://example.org/"), /egress.unavailable/);
  const runtime = require("../../services/addons/runtime");
  const input = { url: "https://example.org/", scope: "default", outbound: "direct" };
  for (const id of ["demo-client", "website-crawler"]) {
    await assert.rejects(
      runtime.hostCall({ id, permissions: ["network:outbound"] }, { id: "u" }, "networkRequest", [input]),
      /egress.unavailable/
    );
  }
  assert.deepEqual(
    calls.map(c => c.scope),
    ["default", "addon:demo-client", "crawler"]
  );
  assert.ok(calls.every(c => c.override === undefined));
  assert.equal(send.mock.callCount(), 0);
});
