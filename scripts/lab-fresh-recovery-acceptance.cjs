#!/usr/bin/env node
"use strict";
const fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
async function main() {
  const root = process.argv[2];
  assert.match(root || "", /^\/srv\/quangit-ci\/nc-fresh-recovery-\d{8}$/);
  const folder = path.join(root, "transfer"),
    fixture = JSON.parse(await fs.readFile(path.join(folder, "fixture-private.json"), "utf8")),
    spki = (await fs.readFile(path.join(folder, "fixture-spki.txt"), "utf8")).trim();
  assert.match(spki, /^[A-Za-z0-9+/]{43}=$/);
  const puppeteer = require("puppeteer-core");
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--ignore-certificate-errors-spki-list=" + spki]
  });
  let page;
  try {
    page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844 });
    await page.goto("https://localhost:24443/login", { waitUntil: "networkidle0" });
    const controls = await page.evaluate(() =>
      [...document.querySelectorAll("input")].map(n => ({ name: n.name, id: n.id, type: n.type }))
    );
    const identifier = await page.$('input[name="identifier"],input[name="email"],input[name="username"]'),
      password = await page.$('input[type="password"]');
    assert.ok(identifier && password, "real login form: " + JSON.stringify({ url: page.url(), controls }));
    await identifier.type(fixture.username);
    await password.type(fixture.password);
    const response = page.waitForResponse(
      r => new URL(r.url()).pathname === "/api/auth/login" && r.request().method() === "POST"
    );
    await page.click('button[type="submit"]');
    const logged = await response,
      envelope = await logged.json();
    assert.equal(logged.status(), 200, "login HTTP failure");
    assert.equal(
      Boolean(envelope.data?.requiresTwoFactor || envelope.data?.requiresApproval),
      false,
      "fixture unexpectedly requires an external login factor"
    );
    await page.waitForFunction(() => !document.querySelector('form input[type="password"]'), { timeout: 20000 });
    const cookies = await page.cookies();
    assert.ok(cookies.some(c => c.name === "auth_token" && c.httpOnly && c.secure));
    const restored = await page.evaluate(async fileId => {
      const response = await fetch("/api/addons/file-manager/files/" + fileId + "/download"),
        bytes = await response.arrayBuffer();
      return {
        status: response.status,
        bytes: bytes.byteLength,
        sha256: [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
          .map(x => x.toString(16).padStart(2, "0"))
          .join("")
      };
    }, fixture.fileId);
    assert.equal(restored.status, 200);
    assert.equal(restored.bytes, fixture.fileBytes);
    assert.equal(restored.sha256, fixture.fileSha256);
    const ready = await page.evaluate(async () => {
      const r = await fetch("/api/system/ready");
      return { status: r.status, body: await r.json() };
    });
    assert.equal(ready.status, 200);
    assert.equal(ready.body.ready, true);
    await page.screenshot({ path: path.join(folder, "restored-session-390.png"), fullPage: true });
    const timing = JSON.parse(await fs.readFile(path.join(folder, "timing.json"), "utf8")),
      input = JSON.parse(await fs.readFile(path.join(folder, "input-receipt.json"), "utf8"));
    const checkedAt = new Date().toISOString(),
      result = {
        schema: 1,
        scope: "fresh-os-service-login-addon-recovery",
        environment: "isolated-lab-vm",
        releaseSha: ready.body.release.releaseSha,
        coreVersion: ready.body.release.coreVersion,
        backupId: input.backupId,
        backupSha256: input.backupSha256,
        incidentAt: timing.incidentAt,
        pointAt: input.pointAt,
        checkedAt,
        rpoMs: Date.parse(timing.incidentAt) - Date.parse(input.pointAt),
        rtoMs: Date.parse(checkedAt) - Date.parse(timing.incidentAt),
        includesFreshOsProvisioning: true,
        sourceWithdrawnBeforeProvisioning: true,
        https: "fixture-ca-and-certificate-specific-browser-pin",
        login: "real-password-and-secure-httponly-session",
        addonFile: restored,
        credentials: "verified-before-activation",
        worker: "pending-separate-check",
        physicalProviderFailure: "not-tested",
        productionKeyEscrow: "not-tested"
      };
    await fs.writeFile(path.join(folder, "service-evidence.json"), JSON.stringify(result, null, 2), { mode: 0o600 });
    console.log("FRESH_SERVICE_RECOVERY " + JSON.stringify(result));
  } catch (error) {
    if (page) {
      await page.screenshot({ path: path.join(folder, "failure.png"), fullPage: true }).catch(() => {});
      console.error("Fixture URL: " + page.url());
    }
    throw error;
  } finally {
    await browser.close();
  }
}
main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
