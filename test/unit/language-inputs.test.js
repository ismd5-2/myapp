const test = require("node:test");
const assert = require("node:assert/strict");
const languages = require("../../services/languages");
const i18n = require("../../services/i18n");

test("translation inputs preserve quoted text, nested keys and intentional empty fallbacks", () => {
  const item = languages.validate({
    code: "fr",
    name: "Français",
    translations: [
      { key: "login", value: 'Connexion "rapide"\nDeuxième ligne' },
      { key: "auth.password_min", value: "Minimum {{min}} caractères" },
      { key: "email", value: "" }
    ]
  });
  assert.equal(item.messages.login, 'Connexion "rapide"\nDeuxième ligne');
  assert.equal(item.messages.auth.password_min, "Minimum {{min}} caractères");
  assert.equal(Object.hasOwn(item.messages, "email"), false);
});

test("unknown/duplicate keys, oversized values and altered variables cannot be saved", () => {
  for (const translations of [
    [{ key: "__proto__.login", value: "X" }],
    [
      { key: "login", value: "A" },
      { key: "login", value: "B" }
    ],
    [{ key: "login", value: "A".repeat(10001) }],
    [{ key: "login", value: { text: "A" } }],
    [{ key: "auth.password_min", value: "Minimum caractères" }],
    [{ key: "auth.password_min", value: "{{min}} {{unknown}}" }]
  ])
    assert.throws(() => languages.validate({ code: "fr", name: "Français", translations }), { statusCode: 400 });
  assert.throws(
    () => languages.validate({ code: "fr", name: "Français", messages: { auth: { password_min: "No variable" } } }),
    { statusCode: 400 }
  );
});

test("editor schema returns raw references, immutable keys and variables without substituting appName", () => {
  const schema = languages.schema();
  assert.equal(schema.keys.length, i18n.flattenKeys(i18n.baseDictionary("vi")).size);
  const row = schema.keys.find(item => item.key === "auth.password_min");
  assert.deepEqual(row.variables, ["min"]);
  assert.match(row.en, /{{min}}/);
  assert.equal(typeof schema.languages[0].values.login, "string");
});
