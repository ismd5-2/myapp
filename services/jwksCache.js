/**
 * Cache JWKS của nhà cung cấp danh tính (Google, GitHub OIDC, …).
 *
 * Trước đây mỗi lần callback đăng nhập Google đều tải lại toàn bộ bộ khoá công khai.
 * Hệ quả: một sự cố/chậm của Google biến thành chậm hoặc lỗi đăng nhập của mình, và
 * mỗi lượt đăng nhập sinh thêm một request ra ngoài.
 *
 * Nguyên tắc:
 *   - Cache theo URL, TTL mặc định 1 giờ (hoặc `ttlMs` từ JSON nếu có).
 *     HTTP Cache-Control/Expires chưa được đọc bởi authHttp.json.
 *   - Chỉ một request đang bay cho mỗi URL (single-flight) để tránh bão request.
 *   - `kid` chưa có trong cache -> tải lại ĐÚNG MỘT lần, phòng trường hợp nhà cung cấp xoay khoá.
 *   - Tuyệt đối không cache lỗi: nếu tải hỏng thì lần sau thử lại.
 *   - Chỉ chấp nhận URL https tuyệt đối để không thành SSRF.
 */
const http = require("./authHttp");

const DEFAULT_TTL_MS = 60 * 60 * 1000;
const cache = new Map();
const inflight = new Map();

function assertUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("jwks_invalid_url");
  }
  if (parsed.protocol !== "https:") throw new Error("jwks_invalid_url");
  return parsed.href;
}

/** TTL từ JSON ttlMs hoặc fallback, giới hạn 5 phút–24 giờ; không đọc HTTP response headers. */
function ttlFrom(data, fallbackTtlMs) {
  const min = 5 * 60 * 1000;
  const max = 24 * 60 * 60 * 1000;
  const raw = Number(data?.ttlMs);
  const value = Number.isFinite(raw) && raw > 0 ? raw : fallbackTtlMs;
  return Math.min(max, Math.max(min, value));
}

async function fetchKeys(url, { ttlMs = DEFAULT_TTL_MS, validate } = {}) {
  const data = await http.json(url);
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  if (!keys.length || keys.length > 50) throw new Error("jwks_invalid_shape");
  if (validate) validate(keys);
  return { keys, until: Date.now() + ttlFrom(data, ttlMs) };
}

async function keys(url, options = {}) {
  const target = assertUrl(url);
  const now = Date.now();
  const hit = cache.get(target);
  if (hit && now < hit.until) return hit.keys;

  if (inflight.has(target)) return inflight.get(target);

  const pending = fetchKeys(target, options)
    .then(entry => {
      cache.set(target, entry);
      return entry.keys;
    })
    .finally(() => inflight.delete(target));
  inflight.set(target, pending);
  return pending;
}

/** Lấy khoá theo `kid`; nếu không thấy thì làm mới cache đúng một lần. */
async function key(url, kid, options = {}) {
  const find = list => list.find(item => item.kid === kid) || null;
  const cached = find(await keys(url, options));
  if (cached) return cached;
  cache.delete(assertUrl(url));
  return find(await keys(url, options));
}

/** Dùng cho test hoặc khi admin đổi cấu hình nhà cung cấp. */
function clear(url) {
  if (url) {
    cache.delete(assertUrl(url));
    return;
  }
  cache.clear();
}

function status() {
  const now = Date.now();
  return [...cache.entries()].map(([url, entry]) => ({
    url,
    keys: entry.keys.length,
    expiresAt: entry.until,
    expired: now >= entry.until
  }));
}

module.exports = { keys, key, clear, status, DEFAULT_TTL_MS };
