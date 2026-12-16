"use strict";
const { isDeepStrictEqual } = require("node:util");
const { tree } = require("../admin-assets/js/studio-blocks");
const snapshots = require("./studioSnapshots");
const AppError = require("./appError");

const requireValid = ok => {
  if (!ok) throw new AppError(400, "layout.invalid");
};
const fields = (value, keys) =>
  requireValid(
    value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every(k => keys.includes(k))
  );
const optionalBoolean = value => value === undefined || typeof value === "boolean";
const readonly = () => process.env.STUDIO_BLOCKS_READ_ONLY === "1";
function digest(item) {
  // Local node IDs vary between instances. Compare the actual content, style and child order.
  const order = value =>
    Array.isArray(value)
      ? value.map(order)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.keys(value)
              .filter(k => k !== "id" && k !== "link")
              .sort()
              .map(k => [k, order(value[k])])
          )
        : value;
  return require("node:crypto")
    .createHash("sha256")
    .update(JSON.stringify(order(item)))
    .digest("hex");
}
function validate(builder) {
  fields(builder, ["version", "state", "original", "roots"]);
  requireValid(builder.version === 1 && ["active", "archived"].includes(builder.state));
  snapshots.checkSource(builder.original, "HTML");
  const seen = new Set();
  let bytes = 0;
  function visit(items, depth, pinned = false) {
    requireValid(Array.isArray(items) && depth <= 24 && items.length <= 2000);
    for (const item of items) {
      fields(item, ["id", "kind", "name", "locked", "props", "children", "responsive", "link"]);
      const { id, name, kind, locked, props, responsive, children } = item;
      requireValid(typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id) && !seen.has(id) && seen.size < 2000);
      seen.add(id);
      requireValid(["html", "text", "grid", "flex"].includes(kind) && optionalBoolean(locked));
      requireValid(name === undefined || (typeof name === "string" && name.length <= 100));
      const container = kind === "grid" || kind === "flex";
      fields(props, container ? ["tone"] : ["tone", kind]);
      requireValid(props.tone === undefined || ["primary", "success"].includes(props.tone));
      requireValid(Array.isArray(children));
      if (!container) {
        requireValid(children.length === 0 && typeof props[kind] === "string");
        bytes += Buffer.byteLength(props[kind]);
        if (bytes > snapshots.sourceLimit) throw new AppError(413, "layout.project_too_large");
      }
      fields(responsive, tree.breakpoints);
      for (const rule of Object.values(responsive)) {
        fields(rule, ["columns", "hidden", "gap", "direction"]);
        requireValid(optionalBoolean(rule.hidden));
        if (rule.columns !== undefined)
          requireValid(kind === "grid" && Number.isInteger(rule.columns) && rule.columns >= 1 && rule.columns <= 12);
        if (rule.gap !== undefined)
          requireValid(container && Number.isInteger(rule.gap) && rule.gap >= 0 && rule.gap <= 10);
        if (rule.direction !== undefined) requireValid(kind === "flex" && ["column", "row"].includes(rule.direction));
      }
      if (children.length) visit(children, depth + 1, pinned || Object.hasOwn(item, "link"));
      if (Object.hasOwn(item, "link")) {
        fields(item.link, ["id", "version", "digest"]);
        const ref = item.link;
        requireValid(
          !pinned &&
            typeof ref.id === "string" &&
            /^[a-f0-9-]{36}$/.test(ref.id) &&
            Number.isSafeInteger(ref.version) &&
            ref.version > 0 &&
            ref.digest === digest(item)
        );
      }
    }
  }
  visit(builder.roots, 1);
}
function section(page, normalize) {
  const plain = normalize(page);
  if (!Object.hasOwn(page, "builder")) return plain;
  const { builder } = page;
  validate(builder);
  const html = snapshots.checkSource(tree.render(builder), "HTML");
  if (builder.state === "active") {
    // Never choose silently between the two sides of an imported or edited file.
    if (page.html !== html) requireValid(plain.html === normalize({ ...page, html }).html);
  }
  return { ...plain, builder: structuredClone(builder) };
}
function guard(previous, next, replaced) {
  const before = new Map((previous.pages || []).map(p => [p.slug, p.builder]));
  const after = new Map((next.pages || []).map(p => [p.slug, p.builder]));
  for (const slug of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(slug),
      b = after.get(slug);
    if (readonly() && !isDeepStrictEqual(a, b)) throw new AppError(409, "studio_pro.tree_frozen");
    if (a && !b && after.has(slug)) requireValid(Array.isArray(replaced) && replaced.includes(slug));
  }
}
function styles() {
  let css = ".sb-grid{display:grid;grid-template-columns:repeat(1,minmax(0,1fr))}.sb-flex{display:flex;flex-wrap:wrap}";
  for (const [bp, width] of [
    ["xs", 0],
    ["md", 768],
    ["lg", 992]
  ]) {
    const prefix = ".sb-" + bp + "-";
    if (width) css += "@media(min-width:" + width + "px){";
    for (let i = 1; i <= 12; i++) css += prefix + i + "{grid-template-columns:repeat(" + i + ",minmax(0,1fr))}";
    for (let i = 0; i <= 10; i++) css += prefix + "gap-" + i + "{gap:" + i * 0.25 + "rem}";
    for (const direction of ["row", "column"]) css += prefix + direction + "{flex-direction:" + direction + "}";
    css +=
      prefix +
      "hide{display:none}" +
      prefix +
      "show{display:block}:where(.sb-flex)" +
      prefix +
      "show{display:flex}:where(.sb-grid)" +
      prefix +
      "show{display:grid}";
    if (width) css += "}";
  }
  return css;
}
module.exports = { digest, section, guard, readonly, styles, validate };
