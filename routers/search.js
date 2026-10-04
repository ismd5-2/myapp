/**
 * Tìm kiếm nhanh theo các destination mà tài khoản hiện tại có quyền truy cập.
 */
const express = require("express");
const middleware = require("../middleware");
const services = require("../services");
const rateLimit = require("../middleware/rateLimit");

const router = express.Router();
router.use(middleware.auth, rateLimit({ windowMs: 60000, max: 120, scope: "global-search" }));

router.get("/", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const items = await services.globalSearch.search(req.user, req.t, req.query.q, {
    limit: req.query.limit
  });
  return res.apiSuccess({
    query: String(req.query.q || "").trim(),
    items
  });
});

module.exports = router;
