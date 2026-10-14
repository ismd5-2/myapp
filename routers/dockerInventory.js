const express = require("express");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const inventory = require("../services/dockerInventory");

const router = express.Router();
router.use(auth, admin);
router.get("/inventory", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await inventory.list(req));
});
module.exports = router;
