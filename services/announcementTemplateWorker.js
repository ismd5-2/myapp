const ejs = require("ejs");
const vm = require("node:vm");
// Functions are serialized into the child VM; no host callback enters the context.
function translate(key, vars = {}) {
  const values = { appName: site.name, ...vars };
  return String(messages[key] ?? key).replace(/{{\s*([^}\s]+)\s*}}/g, (_, name) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : "{{" + name + "}}"
  );
}
function escapeHtml(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );
}
process.once("message", ({ source, lang, messages, site, unlimited }) => {
  try {
    const template = new ejs.Template(source, { compileDebug: false });
    template.generateSource();
    const setup =
      "const messages=" +
      JSON.stringify(messages) +
      ";const lang=" +
      JSON.stringify(lang) +
      ";const site=" +
      JSON.stringify(site) +
      ";const t=" +
      translate.toString() +
      ";const escapeFn=" +
      escapeHtml.toString() +
      ";";
    const html = vm.runInNewContext(
      setup +
        "const include=()=>{throw new Error('Includes unavailable')};let __output='';const __append=value=>{if(value!==null&&value!==undefined)__output+=value;};" +
        template.source +
        ";__output;",
      Object.create(null),
      {
        timeout: 250,
        contextCodeGeneration: { strings: false, wasm: false }
      }
    );
    if (!unlimited && Buffer.byteLength(html) > 256000) throw new Error("Output too large");
    const json = value => JSON.stringify(value).replace(/</g, "\\u003c");
    // Keep the full catalog inside the server VM; export only references used by this document.
    const prefixes = [
      ...[...html.matchAll(/App\.t\(\x60([a-zA-Z0-9_.]+)\$\{/g)].map(match => match[1]),
      ...[...html.matchAll(/App\.t\(\[["']([a-zA-Z0-9_]+)["']\s*,/g)].map(match => match[1] + ".")
    ];
    const clientMessages = Object.fromEntries(
      Object.entries(messages).filter(
        ([key]) =>
          html.includes(JSON.stringify(key)) ||
          html.includes("'" + key + "'") ||
          prefixes.some(prefix => key.startsWith(prefix))
      )
    );
    const client =
      "(()=>{const messages=" +
      json(clientMessages) +
      ";const site=" +
      json(site) +
      ";window.App={t:" +
      translate.toString() +
      "};})();window.lang=" +
      json(lang) +
      ";";
    process.send({
      html:
        '<!doctype html><html lang="' +
        lang +
        '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        "<style>body{margin:0;padding:16px;font:16px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}img{max-width:100%}button{cursor:pointer}</style>" +
        "<script>" +
        client +
        "</script></head><body>" +
        html +
        "</body></html>"
    });
  } catch {
    process.send({ error: true });
  }
});
