"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const ejs = require("ejs");
const path = require("node:path");
const v = require("../../examples/addons/personal-profile/services/validation");
test("profile validates bounded plain-text content, contact links and image signatures", () => {
  const input = v.defaults({ _id: "a".repeat(24), name: "Test Person" });
  input.information.push({ label: "City", value: "Hanoi", visible: false });
  input.sections.push({ heading: "About", body: "<script>alert(1)</script>", visible: true });
  assert.equal(v.content(input).sections[0].body, "<script>alert(1)</script>");
  assert.equal(v.content(input).information[0].visible, false);
  assert.equal(v.link("mailto:user@example.com"), "mailto:user@example.com");
  assert.equal(v.link("tel:+84912345678"), "tel:+84912345678");
  for (const url of [
    "javascript:alert(1)",
    "data:text/html,evil",
    "https://user:password@example.com",
    "http://example.com"
  ])
    assert.throws(() => v.link(url), v.ProfileError);
  assert.throws(() => v.avatar("data:image/svg+xml;base64,PHN2Zz4="), v.ProfileError);
  assert.throws(
    () => v.avatar("data:image/png;base64," + Buffer.from("fake-image-data").toString("base64")),
    v.ProfileError
  );
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(12)]);
  assert.equal(
    v.avatar("data:image/png;base64," + png.toString("base64")),
    "data:image/png;base64," + png.toString("base64")
  );
  assert.throws(() => v.content({ ...input, sections: Array(21).fill(input.sections[0]) }), v.ProfileError);
  assert.throws(() => v.content({ ...input, skills: [{ label: "JS", level: 101 }] }), v.ProfileError);
});
test("YouTube embeds defer autoplay for visibility checks and preserve muted legacy settings and looping", () => {
  for (const url of [
    "https://youtu.be/dQw4w9WgXcQ",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3",
    "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"
  ])
    assert.equal(v.youtube(url), "dQw4w9WgXcQ");
  for (const url of [
    "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com:444/embed/dQw4w9WgXcQ",
    "<iframe src='evil'></iframe>",
    "javascript:alert(1)",
    "https://youtu.be/invalid"
  ])
    assert.throws(() => v.youtube(url), v.ProfileError);
  const url = new URL(v.embed({ url: "https://youtu.be/dQw4w9WgXcQ", autoplay: true, loop: true }));
  assert.equal(url.origin, "https://www.youtube-nocookie.com");
  assert.equal(url.searchParams.get("autoplay"), "0");
  assert.equal(url.searchParams.get("mute"), "1");
  assert.equal(url.searchParams.get("enablejsapi"), "1");
  assert.equal(url.searchParams.get("playlist"), "dQw4w9WgXcQ");
  const manual = new URL(v.embed({ url: "https://youtu.be/dQw4w9WgXcQ", autoplay: false, loop: false }));
  assert.equal(manual.searchParams.get("autoplay"), "0");
  assert.equal(manual.searchParams.has("playlist"), false);
});
test("public profile escapes user content, hides disabled rows and renders video parameters", async () => {
  const profile = v.defaults({ name: "<script>bad()</script>" });
  profile.audio.tracks = [
    { id: "1".repeat(24), title: "PRIVATE SONG", visible: false },
    { id: "2".repeat(24), title: 'Song "<tag>"', visible: true }
  ];
  profile.links = [{ label: "<img onerror=bad()>", url: "https://example.com", visible: true }];
  profile.information = [{ label: "PRIVATE LABEL", value: "HIDDEN VALUE", visible: false }];
  profile.sections = [{ heading: "About", body: "<img src=x onerror=bad()>", visible: true }];
  profile.videos = [{ title: "Video", url: "https://youtu.be/dQw4w9WgXcQ", autoplay: true, loop: true, visible: true }];
  const html = await ejs.renderFile(
    path.resolve(__dirname, "../../examples/addons/personal-profile/views/public.ejs"),
    {
      profile,
      t: key => require("../../services/i18n").translate("vi", key),
      tAddon: key => require("../../examples/addons/personal-profile/locales/vi.json")[key],
      cspScope: "appearance",
      lang: "vi",
      preview: true,
      user: null,
      embed: v.embed,
      systemData: { dynamicConfig: { site_theme: "light" } }
    }
  );
  assert.ok(!html.includes("<script>bad()"));
  assert.ok(!html.includes("HIDDEN VALUE"));
  assert.match(html, /data-cover="lake"/);
  assert.match(html, /href="#profile-sections"/);
  assert.match(html, /href="#profile-videos"/);
  assert.doesNotMatch(html, /href="#profile-information"/);
  assert.ok(html.includes("&lt;img src=x onerror=bad()&gt;"));
  assert.ok(html.includes("youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=0&amp;mute=1"));
  assert.ok(html.includes('data-mode="muted"'));
  assert.ok(html.includes("assets/playback.js"));
  assert.ok(html.includes("/api/addons/personal-profile/audio/" + "2".repeat(24)));
  assert.doesNotMatch(html, /PRIVATE SONG|111111111111111111111111|<tag>/);
  assert.doesNotMatch(html, /data-toggle-playlist|data-track=|1\. Song/);
  assert.match(html, /data-song-title[^>]*>Song &#34;&lt;tag&gt;&#34;<\/div>/);
  assert.ok(html.includes("noindex,nofollow"));
  assert.ok(html.includes("/css/home.css"));
  assert.ok(html.includes("/js/home.js"));
  assert.ok(html.includes("portfolio-home"));
  assert.ok(html.includes("portfolio-avatar-wrap"));
  assert.ok(html.includes("portfolio-avatar-ring"));
  assert.ok(html.includes("portfolio-name"));
  assert.ok(html.includes("portfolio-social-btn"));
  assert.ok(html.includes("profile-content-card"));
  assert.ok(html.includes("portfolio-footer"));
  assert.ok(html.includes('class="footer-legal-links'));
  for (const page of ["/about", "/terms", "/privacy"])
    assert.ok(html.includes('href="' + page + '"'), "missing " + page);
  assert.ok(html.includes("Về chúng tôi"));
});

test("personal-profile installed example upgrade keeps native homepage capabilities", () => {
  const definition = require("../../examples/addons/personal-profile/addon.json");
  const semver = require("semver");
  assert.equal(definition.id, "personal-profile");
  assert.ok(semver.gt(definition.version, "1.1.0"));
  assert.equal(definition.native.homepage, "publicPages");
  assert.ok(definition.native.routes.some(route => route.prefix === "/share/personal-profile" && route.public));
});

test("standalone profile legal footer localizes in English without duplicating the links", async () => {
  const profile = v.defaults({ name: "Profile" });
  const html = await ejs.renderFile(
    path.resolve(__dirname, "../../examples/addons/personal-profile/views/public.ejs"),
    {
      profile,
      t: key => require("../../services/i18n").translate("en", key),
      cspScope: "appearance",
      lang: "en",
      preview: false,
      user: null,
      embed: v.embed,
      systemData: { dynamicConfig: { site_theme: "light" } }
    }
  );
  assert.doesNotMatch(html, /data-music|assets\/playback.js/);
  assert.ok(html.includes(">About Us</a>"));
  assert.ok(html.includes(">Terms of Service</a>"));
  assert.ok(html.includes(">Privacy Policy</a>"));
  for (const path of ["/about", "/terms", "/privacy"]) assert.equal(html.split('href="' + path + '"').length - 1, 1);
});

test("profile cover is a preset, with a stable no-cover fallback for existing drafts", () => {
  const input = v.defaults();
  assert.equal(input.cover, "lake");
  for (const cover of ["none", "lake", "night", "gradient"]) assert.equal(v.content({ ...input, cover }).cover, cover);
  for (const cover of [null, "url(https://example.org)", "../image.jpg", "Lake", ["night"]])
    assert.throws(() => v.content({ ...input, cover }), v.ProfileError);
  delete input.cover;
  assert.equal(v.content(input).cover, "none");
});

test("both editor languages have the same keys and the three working tabs", async () => {
  const vi = require("../../examples/addons/personal-profile/locales/vi.json");
  const en = require("../../examples/addons/personal-profile/locales/en.json");
  assert.deepEqual(Object.keys(en).sort(), Object.keys(vi).sort());
  for (const dictionary of [vi, en]) {
    const html = await ejs.renderFile(
      path.resolve(__dirname, "../../examples/addons/personal-profile/views/manage.ejs"),
      {
        addon: require("../../examples/addons/personal-profile/addon.json"),
        systemData: { dynamicConfig: {} },
        tAddon: key => {
          assert.ok(dictionary[key], key);
          return dictionary[key];
        }
      }
    );
    assert.equal((html.match(/role="tabpanel"/g) || []).length, 3);
    assert.ok(html.includes(dictionary.live));
    assert.ok(html.includes(dictionary.preview));
  }
});

test("video playback preferences migrate old drafts and reject unknown modes", () => {
  const video = { title: "Demo", url: "https://youtu.be/dQw4w9WgXcQ" };
  const normalize = extra => v.content({ ...v.defaults(), videos: [{ ...video, ...extra }] }).videos[0];
  assert.equal(normalize({ autoplay: true }).mode, "muted");
  assert.equal(normalize({ autoplay: false }).mode, "manual");
  for (const mode of ["manual", "muted", "sound"]) {
    const saved = normalize({ mode });
    assert.equal(saved.mode, mode);
    assert.equal(saved.autoplay, mode !== "manual");
    assert.equal(new URL(v.embed(saved)).searchParams.get("mute"), mode === "muted" ? "1" : "0");
  }
  assert.throws(() => normalize({ mode: "invalid" }), v.ProfileError);
});

test("profile player supports compact and hidden layouts without changing autoplay or track visibility", () => {
  const profile = v.defaults();
  assert.equal(profile.audio.player, "full");
  const track = { id: "1".repeat(24), title: "Song", visible: true };
  const save = player =>
    v.content({ ...profile, audio: { player, tracks: [track], autoplay: false, loop: true } }).audio;
  for (const player of ["full", "mini", "hidden"]) {
    assert.deepEqual(save(player), { player, tracks: [track], autoplay: false, loop: true });
  }
  for (const invalid of ["small", null, 1, ["mini"]]) assert.throws(() => save(invalid), v.ProfileError);
});

test("profile tracks use unique opaque ids, a bounded playlist and recognized audio containers", () => {
  const { audioType, maxBytes } = require("../../examples/addons/personal-profile/services/audio");
  const track = { id: "1".repeat(24), title: "Song", visible: true };
  const save = tracks => v.content({ ...v.defaults(), audio: { tracks, autoplay: true, loop: false } }).audio;
  assert.deepEqual(save([track]), { tracks: [track], autoplay: true, loop: false, player: "full" });
  for (const bad of [[track, track], [{ ...track, id: "https://example.com/music.mp3" }], Array(6).fill(track)]) {
    assert.throws(() => save(bad), v.ProfileError);
  }
  for (const data of [
    Buffer.alloc(50),
    Buffer.from("ID3" + "x".repeat(60)),
    Buffer.from("<html>" + "a".repeat(100)),
    Buffer.from("0000ftypmoovmdatsoun" + ".".repeat(40))
  ]) {
    assert.throws(() => audioType(data), v.ProfileError);
  }
  assert.throws(() => audioType(Buffer.alloc(maxBytes + 1)), { statusCode: 413 });
  const frames = Buffer.alloc(834);
  frames.set([255, 251, 144, 0], 0);
  frames.set([255, 251, 144, 0], 417);
  assert.equal(audioType(frames), "audio/mpeg");
  assert.throws(() => audioType(frames.subarray(0, 604)), v.ProfileError);
});
