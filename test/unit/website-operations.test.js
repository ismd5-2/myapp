"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const workbook = require("../../services/languageWorkbook");
const metrics = require("../../services/websiteMetrics");
const inspector = require("../../services/seoInspector");
test("translation workbook round trips text and rejects stale, foreign and duplicate rows", async () => {
  const ctx = {
    language: { code: "en", values: { a: "Title", b: "Hello {{name}}" } },
    keys: [
      { key: "a", vi: "Tên" },
      { key: "b", vi: "Chào {{name}}" }
    ],
    rev: "2"
  };
  const bytes = await workbook.exportData(ctx);
  assert.deepEqual(await workbook.parse(bytes, ctx), []);
  assert.deepEqual(await workbook.parse(bytes, { ...ctx, language: { code: "en", values: { a: "Title" } } }), [
    { key: "b", value: "Hello {{name}}" }
  ]);
  for (const mismatch of [{ rev: "3" }, { language: { code: "vi", values: {} } }, { keys: ctx.keys.slice(0, 1) }])
    await assert.rejects(workbook.parse(bytes, { ...ctx, ...mismatch }), { statusCode: 400 });
  const duplicate = await workbook.exportData({ ...ctx, keys: [ctx.keys[0], ctx.keys[0]] });
  for (const invalid of [duplicate, Buffer.from("not an XLSX file"), Buffer.alloc(2800001)])
    await assert.rejects(workbook.parse(invalid, ctx), { statusCode: 400 });
});
test("link inspection stays on public paths, removes fragments and caps work", () => {
  const links = [
    "#here",
    "/home",
    "/docs#a",
    "/docs#b",
    "https://other.invalid/",
    "/admin",
    "/api/foo",
    "/login",
    "/account",
    "/logout",
    "/private?token=a",
    "mailto:test@example.org",
    "/about"
  ];
  const html = links.map(link => '<a href="' + link + '">open</a>').join("") + '<a href="/file" download>file</a>';
  const base = "https://example.org/home";
  assert.deepEqual(inspector.internalPaths(html, base), ["/docs", "/about"]);
  assert.equal(
    inspector.internalPaths(Array.from({ length: 30 }, (_, i) => '<a href="/a' + i + '">open</a>').join(""), base)
      .length,
    12
  );
});
test("error spike applies both minimum and relative volume", () => {
  assert.equal(metrics.spike(9, 0), false);
  assert.equal(metrics.spike(10, 0), true);
  assert.equal(metrics.spike(12, 24), true);
  assert.equal(metrics.spike(12, 25), false);
});
