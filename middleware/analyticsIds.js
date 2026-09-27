const crypto = require("crypto");

function generateId() {
  return crypto.randomUUID();
}

function getCookie(req, name) {
  const cookies = req.headers.cookie;

  if (!cookies) {
    return null;
  }

  const parts = cookies.split(";");

  for (const part of parts) {
    const [key, ...value] = part.trim().split("=");

    if (key === name) {
      return decodeURIComponent(value.join("="));
    }
  }

  return null;
}

function getVisitorId(req, res) {
  let visitorId = getCookie(req, "visitor_id");

  if (!visitorId) {
    visitorId = generateId();

    res.cookie("visitor_id", visitorId, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: 1000 * 60 * 60 * 24 * 365
    });
  }

  return visitorId;
}

function getSessionId(req, res) {
  let sessionId = getCookie(req, "session_id");

  if (!sessionId) {
    sessionId = generateId();

    res.cookie("session_id", sessionId, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: 1000 * 60 * 30
    });
  }

  return sessionId;
}

module.exports = {
  getVisitorId,
  getSessionId
};