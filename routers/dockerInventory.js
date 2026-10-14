const express = require("express");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const inventory = require("../services/dockerInventory");
const observe = require("../services/dockerObserve");

const router = express.Router();
router.use(auth, admin);
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/inventory", async (req, res) => res.apiSuccess(await inventory.list(req)));
router.get("/containers/:id/detail", async (req, res) => res.apiSuccess(await observe.detail(req, req.params.id)));
router.get("/containers/:id/logs", async (req, res) =>
  res.apiSuccess(await observe.logs(req, req.params.id, req.query.tail ?? 100))
);
router.get("/containers/:id/download", async (req, res) =>
  observe.download(req, res, req.params.id, req.query.tail ?? 100)
);
module.exports = router;
