const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");

const file = path.resolve(__dirname, "../../views/themes/default/home/content.ejs");
const render = user => ejs.renderFile(file, {
  configs: { siteDescription: "Giới thiệu về QuangIT" },
  systemData: { loggedin: Boolean(user), dynamicConfig: {
    site_title: "QuangIT", site_description: "Default", site_logo: "/logo.svg"
  } },
  t: key => key
});

test("home shows configured description and appropriate account actions", async () => {
  const guest = await render(null);
  assert.match(guest, /Giới thiệu về QuangIT/);
  assert.match(guest, /href="\/auth\/login"/);
  assert.match(guest, /href="\/auth\/register"/);
  const signedIn = await render({ id: "user" });
  assert.match(signedIn, /href="\/profile"/);
  assert.doesNotMatch(signedIn, /href="\/auth\/login"/);
});

test("home has no fake email subscription or demo controls", () => {
  const source = fs.readFileSync(file, "utf8");
  assert.doesNotMatch(source, /coming_soon|successfully subscribed|\/test|load-modal|setTimeout/i);
});
