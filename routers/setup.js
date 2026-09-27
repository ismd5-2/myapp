const express = require("express");
const setup = require("../services/setup");
const view = require("../services/view");

const router = express.Router();

router.get("/setup", async (req, res, next) => {
  try {
    if (!(await setup.isRequired())) return res.redirect("/");
    const data = view.commonData(req, {
      title: req.t("setup.title"),
      appName: process.env.APP_NAME || "Application",
      appUrl: process.env.APP_URL || ""
    });
    return res.status(200).send(await view.renderPageFull("setup", data));
  } catch (error) { next(error); }
});

router.post("/api/setup", async (req, res, next) => {
  try {
    const result = await setup.complete({
      name: req.body.name,
      username: req.body.username,
      email: req.body.email,
      password: req.body.password,
      siteDescription: req.body.siteDescription,
      siteKeywords: req.body.siteKeywords
    });
    return res.apiSuccess(result, 201, "setup.completed");
  } catch (error) { next(error); }
});

module.exports = router;
