"use strict";
const net = require("node:net");
const tls = require("node:tls");
const dns = require("node:dns/promises");
const http = require("node:http");
const https = require("node:https");
const { once } = require("node:events");
const { SocksClient } = require("socks");
const AppError = require("../appError");
const { publicIp, routeFor, select, vpn } = require("./policy");
const store = require("./store");
const scopes = require("./scopes");
const tm = require("../tmproxy");
const unavailable = () => new AppError(503, "egress.unavailable");
function withSignal(work, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}
// Share only a lookup in flight. No TTL cache: the very next connection
// after resolution must observe DNS changes and repeat the address checks.
// Gateway and public lookups have different address-family requirements.
const resolving = new Map();
function lookup(host, signal, family = 0) {
  signal.throwIfAborted();
  const key = family + ":" + host;
  let pending = resolving.get(key);
  if (!pending) {
    pending = dns.lookup(host, { all: true, family }).finally(() => resolving.delete(key));
    resolving.set(key, pending);
  }
  return withSignal(pending, signal);
}
async function pin(name, signal) {
  const host = name.replace(/^\[|\]$/g, "");
  const rows = net.isIP(host) ? [{ address: host }] : await lookup(host, signal);
  if (!rows.length || rows.some(r => !publicIp(r.address))) throw new AppError(400, "egress.destination");
  return (rows.find(r => net.isIPv4(r.address)) || rows[0]).address;
}
function connectProxy(profile, target, signal) {
  return new Promise((resolve, reject) => {
    const client = profile.type === "https" ? https : http;
    const authority = (net.isIPv6(target.host) ? "[" + target.host + "]" : target.host) + ":" + target.port;
    const headers = { Host: authority };
    if (profile.username)
      headers["Proxy-Authorization"] =
        "Basic " + Buffer.from(profile.username + ":" + profile.password).toString("base64");
    const req = client.request({
      hostname: profile.ip,
      port: profile.port,
      agent: false,
      servername: net.isIP(profile.host) ? "" : profile.host,
      method: "CONNECT",
      path: authority,
      headers,
      signal,
      maxHeaderSize: 8192
    });
    req.once("error", reject);
    req.once("connect", (res, socket, head) => {
      if (res.statusCode !== 200 || head.length || signal.aborted) {
        socket.destroy();
        reject(new AppError(502, res.statusCode === 407 ? "egress.auth" : "egress.connect"));
      } else resolve(socket);
    });
    req.end();
  });
}
async function tunnel(p, target, signal) {
  if (!p) {
    const socket = net.connect({ ...target, signal });
    await once(socket, "connect", { signal });
    return socket;
  }
  let gateway;
  if (vpn(p)) {
    const records = await lookup("qit-vpn-gateway", signal, 4);
    if (
      records.length !== 1 ||
      !net.isIPv4(records[0].address) ||
      require("ipaddr.js").parse(records[0].address).range() !== "private"
    )
      throw unavailable();
    gateway = records[0].address;
  }
  const proxy = vpn(p)
    ? { type: "http", ip: gateway, host: gateway, port: 8181, username: p.id + "." + p.generation, password: p.token }
    : p.type === "tmproxy"
      ? await tm.resolve(p, "use", signal)
      : p;
  const ip = proxy.ip || (await pin(proxy.host, signal));
  if (proxy.type !== "socks5") return connectProxy({ ...proxy, ip }, target, signal);
  const socket = net.connect({ host: ip, port: proxy.port, signal });
  try {
    await once(socket, "connect", { signal });
    const result = await withSignal(
      SocksClient.createConnection({
        command: "connect",
        existing_socket: socket,
        timeout: 7500,
        proxy: { host: ip, port: proxy.port, type: 5, userId: proxy.username, password: proxy.password },
        destination: target
      }),
      signal
    );
    return result.socket;
  } catch (error) {
    socket.destroy();
    throw error;
  }
}
async function open(options, secure, candidates, scope, signal, request) {
  const host = options.hostname || options.host;
  const target = { host: await pin(host, signal), port: Number(options.port) || (secure ? 443 : 80) };
  let failure = unavailable();
  for (const candidate of candidates) {
    signal.throwIfAborted();
    // Read failures and stale generations must stop routing even when the
    // policy allows falling back to direct after a network failure.
    let p = candidate;
    if (candidate?.configured) {
      try {
        [p] = await store.hydrate([candidate]);
      } catch {
        throw unavailable();
      }
      signal.throwIfAborted();
    }
    const start = Date.now();
    const timer = new AbortController();
    const timeout = setTimeout(() => timer.abort(), 8000);
    const attempt = AbortSignal.any([signal, timer.signal]);
    let socket;
    try {
      socket = await tunnel(p, target, attempt);
      if (secure) {
        socket = tls.connect({
          socket,
          servername: net.isIP(host) ? undefined : host,
          host,
          rejectUnauthorized: true,
          signal: attempt,
          ALPNProtocols: ["http/1.1"]
        });
        await once(socket, "secureConnect", { signal: attempt });
      }
      attempt.throwIfAborted();
      if (scope) {
        const before = [socket.bytesWritten, socket.bytesRead];
        let code = 0,
          ok = false;
        request.once("response", res => {
          code = res.statusCode;
          res.once("end", () => {
            ok = code >= 200 && code < 400;
          });
        });
        request.once("close", () =>
          store.event(
            scope,
            p?.id,
            start,
            ok,
            code,
            Math.max(0, socket.bytesWritten - before[0]),
            Math.max(0, socket.bytesRead - before[1])
          )
        );
      }
      return socket;
    } catch (error) {
      socket?.destroy();
      if (signal.aborted) throw signal.reason;
      failure =
        error instanceof AppError ? error : new AppError(502, attempt.aborted ? "egress.timeout" : "egress.connect");
      // Only errors while opening the proxy tunnel count towards suspension.
      // DNS for the IP service, TLS and errors after CONNECT are inconclusive.
      if (!socket && p) failure.tunnelFailed = true;
      if (scope) store.event(scope, p?.id, start, false, failure.i18nKey);
    } finally {
      clearTimeout(timeout);
    }
  }
  throw failure;
}
// A fresh agent owns one logical operation. Fallback ends before Node receives
// a socket, so no HTTP header or body can be replayed on another route.
function agentFor(secure, candidates, scope, signal) {
  const Agent = secure ? https.Agent : http.Agent;
  return new (class extends Agent {
    addRequest(request, options) {
      const ctrl = new AbortController();
      const stop = () => ctrl.abort();
      request.once("close", stop);
      const combined = AbortSignal.any([signal, ctrl.signal]);
      this.createConnection = (opts, callback) => {
        open(opts, secure, candidates, scope, combined, request).then(socket => {
          if (request.destroyed) {
            socket.destroy();
            callback(unavailable());
            return;
          }
          callback(null, socket);
        }, callback);
      };
      super.addRequest(request, options);
    }
  })({ keepAlive: false });
}
async function agent(scope, secure, signal, override) {
  if (scope == null || scope === "default") scope = scopes.caller();
  if (!scopes.service(scope) && !scopes.addon(scope)) throw new AppError(400, "egress.invalid");
  let state, health;
  try {
    state = await store.load({ scope, override });
    health = state.groups.length ? await store.statuses(state.profiles) : {};
  } catch {
    throw unavailable();
  }
  let candidates;
  try {
    candidates = select(state, scope, override, health);
  } catch (error) {
    store.event(
      scope,
      routeFor(state, scope, override)?.target || "unavailable",
      Date.now(),
      false,
      "egress.unavailable"
    );
    throw error;
  }
  if (
    candidates.length === 1 &&
    !candidates[0] &&
    !Object.keys(state.rules).length &&
    (!override || override === "inherit")
  )
    return undefined;
  return agentFor(secure, candidates, scope, signal || AbortSignal.timeout(15000));
}
async function fetchJSON(url, options = {}, selected) {
  // An explicit third argument (even undefined) means the caller already
  // resolved the route, possibly before a non-replayable job was claimed.
  if (arguments.length < 3) selected = await agent(undefined, true, options.signal);
  return new Promise((resolve, reject) => {
    const { body, ...opts } = options;
    const req = https.request(url, { ...opts, agent: selected }, res => {
      const chunks = [];
      let length = 0;
      res.on("data", data => {
        length += data.length;
        if (length > 1024 * 1024) {
          res.destroy(unavailable());
          return;
        }
        chunks.push(data);
      });
      res.on("error", reject);
      res.on("end", () =>
        resolve({
          status: res.statusCode,
          ok: res.statusCode >= 200 && res.statusCode < 300,
          headers: { get: name => res.headers[name.toLowerCase()] },
          json: async () => JSON.parse(Buffer.concat(chunks).toString("utf8"))
        })
      );
    });
    req.on("error", reject);
    req.end(body);
  });
}
module.exports = { pin, connectProxy, tunnel, agentFor, agent, fetchJSON };
