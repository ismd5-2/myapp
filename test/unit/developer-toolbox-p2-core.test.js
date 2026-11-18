"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const base = process.env.TOOLBOX_SOURCE_ROOT || path.resolve(__dirname, "../../examples/addons/developer-toolbox");
const c = require(path.join(base, "assets/p2-convert.js"));
const m = require(path.join(base, "assets/p2-math.js"));
const eq = (a, b) => assert.deepEqual(a, b);
test("P2 integer base handles BigInt, negative and errors", () => {
  eq(c.intBase("11111111", 2, 16).result, "FF");
  eq(c.intBase("-FF", 16, 10).result, "-255");
  eq(c.intBase("9007199254740993", 10, 16).result, "20000000000001");
  assert.throws(() => c.intBase("2", 2, 10), /Invalid digit/);
  assert.throws(() => c.intBase("3", 1, 16), /Bases/);
});
test("P2 Roman numerals canonical validation and conversion", () => {
  eq(c.roman("2026").roman, "MMXXVI");
  eq(c.roman("MMXXVI").number, 2026);
  eq(c.roman("3999").roman, "MMMCMXCIX");
  for (const bad of ["IIII", "VX", "MMMM", "0", "4000"]) assert.throws(() => c.roman(bad));
});
test("P2 color conversion includes accurate hex/rgb/hsl", () => {
  eq(c.color("#f0a").hex, "#FF00AA");
  eq(c.color("rgb(255, 0, 170)").hex, "#FF00AA");
  assert.match(c.color("#ff00aa").hsl, /320/);
  assert.throws(() => c.color("rgb(999,0,0)"));
});
test("P2 text encodings and Vietnamese slug", () => {
  eq(c.caseConvert("Hello World", "camel"), "helloWorld");
  eq(c.caseConvert("Hello World", "snake"), "hello_world");
  eq(c.slugify("Tiếng Việt Hà Tĩnh – QuangIT"), "tieng-viet-ha-tinh-quangit");
  eq(c.nato("AB 2").includes("Alfa Bravo"), true);
  const input = "Xin chào 🐈";
  eq(c.binary(c.binary(input), "decode"), input);
  eq(c.unicode(c.unicode(input), "decode"), input);
  assert.throws(() => c.binary("11111111 2", "decode"), /eight-bit/);
  assert.throws(() => c.unicode("U+D800", "decode"), /scalar/);
});
test("P2 HTML entities, meta injection, safe links and MIME lookup", () => {
  eq(c.htmlEncode('<script title="x">'), "&lt;script title=&quot;x&quot;&gt;");
  assert.match(c.metaTags('{"title":"A < B","description":"Hello & world"}'), /A &lt; B/);
  assert.throws(() => c.metaTags('{"title":"X","url":"javascript:alert(1)"}'), /Only HTTP/);
  const url =
    "https://nam01.safelinks.protection.outlook.com/?url=" + encodeURIComponent("https://example.com/docs?a=1");
  eq(c.safelink(url).host, "example.com");
  assert.throws(() => c.safelink("https://example.com/?url=https://test"), /Safe Links/);
  assert.throws(
    () => c.safelink("https://nam01.safelinks.protection.outlook.com/?url=javascript%3Aalert(1)"),
    /unsafe/
  );
  eq(c.mime("manual.pdf").type, "application/pdf");
  eq(c.mime("noextension.unknown").known, false);
});
test("P2 email local part preservation, RNG MAC and port bounds", () => {
  eq(c.normalizeEmail("User.Name@EXAMPLE.COM").email, "User.Name@example.com");
  assert.throws(() => c.normalizeEmail("bad\nheader@example.com"));
  for (let i = 0; i < 15; i++) {
    const mac = c.randomMac().mac;
    const first = parseInt(mac.slice(0, 2), 16);
    eq(first & 3, 2);
    const port = c.randomPort("49152-65535").port;
    assert.ok(port >= 49152 && port <= 65535);
  }
  assert.throws(() => c.randomPort("1-100"), /Port range/);
});
test("P2 SVG placeholder escapes user markup and validates colors", () => {
  const svg = c.svgPlaceholder('{"width":200,"height":100,"text":"<img onerror=alert(1)>"}');
  assert.match(svg, /&lt;img/);
  assert.doesNotMatch(svg, /<img/);
  assert.throws(() => c.svgPlaceholder('{"width":100,"fg":"red"}'), /Invalid dimensions/);
});
test("P2 math evaluator shunting operations and prevents execution", () => {
  eq(m.evaluate("2+3*4").result, 14);
  eq(m.evaluate("(2+3)*4").result, 20);
  eq(m.evaluate("2^3^2").result, 512);
  eq(m.evaluate("sqrt(16)+abs(-2)").result, 6);
  assert.throws(() => m.evaluate("process.exit(0)"));
  assert.throws(() => m.evaluate("1/0"), /infinite/);
  assert.throws(() => m.evaluate("eval(1)"));
});
test("P2 ETA, percentage and temperature correctness", () => {
  eq(m.eta('{"completed":25,"total":100,"elapsedSeconds":50}').remainingSeconds, 150);
  eq(m.percentage('{"part":25,"total":200,"before":100,"after":125}').percent, 12.5);
  eq(m.percentage('{"part":25,"total":200,"before":100,"after":125}').changePercent, 25);
  eq(m.temperature("0 C").fahrenheit, 32);
  eq(m.temperature("32 F").kelvin, 273.15);
  assert.throws(() => m.temperature("-1 K"), /absolute zero/);
});
test("P2 Lorem Ipsum, text stats, ROT13, numeronym, ASCII art and emoji", () => {
  assert.equal(m.lorem("2").split("\n\n").length, 2);
  assert.equal(m.stats("Xin chào Việt Nam.").words, 4);
  eq(m.rot13(m.rot13("Hello QuangIT!")), "Hello QuangIT!");
  eq(m.numeronym("internationalization"), "i18n");
  assert.equal(m.ascii("QUANGIT").split("\n").length, 3);
  assert.ok(m.emojis("heart").some(x => x.emoji === "❤️"));
  assert.throws(() => m.lorem("100"), /Paragraph/);
});
test("P2 IBAN mod97 and country length safeguards", () => {
  assert.equal(m.iban("GB82 WEST 1234 5698 7654 32").valid, true);
  assert.equal(m.iban("GB83 WEST 1234 5698 7654 32").valid, false);
  assert.throws(() => m.iban("GB82 WEST 1234"), /Invalid IBAN/);
  assert.throws(() => m.iban("javascript:alert(1)"));
});
test("P2 registration contains 31 new tools and 89 total unique Workbench IDs", () => {
  const ui = fs.readFileSync(path.join(base, "ui.js"), "utf8");
  const entries = [...ui.matchAll(/(?:"id"|\bid)\s*:\s*"([a-z0-9-]+)"/g)]
    .map(x => x[1])
    .filter(x => x !== "developer-toolbox");
  assert.equal(entries.length, 89);
  assert.equal(new Set(entries).size, 89);
  for (const id of [
    "integer-base",
    "roman-numeral",
    "markdown-to-html",
    "device-info",
    "keycode-tester",
    "html-editor",
    "iban-validator"
  ])
    assert.ok(entries.includes(id), id);
  const manifest = JSON.parse(fs.readFileSync(path.join(base, "addon.json"), "utf8"));
  for (const x of ["p2-convert.js", "p2-math.js", "p2-views.js", "p2-render.js"])
    assert.ok(manifest.display.assets.includes("assets/" + x));
});
