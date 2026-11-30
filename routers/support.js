const express = require("express");
const crypto = require("node:crypto");
const middleware = require("../middleware");
const rateLimit = require("../middleware/rateLimit");
const AppError = require("../services/appError");
const settings = require("../services/support/settings");
const tickets = require("../services/support/tickets");
const access = require("../services/support/access");
const files = require("../services/support/attachments");
const knowledge = require("../services/support/knowledge");
const config = require("../services/config");
const tablePresentation = require("../services/tablePresentation");
const loginCaptcha = require("../services/loginCaptcha");

const user = express.Router();
const guest = express.Router();
const staff = express.Router();
const limiter = (scope, max, windowMs, extra) =>
  rateLimit({ scope: "support-" + scope, max, windowMs, store: "mongo", failClosed: true, ...extra });
const noCache = (_req, res, next) => {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  next();
};
const requireAdmin = (req, _res, next) => {
  if (req.user.role !== "admin") throw new AppError(403, "errors.forbidden");
  next();
};
const setActor = (req, _res, next) => {
  req.supportActor = { user: req.user };
  next();
};
const setStaff = (req, _res, next) => {
  if (!settings.isStaff(req.user)) throw new AppError(403, "errors.forbidden");
  req.supportActor = { user: req.user, staff: true };
  next();
};
const requireGuest = async (req, _res, next) => {
  const grant = await access.session(req);
  if (!grant) throw new AppError(401, "support.invalid_link");
  req.supportActor = { guest: grant };
  next();
};
const limitedActor = req => tickets.uploader(req.supportActor);
const api =
  (action, status = 200) =>
  async (req, res) =>
    res.apiSuccess(await action(req), status);
const body = req => {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
    throw new AppError(400, "errors.validation");
  return req.body;
};
const listCategories = async () => settings.publicCategories(await settings.get());
const list = req => tickets.list(req.supportActor, req.query);
const counts = req => tickets.counts(req.supportActor);
const presentation = api(async req => {
  const { value } = await tablePresentation.get();
  return tablePresentation.resolve(value, req.supportActor.staff ? "admin.support-tickets" : "account.support-tickets");
});
const details = req => tickets.read(req.supportActor, req.params.ticket);
const create = req => tickets.create(req.supportActor, body(req), req.lang === "en" ? "en" : "vi");
const respond = req => tickets.reply(req.supportActor, req.params.ticket, body(req));
const editor = api(() => ({
  licenseKey: String(config.get("studio_ckeditor_license_key", process.env.CKEDITOR_LICENSE_KEY || "GPL"))
}));

function uploads(router, scope) {
  const starting = limiter(scope + "-uploads", 25, 10 * 60000, { keyBy: limitedActor });
  router.post(
    "/attachments/chunks",
    starting,
    api(req => files.begin(req.supportActor, body(req)), 201)
  );
  router.patch(
    "/attachments/chunks/:id",
    limiter(scope + "-chunks", 175, 10 * 60000, { keyBy: limitedActor }),
    express.raw({ type: "application/octet-stream", limit: files.chunkLimit, inflate: false }),
    api(req => {
      const offset = req.get("x-support-upload-offset");
      if (!/^\d{1,8}$/.test(offset || "")) tickets.attachmentError();
      return files.chunk(req.supportActor, req.params.id, Number(offset), req.body);
    })
  );
  router.post(
    "/attachments",
    starting,
    express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: files.sizeLimit, inflate: false }),
    api(req => {
      let name = "";
      try {
        name = decodeURIComponent(req.get("x-support-filename") || "");
      } catch {
        tickets.attachmentError();
      }
      const mime = req.get("content-type")?.split(";")[0].trim().toLowerCase();
      return files.upload(req.supportActor, req.body, mime, name);
    }, 201)
  );
}
function conversation(router) {
  router.get("/tickets/:ticket", api(details));
  router.get("/tickets/:ticket/attachments/:image", async (req, res) => {
    const image = await tickets.image(req.supportActor, req.params.ticket, req.params.image);
    return res.type(image.mime).set("Content-Disposition", "inline").send(image.bytes);
  });
  router.post("/tickets/:ticket/replies", limiter("reply", 40, 10 * 60000, { keyBy: limitedActor }), api(respond, 201));
}
function requester(router) {
  router.get("/categories", api(listCategories));
  router.get("/editor", editor);
  router.post("/tickets", limiter("create", 8, 60 * 60000, { keyBy: limitedActor }), api(create, 201));
  router.post(
    "/tickets/:ticket/reopen",
    api(req => tickets.respond(req.supportActor, req.params.ticket, "reopen"))
  );
  router.post(
    "/tickets/:ticket/rate",
    api(req => tickets.respond(req.supportActor, req.params.ticket, "rate", body(req).rating))
  );
}

user.use(noCache, middleware.auth, setActor);
user.get("/tickets", api(list));
user.get("/table-presentation", presentation);
user.get("/counts", api(counts));
requester(user);
uploads(user, "user");
conversation(user);

guest.use(noCache);
guest.post(
  "/links",
  limiter("guest-ip", 8, 60 * 60000),
  limiter("guest-address", 4, 60 * 60000, {
    keyBy: req => {
      const email = access.normalizeEmail(req.body);
      return email && crypto.createHash("sha256").update(email).digest("hex");
    }
  }),
  api(async req => {
    const input = body(req);
    await loginCaptcha.verify(input.captchaToken, req, "support_access");
    await access.request(access.normalizeEmail(input), input.ticket, req.lang === "en" ? "en" : "vi");
    return { requested: true };
  }, 202)
);
guest.post("/exchange", limiter("exchange", 30, 10 * 60000), async (req, res) =>
  res.apiSuccess(await access.exchange(req, res, body(req).token))
);
guest.post("/signout", async (req, res) => {
  await access.signOut(req, res);
  return res.apiSuccess({ signedOut: true });
});
guest.use(requireGuest);
guest.get(
  "/session",
  api(req => ({ ticket: req.supportActor.guest.ticket || null }))
);
requester(guest);
uploads(guest, "guest");
conversation(guest);

staff.use(noCache, middleware.auth, setStaff, middleware.admin);
staff.get("/editor", editor);
staff.get(
  "/knowledge/:kind",
  requireAdmin,
  api(req => knowledge.list(req.params.kind, req.lang))
);
staff.get(
  "/knowledge/:kind/:slug",
  requireAdmin,
  api(req => knowledge.read(req.params.kind, req.params.slug))
);
staff.post(
  "/knowledge/:kind",
  requireAdmin,
  api(req => {
    const input = body(req);
    return knowledge.change(req, req.params.kind, input.slug, input, "create");
  }, 201)
);
staff.put(
  "/knowledge/:kind/:slug",
  requireAdmin,
  api(req => knowledge.change(req, req.params.kind, req.params.slug, body(req), "update"))
);
staff.delete(
  "/knowledge/:kind/:slug",
  requireAdmin,
  api(req => knowledge.change(req, req.params.kind, req.params.slug, body(req), "delete"))
);
staff.get(
  "/metadata",
  api(async () => {
    const [config, team] = await Promise.all([settings.get(), settings.staff()]);
    return {
      categories: settings.publicCategories(config),
      staff: settings.publicStaff(team),
      templates: config.templates
    };
  })
);
staff.get(
  "/settings",
  requireAdmin,
  api(() => settings.inspect())
);
staff.put(
  "/settings",
  requireAdmin,
  api(req => settings.save(req, body(req)))
);
staff.get(
  "/reports",
  api(req => tickets.report(req.query))
);
staff.get("/tickets", api(list));
staff.get("/table-presentation", presentation);
staff.get("/counts", api(counts));
staff.patch(
  "/tickets/:ticket",
  api(req => tickets.manage(req, req.supportActor, req.params.ticket, body(req)))
);
staff.post(
  "/tickets/:ticket/merge",
  api(req => tickets.merge(req, req.supportActor, req.params.ticket, body(req).into))
);
uploads(staff, "staff");
conversation(staff);

module.exports = { user, guest, staff };
