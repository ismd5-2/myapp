/** Build the installable example from checked-in source; no generated binary is required in Git. */
const fs = require("node:fs/promises");
const path = require("node:path");
const { ZipFile } = require("yazl");
module.exports = async function example() {
  const zip = new ZipFile();
  for (const name of ["addon.json", "server.js", "ui.js"])
    zip.addBuffer(await fs.readFile(path.join(__dirname, "../../examples/addons/personal-notes", name)), name);
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    zip.outputStream.on("data", chunk => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  zip.end();
  return result;
};
