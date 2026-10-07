const express = require("express");
const services = require("../services");
const rateLimit = require("../middleware/rateLimit");

const router = express.Router();

router.use(
  express.json({
    limit: "32kb",
    type: ["application/csp-report", "application/reports+json"]
  })
);

router.post("/", rateLimit({ windowMs: 60000, max: 120, scope: "csp-report" }), (req, res) => {
  const items = services.cspReports.record(req.body);

  for (const item of items) {
    if (!item.shouldLog) continue;
    req.log?.warn("security.csp_violation", {
      disposition: item.disposition,
      directive: item.directive,
      blocked: item.blocked,
      document: item.document,
      count: item.count
    });
  }

  return res.status(204).end();
});

module.exports = router;
