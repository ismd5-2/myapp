const { execFileSync } = require("node:child_process");
const path = require("node:path");

function isSourceExcluded(file) {
  const scope = execFileSync(
    "php",
    [
      "-r",
      'require $argv[1]; echo releaseScopePath($argv[2], "100644", "100644", "", "");',
      path.join(__dirname, "../../scripts/release-scope.php"),
      file
    ],
    { encoding: "utf8" }
  );
  return ["DOCS_ONLY", "TEST_ONLY", "CI_ONLY", "INDEPENDENT_PIPELINE"].includes(scope);
}

module.exports = { isSourceExcluded };
