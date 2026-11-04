"use strict";
const http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { pipeline } = require("node:stream/promises");
const { Transform } = require("node:stream");
const { installerPublicResponse } = require("./installer-public");
const { installerRegistryResponse } = require("./installer-registry");
const ROOT = "/srv/ismd5-build-center/public",
  DB = "/var/lib/ismd5-build-center/auth.json",
  DOMAIN = "https://test.quangit.pro";
const random = () => crypto.randomBytes(24).toString("hex");
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const passhash = (p, s) => crypto.scryptSync(p, s, 64).toString("hex");
const equal = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.length === b.length &&
  crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const escape = s =>
  String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
if (process.argv[2] === "init") {
  if (!fs.existsSync(DB)) {
    const raw = fs.readFileSync("/root/.ismd5-build-center-credentials", "utf8");
    const pwd = raw.match(/^PASSWORD=(.*)$/m)?.[1];
    if (!pwd) throw Error("No initial password");
    const salt = random();
    fs.writeFileSync(DB, JSON.stringify({ username: "builder", salt, hash: passhash(pwd, salt), sessions: {} }), {
      mode: 0o600
    });
    console.log("Account initialized with scrypt hash");
  } else console.log("Account already initialized");
  process.exit(0);
}
const db = JSON.parse(fs.readFileSync(DB, "utf8"));
db.sessions ||= {};
function save() {
  const temp = DB + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(db), { mode: 0o600 });
  fs.renameSync(temp, DB);
}
function cookies(req) {
  return Object.fromEntries(
    (req.headers.cookie || "")
      .split(";")
      .map(v => v.trim().split("=").slice(0, 2))
      .filter(v => v.length === 2)
  );
}
function session(req) {
  const token = cookies(req).bc_session;
  if (!token || !/^[a-f0-9]{48}$/.test(token)) return null;
  const key = sha(token),
    entry = db.sessions[key];
  return entry && entry.expires > Date.now() ? { key, ...entry } : null;
}
function baseHeaders(res, type = "text/html; charset=utf-8") {
  res.setHeader("Content-Type", type);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
  );
}
function send(res, status, body, type) {
  baseHeaders(res, type);
  res.writeHead(status);
  res.end(body);
}
function redirect(res, to, cookie) {
  if (cookie) res.setHeader("Set-Cookie", cookie);
  baseHeaders(res);
  res.writeHead(303, { Location: to });
  res.end();
}
const clear = "bc_session=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0";
const attempts = new Map();
function layout(title, content) {
  return (
    '<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex,nofollow"><title>' +
    escape(title) +
    " · Build Center</title>" +
    '<link rel="stylesheet" href="/assets/plugins.bundle.css"><link rel="stylesheet" href="/assets/style.bundle.css">' +
    "<style>body{background:#f5f8fa;min-height:100vh}.auth{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}" +
    ".panel{background:#fff;border-radius:16px;width:100%;max-width:430px;padding:38px;box-shadow:0 14px 50px #23334b17}" +
    ".form-control{min-height:47px}.footer{color:#a1a5b7;font-size:12px;text-align:center;margin-top:26px}" +
    "@media(max-width:480px){.auth{align-items:start;padding-top:35px}.panel{padding:24px 20px;box-shadow:none}}</style></head>" +
    '<body><div class="auth"><div class="panel"><div class="fs-2hx fw-bolder text-primary mb-2">⬢</div>' +
    '<div class="fs-2 fw-bolder mb-1">ismd5 Build Center</div><p class="text-gray-500 fs-7 mb-8">VPS2 · Khu vực riêng tư</p>' +
    content +
    '<div class="footer">test.quangit.pro · HTTPS</div></div></div></body></html>'
  );
}
function loginHtml(nonce, msg = "", error = false) {
  const warn = msg
    ? '<div class="alert ' + (error ? "alert-danger" : "alert-success") + '">' + escape(msg) + "</div>"
    : "";
  return layout(
    "Đăng nhập",
    '<h1 class="fs-2 fw-bold mb-6">Đăng nhập</h1>' +
      warn +
      '<form action="/login" method="post" autocomplete="on"><input type="hidden" name="csrf" value="' +
      nonce +
      '">' +
      '<label class="form-label fw-semibold">Tên đăng nhập</label><input class="form-control form-control-solid mb-5" name="username" autocomplete="username" value="builder" required>' +
      '<label class="form-label fw-semibold">Mật khẩu</label><input type="password" class="form-control form-control-solid mb-5" name="password" autocomplete="current-password" required>' +
      '<label class="form-check form-check-custom form-check-solid mb-7"><input class="form-check-input" name="remember" type="checkbox" value="yes" checked>' +
      '<span class="form-check-label">Ghi nhớ đăng nhập (30 ngày)</span></label>' +
      '<button class="btn btn-primary w-100" type="submit">Đăng nhập</button></form>' +
      '<p class="fs-8 text-gray-500 mt-5">Trình duyệt có thể đề nghị lưu mật khẩu.</p>'
  );
}
function changeHtml(csrf, msg = "", error = false) {
  const warn = msg
    ? '<div class="alert ' + (error ? "alert-danger" : "alert-success") + '">' + escape(msg) + "</div>"
    : "";
  return layout(
    "Đổi mật khẩu",
    '<a class="text-primary fw-semibold" href="/">← Trở lại</a><h1 class="fs-2 fw-bold my-6">Đổi mật khẩu</h1>' +
      warn +
      '<form action="/password" method="post"><input type="hidden" name="csrf" value="' +
      csrf +
      '">' +
      '<label class="form-label fw-semibold">Mật khẩu hiện tại</label><input class="form-control form-control-solid mb-5" name="current" type="password" autocomplete="current-password" required>' +
      '<label class="form-label fw-semibold">Mật khẩu mới</label><input class="form-control form-control-solid mb-2" name="next" type="password" autocomplete="new-password" minlength="10" maxlength="128" required>' +
      '<div class="form-text mb-5">Tối thiểu 10 ký tự</div>' +
      '<label class="form-label fw-semibold">Nhập lại mật khẩu mới</label><input class="form-control form-control-solid mb-7" name="confirm" type="password" autocomplete="new-password" minlength="10" required>' +
      '<button class="btn btn-primary w-100" type="submit">Lưu mật khẩu mới</button></form>'
  );
}
function showLogin(res, msg = "", error = false, status = 200) {
  const nonce = random();
  res.setHeader("Set-Cookie", "bc_login=" + nonce + "; Path=/login; Secure; HttpOnly; SameSite=Strict; Max-Age=600");
  send(res, status, loginHtml(nonce, msg, error));
}
async function form(req) {
  if (!(req.headers["content-type"] || "").startsWith("application/x-www-form-urlencoded"))
    throw Error("Invalid form type");
  let size = 0,
    chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 16384) throw Error("Form too large");
    chunks.push(c);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")));
}
function sendFile(req, res, filename, type, download = false) {
  if (!fs.existsSync(filename)) return send(res, 404, "Không tìm thấy");
  const st = fs.statSync(filename);
  if (!st.isFile()) return send(res, 404, "Không tìm thấy");
  baseHeaders(res, type);
  let start = 0,
    end = st.size - 1,
    code = 200;
  if (download) {
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Disposition", 'attachment; filename="' + path.basename(filename) + '"');
    const m = (req.headers.range || "").match(/^bytes=(\d+)-(\d*)$/);
    if (m) {
      start = Number(m[1]);
      end = m[2] ? Number(m[2]) : end;
      if (start >= st.size || end < start) {
        res.writeHead(416, { "Content-Range": "bytes */" + st.size });
        return res.end();
      }
      end = Math.min(end, st.size - 1);
      code = 206;
      res.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + st.size);
    }
  }
  res.setHeader("Content-Length", end - start + 1);
  res.writeHead(code);
  if (req.method === "HEAD") return res.end();
  const stream = fs.createReadStream(filename, { start, end });
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

const ARTIFACTS = "/opt/ismd5/artifacts",
  UPLOADS = path.join(ARTIFACTS, "uploads");
const AAPT = "/opt/android-sdk/build-tools/35.0.0/aapt";
const MAX_FILE = 1024 * 1024 * 1024,
  RESERVE = 2 * 1024 * 1024 * 1024;
const STATS = "/var/lib/ismd5-build-center/download-stats.json";
const EXTENSIONS = new Set(
  "apk aab jpg jpeg png webp gif bmp heic mp4 webm mov mkv avi m4v mp3 wav flac m4a ogg aac pdf txt md csv doc docx xls xlsx ppt pptx rtf odt ods zip 7z rar tar gz jar json xml log bin iso".split(
    " "
  )
);
const MIMES = {
  apk: "application/vnd.android.package-archive",
  aab: "application/octet-stream",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  pdf: "application/pdf",
  txt: "text/plain; charset=utf-8",
  csv: "text/csv",
  json: "application/json",
  zip: "application/zip",
  jar: "application/java-archive"
};
function json(res, status, value) {
  send(res, status, JSON.stringify(value), "application/json; charset=utf-8");
}
function refreshCatalog() {
  execFileSync("/usr/local/bin/ismd5-publish-apk", [], { timeout: 120000, stdio: "pipe" });
}
function catalog() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "builds.json"), "utf8"));
}
function cleanName(encoded) {
  if (typeof encoded !== "string" || encoded.length > 900) throw Error("Tên tệp không hợp lệ");
  let input = decodeURIComponent(encoded);
  if (input.includes("/") || input.includes("\\") || input.includes("\0")) throw Error("Tên tệp không hợp lệ");
  const match = input.match(/\.([A-Za-z0-9]{1,7})$/);
  if (!match) throw Error("Định dạng tệp chưa được hỗ trợ");
  const ext = match[1].toLowerCase();
  if (!EXTENSIONS.has(ext)) throw Error("Định dạng này chưa được hỗ trợ");
  let stem = input
    .slice(0, -match[0].length)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 105);
  if (!stem) stem = "file";
  return stem + "." + ext;
}
function availableName(name) {
  const extension = path.extname(name),
    base = name.slice(0, -extension.length);
  let result = name,
    i = 2;
  while (fs.existsSync(path.join(ARTIFACTS, result)) || fs.existsSync(path.join(UPLOADS, result)))
    result = base + "-" + i++ + extension;
  return result;
}
function fileTypeValid(file, extension) {
  const fd = fs.openSync(file, "r"),
    head = Buffer.alloc(16);
  try {
    fs.readSync(fd, head, 0, head.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (["apk", "aab", "zip", "jar", "docx", "xlsx", "pptx", "odt", "ods"].includes(extension))
    return head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (extension === "pdf") return head.subarray(0, 5).toString() === "%PDF-";
  if (extension === "png") return head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (["jpg", "jpeg"].includes(extension)) return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (extension === "gif") return head.toString("ascii", 0, 3) === "GIF";
  if (extension === "webp") return head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP";
  if (["mp4", "mov", "m4v"].includes(extension)) return head.toString("ascii", 4, 8) === "ftyp";
  if (extension === "webm") return head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return true;
}
async function uploadFile(req, res, session) {
  if (!equal(req.headers["x-csrf-token"], session.csrf))
    return json(res, 403, { message: "Phiên hết hạn, hãy tải lại trang." });
  if (req.headers["content-type"] !== "application/octet-stream")
    return json(res, 415, { message: "Định dạng yêu cầu không hợp lệ." });
  let name;
  try {
    name = cleanName(req.headers["x-file-name"]);
  } catch (err) {
    return json(res, 400, { message: err.message });
  }
  const declared = req.headers["content-length"] == null ? null : Number(req.headers["content-length"]);
  if (declared !== null && (!Number.isFinite(declared) || declared < 1 || declared > MAX_FILE))
    return json(res, 413, { message: "Dung lượng file vượt giới hạn 1 GB." });
  const stats = fs.statfsSync(UPLOADS);
  if (stats.bavail * stats.bsize < RESERVE + (declared || MAX_FILE))
    return json(res, 507, { message: "VPS2 không đủ dung lượng để lưu file." });
  const dest = availableName(name),
    temp = path.join(UPLOADS, ".incoming-" + crypto.randomUUID() + ".part");
  let bytes = 0;
  try {
    const guard = new Transform({
      transform(chunk, enc, done) {
        bytes += chunk.length;
        if (bytes > MAX_FILE) {
          const err = Error("File quá 1 GB.");
          err.status = 413;
          done(err);
        } else done(null, chunk);
      }
    });
    await pipeline(req, guard, fs.createWriteStream(temp, { flags: "wx", mode: 0o600 }));
    if (bytes < 1 || (declared !== null && bytes !== declared)) throw Error("File tải lên chưa hoàn chỉnh.");
    const ext = path.extname(dest).slice(1);
    if (!fileTypeValid(temp, ext)) throw Error("File không khớp với định dạng khai báo.");
    if (ext === "apk") {
      let report;
      try {
        report = execFileSync(AAPT, ["dump", "badging", temp], {
          encoding: "utf8",
          timeout: 30000,
          maxBuffer: 2 * 1024 * 1024
        });
      } catch {
        throw Error("APK không hợp lệ hoặc thiếu AndroidManifest.xml.");
      }
      if (!/^package: name='[^']+' versionCode='[^']+' versionName='[^']+'/m.test(report))
        throw Error("Không đọc được thông tin Android APK.");
    }
    fs.chmodSync(temp, 0o644);
    fs.renameSync(temp, path.join(UPLOADS, dest));
    refreshCatalog();
    return json(res, 201, { success: true, name: dest, message: "Tải lên thành công." });
  } catch (err) {
    console.error("File upload:", err.message);
    return json(res, err.status || 400, { message: err.status === 413 ? "File vượt quá 1 GB." : err.message });
  } finally {
    try {
      fs.unlinkSync(temp);
    } catch {}
  }
}
function deleteFile(req, res, session) {
  return form(req).then(body => {
    if (!equal(body.csrf, session.csrf)) return send(res, 403, "Phiên không hợp lệ.");
    const name = body.name;
    if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/.test(name))
      return send(res, 400, "Tên file không hợp lệ.");
    const row = catalog().find(item => item.name === name);
    if (!row) return send(res, 404, "File không tồn tại.");
    const target = path.join(row.source === "upload" ? UPLOADS : ARTIFACTS, name);
    if (!fs.existsSync(target) || !fs.lstatSync(target).isFile()) return send(res, 404, "File không tồn tại.");
    fs.unlinkSync(target);
    refreshCatalog();
    delete downloadStats.total[name];
    for (const key of Object.keys(downloadStats.recent)) if (key.endsWith(":" + name)) delete downloadStats.recent[key];
    saveStats();
    return redirect(res, "/");
  });
}
let downloadStats = { total: {}, recent: {} };
try {
  downloadStats = JSON.parse(fs.readFileSync(STATS, "utf8"));
  downloadStats.total ||= {};
  downloadStats.recent ||= {};
} catch {}
function saveStats() {
  const temp = STATS + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(downloadStats), { mode: 0o600 });
  fs.renameSync(temp, STATS);
}
function recordDownload(name, session) {
  const now = Date.now(),
    key = session.key + ":" + name;
  if (now - (downloadStats.recent[key] || 0) < 10 * 60 * 1000) return;
  downloadStats.total[name] = (downloadStats.total[name] || 0) + 1;
  downloadStats.recent[key] = now;
  for (const [k, v] of Object.entries(downloadStats.recent))
    if (now - v > 10 * 60 * 1000) delete downloadStats.recent[k];
  saveStats();
}
function download(req, res, name, session) {
  const row = catalog().find(item => item.name === name);
  if (!row) return send(res, 404, "File không có trong danh sách.");
  const file = path.join(row.source === "upload" ? UPLOADS : ARTIFACTS, name);
  if (!fs.existsSync(file) || !fs.lstatSync(file).isFile()) return send(res, 404, "File không tồn tại.");
  if (req.method === "GET") recordDownload(name, session);
  return sendFile(req, res, file, MIMES[path.extname(name).slice(1).toLowerCase()] || "application/octet-stream", true);
}
function diskInfo() {
  const stat = fs.statfsSync("/", { bigint: true });
  const block = Number(stat.bsize);
  const total = Number(stat.blocks) * block;
  const used = Number(stat.blocks - stat.bfree) * block;
  const available = Number(stat.bavail) * block;
  // Match the percentage shown by df: filesystem reserve is not user-available.
  const percent = used + available > 0 ? Math.round((used * 100) / (used + available)) : 0;
  return {
    total,
    used,
    available,
    percent,
    level: percent >= 90 ? "danger" : percent >= 80 ? "warning" : "success",
    updatedAt: new Date().toISOString(),
    mount: "/"
  };
}

// Public, strictly scoped OTA feeds; no access to arbitrary user uploads.
const OTA_APPS = Object.freeze({
  native: { packageName: "com.ismd5.app", pattern: /^ismd5-native-[0-9]+\.[0-9]+\.[0-9]+-morphe-debug\.apk$/ },
  notifyvn: { packageName: "com.ismd5.notifyvn", pattern: /^notifyvn-[0-9]+\.[0-9]+\.[0-9]+-debug\.apk$/ },
  "android-agent": {
    packageName: "com.ismd5.agent",
    pattern: /^ismd5-android-agent-[0-9]+\.[0-9]+\.[0-9]+-debug\.apk$/
  }
});
function latestUpdate(app) {
  const matches = catalog().filter(
    x =>
      x.group === "apk" &&
      x.source === "build" &&
      x.package === app.packageName &&
      app.pattern.test(x.name) &&
      Number.isSafeInteger(Number(x.code)) &&
      Number(x.code) > 0
  );
  return matches.sort((a, b) => Number(b.code) - Number(a.code))[0] || null;
}
function updateResponse(req, res, p) {
  const match = p.match(/^\/api\/updates\/(notifyvn|android-agent|native)\/(latest\.json|[^/]+\.apk)$/);
  if (!match) return false;
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const app = OTA_APPS[match[1]],
    file = match[2],
    prefix = "/api/updates/" + match[1] + "/";
  if (file === "latest.json") {
    const row = latestUpdate(app);
    if (!row) {
      send(res, 404, "No update published");
      return true;
    }
    const payload = JSON.stringify({
      schemaVersion: 1,
      packageName: app.packageName,
      versionCode: Number(row.code),
      versionName: row.version,
      apkUrl: DOMAIN + prefix + row.name,
      sha256: row.sha256,
      sizeBytes: row.bytes,
      notes: "Bản thử nghiệm APK từ VPS2"
    });
    baseHeaders(res, "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=120");
    res.writeHead(200);
    res.end(req.method === "HEAD" ? "" : payload);
    return true;
  }
  if (!app.pattern.test(file)) {
    send(res, 404, "Invalid update");
    return true;
  }
  const row = catalog().find(
    x => x.name === file && x.package === app.packageName && x.group === "apk" && x.source === "build"
  );
  if (!row) {
    send(res, 404, "Update not found");
    return true;
  }
  sendFile(req, res, path.join(ARTIFACTS, file), "application/vnd.android.package-archive", true);
  return true;
}
function hotUpdateResponse(req, res, p) {
  const match = p.match(/^\/api\/hot-updates\/(notifyvn|android-agent)\/latest\.json$/);
  if (!match) return false;
  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, "Method not allowed");
    return true;
  }
  const file = path.join("/opt/ismd5/build-center/hot-updates", match[1], "latest.json");
  if (!fs.existsSync(file)) {
    send(res, 404, "No hot update");
    return true;
  }
  const st = fs.statSync(file);
  if (!st.isFile() || st.size > 8192) {
    send(res, 503, "Hot release unavailable");
    return true;
  }
  baseHeaders(res, "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Length", st.size);
  res.writeHead(200);
  res.end(req.method === "HEAD" ? "" : fs.readFileSync(file));
  return true;
}
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, "http://localhost"),
      p = u.pathname,
      m = req.method;
    if (installerPublicResponse(req, res, p)) return;
    if (installerRegistryResponse(req, res, p)) return;
    if (hotUpdateResponse(req, res, p)) return;
    if (updateResponse(req, res, p)) return;
    if (
      ["GET", "HEAD"].includes(m) &&
      [
        "/assets/style.bundle.css",
        "/assets/plugins.bundle.css",
        "/assets/plugins.bundle.js",
        "/assets/build-center.js",
        "/assets/build-center.css"
      ].includes(p)
    )
      return sendFile(
        req,
        res,
        path.join(ROOT, p),
        p.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8"
      );
    if (m === "GET" && p === "/login") {
      if (session(req)) return redirect(res, "/");
      return showLogin(res, u.searchParams.has("changed") ? "Đổi mật khẩu thành công, hãy đăng nhập lại." : "");
    }
    if (m === "POST" && p === "/login") {
      // A valid double-submit login nonce or authenticated per-session CSRF token is required below.
      const b = await form(req),
        ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress)
          .split(",")[0]
          .trim();
      if (!equal(b.csrf, cookies(req).bc_login)) return showLogin(res, "Phiên đăng nhập hết hạn.", true, 403);
      const a = attempts.get(ip);
      if (a && a.expires > Date.now() && a.count >= 8) return showLogin(res, "Thử lại sau 10 phút.", true, 429);
      if (
        !equal(b.username, db.username) ||
        typeof b.password !== "string" ||
        b.password.length > 128 ||
        !equal(passhash(b.password, db.salt), db.hash)
      ) {
        if (!a || a.expires < Date.now()) attempts.set(ip, { count: 1, expires: Date.now() + 600000 });
        else a.count++;
        return showLogin(res, "Tên đăng nhập hoặc mật khẩu không đúng.", true, 401);
      }
      attempts.delete(ip);
      const token = random(),
        remember = b.remember === "yes",
        now = Date.now();
      db.sessions[sha(token)] = { expires: now + (remember ? 30 * 86400000 : 12 * 3600000), csrf: random() };
      for (const [k, v] of Object.entries(db.sessions)) if (v.expires < now) delete db.sessions[k];
      save();
      return redirect(
        res,
        "/",
        "bc_session=" + token + "; Path=/; HttpOnly; Secure; SameSite=Strict" + (remember ? "; Max-Age=2592000" : "")
      );
    }
    const s = session(req);
    if (!s) {
      if (m === "GET" && p === "/") return redirect(res, "/login");
      return send(res, 401, "Bạn cần đăng nhập.");
    }
    if (m === "POST" && (p === "/api/apks/upload" || p === "/api/files/upload")) return await uploadFile(req, res, s);
    if (m === "POST" && (p === "/api/apks/delete" || p === "/api/files/delete")) return await deleteFile(req, res, s);
    if (m === "GET" && p === "/password") return send(res, 200, changeHtml(s.csrf));
    if (m === "POST" && (p === "/password" || p === "/logout")) {
      // A valid double-submit login nonce or authenticated per-session CSRF token is required below.
      const b = await form(req);
      if (!equal(b.csrf, s.csrf)) return send(res, 403, "Phiên xác thực không hợp lệ.");
      if (p === "/logout") {
        delete db.sessions[s.key];
        save();
        return redirect(res, "/login", clear);
      }
      if (
        typeof b.next !== "string" ||
        typeof b.current !== "string" ||
        b.next.length < 10 ||
        b.next.length > 128 ||
        b.next !== b.confirm ||
        !equal(passhash(b.current, db.salt), db.hash)
      )
        return send(res, 400, changeHtml(s.csrf, "Mật khẩu hiện tại hoặc mật khẩu mới không hợp lệ.", true));
      db.salt = random();
      db.hash = passhash(b.next, db.salt);
      db.sessions = {};
      save();
      return redirect(res, "/login?changed=1", clear);
    }
    if (["GET", "HEAD"].includes(m)) {
      if (p === "/") {
        const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8").replaceAll("__CSRF__", s.csrf);
        return send(res, 200, m === "HEAD" ? "" : html);
      }
      if (p === "/builds.json")
        return sendFile(req, res, path.join(ROOT, "builds.json"), "application/json; charset=utf-8");
      if (p === "/api/disk") return json(res, 200, diskInfo());
      if (p === "/api/stats") return json(res, 200, downloadStats.total);
      if (/^\/downloads\/[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/.test(p)) return download(req, res, path.basename(p), s);
    }
    return send(res, 404, "Không tìm thấy");
  } catch (err) {
    console.error("Request error:", err.message);
    if (!res.headersSent) send(res, 500, "Máy chủ gặp lỗi.");
    else res.destroy();
  }
});
server.listen(8787, "127.0.0.1", () => console.log("Build Center running on 127.0.0.1:8787"));
