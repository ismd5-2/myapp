const express = require("express");
const crypto = require("crypto");
const prettier = require("../services/studioFormat");
const { checkSource } = require("../services/studioSnapshots");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const rateLimit = require("../middleware/rateLimit");
const layout = require("../services/siteLayout");
const appearance = require("../services/appearance");
const permissions = require("../services/adminPermissions");
const audit = require("../services/audit");
const AppError = require("../services/appError");
const router = express.Router();
const previews = new Map();
router.use(auth, admin, rateLimit({ windowMs: 60000, max: 120, scope: "layout-editor" }));
router.use(require("../services/studioTransfer").resolve);
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/studio-runtime", (req, res) =>
  res.apiSuccess({
    ckeditorVersion: require("../package.json").dependencies.ckeditor5,
    licenseKey: String(
      require("../services/config").get("studio_ckeditor_license_key", process.env.CKEDITOR_LICENSE_KEY || "GPL")
    ),
    selfHosted: true
  })
);
const studioVendor = require("../services/studioEditorVendor");
router.use(
  "/vendor",
  async (req, res, next) => {
    try {
      await studioVendor.ensure();
      next();
    } catch (error) {
      next(error);
    }
  },
  express.static(studioVendor.directory, { dotfiles: "deny", fallthrough: false })
);
router.get("/", async (req, res) => res.apiSuccess(await layout.get()));
router.get("/history", async (req, res) => res.apiSuccess(await layout.versions(req.query.before)));
router.get("/history/:id", async (req, res) =>
  res.apiSuccess({ layout: await layout.historicalLayout(req.params.id) })
);
router.get("/review", async (req, res) => {
  if (!permissions.can(req.user, "layout.publish")) throw new AppError(403, "errors.forbidden");
  const state = await layout.get();
  if (req.query.revision !== String(state.revision)) throw new AppError(409, "layout.conflict");
  if (appearance.codeChanged(state.draft, state.published) && !permissions.can(req.user, "layout.code"))
    throw new AppError(403, "errors.forbidden");
  const candidate = await layout.checkedPublication(state.draft);
  res.apiSuccess({
    revision: state.revision,
    normalized: !require("node:util").isDeepStrictEqual(candidate, state.draft)
  });
});
const components = require("../services/studioComponents");
router.get("/components", async (req, res) => res.apiSuccess(await components.list(req.user._id)));
router.get("/components/:id/:version", async (req, res) =>
  res.apiSuccess(await components.get(req.user._id, req.params.id, Number(req.params.version)))
);
router.post("/components", async (req, res) => {
  const result = await components.save(req.user._id, req.body);
  await audit.record(req, {
    action: "layout.component",
    resource: "layout",
    target: result.id,
    metadata: { version: result.version, archived: !!result.archived }
  });
  res.apiSuccess(result);
});
const themes = require("../services/studioThemes");
router.get("/themes", async (req, res) => res.apiSuccess({ items: await themes.list(), writable: themes.writable() }));
router.get("/themes/:id/:version", async (req, res) =>
  res.apiSuccess(await themes.get(req.params.id, Number(req.params.version)))
);
router.post("/themes/check", async (req, res) => {
  const { name, description, cover, assets, draft } = await themes.inspect(req.body);
  res.apiSuccess({ name, description, cover, assets, pages: draft.pages.length });
});
for (const action of ["save", "clone", "archive"])
  router.post("/themes/" + action, async (req, res) => {
    const args = [req.body, req.user._id, permissions.can(req.user, "layout.code")];
    const result = action === "clone" ? await themes.clone(...args) : await themes.save(...args, action === "archive");
    await audit.record(req, {
      action: "layout.theme." + action,
      resource: "layout",
      target: result.id,
      metadata: { version: result.version }
    });
    res.apiSuccess(result);
  });
const workspaces = require("../services/studioWorkspaces");
router.get("/workspaces", async (req, res) => res.apiSuccess(await workspaces.list(req.user._id)));
router.post("/workspaces", async (req, res) =>
  res.apiSuccess(await workspaces.create(req.user._id, req.body.name, req.body.revision))
);
router.get("/workspaces/:id", async (req, res) =>
  res.apiSuccess(
    await workspaces.read(
      req.user._id,
      req.params.id,
      req.query.version === undefined ? undefined : Number(req.query.version)
    )
  )
);
router.post("/workspaces/:id/save", async (req, res) =>
  res.apiSuccess(await workspaces.save(req.user._id, req.params.id, req.body, permissions.can(req.user, "layout.code")))
);
router.post("/workspaces/:id/propose", async (req, res) =>
  res.apiSuccess(await workspaces.propose(req.user._id, req.params.id, req.body.revision))
);
router.post("/workspaces/:id/comments", async (req, res) =>
  res.apiSuccess(await workspaces.comment(req.user._id, req.params.id, req.body))
);
router.post("/presence", async (req, res) =>
  res.apiSuccess(await workspaces.presence(req.user, req.body.slot, req.body.client))
);
router.get("/presence", async (req, res) => res.apiSuccess(await workspaces.present(req.user._id)));
const reviews = require("../services/studioReviews");
router.get("/reviews", async (req, res) => res.apiSuccess(await reviews.list(req.user._id)));
router.get("/reviews/:id", async (req, res) => res.apiSuccess(await reviews.detail(req.user._id, req.params.id)));
router.post("/reviews", async (req, res) => res.apiSuccess(await reviews.submit(req.user._id, req.body)));
router.post("/reviews/policy", async (req, res) => {
  const result = await reviews.policy(req.user._id, req.body);
  await audit.record(req, {
    action: "layout.review.policy",
    resource: "layout",
    target: req.body.scope,
    metadata: { enabled: req.body.enabled, revision: result.revision }
  });
  res.apiSuccess(result);
});
router.post("/reviews/:id/decision", async (req, res) =>
  res.apiSuccess(await reviews.decide(req.user._id, req.params.id, req.body.status, req.body.reason))
);
router.post("/reviews/:id/withdraw", async (req, res) =>
  res.apiSuccess(await reviews.decide(req.user._id, req.params.id, "cancelled"))
);
router.post("/reviews/:id/retry", async (req, res) => res.apiSuccess(await reviews.retry(req.user._id, req.params.id)));
const schedules = require("../services/studioSchedules");
router.post("/schedules/:id", async (req, res) => {
  const entry = await schedules.set(req.user._id, req.params.id, req.body);
  await audit.record(req, {
    action: "layout.schedule",
    resource: "layout",
    target: req.params.id,
    metadata: { version: entry.version, at: entry.at }
  });
  res.apiSuccess(entry);
});
router.post("/schedules/:id/cancel", async (req, res) => {
  const entry = await schedules.cancel(req.user._id, req.params.id, req.body.version);
  await audit.record(req, {
    action: "layout.schedule.cancel",
    resource: "layout",
    target: req.params.id,
    metadata: { version: req.body.version }
  });
  res.apiSuccess(entry);
});
router.get("/export", async (req, res) => {
  const state = await layout.get();
  res
    .attachment("app-appearance.json")
    .json({ format: "app-appearance-v1", exportedAt: new Date(), draft: state.draft });
});
router.post("/format", async (req, res) => {
  const parsers = { html: "html", css: "css", js: "babel", json: "json" };
  if (!Object.hasOwn(parsers, req.body?.type) || typeof req.body?.code !== "string")
    throw new AppError(400, "layout.invalid");
  checkSource(req.body.code, req.body.type.toUpperCase());
  try {
    res.apiSuccess({ code: await prettier.format(req.body.code, { parser: parsers[req.body.type], tabWidth: 2 }) });
  } catch (error) {
    if (error instanceof AppError) throw error;
    const line = error.loc?.start?.line;
    throw new AppError(
      400,
      "admin.custom_code_invalid",
      {},
      Number.isSafeInteger(line) && line > 0 ? { diagnosticCode: "STUDIO_FORMAT_LINE_" + line } : {}
    );
  }
});
router.post("/visual-check", rateLimit({ windowMs: 60000, max: 3, scope: "layout-visual-check" }), async (req, res) => {
  if (!permissions.can(req.user, "layout.read")) throw new AppError(403, "errors.forbidden");
  try {
    res.apiSuccess(await require("../services/studioVisualCheck").run(req.body));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(503, "studio_pro.visual_unavailable", {}, { cause: error });
  }
});
router.post("/preview", async (req, res) => {
  const themePreview = req.body.themeVersion;
  const reviewPreview = req.body.reviewId;
  if (reviewPreview && (themePreview || req.body.historyId !== undefined)) throw new AppError(400, "layout.invalid");
  const historical = req.body.historyId !== undefined || !!themePreview || !!reviewPreview;
  if (themePreview && req.body.historyId !== undefined) throw new AppError(400, "layout.invalid");
  if (
    historical &&
    (req.body.edit ||
      req.body.runScripts ||
      req.body.draft !== undefined ||
      req.body.slot !== "all" ||
      req.body.renderMode !== "metronic")
  )
    throw new AppError(400, "layout.invalid");
  const draft = layout.normalize(
    reviewPreview
      ? (await reviews.detail(req.user._id, reviewPreview)).draft
      : themePreview
        ? (await themes.get(themePreview.id, themePreview.version)).draft
        : historical
          ? await layout.historicalLayout(req.body.historyId)
          : req.body?.draft
  );
  if (
    !historical &&
    appearance.codeChanged(draft, (await layout.get()).draft) &&
    !permissions.can(req.user, "layout.code")
  )
    throw new AppError(403, "errors.forbidden");
  const contactPreview = req.body.slot === "contact";
  if (contactPreview) {
    if (req.body.edit) throw new AppError(400, "layout.invalid");
    if (req.body.runScripts === true && !permissions.can(req.user, "layout.code"))
      throw new AppError(403, "errors.forbidden");
    if (req.body.runScripts === true) await require("../services/contactPage").validateCode(draft.contact);
  }
  const systemPreview = String(req.body.slot || "").startsWith("system:");
  const legalPreview = /^legal:(about|terms|privacy):(vi|en)$/.test(String(req.body.slot || ""));
  if (systemPreview) {
    await require("../services/systemPageAppearance").validateCode(draft.systemPages);
    if (req.body.runScripts === true && !permissions.can(req.user, "layout.code"))
      throw new AppError(403, "errors.forbidden");
  }
  const metronic =
    req.body.slot === "all" &&
    req.body.renderMode === "metronic" &&
    req.body.runScripts !== true &&
    req.body.edit !== true;
  const simulation = metronic || contactPreview ? req.body.simulation : null;
  const slug = contactPreview ? "" : (simulation?.slug ?? "");
  if (typeof slug !== "string" || (slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)))
    throw new AppError(400, "layout.invalid");
  const key = String(req.authSessionId);
  for (const [id, item] of previews) if (item.expires < Date.now()) previews.delete(id);
  const theme = ["light", "dark"].includes(req.body.theme) ? req.body.theme : null;
  const client =
    typeof req.body.previewClient === "string" && /^[0-9a-f-]{36}$/.test(req.body.previewClient)
      ? req.body.previewClient
      : null;
  const sequence =
    Number.isSafeInteger(req.body.previewNumber) && req.body.previewNumber > 0 ? req.body.previewNumber : 0;
  const previous = previews.get(key);
  // An earlier POST can finish validation after the newer URL has already been returned.
  if (client && previous?.client === client && sequence && sequence <= previous.sequence)
    throw new AppError(409, "layout.version_missing");
  const token = crypto.randomUUID();
  previews.set(key, {
    metronic: metronic || (contactPreview && req.body.runScripts !== true),
    slug,
    viewer: simulation?.viewer === "member" ? "member" : "guest",
    lang: ["vi", "en"].includes(simulation?.lang) ? simulation.lang : req.lang === "en" ? "en" : "vi",
    theme,
    themePreference: req.body.themePreference === "system" ? "system" : theme,
    client,
    sequence,
    token,
    draft,
    owner: String(req.user._id),
    expires: Date.now() + 5 * 60000,
    scripts: !legalPreview && req.body.edit !== true && req.body.runScripts === true,
    edit: req.body.edit === true,
    slot: req.body.slot || "homepage"
  });
  res.apiSuccess({
    draft,
    sections: layout.resolve(draft, { user: metronic ? null : req.user }),
    url: "/api/admin/layout/preview-document/" + token
  });
});
router.get("/preview-document/:token", async (req, res) => {
  const item = previews.get(String(req.authSessionId));
  if (!item || item.token !== req.params.token || item.owner !== String(req.user._id) || item.expires < Date.now())
    throw new AppError(404, "layout.version_missing");
  const base = new URL(process.env.APP_URL || "http://localhost").origin;
  const { draft, scripts } = item;
  const themeAttribute = item.theme
    ? ' data-bs-theme="' + item.theme + '" data-bs-theme-mode="' + item.themePreference + '"'
    : "";
  const extras = draft.design.csp;
  const systemPreview = String(item.slot).startsWith("system:") || item.slot === "contact";
  const policy = [
    "default-src 'none'",
    "sandbox " + (scripts ? "allow-scripts" : "allow-same-origin"),
    "style-src 'unsafe-inline' " + base + " https://fonts.googleapis.com " + (extras.style || []).join(" "),
    "img-src " + base + " data: blob: " + (extras.img || []).join(" "),
    "font-src " + base + " data: https://fonts.gstatic.com " + (extras.font || []).join(" "),
    "media-src " + base + " data: blob: " + (extras.media || []).join(" "),
    "frame-src " + (item.metronic ? "'none'" : (extras.frame || ["'none'"]).join(" ")),
    "connect-src " + (scripts && !systemPreview ? [base, ...(extras.connect || [])].join(" ") : "'none'"),
    "script-src " +
      (scripts
        ? systemPreview
          ? "'unsafe-inline'"
          : ["'unsafe-inline'", base, ...(extras.script || [])].join(" ")
        : "'none'"),
    "base-uri " + base,
    "form-action 'none'"
  ];
  res.set({ "Content-Security-Policy": policy.join("; "), "X-Frame-Options": "SAMEORIGIN" });
  if (item.metronic || item.slot === "contact") {
    const html = await require("../services/studioPreview").render(item);
    return res.type("html").send(html);
  }
  if (String(item.slot).startsWith("system:")) {
    const key = item.slot.slice(7);
    const pages = require("../services/systemPageAppearance");
    if (!pages.KEYS.includes(key)) throw new AppError(400, "layout.invalid");
    const template =
      key === "reset"
        ? "auth/password-reset"
        : Object.keys(pages.templates).find(name => pages.templates[name] === key);
    const view = require("../services/view");
    const data = view.commonData(
      { ...req, user: null, csrfToken: () => "" },
      {
        systemPagePreview: draft,
        systemPagePreviewMode: scripts ? "scripted" : "safe",
        mode: key === "reset" ? "reset" : "forgot",
        token: "",
        verificationSent: false
      }
    );
    // Real templates, inert forms, no session/token or provider execution in previews.
    data.user = null;
    data.systemData.loggedin = false;
    data.systemData.dataUser = {};
    const html = await view.renderPage(template, data);
    // Scripted Auth previews execute only the per-page custom code, never native bootstrap/providers.
    let previewHtml = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
    if (item.theme)
      previewHtml = previewHtml.replace(
        /<html\b([^>]*)>/i,
        (_, attributes) =>
          "<html" + attributes.replace(/\sdata-bs-theme=(?:"[^"]*"|'[^']*')/gi, "") + themeAttribute + ">"
      );
    const custom = draft.systemPages[key];
    if (scripts && custom.enabled && custom.mode === "full" && custom.js) {
      const code = custom.js.replace(/<\/script/gi, "<\\/script");
      previewHtml = previewHtml.replace("</body>", "<script data-system-page-script>" + code + "</script></body>");
    }
    return res.type("html").send(previewHtml);
  }
  const sections = layout.resolve(draft, { user: req.user });
  const selected = draft.pages.find(page => item.slot === "page:" + page.slug);
  const legalSlot = /^legal:(about|terms|privacy):(vi|en)$/.exec(String(item.slot));
  const lang = legalSlot?.[2] || req.lang;
  const editable = item.edit && (selected || ["header", "footer", "homepage"].includes(item.slot));
  const body = legalSlot
    ? await require("../services/view").renderPage(
        "legal/" + legalSlot[1],
        require("../services/view").commonData(
          { ...req, user: null, lang, t: require("../services/i18n").translator(lang) },
          { siteLayout: { legalPages: draft.legalPages } }
        )
      )
    : editable
      ? (selected || draft[item.slot]).html
      : selected
        ? appearance.variables(selected.html, draft, { user: req.user, title: selected.title })
        : item.slot === "all"
          ? (sections.header || "") + (sections.homepage || "") + (sections.footer || "")
          : sections[item.slot] || "";
  const style = appearance.css(draft).replace(/<\/style/gi, "<\\/style");
  const code = draft.js.replace(/<\/script/gi, "<\\/script");
  res
    .type("html")
    .send(
      `<!doctype html><html lang="${appearance.escape(lang || "vi")}"${themeAttribute}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base href="${appearance.escape(base)}/"><link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css"><style>${style}</style>${scripts ? draft.head : ""}</head><body><div id="appearance-preview-content">${body}</div>${scripts ? `<script>${code}</script>` : ""}</body></html>`
    );
});
for (const action of ["save", "publish", "restore"])
  router.post("/" + action, async (req, res) => {
    const previous = await layout.get();
    if (["save", "publish"].includes(action)) {
      const next = action === "save" ? layout.normalize(req.body.draft) : await layout.candidate(req.body, previous);
      if (
        appearance.codeChanged(next, action === "publish" ? previous.published : previous.draft) &&
        !permissions.can(req.user, "layout.code")
      )
        throw new AppError(403, "errors.forbidden");
    } else if (!permissions.can(req.user, "layout.code")) throw new AppError(403, "errors.forbidden");
    const result = await layout.mutate(req.body, req.user._id, action);
    await audit.record(req, {
      action: "layout." + action,
      resource: "layout",
      target: "site",
      metadata: { revision: result.revision, note: req.body.note }
    });
    res.apiSuccess(result);
  });
module.exports = router;
