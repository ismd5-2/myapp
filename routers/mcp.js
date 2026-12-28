"use strict";
const express = require("express");
const access = require("../services/mcp/policy");
const oauth = require("../services/mcp/oauth");
const transport = require("../services/mcp/transport");
const zaloUpload = require("../services/mcp/zaloUpload");
const zaloEvents = require("../services/mcp/zaloEvents");
const router = express.Router({ strict: true, caseSensitive: true });

function endpoint(handle) {
  return async (req, res) => {
    res.set({ "Cache-Control": "private, no-store", Pragma: "no-cache", "Referrer-Policy": "no-referrer" });
    try {
      const origin = access.origin();
      if (
        req.headersDistinct.host?.length !== 1 ||
        req.get("host").toLowerCase() !== new URL(origin).host ||
        req.protocol !== new URL(origin).protocol.slice(0, -1) ||
        req.headersDistinct.origin?.length > 1 ||
        (req.headers.origin !== undefined && req.headers.origin !== origin)
      )
        return res.status(403).end();
      await handle(req, res, origin);
    } catch (error) {
      if (res.headersSent || res.destroyed) return;
      if (error instanceof oauth.OAuthError) return res.status(error.status).json({ error: error.message });
      res.status(503).json({ error: "temporarily_unavailable" });
    }
  };
}
router.get(
  oauth.metadataPath,
  endpoint((_req, res, origin) => res.json(oauth.metadata(origin, true)))
);
router.get(
  oauth.authorizationPath,
  endpoint((_req, res, origin) => res.json(oauth.metadata(origin, false)))
);
router.get(
  "/mcp/oauth/authorize",
  endpoint(async (req, res, origin) => {
    const dest = await oauth.authorize(req, origin);
    res.status(303).set("Location", dest).end();
  })
);
for (const route of ["token", "revoke"]) {
  router.post(
    "/mcp/oauth/" + route,
    endpoint(async (req, res, origin) => {
      if (!req.is("application/x-www-form-urlencoded") || req.headers.authorization || req.originalUrl.includes("?"))
        throw new oauth.OAuthError("invalid_request");
      if (route === "token") return res.json(await oauth.exchange(req, origin));
      await oauth.revoke(req);
      res.status(200).end();
    })
  );
}
router.all(
  ["/mcp/zalo/events/wait", "/mcp/telegram/events/wait"],
  endpoint((req, res, origin) => {
    if (req.method !== "GET") return res.set("Allow", "GET").status(405).end();
    return (req.path.startsWith("/mcp/telegram/") ? zaloEvents.telegram : zaloEvents).wait(req, res, origin);
  })
);
router.post("/mcp/zalo/assets", endpoint(zaloUpload.upload));
router.post("/mcp", endpoint(transport.serve));
router.all("/mcp", (_req, res) => res.set("Allow", "POST").status(405).end());
module.exports = router;
