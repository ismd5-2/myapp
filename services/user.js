/**
 * Cache người dùng trong bộ nhớ (LRU + TTL) và hàm createSafeUser lọc sạch field bí mật
 * trước khi dữ liệu đi ra ngoài (API, view, socket).
 */
const User = require("../models/User");
const cache = require("./cache");

const CACHE_NAMESPACE = "users";
cache.configure(CACHE_NAMESPACE, { ttlMs: 5 * 60 * 1000, maxEntries: 5000 });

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
    archivedAt: source.archivedAt || null,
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

function set(user) {
  if (!user?._id) return null;
  const safeUser = createSafeUser(user);
  cache.set(CACHE_NAMESPACE, String(safeUser._id), safeUser);
  return safeUser;
}

function remove(userId) {
  if (!userId) return;
  cache.remove(CACHE_NAMESPACE, String(userId));
}

function clear() {
  cache.clear(CACHE_NAMESPACE);
}

async function getById(userId) {
  if (!userId) return null;

  const key = String(userId);
  const value = await cache.remember(
    CACHE_NAMESPACE,
    key,
    async () => {
      const user = await User.findById(userId)
        .select(
          "_id name username email avatar role status active archivedAt permissions accountControl settings emailVerification"
        )
        .lean();
      return user ? createSafeUser(user) : undefined;
    },
    { distributed: true }
  );
  return value || null;
}

module.exports = {
  getById,
  set,
  remove,
  clear,
  createSafeUser
};
