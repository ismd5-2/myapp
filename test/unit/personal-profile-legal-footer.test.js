"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const inject = require("../../services/addons/personalProfileLegalFooter");

const root = path.resolve(__dirname, "../..");
const labels = {
  "legal.links_label": "Liên kết pháp lý",
  "legal.terms": "Điều khoản sử dụng",
  "legal.privacy": "Chính sách quyền riêng tư"
};
const t = key => labels[key] || key;

test("legacy installed Personal Profile footer receives clickable policy links", () => {
  const before = '<main><footer class="portfolio-footer reveal text-center"><span>Made by</span></footer></main>';
  const after = inject(before, t);
  assert.match(after, /href="\/terms"/);
  assert.match(after, /href="\/privacy"/);
  assert.match(after, /data-native-navigation/);
  assert.match(after, /Liên kết pháp lý/);
  assert.ok(after.indexOf('href="/terms"') < after.indexOf("</footer>"));
  assert.equal((after.match(/footer-legal-links/g) || []).length, 1);
  assert.equal(inject(after, t), after, "new footer is never inserted twice");
});

test("unrelated native documents remain unchanged", () => {
  for (const html of [
    '<footer class="other-footer">Other addon</footer>',
    "<main>No footer</main>",
    '<footer class="portfolio-footer">missing end tag'
  ]) assert.equal(inject(html, t), html);
});

test("translation labels cannot inject markup into standalone addon HTML", () => {
  const source = '<footer class="portfolio-footer">Profile</footer>';
  const after = inject(source, () => '<script>alert("xss")</script>');
  assert.doesNotMatch(after, /<script>/);
  assert.match(after, /&lt;script&gt;/);
});

test("current example template and renderer both preserve legal links", () => {
  const example = fs.readFileSync(path.join(root, "examples/addons/personal-profile/views/public.ejs"), "utf8");
  const runtime = fs.readFileSync(path.join(root, "services/addons/native.js"), "utf8");
  assert.match(example, /href="\/terms"/);
  assert.match(example, /href="\/privacy"/);
  assert.match(runtime, /doc\._id === "personal-profile" && name === "views\/public\.ejs"/);
  assert.match(runtime, /require\("\.\/personalProfileLegalFooter"\)/);
});
