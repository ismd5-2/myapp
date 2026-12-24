const fs = require("fs");
const path = require("path");
const loadDictionary = require("../locales");

const root = path.resolve(__dirname, "..");
function flatten(obj, prefix = "") {
  return Object.entries(obj)
    .flatMap(([key, value]) => {
      const full = prefix ? `${prefix}.${key}` : key;
      return value && typeof value === "object" && !Array.isArray(value) ? flatten(value, full) : [full];
    })
    .sort();
}
function fail(message) {
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
}
function ok(message) {
  process.stdout.write(`OK: ${message}\n`);
}

const vi = loadDictionary("vi");
const en = loadDictionary("en");
const viKeys = flatten(vi),
  enKeys = flatten(en);
if (JSON.stringify(viKeys) !== JSON.stringify(enKeys)) fail("Locale keys differ between vi and en");
else {
  try {
    require("../services/i18n").validateDictionaries();
    ok(`Locale parity (${viKeys.length} keys and placeholders)`);
  } catch (error) {
    fail(error.message);
  }
}
try {
  const coverage = require("./check-admin-guides").checkAdminGuides();
  ok(
    "Complete vi/en Admin guides for " + coverage.system + " System and " + coverage.advanced + " Advanced System tabs"
  );
} catch (error) {
  fail(error.message);
}

const compose = fs.readFileSync(path.join(root, "docker-compose.yml"), "utf8");
const jwtLine = compose.split(/\r?\n/).find(line => line.trim().startsWith("JWT_SECRET:")) || "";
if (jwtLine && !jwtLine.includes("${JWT_SECRET")) fail("docker-compose.yml appears to contain a hard-coded JWT secret");
else ok("No hard-coded JWT secret in compose");

const forbidden = ["techcombank", "vietcombank", "mbbank", "/api/v1/techcombank"];
function collectText(dir, extensions) {
  // Banking is explicitly allowed only as an optional isolated addon.
  if (path.resolve(dir) === path.join(root, "examples/addons/banking")) return "";
  if (!fs.existsSync(dir)) return "";
  let output = "";
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) output += collectText(target, extensions);
    else if (extensions.some(extension => entry.name.endsWith(extension))) {
      output += "\n" + fs.readFileSync(target, "utf8").toLowerCase();
    }
  }
  return output;
}
const sourceDirs = ["models", "routers", "services", "middleware", "examples/addons"];
const source = sourceDirs.map(dir => collectText(path.join(root, dir), [".js"])).join("\n");
const themeSource = collectText(path.join(root, "views", "themes"), [".ejs"]);
const found = forbidden.filter(term => (source + "\n" + themeSource).includes(term));
if (found.length) fail(`Excluded banking terms found: ${found.join(", ")}`);
else ok("Banking stays outside core modules and theme views");

if (!process.exitCode) ok("Project static checks passed");

const frontendFiles = [
  "views/layouts/main.ejs",
  "views/legacy/header.ejs",
  "views/legacy/sidebar.ejs",
  "public/assets/js/legacy-ui.js"
];
let frontendSource = frontendFiles
  .filter(file => fs.existsSync(path.join(root, file)))
  .map(file => fs.readFileSync(path.join(root, file), "utf8").toLowerCase())
  .join("\n");
const frontendForbidden = ["techcombank", "vietcombank", "mbbank", "jsencrypt", "crypto-js"];
const frontendFound = frontendForbidden.filter(term => frontendSource.includes(term));
if (frontendFound.length) fail(`Forbidden legacy frontend terms found: ${frontendFound.join(", ")}`);
else ok("Legacy frontend excludes banking and obsolete crypto");
for (const file of [
  "public/plugins/global/plugins.bundle.css",
  "public/plugins/global/plugins.bundle.js",
  "public/css/style.bundle.css",
  "public/css/custom.css"
]) {
  if (!fs.existsSync(path.join(root, file))) fail(`Missing legacy UI asset: ${file}`);
  else ok(`Legacy UI asset present: ${file}`);
}
