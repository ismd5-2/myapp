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

test("new custom keys preserve namespaces, translations and template variables", async () => {
  const config = require("../../services/config");
  const Config = require("../../models/Config");
  const previous = globalThis.configs;
  const originalWrite = Config.findOneAndUpdate;
  const originalRefresh = config.refresh;
  let stored;
  Config.findOneAndUpdate = async (filter, update) => {
    assert.equal(filter.key, "language_keys");
    assert.equal(update.$set.type, "array");
    stored = update.$set.value;
    return { value: stored };
  };
  config.refresh = async () => {
    globalThis.configs = { ...globalThis.configs, language_keys: stored };
  };
  globalThis.configs = {};
  try {
    await languages.addKey({
      key: "system",
      translations: [
        { code: "vi", value: "Việt Nam" },
        { code: "en", value: "Vietnam" }
      ]
    });
    assert.equal(i18n.translate("vi", "system"), "Việt Nam");
    assert.equal(i18n.translate("en", "system"), "Vietnam");
    const nested = [...i18n.flattenKeys(i18n.baseDictionary("vi"))].find(key => key.startsWith("system."));
    assert.equal(i18n.bundle("en")[nested], i18n.translate("en", nested));
    const item = languages.validate({
      code: "en",
      name: "English",
      translations: [
        { key: "system", value: "Country" },
        { key: nested, value: i18n.translate("en", nested) }
      ]
    });
    globalThis.configs.language_en = item;
    assert.equal(i18n.translate("en", "system"), "Country");
    assert.equal(typeof i18n.translate("en", nested), "string");
    assert.equal(languages.schema().languages.find(row => row.code === "en").values.system, "Country");
    await assert.rejects(languages.addKey({ key: "system", translations: [] }), { statusCode: 409 });
    for (const key of ["constructor", "a.__proto__", "x prototype", "1bad", "x".repeat(161)])
      await assert.rejects(languages.addKey({ key, translations: [] }), { statusCode: 400 });
    await assert.rejects(
      languages.addKey({
        key: "welcome",
        translations: [
          { code: "vi", value: "Chào {{name}}" },
          { code: "en", value: "Hello" }
        ]
      }),
      { statusCode: 400 }
    );
    await assert.rejects(
      languages.addKey({
        key: "empty",
        translations: [
          { code: "vi", value: "" },
          { code: "en", value: " " }
        ]
      }),
      { statusCode: 400 }
    );
    await languages.addKey({
      key: "custom.welcome",
      translations: [
        { code: "vi", value: "Chào {{name}}" },
        { code: "en", value: "Hello {{name}}" }
      ]
    });
    assert.equal(i18n.translate("en", "custom.welcome", { name: "Lan" }), "Hello Lan");
    assert.throws(
      () =>
        languages.validate({ code: "en", name: "English", translations: [{ key: "custom.welcome", value: "Hello" }] }),
      { statusCode: 400 }
    );
    Config.findOneAndUpdate = async () => {
      const error = new Error("Concurrent update");
      error.code = 11000;
      throw error;
    };
    await assert.rejects(
      languages.addKey({
        key: "race",
        translations: [
          { code: "vi", value: "A" },
          { code: "en", value: "B" }
        ]
      }),
      { statusCode: 409 }
    );
  } finally {
    globalThis.configs = previous;
    Config.findOneAndUpdate = originalWrite;
    config.refresh = originalRefresh;
  }
});
