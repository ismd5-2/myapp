/** Host API for built-in Internet utility addons. */
const express = require("express");
const auth = require("../middleware/auth");
const rateLimit = require("../middleware/rateLimit");
const manager = require("../services/addons/manager");
const tools = require("../services/addons/internetTools");
const AppError = require("../services/appError");

const router = express.Router();
const TOOL_ADDONS = new Set(["domain-dns", "ssl-checker", "ip-lookup", "ping-tcp"]);

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.use(auth, rateLimit({ windowMs: 60000, max: 50, scope: "internet-tools" }));

async function allowed(id, user) {
  if (!TOOL_ADDONS.has(id)) throw new AppError(404, "addons.not_found");
  const doc = await manager.get(id);
  if (!manager.allowed(doc, user)) throw new AppError(404, "addons.not_found");
  return doc;
}

router.post("/:tool", async (req, res) => {
  const id = req.params.tool;
  await allowed(id, req.user);
  const body = req.body || {};

  const handlers = {
    "domain-dns": () => tools.domainDns(body.domain),
    "ssl-checker": () => tools.sslCheck(body.host, body.port),
    "ip-lookup": () => tools.ipLookup(body.ip || req.ip),
    "ping-tcp": () => tools.tcpCheck(body.host, body.port)
  };

  return res.apiSuccess(await handlers[id]());
});

module.exports = router;
module.exports.TOOL_ADDONS = TOOL_ADDONS;
