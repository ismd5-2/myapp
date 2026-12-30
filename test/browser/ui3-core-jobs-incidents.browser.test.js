"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const CoreJob = require("../../models/CoreJob");
const CoreEvent = require("../../models/CoreEvent");
const Incident = require("../../models/Incident");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

const eventsLink = 'nav.tc-nav a[href="/admin?tab=tasks&taskTab=events"]';

test(
  "UI3 Admin Core Jobs, Events and Incidents use isolated server page owners at 390px",
  { timeout: 150000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:(?:27017|37317)\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_core21" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const oldUrl = process.env.APP_URL;
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.init();
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false },
        { key: "single_login_session", type: "boolean", value: false },
        { key: "site_url", value: base },
        { key: "site_language", type: "string", value: "vi" },
        { key: "table_presentation", value: { sections: { operations: { pageSize: 10 } } }, type: "object" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const owner = await User.create({
        name: "UI3 Core21 Admin",
        username: "ui3_core21_admin",
        email: "ui3-core21-admin@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      await CoreJob.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          name: "ui3.core21.job",
          status: i === 26 ? "failed" : "completed",
          attempts: 1,
          maxAttempts: 3,
          runAt: new Date(Date.now() - 60000 * i),
          createdBy: owner._id
        }))
      );
      await CoreEvent.insertMany(
        Array.from({ length: 29 }, (_, i) => ({
          name: i < 14 ? "ui3.core21.match" : "ui3.core21.other",
          source: "ui3-core21",
          requestId: "core21-request-" + i,
          actor: owner._id,
          resource: { type: "incident", id: "core21-resource-" + i },
          payload: { index: i }
        }))
      );
      const incidents = await Incident.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          fingerprint: "ui3-core21-incident-" + i,
          title: "UI3 Core21 Incident " + i,
          severity: i % 2 === 0 ? "critical" : "warning",
          status: i % 3 === 0 ? "resolved" : i === 25 ? "investigating" : "open",
          assignee: i === 25 ? owner._id : null,
          dueAt: i < 2 ? new Date(Date.now() - 60000) : null,
          count: i + 1,
          lastSeenAt: new Date(Date.now() - (27 - i) * 60000),
          sample: { diagnostic: "fixture", index: i }
        }))
      );
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const requests = [],
        errors = [];
      page.on("pageerror", err => errors.push(err.message));
      page.on("request", req => {
        if (/\/api\/admin\/core\/(jobs|events|incidents)\?/.test(req.url())) requests.push(req.url());
      });
      await page.setViewport({ width: 390, height: 800 });
      const session = await services.auth.createSession(owner, { get: () => "UI3 core21", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=core&coreTab=jobs", { waitUntil: "domcontentloaded" });
      const jobRows = "[data-ui3-core-jobs] tbody tr";
      const eventRows = "[data-ui3-core-events] tbody tr";
      const incidentRows = "[data-ui3-core-incidents] tbody tr";
      await page.waitForFunction(j => document.querySelectorAll(j).length === 10, { timeout: 30000 }, jobRows);
      assert.equal(new URL(page.url()).searchParams.get("taskTab"), "queue");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 0);
      assert.equal(requests.filter(url => url.includes("/jobs?")).length, 1);
      assert.equal(requests.filter(url => url.includes("/events?")).length, 0);
      await page.waitForSelector("[data-job-archive]");
      const failed = await page.$eval("[data-job-archive]", button => button.dataset.jobArchive);
      await page.$eval("[data-job-archive]", button => button.click());
      await page.waitForSelector(".swal2-cancel", { visible: true });
      await page.click(".swal2-cancel");
      await page.waitForFunction(() => !document.querySelector("[data-job-archive]")?.disabled);
      assert.equal((await CoreJob.findById(failed)).archivedAt, null);
      const jobsFooter = '[data-table-id="admin.jobs"]';
      await page.$eval(jobsFooter + ' [data-table-page="next"]', button => button.click());
      await page.waitForFunction(
        selector => document.querySelector(selector + " [aria-current=page]")?.textContent === "2",
        { timeout: 16000 },
        jobsFooter
      );
      assert.equal(await page.$$eval(jobRows, rows => rows.length), 10);
      assert.ok(requests.some(url => /\/jobs\?page=2&limit=10/.test(url)));
      const jobSearchLabel = await page.evaluate(() => App.t("table_presentation.search_jobs"));
      const jobQuery = await page.waitForSelector('input[placeholder="' + jobSearchLabel + '"]');
      await jobQuery.evaluate(input => {
        input.value = "failed";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.waitForFunction(
        selector => document.querySelectorAll(selector).length === 1 && document.querySelector("[data-job-archive]"),
        { timeout: 16000 },
        jobRows
      );
      assert.ok(requests.some(url => url.includes("/jobs?page=1&limit=10&q=failed")));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.waitForSelector(eventsLink, { visible: true });
      await page.click(eventsLink);
      await page.waitForFunction(e => document.querySelectorAll(e).length === 10, { timeout: 30000 }, eventRows);
      assert.equal(new URL(page.url()).searchParams.get("taskTab"), "events");
      assert.equal(await page.$(jobRows), null);
      const eventsFooter = '[data-table-id="admin.events"]';
      await page.$eval(eventsFooter + ' [data-table-page="next"]', button => button.click());
      await page.waitForFunction(
        selector => document.querySelector(selector + " [aria-current=page]")?.textContent === "2",
        { timeout: 16000 },
        eventsFooter
      );
      assert.equal(await page.$$eval(eventRows, rows => rows.length), 10);
      assert.ok(requests.some(url => /\/events\?page=2&limit=10/.test(url)));
      await page.$eval("[data-ui3-core-events] tbody", element => element.scrollIntoView({ block: "start" }));
      await page.evaluate(() => {
        const form = document.querySelector("[data-ui3-core-events]")?.closest(".card")?.querySelector("form");
        const name = [...form.querySelectorAll("input")].find(input => input.placeholder === "incident.status.updated");
        name.value = "ui3.core21.match";
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await page
        .waitForResponse(
          response => response.url().includes("/events?") && response.url().includes("name=ui3.core21.match"),
          { timeout: 15000 }
        )
        .catch(() => {});
      await page.waitForFunction(
        sel =>
          document.querySelectorAll(sel).length === 10 &&
          [...document.querySelectorAll(sel)].every(row => row.textContent.includes("ui3.core21.match")),
        { timeout: 16000 },
        eventRows
      );
      await page.goto(base + "/admin?tab=core&coreTab=incidents", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, { timeout: 26000 }, incidentRows);
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 0);
      assert.ok(requests.some(url => url.includes("/incidents?page=1")));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      const row = "[data-incident-id]";
      // Quick filters count active records across all pages, including when another filter is applied.
      const active = incidents.filter(item => item.status !== "resolved").reverse();
      for (const [key, expected] of [
        ["open", active],
        ["critical", active.filter(item => item.severity === "critical")],
        ["unassigned", active.filter(item => !item.assignee)],
        ["mine", [incidents[25]]],
        ["overdue", [incidents[1]]]
      ]) {
        const quick = 'button[data-incident-quick="' + key + '"]';
        assert.equal(await page.$eval(quick, button => Number(button.innerText.match(/\d+/)?.[0])), expected.length);
        await page.click(quick);
        await page.waitForFunction(
          (selector, ids) => {
            const rows = [...document.querySelectorAll(selector)];
            return rows.length === ids.length && rows.every((element, i) => element.dataset.incidentId === ids[i]);
          },
          { timeout: 16000 },
          row,
          expected.slice(0, 10).map(item => String(item._id))
        );
        assert.equal(await page.$eval(quick, button => button.getAttribute("aria-pressed")), "true");
      }
      assert.ok(await page.$eval(row, element => element.innerText.includes(App.t("incidents_v2.assignment_overdue"))));
      const claim = "[data-incident-claim]";
      await page.click(claim);
      await page.waitForSelector(".swal2-cancel", { visible: true });
      await page.click(".swal2-cancel");
      await page.waitForSelector(".swal2-popup", { hidden: true });
      assert.equal((await Incident.findById(incidents[1]._id)).assignee, null);
      await page.click(claim);
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.click(".swal2-confirm");
      await page.waitForFunction(
        name => document.querySelector(".incident-owner")?.innerText.includes(name),
        {},
        owner.name
      );
      const claimed = await Incident.findById(incidents[1]._id);
      assert.equal(String(claimed.assignee), String(owner._id));
      assert.equal(claimed.dueAt.getTime(), incidents[1].dueAt.getTime());
      assert.equal(claimed.status, "open");
      // The confirmation restores focus to the row. On mobile that can leave Reset under the sticky header.
      await page.waitForSelector(".swal2-popup", { hidden: true });
      const reset = "[data-incident-reset]";
      await page.$eval(reset, button => button.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.waitForFunction(
        selector => {
          const button = document.querySelector(selector);
          const rect = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        },
        {},
        reset
      );
      await page.click(reset);
      assert.equal(new URL(page.url()).searchParams.has("assignment"), false);
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, {}, row);
      assert.equal(await page.$('[data-incident-quick][aria-pressed="true"]'), null);
      const incidentsFooter = '[data-table-id="admin.incidents"]';
      await page.$eval(incidentsFooter + ' [data-table-page="next"]', button => button.click());
      await page.waitForFunction(
        selector => document.querySelector(selector + " [aria-current=page]")?.textContent === "2",
        { timeout: 16000 },
        incidentsFooter
      );
      assert.equal(await page.$$eval(incidentRows, rows => rows.length), 10);
      assert.ok(requests.some(url => url.includes("/incidents?page=2")));
      // Filter to critical and open; it should reset page and display only matching rows.
      await page.evaluate(() => {
        const main = document.querySelector("[data-ui3-core-incidents]").closest("[data-admin-panel]") || document;
        const controls = [...main.querySelectorAll("select")].filter(el =>
          [...el.options].some(o => o.value === "critical")
        );
        const level = controls[0];
        level.value = "critical";
        level.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.waitForFunction(
        sel => {
          const rows = [...document.querySelectorAll(sel)];
          return (
            rows.length === 10 && rows.every(row => row.textContent.includes(App.t("incidents_v2.severity_critical")))
          );
        },
        { timeout: 16000 },
        incidentRows
      );
      const edited = await page.$eval(row, element => element.dataset.incidentId);
      await page.$eval(row + " td:first-child button", button => button.click());
      const panel = "[data-incident-assignment]";
      await page.waitForSelector(panel + " button");
      const candidates = page.waitForResponse(response => response.url().includes("/incidents/assignees?"));
      await page.$eval(panel + " button", button => button.click());
      assert.equal((await candidates).status(), 200);
      await page.waitForFunction(
        (panel, id) => document.querySelector(panel + " select")?.querySelector("option[value='" + id + "']"),
        {},
        panel,
        String(owner._id)
      );
      await page.select(panel + " select", String(owner._id));
      await page.$eval(panel + ' input[type="datetime-local"]', input => {
        input.value = "2027-11-01T14:30";
      });
      const assigned = page.waitForResponse(
        response =>
          response.request().method() === "PUT" && response.url().endsWith("/incidents/" + edited + "/assignment")
      );
      await page.evaluate(panel => {
        document.querySelector(panel + " button.btn-primary").click();
      }, panel);
      assert.equal((await assigned).status(), 200);
      assert.equal(String((await Incident.findById(edited)).assignee), String(owner._id));
      await page.waitForFunction(
        panel => document.querySelector(panel) && !document.querySelector(panel + " select"),
        {},
        panel
      );
      await page.keyboard.press("Escape");
      const option = 'select:has(option[value="mine"])';
      await page.select(option, "mine");
      await page.waitForFunction(
        (selector, id) => {
          const rows = [...document.querySelectorAll(selector)];
          return rows.length === 1 && rows[0].dataset.incidentId === id;
        },
        {},
        row,
        edited
      );
      assert.ok((await page.$eval(row, element => element.innerText)).includes(owner.name));
      assert.equal(await page.$('[data-incident-quick][aria-pressed="true"]'), null, "mine plus critical is custom");
      await page.select(option, "");
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, {}, incidentRows);
      const selected = await page.$$eval("[data-incident-select]", fields =>
        fields.slice(0, 2).map(field => {
          field.click();
          return field.value;
        })
      );
      assert.equal(selected.length, 2);
      await page.$eval("[data-incident-bulk]", button => button.click());
      await page.waitForSelector(".swal2-input", { visible: true });
      await page.type(".swal2-input", "Reviewed");
      await page.click(".swal2-confirm");
      await page.waitForFunction(() =>
        (document.querySelector(".swal2-html-container")?.textContent || "").includes(
          App.t("admin_roadmap.bulk_confirm", {
            count: 2,
            status: App.t("incidents_v2.status_investigating")
          })
        )
      );
      const batch = page.waitForResponse(response => /\/incidents\/bulk\/[a-f0-9]{24}\/apply$/.test(response.url()));
      await page.click(".swal2-confirm");
      const response = await batch;
      assert.equal(response.status(), 200);
      assert.deepEqual((await response.json()).data, { updated: 2, skipped: 0, unchanged: 0 });
      assert.equal(await Incident.countDocuments({ _id: { $in: selected }, status: "investigating" }), 2);
      const selectIncidents = async state => {
        await page.waitForFunction(
          (ids, state) =>
            ids.every(id =>
              document
                .querySelector('[data-incident-id="' + id + '"]')
                ?.textContent.includes(App.t("incidents_v2.status_" + state))
            ),
          {},
          selected,
          state
        );
        await page.$$eval(
          "[data-incident-select]",
          (fields, ids) => fields.filter(field => ids.includes(field.value)).forEach(field => field.click()),
          selected
        );
      };
      // Trash preserves the current filter and requires an explicit confirmation.
      await page.select(
        'select[aria-label="' + (await page.evaluate(() => App.t("admin_roadmap.bulk_status"))) + '"]',
        "resolved"
      );
      await selectIncidents("investigating");
      await page.$eval("[data-incident-bulk]", button => button.click());
      await page.waitForSelector(".swal2-input", { visible: true });
      await page.click(".swal2-confirm");
      await page.waitForFunction(() =>
        document.querySelector(".swal2-html-container")?.textContent.includes(App.t("incidents_v2.status_resolved"))
      );
      const resolved = page.waitForResponse(
        response => response.url().includes("/bulk/") && response.url().endsWith("/apply")
      );
      await page.click(".swal2-confirm");
      assert.equal((await resolved).status(), 200);
      await page.waitForFunction(() => !sessionStorage.getItem("admin.incidents.batch"));
      await selectIncidents("resolved");
      const openTrashConfirmation = async () => {
        await page.$eval("[data-incident-trash]", button => button.click());
        await page.waitForFunction(() =>
          document
            .querySelector(".swal2-html-container")
            ?.textContent.includes(App.t("admin_roadmap.bulk_trash_confirm", { count: 2 }))
        );
      };
      await openTrashConfirmation();
      await page.click(".swal2-cancel");
      await page.waitForSelector(".swal2-popup", { hidden: true });
      assert.equal(await Incident.countDocuments({ _id: { $in: selected }, _trash: { $exists: true } }), 0);
      await openTrashConfirmation();
      const trashed = page.waitForResponse(
        response => response.url().includes("/bulk/") && response.url().endsWith("/apply")
      );
      await page.click(".swal2-confirm");
      assert.equal((await trashed).status(), 200);
      await page.waitForFunction(() => !sessionStorage.getItem("admin.incidents.batch"));
      assert.equal(await Incident.countDocuments({ _id: { $in: selected }, _trash: { $exists: true } }), 2);
      const payload = id => ({
        host: "browser-group-host",
        message: "security.sensitive_path_probe",
        method: "GET",
        path: "/fixture-" + id,
        alert: true
      });
      for (const id of [1, 2]) await services.incidents.capture(payload(id));
      const workspace = require("../../services/incidentWorkspace");
      const req = { user: owner, headers: {} };
      const group = await workspace.propose(req, { filters: { host: "browser-group-host" } });
      await workspace.approve(req, { ...group.groups[0], filters: { host: "browser-group-host" } });
      await page.waitForSelector("[data-incident-group-mute]", { visible: true });
      await page.$eval("[data-incident-group-mute]", button => button.click());
      await page.waitForSelector(".swal2-input", { visible: true });
      await page.click(".swal2-confirm");
      await page.waitForFunction(() =>
        document.querySelector(".swal2-html-container")?.textContent.includes(App.t("admin_roadmap.group_mute_reason"))
      );
      await page.type(".swal2-input", "Fixture maintenance");
      const mute = page.waitForResponse(r => r.request().method() === "PUT" && r.url().endsWith("/mute"));
      await page.click(".swal2-confirm");
      assert.equal((await mute).status(), 200);
      assert.equal(await workspace.alertMuted(payload(2)), true);
      await page.waitForFunction(
        () => document.querySelector("[data-incident-group-mute]")?.textContent === App.t("admin_roadmap.group_unmute")
      );
      await page.$eval("[data-incident-group-mute]", button => button.click());
      await page.waitForSelector(".swal2-confirm", { visible: true });
      const resume = page.waitForResponse(r => r.request().method() === "PUT" && r.url().endsWith("/mute"));
      await page.click(".swal2-confirm");
      assert.equal((await resume).status(), 200);
      assert.equal(await workspace.alertMuted(payload(2)), false);
      await page.evaluate(() => App.navigate("/profile?tab=profile"));
      await page.waitForFunction(() => !document.querySelector("[data-ui3-core-incidents]"), { timeout: 15000 });
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 0);
      await page.goto(base + "/admin?tab=core&coreTab=jobs&status=failed", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-job-archive]");
      assert.equal(new URL(page.url()).searchParams.get("status"), "failed");
      await page.$eval("[data-job-archive]", button => button.click());
      await page.waitForSelector(".swal2-confirm", { visible: true });
      const archived = page.waitForResponse(
        response => response.request().method() === "DELETE" && response.url().endsWith("/jobs/" + failed)
      );
      await page.click(".swal2-confirm");
      assert.equal((await archived).status(), 200);
      assert((await CoreJob.findById(failed)).archivedAt);
      assert.deepEqual(errors, []);
      const queueReader = await User.create({
        name: "UI3 Queue Reader",
        username: "ui3_queue_reader",
        email: "ui3-queue-reader@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["jobs.read"] }
      });
      const readerSession = await services.auth.createSession(queueReader, {
        get: () => "UI3 delegated queue reader",
        ip: "127.0.0.1"
      });
      const reader = await browser.newPage();
      await reader.setCookie(...(await sessionCookies(base, readerSession.token)));
      await reader.goto(base + "/admin?tab=tasks", { waitUntil: "domcontentloaded" });
      await reader.waitForSelector("[data-ui3-core-jobs]");
      assert.equal(
        await reader.$('[data-task-center-header], [data-job-archive], a[href="/admin?tab=tasks&taskTab=github"]'),
        null
      );
      await reader.waitForSelector(eventsLink, { visible: true });
      await reader.click(eventsLink);
      await reader.waitForSelector("[data-ui3-core-events]");
      assert.equal(new URL(reader.url()).searchParams.get("taskTab"), "events");
      await reader.close();
      const incidentReader = await User.create({
        name: "UI3 Incident Reader",
        username: "ui3_incident_reader",
        email: "ui3-incident-reader@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["incidents.read"] }
      });
      const readOnlySession = await services.auth.createSession(incidentReader, {
        get: () => "UI3 delegated incident reader",
        ip: "127.0.0.1"
      });
      const readOnly = await browser.newPage();
      await readOnly.setCookie(...(await sessionCookies(base, readOnlySession.token)));
      await readOnly.goto(base + "/admin?tab=core&coreTab=incidents", { waitUntil: "domcontentloaded" });
      await readOnly.waitForSelector(row, { visible: true });
      assert.ok(await readOnly.$('[data-incident-quick="overdue"]'));
      assert.equal(
        await readOnly.$(
          "[data-incident-select], [data-incident-claim], [data-incident-bulk], [data-incident-trash], [data-incident-grouping], [data-incident-group-mute]"
        ),
        null
      );
      await readOnly.close();
      await page.close();
    } finally {
      await browser?.close();
      services.realtime.close();
      services.jobQueue.stop();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
