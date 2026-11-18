(function (global) {
  "use strict";
  const lim = s => {
    if (typeof s !== "string" || s.length > 1000000) throw Error("Input exceeds 1 MB.");
    return s;
  };
  function intBase(value, from = 10, to = 16) {
    const a = +from,
      b = +to,
      s = String(value).trim();
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 2 || b < 2 || a > 36 || b > 36)
      throw Error("Bases must be 2–36.");
    if (s.length > 1024 || !/^[-+]?[a-z0-9]+$/i.test(s)) throw Error("Invalid integer.");
    let n = 0n;
    for (const c of s.replace(/^[-+]/, "").toLowerCase()) {
      const digit = parseInt(c, 36);
      if (digit >= a) throw Error("Invalid digit for base " + a);
      n = n * BigInt(a) + BigInt(digit);
    }
    if (s.startsWith("-")) n = -n;
    return { from: a, to: b, result: n.toString(b).toUpperCase(), decimal: n.toString() };
  }
  const rr = [
    ["M", 1000],
    ["CM", 900],
    ["D", 500],
    ["CD", 400],
    ["C", 100],
    ["XC", 90],
    ["L", 50],
    ["XL", 40],
    ["X", 10],
    ["IX", 9],
    ["V", 5],
    ["IV", 4],
    ["I", 1]
  ];
  function roman(text) {
    const s = String(text).trim().toUpperCase();
    if (/^\d+$/.test(s)) {
      const n = +s;
      if (!Number.isInteger(n) || n < 1 || n > 3999) throw Error("Roman numerals: 1–3999.");
      let value = n,
        out = "";
      for (const [c, k] of rr)
        while (value >= k) {
          out += c;
          value -= k;
        }
      return { number: n, roman: out };
    }
    if (!/^[MDCLXVI]+$/.test(s)) throw Error("Invalid Roman numeral.");
    let n = 0,
      p = 0;
    for (const [c, k] of rr)
      while (s.startsWith(c, p)) {
        n += k;
        p += c.length;
      }
    if (n < 1 || n > 3999 || p !== s.length || roman(String(n)).roman !== s)
      throw Error("Non-canonical Roman numeral.");
    return { number: n, roman: s };
  }
  function color(text) {
    const s = String(text).trim(),
      h = s.match(/^#?([a-f0-9]{3}|[a-f0-9]{6})$/i),
      m = s.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
    let nums;
    if (h) {
      const full = h[1].length === 3 ? [...h[1]].map(c => c + c).join("") : h[1];
      nums = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16));
    } else if (m) nums = m.slice(1).map(Number);
    else throw Error("Enter #RGB, #RRGGBB or rgb(r,g,b).");
    if (nums.some(n => n > 255)) throw Error("RGB channel must be <=255.");
    const [r, g, b] = nums,
      scaled = nums.map(x => x / 255),
      max = Math.max(...scaled),
      min = Math.min(...scaled),
      delta = max - min;
    let hue = 0,
      sat = 0,
      lum = (max + min) / 2;
    if (delta) {
      sat = delta / (1 - Math.abs(2 * lum - 1));
      const [R, G, B] = scaled;
      hue = (max === R ? ((G - B) / delta) % 6 : max === G ? (B - R) / delta + 2 : (R - G) / delta + 4) * 60;
      hue = (hue + 360) % 360;
    }
    return {
      hex:
        "#" +
        nums
          .map(x => x.toString(16).padStart(2, "0"))
          .join("")
          .toUpperCase(),
      rgb: "rgb(" + nums.join(", ") + ")",
      hsl: "hsl(" + Math.round(hue) + ", " + Math.round(sat * 100) + "%, " + Math.round(lum * 100) + "%)"
    };
  }
  function words(text) {
    return lim(text)
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
  }
  function caseConvert(text, mode = "title") {
    const w = words(text),
      low = w.map(x => x.toLocaleLowerCase()),
      upper = x => (x ? x[0].toLocaleUpperCase() + x.slice(1) : "");
    const modes = {
      lower: () => text.toLocaleLowerCase(),
      upper: () => text.toLocaleUpperCase(),
      title: () => text.toLocaleLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, p, c) => p + c.toLocaleUpperCase()),
      sentence: () => upper(text.toLocaleLowerCase()),
      snake: () => low.join("_"),
      kebab: () => low.join("-"),
      camel: () => (low[0] ? low[0] + low.slice(1).map(upper).join("") : ""),
      pascal: () => low.map(upper).join(""),
      constant: () => low.map(x => x.toLocaleUpperCase()).join("_"),
      dot: () => low.join(".")
    };
    if (!Object.prototype.hasOwnProperty.call(modes, mode)) throw Error("Invalid case mode.");
    return modes[mode]();
  }
  const natoLetters =
    "Alfa Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November Oscar Papa Quebec Romeo Sierra Tango Uniform Victor Whiskey X-ray Yankee Zulu".split(
      " "
    );
  const natoDigits = "Zero One Two Three Four Five Six Seven Eight Nine".split(" ");
  function nato(text) {
    if (lim(text).length > 20000) throw Error("Too large.");
    return [...text.toUpperCase()]
      .map(c =>
        /^[A-Z]$/.test(c) ? natoLetters[c.charCodeAt(0) - 65] : /^\d$/.test(c) ? natoDigits[+c] : c === " " ? " / " : c
      )
      .join(" ");
  }
  function binary(text, mode = "encode") {
    if (mode === "encode")
      return [...new TextEncoder().encode(lim(text))].map(b => b.toString(2).padStart(8, "0")).join(" ");
    const input = lim(text).trim();
    if (!input) return "";
    const chunks = input.split(/\s+/);
    if (chunks.some(x => !/^[01]{8}$/.test(x))) throw Error("Expected eight-bit groups.");
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(chunks, x => parseInt(x, 2)));
  }
  function unicode(text, mode = "encode") {
    if (mode === "encode")
      return [...lim(text)].map(c => "U+" + c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")).join(" ");
    const s = lim(text).trim();
    if (!s) return "";
    return s
      .split(/\s+/)
      .map(x => {
        if (!/^U\+[a-f0-9]{4,6}$/i.test(x)) throw Error("Expected U+XXXX codepoints.");
        const n = parseInt(x.slice(2), 16);
        if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) throw Error("Invalid Unicode scalar.");
        return String.fromCodePoint(n);
      })
      .join("");
  }
  function htmlEncode(text) {
    return lim(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
  function htmlDecode(text) {
    if (typeof global.DOMParser !== "function") throw Error("DOMParser required.");
    const doc = new global.DOMParser().parseFromString(
      "<textarea>" + lim(text).replace(/<\/textarea/gi, "&lt;/textarea") + "</textarea>",
      "text/html"
    );
    return doc.querySelector("textarea").value;
  }
  function slugify(text) {
    return lim(text)
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 256);
  }
  function safelink(text) {
    const u = new URL(lim(text).trim());
    if (
      u.protocol !== "https:" ||
      !(u.hostname === "safelinks.protection.outlook.com" || u.hostname.endsWith(".safelinks.protection.outlook.com"))
    )
      throw Error("Not an Outlook Safe Links URL.");
    const v = u.searchParams.get("url");
    if (!v) throw Error("No target URL parameter.");
    const target = new URL(v);
    if (!["http:", "https:"].includes(target.protocol)) throw Error("Target URL protocol is unsafe.");
    return { url: target.href, host: target.host, note: "Decoded only. No network request made; verify destination." };
  }
  function metaTags(text) {
    const x = JSON.parse(lim(text));
    if (!x || typeof x !== "object" || Array.isArray(x)) throw Error("Expected JSON object.");
    const title = String(x.title || "").slice(0, 200),
      desc = String(x.description || "").slice(0, 600);
    if (!title) throw Error("Provide title.");
    const tags = [
      "<title>" + htmlEncode(title) + "</title>",
      '<meta name="description" content="' + htmlEncode(desc) + '">',
      '<meta property="og:title" content="' + htmlEncode(title) + '">',
      '<meta property="og:description" content="' + htmlEncode(desc) + '">',
      '<meta name="twitter:card" content="summary_large_image">'
    ];
    for (const [field, key] of [
      ["og:url", "url"],
      ["og:image", "image"]
    ])
      if (x[key]) {
        const u = new URL(String(x[key]));
        if (!["http:", "https:"].includes(u.protocol)) throw Error("Only HTTP(S) meta URLs supported.");
        tags.push('<meta property="' + field + '" content="' + htmlEncode(u.href) + '">');
      }
    return tags.join("\n");
  }
  const MIME = Object.freeze({
    txt: "text/plain",
    html: "text/html",
    css: "text/css",
    js: "text/javascript",
    json: "application/json",
    xml: "application/xml",
    yaml: "application/yaml",
    yml: "application/yaml",
    toml: "application/toml",
    csv: "text/csv",
    tsv: "text/tab-separated-values",
    md: "text/markdown",
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    svg: "image/svg+xml",
    avif: "image/avif",
    ico: "image/x-icon",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    flac: "audio/flac",
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    zip: "application/zip",
    gz: "application/gzip",
    tar: "application/x-tar",
    wasm: "application/wasm",
    woff: "font/woff",
    woff2: "font/woff2",
    ttf: "font/ttf",
    otf: "font/otf",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    apk: "application/vnd.android.package-archive"
  });
  function mime(text) {
    const ext = String(text).trim().toLowerCase().split("/").pop().split(".").pop();
    return {
      extension: ext,
      type: MIME[ext] || null,
      known: Object.prototype.hasOwnProperty.call(MIME, ext),
      note: "Curated offline file extension mapping."
    };
  }
  function normalizeEmail(text) {
    const s = lim(text).trim(),
      idx = s.lastIndexOf("@");
    if (idx < 1 || idx === s.length - 1 || s.length > 254) throw Error("Invalid email.");
    const local = s.slice(0, idx),
      domain = s.slice(idx + 1).toLowerCase();
    if (
      local.length > 64 ||
      /\s|[\u0000-\u001f<>()[\],;:"\\]/.test(local) ||
      local.startsWith(".") ||
      local.endsWith(".") ||
      local.includes("..")
    )
      throw Error("Invalid local part.");
    if (
      !domain.includes(".") ||
      domain.length > 253 ||
      domain
        .split(".")
        .some(s => !s || s.length > 63 || s.startsWith("-") || s.endsWith("-") || !/^[a-z0-9-]+$/i.test(s))
    )
      throw Error("Invalid ASCII domain.");
    return { email: local + "@" + domain, note: "Email local-part case preserved; no provider-specific rewriting." };
  }
  function randomBytes(n) {
    if (!global.crypto?.getRandomValues) throw Error("Secure randomness required.");
    const a = new Uint8Array(n);
    global.crypto.getRandomValues(a);
    return a;
  }
  function randomMac() {
    const bytes = randomBytes(6);
    bytes[0] = (bytes[0] | 2) & 254;
    return {
      mac: [...bytes].map(n => n.toString(16).padStart(2, "0").toUpperCase()).join(":"),
      locallyAdministered: true,
      unicast: true,
      note: "Check for collisions before assigning."
    };
  }
  function randomPort(text) {
    const parts = String(text || "")
        .trim()
        .split("-"),
      low = parts[0] ? +parts[0] : 49152,
      high = parts[1] ? +parts[1] : 65535;
    if (!Number.isInteger(low) || !Number.isInteger(high) || low < 1024 || high > 65535 || low > high)
      throw Error("Port range 1024-65535 required.");
    const range = high - low + 1,
      top = Math.floor(4294967296 / range) * range;
    let r;
    do {
      r = new DataView(randomBytes(4).buffer).getUint32(0);
    } while (r >= top);
    return { port: low + (r % range), note: "Random port only; actual availability not checked." };
  }
  function svgPlaceholder(text) {
    const o = JSON.parse(lim(text)),
      w = Number(o.width || 640),
      h = Number(o.height || 360),
      bg = String(o.bg || "#e5e7eb"),
      fg = String(o.fg || "#374151"),
      label = String(o.text || "Placeholder");
    if (
      !Number.isInteger(w) ||
      !Number.isInteger(h) ||
      w < 1 ||
      h < 1 ||
      w > 4096 ||
      h > 4096 ||
      !/^#[a-f0-9]{6}$/i.test(bg) ||
      !/^#[a-f0-9]{6}$/i.test(fg) ||
      label.length > 200
    )
      throw Error("Invalid dimensions/color/text.");
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      w +
      '" height="' +
      h +
      '" viewBox="0 0 ' +
      w +
      " " +
      h +
      '"><rect width="100%" height="100%" fill="' +
      bg +
      '"/><text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" font-size="28" font-family="sans-serif" fill="' +
      fg +
      '">' +
      htmlEncode(label) +
      "</text></svg>"
    );
  }
  const api = {
    intBase,
    roman,
    color,
    caseConvert,
    nato,
    binary,
    unicode,
    htmlEncode,
    htmlDecode,
    slugify,
    safelink,
    metaTags,
    mime,
    normalizeEmail,
    randomMac,
    randomPort,
    svgPlaceholder
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.DeveloperToolboxP2Convert = api;
})(typeof globalThis === "object" ? globalThis : self);
