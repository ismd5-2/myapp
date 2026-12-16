"use strict";

const http = require("node:http");
const { isIPv4 } = require("node:net");
const { randomBytes } = require("node:crypto");

const prefix = "/__editor-preview/";
const cookieName = "__Host-ismd5-editor-preview";
const hex = /^[a-f0-9]{64}$/;
const isSandboxAddress = address =>
  isIPv4(address) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(address);

const viewClient = `
history.replaceState(null, "", "/__editor-preview/view");
const frame = document.querySelector("iframe");
const space = document.querySelector("main");
const size = document.querySelector("select");
const version = document.querySelector("output");
const status = document.querySelector("[role=status]");
const connection = new EventSource("/__editor-preview/events");
const screens={ phone:[390,844], tablet:[768,1024], desktop:[1280,800] };
function resize(){
  const dimensions = screens[size.value];
  const width=space.clientWidth;
  const height=space.clientHeight;
  const scale=dimensions ? Math.min(1,width/dimensions[0],height/dimensions[1]):1;
  const [w,h]=dimensions || [width,height];
  frame.style.width=w+"px";
  frame.style.height=h+"px";
  frame.style.transform="scale("+scale+")";
  frame.style.left=Math.max(0,(width-w*scale)/2)+"px";
  frame.style.top=Math.max(0,(height-h*scale)/2)+"px";
}
function clearFrame(expired){
  frame.hidden=true;
  frame.removeAttribute("src");
  version.textContent="";
  status.textContent=expired ? "Phiên đã hết hạn / Preview expired" : "Đang kết nối lại / Reconnecting";
  status.hidden=false;
  if(expired)connection.close();
}
function reload(){
  if(frame.hidden)return;
  try { frame.contentWindow.location.reload(); }
  catch { frame.src = "/"; }
}
size.value=document.body.dataset.size;
size.addEventListener("change",resize);
new ResizeObserver(resize).observe(space);
resize();
window.addEventListener("offline",()=>clearFrame(false));
connection.onerror=()=>clearFrame(connection.readyState===EventSource.CLOSED);
connection.onmessage = event => {
  if (event.data === "expired") return clearFrame(true);
  if (!/^[a-f0-9]{64}$/.test(event.data)) return;
  status.hidden=true;
  frame.hidden=false;
  if (!frame.getAttribute("src")) frame.src = "/";
  else if (frame.dataset.revision !== event.data) reload();
  frame.dataset.revision=event.data;
  version.textContent=event.data.slice(0,12);
  version.title=event.data;
  resize();
};
document.querySelector("button").addEventListener("click",reload);
`;

function documentPage(body, script) {
  return (
    '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ISMD5 · Xem trước</title>' +
    body +
    '<script src="' +
    prefix +
    script +
    '" defer></script></html>'
  );
}

function renderView(res, size) {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
  );
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.end(
    documentPage(
      '<body data-size="' +
        size +
        '" style="margin:0;height:100dvh;display:flex;flex-direction:column;background:#e5e7eb;font:14px system-ui">' +
        '<header style="display:flex;align-items:center;justify-content:center;gap:8px;padding:6px;flex-wrap:wrap;background:#172033;color:white">' +
        '<select aria-label="Khung xem / Viewport"><option value="auto">Vừa cửa sổ / Fit</option><option value="phone">390 × 844</option><option value="tablet">768 × 1024</option><option value="desktop">1280 × 800</option></select>' +
        '<button>Tải lại / Reload</button><output></output></header><p role="status" style="text-align:center">Đang kết nối / Connecting</p>' +
        '<main style="position:relative;flex:1;overflow:hidden"><iframe hidden style="position:absolute;border:0;background:white;transform-origin:top left" title="ISMD5 preview"></iframe></main></body>',
      "view.js"
    )
  );
}

function createGateway({ adminOrigin, previewOrigin, control }) {
  for (const value of [adminOrigin, previewOrigin]) {
    if (typeof value !== "string" || !/^https:\/\/[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}$/.test(value))
      throw new Error("preview_https_origin_required");
  }
  if (adminOrigin === previewOrigin) throw new Error("preview_separate_origin_required");
  const sessions = new Map();

  const expired = (value, time = Date.now()) => !value || value.expires <= time;
  function session(req) {
    const cookies = (req.headers.cookie || "").split(/;\s*/);
    const id = cookies.find(value => value.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
    const value = sessions.get(id);
    if (!expired(value)) return value;
    if (id) sessions.delete(id);
    return null;
  }

  async function authorized(value) {
    if (expired(value)) return null;
    const access = await control("grant", value.grant);
    if (!access || access.origin !== previewOrigin || !isSandboxAddress(access.address)) return null;
    return access;
  }

  function proxy(req, res, url, target) {
    const incoming = req.headers;
    const headers = { host: new URL(previewOrigin).host, "x-forwarded-proto": "https" };
    for (const name of [
      "accept",
      "accept-language",
      "content-length",
      "content-type",
      "origin",
      "user-agent",
      "x-csrf-token"
    ])
      if (incoming[name] !== undefined) headers[name] = incoming[name];
    // Only this origin's synthetic app cookies cross the gateway.
    const cookies = (incoming.cookie || "")
      .split(/;\s*/)
      .filter(value =>
        /^(?:__Host-auth_token|auth_token|csrf-token|csrf_token|lang|language|theme|admin_device_[a-f0-9]+)=/.test(
          value
        )
      );
    if (cookies.length) headers.cookie = cookies.join("; ");
    const upstream = http.request(
      {
        host: target.address,
        port: 3000,
        method: req.method,
        path: url.pathname + url.search,
        headers,
        timeout: 12000
      },
      reply => {
        for (const name of ["content-type", "content-length", "content-encoding", "content-disposition"])
          if (reply.headers[name] !== undefined) res.setHeader(name, reply.headers[name]);
        for (const name of ["content-security-policy", "content-security-policy-report-only"]) {
          const policy = reply.headers[name];
          if (typeof policy === "string")
            res.setHeader(name, policy.replace(/frame-ancestors[^;]*/g, "frame-ancestors 'self'"));
        }
        const cookies = (reply.headers["set-cookie"] || []).filter(
          value => !/^__Host-ismd5-editor-preview=/i.test(value) && !/;\s*domain\s*=/i.test(value)
        );
        if (cookies.length) res.setHeader("Set-Cookie", cookies);
        if (reply.headers.location) {
          let location;
          try {
            location = new URL(reply.headers.location, previewOrigin);
          } catch {}
          if (!location || location.origin !== previewOrigin || location.pathname.startsWith(prefix)) {
            reply.resume();
            res.removeHeader("content-length");
            res.removeHeader("content-encoding");
            return res.writeHead(502).end();
          }
          res.setHeader("Location", location.pathname + location.search + location.hash);
        }
        res.statusCode = reply.statusCode;
        reply.pipe(res);
      }
    );
    upstream.on("timeout", () => upstream.destroy());
    upstream.on("error", () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    });
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  }

  return http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      if (req.headers.host !== new URL(previewOrigin).host || !req.url.startsWith("/") || req.url.startsWith("//"))
        return res.writeHead(404).end();
      res.setHeader("X-ISMD5-Preview", "gateway");
      const url = new URL(req.url, previewOrigin);
      const route = url.pathname;
      if (url.origin !== previewOrigin || req.headers["service-worker"] === "script") return res.writeHead(403).end();

      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      if (req.method === "GET" && route === prefix + "view.js") {
        res.setHeader("Content-Type", "application/javascript; charset=utf-8");
        return res.end(viewClient);
      }
      if (req.method === "POST" && route === prefix + "session") {
        if (req.headers.origin !== adminOrigin) return res.writeHead(403).end();
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 112) return res.writeHead(400).end();
        }
        const fields = new URLSearchParams(body);
        const token = fields.get("ticket");
        const size = fields.get("size") || "auto";
        if (!["auto", "phone", "tablet", "desktop"].includes(size)) return res.writeHead(400).end();
        if (!hex.test(token)) return res.writeHead(403).end();
        const value = await control("ticket", token);
        if (!value || value.origin !== previewOrigin || expired(value) || !hex.test(value.grant))
          return res.writeHead(403).end();
        for (const [key, lease] of sessions) if (expired(lease)) sessions.delete(key);
        if (sessions.size >= 32) return res.writeHead(429).end();
        const id = randomBytes(32).toString("hex");
        sessions.set(id, { grant: value.grant, expires: value.expires, size });
        res.setHeader("Set-Cookie", cookieName + "=" + id + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=1800");
        return renderView(res, size);
      }
      const lease = session(req);
      const access = await authorized(lease);
      if (!access) return res.writeHead(403).end();

      if (req.method === "GET" && route === prefix + "view") return renderView(res, lease.size);
      if (req.method === "GET" && route === prefix + "events") {
        lease.stream?.end();
        lease.stream = res;
        res.writeHead(200, { "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" });
        res.flushHeaders();
        let timer;
        let last;
        const tick = async () => {
          try {
            const value = await authorized(lease);
            if (!value) return res.end("data: expired\n\n");
            if (value.status === "ready" && hex.test(value.revision) && value.revision !== last) {
              last = value.revision;
              res.write("data: " + last + "\n\n");
            } else res.write(": keepalive\n\n");
          } catch {
            return res.end("data: expired\n\n");
          }
          if (!res.destroyed) timer = setTimeout(tick, 2000);
        };
        res.on("close", () => {
          clearTimeout(timer);
          if (lease.stream === res) lease.stream = null;
        });
        return void tick();
      }
      if (route.startsWith(prefix) || route === "/api/code-editor-preview-access") return res.writeHead(404).end();
      if (access.status !== "ready") return res.writeHead(503).end();
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin !== previewOrigin)
        return res.writeHead(403).end();
      proxy(req, res, url, access);
    } catch {
      if (res.headersSent) res.destroy();
      else res.writeHead(503).end();
    }
  });
}

async function control(kind, token) {
  const response = await fetch("http://127.0.0.1:3000/api/code-editor-preview-access", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(3500),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, token })
  });
  return response.ok ? response.json() : null;
}

if (require.main === module) {
  createGateway({
    adminOrigin: process.env.EDITOR_PREVIEW_ADMIN_ORIGIN,
    previewOrigin: process.env.EDITOR_PREVIEW_ORIGIN,
    control
  }).listen(3417, "127.0.0.1");
}
module.exports = { createGateway, isSandboxAddress };
