"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core"),
  fs = require("node:fs/promises");
const createApp = require("../../app"),
  services = require("../../services"),
  layout = require("../../services/siteLayout");
const { sessionCookies } = require("../helpers/core-client");
const uri = process.env.STUDIO_BROWSER_MONGO_URI;

const previewSelector = "[data-studio-primary-preview]";
async function loadedPreview(page, response, sandbox) {
  assert.equal(response.status(), 200);
  const url = response.url();
  // A successful response can arrive before Chromium commits the iframe in its new sandbox.
  await page.waitForFunction(
    (selector, url, sandbox) => {
      const frame = document.querySelector(selector);
      return frame?.src === url && frame.getAttribute("sandbox") === sandbox && !frame.hasAttribute("aria-busy");
    },
    {},
    previewSelector,
    url,
    sandbox
  );
  return page.waitForFrame(frame => frame.url() === url);
}

async function checkHomeFrame(browser, cookies, base, admin, livePage) {
  require("../../middleware/rateLimit").reset();
  const fixture = await layout.get();
  const draft = layout.defaults();
  Object.assign(draft.design, { bodyClass: "studio-lab-example", width: "950px", primary: "#1478bd" });
  for (const key of ["header", "footer", "homepage"]) {
    draft[key] = { enabled: true, mode: "full", html: '<div id="proof-' + key + '">' + key + "</div>" };
  }
  draft.css = "#proof-homepage {height:52px;background-color:rgb(21, 54, 72)}";
  draft.js = "document.body.dataset.studioLiveScript='yes'";
  const editor = await browser.createBrowserContext();
  try {
    await editor.setCookie(...cookies);
    const page = await editor.newPage();
    await page.goto(base + "/admin?tab=layout", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-studio-professional]");
    draft.pages = [
      {
        enabled: true,
        mode: "full",
        slug: "walk",
        title: "City walk",
        description: "Discover the city",
        visibility: "public",
        html: '<article id="walk"><h1>{{pageTitle}}</h1><a href="{{accountUrl}}">Account</a></article>'
      }
    ];
    const preview = await page.evaluate(async draft => {
      const result = await App.request("/api/admin/layout/preview", {
        method: "POST",
        body: { draft, slot: "all", renderMode: "metronic", theme: "light" }
      });
      return result.data.url;
    }, draft);
    const response = await page.goto(base + preview, { waitUntil: "load" });
    assert.equal(response.status(), 200);
    assert.match(response.headers()["content-security-policy"], /form-action 'none'/);
    assert.match(response.headers()["content-security-policy"], /script-src 'none'/);
    assert.equal(await page.evaluate(() => document.body.inert), true);
    assert.equal(await page.evaluate(() => document.body.dataset.studioLiveScript), undefined);
    assert.equal(await page.$('script[src],meta[name=csrf-token],link[href*="/custom/custom.css"]'), null);
    assert.deepEqual((await layout.get()).published, fixture.published);
    const saved = await layout.mutate({ revision: fixture.revision, draft }, admin._id, "save");
    await layout.mutate({ revision: saved.revision, note: "Studio lab home frame comparison" }, admin._id, "publish");
    await livePage.goto(base + "/", { waitUntil: "load" });
    await livePage.waitForFunction(() => document.body.dataset.studioLiveScript === "yes");
    const measure = async () => {
      await document.fonts.ready;
      const main = document.querySelector("#kt_app_content_container [data-custom-homepage] #proof-homepage");
      return {
        custom: document.body.classList.contains("studio-lab-example"),
        header: !!document.querySelector("#kt_app_header #proof-header"),
        footer: !!document.querySelector("footer.app-footer #proof-footer"),
        toolbar: !!document.querySelector("#kt_app_header .app-navbar"),
        homeSheet: !!document.querySelector('[data-page-style="portfolio-home"]').sheet,
        mobileSheet: !!document.querySelector('[data-app-core-style="mobile-shell"]').sheet,
        color: getComputedStyle(main).backgroundColor,
        primary: getComputedStyle(document.documentElement).getPropertyValue("--bs-primary").trim(),
        height: main.offsetHeight,
        width: main.offsetWidth
      };
    };
    for (const width of [390, 1280]) {
      for (const tab of [page, livePage]) await tab.setViewport({ width, height: 840 });
      const previewData = await page.evaluate(measure);
      const liveData = await livePage.evaluate(measure);
      assert.ok(previewData.width > 0);
      assert.deepEqual(previewData, {
        custom: true,
        header: true,
        footer: true,
        toolbar: true,
        homeSheet: true,
        mobileSheet: true,
        color: "rgb(21, 54, 72)",
        primary: "#1478bd",
        height: 52,
        width: previewData.width
      });
      assert.deepEqual(previewData, liveData);
    }
    await page.goto(base + "/admin?tab=layout", { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-studio-page] option[value="walk"]');
    await page.select("[data-studio-page]", "walk");
    const custom = page.waitForResponse(r => r.url().includes("/preview-document/") && r.request().method() === "GET");
    await page.$eval("[data-studio-simulate]", el => el.click());
    const frame = await loadedPreview(page, await custom, "allow-same-origin");
    await livePage.goto(base + "/p/walk", { waitUntil: "load" });
    const summary = () => ({
      title: document.querySelector("#kt_app_content_container #walk h1").textContent,
      account: document.querySelector("#walk a").getAttribute("href"),
      description: document.querySelector('meta[name="description"]').content
    });
    assert.deepEqual(await frame.evaluate(summary), {
      title: "City walk",
      account: "/auth/login",
      description: "Discover the city"
    });
    assert.deepEqual(await frame.evaluate(summary), await livePage.evaluate(summary));
  } finally {
    await editor.close();
  }
}

async function checkStudioContrast(page, theme) {
  await page.waitForFunction(() => Boolean(document.querySelector("link[data-studio-pro-css]")?.sheet));
  const values = await page.$eval("[data-appearance-studio]", host => {
    const measure = (node, parent = node, pseudo = null) => {
      const style = getComputedStyle(node, pseudo);
      const luminance = rgb =>
        rgb
          .match(/\d+/g)
          .slice(0, 3)
          .reduce((sum, value, i) => {
            const v = Number(value) / 255;
            return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
          }, 0);
      const bg = getComputedStyle(parent).backgroundColor;
      const a = luminance(style.color),
        b = luminance(bg);
      return {
        color: style.color,
        bg,
        opacity: style.opacity,
        ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      };
    };
    const summary = host.querySelector("[data-studio-summary]");
    const width = host.querySelector('input[placeholder="px"]');
    const disabled = summary.querySelector("button").cloneNode(true);
    const status = summary.querySelector("[data-studio-save-state]").cloneNode(true);
    disabled.disabled = true;
    summary.append(disabled, status);
    try {
      const result = {
        caption: measure(summary.querySelector("p"), summary),
        placeholder: measure(width, width, "::placeholder"),
        disabled: measure(disabled)
      };
      for (const key of ["saved", "unsaved", "conflict"]) {
        status.dataset.studioSaveState = key;
        result[key] = measure(status);
      }
      return result;
    } finally {
      disabled.remove();
      status.remove();
    }
  });
  if (theme === "light") assert.equal(values.caption.color, "rgb(83, 98, 118)");
  for (const [key, item] of Object.entries(values)) {
    assert.equal(item.opacity, "1", key);
    assert.doesNotMatch(item.bg, /rgba/);
    assert.ok(item.ratio >= 4.5, theme + " " + key + " " + JSON.stringify(item));
  }
}

async function checkThemeCascade(page) {
  const draft = layout.defaults();
  draft.design.tokens = {
    light: { primary: "#134ca0", spacing: "13px", shadow: "soft", border: "#457aa1", radius: "9px", width: "745px" },
    dark: { primary: "#def", spacing: "17px" },
    system: { spacing: "21px" }
  };
  draft.css = ".card .card-body { padding-right: 7px; }";
  await page.setContent(
    '<html data-bs-theme="light"><body><div class="app-container"><div class="card card-bordered"><div class="card-body"><button class="btn btn-primary">Theme</button></div></div></div></body></html>'
  );
  await page.addStyleTag({ path: "public/css/style.bundle.css" });
  await page.addStyleTag({ content: "*{transition:none!important}" + require("../../services/appearance").css(draft) });
  const values = await page.evaluate(() => {
    const root = document.documentElement;
    const css = selector => getComputedStyle(document.querySelector(selector));
    const body = css(".card-body"),
      card = css(".card"),
      button = css(".btn");
    const first = [
      body.paddingLeft,
      body.paddingRight,
      card.borderTopColor,
      card.borderTopLeftRadius,
      card.boxShadow !== "none",
      css(".app-container").maxWidth,
      button.backgroundColor
    ];
    root.dataset.bsThemeMode = "system";
    const system = body.paddingLeft;
    root.dataset.bsTheme = "dark";
    const dark = [body.paddingLeft, button.backgroundColor];
    root.dataset.bsThemeMode = "dark";
    return { first, system, dark, explicit: body.paddingLeft };
  });
  assert.deepEqual(values, {
    first: ["13px", "7px", "rgb(69, 122, 161)", "9px", true, "745px", "rgb(19, 76, 160)"],
    system: "21px",
    dark: ["21px", "rgb(221, 238, 255)"],
    explicit: "17px"
  });
}

async function checkWorkspace(page, width) {
  const toolbar = "[data-studio-bar]";
  await page.waitForFunction(() => {
    const bar = document.querySelector("[data-studio-bar]");
    return bar && getComputedStyle(bar).position === "sticky";
  });
  assert.equal(await page.$$eval("[data-studio-devices]", nodes => nodes.length), 1);
  assert.equal(await page.$$eval("[data-studio-devices] [data-studio-action^=device_]", nodes => nodes.length), 5);
  assert.equal(await page.$$eval(toolbar + " [data-studio-command]", nodes => nodes.length), 3);
  if (width >= 1200) {
    const fraction = await page.$eval(".studio-center", el => el.offsetWidth / el.parentElement.offsetWidth);
    assert.ok(fraction > 0.65, "the editor gets most of the initial workspace");
  }
  const focus = "[data-studio-expand]";
  await page.focus(focus);
  await page.keyboard.press("Enter");
  assert.equal(await page.$eval(focus, el => el.getAttribute("aria-pressed")), "true");
  await page.keyboard.press("Escape");
  assert.equal(await page.$eval(focus, el => el.getAttribute("aria-pressed")), "false");
  for (const side of ["start", "end"]) {
    const toggle = "[data-studio-open=" + side + "]";
    const panel = "[data-studio-panel=" + side + "]";
    if (width >= 1200) {
      const expanded = side === "start";
      assert.equal(await page.$eval(toggle, el => el.getAttribute("aria-expanded")), String(expanded));
      assert.equal(await page.$eval(panel, el => el.hidden), !expanded);
      await page.$eval(toggle, el => el.click());
      assert.equal(await page.$eval(panel, el => el.hidden), expanded);
      if (expanded)
        assert.equal(await page.$eval(".studio-center", el => el.offsetWidth === el.parentElement.offsetWidth), true);
      await page.$eval(toggle, el => el.click());
      assert.equal(await page.$eval(toggle, el => el.getAttribute("aria-expanded")), String(expanded));
      assert.equal(await page.$eval(panel, el => el.inert || el.classList.contains("drawer")), false);
      continue;
    }
    await page.focus(toggle);
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      selector => {
        const el = document.querySelector(selector);
        return el.classList.contains("drawer-on") && !el.inert && el.contains(document.activeElement);
      },
      {},
      panel
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(selector => document.activeElement === document.querySelector(selector), {}, toggle);
    assert.equal(await page.$eval(panel, el => el.inert), true);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  const state = "[data-studio-save-state]";
  const before = await page.$eval(state, el => el.dataset.studioSaveState);
  await page.$eval("[data-studio-devices] input", el => {
    el.value = "375";
    el.dispatchEvent(new Event("input"));
  });
  assert.equal(await page.$eval(previewSelector, el => el.style.width), "375px");
  assert.equal(await page.$eval(state, el => el.dataset.studioSaveState), before);
  await page.$eval('[data-studio-action="device_fit"]', el => el.click());
}

async function checkNavigation(page) {
  const search = "[data-studio-search]";
  await page.focus("[data-studio-mode=code]");
  await page.keyboard.press("End");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.studioMode), "canvas");
  assert.equal(await page.$eval("[data-studio-mode=code]", tab => tab.getAttribute("aria-selected")), "true");
  await page.click("[data-studio-open=start]");
  await page.waitForSelector("[data-studio-panel=start].drawer-on");
  await page.focus(search);
  await page.keyboard.type("unknown-section");
  assert.equal(await page.$$eval("[data-studio-slot]:not([hidden])", nodes => nodes.length), 0);
  await page.keyboard.press("Escape");
  assert.equal(await page.$eval(search, el => el.value), "");
  assert.equal(await page.$eval(search, el => document.activeElement === el), true);
  await page.keyboard.type("trang chu");
  assert.equal(await page.$eval("#studio-tab-homepage", el => el.hidden), false);
  await page.keyboard.press("Escape");
  await page.keyboard.type("CSS");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => document.activeElement.id), "studio-tab-css");
  await page.keyboard.press("Enter");
  await page.waitForSelector('#studio-tab-css[aria-selected="true"]');
  await page.waitForFunction(() => document.querySelector("[data-studio-panel=start]").inert);
  await page.evaluate(() => {
    window.studioNavigationProof = true;
  });
  for (let i = 0; i < 2; i++) {
    // The public homepage uses another CSP shell and requires a new document.
    await page.evaluate(() => App.navigate("/admin?tab=users"));
    await page.waitForSelector("[data-admin-users-body]");
    await page.waitForFunction(() => !document.querySelector("[data-appearance-studio]"));
    await page.evaluate(() => App.navigate("/admin?tab=layout&editor=css"));
    await page.waitForSelector("[data-studio-bar]");
    assert.equal(await page.$eval("#studio-tab-css", el => el.getAttribute("aria-selected")), "true");
  }
  assert.equal(await page.evaluate(() => window.studioNavigationProof), true);
  let requests = 0;
  const count = request => {
    if (request.method() === "POST" && request.url().endsWith("/layout/preview")) requests++;
  };
  page.on("request", count);
  const response = page.waitForResponse(r => r.url().endsWith("/layout/preview"));
  await page.focus("[data-studio-source]");
  await page.keyboard.down("Control");
  await page.keyboard.press("Enter");
  await page.keyboard.up("Control");
  assert.equal((await response).status(), 200);
  await page.waitForFunction(() => !document.querySelector("[data-appearance-studio]").inert);
  page.off("request", count);
  assert.equal(requests, 1);
  await page.waitForSelector("[data-studio-back]", { visible: true });
  await page.$eval("[data-studio-back]", el => el.click());
  assert.equal(
    await page.evaluate(() => document.activeElement.matches("[data-studio-mode], [data-studio-command=preview]")),
    true
  );
  await page.$eval("#studio-tab-homepage", tab => tab.click());
  await page.waitForSelector('#studio-tab-homepage[aria-selected="true"]');
  assert.equal(await page.$eval(".studio-live-preview", panel => panel.hidden), true);
  assert.equal(await page.$eval(previewSelector, frame => frame.hasAttribute("src")), false);
  await page.evaluate(() => App.navigate("/admin?tab=layout&studioLayout=classic"));
  await page.waitForSelector("[data-studio-professional]");
  assert.equal(await page.$("[data-studio-bar]"), null);
  assert.ok(await page.$("#studio-tab-homepage"));
}

async function checkDesign(page) {
  await page.$eval("#studio-tab-design", el => el.click());
  await page.waitForSelector("[data-studio-design]");
  const results = await page.$eval("[data-studio-design]", async form => {
    const edit = (el, value) => {
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const color = form.elements.namedItem("primary"),
      picker = form.querySelector('[data-studio-color="primary"]'),
      width = form.elements.namedItem("width");
    edit(color, "#1234");
    const short = picker.value;
    edit(picker, "#abcdef");
    const alpha = color.value;
    edit(width, "2vh");
    const invalid = await App.forms.validate(form);
    const flagged = width.getAttribute("aria-invalid") === "true" && !!form.querySelector(".invalid-feedback");
    edit(width, "12.5rem");
    const valid = await App.forms.validate(form);
    return { short, alpha, invalid, flagged, valid };
  });
  assert.deepEqual(results, { short: "#112233", alpha: "#abcdef44", invalid: false, flagged: true, valid: true });
  await page.$eval('[data-studio-clear-color="primary"]', el => el.click());
  await page.waitForFunction(() => !document.querySelector("[data-appearance-studio]").inert);
  assert.equal(await page.$eval('[data-studio-design] [name="primary"]', el => el.value), "");
  const result = await page.$eval("[data-theme-designer]", host => {
    const choose = mode => host.querySelector("[data-theme-mode=" + mode + "]").click();
    const field = key => host.querySelector("[data-theme-field=" + key + "]");
    const set = (key, value) => {
      const control = field(key);
      control.value = value;
      control.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const reset = key => host.querySelector("[data-theme-reset=" + key + "]").click();
    const before = localStorage.getItem("data-bs-theme");
    choose("dark");
    host.querySelector("[data-theme-preset]").click();
    const primary = field("primary").value;
    const sample = host.querySelector("[data-theme-sample]");
    const hasControls =
      !!sample.querySelector("button") && !!sample.querySelector("input") && !!sample.querySelector("table");
    set("color", field("background").value);
    const warning = !host.querySelector("[data-theme-contrast]").hidden;
    reset("color");
    const cleared = field("color").value;
    choose("system");
    set("spacing", "2rem");
    choose("light");
    set("primary", "#113355");
    choose("dark");
    const other = field("primary").value;
    host.querySelector("[data-theme-clear]").click();
    const dark = field("primary").value;
    choose("light");
    const light = field("primary").value;
    reset("primary");
    choose("system");
    const spacing = field("spacing").value;
    reset("spacing");
    return {
      hasControls,
      warning,
      primary,
      other,
      cleared,
      dark,
      light,
      spacing,
      untouched: before === localStorage.getItem("data-bs-theme")
    };
  });
  assert.ok(result.hasControls && result.warning && result.untouched);
  assert.ok(result.primary && result.other === result.primary);
  assert.equal(result.cleared, "");
  assert.equal(result.dark, "");
  assert.equal(result.light, "#113355");
  assert.equal(result.spacing, "2rem");
  await page.$eval("#studio-tab-homepage", el => el.click());
  await page.waitForSelector("[data-studio-source]");
}

async function checkSimulation(page, lang, theme) {
  const before = () =>
    page.evaluate(() => ({
      lang: document.documentElement.lang,
      theme: document.documentElement.dataset.bsTheme,
      storedTheme: localStorage.getItem("data-bs-theme"),
      source: document.querySelector("[data-studio-source]").value,
      save: document.querySelector("[data-studio-save-state]").textContent,
      preference: document.cookie.split("; ").find(s => s.startsWith("lang="))
    }));
  const initial = await before();
  const other = lang === "vi" ? "en" : "vi";
  await page.select("[data-studio-viewer]", "member");
  await page.select("[data-studio-language]", other);
  const scheme = theme === "dark" ? "light" : "dark";
  const setScheme = async value => {
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
    await page.waitForFunction(scheme => matchMedia("(prefers-color-scheme: " + scheme + ")").matches, {}, value);
  };
  await setScheme(scheme);
  await page.select("[data-studio-theme]", "system");
  const response = page.waitForResponse(r => r.url().includes("/preview-document/") && r.request().method() === "GET");
  await page.$eval("[data-studio-simulate]", el => el.click());
  const frame = await loadedPreview(page, await response, "allow-same-origin");
  assert.equal(await frame.evaluate(() => document.documentElement.lang), other);
  assert.equal(await frame.evaluate(() => document.body.dataset.appAuthenticated), "true");
  // Poll from the owner document. The passive frame has no scripts and
  // Chromium can suspend its animation frames when it is below the fold.
  const expectScheme = async expected => {
    await page.waitForFunction(
      (selector, url, expected) => {
        const current = document.querySelector(selector);
        return (
          current?.src === url &&
          current.dataset.studioStale === "false" &&
          current.contentDocument?.documentElement.dataset.bsTheme === expected
        );
      },
      { polling: 100 },
      previewSelector,
      frame.url(),
      expected
    );
    assert.equal(await frame.evaluate(() => document.documentElement.dataset.bsTheme), expected);
    assert.equal(await frame.evaluate(() => document.documentElement.dataset.bsThemeMode), "system");
    assert.deepEqual(await before(), initial);
  };
  await expectScheme(scheme);
  await setScheme(theme);
  await expectScheme(theme);
  await page.emulateMediaFeatures([]);
  assert.deepEqual(await before(), initial);
  await page.select("[data-studio-viewer]", "guest");
  assert.equal(await page.$eval(previewSelector, el => el.dataset.studioStale), "true");
  await page.select("[data-studio-language]", lang);
  await page.select("[data-studio-theme]", "light");
}

async function checkPreviewRefresh(page) {
  const response = page.waitForResponse(r => r.url().includes("/preview-document/") && r.request().method() === "GET");
  await page.evaluate(() => {
    const host = document.querySelector("[data-appearance-studio]");
    for (const [control, value] of [
      ["theme", "dark"],
      ["zoom", "75"]
    ]) {
      const el = host.querySelector("[data-studio-" + control + "]");
      el.value = value;
      el.dispatchEvent(new Event("change"));
    }
    const label = App.t("frontend.layout_editor.preview_entire_page");
    [...host.querySelectorAll("button,a")].find(el => el.textContent.trim() === label).click();
  });
  const preview = await loadedPreview(page, await response, "allow-same-origin");
  assert.equal(await preview.evaluate(() => document.documentElement.dataset.bsTheme), "dark");
  assert.ok(await preview.$("body[data-studio-full-preview] #kt_app_content_container [data-custom-homepage]"));
  assert.equal(await preview.evaluate(() => window.__studioUnsafe), undefined);
  assert.equal(await page.$eval(previewSelector, frame => Number(frame.style.zoom)), 0.75);
  await page.waitForFunction(() => !document.querySelector("[data-appearance-studio]").inert);
  const original = await page.$eval("[data-studio-source]", source => {
    const value = source.value;
    source.value += '<h2 id="audit-current"></h2>';
    source.dispatchEvent(new Event("input", { bubbles: true }));
    return value;
  });
  assert.equal(await page.$eval(previewSelector, frame => frame.dataset.studioStale), "true");
  await page.$eval('[data-studio-action="audit"]', el => el.click());
  await page.waitForSelector('[data-studio-audit] [data-studio-action="issue_empty_heading"]');
  assert.equal(
    await page.$eval(previewSelector, frame => !!frame.contentDocument.getElementById("audit-current")),
    true
  );
  await page.$eval(
    "[data-studio-source]",
    (el, value) => {
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    },
    original
  );
  assert.equal(await page.$("[data-studio-audit]"), null);
  for (const [key, id] of [
    ["ArrowRight", "header"],
    ["ArrowLeft", "homepage"],
    ["End", "errorPages"],
    ["Home", "homepage"]
  ]) {
    await page.focus('[data-appearance-studio] nav[role="tablist"] [aria-selected="true"]');
    await page.keyboard.press(key);
    await page.waitForFunction(
      name => document.getElementById("studio-tab-" + name)?.getAttribute("aria-selected") === "true",
      {},
      id
    );
  }
}

async function checkRepeatedSaves(browser, cookies, base, admin) {
  const initial = await layout.get(),
    draft = structuredClone(initial.draft);
  draft.pages = [
    {
      slug: "demo",
      title: "Demo",
      description: "",
      visibility: "public",
      enabled: true,
      mode: "safe",
      html: "<p>Demo</p>"
    }
  ];
  draft.navigation = [
    { label: "First", href: "/", newTab: false },
    { label: "Second", href: "/second", newTab: false }
  ];
  await layout.mutate({ revision: initial.revision, draft }, admin._id, "save");
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    await context.setCookie(...cookies);
    await page.goto(base + "/admin?tab=layout&editor=page:demo", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#studio-main-panel [data-studio-source]");
    await page.$eval("[data-studio-search]", el => {
      el.value = "/p/demo";
      el.dispatchEvent(new Event("input"));
    });
    assert.deepEqual(
      await page.$$eval("[data-studio-slot]:not([hidden])", tabs => tabs.map(tab => tab.dataset.studioSlot)),
      ["page:demo"]
    );
    await page.$eval("[data-studio-search]", el => {
      el.value = "";
      el.dispatchEvent(new Event("input"));
    });
    const save = async () => {
      const response = page.waitForResponse(r => r.url().endsWith("/layout/save") && r.request().method() === "POST");
      await page.keyboard.down("Control");
      await page.keyboard.press("s");
      await page.keyboard.up("Control");
      const saved = await response;
      assert.equal(saved.status(), 200);
      await page.waitForFunction(() => !document.querySelector("[data-appearance-studio]").inert);
      const latest = await layout.get();
      assert.deepEqual(latest.published, initial.published);
      return { sent: JSON.parse(saved.request().postData()).draft, stored: latest.draft };
    };
    for (const value of ["A", "B", "C"]) {
      await page.$eval(
        "#studio-main-panel",
        (panel, text) => {
          const [enabled, full, title, description, members] = panel.querySelectorAll("input");
          for (const toggle of [enabled, full, members]) toggle.click();
          for (const control of [title, description]) {
            control.value = text;
            control.dispatchEvent(new Event("input", { bubbles: true }));
          }
        },
        value
      );
      const { sent, stored } = await save();
      const expected = {
        ...draft.pages[0],
        title: value,
        description: value,
        enabled: value === "B",
        mode: value === "B" ? "safe" : "full",
        visibility: value === "B" ? "public" : "authenticated"
      };
      assert.deepEqual(sent.pages[0], expected);
      assert.deepEqual(stored.pages[0], expected);
      assert.equal(
        await page.$$eval(
          ".app-toast .toast-body",
          messages => messages.filter(el => el.textContent === App.t("frontend.layout_editor.draft_saved_2")).length
        ),
        1,
        "repeated saves keep one confirmation"
      );
    }
    assert.equal(await page.evaluate(() => typeof window.renderStudioPages), "undefined");
    await page.$eval("#studio-tab-navigation", tab => tab.click());
    await page.waitForSelector("#studio-main-panel input");
    assert.equal(await page.evaluate(() => typeof window.renderStudioPages), "function");
    for (const value of ["A", "B", "C"]) {
      await page.$eval(
        "#studio-main-panel",
        (panel, text) => {
          const [label, href, newTab] = panel.querySelectorAll("input");
          label.value = text;
          href.value = "/" + text;
          for (const control of [label, href]) control.dispatchEvent(new Event("input", { bubbles: true }));
          newTab.click();
        },
        value
      );
      const { sent, stored } = await save();
      const expected = { label: value, href: "/" + value, newTab: value !== "B" };
      assert.deepEqual(sent.navigation[0], expected);
      assert.deepEqual(stored.navigation[0], expected);
    }
    await page.$eval("#studio-main-panel", panel =>
      [...panel.querySelectorAll(".dropdown-item")]
        .find(el => el.textContent === App.t("frontend.layout_editor.move_down"))
        .click()
    );
    assert.deepEqual(
      (await save()).stored.navigation.map(item => item.label),
      ["Second", "C"]
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#studio-main-panel input");
    assert.equal(await page.$$eval("#studio-main-panel input", fields => fields[3].value), "C");
    await page.$eval("#studio-tab-pages", tab => tab.click());
    await page.waitForSelector("#studio-main-panel .dropdown-item");
    await save();
    await page.$eval("#studio-main-panel", panel =>
      [...panel.querySelectorAll(".dropdown-item")]
        .find(el => el.textContent === App.t("frontend.layout_editor.remove_from_draft"))
        .click()
    );
    await page.locator(".swal2-confirm").click();
    await page.waitForSelector(".swal2-popup", { hidden: true });
    await page.waitForFunction(() => !document.querySelector("[data-appearance-studio]").inert);
    assert.deepEqual((await save()).stored.pages, []);
  } finally {
    await context.close();
  }
}

test(
  "Studio CKEditor, canvas, undo and publication boundaries across locale/theme/viewport matrix",
  { skip: !uri, timeout: 480000 },
  async () => {
    assert.equal(uri, "mongodb://127.0.0.1:27017/app_ci_studio_professional_browser_20261101");
    await mongoose.connect(uri);
    await mongoose.connection.dropDatabase();
    let server, browser, lastPage;
    const errors = [],
      receipts = [];
    try {
      await services.config.setMany([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "app_name", value: "Studio fixture", type: "string" }
      ]);
      const admin = await require("../../models/User").create({
        name: "Studio Browser",
        username: "studio_professional_browser",
        email: "studio-browser@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await services.config.set("site_url", base, "string", "", true);
      services.realtime.init(server);
      const token = (await services.auth.createSession(admin, { get: () => "Studio browser", ip: "127.0.0.1" })).token,
        cookies = await sessionCookies(base, token);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]
      });
      const navigation = await browser.createBrowserContext();
      try {
        await navigation.setCookie(...cookies, { name: "lang", value: "vi", url: base });
        const probe = await navigation.newPage();
        await checkThemeCascade(probe);
        await probe.goto(base + "/admin?tab=layout", { waitUntil: "domcontentloaded" });
        await probe.waitForSelector("[data-studio-bar]");
        await checkNavigation(probe);
      } finally {
        await navigation.close();
      }
      await checkRepeatedSaves(browser, cookies, base, admin);
      // A successful HTTP response precedes the editor unlocking its controls.
      const waitForEditor = page =>
        page.waitForFunction(() => document.querySelector("[data-appearance-studio]")?.inert === false);
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 768, 1280]) {
            require("../../middleware/rateLimit").reset();
            const state = await layout.get(),
              draft = structuredClone(state.draft);
            draft.homepage = {
              enabled: true,
              mode: "full",
              html: '<section id="hero"><h1>{{siteName}}</h1><p>Draft content</p><script>window.__studioUnsafe = true</script></section>'
            };
            await layout.mutate({ revision: state.revision, draft }, admin._id, "save");
            const context = await browser.createBrowserContext(),
              page = await context.newPage();
            lastPage = page;
            await context.setCookie(...cookies, { name: "lang", value: lang, url: base });
            if (width === 768)
              await page.evaluateOnNewDocument(value => {
                if (window === window.top && location.pathname === "/admin")
                  localStorage.setItem("data-bs-theme", value);
              }, theme);
            await page.setViewport({ width, height: 900 });
            page.on("pageerror", error => errors.push({ lang, theme, width, message: error.message }));
            await page.goto(base + "/admin?tab=layout&lang=" + lang, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-studio-professional]", { timeout: 30000 });
            await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
            await checkWorkspace(page, width);
            await checkStudioContrast(page, theme);
            if (width === 768) await checkSimulation(page, lang, theme);
            assert.equal(await page.$eval('[data-studio-mode="rich"]', el => el.textContent), "CKEditor");
            assert.equal(await page.$$eval("[data-appearance-studio] .modal", elements => elements.length), 0);
            await page.$eval("[data-studio-source]", el => {
              el.value += "\n<p>Undo checkpoint</p>";
              el.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await page.waitForFunction(() => document.querySelector('[data-studio-action="undo"]')?.disabled === false);
            await page.$eval('[data-studio-action="undo"]', el => el.click());
            await page.waitForFunction(
              () => !document.querySelector("[data-studio-source]").value.includes("Undo checkpoint")
            );
            await page.$eval('[data-studio-action="redo"]', el => el.click());
            await page.waitForFunction(() =>
              document.querySelector("[data-studio-source]").value.includes("Undo checkpoint")
            );
            if (width === 1280 && theme === "light") await checkDesign(page);
            if (lang === "vi" && theme === "light" && width === 1280) await checkPreviewRefresh(page);
            await page.$eval('[data-studio-mode="rich"]', el => el.click());
            await page.waitForSelector(".ck-editor__editable", { timeout: 60000 });
            await page.waitForSelector('[data-studio-action="apply_rich"]', { timeout: 30000 });
            assert.equal(
              await page.evaluate(() => window.__studioUnsafe === true),
              false,
              "rich editor must not execute draft scripts"
            );
            await page.$eval(".ck-editor__editable", el => el.focus());
            await page.keyboard.down("Control");
            await page.keyboard.press("End");
            await page.keyboard.up("Control");
            await page.keyboard.type(" Edited rich content");
            await page.waitForFunction(() =>
              document.querySelector(".ck-editor__editable").textContent.includes("Edited rich content")
            );
            if (lang === "vi" && theme === "light" && width === 1280) {
              const original = await page.$eval("[data-studio-source]", el => el.value);
              await page.$eval('[data-studio-action="compare_published"]', el => el.click());
              assert.match(
                await page.$eval("[data-studio-comparison] .text-warning", el => el.textContent),
                /CKEditor/
              );
              await page.$eval('[data-studio-comparison] [data-studio-action="close"]', el => el.click());
              await page.$eval('[data-studio-action="library"]', el => el.click());
              await page.$eval('[data-studio-action="block_cta"]', el => el.click());
              await page.locator(".swal2-cancel").click();
              await page.waitForSelector(".swal2-popup", { hidden: true });
              assert.equal(await page.$eval("[data-studio-source]", el => el.value), original);
              assert.match(await page.$eval(".ck-editor__editable", el => el.textContent), /Edited rich content/);
            }
            await page.$eval('[data-studio-action="apply_rich"]', el => el.click());
            await page.waitForSelector(".swal2-confirm");
            await page.evaluate(async () => {
              await Promise.all(
                (window.Swal?.getPopup()?.getAnimations() || []).map(animation => animation.finished.catch(() => {}))
              );
            });
            await page.locator(".swal2-confirm").click();
            await page.waitForFunction(() =>
              document.querySelector("[data-studio-source]").value.includes("Edited rich content")
            );
            const source = await page.$eval("[data-studio-source]", el => el.value);
            assert.match(source, /\{\{siteName\}\}/);
            assert.doesNotMatch(source, /<script/i);
            assert.equal(
              (await layout.get()).draft.homepage.html.includes("Edited rich content"),
              false,
              "Apply does not publish or silently save"
            );
            await page.waitForFunction(() => !window.Swal?.isVisible());
            const saved = page.waitForResponse(
              response =>
                new URL(response.url()).pathname === "/api/admin/layout/save" && response.request().method() === "POST"
            );
            await page.keyboard.down("Control");
            await page.keyboard.press("s");
            await page.keyboard.up("Control");
            assert.equal((await saved).status(), 200);
            assert.equal((await layout.get()).published.homepage.enabled, false, "draft changes do not publish");
            await waitForEditor(page);
            await page.$eval('[data-studio-mode="canvas"]', el => el.click());
            await page.waitForFunction(() => {
              const frame = document.querySelector("[data-appearance-studio] iframe");
              return frame?.contentDocument?.querySelector("#appearance-preview-content")?.isContentEditable;
            });
            const literal = await page.$eval(
              "[data-appearance-studio] iframe",
              el => el.contentDocument.querySelector("h1").textContent
            );
            assert.match(
              literal,
              /\{\{siteName\}\}/,
              "visual editing preserves literal dynamic variables after rich typing"
            );
            assert.doesNotMatch(literal, /Studio fixture/, "editing must not save the resolved site name");
            await page.$eval("[data-appearance-studio] iframe", el => el.contentDocument.querySelector("p").click());
            await page.waitForFunction(
              () => document.querySelector('[data-studio-properties] input[data-studio-property="class"]') !== null
            );
            const canvasSave = page.waitForResponse(
              response =>
                new URL(response.url()).pathname === "/api/admin/layout/save" && response.request().method() === "POST"
            );
            await page.$eval("[data-appearance-studio] iframe", frame => {
              const root = frame.contentDocument.querySelector("#appearance-preview-content");
              root.querySelector("p").textContent += " Canvas keyboard edit";
              root.dispatchEvent(new Event("input", { bubbles: true }));
              frame.contentWindow.focus();
              root.focus();
            });
            await page.keyboard.down("Control");
            await page.keyboard.press("s");
            await page.keyboard.up("Control");
            assert.equal(
              (await canvasSave).status(),
              200,
              "the draft save shortcut also works inside the sandboxed Canvas"
            );
            assert.equal((await layout.get()).draft.homepage.html.includes("Canvas keyboard edit"), true);
            await waitForEditor(page);
            await page.$eval('[data-studio-mode="code"]', el => el.click());
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
            assert.equal(
              await page.$$eval("[data-appearance-studio] textarea[maxlength]", elements => elements.length),
              0,
              "Admin editors must not gain a size quota"
            );
            assert.equal(
              await page.evaluate(() =>
                document.querySelector("[data-appearance-studio]").textContent.includes("studio_pro.")
              ),
              false,
              "scoped translations must be present"
            );
            await page.$eval("#studio-tab-systemPages", el => el.click());
            await page.waitForSelector("[data-system-page-select]");
            assert.equal(
              await page.$eval("#studio-main-panel", el => el.textContent.includes("system_studio.")),
              false
            );
            await page.$eval('[data-system-field="title:vi"]', el => {
              el.value = "Auth Studio browser proof";
              el.dispatchEvent(new Event("input", { bubbles: true }));
            });
            if (width === 1280 && theme === "light") {
              await page.$eval('[data-studio-action="compare_published"]', el => el.click());
              const path = '[data-studio-diff="systemPages.login.title.vi"]';
              assert.equal(await page.$$eval(path + " pre", nodes => nodes.length), 0);
              await page.$eval(path + " summary", el => el.click());
              await page.waitForSelector(path + " pre");
              const details = await page.$eval(path, el => el.textContent);
              assert.match(details, /Auth Studio browser proof/);
              assert.doesNotMatch(details, /code_editor\.|studio_pro\.|system_studio\./);
              await page.$eval('[data-studio-comparison] [data-studio-action="close"]', el => el.click());
            }
            const authSave = page.waitForResponse(
              r => r.url().endsWith("/api/admin/layout/save") && r.request().method() === "POST"
            );
            await page.keyboard.down("Control");
            await page.keyboard.press("s");
            await page.keyboard.up("Control");
            assert.equal((await authSave).status(), 200);
            await waitForEditor(page);
            assert.equal((await layout.get()).draft.systemPages.login.title.vi, "Auth Studio browser proof");
            assert.notEqual((await layout.get()).published.systemPages.login.title.vi, "Auth Studio browser proof");
            assert.equal(await page.$$eval("[data-system-code]", nodes => nodes.length), 3);
            await page.evaluate(() => {
              const enabled = document.querySelector('#studio-main-panel input[type="checkbox"]');
              enabled.checked = true;
              enabled.dispatchEvent(new Event("input", { bubbles: true }));
              const full = document.querySelector("[data-system-full-mode]");
              full.checked = true;
              full.dispatchEvent(new Event("input", { bubbles: true }));
              for (const [type, value] of Object.entries({
                html: '<main id="deep-auth-frame">{{authForm}}</main>',
                css: "#deep-auth-frame { max-width: 380px; margin: auto; }",
                js: 'document.body.dataset.deepPreview="ran";try{parent.document.body.dataset.escaped="yes"}catch{document.body.dataset.parentBlocked="yes"}'
              })) {
                const field = document.querySelector('[data-system-code="' + type + '"]');
                field.value = value;
                field.dispatchEvent(new Event("input", { bubbles: true }));
              }
            });
            const safePreviewResponse = page.waitForResponse(
              r => r.url().includes("/preview-document/") && r.request().method() === "GET"
            );
            await page.evaluate(() =>
              [...document.querySelectorAll("#studio-main-panel button")]
                .find(b => b.textContent === App.t("frontend.layout_editor.appearance_preview"))
                .click()
            );
            const safeFrame = await loadedPreview(page, await safePreviewResponse, "allow-same-origin");
            await safeFrame.waitForSelector("#deep-auth-frame");
            assert.equal(await safeFrame.evaluate(() => document.body.dataset.deepPreview), undefined);
            assert.ok(await safeFrame.$("#kt_sign_in_form"));
            await page.evaluate(() =>
              [...document.querySelectorAll("#studio-main-panel button")]
                .find(b => b.textContent === App.t("system_studio.script_preview"))
                .click()
            );
            await page.waitForSelector(".swal2-confirm", { visible: true });
            const scriptedPreviewResponse = page.waitForResponse(
              r => r.url().includes("/preview-document/") && r.request().method() === "GET"
            );
            await page.$eval(".swal2-confirm", el => el.click());
            const authFrame = await loadedPreview(page, await scriptedPreviewResponse, "allow-scripts");
            await authFrame.waitForFunction(() => document.body.dataset.deepPreview === "ran");
            assert.equal(await authFrame.evaluate(() => document.body.dataset.parentBlocked), "yes");
            if (lang === "vi" && theme === "light" && width === 1280)
              assert.equal(await authFrame.evaluate(() => document.documentElement.dataset.bsTheme), "dark");
            assert.equal(await page.evaluate(() => document.body.dataset.escaped), undefined);
            await page.$eval("#studio-tab-errorPages", el => el.click());
            await page.waitForFunction(() => document.querySelector("#studio-main-panel select"));
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
            await page.$eval("#studio-tab-homepage", el => el.click());
            await page.waitForSelector("[data-studio-source]");
            const shots = process.env.STUDIO_SCREENSHOT_DIR;
            if (shots) {
              await fs.mkdir(shots, { recursive: true });
              await page.screenshot({ path: shots + "/" + lang + "-" + theme + "-" + width + ".png", fullPage: true });
            }
            receipts.push({
              lang,
              theme,
              width,
              ckeditor: true,
              sandbox: true,
              variables: true,
              undoRedo: true,
              noModal: true,
              noQuota: true,
              viewport: true
            });
            process.stdout.write(JSON.stringify({ studioCase: { lang, theme, width }, passed: true }) + "\n");
            await context.close();
          }
      const liveState = await layout.get(),
        liveDraft = structuredClone(liveState.draft);
      Object.assign(liveDraft.systemPages.login, {
        enabled: true,
        mode: "full",
        html: '<main id="published-auth-layout">{{authForm}}</main>',
        css: "#published-auth-layout { max-width: 480px; margin: 2rem auto; padding: 1rem; }",
        js: 'document.body.dataset.publishedAuthCode = "yes";'
      });
      const liveSaved = await layout.mutate({ revision: liveState.revision, draft: liveDraft }, admin._id, "save");
      await layout.mutate(
        { revision: liveSaved.revision, note: "Isolated full Auth runtime proof" },
        admin._id,
        "publish"
      );
      const liveContext = await browser.createBrowserContext(),
        livePage = await liveContext.newPage();
      livePage.on("pageerror", error => errors.push({ page: "published-auth", message: error.message }));
      await livePage.goto(base + "/auth/login", { waitUntil: "networkidle0" });
      await livePage.waitForFunction(() => document.body.dataset.publishedAuthCode === "yes");
      assert.ok(await livePage.$("#published-auth-layout #kt_sign_in_form"));
      assert.equal(await livePage.evaluate(() => typeof App.request), "function", "native Auth bootstrap is retained");
      await livePage.goto(base + "/auth/forgot-password", { waitUntil: "networkidle0" });
      assert.equal(
        await livePage.evaluate(() => document.body.dataset.publishedAuthCode),
        undefined,
        "page code is scoped to login"
      );
      await checkHomeFrame(browser, cookies, base, admin, livePage);
      await liveContext.close();
      assert.deepEqual(errors, []);
      assert.equal(receipts.length, 16);
      if (process.env.STUDIO_SCREENSHOT_DIR)
        await fs.writeFile(
          process.env.STUDIO_SCREENSHOT_DIR + "/receipt.json",
          JSON.stringify({ receipts, errors }, null, 2)
        );
    } catch (error) {
      if (lastPage && !lastPage.isClosed()) {
        await fs.mkdir("/tmp/ismd5-studio-proof", { recursive: true });
        await lastPage.screenshot({ path: "/tmp/ismd5-studio-proof/failure.png", fullPage: true });
        process.stdout.write(
          JSON.stringify({
            errors,
            body: (await lastPage.$eval("[data-admin-panel]", el => el.textContent)).slice(0, 3000)
          }) + "\n"
        );
      }
      throw error;
    } finally {
      await browser?.close();
      services.realtime.close();
      await services.cache.stop();
      await services.realtimeCluster.stop();
      if (server) await new Promise(resolve => server.close(resolve));
      if (mongoose.connection.name === "app_ci_studio_professional_browser_20261101")
        await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);

test(
  "Studio visual checks repeat a frozen baseline and detect spacing, visibility and missing assets",
  { timeout: 120000 },
  async t => {
    const metrics = await require("../../scripts/studio-visual-check").verify();
    t.diagnostic(JSON.stringify(metrics));
  }
);
