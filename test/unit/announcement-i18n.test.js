const test = require("node:test");
const assert = require("node:assert/strict");
const i18n = require("../../services/i18n");
const languages = require("../../services/languages");
const translation = require("../../services/languageTranslation");
const store = require("../../services/localeStore");
const queue = require("../../services/jobQueue");
const template = require("../../services/announcementTemplate");

const renderTestOptions = { timeout: 30000 };

test("EJS renders i18n, HTML, CSS and JS; plain text is kept outside template mode", renderTestOptions, async t => {
  // Exercise the real child VM while controlling the parent's IPC deadline.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const doc = await template.render(
    '<style>.notice{color:red}</style><h3 class="notice"><%=t("site_announcement.close")%></h3><% if (lang === "en") { %><p>English</p><% } %><script>document.body.dataset.executed="yes";</script>',
    "en"
  );
  assert.match(doc, /Close/);
  await assert.rejects(template.render("<%= process.env.APP_NAME %>"), { statusCode: 400 });
  await assert.rejects(template.render('<%= t.constructor("return process")() %>'), { statusCode: 400 });
  assert.match(doc, /<style>.notice/);
  assert.match(doc, /<script>document.body.dataset/);
  assert.match(doc, /window.App=/);
  assert.match(doc, /<p>English/);
  await assert.rejects(template.render("<% while (true) {} %>"), { statusCode: 400 });
  assert.throws(() => template.validate("<% if ( %>"), { statusCode: 400 });
  assert.throws(() => template.validate("x".repeat(64001)), { statusCode: 400 });
});

test("announcement render rejects when the parent IPC deadline expires", renderTestOptions, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const rejected = assert.rejects(template.render("<p>IPC deadline fixture</p>"), { statusCode: 400 });
  t.mock.timers.tick(1500);
  await rejected;
});

test("announcement iframe exports only its referenced client translations", renderTestOptions, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const html = await template.render(
    '<p><%=t("site_announcement.close")%></p><script>window.label=App.t("site_announcement.hide_1_day")</script>',
    "en"
  );
  assert.match(html, /Hide for 1 day/);
  assert.doesNotMatch(html, /log_format\.cache_initialized|database_explorer\.title|frontend\.admin_updates\./);
  assert.doesNotMatch(html, /"site_announcement.close":/);
  const dynamic = await template.render(
    '<script>window.label=App.t(["site_announcement", "close"].join("."))</script>',
    "en"
  );
  assert.match(dynamic, /"site_announcement.close":"Close"/);
  assert.doesNotMatch(dynamic, /log_format\.cache_initialized/);
});

test("new keys enqueue every missing installed language; new languages enqueue all existing missing keys", async () => {
  let state = {
    version: 1,
    languages: { zh: { code: "zh", name: "中文", messages: {} }, ja: { code: "ja", name: "日本語", messages: {} } },
    keys: []
  };
  const oldRead = store.read,
    oldUpdate = store.update,
    oldEnqueue = queue.enqueue,
    oldConfigs = globalThis.configs;
  const jobs = [];
  store.read = () => state;
  store.update = callback => {
    const next = structuredClone(state);
    const result = callback(next);
    state = next;
    return result;
  };
  queue.enqueue = async (name, payload, options) => {
    jobs.push({ name, payload, options });
    return { _id: String(jobs.length) };
  };
  globalThis.configs = {};
  try {
    await languages.addKey({
      key: "system.modal_notification",
      translations: [
        { code: "vi", value: "Đây là thông báo" },
        { code: "en", value: "" },
        { code: "zh", value: "" },
        { code: "ja", value: "" }
      ]
    });
    assert.deepEqual(
      jobs.map(job => job.payload.code),
      ["en", "zh", "ja"]
    );
    assert.equal(translation.entries("en").length, 1, "built-in English keys are not queued again");
    await languages.save({ code: "de", name: "Deutsch", translations: [] }, true);
    assert.equal(jobs.at(-1).payload.code, "de");
    assert.ok(translation.entries("de").length > 2000);
    assert.equal(translation.entries("de").find(row => row.key === "system.modal_notification").source, "vi");
    const generation = state.languages.de.translationGeneration;
    await languages.save({ code: "de", name: "Deutsch", translations: [{ key: "login", value: "Anmelden" }] });
    assert.equal(state.languages.de.translationGeneration, generation);
  } finally {
    store.read = oldRead;
    store.update = oldUpdate;
    queue.enqueue = oldEnqueue;
    globalThis.configs = oldConfigs;
  }
});

test("worker checkpoints translations, preserves manual edits, and rejects stale generations/source text", async () => {
  let state = {
    version: 1,
    languages: { zh: { code: "zh", name: "中文", messages: {}, translationGeneration: "v1" } },
    keys: [{ key: "custom.notice", values: { vi: "Đây là thông báo" }, sourceLanguage: "vi" }]
  };
  const originals = {
    read: store.read,
    update: store.update,
    enqueue: queue.enqueue,
    translate: translation.translate
  };
  store.read = () => state;
  store.update = callback => {
    const next = structuredClone(state);
    const result = callback(next);
    state = next;
    return result;
  };
  queue.enqueue = async () => ({ _id: "test" });
  translation.translate = async () => {
    state.languages.zh.customMessages = { "custom.notice": "Bản dịch đã sửa" };
    return "这是通知";
  };
  try {
    await translation.run({ code: "zh", keys: ["custom.notice"], generation: "v1" });
    assert.equal(state.languages.zh.customMessages["custom.notice"], "Bản dịch đã sửa");
    delete state.languages.zh.customMessages;
    translation.translate = async () => "这是通知";
    await translation.run({ code: "zh", keys: ["custom.notice"], generation: "v1" });
    // Old queued jobs without a review flag must wait for publication too.
    const catalog = require("../../services/languageCatalog");
    assert.equal(i18n.translate("zh", "custom.notice"), "Đây là thông báo");
    assert.equal(state.languages.zh.suggestions["custom.notice"].value, "这是通知");
    const draft = catalog.saveDraft("zh", "reviewer", {
      generation: "v1",
      revision: 0,
      draftId: "",
      changes: [{ key: "custom.notice", base: "", value: "这是通知" }]
    });
    catalog.publish("zh", "reviewer", draft);
    assert.equal(i18n.translate("zh", "custom.notice"), "这是通知");
    await assert.rejects(languages.save({ code: "zh", name: "中文", translations: [], translationRevision: 0 }), {
      statusCode: 409
    });
    assert.equal(state.languages.zh.customMessages["custom.notice"], "这是通知");
    delete state.languages.zh.customMessages;
    state.languages.zh.translationGeneration = "v2";
    assert.equal((await translation.run({ code: "zh", keys: ["custom.notice"], generation: "v1" })).obsolete, true);
    translation.translate = async () => {
      state.keys[0].values.vi = "Nội dung mới";
      return "stale";
    };
    await translation.run({ code: "zh", keys: ["custom.notice"], generation: "v2" });
    assert.equal(state.languages.zh.customMessages?.["custom.notice"], undefined);
    assert.equal(state.languages.zh.suggestions?.["custom.notice"], undefined);
  } finally {
    store.read = originals.read;
    store.update = originals.update;
    queue.enqueue = originals.enqueue;
    translation.translate = originals.translate;
  }
});

test("both provider adapters preserve interpolation and detect quota; Google auto fallback is explicit", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 1) });
  const oldFetch = global.fetch,
    oldConfig = globalThis.configs;
  try {
    globalThis.configs = { translation_provider: "google", translation_google_api_key: "test-only" };
    global.fetch = async (url, options) => {
      assert.equal(url, "https://translation.googleapis.com/language/translate/v2");
      assert.equal(options.headers["X-Goog-Api-Key"], "test-only");
      assert.match(JSON.parse(options.body).q, /QITVAR0END/);
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { translations: [{ translatedText: "Hello QITVAR0END" }] } })
      };
    };
    assert.equal(await translation.translate("Chào {{name}}", "vi", "en"), "Hello {{name}}");
    globalThis.configs = { translation_provider: "auto", translation_google_api_key: "test-only" };
    let calls = 0;
    global.fetch = async url => {
      calls++;
      if (String(url).includes("googleapis")) return { ok: false, status: 503 };
      assert.match(String(url), /langpair=vi%7Cen/);
      return {
        ok: true,
        status: 200,
        json: async () => ({ responseStatus: 200, responseData: { translatedText: "This is a notification" } })
      };
    };
    assert.equal(await translation.translate("Đây là thông báo", "vi", "en"), "This is a notification");
    assert.equal(calls, 2);
    globalThis.configs = { translation_provider: "mymemory" };
    global.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ responseStatus: 429, quotaFinished: true })
    });
    await assert.rejects(translation.translate("Đây là thông báo", "vi", "en"), error => error.quota === true);
    t.mock.timers.tick(86400001);
    global.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ responseStatus: 200, responseData: { translatedText: "Hello" } })
    });
    await assert.rejects(translation.translate("Chào {{name}}", "vi", "en"), /variables/);
  } finally {
    global.fetch = oldFetch;
    globalThis.configs = oldConfig;
  }
});

test("quota pause schedules resume after 24 hours without losing completed translations", async () => {
  const state = {
    version: 1,
    languages: { zh: { code: "zh", name: "中文", messages: {}, translationGeneration: "v1" } },
    keys: [{ key: "custom.notice", values: { vi: "Thông báo" } }]
  };
  const originals = {
    read: store.read,
    update: store.update,
    enqueue: queue.enqueue,
    translate: translation.translate
  };
  store.read = () => state;
  store.update = callback => callback(state);
  const jobs = [];
  queue.enqueue = async (name, payload, options) => {
    jobs.push({ payload, options });
    return { _id: "test" };
  };
  translation.translate = async () => {
    throw Object.assign(new Error("quota"), { quota: true });
  };
  try {
    const result = await translation.run({ code: "zh", keys: ["custom.notice"], generation: "v1" });
    assert.equal(result.paused, true);
    assert.equal(state.languages.zh.translation.status, "paused");
    assert.equal(jobs[0].options.delayMs, 86400000);
    assert.equal(state.languages.zh.customMessages, undefined);
  } finally {
    store.read = originals.read;
    store.update = originals.update;
    queue.enqueue = originals.enqueue;
    translation.translate = originals.translate;
  }
});

test(
  "real announcement fragment renders template in iframe; text stays escaped and visitor cannot preview disabled content",
  renderTestOptions,
  async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const fragments = require("../../services/fragments");
    const previous = globalThis.configs;
    globalThis.configs = { site_announcement_enabled: false };
    try {
      const req = {
        user: { role: "admin" },
        lang: "en",
        t: i18n.translator("en"),
        body: { preview: true, format: "template", content: '<h3><%= t("site_announcement.close") %></h3>' }
      };
      const result = await fragments.modal(req, "site", "announcement");
      assert.match(result.html, /sandbox="allow-scripts"/);
      assert.match(result.html, /data-announcement-document=/);
      assert.match(result.html, /Close/);
      req.body = { preview: true, format: "text", content: "<script>test()</script>" };
      assert.match((await fragments.modal(req, "site", "announcement")).html, /&lt;script&gt;/);
      await assert.rejects(
        fragments.modal(
          { lang: "en", body: { preview: true, format: "template", content: "Secret" } },
          "site",
          "announcement"
        ),
        { statusCode: 404 }
      );
    } finally {
      globalThis.configs = previous;
    }
  }
);

test("visitor dialog names its scrolling content, escapes text and keeps preview language and snooze separate", async t => {
  const fragments = require("../../services/fragments");
  const previous = globalThis.configs;
  t.after(() => {
    globalThis.configs = previous;
  });
  globalThis.configs = {
    app_name: "Site <demo>",
    site_announcement_enabled: true,
    site_announcement_version: 123,
    site_announcement_title: "Live <heading>",
    site_announcement_content: "First\n<img src=x>"
  };
  const req = { lang: "vi", t: i18n.translator("vi"), body: { preview: true, language: "en", title: "Draft" } };
  const live = await fragments.modal(req, "site", "announcement");
  assert.ok(live.html.includes('aria-labelledby="' + live.id + '_heading"'));
  assert.ok(live.html.includes('id="' + live.id + '_heading"'));
  assert.match(live.html, /data-announcement-version="123"/);
  assert.match(live.html, /Site &lt;demo&gt;/);
  assert.match(live.html, /Live &lt;heading&gt;/);
  assert.match(live.html, /First\n&lt;img src=x&gt;/);
  assert.doesNotMatch(live.html, /Draft/);
  assert.match(live.html, /aria-label="Đóng"/);
  assert.deepEqual(
    [...live.html.matchAll(/data-announcement-snooze="(\d+)"/g)].map(m => m[1]),
    ["1", "3"]
  );
  const preview = await fragments.modal({ ...req, user: { role: "admin" } }, "site", "announcement");
  assert.match(preview.html, /lang="en"/);
  assert.match(preview.html, /Draft/);
  assert.match(preview.html, /aria-label="Close"/);
  assert.doesNotMatch(preview.html, /data-announcement-snooze|Đóng/);
});
