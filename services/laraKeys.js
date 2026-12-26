"use strict";
const crypto = require("node:crypto");
const Config = require("../models/Config");
const credentials = require("./credentialProviders");
const config = require("./config");
const AppError = require("./appError");
const keyFile = require("./laraKeyFile");

const ID = "translation_lara_api_key";
const SECRET = "translation_lara_secret";
const EXTRA = "translation_lara_api_keys";
const invalid = () => new AppError(400, "language_auto.lara_invalid");
const ref = ({ id }) => crypto.createHash("sha256").update(id).digest("hex").slice(0, 24);

function normalize(rows) {
  if (!Array.isArray(rows)) throw invalid();
  const seen = new Set();
  return rows.map(row => {
    const id = row?.id;
    const secret = row?.secret;
    if (
      [id, secret].some(
        value =>
          typeof value !== "string" ||
          value.length > 500 ||
          !value.trim() ||
          /[\x00\r\n]/.test(value) ||
          /\s|^v[12]\./.test(value.trim())
      ) ||
      seen.has(id.trim())
    )
      throw invalid();
    seen.add(id.trim());
    return { id: id.trim(), secret: secret.trim() };
  });
}

// The original pair stays first and remains editable in the credential manager.
function read(get = config.get) {
  const id = get(ID, "");
  const secret = get(SECRET, "");
  const keys = id && secret ? [{ id, secret }] : [];
  const extra = get(EXTRA, "");
  if (extra) {
    try {
      for (const item of normalize(JSON.parse(extra))) if (item.id !== id || !secret) keys.push(item);
    } catch {
      // Do not expose the input in a JSON parse error.
      throw new AppError(503, "credentials.unavailable");
    }
  }
  return keys;
}

function summary() {
  const keys = read();
  return { hasLaraKey: keys.length > 0, laraKeyRefs: keys.map(ref) };
}

async function configured(tx) {
  if (!tx) return read();
  const docs = await Config.find({ key: { $in: [ID, SECRET, EXTRA] } })
    .session(tx.session)
    .lean();
  const values = new Map(docs.map(doc => [doc.key, credentials.decode(doc.value)]));
  return read(key => values.get(key));
}

async function changes(input, tx) {
  const manual = input.laraKeys === undefined ? [] : input.laraKeys;
  if (!Array.isArray(manual)) throw invalid();
  const additions = normalize(
    input.laraBackup === undefined ? manual : manual.concat(await keyFile.open(input.laraBackup))
  );
  const remove = input.removeLaraKeys === undefined ? [] : input.removeLaraKeys;
  if (!Array.isArray(remove) || remove.some(key => typeof key !== "string")) throw invalid();
  const clear = input.clearLaraKey === true;
  const replace = !!input.laraId?.trim();
  if (!replace && !clear && !additions.length && !remove.length) return [];
  if ((clear || replace) && (additions.length || remove.length)) throw invalid();

  // Merge against the same MongoDB snapshot we update, including on transaction retries.
  const current = clear ? [] : await configured(tx);
  const removed = new Set(remove);
  const kept = current.filter(key => !removed.has(ref(key)));
  if (current.length - kept.length !== remove.length) throw new AppError(409, "credentials.changed");
  if (replace && !clear) {
    const [primary] = normalize([{ id: input.laraId, secret: input.laraSecret }]);
    kept.splice(0, 1, primary);
  }
  // Re-importing an ID rotates the secret in place without adding a retry.
  const merged = new Map([...kept, ...additions].map(key => [key.id, key]));
  if (replace && merged.size !== kept.length) throw invalid();
  const [first, ...extra] = merged.values();
  return [
    { key: ID, value: first?.id || "", type: "string" },
    { key: SECRET, value: first?.secret || "", type: "string" },
    { key: EXTRA, value: extra.length ? JSON.stringify(extra) : "", type: "string" }
  ];
}

async function exportFile(password, tx) {
  const pairs = normalize(await configured(tx));
  return { count: pairs.length, file: await keyFile.seal(pairs, password) };
}

module.exports = { ref, read, configured, summary, changes, exportFile };
