const { absolute, relative, rewriteCss } = require("./transform");

const tags = new Set(
  "html head body title style link main header footer nav section article aside address div span p a strong em b i u s small mark sub sup h1 h2 h3 h4 h5 h6 pre code blockquote q ul ol li dl dt dd table caption thead tbody tfoot tr th td col colgroup hr br wbr figure figcaption picture img source details summary time kbd samp var abbr".split(
    " "
  )
);
const attributes = new Set(
  "id class title lang dir role style alt width height colspan rowspan scope start reversed open hidden media type sizes datetime".split(
    " "
  )
);
const policy =
  "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'";

function cssSnapshot(text, base, file, assets, libraries) {
  return rewriteCss(
    text,
    url => {
      const target = assets.get(absolute(url, base));
      return target ? relative(file, target) : "data:,";
    },
    libraries
  );
}
function parse(text, libraries) {
  return libraries.htmlparser2.parseDocument(text, { decodeEntities: true });
}
function links(text, base, libraries) {
  return libraries.htmlparser2.DomUtils.findAll(node => node.name === "a", parse(text, libraries).children)
    .map(node => absolute(node.attribs.href, base))
    .filter(Boolean);
}
function snapshot(text, base, file, pages, assets, libraries) {
  const doc = parse(text, libraries);
  const { DomUtils } = libraries.htmlparser2;
  const stack = [...doc.children];
  let head;
  while (stack.length) {
    const node = stack.pop();
    if (node.type === "text") continue;
    if (!tags.has(node.name)) {
      DomUtils.removeElement(node);
      continue;
    }
    const original = node.attribs || {};
    const attrs = Object.create(null);
    const local = (value, collection) => {
      if (value?.startsWith("#") && collection === pages) return value;
      const target = collection.get(absolute(value, base));
      return target ? relative(file, target) + new URL(value, base).hash : "";
    };
    if (node.name === "head") head = node;
    if (node.name === "link") {
      const href = local(original.href, assets);
      if (String(original.rel).toLowerCase() !== "stylesheet" || !href) {
        DomUtils.removeElement(node);
        continue;
      }
      Object.assign(attrs, { rel: "stylesheet", href });
    }
    if (node.name === "a") {
      const href = local(original.href, pages);
      if (href) attrs.href = href;
    }
    if (node.name === "img" || node.name === "source") {
      const src = local(original.src, assets);
      if (src) attrs.src = src;
      if (original.srcset) {
        const images = original.srcset.split(",").flatMap(candidate => {
          const [uri, size] = candidate.trim().split(/\s+/);
          const url = local(uri, assets);
          return url ? [url + (/^(\d+w|\d+(\.\d+)?x)$/.test(size) ? " " + size : "")] : [];
        });
        if (images.length) attrs.srcset = images.join(", ");
      }
    }
    for (const [key, value] of Object.entries(original)) {
      if (attributes.has(key) || /^aria-[a-z-]+$/.test(key))
        attrs[key] = key === "style" ? cssSnapshot(value, base, file, assets, libraries) : value;
    }
    node.attribs = attrs;
    if (node.name === "style") {
      for (const child of node.children) {
        if (child.type === "text")
          child.data = cssSnapshot(child.data, base, file, assets, libraries).replace(/<\/style/gi, "");
      }
    } else {
      for (const child of node.children || []) stack.push(child);
    }
  }
  const meta = parse(
    '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">',
    libraries
  ).children;
  if (head) for (const element of meta.reverse()) DomUtils.prependChild(head, element);
  const output = libraries.domSerializer.default(doc, { encodeEntities: "utf8" });
  return (
    "<!doctype html>" +
    (head
      ? output
      : '<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
        policy +
        '"></head>' +
        output)
  );
}

module.exports = { cssSnapshot, links, snapshot };
