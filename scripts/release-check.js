const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const root = path.resolve(__dirname, "..");

function fail(message) {
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
}
function ok(message) {
  process.stdout.write(`OK: ${message}\n`);
}

for (const file of ["CHANGELOG.md", "docs/MIGRATION_COMPLETENESS.md", "RELEASE.md", ".env.example", ".gitignore"]) {
  if (!fs.existsSync(path.join(root, file))) fail(`Missing release file: ${file}`);
  else ok(`Found ${file}`);
}
const ignored = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
for (const entry of [".env", "node_modules/", "backups/", "*.log"])
  if (!ignored.includes(entry)) fail(`.gitignore missing ${entry}`);
const check = spawnSync(process.execPath, [path.join(root, "scripts/check-project.js")], {
  cwd: root,
  stdio: "inherit"
});
if (check.status !== 0) fail("Static project check failed");
else ok("Static project check passed");
if (!process.exitCode) ok("Release preflight passed");

const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) fail(`Invalid release version: ${pkg.version}`);
else ok(`Release version is ${pkg.version}`);
if (fs.existsSync(path.join(root, "public/admin"))) fail("Legacy public/admin frontend must not ship");
else ok("Legacy admin frontend removed");
const envExample = fs.readFileSync(path.join(root, ".env.example"), "utf8");
if (!/^MONGO_URI=mongodb:\/\/mongodb:27017\/app$/m.test(envExample))
  fail(".env.example Mongo host must match compose service mongodb");
else ok("Example Mongo URI matches compose");

const archives = fs.readdirSync(root).filter(name => /\.(zip|tar\.gz|tgz)$/i.test(name));
if (archives.length) fail(`Release archives must not be committed: ${archives.join(", ")}`);
