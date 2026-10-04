/**
 * Cache người dùng trong bộ nhớ (LRU + TTL) và hàm createSafeUser lọc sạch field bí mật
 * trước khi dữ liệu đi ra ngoài (API, view, socket).
 */
const User = require("../models/User");

const CACHE_TTL = 5 * 60 * 1000;
const MAX_CACHE_SIZE = 5000;
const cache = new Map();

function createSafeUser(user) {
  if (!user) return null;

  const source = typeof user.toObject === "function" ? user.toObject() : user;

  // Bản sao sâu để không chạm vào document gốc của Mongoose khi xoá field nhạy cảm.
  const settings = source.settings ? JSON.parse(JSON.stringify(source.settings)) : {};
  if (settings.f2a) {
    // Ba field này đều là `select: false` trong schema, nhưng các luồng 2FA
    // (confirmTwoFactorSetup / disableTwoFactor) chủ động `select("+...")` rồi gọi set(),
    // nên phải xoá thủ công ở đây, nếu không chúng sẽ nằm trong cache và lọt ra
    // qua GET /api/auth/me cũng như res.locals.user khi render view.
    delete settings.f2a.secret;
    delete settings.f2a.pendingSecret;
    delete settings.f2a.recoveryCodeHashes;
    delete settings.f2a.lastUsedCounter;
  }

  return {
    _id: source._id,
    name: source.name,
    username: source.username || null,
    email: source.email,
    avatar: source.avatar || "",
    role: source.role,
    status: source.status || "active",
    active: source.active !== false,
    permissions: source.permissions || { login: true },
    accountControl: {
      lockedUntil: source.accountControl?.lockedUntil || null,
      forcePasswordChange: source.accountControl?.forcePasswordChange === true
    },
    settings,
    emailVerification: source.emailVerification || {
      verified: false,
      verifiedAt: null
    }
  };
}

function isValid(entry) {
  return Boolean(entry && Date.now() - entry.cachedAt < CACHE_TTL);
}

function removeOldest() {
  while (cache.size > MAX_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    cache.delete(oldestKey);
  }
}

function set(user) {
  if (!user?._id) return null;

  const safeUser = createSafeUser(user);
  const key = String(safeUser._id);

  cache.delete(key);
  cache.set(key, {
    user: safeUser,
    cachedAt: Date.now()
  });

  removeOldest();
  return safeUser;
}

function remove(userId) {
  if (!userId) return;
  cache.delete(String(userId));
}

function clear() {
  cache.clear();
}

async function getById(userId) {
  if (!userId) return null;

  const key = String(userId);
  const cached = cache.get(key);

  if (cached && isValid(cached)) {
    cache.delete(key);
    cache.set(key, cached);
    return cached.user;
  }

  if (cached) cache.delete(key);

  const user = await User.findById(userId)
    .select("_id name username email avatar role status active permissions accountControl settings emailVerification")
    .lean();

  if (!user) return null;
  return set(user);
}

module.exports = {
  getById,
  set,
  remove,
  clear,
  createSafeUser
};
