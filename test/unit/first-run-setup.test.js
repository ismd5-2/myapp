const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("runtime branding comes from APP_NAME", () => {
  const view = read("services/view.js");
  const pages = read("routers/pages.js");
  const auth = read("services/auth.js");
  const locales = read("locales/vi.json") + read("locales/en.json");
  assert.match(view, /process\.env\.APP_NAME/);
  assert.match(pages, /process\.env\.APP_NAME/);
  assert.match(auth, /process\.env\.APP_NAME/);
  assert.doesNotMatch(view + pages + auth + locales, /QuangIT/i);
});

test("fresh install has a locked first-run setup flow", () => {
  const setup = read("services/setup.js");
  const router = read("routers/setup.js");
  const guard = read("middleware/setupGuard.js");
  const page = read("views/themes/default/setup/content.ejs");
  assert.match(setup, /role: "admin"/);
  assert.match(setup, /setup_completed/);
  assert.match(router, /post\("\/api\/setup"/);
  assert.match(guard, /redirect\(302, "\/setup"\)/);
  assert.match(page, /data-setup-form/);
  assert.match(page, /APP_NAME/);
});
