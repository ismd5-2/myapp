"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const root = path.resolve(__dirname, "..");
function identity() {
  return {
    ckeditor: require("../package.json").dependencies.ckeditor5,
    sanitizer: require("../package.json").dependencies.dompurify,
    source: crypto
      .createHash("sha256")
      .update(fs.readFileSync(__filename))
      .update(fs.readFileSync(path.join(root, "scripts/studio-ckeditor-entry.js")))
      .update(fs.readFileSync(path.join(root, "package-lock.json")))
      .digest("hex")
  };
}
async function build(output) {
  const modules = process.env.CKEDITOR_NODE_MODULES;
  const moduleRoot = modules || path.join(root, "node_modules");
  const ckeditor = path.join(moduleRoot, "ckeditor5");
  const purify = path.join(path.dirname(require.resolve("dompurify")), "purify.es.mjs");
  await fs.promises.mkdir(output, { recursive: true });
  await require("esbuild").build({
    absWorkingDir: root,
    entryPoints: { ckeditor: path.join(root, "scripts/studio-ckeditor-entry.js") },
    outdir: output,
    bundle: true,
    format: "esm",
    minify: true,
    target: "es2022",
    legalComments: "linked",
    loader: { ".svg": "text", ".woff2": "file", ".woff": "file", ".ttf": "file" },
    plugins: [
      {
        name: "studio-editor-dependencies",
        setup(builder) {
          builder.onResolve({ filter: /^ckeditor5(?:\/|$)/ }, args => ({
            path: path.join(
              ckeditor,
              "dist",
              args.path === "ckeditor5" ? "ckeditor5.js" : args.path.slice("ckeditor5/".length)
            )
          }));
          builder.onResolve({ filter: /^dompurify$/ }, () => ({ path: purify }));
        }
      }
    ]
  });
  fs.copyFileSync(path.join(ckeditor, "COPYING.GPL"), path.join(output, "CKEDITOR-COPYING.GPL"));
  fs.copyFileSync(path.join(ckeditor, "LICENSE.md"), path.join(output, "CKEDITOR-LICENSE.md"));
  fs.copyFileSync(path.resolve(path.dirname(purify), "../LICENSE"), path.join(output, "DOMPURIFY-LICENSE.txt"));
  const hashes = {};
  for (const file of fs.readdirSync(output))
    if (file !== "build.json" && fs.statSync(path.join(output, file)).isFile())
      hashes[file] = crypto
        .createHash("sha256")
        .update(fs.readFileSync(path.join(output, file)))
        .digest("hex");
  fs.writeFileSync(path.join(output, "build.json"), JSON.stringify({ ...identity(), hashes }));
  process.stdout.write("Self-hosted CKEditor assets verified\n");
}
module.exports = { identity, build };
if (require.main === module) {
  const result = process.argv[2] ? build(process.argv[2]) : require("../services/studioEditorVendor").ensure();
  result.catch(error => {
    process.stderr.write(error.message + "\n");
    process.exitCode = 1;
  });
}
