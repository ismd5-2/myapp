const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");

const root = path.resolve(__dirname, "../..");
const file = path.join(root, "views/themes/default/home/content.ejs");

const render = ({ user, lang = "vi", ...data } = {}) =>
  ejs.renderFile(file, {
    systemData: {
      loggedin: Boolean(user),
      dataUser: user,
      dynamicConfig: {
        site_url: "",
        site_logo: "/media/logos/logo.svg"
      }
    },
    lang,
    currentPath: "/",
    languages: [
      { code: "vi", name: "Tiếng Việt" },
      { code: "en", name: "English" }
    ],
    t: key => key.split(".").reduce((node, part) => node?.[part], require(`../../locales/${lang}.json`)) || key,
    ...data
  });

test("home renders Quang portfolio identity and contact actions", async () => {
  const html = await render();
  assert.match(html, /Nguyễn Thành Quang/);
  assert.match(html, /Full-Stack Developer/);
  assert.match(html, /Sẵn sàng hợp tác/);
  assert.match(html, /href="\/support\/contact"/);
  assert.match(html, /href="\/support"/);
  const english = await render({ lang: "en" });
  assert.match(english, /Available for work/);
  assert.match(english, /Connect with me/);
  assert.doesNotMatch(english, /public_home\.|Sẵn sàng hợp tác/);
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
  const css = fs.readFileSync(path.join(root, "public/css/portfolio.css"), "utf8");
  const script = fs.readFileSync(path.join(root, "public/js/home.js"), "utf8");

  assert.match(source, /\/css\/portfolio\.css/);
  assert.match(source, /\/js\/home\.js/);
  assert.match(source, /data-avatar-fallback/);
  assert.match(css, /\.home-landscape/);
  for (const variant of ["", "-night", "-mobile", "-mobile-night"]) {
    const asset = "/media/illustrations/lake" + variant + ".png";
    assert.ok(css.includes(asset));
    assert.ok(fs.existsSync(path.join(root, "public", asset)));
  }
  assert.ok(fs.existsSync(path.join(root, "public/media/logos/logo-2.svg")));
  assert.match(script, /IntersectionObserver/);
  assert.match(script, /dataAvatarFallback|avatarFallback|dataset\.avatarFallback/);
});

test("homepage exposes member shortcuts beside published content and respects account restrictions", async () => {
  const siteLayout = { homepage: "<h1>Studio home</h1>", footer: null };
  for (const user of [null, { accountControl: { forcePasswordChange: true } }, {}]) {
    const html = await render({ user, siteLayout });
    assert.match(html, /data-custom-homepage><h1>Studio home<\/h1>/);
    assert.doesNotMatch(html, /home-landscape|portfolio\.css/);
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

  assert.match(home, /class="home-credit"/);
  assert.match(home, /2021/);
  assert.match(container, /systemData\.render_content !== "home\/content"/);
  assert.match(container, /include\('footer\/content'\)/);
});

test("home has no fake email subscription or demo controls", () => {
  const source = fs.readFileSync(file, "utf8");
  assert.doesNotMatch(source, /coming_soon|successfully subscribed|\/test|load-modal|setTimeout/i);
});

test("public navigation works with the mobile drawer and leaves member navigation intact", async () => {
  const view = require("../../services/view");
  const t = require("../../services/i18n").translator("vi");
  const data = view.commonData({ t });
  data.systemData.dynamicConfig.site_url = "";
  const guest = await view.renderPageFull("home", data);
  assert.equal(guest.match(/id="kt_app_header_menu"/g).length, 1);
  assert.match(guest, /data-kt-app-sidebar-fixed="false"/);
  assert.match(guest, /id="kt_app_header_menu_toggle"/);
  assert.equal(guest.match(/data-kt-drawer-dismiss="true" data-native-navigation/g).length, 4);
  assert.match(guest, /href="\/" aria-current="page"/);
  for (const url of ["/about", "/auth/login", "/support/guides", "/support/contact"]) {
    assert.ok(guest.includes('href="' + url + '"'));
  }
  const user = { name: "Member", role: "user", accountControl: {} };
  const member = await view.renderPageFull("home", view.commonData({ t, user }));
  assert.match(member, /data-kt-app-sidebar-fixed="true"/);
  assert.match(member, /id="kt_app_sidebar_mobile_toggle"/);
  assert.match(member, /data-user-quick-access/);
  assert.doesNotMatch(member, /class="home-actions|class="app-header public-header"/);
});

test("a custom header without a toolbar keeps login accessible to guests", async () => {
  const siteLayout = { header: "<nav>Studio</nav>", design: { toolbar: false }, footer: "<footer>Studio</footer>" };
  const guest = await render({ siteLayout });
  assert.match(guest, /href="\/auth\/login"/);
  assert.doesNotMatch(guest, /portfolio-footer/);
  const member = await render({ siteLayout, user: {} });
  assert.doesNotMatch(member, /href="\/auth\/login"/);
});
