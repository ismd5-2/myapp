(function (global) {
  "use strict";
  const ensure = s => {
    if (typeof s !== "string" || s.length > 1000000) throw Error("Input exceeds 1 MB.");
    return s;
  };
  function evaluate(text) {
    const source = ensure(text);
    if (source.length > 10000) throw Error("Expression too long.");
    const noSpace = source.replace(/\s/g, ""),
      matches = source.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z]+|[()+*/^-]/g) || [];
    if (matches.join("").toLowerCase() !== noSpace.toLowerCase() || matches.length > 1000)
      throw Error("Unsupported math token.");
    let i = 0,
      steps = 0;
    const ops = {
      "+": [1, (a, b) => a + b],
      "-": [1, (a, b) => a - b],
      "*": [2, (a, b) => a * b],
      "/": [2, (a, b) => a / b],
      "^": [3, (a, b) => a ** b]
    };
    function atom() {
      if (++steps > 2000) throw Error("Math expression too complex.");
      const t = matches[i++];
      if (!t) throw Error("Unexpected end.");
      if (t === "-" || t === "+") return (t === "-" ? -1 : 1) * expression(3);
      if (t === "(") {
        const v = expression(0);
        if (matches[i++] !== ")") throw Error("Missing closing parenthesis.");
        return v;
      }
      if (/^(?:\d|\.\d)/.test(t)) return Number(t);
      if (t.toLowerCase() === "pi") return Math.PI;
      if (t.toLowerCase() === "e") return Math.E;
      const fn = {
        sqrt: Math.sqrt,
        abs: Math.abs,
        sin: Math.sin,
        cos: Math.cos,
        tan: Math.tan,
        log: Math.log10,
        ln: Math.log
      }[t.toLowerCase()];
      if (fn) {
        if (matches[i++] !== "(") throw Error("Expected function parenthesis.");
        const v = expression(0);
        if (matches[i++] !== ")") throw Error("Missing closing parenthesis.");
        return fn(v);
      }
      throw Error("Unknown math symbol " + t);
    }
    function expression(min) {
      let x = atom();
      while (i < matches.length) {
        const op = matches[i],
          info = ops[op];
        if (!info || info[0] < min) break;
        i++;
        const right = expression(info[0] + (op === "^" ? 0 : 1));
        x = info[1](x, right);
      }
      return x;
    }
    const value = expression(0);
    if (i !== matches.length || !Number.isFinite(value)) throw Error("Invalid/infinite math result.");
    return { result: value, expression: source, note: "^ is exponent, not JavaScript. No eval used." };
  }
  function eta(text) {
    const x = JSON.parse(ensure(text)),
      done = Number(x.completed),
      total = Number(x.total),
      sec = Number(x.elapsedSeconds);
    if (
      !Number.isFinite(done) ||
      !Number.isFinite(total) ||
      !Number.isFinite(sec) ||
      done <= 0 ||
      total < done ||
      sec <= 0
    )
      throw Error("Expected completed>0, total>=completed, elapsedSeconds>0.");
    return {
      remainingSeconds: Math.round(((total - done) * sec) / done),
      ratePerSecond: done / sec,
      progressPercent: +((done / total) * 100).toFixed(2),
      note: "Linear-rate estimate; not a guarantee."
    };
  }
  function percentage(text) {
    const x = JSON.parse(ensure(text)),
      part = Number(x.part),
      total = Number(x.total);
    if (!Number.isFinite(part) || !Number.isFinite(total) || total === 0)
      throw Error("Expected part and nonzero total.");
    const result = { percent: +((part / total) * 100).toFixed(6), part, total };
    if (x.before !== undefined && x.after !== undefined) {
      const a = Number(x.before),
        b = Number(x.after);
      if (!Number.isFinite(a) || !Number.isFinite(b) || !a) throw Error("Invalid change baseline.");
      result.changePercent = +(((b - a) / Math.abs(a)) * 100).toFixed(6);
    }
    return result;
  }
  function temperature(text) {
    const m = String(text)
      .trim()
      .match(/^(-?\d+(?:\.\d+)?)\s*(C|F|K)$/i);
    if (!m) throw Error("Expected e.g. 36.6 C, 98.6 F, 310 K.");
    const n = Number(m[1]),
      unit = m[2].toUpperCase(),
      k = unit === "K" ? n : unit === "C" ? n + 273.15 : ((n + 459.67) * 5) / 9;
    if (!Number.isFinite(k) || k < 0) throw Error("Temperature below absolute zero.");
    return { celsius: +(k - 273.15).toFixed(5), fahrenheit: +((k * 9) / 5 - 459.67).toFixed(5), kelvin: +k.toFixed(5) };
  }
  const loremParagraph =
    "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.";
  function lorem(text) {
    const count = Number(String(text).trim() || "3");
    if (!Number.isInteger(count) || count < 1 || count > 50) throw Error("Paragraph count must be 1–50.");
    return Array(count).fill(loremParagraph).join("\n\n");
  }
  function stats(text) {
    const s = ensure(text),
      words = s.match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu) || [];
    return {
      codepoints: [...s].length,
      graphemes:
        typeof Intl.Segmenter === "function"
          ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].length
          : [...s].length,
      bytes: new TextEncoder().encode(s).length,
      words: words.length,
      lines: s ? s.split(/\r\n|\r|\n/).length : 0,
      sentences: (s.match(/[.!?]+(?=\s|$)/g) || []).length,
      readingTimeSeconds: Math.ceil((words.length / 200) * 60)
    };
  }
  function rot13(text) {
    return ensure(text).replace(/[A-Za-z]/g, c =>
      String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() <= "m" ? 13 : -13))
    );
  }
  function numeronym(text) {
    const c = [...ensure(text).trim()];
    return c.length < 3 ? c.join("") : c[0] + (c.length - 2) + c.at(-1);
  }
  const glyphs = {
    A: [" /\\ ", "/--\\", "|  |"],
    B: ["|--\\", "|--<", "|__/"],
    C: [" /--", "|   ", " \\__"],
    D: ["|--\\", "|  |", "|__/"],
    E: ["|---", "|-- ", "|___"],
    F: ["|---", "|-- ", "|   "],
    G: [" /--", "| __", " \\_/"],
    H: ["|  |", "|--|", "|  |"],
    I: ["---", " | ", "---"],
    J: ["  |", "  |", "\\_/"],
    K: ["| /", "|< ", "| \\"],
    L: ["|   ", "|   ", "|___"],
    M: ["|\\/|", "|  |", "|  |"],
    N: ["|\\ |", "| \\|", "|  |"],
    O: [" /\\ ", "|  |", " \\/ "],
    P: ["|--\\", "|__/", "|   "],
    Q: [" /\\ ", "|  |", " \\/\\"],
    R: ["|--\\", "|__/", "| \\"],
    S: [" /--", " \\--", "__/ "],
    T: ["---", " | ", " | "],
    U: ["|  |", "|  |", " \\/ "],
    V: ["\\  /", " \\/ ", "  V "],
    W: ["|  |", "|/\\|", "W  W"],
    X: ["\\ /", " X ", "/ \\"],
    Y: ["\\ /", " Y ", " | "],
    Z: ["___", "  /", " /__"],
    0: [" /\\ ", "|  |", " \\/ "],
    1: [" /|", "  |", " _|"],
    2: ["__ ", " _|", "|__"],
    3: ["__ ", " _|", "__|"],
    4: ["| |", "|_|", "  |"],
    5: [" __", "|__", "__|"],
    6: [" __", "|__", "|_|"],
    7: ["___", "  /", " / "],
    8: [" /\\ ", "|--|", " \\/ "],
    9: [" /\\ ", "|_|", "  |"],
    " ": ["   ", "   ", "   "]
  };
  function ascii(text) {
    const chars = [...ensure(text).toUpperCase()];
    if (chars.length > 60 || chars.some(c => !Object.prototype.hasOwnProperty.call(glyphs, c)))
      throw Error("Supports A-Z, 0-9, spaces; max 60.");
    return [0, 1, 2].map(i => chars.map(c => glyphs[c][i]).join("  ")).join("\n");
  }
  const emojiList = [
    ["😀", "grinning happy"],
    ["😁", "smiling grin"],
    ["😂", "laugh tears"],
    ["🥹", "grateful tears"],
    ["🥰", "love hearts"],
    ["😍", "heart eyes"],
    ["😎", "cool sunglasses"],
    ["🤔", "thinking"],
    ["😭", "crying"],
    ["🤗", "hug"],
    ["👍", "thumb up"],
    ["👎", "thumb down"],
    ["🙏", "thanks pray"],
    ["👏", "clap"],
    ["💪", "strong"],
    ["🤝", "handshake"],
    ["🫶", "heart hands"],
    ["❤️", "red heart"],
    ["💙", "blue heart"],
    ["💚", "green heart"],
    ["💛", "yellow heart"],
    ["💜", "purple heart"],
    ["⭐", "star"],
    ["✨", "sparkles"],
    ["🔥", "fire"],
    ["💯", "hundred"],
    ["🚀", "rocket"],
    ["🎉", "party"],
    ["🎁", "gift"],
    ["✅", "check"],
    ["❌", "cross"],
    ["⚠️", "warning"],
    ["❓", "question"],
    ["🔒", "lock"],
    ["🔑", "key"],
    ["💻", "laptop"],
    ["🖥️", "computer"],
    ["📱", "phone"],
    ["📡", "satellite"],
    ["🌐", "globe"],
    ["🌍", "earth"],
    ["📁", "folder"],
    ["🧩", "puzzle"],
    ["🔧", "wrench"],
    ["⚙️", "gear"],
    ["🧠", "brain"],
    ["🤖", "robot"],
    ["📚", "books"],
    ["📝", "memo"],
    ["🐈", "cat"],
    ["🐕", "dog"],
    ["🦊", "fox"],
    ["🦋", "butterfly"],
    ["🌸", "flower"],
    ["🌲", "tree"],
    ["☀️", "sun"],
    ["🌙", "moon"],
    ["🌈", "rainbow"],
    ["🍎", "apple"],
    ["☕", "coffee"],
    ["🍕", "pizza"],
    ["🍜", "noodles"],
    ["🇻🇳", "Vietnam flag"]
  ];
  function emojis(text) {
    const q = String(text).trim().toLowerCase();
    return emojiList.filter(x => !q || x[0] === q || x[1].includes(q)).map(([emoji, name]) => ({ emoji, name }));
  }
  const lengths = {
    AL: 28,
    AD: 24,
    AT: 20,
    AZ: 28,
    BH: 22,
    BE: 16,
    BA: 20,
    BR: 29,
    BG: 22,
    CR: 22,
    HR: 21,
    CY: 28,
    CZ: 24,
    DK: 18,
    DO: 28,
    EE: 20,
    FO: 18,
    FI: 18,
    FR: 27,
    GE: 22,
    DE: 22,
    GI: 23,
    GR: 27,
    GL: 18,
    GT: 28,
    HU: 28,
    IS: 26,
    IE: 22,
    IL: 23,
    IT: 27,
    JO: 30,
    KZ: 20,
    XK: 20,
    KW: 30,
    LV: 21,
    LB: 28,
    LI: 21,
    LT: 20,
    LU: 20,
    MK: 19,
    MT: 31,
    MR: 27,
    MU: 30,
    MD: 24,
    MC: 27,
    ME: 22,
    NL: 18,
    NO: 15,
    PK: 24,
    PS: 29,
    PL: 28,
    PT: 25,
    QA: 29,
    RO: 24,
    SM: 27,
    SA: 24,
    RS: 22,
    SK: 24,
    SI: 19,
    ES: 24,
    SE: 24,
    CH: 21,
    TL: 23,
    TN: 24,
    TR: 26,
    UA: 29,
    AE: 23,
    GB: 22,
    VA: 22,
    VG: 24
  };
  function iban(text) {
    const s = String(text).replace(/\s/g, "").toUpperCase();
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s) || s.length < 15 || s.length > 34) throw Error("Invalid IBAN.");
    const cc = s.slice(0, 2),
      len = lengths[cc];
    if (!len) return { valid: false, country: cc, reason: "Unknown country length in curated list." };
    if (s.length !== len) return { valid: false, country: cc, expectedLength: len, reason: "Incorrect length." };
    let mod = 0;
    for (const c of s.slice(4) + s.slice(0, 4)) {
      const digits = /[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c;
      for (const d of digits) mod = (mod * 10 + Number(d)) % 97;
    }
    return {
      valid: mod === 1,
      checksum: mod,
      country: cc,
      iban: s.match(/.{1,4}/g).join(" "),
      note: "Checksum does not establish account ownership."
    };
  }
  const api = { evaluate, eta, percentage, temperature, lorem, stats, rot13, numeronym, ascii, emojis, iban };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.DeveloperToolboxP2Math = api;
})(typeof globalThis === "object" ? globalThis : self);
