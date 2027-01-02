"use strict";
const messages = require("../locales/vi.json");
class ProfileError extends Error {
  constructor(key = "invalidProfile", statusCode = 400) {
    super(messages[key]);
    this.key = key;
    this.statusCode = statusCode;
  }
}
const fail = key => {
  throw new ProfileError(key);
};
function text(value, max, required = false) {
  if (typeof value !== "string" || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) fail();
  const result = value.trim();
  if (required && !result) fail();
  return result;
}
function slug(value) {
  const result = text(value, 50, true).toLowerCase();
  if (!/^[a-z][a-z0-9-]{2,49}$/.test(result)) fail("slugHint");
  return result;
}
function link(value) {
  const result = text(value, 1000, true);
  let url;
  try {
    url = new URL(result);
  } catch {
    fail("badLink");
  }
  if (url.username || url.password || /[\s<>"\\]/.test(result)) fail("badLink");
  if (url.protocol === "https:" && url.hostname) return url.href;
  if (["tel:", "sms:"].includes(url.protocol) && /^\+?[0-9]{6,15}$/.test(url.pathname)) return result;
  if (url.protocol === "mailto:" && /^[^?@]+@[^?@]+\.[^?@]+$/.test(url.pathname) && !url.search) return result;
  fail("badLink");
}
function youtube(value) {
  let url;
  try {
    url = new URL(text(value, 1000, true));
  } catch {
    fail("badVideo");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) fail("badVideo");
  let id;
  if (url.hostname === "youtu.be") id = url.pathname.slice(1);
  else if (["youtube.com", "www.youtube.com", "m.youtube.com", "www.youtube-nocookie.com"].includes(url.hostname)) {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else {
      const match = /^\/(?:embed|shorts|live)\/([\w-]{11})\/?$/.exec(url.pathname);
      id = match?.[1];
    }
  }
  if (!/^[\w-]{11}$/.test(id || "")) fail("badVideo");
  return id;
}
function avatar(value) {
  if (!value) return "";
  if (typeof value !== "string" || value.length > 700000) fail("imageTooLarge");
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) fail("imageError");
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length < 12 || bytes.length > 512 * 1024 || bytes.toString("base64") !== match[2]) fail("imageError");
  const valid =
    match[1] === "png"
      ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : match[1] === "jpeg"
        ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!valid) fail("imageError");
  return value;
}
function rows(values, limit, read) {
  if (!Array.isArray(values) || values.length > limit) fail("tooManyItems");
  return values.map(value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail();
    return { ...read(value), visible: value.visible !== false };
  });
}
const maxTracks = 5;
function audio(value) {
  if (value === undefined) return { tracks: [], autoplay: true, loop: true, player: "full" };
  if (!value || !Array.isArray(value.tracks)) fail();
  const player = value.player === undefined ? "full" : value.player;
  if (!["full", "mini", "hidden"].includes(player)) fail();
  const ids = new Set();
  const tracks = rows(value.tracks, maxTracks, row => {
    const id = text(row.id, 24, true);
    if (!/^[a-f0-9]{24}$/.test(id) || ids.has(id)) fail("badAudio");
    ids.add(id);
    return { id, title: text(row.title, 150, true) };
  });
  return { tracks, autoplay: value.autoplay === true, loop: value.loop === true, player };
}
function videoMode(video) {
  const mode = video.mode === undefined ? (video.autoplay === true ? "muted" : "manual") : video.mode;
  if (!["manual", "muted", "sound"].includes(mode)) fail("badVideo");
  return mode;
}
function content(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail();
  const accent = text(input.accent, 7);
  if (!/^#[0-9a-f]{6}$/i.test(accent)) fail();
  // Profiles saved before 1.2 had no cover. Never accept a user-supplied image URL.
  const cover = input.cover === undefined ? "none" : input.cover;
  if (!["lake", "night", "gradient", "none"].includes(cover)) fail();
  const result = {
    cover,
    slug: slug(input.slug),
    name: text(input.name, 100, true),
    title: text(input.title, 150),
    status: text(input.status, 100),
    location: text(input.location, 150),
    bio: text(input.bio, 5000),
    accent,
    avatar: avatar(input.avatar),
    information: rows(input.information, 30, row => ({
      label: text(row.label, 100, true),
      value: text(row.value, 500, true)
    })),
    links: rows(input.links, 30, row => ({ label: text(row.label, 100, true), url: link(row.url) })),
    sections: rows(input.sections, 20, row => ({
      heading: text(row.heading, 150, true),
      body: text(row.body, 5000, true)
    })),
    skills: rows(input.skills, 30, row => {
      const level = Number(row.level);
      if (!Number.isInteger(level) || level < 0 || level > 100) fail();
      return { label: text(row.label, 100, true), level };
    }),
    audio: audio(input.audio),
    videos: rows(input.videos, 6, row => ({
      title: text(row.title, 150, true),
      url: "https://www.youtube.com/watch?v=" + youtube(row.url),
      mode: videoMode(row),
      autoplay: videoMode(row) !== "manual",
      loop: row.loop === true
    }))
  };
  if (Buffer.byteLength(JSON.stringify(result)) > 900000) fail("tooLarge");
  return result;
}
function defaults(user = {}) {
  return {
    slug: "profile-" + String(user._id || "personal").slice(-8),
    name: user.name || "Profile cá nhân",
    title: "",
    status: "",
    location: "",
    bio: "",
    accent: "#6366f1",
    cover: "lake",
    avatar: "",
    information: [],
    links: [],
    sections: [],
    skills: [],
    audio: audio(),
    videos: []
  };
}
function embed(video) {
  const id = youtube(video.url),
    query = new URLSearchParams({
      // The player starts only after visibility and visitor preferences are known.
      autoplay: "0",
      mute: videoMode(video) === "muted" ? "1" : "0",
      enablejsapi: "1",
      playsinline: "1",
      rel: "0"
    });
  if (video.loop) {
    query.set("loop", "1");
    query.set("playlist", id);
  }
  return "https://www.youtube-nocookie.com/embed/" + id + "?" + query;
}
module.exports = { ProfileError, text, slug, link, youtube, avatar, maxTracks, videoMode, content, defaults, embed };
