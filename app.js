const express = require("express");
const cookieParser = require("cookie-parser");
const path = require("path");
const middleware = require("./middleware");
const routers = require("./routers");
const setupRoutes = require("./routers/setup");
const setupGuard = require("./middleware/setupGuard");
const AppError = require("./services/appError");
const rateLimit = require("./middleware/rateLimit");

function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("view engine", "ejs");
  app.set("views", path.join(__dirname, "views"));
  app.set("trust proxy", 1);

  app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || "4mb" }));
  app.use(express.urlencoded({ extended: false, limit: process.env.FORM_BODY_LIMIT || "256kb" }));
  routers.public(app);
  app.use(express.static(path.join(__dirname, "public"), { maxAge: "5m" }));
  app.use(cookieParser());

  middleware(app);
  app.use(rateLimit({ windowMs: 60_000, max: 360, scope: "dynamic" }));
  app.use(setupGuard);
  app.use("/", setupRoutes);
  routers(app);
  app.use((req, res, next) => next(new AppError(404, "errors.page_not_found")));
  middleware.errors(app);
  return app;
}

module.exports = createApp;
