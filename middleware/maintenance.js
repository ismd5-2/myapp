const policy = require("../services/maintenancePolicy");

module.exports = (req, res, next) => {
  if (!policy.enabled()) return next();

  if (policy.adminEntryRequested(req)) policy.openAdminLane(res);
  if (policy.bypass(req)) return next();

  res.set("Retry-After", String(policy.retryAfter()));
  const wantsPage = req.method === "GET" &&
    (req.accepts(["html", "json"]) === "html" || req.get("X-Requested-Page") === "ajax");

  if (wantsPage) {
    const { commonData, renderPageFull } = require("../services/view");
    const data = commonData(req, { title: req.t("maintenance.title") });
    return Promise.resolve(renderPageFull("maintenance", data))
      .then(html => res.status(503).send(html))
      .catch(next);
  }

  return res.apiError(503, "maintenance.message");
};
