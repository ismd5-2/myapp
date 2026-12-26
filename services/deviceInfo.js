// Client Hints and User-Agent are self-reported display metadata, never identity or authentication evidence.
const browsers = [
  ["Googlebot", /Googlebot\/([\d.]+)/i],
  ["Edge", /Edg(?:e|A|iOS)?\/([\d.]+)/i],
  ["Opera", /(?:OPR|OPiOS)\/([\d.]+)/i],
  ["Samsung Internet", /SamsungBrowser\/([\d.]+)/i],
  ["Chrome", /(?:Chrome|CriOS)\/([\d.]+)/i],
  ["Firefox", /(?:Firefox|FxiOS)\/([\d.]+)/i],
  ["Safari", /Version\/([\d.]+).*Safari/i],
  ["Dart", /Dart\/([\d.]+)/i]
];

function browserInfo(userAgent) {
  for (const [name, pattern] of browsers) {
    const match = pattern.exec(userAgent);
    if (match) return { name, version: match[1].slice(0, 32) };
  }
  return { name: "Other", version: "" };
}

function osInfo(userAgent) {
  let match = /Android\s+([\d.]+)/i.exec(userAgent);
  // Modern Chromium freezes these values. Neither "K" nor Android 10 identifies the device.
  if (match) return { name: "Android", version: /Android 10;\s*K[;)]/i.test(userAgent) ? "" : match[1] };
  match = /(?:iPhone|CPU) OS ([\d_]+)/i.exec(userAgent);
  if (match) return { name: /iPad/i.test(userAgent) ? "iPadOS" : "iOS", version: match[1].replaceAll("_", ".") };
  match = /Windows NT\s+([\d.]+)/i.exec(userAgent);
  if (match) return { name: "Windows", version: match[1] };
  match = /Mac OS X\s+([\d_]+)/i.exec(userAgent);
  if (match) return { name: "macOS", version: match[1].replaceAll("_", ".") };
  if (/CrOS/i.test(userAgent)) return { name: "ChromeOS", version: "" };
  if (/Linux/i.test(userAgent)) return { name: "Linux", version: "" };
  return { name: "Other", version: "" };
}

function getDevice(userAgent) {
  if (/iPad|Tablet/i.test(userAgent)) return "Tablet";
  if (/Mobile|Android|iPhone|iPod/i.test(userAgent)) return "Mobile";
  if (/Windows|Macintosh|Linux|CrOS/i.test(userAgent)) return "Desktop";
  return "Other";
}

// Match the model family before regional and dual-SIM suffixes. Retain unlisted
// model codes so that a new handset never inherits a guessed marketing name.
const galaxy = {
  A525: "A52",
  A526: "A52 5G",
  A528: "A52s 5G",
  A536: "A53",
  A546: "A54",
  A556: "A55",
  A566: "A56",
  A576: "A57",
  S911: "S23",
  S916: "S23+",
  S918: "S23 Ultra",
  S921: "S24",
  S926: "S24+",
  S928: "S24 Ultra",
  S931: "S25",
  S936: "S25+",
  S938: "S25 Ultra"
};

function clean(value) {
  return typeof value === "string" && value.length <= 82 ? value.trim().replace(/^"([^"]*)"$/, "$1") : "";
}
function modelName(value) {
  const model = clean(value);
  if (
    !/^[\p{L}\d][\p{L}\d ._+()\/-]{1,79}$/u.test(model) ||
    /^(?:unknown|null|undefined|mobile|tablet|android|mozilla\/)/i.test(model)
  )
    return "";
  const code = /^(?:Samsung )?SM-([AS]\d{3})[A-Z\d]{0,3}(?:\/DS[A-Z]?)?$/i.exec(model)?.[1]?.toUpperCase();
  if (code && galaxy[code]) return "Samsung Galaxy " + galaxy[code];
  if (/^(?:SM-|GT-|Galaxy )/i.test(model)) return ("Samsung " + model).slice(0, 80);
  return model;
}
function hints(client) {
  const model = modelName(client?.model);
  const version = clean(client?.platformVersion);
  return {
    ...(model && { model }),
    ...(/^\d{1,3}(?:\.\d{1,5}){0,3}$/.test(version) && { platformVersion: version })
  };
}

function androidModel(ua) {
  const match = /Android [\d.]+;\s*(?:[a-z]{2}[-_][a-z]{2};\s*)?([^;)]+)/i.exec(ua);
  const candidate = match?.[1].split(/\s+Build\//i)[0];
  if (!candidate || /^(?:wv|[a-z]{2}[-_][a-z]{2})$/i.test(candidate)) return "";
  return modelName(candidate);
}

function describe(userAgent, client) {
  const ua = String(userAgent || "").slice(0, 1000);
  const { model, platformVersion } = hints(client);
  const operatingSystem = osInfo(ua);
  const browser = browserInfo(ua);
  let version = operatingSystem.version.slice(0, 32);
  if (operatingSystem.name === "Windows") {
    // UA-CH reports the Windows API contract, not the Windows marketing version.
    if (version === "10.0") version = platformVersion ? (Number.parseInt(platformVersion, 10) >= 13 ? "11" : "10") : "";
    else version = { 6.1: "7", 6.2: "8", 6.3: "8.1" }[version] || "";
  } else if (platformVersion && ["Android", "macOS", "ChromeOS"].includes(operatingSystem.name)) {
    version = platformVersion;
  } else if (operatingSystem.name === "macOS" && version === "10.15.7" && /Chrome\//.test(ua)) {
    version = "";
  }
  const render = (name, number) =>
    name === "Other" ? "" : [name, number.replace(/(?:\.0)+$/, "")].filter(Boolean).join(" ");
  const os = render(operatingSystem.name, version);
  const browserName = render(browser.name, browser.version);
  const device = model || androidModel(ua) || /\b(iPhone|iPad|iPod|Macintosh)\b/.exec(ua)?.[1] || "";
  const label = [device, os, browserName].filter(Boolean).join(" · ");
  // Preserve short custom application names, never expose an unparsed browser fingerprint.
  const application = /^[\p{L}\d][\p{L}\d ._+-]{0,59}$/u.test(ua) ? ua : "";
  return { model: device, os, browser: browserName, label: label || application || "—" };
}

module.exports = { browserInfo, osInfo, getDevice, hints, describe };
