/** Build installable examples from checked-in source; no generated binary is required in Git. */
const fs = require("node:fs/promises");
const path = require("node:path");
const { ZipFile } = require("yazl");

const EXAMPLES = new Set(["personal-notes", "url-shortener", "qr-studio", "file-manager"]);

module.exports = async function example(id = "personal-notes") {
  if (!EXAMPLES.has(id)) throw new Error("Unknown addon example");
  const zip = new ZipFile();
  for (const name of ["addon.json", "server.js", "ui.js"])
    zip.addBuffer(await fs.readFile(path.join(__dirname, "../../examples/addons", id, name)), name);
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    zip.outputStream.on("data", chunk => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  zip.end();
  return result;
};
