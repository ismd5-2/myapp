/**
 * Khởi tạo Express app.
 *
 * THỨ TỰ MIDDLEWARE rất quan trọng, đọc từ trên xuống chính là đường đi của mỗi request:
 *
 *   1. securityHeaders + URL Blocklist – trả 403 trước khi ghi nhận request.
 *   2. requestContext   – gắn request id + logger cho request được tiếp tục.
 *   3. cookie/i18n/response – khởi tạo dịch và JSON helper, rồi chặn IP cách ly và dò đường dẫn nhạy cảm.
 *   4. body parsers     – đọc JSON / form body; menu có nhiều ảnh dùng giới hạn riêng.
 *   5. routers.public   – manifest PWA và service worker: không cần đăng nhập, không bị
 *                         chặn bởi setup/maintenance (trình duyệt gọi chúng rất sớm).
 *   6. express.static   – file tĩnh của theme.
 *   7. middleware(app)  – csrf, optionalAuth, maintenance, analytics.
 *   8. rateLimit        – giới hạn chung cho phần động (file tĩnh không tính vào quota).
 *   9. setupGuard       – ép chạy trình cài đặt lần đầu khi hệ thống chưa có user nào.
 *  10. routers(app)     – toàn bộ API + trang web.
 *  11. 404 + errorHandler.
 */
const express = require("express");
const cookieParser = require("cookie-parser");
const path = require("path");
const middleware = require("./middleware");
const routers = require("./routers");
const setupRoutes = require("./routers/setup");
const setupGuard = require("./middleware/setupGuard");
const AppError = require("./services/appError");
const rateLimit = require("./middleware/rateLimit");
const requestContext = require("./middleware/requestContext");
const securityHeaders = require("./middleware/securityHeaders");
const urlBlocklist = require("./middleware/urlBlocklist");
const nodeLifecycle = require("./services/nodeLifecycle");
const sloCapacity = require("./services/sloCapacity");
const apiMonitor = require("./services/apiMonitor");
const securityDefense = require("./services/securityDefense");
const writeGate = require("./services/writeGate");
const adminEditorBodyParser = require("./services/adminEditorBodyParser");
const addonBodyParser = require("./services/addons/bodyParser");
const storageMediaRoutes = require("./routers/storageMedia");
const adminAssetRoutes = require("./routers/adminAssets");
const { prefix: adminAssetsPrefix } = require("./services/adminBrowserAssets");

function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("view engine", "ejs");
  const preview = process.env.CODE_EDITOR_PREVIEW_SANDBOX === "true" && process.env.STAGING_SANDBOX === "true";
  app.set("views", preview ? "/seed/current/views" : path.join(__dirname, "views"));
  if (preview) app.disable("view cache");
  // Chạy sau đúng 1 lớp reverse proxy (nginx) -> req.ip là IP thật của client.
  app.set("trust proxy", nodeLifecycle.trustProxy());

  // Apply the security headers even when the blocklist terminates a request.
  app.use(securityHeaders);
  app.use(urlBlocklist);
  app.use(requestContext);
  app.use(require("./services/releaseCenter").meter);
  app.use(nodeLifecycle.middleware);

  app.post("/api/code-editor-preview-access", express.json({ limit: "512b" }), async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const access = await require("./services/codeEditorPreview").authorize(req.body?.kind, req.body?.token);
      res.json(access);
    } catch {
      res.status(403).end();
    }
  });

  app.use(cookieParser());
  app.use(middleware.i18n);
  app.use(middleware.response);
  app.use(securityDefense.enforceQuarantine);
  // Reject common secret/source probes before body parsing, static files, analytics and application routes.
  app.use(middleware.sensitivePaths);
  app.use(adminEditorBodyParser);
  app.use(addonBodyParser);
  const hookJson = express.json({
    limit: "64kb",
    verify: (req, _res, buffer) => {
      req.rawBody = Buffer.from(buffer);
    }
  });
  const incomingWebhookJson = express.json({
    limit: "8kb",
    inflate: false,
    verify: (req, _res, buffer) => {
      req.rawBody = buffer;
    }
  });
  const githubHookJson = express.json({
    limit: "1mb",
    verify: (req, _res, buffer) => {
      req.rawBody = buffer;
    }
  });
  const json = express.json({ limit: process.env.JSON_BODY_LIMIT || "4mb" });
  const studioTransferJson = express.json({ limit: "1100kb" });
  const studioJson = express.json({ limit: process.env.STUDIO_BODY_LIMIT || "16mb" });
  const editorJson = express.json({ limit: "20mb" });
  const databaseTransferJson = express.json({ limit: "20mb" });
  const menuJson = express.json({ limit: process.env.FOOD_MENU_BODY_LIMIT || "16mb" });
  const facebookJson = express.json({
    limit: "256kb",
    inflate: false,
    verify: (req, _res, buffer) => {
      req.rawBody = buffer;
    }
  });
  app.use((req, res, next) => {
    if (!/^\/api\/integrations\/facebook\/(webhook|bridge)$/.test(req.path)) return next();
    res.locals.mcpPrivate = true;
    res.set("Cache-Control", "no-store");
    if (req.method !== "POST") return next();
    if (!req.is("application/json")) return res.status(415).end();
    return facebookJson(req, res, error => (error ? res.status(error.status === 413 ? 413 : 400).end() : next()));
  });
  const telegramJson = express.json({ limit: "256kb", inflate: false });
  const zaloJson = express.json({ limit: "32kb", inflate: false });
  app.use((req, res, next) => {
    if (req.method !== "POST" || !/^\/api\/integrations\/(?:zalo|telegram-bot)\/webhook\/[\w-]{24}$/.test(req.path))
      return next();
    res.locals.mcpPrivate = true;
    if (!req.is("application/json")) return res.status(415).end();
    return (req.path.startsWith("/api/integrations/telegram-bot/") ? telegramJson : zaloJson)(req, res, error =>
      error ? res.status(error.status === 413 ? 413 : 400).end() : next()
    );
  });
  const mcpJson = express.json({ limit: "16kb", inflate: false });
  const mcpForm = express.urlencoded({ extended: false, limit: "4kb", inflate: false, parameterLimit: 12 });
  app.use((req, res, next) => {
    if (req.method === "POST" && /^\/mcp(?:\/oauth\/(?:token|revoke))?$/.test(req.path)) {
      const protocol = req.path === "/mcp";
      if (
        !req.is(protocol ? "application/json" : "application/x-www-form-urlencoded") &&
        req.headers["content-length"] !== "0" &&
        (req.headers["content-length"] || req.headers["transfer-encoding"])
      )
        return res.status(415).end();
      return (protocol ? mcpJson : mcpForm)(req, res, error => {
        if (!error) return next();
        res
          .set("Cache-Control", "no-store")
          .status(error.status === 413 ? 413 : 400)
          .json({ error: "invalid_request" });
      });
    }
    if (req.method === "POST" && /^\/api\/integrations\/webhooks\/[a-f0-9]{24}$/.test(req.path)) {
      if (!req.is("application/json")) return res.status(415).end();
      return incomingWebhookJson(req, res, error =>
        error ? res.status(error.status === 413 ? 413 : 400).end() : next()
      );
    }
    // Raw upload endpoints perform OAuth admission before reading any bytes, including for wrong media types.
    if (req.method === "POST" && /^\/mcp\/(?:zalo|telegram|facebook)\/assets$/.test(req.path)) return next();
    // Parse the larger personal Messenger library request behind the Admin gates.
    if (req.method === "POST" && req.path === "/api/admin/core/mcp/facebook/agent") return next();
    const parser =
      req.method === "POST" && /^\/api\/integrations\/github\/webhook\/?$/i.test(req.path)
        ? githubHookJson
        : req.method === "POST" && /^\/api\/android-automation\/hooks\/[a-f0-9]{24}\/?$/i.test(req.path)
          ? hookJson
          : req.method === "POST" &&
              /^\/api\/admin\/core\/database-explorer\/transfer\/(?:preview|apply)\/?$/i.test(req.path)
            ? databaseTransferJson
            : req.method === "POST" &&
                (req.path === "/api/admin/code-editor/upload" ||
                  /^\/api\/admin\/android-devices\/mika\/[a-f0-9]{24}\/run$/.test(req.path))
              ? editorJson
              : /^\/api\/admin\/studio-transfer(?:\/|$)/i.test(req.path)
                ? studioTransferJson
                : /^\/api\/admin\/(layout|site-assets|code-editor)(?:\/|$)/.test(req.path)
                  ? studioJson
                  : req.method === "PUT" && req.path === "/api/addons/food-order/menu"
                    ? menuJson
                    : json;
    parser(req, res, next);
  });
  app.use(express.urlencoded({ extended: false, limit: process.env.FORM_BODY_LIMIT || "256kb" }));

  routers.public(app);
  // Serve the installed browser verifier locally; never expose the rest of node_modules.
  app.get("/js/vendor/simplewebauthn.js", (req, res) =>
    res.sendFile(
      path.join(path.dirname(require.resolve("@simplewebauthn/browser")), "../dist/bundle/index.umd.min.js"),
      {
        maxAge: "5m"
      }
    )
  );
  for (const type of ["js", "css"])
    app.get("/js/vendor/support-ckeditor." + type, async (_req, res) => {
      const directory = await require("./services/studioEditorVendor").ensure();
      res.sendFile("ckeditor." + type, { root: directory, maxAge: "5m" });
    });
  const codeVendor = require("./services/codeEditorVendor");
  app.use(
    "/js/vendor/addon-monaco",
    async (_req, _res, next) => {
      await codeVendor.ensure();
      next();
    },
    express.static(codeVendor.directory, { dotfiles: "deny", fallthrough: false, index: false, maxAge: "5m" })
  );
  for (const type of ["css", "js"])
    app.get("/custom/custom." + type, async (req, res, next) => {
      try {
        res
          .set("Cache-Control", "no-store")
          .type(type === "css" ? "text/css" : "application/javascript")
          .send(await require("./services/siteLayout").asset(type));
      } catch (error) {
        next(error);
      }
    });
  app.use("/uploads", storageMediaRoutes);
  // Private asset reads have their own limiter and do not use the business API quota or metrics.
  app.use(adminAssetsPrefix, adminAssetRoutes);
  // dotfiles: "ignore" (mặc định của Express) im lặng trả 404, nhưng khai báo tường minh
  // để không phụ thuộc hành vi mặc định nếu ai đó truyền thêm option về sau.
  app.use(
    express.static(preview ? "/seed/current/public" : path.join(__dirname, "public"), {
      maxAge: preview ? 0 : "5m",
      dotfiles: "ignore"
    })
  );

  // P4 SLO/Capacity: chỉ đo request động; static assets đã được trả trước middleware này.
  app.use(sloCapacity.middleware);
  app.use(apiMonitor.middleware);
  app.use(securityDefense.middleware);
  app.use(writeGate.middleware);
  middleware(app);
  app.use(
    rateLimit({
      scope: "dynamic",
      managed: true,
      // Existing deployments remain fail-open. Opt in after shared-store readiness is verified.
      failClosed: process.env.RATE_LIMIT_FAIL_CLOSED === "true"
    })
  );
  const publicApiLimiter = rateLimit({ scope: "public-api", managed: true, optional: true });
  const uploadLimiter = rateLimit({ scope: "file-upload", managed: true, optional: true });
  app.use((req, res, next) => {
    if (req.method === "POST" && /^\/api\/addons\/file-manager\/files\/upload\/?$/i.test(req.path))
      return uploadLimiter(req, res, next);
    if (
      ["GET", "HEAD"].includes(req.method) &&
      /^\/api\/(?:core(?:\/(?:openapi\.json|docs))?|system\/(?:config|csrf-token))\/?$/i.test(req.path)
    )
      return publicApiLimiter(req, res, next);
    return next();
  });
  app.use(apiMonitor.gate);
  app.use(setupGuard);
  app.use("/", setupRoutes);
  routers(app);

  // Không route nào khớp -> chuyển sang error handler dưới dạng lỗi 404 chuẩn hoá.
  app.use((req, res, next) => {
    require("./services/urlBlocklist").observeSensitive(req.headers.host, req.url, "approved_unmatched_path");
    next(new AppError(404, "errors.page_not_found"));
  });
  middleware.errors(app);
  return app;
}

module.exports = createApp;
