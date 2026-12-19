const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const ejs = require("ejs");
const specification = require("../../services/coreApiSpec");
const frontend = require("../../services/frontendI18n");
const i18n = require("../../services/i18n");

test("human Open API guide renders every documented operation in vi/en without exposing credentials", async () => {
  for (const lang of ["vi", "en"]) {
    const t = key => i18n.translate(lang, key);
    const html = await ejs.renderFile(path.resolve(__dirname, "../../views/themes/default/docs/open-api.ejs"), {
      t,
      lang,
      specification,
      systemData: { dynamicConfig: { site_url: "https://example.invalid" } }
    });
    assert.match(html, /https:\/\/example.invalid\/api\/core\/v1/);
    for (const [, id] of html.matchAll(/(?:href|data-ui-copy)="#([^"]+)"/g)) {
      assert.equal(html.split('id="' + id + '"').length, 2, "unique target " + id);
    }
    assert.match(html, /X-API-Key/);
    assert.match(html, /CORE_API_KEY/);
    assert.doesNotMatch(html, /open_api\.[a-z_]+|qit_[a-f0-9]+_/);
    assert.equal(
      (html.match(/class="accordion-item"/g) || []).length,
      Object.values(specification.paths).reduce((n, methods) => n + Object.keys(methods).length, 0)
    );
  }
});

test("key lifecycle and scope labels are included in the scoped frontend dictionary", () => {
  const keys = frontend.select(["/js/api-keys.js"]);
  for (const key of ["active", "expired", "revoked"]) assert.ok(keys.includes("api_keys." + key));
  for (const scope of require("../../services/apiScopes").SCOPES)
    assert.ok(keys.includes("api_keys.scopes." + scope.replace(".", "_")));
});
