"use strict";
const crypto = require("node:crypto");
const keepDocumentHistory = require("./studioDocumentHistory");
const snapshots = require("./studioSnapshots");
const { isDeepStrictEqual } = require("node:util");
const Template = require("../models/DocumentTemplate");
const Config = require("../models/Config");
const config = require("./config"),
  audit = require("./audit"),
  html = require("./documentHtml"),
  AppError = require("./appError");
const permissions = require("./adminPermissions");
const commonVars = ["appName", "year", "subject", "title", "description", "code", "language", "body", "requestId"];
function key(id) {
  return "document_template_" + id.replace(":", "_");
}
function definition(id) {
  if (["email:layout", "http:layout"].includes(id))
    return { grant: id.startsWith("email") ? "email" : "settings", variables: commonVars, layout: true };
  if (id.startsWith("email:") && Object.hasOwn(require("./emailTemplates").DEFAULTS, id.slice(6)))
    return {
      grant: "email",
      variables: [...commonVars, "name", "link", "expiry", "time", "message", "ip", "userAgent"]
    };
  throw new AppError(404, "errors.page_not_found");
}
function authorize(req, id, write = false) {
  const d = definition(id);
  if (!permissions.can(req.user, d.grant + (write ? ".write" : ".read"))) throw new AppError(403, "errors.forbidden");
  return d;
}
function defaults(id) {
  const d = definition(id);
  if (d.layout) return { mode: "default", css: "", html: { vi: "<main>{{body}}</main>", en: "<main>{{body}}</main>" } };
  return {
    mode: "text",
    css: "",
    html: { vi: "", en: "" },
    layout: "common",
    ...require("./emailTemplates").get(id.slice(6))
  };
}
function validate(id, value) {
  const d = definition(id);
  if (!value || typeof value !== "object" || !["default", "text", "full"].includes(value.mode))
    throw new AppError(400, "layout.invalid");
  const out = { mode: value.mode, css: "", html: {}, layout: value.layout === "standalone" ? "standalone" : "common" };
  if (!d.layout) {
    Object.assign(out, require("./emailTemplates").validate(id.slice(6), value));
    if (value.mode === "full") return out;
  }
  for (const lang of new Set(["vi", "en", ...Object.keys(value.html || {})])) {
    if (require("./languageTags").canonical(lang) !== lang) throw new AppError(400, "layout.invalid");
    const clean = html.validate(value.html?.[lang] ?? "", value.css ?? "", d.variables, {
      language: lang,
      requiredVariable: value.mode === "full" ? "{{body}}" : undefined
    });
    out.html[lang] = clean.html;
    out.css = clean.css;
  }
  return out;
}
async function snapshot(row, id, req) {
  return {
    id,
    sourceLimits: html.limits,
    revision: row?.revision || 0,
    draft: (await snapshots.open(row?.draft)) || defaults(id),
    published: (await snapshots.open(row?.published)) || null,
    draftArchives:
      permissions.can(req?.user, "trash.read") && id.startsWith("email:") && !definition(id).layout
        ? (row?.draftArchives || []).map(({ id, at, mode }) => ({ id, at, mode }))
        : [],
    history: (row?.history || []).map(({ id: historyId, at, note, actor }) => ({
      id: historyId,
      at,
      note,
      actor: actor || null
    }))
  };
}
async function get(req, id) {
  authorize(req, id);
  const result = await snapshot(await Template.findById(id).lean(), id, req);
  if (id === "http:layout")
    result.staticSyncPending = Boolean(await require("../models/ErrorPage").exists({ staticSyncPending: true }));
  return result;
}
function storedValues({ draft, published, history = [], draftArchives = [] } = {}) {
  return [
    draft,
    published,
    ...history.map(entry => entry.published),
    ...draftArchives.flatMap(entry => [entry.draft, entry.replacement])
  ];
}

async function mutate(req, id, action, input) {
  const d = authorize(req, id, true);
  const draftAction = ["archive-draft", "restore-draft", "purge-draft"].includes(action);
  if (draftAction && (d.layout || !id.startsWith("email:") || !permissions.can(req.user, "trash.write")))
    throw new AppError(403, "errors.forbidden");
  if (!Number.isSafeInteger(input.revision) || input.revision < 0) throw new AppError(400, "layout.invalid");
  let preparedDraft;
  if (action === "save") {
    const previous = await Template.findById(id).select("revision").lean();
    if ((previous?.revision || 0) !== input.revision) throw new AppError(409, "layout.conflict");
    const clean = validate(id, input.draft);
    if (clean.mode === "full" && !permissions.can(req.user, "layout.code")) throw new AppError(403, "errors.forbidden");
    preparedDraft = await snapshots.prepare(clean);
  }
  const row = await audit.transaction(
    req,
    { action: "document-template." + action, resource: "document-template", target: id },
    async ({ session, afterCommit }) => {
      const old = await Template.findById(id).session(session).lean();
      if ((old?.revision || 0) !== input.revision) throw new AppError(409, "layout.conflict");
      let draft = old?.draft || defaults(id),
        published = old?.published || null,
        history = old?.history || [],
        draftArchives = old?.draftArchives || [];
      if (draftAction) {
        if (!old) throw new AppError(404, "layout.version_missing");
        if (action === "archive-draft") {
          const priorDraft = await snapshots.open(draft);
          const replacement = validate(id, (await snapshots.open(published)) || defaults(id));
          if (isDeepStrictEqual(priorDraft, replacement) || draftArchives.length >= 5)
            throw new AppError(409, "layout.conflict");
          if (priorDraft.mode === "full" && !permissions.can(req.user, "layout.code"))
            throw new AppError(403, "errors.forbidden");
          const archived = validate(id, priorDraft);
          const replacementStorage = snapshots.isStored(published) ? published : replacement;
          draftArchives = [
            ...draftArchives,
            {
              id: crypto.randomUUID(),
              at: new Date(),
              mode: archived.mode,
              draft: snapshots.isStored(draft) ? draft : archived,
              replacement: replacementStorage
            }
          ];
          draft = replacementStorage;
        } else {
          const found = draftArchives.find(item => item.id === input.id);
          if (!found) throw new AppError(404, "layout.version_missing");
          if (found.mode === "full" && !permissions.can(req.user, "layout.code"))
            throw new AppError(403, "errors.forbidden");
          if (action === "restore-draft") {
            if (
              !isDeepStrictEqual(draft, found.replacement) &&
              !isDeepStrictEqual(await snapshots.open(draft), await snapshots.open(found.replacement))
            )
              throw new AppError(409, "layout.conflict");
            const restored = validate(id, await snapshots.open(found.draft));
            draft = snapshots.isStored(found.draft) ? found.draft : restored;
          } else if (input.confirm !== "PURGE") throw new AppError(400, "errors.validation");
          draftArchives = draftArchives.filter(item => item.id !== input.id);
        }
      } else if (action === "save") draft = await snapshots.activate(preparedDraft, session);
      else if (action === "restore") {
        const found = history.find(x => x.id === input.id);
        if (!found) throw new AppError(404, "layout.version_missing");
        const restored = validate(id, (await snapshots.open(found.published)) || defaults(id));
        draft = snapshots.isStored(found.published) ? found.published : restored;
      } else if (action === "publish") {
        const validated = validate(id, await snapshots.open(draft));
        published = snapshots.isStored(draft) ? draft : validated;
        history = keepDocumentHistory([
          ...history,
          {
            id: crypto.randomUUID(),
            at: new Date(),
            actor: req.user._id,
            note: String(input.note || "").slice(0, 160),
            published: old?.published || defaults(id)
          }
        ]);
        const k = key(id);
        await Config.updateOne(
          { key: k },
          { $set: { value: published, type: "object", public: false, updatedBy: req.user._id }, $inc: { revision: 1 } },
          { upsert: true, session }
        );
        // Legacy template endpoints and runtime use the exact same published content.
        if (!definition(id).layout)
          await Config.updateOne(
            { key: "email_template_" + id.slice(6) },
            { $set: { value: published, type: "object", public: false }, $inc: { revision: 1 } },
            { upsert: true, session }
          );
        afterCommit(() => config.refresh());
        if (id === "http:layout") {
          await require("../models/ErrorPage").updateMany(
            { _id: { $in: [502, 503, 504] }, published: { $ne: null } },
            { $set: { staticSyncPending: true } },
            { session }
          );
          afterCommit(() => require("./errorPages").syncStatic());
        }
      } else throw new AppError(400, "layout.invalid");
      if (!permissions.can(req.user, "layout.code") && (await snapshots.open(draft)).mode === "full")
        throw new AppError(403, "errors.forbidden");
      if (draftAction && Buffer.byteLength(JSON.stringify(draftArchives)) > 4 * 1024 * 1024)
        throw new AppError(413, "errors.payload_too_large");
      keepDocumentHistory.assertFits({ _id: id, draft, published, history, draftArchives, updatedBy: req.user._id });
      let row;
      try {
        row = await Template.findOneAndUpdate(
          { _id: id, revision: input.revision },
          { $set: { draft, published, history, draftArchives, updatedBy: req.user._id }, $inc: { revision: 1 } },
          { upsert: !old, returnDocument: "after", session }
        ).lean();
      } catch (e) {
        if (e.code === 11000) throw new AppError(409, "layout.conflict");
        throw e;
      }
      if (!row) throw new AppError(409, "layout.conflict");
      await snapshots.retire(storedValues(old || {}), storedValues(row), session);
      return row;
    }
  );
  const result = await snapshot(row, id, req);
  if (id === "http:layout")
    result.staticSyncPending = await require("../models/ErrorPage").exists({ staticSyncPending: true }).then(Boolean);
  return result;
}
function common(purpose) {
  return config.get(key(purpose + ":layout"), null);
}
function wrap(purpose, body, values = {}, standalone = false, commonOverride) {
  const layout = commonOverride === undefined ? common(purpose) : commonOverride,
    lang = require("./languageTags").match(values.language, Object.keys(layout?.html || {}), "vi");
  return !standalone && layout?.mode === "full"
    ? html.document(layout.html[lang], layout.css, { ...values, body }, ["body"])
    : html.document(body);
}
module.exports = { get, mutate, validate, defaults, common, wrap, definition };
