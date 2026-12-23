"use strict";
const { sessionCookies, httpClient } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");

const services = require("../../services");
const manager = require("../../services/addons/manager");
const native = require("../../services/addons/native");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");
const limiter = require("../../middleware/rateLimit");

test("personal profile editor and public page", { timeout: 150000 }, async () => {
  assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
  const oldRoot = process.env.ADDON_ROOT,
    oldUrl = process.env.APP_URL;
  const addonRoot = await fs.mkdtemp(path.join(os.tmpdir(), "profile-browser-"));
  process.env.ADDON_ROOT = addonRoot;
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_personal_profile_browser" });
  await mongoose.connection.dropDatabase();
  const server = createApp().listen(0, "127.0.0.1");
  let browser;
  try {
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://localhost:" + server.address().port;
    process.env.APP_URL = base;
    await Config.create([
      { key: "setup_completed", value: true, type: "boolean" },
      { key: "analytics_enabled", value: false, type: "boolean" },
      { key: "single_login_session", value: false, type: "boolean" },
      { key: "site_url", value: base, type: "string" },
      { key: "site_language", value: "vi", type: "string" },
      { key: "site_logo", value: "/media/logos/favicon.ico", type: "string" }
    ]);
    await services.config.load();
    const owner = await User.create({
      name: "Nguyễn Minh Anh",
      username: "profile_owner",
      email: "profile_owner@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    const session = await services.auth.createSession(owner, { get: () => "Profile browser", ip: "127.0.0.1" });
    services.realtime.init(server);
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const errors = [];
    async function open(width, lang, theme) {
      limiter.reset();
      await services.config.set("site_theme", theme);
      const context = await browser.createBrowserContext(),
        page = await context.newPage();
      await page.setViewport({ width, height: 850, deviceScaleFactor: 1 });
      await page.evaluateOnNewDocument(theme => {
        if (window !== window.top) return;

        window.violations = [];
        localStorage.setItem("data-bs-theme", theme);
        document.addEventListener("securitypolicyviolation", e => window.violations.push(e.violatedDirective));
      }, theme);
      page.on("pageerror", e => errors.push(e.message));
      await page.setCookie({ name: "lang", value: lang, url: base }, ...(await sessionCookies(base, session.token)));
      await page.goto(base + "/addons/personal-profile", { waitUntil: "networkidle0" });
      await page.evaluate(() => document.fonts.ready);
      return { page, context };
    }
    const archive = await require("../../services/addons/example")("personal-profile");
    const inspected = await manager.inspect(archive.toString("base64"));
    await manager.install(
      {
        archive: archive.toString("base64"),
        digest: inspected.digest,
        capabilityApproval: inspected.capabilityDiff.fingerprint
      },
      owner._id,
      { source: "library" }
    );
    await manager.enabled("personal-profile", true);
    const client = await httpClient(base, session.token);
    let state = (await client.request("/api/addons/personal-profile/me")).payload.data;
    state.draft.slug = "original-profile";
    state.draft.links = [
      { label: "Portfolio", url: "https://example.org" },
      { label: "Private", url: "tel:123456", visible: false }
    ];
    state = (
      await client.request("/api/addons/personal-profile/draft", "PUT", {
        version: state.version,
        content: state.draft
      })
    ).payload.data;
    assert.equal(
      (await client.request("/api/addons/personal-profile/publish", "POST", { version: state.version, confirm: true }))
        .status,
      200
    );
    for (const [width, lang, theme] of [
      [320, "en", "light"],
      [390, "vi", "dark"],
      [1280, "vi", "light"]
    ]) {
      const { page, context } = await open(width, lang, theme);
      await page.waitForSelector("[data-profile-editor]:not([hidden])");
      const labels = require("../../examples/addons/personal-profile/locales/" + lang + ".json");
      assert.equal(await page.$eval("#pp-tab-design", el => el.textContent.trim()), labels.design);
      const live = "[data-profile-live]";
      assert.doesNotMatch(await page.$eval(live, el => el.textContent), /Private/);
      const checkLayout = async () => {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        assert.deepEqual(await page.evaluate(() => window.violations), []);
      };
      await checkLayout();
      await page.locator("#pp-tab-design").click();
      await page.locator("input[name=cover][value=night]").click();
      // Keep the swatch above the fixed mobile navigation bar.
      await page.$eval('[data-color="#0d9488"]', el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.locator('[data-color="#0d9488"]').click();
      await page.waitForSelector(live + " [data-cover=night]");
      await checkLayout();
      const music = "[data-profile-group=audio]";
      const videos = "[data-profile-group=videos]";
      await page.locator("#pp-tab-content").click();
      await page.locator(music + " summary").click();
      const layout = music + " [data-field=player]";
      assert.equal(await page.$eval(layout, el => el.value), "full");
      await page.select(layout, "mini");
      await page.$eval("[data-profile-audio]", input => {
        const wav = new Uint8Array(80044);
        const view = new DataView(wav.buffer);
        for (const [offset, value] of [
          [0, "RIFF"],
          [8, "WAVEfmt "],
          [36, "data"]
        ])
          wav.set(new TextEncoder().encode(value), offset);
        for (const [offset, value] of [
          [4, wav.length - 8],
          [16, 16],
          [20, 65537],
          [24, 8000],
          [28, 16000],
          [32, 1048578],
          [40, wav.length - 44]
        ])
          view.setUint32(offset, value, true);
        const files = new DataTransfer();
        for (const name of ["Song.wav", "Second.wav"]) files.items.add(new File([wav], name, { type: "audio/wav" }));
        input.files = files.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.waitForSelector(music + " [data-profile-row]:nth-child(2) audio");
      assert.equal(await page.$eval(music + " [data-field=title]", el => el.value), "Song");
      await checkLayout();
      await page.locator(videos + " summary").click();
      await page.locator(videos + " > button").click();
      await page.locator(videos + " [data-field=title]").fill("Featured");
      await page.locator(videos + " [data-field=url]").fill("https://youtu.be/dQw4w9WgXcQ");
      await page.select(videos + " [data-field=mode]", "sound");
      assert.equal(await page.$$eval(videos + " option", els => els.length), 3);
      await checkLayout();
      await page.locator("#pp-tab-design").click();
      if (width < 768) {
        const themeMenu = '[data-kt-element="theme-mode-menu"]';
        const trigger = `div:has(> ${themeMenu}) > [data-kt-menu-trigger]`;
        for (const mode of ["system", theme === "light" ? "dark" : "light", theme]) {
          await page.locator(trigger).click();
          await page.locator(`${themeMenu} [data-kt-value="${mode}"]`).click();
          await page.waitForFunction(
            selected => {
              const { bsThemeMode, bsTheme } = document.documentElement.dataset;
              const system = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
              return bsThemeMode === selected && bsTheme === (selected === "system" ? system : selected);
            },
            { timeout: 5000 },
            mode
          );
          assert.equal(await page.$eval("input[name=cover]:checked", el => el.value), "night");
          await checkLayout();
        }
        await page.locator("[data-profile-jump]").click();
        assert.equal(await page.evaluate(() => document.activeElement.hasAttribute("data-profile-live")), true);
        await context.close();
        continue;
      }
      await page.locator("#pp-tab-basic").click();
      await (
        await page.$("[data-profile-upload]")
      ).uploadFile(path.resolve(__dirname, "../../public/media/avatars/300-11.jpg"));
      await page.waitForSelector('[data-profile-live] img[src^="data:image/webp"]');
      await page.locator("[data-profile-slug]").click();
      assert.equal(await page.$eval("[data-field=slug]", el => el.value), "nguyen-minh-anh");
      await page.locator("[data-field=bio]").fill("<img src=x onerror=bad()>");
      await page.waitForFunction(() => document.querySelector("[data-profile-live]").textContent.includes("<img"));
      assert.equal(await page.$(live + " img[src=x]"), null);
      assert.equal((await client.request("/api/addons/personal-profile/me")).payload.data.draft.bio, "");
      await page.evaluate(() => {
        void App.navigate("/app");
      });
      await page.locator(".swal2-cancel").click();
      await page.waitForSelector(".swal2-container", { hidden: true });
      assert.equal(new URL(page.url()).pathname, "/addons/personal-profile");
      await page.locator("#pp-tab-content").click();
      const links = "[data-profile-group=links]";
      await page.locator(links + " summary").click();
      await page.locator(links + " .dropdown-toggle").click();
      await page.locator(links + " .show .dropdown-item:nth-child(3)").click();
      const added = links + " [data-profile-row]:nth-child(2)";
      await page.locator(added + " [data-field=label]").fill("Another link");
      await page.locator(added + " [data-field=url]").fill("javascript:alert(1)");
      await page.locator(links + " summary").click();
      await page.locator("#pp-tab-design").click();
      await page.locator("[data-profile-save]").click();
      await page.waitForSelector(links + "[open] [data-field=url]:invalid", { visible: true });
      await page.locator(added + " [data-field=url]").fill("https://example.com/");
      await page.locator(added + " .dropdown-toggle").click();
      await page.locator(added + " .show .dropdown-item:first-child").click();
      const saved = page.waitForResponse(
        res => res.url().endsWith("/personal-profile/draft") && res.request().method() === "PUT"
      );
      await page.locator("[data-profile-save]").click();
      const response = await saved;
      assert.equal(response.status(), 200);
      const { data } = await response.json();
      assert.match(data.draft.avatar, /^data:image\/webp;base64,/);
      assert.equal(data.draft.cover, "night");
      assert.equal(data.draft.audio.tracks.length, 2);
      assert.equal(data.draft.audio.player, "mini");
      assert.equal(data.draft.videos[0].mode, "sound");
      assert.equal(data.draft.accent, "#0d9488");
      assert.deepEqual(
        data.draft.links.map(item => item.label),
        ["Another link", "Portfolio", "Private"]
      );
      assert.equal(data.draft.links[2].visible, false);
      assert.equal(data.hasUnpublishedChanges, true);
      assert.equal(
        await page.$eval("[data-profile-public] a", el => el.pathname),
        "/share/personal-profile/original-profile"
      );
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: async text => (window.copiedProfile = text) }
        });
      });
      await page.locator("[data-profile-public] button").click();
      assert.equal(await page.evaluate(() => window.copiedProfile), base + "/share/personal-profile/original-profile");
      const menu = "[data-profile-menu]";
      await page.locator(menu + " .dropdown-toggle").click();
      await page.locator(menu + " .dropdown-item:first-child").click();
      await page.waitForSelector(".swal2-confirm");
      assert.ok((await page.$eval(".swal2-popup", el => el.textContent)).includes(labels.confirmChange));
      const published = page.waitForResponse(res => res.url().endsWith("/personal-profile/publish"));
      await page.locator(".swal2-confirm").click();
      assert.equal((await published).status(), 200);
      await page.waitForSelector('[data-profile-public] a[href="/share/personal-profile/nguyen-minh-anh"]');
      // Simulate a browser blocking audible autoplay without using the public YouTube service in CI.
      await page.setRequestInterception(true);
      page.on("request", request => {
        if (request.url().startsWith("https://www.youtube-nocookie.com/"))
          return request.respond({ status: 200, contentType: "text/html", body: "<!doctype html>" });
        return request.continue();
      });
      await page.evaluateOnNewDocument(() => {
        if (window !== window.top) return;
        localStorage.setItem("personal-profile:nguyen-minh-anh:music", "off");
        window.attempts = [];
        window.YT = {
          PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0 },
          Player: class {
            constructor(frame, { events }) {
              this.events = events;
              events.onReady({ target: this });
            }
            mute() {
              this.muted = true;
            }
            unMute() {
              this.muted = false;
            }
            getVolume() {
              return 80;
            }
            isMuted() {
              return this.muted;
            }
            playVideo() {
              window.attempts.push(this.muted);
              if (!this.muted && window.attempts.length === 1) this.events.onAutoplayBlocked();
              else this.events.onStateChange({ data: 1 });
            }
            pauseVideo() {
              this.events.onStateChange({ data: 2 });
            }
          }
        };
      });
      await page.goto(base + "/share/personal-profile/nguyen-minh-anh", { waitUntil: "networkidle0" });
      await page.waitForSelector(".portfolio-hero [data-cover=night]");
      assert.equal(await page.$$eval("[data-track]", els => els.length), 2);
      await page.$eval("[data-mode=sound]", el => el.scrollIntoView({ block: "center" }));
      await page.waitForFunction(() => window.attempts.length === 2, { timeout: 5000 });
      assert.deepEqual(await page.evaluate(() => window.attempts), [false, true]);
      await page.locator("[data-video-sound]").click();
      await page.waitForFunction(() => localStorage.getItem("personal-profile:nguyen-minh-anh:sound") === "on", {
        timeout: 3000
      });
      const player = ".profile-player";
      const playing = player + ".is-playing";
      const barState = () => page.$eval(".profile-player-bars span", el => getComputedStyle(el).animationPlayState);
      assert.equal(await page.$eval("[data-song-title]", el => el.textContent), "Song");
      assert.equal(await page.$eval("audio", el => el.hidden && el.paused), true);
      assert.equal(await barState(), "paused");
      assert.ok(await page.$eval(".profile-music.is-mini", el => el.offsetHeight <= 52));
      await page.locator("[data-toggle-music]").click();
      await page.waitForSelector(playing);
      await page.locator("[data-hide-player]").click();
      assert.equal(await page.$eval("[data-music]", el => el.offsetHeight), 0);
      await page.waitForFunction(() => document.querySelector("audio").currentTime > 0);
      assert.equal(await page.$eval("audio", el => el.paused), false);
      await page.locator("[data-background-toggle]").click();
      assert.equal(await page.$eval("audio", el => el.paused), true);
      await page.locator("[data-background-toggle]").click();
      await page.locator("[data-show-player]").click();
      await page.locator("[data-resize-player]").click();
      await page.waitForSelector(playing, { visible: true });
      assert.equal(await barState(), "running");
      await page.locator("[data-toggle-music]").click();
      await page.waitForSelector(playing, { hidden: true });
      assert.equal(await page.$eval("audio", el => el.paused), true);
      assert.equal(await barState(), "paused");
      await page.$eval("[data-seek]", input => {
        input.value = "2";
        input.dispatchEvent(new Event("input"));
      });
      assert.equal(await page.$eval("audio", el => el.currentTime), 2);
      assert.equal(await page.$eval("[data-elapsed]", el => el.textContent), "0:02");
      assert.equal(await page.$eval("[data-remaining]", el => el.textContent), "0:03");
      await page.locator("[data-volume-toggle]").click();
      await page.locator("[data-mute]").click();
      assert.equal(await page.$eval("audio", el => el.muted), true);
      await page.locator("[data-mute]").click();
      await page.locator("[data-volume-toggle]").click();
      await page.locator("[data-next]").click();
      assert.equal(await page.$eval("[data-song-title]", el => el.textContent), "Second");
      await page.locator("[data-previous]").click();
      assert.equal(await page.$eval("[data-song-title]", el => el.textContent), "Song");
      assert.equal(await page.$eval("#profile-playlist", el => el.hidden), true);
      await page.locator("[data-toggle-playlist]").click();
      await page.locator("[data-track]:nth-child(2)").click();
      await page.waitForSelector('[data-track]:nth-child(2)[aria-pressed="true"]', { timeout: 3000 });
      await page.waitForFunction(
        () => !document.querySelector("audio").paused && document.querySelector("audio").currentTime > 0,
        { timeout: 8000, polling: 100 }
      );
      assert.equal(await page.$eval("[data-track][aria-pressed=true]", el => el.textContent), "Second");
      await page.$eval("audio", audio => {
        audio.currentTime = audio.duration - 0.1;
      });
      await page.waitForSelector('[data-track]:first-child[aria-pressed="true"]', { timeout: 5000 });
      await page.locator("[data-video-sound]").click();
      assert.equal(await page.$eval("audio", el => el.paused), true);
      await page.waitForSelector(playing, { hidden: true });
      assert.equal(await barState(), "paused");
      assert.doesNotMatch(await page.$eval("body", el => el.innerText), /Private/);
      await checkLayout();

      // Simulate a blocked first attempt on load. A direct click must still start the real WAV.
      await page.evaluateOnNewDocument(() => {
        if (window !== window.top) return;
        localStorage.removeItem("personal-profile:nguyen-minh-anh:music");
        const play = HTMLAudioElement.prototype.play;
        window.musicStarts = [];
        HTMLAudioElement.prototype.play = function () {
          window.musicStarts.push(document.readyState);
          if (window.musicStarts.length === 1) return Promise.reject(new DOMException("Blocked", "NotAllowedError"));
          return play.call(this);
        };
      });
      await page.reload({ waitUntil: "load" });
      assert.deepEqual(await page.evaluate(() => window.musicStarts), ["complete"]);
      assert.equal(await page.$eval("[data-track-error]", el => el.hidden), true);
      await page.locator("[data-toggle-music]").click();
      await page.waitForFunction(() => document.querySelector("audio").currentTime > 0);
      await context.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await native.stop();
    services.realtime.close();
    await cluster.stop();
    await cache.stop();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
    if (oldRoot === undefined) delete process.env.ADDON_ROOT;
    else process.env.ADDON_ROOT = oldRoot;
    if (oldUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = oldUrl;
    await fs.rm(addonRoot, { recursive: true, force: true });
  }
});
