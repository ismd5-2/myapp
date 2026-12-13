const { createHmac, randomBytes, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");
const derive = promisify(scrypt);
const COOKIE = "qit_album";
const TTL_MS = 8 * 60 * 60 * 1000;

const validPassword = password => typeof password === "string" && password.length >= 4 && password.length <= 128;

async function hash(password) {
  const salt = randomBytes(16).toString("hex");
  return salt + "." + (await derive(password, salt, 32)).toString("hex");
}

async function verify(password, passwordHash) {
  if (!validPassword(password)) return false;
  const [salt, expected] = passwordHash.split(".");
  if (!salt || !expected) return false;
  return timingSafeEqual(await derive(password, salt, 32), Buffer.from(expected, "hex"));
}

function signature(album, expires) {
  return createHmac("sha256", Buffer.from(album.shareKey, "hex")).update(expires).digest("hex");
}

function allowed(req, album) {
  if (!album.passwordHash) return true;
  const value = req.cookies?.[COOKIE];
  if (typeof value !== "string" || !/^\d{13}\.[a-f\d]{64}$/.test(value) || !album.shareKey) return false;
  const [expires, signed] = value.split(".");
  return Number(expires) > Date.now() && timingSafeEqual(Buffer.from(signed), Buffer.from(signature(album, expires)));
}

function grant(req, res, album) {
  const expires = String(Date.now() + TTL_MS);
  res.cookie(COOKIE, expires + "." + signature(album, expires), {
    path: "/share/album/" + album.slug,
    maxAge: TTL_MS,
    httpOnly: true,
    secure: req.secure || process.env.NODE_ENV === "production",
    sameSite: "lax"
  });
}

module.exports = { validPassword, hash, verify, allowed, grant };
