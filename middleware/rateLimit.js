/**
 * Rate limit đơn giản kiểu "fixed window", lưu trong bộ nhớ tiến trình.
 *
 * Hạn chế đã biết (ghi rõ để người vận hành nắm được):
 *   - State nằm trong RAM: chạy nhiều instance thì mỗi instance có quota riêng, restart là mất.
 *     Khi scale ngang cần chuyển `stores` sang Redis/Mongo.
 *   - Cửa sổ cố định (không trượt) nên tại ranh giới cửa sổ có thể cho qua tối đa 2*max.
 *
 * Hai chế độ khoá đếm:
 *   - Mặc định: theo IP  -> chống một máy spam nhiều tài khoản.
 *   - `keyBy(req)`: theo giá trị tuỳ ý (ví dụ email đăng nhập)
 *                   -> chống nhiều IP cùng dò mật khẩu một tài khoản (password spraying).
 */
const AppError = require("../services/appError");

const stores = new Map();
const MAX_KEYS = 50_000;
let sweepCounter = 0;

/** Khoá đếm mặc định: scope + địa chỉ IP của client. */
function clientKey(req, scope) {
  return `${scope}:${req.ip || req.socket?.remoteAddress || "unknown"}`;
}

/** Dọn định kỳ các bản ghi đã hết hạn (cứ 250 request quét một lần cho rẻ). */
function sweep(now) {
  if (++sweepCounter % 250 !== 0) return;
  for (const [key, value] of stores) if (value.resetAt <= now) stores.delete(key);
}

/** Định dạng thời gian chờ còn lại thành "m:ss" để hiển thị cho người dùng. */
function formatWait(seconds) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes > 0
    ? `${minutes}:${String(rest).padStart(2, "0")}`
    : `0:${String(rest).padStart(2, "0")}`;
}

/**
 * @param {object}   options
 * @param {number}   options.windowMs  Độ dài cửa sổ (ms).
 * @param {number}   options.max       Số request tối đa trong một cửa sổ.
 * @param {string}   options.scope     Tên nhóm quota (tách biệt giữa các endpoint).
 * @param {function} [options.keyBy]   Hàm (req) => string|null để đếm theo khoá khác IP.
 *                                     Trả về null/"" thì bỏ qua (không giới hạn).
 */
function rateLimit({ windowMs = 60_000, max = 60, scope = "global", keyBy = null } = {}) {
  return (req, res, next) => {
    const now = Date.now();
    sweep(now);

    let key;
    if (keyBy) {
      const value = keyBy(req);
      if (!value) return next(); // Không xác định được khoá -> để lớp giới hạn theo IP lo.
      key = `${scope}:${value}`;
    } else {
      key = clientKey(req, scope);
    }

    let state = stores.get(key);
    if (!state || state.resetAt <= now) state = { count: 0, resetAt: now + windowMs };

    // Chạm trần bộ nhớ: từ chối client MỚI thay vì để Map phình vô hạn.
    if (!stores.has(key) && stores.size >= MAX_KEYS) {
      return next(new AppError(429, "errors.rate_limited", { wait: "1:00" }));
    }

    state.count += 1;
    stores.set(key, state);

    const remaining = Math.max(0, max - state.count);
    res.set("RateLimit-Limit", String(max));
    res.set("RateLimit-Remaining", String(remaining));
    res.set("RateLimit-Reset", String(Math.ceil(state.resetAt / 1000)));

    if (state.count > max) {
      const retryAfter = Math.max(1, Math.ceil((state.resetAt - now) / 1000));
      res.set("Retry-After", String(retryAfter));
      return next(new AppError(429, "errors.rate_limited", { wait: formatWait(retryAfter) }));
    }
    next();
  };
}

/** Dùng cho test: xoá sạch bộ đếm. */
rateLimit.reset = () => stores.clear();

module.exports = rateLimit;
