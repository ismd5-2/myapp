"use strict";
// One closed list for the Admin form and request validator. Nothing here is an MCP grant.
const { z } = require("zod");
const { numeric, allowedPeer } = require("./config");
const AppError = require("../appError");

const bytes = 2 * 1024 * 1024;
const invalid = () => {
  throw new AppError(400, "mcp.fbBadOperation");
};
const specs = new Map();
function field(names, type, schema, props = {}) {
  for (const name of names.split(" ")) specs.set(name, { schema, ui: { type, ...props } });
}
const text = max =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\0-\x08\x0b\x0c\x0e-\x1f]+$/u);
const identifier = z.string().refine(numeric);
field("user peer thread product sender", "id", identifier, { max: 25 });
field("message reply post note", "text", z.string().regex(/^[\w.:+\/=-]{1,256}$/), { max: 256 });
field("reference", "text", z.string().regex(/^[\w-]{16}$/), { max: 16 });
field("name username theme brand search", "text", text(160), { max: 160 });
field("emoji", "text", text(32), { max: 32 });
field("text description", "textarea", text(8000), { max: 8000 });
field("bio", "textarea", text(101), { max: 101 });
field("status", "text", text(60), { max: 60 });
field("currency", "text", z.string().regex(/^[A-Z]{3}$/), { max: 3 });
field("price", "number", z.number().min(0).max(1e15), { min: 0, max: 1e15 });
field("latitude", "number", z.number().min(-90).max(90), { min: -90, max: 90 });
field("longitude", "number", z.number().min(-180).max(180), { min: -180, max: 180 });
field("timestamp", "number", z.number().int().positive().max(Number.MAX_SAFE_INTEGER), {
  min: 1,
  max: Number.MAX_SAFE_INTEGER
});
field("isGroup enabled publish", "checkbox", z.boolean());
const ids = z
  .array(identifier)
  .min(1)
  .max(20)
  .refine(list => new Set(list).size === list.length);
field(
  "members",
  "list",
  ids.refine(list => list.length >= 2)
);
field("photos attachments", "list", ids);
field("tags", "list", z.array(text(60)).max(20));
function choices(name, options) {
  field(name, "select", z.enum(options), { options });
}
choices("reaction", ["LIKE", "LOVE", "CARE", "HAHA", "WOW", "SAD", "ANGRY", "UNDO"]);
choices("origin", ["my_post", "others"]);
choices("kind", ["image", "video", "audio", "gif", "file"]);
choices("category", [
  "Tools",
  "Furniture",
  "Household",
  "Garden",
  "Appliances",
  "Video Games",
  "Books Movies&Music",
  "Bags & Luggage",
  "Women's clothing & shoes",
  "Men's clothing & shoes",
  "Jewelry & Accessories",
  "Health & beauty",
  "Pet Supplies",
  "Baby & kids",
  "Toys & Games",
  "Electronics & computers",
  "Mobile phones",
  "Bicycles",
  "Arts & Crafts",
  "Sports & Outdoors",
  "Auto parts",
  "Musical Instruments",
  "Antiques & Collectibles",
  "Garage Sale",
  "Miscellaneous"
]);
field(
  "file",
  "file",
  z.strictObject({
    name: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[\p{L}\p{M}\p{N} _().-]+$/u)
      .refine(v => !v.startsWith(".")),
    mime: z.string().regex(/^[\w.+-]{1,40}\/[\w.+-]{1,80}$/),
    data: z
      .string()
      .min(4)
      .max(Math.ceil(bytes / 3) * 4)
      .base64()
      .refine(s => Buffer.byteLength(s, "base64") <= bytes)
  }),
  { max: bytes }
);

const actions = new Map();
const catalog = [];
function add(group, name, args = "", write = false) {
  const fields = [],
    shape = {};
  for (const key of args.split(" ").filter(Boolean)) {
    const optional = key.endsWith("?"),
      field = key.replace(/\?$/, "");
    const { schema, ui } = specs.get(field);
    fields.push({ name: field, optional, ...ui });
    shape[field] = optional ? schema.optional() : schema;
  }
  const item = { group, name, write, fields };
  catalog.push(item);
  actions.set(name, { item, schema: z.strictObject(shape) });
}
add("inbox", "watch", "thread isGroup");
add("inbox", "events", "search?");
add("inbox", "stopWatch");
add("inbox", "requests");
add("inbox", "conversations", "search?");
add("inbox", "threads", "search?");
add("inbox", "threadInfo", "thread");
add("inbox", "admins", "thread");
add("inbox", "memberList", "thread");
add("inbox", "health");
add("chat", "send", "peer text reply?", true);
add("chat", "sendGroup", "thread text reply?", true);
add("chat", "upload", "file", true);
add("chat", "sendAttachment", "peer kind attachments text? reply?", true);
add("chat", "groupAttachment", "thread kind attachments text? reply?", true);
add("chat", "edit", "message text", true);
add("chat", "unsend", "message", true);
add("chat", "react", "message emoji", true);
add("chat", "unreact", "message emoji", true);
add("group", "createGroup", "members text", true);
add("group", "admin", "thread user enabled", true);
add("group", "rename", "thread name", true);
add("group", "nickname", "thread user name", true);
add("group", "icon", "thread emoji", true);
add("group", "themes");
add("group", "findTheme", "theme");
add("group", "theme", "thread theme", true);
add("notes", "notes");
add("notes", "createNote", "status", true);
add("notes", "replaceNote", "note status", true);
add("notes", "deleteNote", "note", true);
add("profile", "users", "search");
add("profile", "profile", "user");
add("profile", "notifications");
add("profile", "bio", "bio publish", true);
add("profile", "professional", "enabled", true);
add("profile", "addProfile", "name username", true);
add("profile", "block", "user", true);
add("profile", "unblock", "user", true);
add("profile", "unfriend", "user", true);
add("posts", "publish", "text", true);
add("posts", "postReaction", "post reaction", true);
add("posts", "archive", "post origin", true);
add("posts", "deletePost", "post origin", true);
add("market", "product", "product");
add("market", "listing", "name brand? price currency description tags? category photos latitude longitude", true);
add("bridge", "typing", "thread isGroup enabled", true);
add("bridge", "markRead", "thread timestamp", true);
add("bridge", "goSend", "thread text reply?", true);
add("bridge", "goReact", "thread message emoji?", true);
add("bridge", "goEdit", "message text", true);
add("bridge", "goUnsend", "message", true);
add("bridge", "goImage", "thread file text? reply?", true);
add("bridge", "goFile", "thread file text? reply?", true);
add("bridge", "download", "reference");
add("bridge", "secureSend", "peer text reply? sender?", true);
add("bridge", "secureReact", "peer message sender emoji?", true);
add("bridge", "secureEdit", "peer message text", true);
add("bridge", "secureUnsend", "peer message", true);
add("bridge", "secureTyping", "peer enabled", true);
for (const suffix of ["Image", "Audio", "Video", "Sticker", "Document"]) {
  const caption = ["Image", "Video"].includes(suffix) ? " text?" : "";
  add("bridge", "secure" + suffix, "peer file" + caption + " reply? sender?", true);
}

function validate(name, values, confirmed, session, account) {
  const action = actions.get(name);
  if (!action || (action.item.group === "bridge" && !session.e2ee) || action.item.write !== confirmed) invalid();
  const parsed = action.schema.safeParse(values);
  if (!parsed.success) invalid();
  const args = parsed.data;
  const allowed = peer => allowedPeer(session, peer, account);
  if (
    (args.peer && !allowed(args.peer)) ||
    (args.members && args.members.some(peer => !allowed(peer))) ||
    (args.isGroup === false && !allowed(args.thread)) ||
    (name.startsWith("secure") && name !== "secureReact" && !!args.reply !== !!args.sender)
  )
    invalid();
  return args;
}
module.exports = { catalog, validate, fileLimit: bytes };
