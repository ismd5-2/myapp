const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
// Read a template and its external account scripts after the R5 extraction.
function viewSource(file) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  return (
    source +
    [...source.matchAll(/<script src="(\/js\/profile-[\w-]+\.js)(?=["?])/g)]
      .map(([, src]) => "\n" + fs.readFileSync(path.join(root, "public", src), "utf8"))
      .join("")
  );
}
module.exports = { viewSource };
