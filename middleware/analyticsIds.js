/**
 * Cấp và duy trì visitor_id / session_id (cookie) cho hệ thống thống kê truy cập.
 */
const crypto = require("crypto");

function generateId() {
  return crypto.randomUUID();
}

function getCookie(req, name) {
  const cookies = req.headers.cookie;
  if (!cookies) return null;
  for (const part of cookies.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) {
      try {
        return decodeURIComponent(value.join("="));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge,
    path: "/"
  };
}

function validId(value) {
  return typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
}

function getVisitorId(req, res) {
  let visitorId = getCookie(req, "visitor_id");
  if (!validId(visitorId)) visitorId = generateId();
  res.cookie("visitor_id", visitorId, cookieOptions(1000 * 60 * 60 * 24 * 365));
  return visitorId;
}

function getSessionId(req, res) {
  let sessionId = getCookie(req, "session_id");
  if (!validId(sessionId)) sessionId = generateId();
  // Sliding 30-minute analytics session.
  res.cookie("session_id", sessionId, cookieOptions(1000 * 60 * 30));
  return sessionId;
}

module.exports = { getCookie, getVisitorId, getSessionId };
