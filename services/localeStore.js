/** Admin translations live on disk; shared atomic rename + exclusive writer lock. */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const AppError = require("./appError");
function directory() {
  return process.env.LOCALES_RUNTIME_DIR || path.join(__dirname, "..", "locales", "runtime");
}
let cached;
let cachedIdentity;
function read() {
  try {
    const file = path.join(directory(), "managed.json");
    const stat = fs.statSync(file);
    const identity = [file, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
    if (cachedIdentity === identity) return cached;
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    if (state.version !== 1 || !state.languages || !Array.isArray(state.keys))
      throw new Error("Invalid managed locale file");
    cached = state;
    cachedIdentity = identity;
    return state;
  } catch (error) {
    if (error.code === "ENOENT") return { version: 1, languages: {}, keys: [] };
    throw error;
  }
}
function update(callback) {
  const dir = directory();
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, ".write-lock");
  let fd;
  try {
    fd = fs.openSync(lock, "wx");
  } catch (error) {
    if (error.code === "EEXIST") throw new AppError(409, "languages.key_conflict");
    throw error;
  }
  const temporary = path.join(dir, ".managed-" + crypto.randomUUID());
  try {
    const state = structuredClone(read());
    const result = callback(state);
    const data = JSON.stringify(state, null, 2) + "\n";
    if (Buffer.byteLength(data) > 8 * 1024 * 1024) throw new AppError(400, "languages.invalid");
    const output = fs.openSync(temporary, "wx", 0o600);
    try {
      fs.writeFileSync(output, data);
      fs.fsyncSync(output);
    } finally {
      fs.closeSync(output);
    }
    fs.renameSync(temporary, path.join(dir, "managed.json"));
    const parent = fs.openSync(dir, "r");
    try {
      fs.fsyncSync(parent);
    } finally {
      fs.closeSync(parent);
    }
    return result;
  } finally {
    fs.rmSync(temporary, { force: true });
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}
function isLegacyKey(key) {
  return /^language_(?:[a-z]{2}|keys)$/.test(key);
}
function importLegacy(documents) {
  const legacy = documents.filter(item => isLegacyKey(item.key));
  if (!legacy.length) return [];
  update(state => {
    for (const item of legacy) {
      if (item.key === "language_keys") {
        if (!Array.isArray(item.value)) throw new Error("Invalid legacy language keys");
        for (const row of item.value) if (!state.keys.some(existing => existing.key === row.key)) state.keys.push(row);
      } else {
        const code = item.key.slice(9);
        if (!Object.hasOwn(state.languages, code)) state.languages[code] = item.value;
      }
    }
  });
  return legacy;
}
module.exports = { read, update, directory, importLegacy, isLegacyKey };
