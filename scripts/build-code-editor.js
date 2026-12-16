"use strict";
/** Rebuild Monaco from its ESM sources, replacing its vendored sanitizer at module resolution. */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const root = path.resolve(__dirname, "..");
const output = process.argv[2] || path.join(root, "node_modules/.code-editor-vendor");
const monaco = path.resolve(path.dirname(require.resolve("monaco-editor")), "../..");
const yjs = path.dirname(require.resolve("yjs/package.json"));
const lib0 = path.dirname(require.resolve("lib0/package.json"));
const purify = path.join(path.dirname(require.resolve("dompurify")), "purify.es.mjs");
const packageVersion = directory => JSON.parse(fs.readFileSync(path.join(directory, "package.json"))).version;
function identity() {
  return {
    monaco: packageVersion(monaco),
    yjs: packageVersion(yjs),
    dompurify: packageVersion(path.dirname(path.dirname(purify))),
    esbuild: require("esbuild").version,
    source: crypto
      .createHash("sha256")
      .update(fs.readFileSync(__filename))
      .update(fs.readFileSync(path.join(root, "package-lock.json")))
      .digest("hex")
  };
}
async function build() {
  const info = identity();
  if (!require("semver").gte(info.dompurify, "3.5.0")) throw new Error("Unpatched editor sanitizer");
  fs.mkdirSync(output, { recursive: true });
  const result = await require("esbuild").build({
    absWorkingDir: root,
    entryPoints: {
      collaboration: path.join(yjs, "dist/yjs.mjs"),
      editor: path.join(monaco, "esm/vs/editor/editor.main.js"),
      "editor.worker": path.join(monaco, "esm/vs/editor/editor.worker.js"),
      "ts.worker": path.join(monaco, "esm/vs/languages/features/typescript/ts.worker.js"),
      "css.worker": path.join(monaco, "esm/vs/languages/features/css/css.worker.js"),
      "json.worker": path.join(monaco, "esm/vs/languages/features/json/json.worker.js"),
      "html.worker": path.join(monaco, "esm/vs/languages/features/html/html.worker.js")
    },
    outdir: output,
    bundle: true,
    format: "esm",
    splitting: true,
    minify: true,
    target: "es2022",
    loader: { ".ttf": "file" },
    metafile: true,
    legalComments: "linked",
    plugins: [
      {
        name: "patched-editor-sanitizer",
        setup(builder) {
          builder.onResolve({ filter: /\/dompurify\/dompurify\.js$/ }, () => ({ path: purify }));
        }
      }
    ]
  });
  const inputs = Object.keys(result.metafile.inputs);
  if (
    !inputs.some(file => path.resolve(root, file) === purify) ||
    inputs.some(file => /monaco-editor\/esm\/.*\/dompurify\//.test(file))
  )
    throw new Error("Editor build did not replace the vendored sanitizer");
  // Keep the sanitizer test entry internal to the build, never expose an unrelated npm tree.
  fs.copyFileSync(path.join(monaco, "LICENSE"), path.join(output, "MONACO-LICENSE.txt"));
  fs.copyFileSync(path.resolve(path.dirname(purify), "../LICENSE"), path.join(output, "DOMPURIFY-LICENSE.txt"));
  fs.copyFileSync(path.join(yjs, "LICENSE"), path.join(output, "YJS-LICENSE.txt"));
  fs.copyFileSync(path.join(lib0, "LICENSE"), path.join(output, "LIB0-LICENSE.txt"));
  const hashes = {};
  for (const name of fs.readdirSync(output))
    if (fs.statSync(path.join(output, name)).isFile())
      hashes[name] = crypto
        .createHash("sha256")
        .update(fs.readFileSync(path.join(output, name)))
        .digest("hex");
  fs.writeFileSync(path.join(output, "build.json"), JSON.stringify({ ...info, hashes }));
  console.log(JSON.stringify({ ...info, files: Object.keys(hashes).length }));
}
module.exports = { identity };
if (require.main === module) {
  const action = process.argv[2]
    ? build()
    : require("../services/codeEditorVendor")
        .ensure()
        .then(() => console.log("Patched editor assets verified"));
  action.catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
