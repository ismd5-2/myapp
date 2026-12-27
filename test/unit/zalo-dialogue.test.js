"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { id } = require("../../services/zaloBot/common");
const rules = require("../../services/zaloBot/policy");
const profile = require("../../services/zaloBot/profiles");
const hooks = require("../../services/zaloBot/webhook");
const inbox = require("../../services/zaloBot/inbox");
const bot = { _id: id(), daily: 10, groupRate: 3 };
const all = { links: true, auto: true, media: true };
const p = {
  ...rules.defaults(bot),
  mode: "conditional",
  keywords: ["hợp đồng"],
  domains: ["example.org", "*.example.org"]
};
test("Scopes are additive only within a signed registration and keep private replies separate", () => {
  assert.equal(profile.granted({ zalo: {} }).length, 4);
  const policy = { ...p, allowInitiate: false, readIncoming: true };
  const app = { zalo: { policyVersion: 1, groups: [{ policy }], privatePolicy: profile.privateDefaults(bot) } };
  assert.deepEqual(profile.granted(app), ["zalo_group_list", "zalo_group_messages_list"]);
  app.zalo.privatePolicy = { ...policy, audience: "linked", allowReply: true };
  assert.deepEqual(profile.granted(app), [
    "zalo_group_list",
    "zalo_delivery_status",
    "zalo_group_messages_list",
    "zalo_private_messages_list",
    "zalo_private_reply_preview",
    "zalo_private_reply_send"
  ]);
  assert.equal(rules.schema.safeParse({ ...p, ackIncoming: true }).success, false);
  assert.equal(rules.schema.safeParse({ ...p, perDay: 0 }).success, false);
  assert.equal(rules.schema.safeParse({ ...p, other: true }).success, false);
});
test("All modes enforce secret, domain, type and credential restrictions", () => {
  for (const mode of ["manual", "conditional", "auto"]) {
    for (const text of [
      "OTP 123456",
      "Mã bảo mật 123456",
      "@all",
      "p\u200dassword",
      "@tất cả",
      "http://example.org",
      "https://example.org.evil.com",
      "https://badexample.org",
      "https://example.org/?token=test",
      "https://user@example.org",
      "https://example.org/?q=https%3A%2F%2Fother.org",
      "https://example.org:9443",
      "https://example.org/?signature=123"
    ]) {
      assert.equal(rules.classify({ ...p, mode }, { text }, null, all).decision, "block", mode + " " + text);
    }
    assert.equal(rules.classify({ ...p, mode }, { text: "Xin chào" }, { format: "jpg" }, all).reason, "type");
  }
  const testRule = (text, override = {}, features = all) =>
    rules.classify({ ...p, ...override }, { text }, null, features);
  assert.equal(testRule("Xin chào", { mode: "manual" }).decision, "review");
  assert.equal(testRule("Xin chào", { mode: "auto" }, { ...all, auto: false }).decision, "review");
  assert.equal(testRule("Xin chào").decision, "allow");
  assert.equal(testRule("Chuyển khoản").reason, "payment");
  assert.equal(testRule("SĐT 091 234 5678").reason, "contact");
  assert.equal(testRule("Địa chỉ").reason, "personal");
  assert.equal(testRule("HỢP ĐỒNG").reason, "keyword");
  assert.equal(testRule("Cọc 50 USD", { mode: "auto" }).decision, "allow");
  assert.equal(testRule("https://example.org").decision, "review");
  assert.equal(testRule("https://news.example.org", { autoDomains: ["*.example.org"] }).decision, "allow");
  assert.equal(testRule("https://example.org", { mode: "auto" }, { ...all, links: false }).decision, "block");
  assert.equal(rules.classify({ ...p, types: ["png"] }, {}, { format: "png", automatic: false }, all).reason, "asset");
  assert.equal(rules.classify({ ...p, types: ["png"] }, {}, { format: "png", automatic: true }, all).decision, "allow");
});
test("Schedules use the starting weekday for overnight windows and exclude the closing minute", () => {
  const rule = { ...p, start: "22:00", end: "02:00", days: [1] };
  assert.equal(rules.nextOpen(rule, Date.parse("2026-12-28T17:30:00Z")), null);
  assert.equal(rules.nextOpen(rule, Date.parse("2026-12-28T19:00:00Z")), "2027-01-04T15:00:00.000Z");
  assert.equal(rules.schema.safeParse({ ...rule, timezone: "Invalid/Zone" }).success, false);
});
test("Webhook registration rejects callbacks, credentials, private literals, alternate ports and queries", () => {
  const redirect = "https://example.org/callback";
  for (const url of [
    redirect,
    "https://example.org/oauth/callback",
    "http://example.org/",
    "https://127.0.0.1/",
    "https://localhost/",
    "https://[::1]/",
    "https://u:p@example.org/",
    "https://example.org/path?x=1",
    "https://example.org:8443/",
    "https://example.org/#x"
  ]) {
    assert.throws(() => hooks.endpoint(url, redirect));
  }
  assert.equal(hooks.endpoint("https://events.example.org/notify", redirect).hostname, "events.example.org");
});
test("Webhook retry is bounded and never schedules a redirect or retries a cancelled event", () => {
  const now = Date.now();
  const row = { createdAt: new Date(now), attempts: 1 };
  for (const status of [200, 204]) assert.equal(hooks.outcome(row, { status }, now).state, "delivered");
  for (const status of [0, 408, 429, 503]) {
    assert.equal(hooks.outcome(row, { status }, now).state, "queued");
    assert.equal(hooks.outcome({ ...row, attempts: 8 }, { status }, now).state, "failed");
  }
  assert.ok(hooks.outcome(row, { status: 429, retryAfter: "120" }, now).nextAt.getTime() >= now + 120000);
  for (const status of [301, 400, 401, 403, 410]) assert.equal(hooks.outcome(row, { status }, now).state, "failed");
  assert.equal(hooks.outcome(row, { cancelled: true }, now).state, "cancelled");
});
test("No credentials, linking commands or identifying fields are forwarded to the AI", () => {
  for (const text of [
    "OTP 123456",
    "/bind example",
    "/link 123",
    "Bearer example",
    "session=abc",
    "https://example.org/",
    "12345:fixture_only"
  ]) {
    assert.equal(inbox.safeIncoming(text), null);
  }
  assert.equal(inbox.safeIncoming("0912345678"), "[redacted]");
  assert.equal(inbox.safeIncoming("a@example.org"), "[redacted]");
  assert.doesNotMatch(inbox.safeIncoming("Gọi 091 234 567 giúp tôi"), /091/);
});

test("Application logs hide opaque client and bot route parameters", () => {
  const logger = require("../../services/logger");
  const client = "mcpc_" + "a".repeat(43);
  const botRef = id();
  assert.equal(
    logger.clean("/api/admin/core/mcp/clients/" + client + "/zalo-webhook"),
    "/api/admin/core/mcp/clients/[client]/zalo-webhook"
  );
  assert.equal(logger.clean("/api/integrations/zalo/webhook/" + botRef), "/api/integrations/zalo/webhook/[bot]");
});
test("File grants validate actual image data, bounded workbooks, AAC frames and PDF structure before scanning", async () => {
  const { validate } = require("../../services/zaloBot/assets");
  const file = (format, data) => ({ format, base64: Buffer.from(data).toString("base64") });
  const image = require("sharp")({ create: { width: 5, height: 4, channels: 3, background: "white" } });
  const png = await image.png().toBuffer();
  assert.deepEqual(await validate(file("png", png)), png);
  const jpg = await image.jpeg().toBuffer();
  assert.deepEqual(await validate(file("jpg", jpg)), jpg);
  await assert.rejects(validate(file("png", png.subarray(0, 9))));
  await assert.rejects(validate(file("jpg", png)));
  await assert.rejects(validate(file("png", Buffer.concat([png, Buffer.alloc(524288)]))));
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\nstartxref\n1\n%%EOF");
  assert.deepEqual(await validate(file("pdf", pdf)), pdf);
  await assert.rejects(validate(file("pdf", pdf.toString().replace("Catalog", "JavaScript"))));
  const aac = Buffer.from("fff15080011ffc00", "hex");
  assert.deepEqual(await validate(file("aac", aac)), aac);
  await assert.rejects(validate(file("aac", aac.subarray(0, 7))));
  const zip = new (require("yazl").ZipFile)();
  zip.addBuffer(
    Buffer.from('<Types ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'),
    "[Content_Types].xml"
  );
  zip.addBuffer(Buffer.from("<workbook></workbook>"), "xl/workbook.xml");
  zip.addBuffer(Buffer.from("<worksheet/>"), "xl/worksheets/sheet1.xml");
  zip.end();
  const chunks = [];
  for await (const chunk of zip.outputStream) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  assert.deepEqual(await validate(file("xlsx", bytes)), bytes);
  for (const format of ["aac", "sticker"]) {
    const asset = { format, automatic: true };
    const rule = { ...p, types: [format] };
    assert.equal(rules.classify(rule, {}, asset, all).decision, "allow");
    assert.equal(rules.classify(rule, { text: "caption" }, asset, all).decision, "block");
  }
});
