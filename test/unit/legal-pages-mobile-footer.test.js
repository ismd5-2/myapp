"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const root = path.resolve(__dirname, "../..");
const read = p => fs.readFileSync(path.join(root, p), "utf8");
const theme = "views/themes/default";
const languages = [
  { code: "vi", name: "Tiếng Việt" },
  { code: "en", name: "English" }
];
const locale = lang => JSON.parse(read("locales/" + lang + ".json"));
function locals(lang) {
  const translations = locale(lang);
  return {
    lang,
    languages,
    currentPath: "/privacy",
    i18n: { language: lang },
    t: key => key.split(".").reduce((value, part) => value?.[part], translations) || key,
    systemData: { dynamicConfig: { site_name: "ISMD5", site_copyright: "ISMD5" } }
  };
}
for (const lang of ["vi", "en"]) {
  test("public legal pages render in " + lang, async () => {
    const data = locals(lang);
    for (const page of ["about", "terms", "privacy"]) {
      const html = await ejs.renderFile(path.join(root, theme, "legal", page + ".ejs"), data);
      assert.match(html, new RegExp('data-legal-page="' + page + '"'));
      assert.match(html, /href="\/(terms|privacy)"/);
      if (page !== "about") assert.ok(html.includes(data.t("legal.updated")));
    }
  });
  test("shared footer links and language render in " + lang, async () => {
    const html = await ejs.renderFile(path.join(root, theme, "footer/content.ejs"), locals(lang));
    assert.match(html, /href="\/about"/);
    assert.match(html, /href="\/terms"/);
    assert.match(html, /href="\/privacy"/);
    assert.match(html, /data-bs-toggle="dropdown"/);
  });
}
test("footer flags follow the active catalog, including scripts, regions and missing artwork", async t => {
  const view = require("../../services/view");
  const store = require("../../services/localeStore");
  t.mock.method(store, "read", () => ({
    version: 1,
    keys: [],
    languages: {
      "zh-Hans": { name: "简体中文" },
      "zh-Hant": { name: "繁體中文" },
      ja: { name: "日本語" },
      "en-GB": { name: "English <UK>" },
      "fr-RE": { name: "Français" },
      "es-419": { name: "Español" },
      de: { name: "Deutsch", enabled: false }
    }
  }));
  const data = view.commonData({ lang: "zh-Hans", originalUrl: "/admin?tab=languages" });
  const html = await ejs.renderFile(path.join(root, theme, "footer/language.ejs"), data);
  const flags = [...html.matchAll(/src="\/media\/flags\/([\w-]+)\.svg"/g)].map(match => match[1]);
  assert.deepEqual(flags, ["china", "vietnam", "united-states", "china", "taiwan", "japan", "united-kingdom"]);
  assert.equal(html.match(/aria-current="true"/g).length, 1);
  assert.match(html, /lang=zh-Hans&redirect=%2Fadmin%3Ftab%3Dlanguages"\s+aria-current="true"/);
  assert.match(html, /English &lt;UK&gt;/);
  assert.match(html, /🇷🇪/);
  assert.match(html, /🌐/);
  assert.doesNotMatch(html, /Deutsch|lang=de/);
});
test("home footers expose policies in both default and custom layouts", async () => {
  for (const homepage of [null, "<h1>Custom home</h1>"]) {
    const data = locals("vi");
    data.siteLayout = { homepage, footer: null };
    data.systemData.dynamicConfig.site_logo = "/logo.png";
    data.systemData.dynamicConfig.site_url = "https://quangit.pro";
    const html = await ejs.renderFile(path.join(root, theme, "home/content.ejs"), data);
    assert.match(html, /href="\/terms"/);
    assert.match(html, /href="\/about"/);
    assert.ok(html.includes('href="/privacy"'));
  }
});
test("published Studio contents replace defaults only for the selected language", async () => {
  for (const lang of ["vi", "en"]) {
    for (const page of ["about", "terms", "privacy"]) {
      const data = locals(lang);
      const marker = "Studio " + page + " " + lang;
      data.siteLayout = {
        legalPages: { [page]: { [lang]: "<h2>" + marker + "</h2>" } }
      };
      const html = await ejs.renderFile(path.join(root, theme, "legal", page + ".ejs"), data);
      assert.ok(html.includes("<h2>" + marker + "</h2>"), page + " " + lang);
      assert.ok(html.includes('data-legal-page="' + page + '"'));
    }
  }
});
test("registration preserves required server-checked consent and links", () => {
  const form = read(theme + "/auth/regsiter.ejs");
  const routes = read("routers/pages.js");
  assert.match(form, /name="privacyConsent"[^>]*required/);
  assert.match(form, /href="\/terms"[^>]*rel="noopener noreferrer"/);
  assert.match(form, /href="\/privacy"[^>]*rel="noopener noreferrer"/);
  assert.match(routes, /router\.get\(\s*"\/terms",\s*page\("legal\/terms"/);
  assert.match(routes, /router\.get\(\s*"\/privacy",\s*page\("legal\/privacy"/);
  assert.match(read("services/registrationPolicy.js"), /CONSENT_VERSION = "2026-11-19"/);
});
test("mobile footer and admin drawer account for fixed bottom nav", () => {
  assert.match(read("public/css/mobile-shell.css"), /#kt_app_main:has\(> \.app-footer\)/);
  assert.match(
    read("admin-assets/css/admin-navigation.css"),
    /\.admin-group-menu\.offcanvas[\s\S]*bottom: var\(--mobile-bottom-nav-height/
  );
});
