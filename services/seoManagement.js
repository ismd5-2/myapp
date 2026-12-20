const mongoose = require("mongoose"),
  crypto = require("node:crypto");
const Model = require("../models/SiteSeo"),
  Audit = require("../models/AuditLog");
const validation = require("./seoValidation"),
  rendering = require("./seoRendering"),
  inspector = require("./seoInspector");
const AppError = require("./appError"),
  audit = require("./audit"),
  realtime = require("./realtime");
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function dto(doc) {
  return {
    revision: doc?.revision || 0,
    publishedRevision: doc?.publishedRevision || 0,
    publishedAt: doc?.publishedAt || null,
    draft: doc?.draft || validation.defaults(),
    published: doc?.published || validation.defaults(),
    history: (doc?.history || []).map(x => ({ revision: x.revision, at: x.at, actor: x.actor, note: x.note }))
  };
}
async function get() {
  return dto(await Model.findById("site").lean());
}
async function published() {
  return mongoose.connection.readyState === 1
    ? (await Model.findById("site").select("published").lean())?.published || validation.defaults()
    : validation.defaults();
}
function signature(body) {
  if (!process.env.JWT_SECRET) throw new AppError(503, "seo_manager.check_failed");
  return crypto.createHmac("sha256", process.env.JWT_SECRET).update(body).digest("base64url");
}
function receipt(req, revision, draft, expires) {
  const body = Buffer.from(
    JSON.stringify({
      actor: String(req.user._id),
      session: String(req.authSessionId),
      revision,
      hash: hash(draft),
      expires
    })
  ).toString("base64url");
  return body + "." + signature(body);
}
function verify(req, token, doc) {
  try {
    if (typeof token !== "string" || token.length > 2000) throw Error();
    const [body, sig, extra] = token.split(".");
    if (
      extra ||
      !sig ||
      sig.length !== signature(body).length ||
      !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(signature(body)))
    )
      throw Error();
    const v = JSON.parse(Buffer.from(body, "base64url").toString());
    if (
      v.actor !== String(req.user._id) ||
      v.session !== String(req.authSessionId) ||
      v.revision !== doc.revision ||
      v.hash !== hash(doc.draft) ||
      v.expires < Date.now()
    )
      throw Error();
  } catch {
    throw new AppError(409, "seo_manager.preview_required");
  }
}
async function preview(req, input) {
  const state = await get();
  const draft = validation.normalize(input.draft || state.draft);
  if (input.revision !== state.revision) throw new AppError(409, "seo_manager.conflict");
  const path = validation.path(input.path || "/");
  let fallback = {},
    available = false;
  try {
    const actual = await inspector.fetchPublic(path, { draftProbe: true });
    if (actual.status === 200 && /^text\/html\b/i.test(actual.headers["content-type"] || "")) {
      fallback = rendering.readHtml(actual.html);
      available = true;
    }
  } catch {}
  const meta = rendering.resolve(draft, path, req.lang || "vi", fallback);
  const saved = hash(draft) === hash(state.draft);
  const expiresAt = available && saved ? Date.now() + 300000 : null;
  return {
    metadata: meta,
    head: rendering.head(draft, meta),
    receipt: expiresAt ? receipt(req, state.revision, draft, expiresAt) : "",
    expiresAt,
    saved
  };
}
async function mutate(req, input, action) {
  if (
    !Number.isSafeInteger(input?.revision) ||
    input.revision < 0 ||
    typeof input.requestId !== "string" ||
    !/^[a-f0-9-]{36}$/.test(input.requestId)
  )
    throw new AppError(400, "seo_manager.invalid");
  const draft = action === "save" ? validation.normalize(input.draft) : null;
  const fingerprint = hash([action, input.revision, draft, input.restoreRevision ?? null]);
  const actor = String(req.user._id);
  if (action === "publish") {
    const before = await get();
    const replay = (await Model.findById("site").select("receipts").lean())?.receipts?.find(
      x => x.key === input.requestId
    );
    if (!replay) {
      verify(req, input.previewReceipt, before);
      await inspector.availability(before.draft);
    }
  }
  await Model.init();
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      let doc = await Model.findById("site").session(session).lean();
      if (!doc) {
        await Model.create([{ _id: "site", draft: validation.defaults(), published: validation.defaults() }], {
          session
        });
        doc = await Model.findById("site").session(session).lean();
      }
      const old = doc.receipts.find(x => x.key === input.requestId);
      if (old) {
        if (old.actor !== actor || old.fingerprint !== fingerprint) throw new AppError(409, "seo_manager.conflict");
        result = { ...dto(doc), replayed: true, appliedRevision: old.revision };
        return;
      }
      if (doc.revision !== input.revision) throw new AppError(409, "seo_manager.conflict");
      const next = { revision: doc.revision + 1, updatedBy: req.user._id };
      if (action === "save") next.draft = draft;
      else if (action === "restore") {
        const version = doc.history.find(x => x.revision === input.restoreRevision);
        if (!version) throw new AppError(404, "seo_manager.history_missing");
        next.draft = validation.normalize(version.data);
      } else if (action === "publish") {
        verify(req, input.previewReceipt, doc);
        next.published = validation.normalize(doc.draft);
        next.publishedRevision = next.revision;
        next.publishedAt = new Date();
        next.history = [
          {
            revision: next.revision,
            at: next.publishedAt,
            actor: req.user._id,
            note: validation.string(input.note || "", 300),
            data: next.published
          },
          ...doc.history
        ].slice(0, 20);
      } else throw new AppError(400, "seo_manager.invalid");
      next.receipts = [{ key: input.requestId, actor, fingerprint, revision: next.revision }, ...doc.receipts].slice(
        0,
        20
      );
      const updated = await Model.findOneAndUpdate(
        { _id: "site", revision: doc.revision },
        { $set: next },
        { returnDocument: "after", session }
      ).lean();
      if (!updated) throw new AppError(409, "seo_manager.conflict");
      await Audit.create(
        [
          {
            actor: req.user._id,
            action: "seo." + action,
            resource: "seo",
            target: "website",
            requestId: String(req.id || req.requestId || "").slice(0, 160),
            ip: audit.normalizeIp(req.ip),
            userAgent: String(req.get?.("user-agent") || "").slice(0, 500),
            metadata: {
              revision: next.revision,
              publishedRevision: updated.publishedRevision,
              requestId: input.requestId
            }
          }
        ],
        { session }
      );
      result = { ...dto(updated), replayed: false, appliedRevision: next.revision };
    });
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "seo_manager.conflict");
    throw error;
  } finally {
    await session.endSession();
  }
  if (!result.replayed) {
    realtime.emitLocalPermission("seo.read", "seo:changed", { revision: result.revision, action });
    realtime.emitLocalPermission("audit.read", "admin:audit", { resource: "seo" });
  }
  return result;
}
module.exports = { get, published, preview, mutate, verify, dto, hash };
