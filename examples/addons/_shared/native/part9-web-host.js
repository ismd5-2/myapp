/** Shared native host for Website Screenshot and Website Source Viewer. */
module.exports = host => {
  const { express } = host;
  const { auth, rateLimit } = host.middleware;
  const inspector = require("./services/web-inspector")(host);

  const api = express.Router();
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.use(auth, rateLimit({ windowMs: 60000, max: 45, scope: host.id + "-api" }));

  if (host.id === "website-screenshot") {
    api.post("/prepare", async (req, res) => {
      const response = await inspector.fetchText(req.body?.url, { maxBytes: 16384, redirects: 5 });
      const target = response.finalUrl;
      const provider =
        "https://image.thum.io/get/width/1280/crop/900/noanimate/" + target;
      return res.apiSuccess({
        requestedUrl: response.requestedUrl,
        finalUrl: target,
        statusCode: response.statusCode,
        resolvedAddress: response.resolvedAddress,
        provider
      });
    });
    return { api };
  }

  if (host.id === "source-viewer") {
    api.post("/source", async (req, res) => {
      const response = await inspector.fetchText(req.body?.url, { maxBytes: 512 * 1024, redirects: 5 });
      return res.apiSuccess({
        requestedUrl: response.requestedUrl,
        finalUrl: response.finalUrl,
        statusCode: response.statusCode,
        statusMessage: response.statusMessage,
        contentType: response.headers["content-type"] || "",
        resolvedAddress: response.resolvedAddress,
        durationMs: response.durationMs,
        truncated: response.truncated,
        source: response.body
      });
    });
    return { api };
  }

  throw new Error("Unsupported Part 9 web addon: " + host.id);
};
