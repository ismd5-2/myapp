"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const siteTime = require("../../services/siteTime");
const site = require("../../services/siteSettings");
const config = require("../../services/config");
const versions = require("../../services/websiteRevisions");
const sample = "2026-12-26T12:57:10.498Z";

test("website calendar formats instants, calendar keys and read-only details without rewriting source data", t => {
  const old = globalThis.configs;
  t.after(() => {
    globalThis.configs = old;
  });
  globalThis.configs = {};
  assert.equal(siteTime.formatDateTime(sample), "26/12/2026 19:57:10");
  assert.equal(siteTime.formatDateTime(0, { ...siteTime.settings(), timeZone: "UTC" }), "01/01/1970 00:00:00");
  assert.equal(siteTime.formatDateTime(""), "");
  assert.equal(siteTime.formatDateTime("invalid"), "");
  assert.equal(siteTime.formatDateTime(null), "");
  assert.equal(siteTime.formatDateTime("2026-12-31T18:30:01Z"), "01/01/2027 01:30:01");
  const snapshot = siteTime.settings();
  globalThis.configs = { site_time_zone: "America/Los_Angeles", site_date_time_format: "HH:mm:ss DD/MM/YYYY" };
  assert.equal(siteTime.formatDateTime(sample), "04:57:10 26/12/2026");
  assert.equal(siteTime.formatDateTime(sample, snapshot), "26/12/2026 19:57:10");
  assert.equal(siteTime.formatDate("2026-12-26"), "26/12/2026");
  assert.equal(siteTime.formatDate("2026-12-26T04:30:00Z"), "25/12/2026");
  assert.equal(siteTime.formatTime(sample), "04:57:10");
  const raw = { start: sample, nested: [sample], link: "/log?at=" + sample };
  const displayed = JSON.parse(JSON.stringify(raw, siteTime.jsonReplacer));
  assert.equal(displayed.start, "04:57:10 26/12/2026");
  assert.equal(displayed.nested[0], displayed.start);
  assert.equal(displayed.link, raw.link);
  assert.equal(raw.start, sample);
});

test("datetime-local round trips across fractional offsets and handles skipped and repeated hours", () => {
  assert.equal(siteTime.localInput(sample, "Asia/Kathmandu", true), "2026-12-26T18:42:10");
  assert.equal(siteTime.parseInput("2026-12-26T18:42:10", "Asia/Kathmandu"), Date.parse(sample) - 498);
  assert.equal(siteTime.localInput(sample, "UTC"), "2026-12-26T12:57");
  assert.equal(siteTime.addDays("2028-02-28", 1), "2028-02-29");
  assert.ok(Number.isNaN(siteTime.parseInput("2026-02-29T09:00", "UTC")));
  assert.ok(Number.isNaN(siteTime.parseInput("2026-03-08T02:30", "America/New_York")));
  assert.equal(siteTime.parseInput("2026-11-01T01:30", "America/New_York"), Date.parse("2026-11-01T05:30:00Z"));
});

test("only valid site settings are stored in the general revision and inherited on partial updates", async t => {
  const old = globalThis.configs;
  t.after(() => {
    globalThis.configs = old;
  });
  globalThis.configs = { site_time_zone: "invalid", site_date_time_format: "raw" };
  assert.equal(site.get().timeZone, "Asia/Ho_Chi_Minh");
  assert.equal(site.get().dateTimeFormat, "DD/MM/YYYY HH:mm:ss");
  const saved = t.mock.method(config, "setMany", async records => {
    for (const record of records) globalThis.configs[record.key] = record.value;
  });
  for (const input of [
    { timeZone: null },
    { timeZone: "america/new_york" },
    { timeZone: "+07:00" },
    { timeZone: "Asia/Unknown" },
    { dateTimeFormat: "ISO" },
    { dateTimeFormat: {} }
  ]) {
    await assert.rejects(site.update(input), { statusCode: 400, i18nKey: "admin.site_settings_invalid" });
  }
  assert.equal(saved.mock.callCount(), 0);
  await site.update({ timeZone: "Asia/Tokyo", dateTimeFormat: "YYYY-MM-DD HH:mm" }, { scope: "general" });
  const timeKeys = ["site_time_zone", "site_date_time_format"];
  assert.deepEqual(
    saved.mock.calls[0].arguments[0].map(record => record.key),
    timeKeys
  );
  for (const key of timeKeys) assert.equal(versions.scopeOf(key), "general");
  await site.update({ theme: "dark" }, { scope: "general" });
  assert.equal(
    saved.mock.calls[1].arguments[0].some(record => timeKeys.includes(record.key)),
    false
  );
  const after = await site.update({ theme: "light" });
  assert.equal(after.timeZone, "Asia/Tokyo");
  assert.equal(after.dateTimeFormat, "YYYY-MM-DD HH:mm");
  assert.equal(siteTime.formatDateTime(sample), "2026-12-26 21:57");
  const detail = require("../../services/emailIncident").render({ time: sample, message: "Sample" }, "en");
  assert.match(detail.text, /2026-12-26 21:57/);
  assert.doesNotMatch(detail.text, /12:57:10.498Z/);
});

test("website day filters include the entire local day across midnight and DST", t => {
  const old = globalThis.configs;
  t.after(() => {
    globalThis.configs = old;
  });
  const { dateRange } = require("../../services/tablePresentation");
  globalThis.configs = {};
  assert.deepEqual(dateRange("2026-12-26"), {
    $gte: new Date("2026-12-25T17:00:00Z"),
    $lt: new Date("2026-12-26T17:00:00Z")
  });
  assert.throws(() => dateRange("2026-02-30"));
  assert.throws(() => dateRange(["2026-01-01"]));
  assert.equal(dateRange(""), null);
  globalThis.configs = { site_time_zone: "America/New_York" };
  for (const [key, hours] of [
    ["2026-03-08", 23],
    ["2026-11-01", 25]
  ]) {
    const range = dateRange(key);
    assert.equal(range.$lt - range.$gte, hours * 3600000);
  }
  assert.throws(() => siteTime.inputISO("2026-03-08T02:30"), RangeError);
  assert.equal(siteTime.dayStart("2018-11-04", "America/Sao_Paulo"), Date.parse("2018-11-04T03:00:00Z"));
});
