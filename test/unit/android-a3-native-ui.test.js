const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../..");
const source = file => fs.readFileSync(path.join(root, file), "utf8");

test("native login defaults to server-backed remembered session without exposed toggles", () => {
  const main = source("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  assert.match(main, /vm\.login\(identifier, password, true\)/);
  assert.doesNotMatch(main, /Checkbox\(rememberSession|moreOptions|action\(R\.string\.forget_device\)/);
});

test("native startup separates loading from failures and only offers maintenance admin entry", () => {
  const main = source("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  assert.match(
    main,
    /if \(ui\.screen == Screen\.CONNECT\)[\s\S]*AppLoading\(padding, stringResource\(R\.string\.app_name\)\)/
  );
  assert.match(main, /Screen\.CONNECT, Screen\.CONNECT_ERROR -> \{/);
  assert.match(main, /if \(ui\.maintenance\) action\(R\.string\.admin_entry\)/);
  assert.match(main, /if \(status\.maintenance && !privateSession\)[\s\S]*Screen\.CONNECT_ERROR/);
  assert.doesNotMatch(main, /action\(R\.string\.forget_device\)/);
  assert.match(main, /setOf\(Screen\.CONNECT, Screen\.CONNECT_ERROR, Screen\.LOGIN/);
});

test("registration has a compact password meter and no website footer", () => {
  const main = source("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  const design = source("android/native/app/src/main/java/com/ismd5/app/AuthDesign.kt");
  assert.match(main, /Screen\.REGISTER -> \{[\s\S]*PasswordValidation\(password\)/);
  assert.match(design, /LinearProgressIndicator\(progress = \{ strength \/ 4f \}/);
  assert.doesNotMatch(design, /Text\(siteName, Modifier\.align\(Alignment\.CenterHorizontally\)/);
});

test("native maintenance status is public ahead of guards and uses real CSRF middleware", () => {
  const index = source("routers/index.js");
  const app = source("app.js");
  assert.match(index, /app\.get\("\/api\/system\/native-status", csrf/);
  assert.ok(
    app.indexOf("\n  routers.public(app);") > 0 &&
      app.indexOf("\n  routers.public(app);") < app.indexOf("\n  middleware(app);")
  );
  assert.match(index, /maintenance: require\("\.\.\/services\/maintenancePolicy"\)\.enabled\(\)/);
  assert.match(index, /siteName: require\("\.\.\/services\/siteSettings"\)\.get\(\)\.appName/);
});

test("A3 tabs use native API and gate visibility using server grants", () => {
  const dashboard = source("android/native/app/src/main/java/com/ismd5/app/AdminDashboard.kt");
  const contract = source("android/native/core/src/main/kotlin/com/ismd5/core/AdminContract.kt");
  assert.match(dashboard, /AdminSection\.entries\.filter \{ it\.permitted\(access\) \}/);
  const gate = contract.split("fun permitted(access: AdminAccess): Boolean =")[1].split("\n}")[0];
  assert.match(gate, /^\s*access\.available &&/);
  assert.match(gate, /&&\s*\(grant == null \|\| access\.can\(grant\) \|\|/);
  assert.doesNotMatch(dashboard, /WebView|loadUrl/);
});
