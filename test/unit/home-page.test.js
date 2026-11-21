const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");

const root = path.resolve(__dirname, "../..");
const file = path.join(root, "views/themes/default/home/content.ejs");

const render = ({ user, ...data } = {}) =>
  ejs.renderFile(file, {
    systemData: {
      loggedin: Boolean(user),
      dataUser: user,
      dynamicConfig: {
        site_url: "",
        site_logo: "/media/logos/logo.svg"
      }
    },
    lang: "vi",
    currentPath: "/",
    languages: [
      { code: "vi", name: "Tiếng Việt" },
      { code: "en", name: "English" }
    ],
    t: key => key.split(".").reduce((node, part) => node?.[part], require("../../locales/vi.json")) || key,
    ...data
  });

test("home renders Quang portfolio identity and contact actions", async () => {
  const html = await render();
  assert.match(html, /Nguyễn Thành Quang/);
  assert.match(html, /Full-Stack Developer/);
  assert.match(html, /Available for work/);
  assert.match(html, /sms:0336802211/);
  assert.match(html, /https:\/\/zalo\.vn\/0336802211/);
  assert.match(html, /https:\/\/facebook\.com\/Quang1005/);
  assert.match(html, /mailto:thanhquang38ht15@gmail\.com/);
  assert.match(html, /src="\/media\/logos\/logo\.svg"/);
  assert.match(html, /href="\/terms"/);
  assert.match(html, /href="\/privacy"/);
});

test("portfolio homepage uses isolated assets and avatar fallback", () => {
  const source = fs.readFileSync(file, "utf8");
  const css = fs.readFileSync(path.join(root, "public/css/home.css"), "utf8");
  const script = fs.readFileSync(path.join(root, "public/js/home.js"), "utf8");

  assert.match(source, /\/css\/home\.css/);
  assert.match(source, /\/js\/home\.js/);
  assert.match(source, /data-avatar-fallback/);
  assert.match(css, /\.portfolio-home/);
  assert.match(css, /\.portfolio-avatar-ring/);
  assert.match(script, /IntersectionObserver/);
  assert.match(script, /dataAvatarFallback|avatarFallback|dataset\.avatarFallback/);
});

test("homepage exposes member shortcuts beside published content and respects account restrictions", async () => {
  const siteLayout = { homepage: "<h1>Studio home</h1>", footer: null };
  for (const user of [null, { accountControl: { forcePasswordChange: true } }, {}]) {
    const html = await render({ user, siteLayout });
    assert.match(html, /data-custom-homepage><h1>Studio home<\/h1>/);
    if (user && !user.accountControl) {
      assert.match(html, /data-user-quick-access/);
      assert.match(html, /href="\/app"/);
      assert.match(html, /href="\/shop\?tab=orders"/);
    } else {
      assert.doesNotMatch(html, /data-user-quick-access/);
    }
  }
});

test("portfolio homepage keeps its own footer and suppresses the shared app footer", () => {
  const home = fs.readFileSync(file, "utf8");
  const container = fs.readFileSync(path.join(root, "views/themes/default/container.ejs"), "utf8");

  assert.match(home, /Made by/);
  assert.match(home, /2021/);
  assert.match(container, /systemData\.render_content !== "home\/content"/);
  assert.match(container, /include\('footer\/content'\)/);
});

test("home has no fake email subscription or demo controls", () => {
  const source = fs.readFileSync(file, "utf8");
  assert.doesNotMatch(source, /coming_soon|successfully subscribed|\/test|load-modal|setTimeout/i);
});
