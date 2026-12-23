"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const AuthSession = require("../../models/AuthSession");
const SocialIdentity = require("../../models/SocialIdentity");
const LoginFlow = require("../../models/LoginFlow");
const services = require("../../services");
const rateLimit = require("../../middleware/rateLimit");
const secrets = require("../../services/secretCrypto");
const totp = require("../../services/totp");
const { sessionCookies } = require("../helpers/core-client");

const password = "Profile-reauth-fixture-12345";
const providerButton = provider => '[data-account-provider="' + provider + '"]';
const mutationPath = (provider, linked = false) =>
  provider === "telegram"
    ? "/api/auth/telegram" + (linked ? "" : "/link")
    : "/api/auth/social/" + provider + (linked ? "" : "/link");

test(
  "profile link reauthentication: real credentials, cancellation, ownership and responsive dialogs",
  { timeout: 300000 },
  async t => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_profile_reauth_browser" });
    await mongoose.connection.dropDatabase();
    const previousUrl = process.env.APP_URL;
    const originalFetch = global.fetch;
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const errors = [];
    const pages = new Set();
    const shotDirectory = path.resolve(process.env.PROFILE_REAUTH_SCREENSHOTS || ".tmp/profile-reauth");
    fs.mkdirSync(shotDirectory, { recursive: true });
    global.fetch = async (url, options) => {
      if (String(url).startsWith("https://api.telegram.org/")) {
        assert.ok(String(url).endsWith("/getMe"), "the linking fixture must not send Telegram messages");
        return new Response(JSON.stringify({ ok: true, result: { username: "Reauth_fixture_bot" } }), {
          headers: { "content-type": "application/json" }
        });
      }
      return originalFetch(url, options);
    };
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base }
      ]);
      await services.config.load();
      await services.loginMethodsSettings.update({
        googleEnabled: true,
        googleClientId: "profile-reauth-google-client",
        googleClientSecret: "profile-reauth-google-secret",
        facebookEnabled: true,
        facebookAppId: "profile-reauth-facebook-app",
        facebookAppSecret: "profile-reauth-facebook-secret",
        telegramEnabled: true,
        telegramBotToken: "profile-reauth-bot-token",
        telegramWebhookSecret: "profile_reauth_webhook_fixture",
        captchaEnabled: false
      });
      services.realtime.init(server);
      const passwordHash = await bcrypt.hash(password, 8);
      const secret = totp.generateSecret();
      const [user, twoFactor, passwordless] = await User.create([
        {
          name: "Profile reauthentication fixture",
          username: "profile_reauth",
          email: "profile-reauth@example.invalid",
          passwordHash,
          settings: { loginAlerts: false }
        },
        {
          name: "Profile two-factor fixture",
          username: "profile_reauth_2fa",
          email: "profile-reauth-2fa@example.invalid",
          passwordHash,
          settings: { loginAlerts: false, f2a: { active: true, secret: secrets.encrypt(secret) } }
        },
        {
          name: "Profile social-only fixture",
          username: "profile_reauth_social",
          email: "profile-reauth-social@example.invalid",
          passwordHash,
          passwordSet: false,
          settings: { loginAlerts: false }
        }
      ]);
      await Promise.all([User.init(), SocialIdentity.init(), LoginFlow.init(), AuthSession.init()]);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      t.afterEach(async () => {
        for (const page of pages) {
          if (!page.isClosed()) {
            await page.screenshot({ path: path.join(shotDirectory, "failure.png") }).catch(() => {});
            await page.browserContext().close();
          }
          pages.delete(page);
        }
      });
      const click = async (page, selector) => {
        await page.waitForSelector(selector, { visible: true });
        await page.$eval(selector, el => el.scrollIntoView({ block: "center", behavior: "instant" }));
        await page.waitForFunction(
          selector => {
            const el = document.querySelector(selector);
            if (!el || el.disabled) return false;
            const rect = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
          },
          {},
          selector
        );
        await page.locator(selector).click();
      };
      const idle = page =>
        page.waitForFunction(
          () =>
            !Swal.isVisible() &&
            [...document.querySelectorAll("[data-account-provider]")].every(button => !button.disabled)
        );
      const freshPage = async ({
        lang = "en",
        theme = "light",
        width = 1280,
        account = user,
        expired = true,
        linked
      } = {}) => {
        rateLimit.reset();
        await SocialIdentity.deleteMany({ user: account._id });
        await User.updateOne({ _id: account._id }, { $unset: { telegram: 1 } });
        if (linked === "telegram")
          await User.updateOne(
            { _id: account._id },
            {
              $set: { telegram: { chatId: "987654321", username: "reauth_fixture", linkedAt: new Date() } }
            }
          );
        else if (linked)
          await SocialIdentity.create({ user: account._id, provider: linked, subject: "profile-reauth-" + linked });
        services.user.remove(String(account._id));
        const session = await services.auth.createSession(account, {
          ip: "127.0.0.1",
          get: () => "Profile reauth browser"
        });
        if (expired)
          await AuthSession.updateOne(
            { _id: session.sessionId },
            {
              $set: { createdAt: new Date(Date.now() - 600000), reauthenticatedAt: new Date(Date.now() - 600000) }
            }
          );
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        pages.add(page);
        await page.setViewport({ width, height: 900 });
        await page.evaluateOnNewDocument(value => localStorage.setItem("data-bs-theme", value), theme);
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        const requests = [];
        const destinations = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.setRequestInterception(true);
        page.on("request", request => {
          const url = new URL(request.url());
          if (url.origin === base) {
            requests.push({ path: url.pathname, method: request.method() });
            return request.continue();
          }
          if (request.isNavigationRequest() && ["accounts.google.com", "www.facebook.com"].includes(url.hostname)) {
            destinations.push({ origin: url.origin, path: url.pathname });
            return request.respond({
              status: 200,
              contentType: "text/html",
              body: "<p data-provider-fixture>Provider authorization fixture</p>"
            });
          }
          return request.abort("blockedbyclient");
        });
        await page.goto(base + "/profile?tab=security", { waitUntil: "domcontentloaded" });
        await page.waitForSelector(providerButton("telegram"));
        await page.waitForFunction(() => typeof App.ensureRecentAuth === "function" && App.socket?.connected);
        await page.waitForNetworkIdle({ idleTime: 100 });
        const count = (target, method = "POST") =>
          requests.filter(request => request.path === target && request.method === method).length;
        return {
          page,
          session,
          count,
          requests,
          destinations,
          close: async () => {
            pages.delete(page);
            await context.close();
          }
        };
      };
      const begin = async (fixture, provider = "telegram") => {
        await click(fixture.page, providerButton(provider));
        await click(fixture.page, ".swal2-confirm");
      };
      const credentials = async (fixture, currentPassword = password, code) => {
        await fixture.page.waitForSelector("[data-recent-auth-password]", { visible: true });
        await fixture.page.locator("[data-recent-auth-password]").fill(currentPassword);
        if (code !== undefined) await fixture.page.locator("[data-recent-auth-code]").fill(code);
        await click(fixture.page, ".swal2-confirm");
      };
      const linkedAnchor = page => page.waitForSelector('[data-telegram-link] a[href^="https://t.me/"]');

      await t.test(
        "vi/en, light/dark, 320/390/1280: expired authentication cancels safely and resumes once",
        async () => {
          for (const lang of ["vi", "en"])
            for (const theme of ["light", "dark"])
              for (const width of [320, 390, 1280]) {
                const fixture = await freshPage({ lang, theme, width });
                const { page, count } = fixture;
                await begin(fixture);
                await page.waitForSelector("[data-recent-auth-password]", { visible: true });
                assert.equal(
                  await page.$eval("[data-recent-auth-password]", input => input === document.activeElement),
                  true
                );
                assert.equal(await page.$("[data-recent-auth-code]"), null);
                const toggle = "[data-recent-auth-show-password]";
                assert.equal(
                  await page.$eval(toggle, button => {
                    const input = document.getElementById(button.getAttribute("aria-controls"));
                    const a = input.getBoundingClientRect();
                    const b = button.getBoundingClientRect();
                    return (
                      button.textContent === "" &&
                      button.getAttribute("aria-label") === App.t("auth.reauth_show_password") &&
                      button.querySelector(".ki-eye") !== null &&
                      b.left > a.left &&
                      b.right <= a.right + 1 &&
                      Math.abs((b.top + b.bottom - a.top - a.bottom) / 2) < 1
                    );
                  }),
                  true
                );
                await click(page, toggle);
                assert.equal(await page.$eval("[data-recent-auth-password]", input => input.type), "text");
                assert.equal(
                  await page.$eval(toggle, button => button.getAttribute("aria-label")),
                  require("../../locales/" + lang + ".json").auth.reauth_hide_password
                );
                await click(page, toggle);
                assert.equal(await page.$eval("[data-recent-auth-password]", input => input.type), "password");
                assert.equal(count("/api/auth/reauthenticate"), 0);
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
                assert.equal(
                  await page.$eval(".swal2-popup", element => {
                    const rect = element.getBoundingClientRect();
                    return rect.left >= -1 && rect.right <= innerWidth + 1;
                  }),
                  true
                );
                assert.equal(
                  await page.$eval("#swal2-title", element =>
                    /(?:auth\.|frontend\.|profile\.)/.test(element.textContent)
                  ),
                  false
                );
                await page.screenshot({ path: path.join(shotDirectory, lang + "-" + theme + "-" + width + ".png") });
                await click(page, ".swal2-cancel");
                await idle(page);
                assert.equal(count(mutationPath("telegram")), 0);
                await begin(fixture);
                await credentials(fixture);
                await linkedAnchor(page);
                await idle(page);
                assert.equal(count("/api/auth/reauthenticate"), 1);
                assert.equal(count(mutationPath("telegram")), 1);
                assert.equal(
                  await page.$eval(
                    "[data-telegram-link] a",
                    anchor => anchor.target === "_blank" && anchor.rel.includes("noopener")
                  ),
                  true
                );
                assert.equal(
                  await page.evaluate(
                    value =>
                      [...Object.values(localStorage), ...Object.values(sessionStorage)].some(item =>
                        item.includes(value)
                      ),
                    password
                  ),
                  false
                );
                await fixture.close();
              }
        }
      );

      await t.test(
        "all provider link/unlink controls use the real guard and return to the selected action",
        async () => {
          for (const provider of ["google", "facebook", "telegram"])
            for (const linked of [false, true]) {
              const fixture = await freshPage({
                linked: linked ? provider : undefined,
                expired: provider !== "telegram" || linked
              });
              const { page, count, destinations } = fixture;
              await begin(fixture, provider);
              if (provider !== "telegram" || linked) await credentials(fixture);
              if (linked) {
                await idle(page);
                if (provider === "telegram")
                  assert.equal((await services.telegramLogin.status(user._id)).linked, false);
                else assert.equal(await SocialIdentity.countDocuments({ user: user._id, provider }), 0);
              } else if (provider === "telegram") {
                await linkedAnchor(page);
                assert.equal(count("/api/auth/reauthenticate"), 0, "a recent session does not prompt again");
              } else {
                await page.waitForSelector("[data-provider-fixture]");
                assert.deepEqual(
                  destinations.map(item => item.origin),
                  [provider === "google" ? "https://accounts.google.com" : "https://www.facebook.com"]
                );
              }
              assert.equal(count(mutationPath(provider, linked), linked ? "DELETE" : "POST"), 1);
              await fixture.close();
            }
        }
      );

      await t.test("invalid credentials remain in the dialog; enabled 2FA is required before linking", async () => {
        const fixture = await freshPage({ account: twoFactor });
        const { page, count } = fixture;
        await begin(fixture);
        await page.waitForSelector("[data-recent-auth-code]", { visible: true });
        const rejected = page.waitForResponse(
          response => response.url().endsWith("/api/auth/reauthenticate") && response.status() === 400
        );
        await credentials(fixture, "incorrect-password", totp.totpAt(secret, Date.now()));
        await rejected;
        await page.waitForSelector(".swal2-validation-message", { visible: true });
        assert.equal(count(mutationPath("telegram")), 0);
        const badCode = page.waitForResponse(
          response => response.url().endsWith("/api/auth/reauthenticate") && response.status() === 400
        );
        await credentials(fixture, password, "ABCDEFABCDEF");
        await badCode;
        await page.waitForSelector(".swal2-validation-message", { visible: true });
        assert.equal(count(mutationPath("telegram")), 0);
        await credentials(fixture, password, totp.totpAt(secret, Date.now()));
        await linkedAnchor(page);
        assert.equal(count("/api/auth/reauthenticate"), 3);
        assert.equal(count(mutationPath("telegram")), 1);
        await fixture.close();
      });

      await t.test("double click, competing provider and Escape cannot duplicate the pending action", async () => {
        const fixture = await freshPage();
        const { page, count } = fixture;
        await page.evaluate(() => {
          document.querySelector('[data-account-provider="telegram"]').click();
          document.querySelector('[data-account-provider="telegram"]').click();
          document.querySelector('[data-account-provider="google"]').click();
        });
        await page.waitForSelector(".swal2-confirm", { visible: true });
        assert.equal(
          await page.$$eval("[data-account-provider]", buttons => buttons.every(button => button.disabled)),
          true
        );
        await click(page, ".swal2-confirm");
        await page.waitForSelector("[data-recent-auth-password]", { visible: true });
        await page.keyboard.press("Escape");
        await idle(page);
        assert.equal(count(mutationPath("telegram")), 0);
        assert.equal(count(mutationPath("google")), 0);
        assert.equal(count("/api/auth/reauthenticate"), 0);
        await fixture.close();
      });

      await t.test("expiry after the status read reauthenticates once, while other failures never replay", async () => {
        const fixture = await freshPage({ expired: false });
        const { page, count, session } = fixture;
        await page.exposeFunction("expireFixtureSession", () =>
          AuthSession.updateOne({ _id: session.sessionId }, { $set: { reauthenticatedAt: new Date(0) } }).then(
            () => undefined
          )
        );
        await page.evaluate(() => {
          const request = App.request;
          let expire = true;
          App.request = async (url, options) => {
            const response = await request(url, options);
            if (expire && url === "/api/auth/reauth-status") {
              expire = false;
              await window.expireFixtureSession();
            }
            return response;
          };
        });
        await begin(fixture);
        await credentials(fixture);
        await linkedAnchor(page);
        assert.equal(count(mutationPath("telegram")), 2, "only the rejected pre-mutation request is retried");
        assert.equal(count("/api/auth/reauthenticate"), 1);
        await fixture.close();

        for (const failure of ["forbidden", "lost-response", "reauth-loop"]) {
          const f = await freshPage({ expired: false });
          await f.page.evaluate(mode => {
            const request = App.request;
            window.fixtureMutationAttempts = 0;
            App.request = async (url, options) => {
              if (url !== "/api/auth/telegram/link") return request(url, options);
              window.fixtureMutationAttempts++;
              if (mode === "lost-response") await request(url, options);
              throw Object.assign(
                new Error("Fixture request failed"),
                mode === "lost-response"
                  ? {}
                  : {
                      status: 403,
                      data: { messageKey: mode === "forbidden" ? "errors.forbidden" : "auth.reauthentication_required" }
                    }
              );
            };
          }, failure);
          await begin(f);
          if (failure === "reauth-loop") await credentials(f);
          await idle(f.page);
          assert.equal(f.count("/api/auth/reauthenticate"), failure === "reauth-loop" ? 1 : 0);
          assert.equal(f.count(mutationPath("telegram")), failure === "lost-response" ? 1 : 0);
          assert.equal(await f.page.evaluate(() => window.fixtureMutationAttempts), failure === "reauth-loop" ? 2 : 1);
          assert.equal(await f.page.$("[data-recent-auth-password]"), null);
          await f.close();
        }
      });

      await t.test("navigation cancels active and queued confirmations without closing another dialog", async () => {
        for (const queued of [false, true]) {
          const fixture = await freshPage();
          const { page, count } = fixture;
          if (queued) {
            await page.evaluate(() => {
              App.alert("Existing fixture alert").then(() => {
                window.fixtureAlertFinished = true;
              });
            });
            await page.waitForFunction(() => Swal.getHtmlContainer()?.textContent === "Existing fixture alert");
            await page.$eval(providerButton("telegram"), button => button.click());
          } else await click(page, providerButton("telegram"));
          await page.waitForFunction(() => document.querySelector('[data-account-provider="telegram"]').disabled);
          if (!queued) await page.waitForSelector(".swal2-cancel", { visible: true });
          await page.evaluate(() => App.loadPage("/profile"));
          await page.waitForSelector("[data-account-login-methods]", { hidden: true });
          if (queued) {
            assert.equal(await page.evaluate(() => Swal.getHtmlContainer()?.textContent), "Existing fixture alert");
            await click(page, ".swal2-confirm");
            await page.waitForFunction(() => window.fixtureAlertFinished === true);
            await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));
          }
          await page.waitForFunction(() => !Swal.isVisible());
          assert.equal(count("/api/auth/reauth-status", "GET"), 0);
          assert.equal(count("/api/auth/reauthenticate"), 0);
          assert.equal(count(mutationPath("telegram")), 0);
          assert.equal(await page.evaluate(() => App.socket.listeners("auth:methods").length), 0);
          await fixture.close();
        }
      });

      await t.test(
        "Escape during credential verification cancels continuation without stranding the next dialog",
        async () => {
          const fixture = await freshPage();
          const { page, count, session } = fixture;
          await page.evaluate(() => {
            const request = App.request;
            let hold = true;
            App.request = async (url, options) => {
              const response = await request(url, options);
              if (url !== "/api/auth/reauthenticate" || !hold) return response;
              hold = false;
              return new Promise(resolve => {
                window.releaseCancelledCredential = () => resolve(response);
              });
            };
          });
          await begin(fixture);
          await credentials(fixture);
          await page.waitForFunction(() => typeof window.releaseCancelledCredential === "function");
          await page.keyboard.press("Escape");
          await idle(page);
          assert.equal(count(mutationPath("telegram")), 0);
          await AuthSession.updateOne({ _id: session.sessionId }, { $set: { reauthenticatedAt: new Date(0) } });
          await begin(fixture);
          await page.waitForSelector("[data-recent-auth-password]", { visible: true });
          await page.evaluate(async () => {
            window.releaseCancelledCredential();
            await new Promise(resolve => setTimeout(resolve, 50));
          });
          assert.equal(await page.$eval("[data-recent-auth-password]", input => input.value), "");
          assert.equal(count(mutationPath("telegram")), 0);
          await credentials(fixture);
          await linkedAnchor(page);
          assert.equal(count("/api/auth/reauthenticate"), 2);
          assert.equal(count(mutationPath("telegram")), 1);
          await fixture.close();
        }
      );

      await t.test(
        "leaving during status, credential verification or provider response prevents late continuation",
        async () => {
          for (const stage of ["status", "credentials", "provider"]) {
            const fixture = await freshPage({ expired: stage !== "provider" });
            const { page, count, destinations } = fixture;
            const heldPath =
              stage === "status"
                ? "/api/auth/reauth-status"
                : stage === "credentials"
                  ? "/api/auth/reauthenticate"
                  : mutationPath("google");
            await page.evaluate(target => {
              const request = App.request;
              App.request = async (url, options) => {
                const response = await request(url, options);
                if (url !== target) return response;
                return new Promise(resolve => {
                  window.releaseFixtureResponse = () => resolve(response);
                });
              };
            }, heldPath);
            await begin(fixture, "google");
            if (stage === "credentials") await credentials(fixture);
            await page.waitForFunction(() => typeof window.releaseFixtureResponse === "function");
            await page.evaluate(() => App.loadPage("/profile"));
            await page.waitForSelector("[data-account-login-methods]", { hidden: true });
            await page.evaluate(async () => {
              window.releaseFixtureResponse();
              await new Promise(resolve => setTimeout(resolve, 50));
            });
            assert.equal(await page.evaluate(() => location.pathname + location.search), "/profile");
            assert.equal(count(mutationPath("google")), stage === "provider" ? 1 : 0);
            assert.equal(destinations.length, 0);
            await page.waitForFunction(() => !Swal.isVisible());
            assert.equal(await page.evaluate(() => Swal.isVisible()), false, stage + " dialog closes after navigation");
            assert.equal(await page.evaluate(() => App.socket.listeners("auth:methods").length), 0);
            await fixture.close();
          }
        }
      );

      await t.test(
        "unsafe provider destinations are rejected before navigation or clickable link rendering",
        async () => {
          for (const [provider, url] of [
            ["telegram", "javascript:window.profileUnsafe=true"],
            ["google", "https://accounts.google.com.evil.invalid/authorize"]
          ]) {
            const fixture = await freshPage({ expired: false });
            await fixture.page.evaluate(
              ({ provider, url }) => {
                const request = App.request;
                App.request = async (target, options) => {
                  const response = await request(target, options);
                  return target ===
                    (provider === "telegram" ? "/api/auth/telegram/link" : "/api/auth/social/" + provider + "/link")
                    ? { ...response, data: { ...response.data, url } }
                    : response;
                };
              },
              { provider, url }
            );
            await begin(fixture, provider);
            await idle(fixture.page);
            assert.equal(await fixture.page.evaluate(() => Boolean(window.profileUnsafe)), false);
            assert.equal(await fixture.page.$("[data-telegram-link] a"), null);
            assert.equal(new URL(fixture.page.url()).origin, base);
            assert.equal(fixture.destinations.length, 0);
            await fixture.close();
          }
        }
      );

      await t.test(
        "passwordless accounts choose login explicitly; shared no-argument helper still verifies",
        async () => {
          const fixture = await freshPage({ account: passwordless });
          const { page, count } = fixture;
          await begin(fixture);
          await page.waitForSelector("[data-recent-auth-login]", { visible: true });
          assert.equal(await page.$("[data-recent-auth-password]"), null);
          assert.equal(count("/api/auth/logout"), 0);
          await click(page, ".swal2-cancel");
          await idle(page);
          assert.equal(count("/api/auth/logout"), 0);
          assert.equal(count(mutationPath("telegram")), 0);
          await begin(fixture);
          await click(page, "[data-recent-auth-login]");
          await page.waitForFunction(() => location.pathname === "/auth/login");
          assert.equal(count("/api/auth/logout"), 1);
          assert.equal(count(mutationPath("telegram")), 0);
          assert.equal(new URL(page.url()).searchParams.get("redirect"), "/profile?tab=security");
          await fixture.close();

          const shared = await freshPage();
          await shared.page.evaluate(() => {
            App.ensureRecentAuth().then(value => {
              window.fixtureVerified = value;
            });
          });
          await credentials(shared);
          await shared.page.waitForFunction(() => window.fixtureVerified === true);
          assert.equal(shared.count("/api/auth/reauthenticate"), 1);
          assert.equal(shared.count(mutationPath("telegram")), 0);
          await shared.page.evaluate(() => {
            const request = App.request;
            App.request = async (url, options) => {
              const response = await request(url, options);
              if (url !== "/api/auth/reauth-status") return response;
              return new Promise(resolve => {
                window.releaseSharedStatus = () => resolve(response);
              });
            };
            Promise.all([App.ensureRecentAuth(), App.ensureRecentAuth({ force: true })]).then(results => {
              window.fixtureSharedResults = results;
            });
          });
          await shared.page.waitForFunction(() => typeof window.releaseSharedStatus === "function");
          await shared.page.evaluate(() => window.releaseSharedStatus());
          await shared.page.waitForSelector("[data-recent-auth-password]", { visible: true });
          await click(shared.page, ".swal2-cancel");
          await shared.page.waitForFunction(() => Array.isArray(window.fixtureSharedResults));
          assert.deepEqual(await shared.page.evaluate(() => window.fixtureSharedResults), [false, false]);
          assert.equal(
            shared.count("/api/auth/reauth-status", "GET"),
            2,
            "a force request shares and upgrades the pending status check"
          );
          assert.equal(shared.count("/api/auth/reauthenticate"), 1);
          await shared.close();
        }
      );
      assert.deepEqual(errors, []);
    } finally {
      for (const page of pages)
        if (!page.isClosed()) await page.screenshot({ path: path.join(shotDirectory, "failure.png") }).catch(() => {});
      await browser?.close();
      global.fetch = originalFetch;
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
      if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      rateLimit.reset();
    }
  }
);
