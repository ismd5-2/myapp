/* Build-only entry: security vendors are offline; no user secrets are transmitted or stored. */
import bcrypt from "bcryptjs";
import { generateMnemonic, validateMnemonic } from "@scure/bip39";
import { wordlist as english } from "@scure/bip39/wordlists/english.js";
import { ulid } from "ulid";
import { ZxcvbnFactory } from "@zxcvbn-ts/core";

let checkerPromise;
async function loadChecker() {
  if (!checkerPromise) {
    checkerPromise = (async () => {
      const chunks = globalThis.DeveloperToolboxP2StrengthDictionary;
      if (!Array.isArray(chunks) || chunks.length !== 2 || chunks.some(x => typeof x !== "string")) {
        throw Error("Offline password dictionary is unavailable.");
      }
      if (typeof DecompressionStream === "undefined") {
        throw Error("Password strength requires browser gzip decompression support.");
      }
      const packed = atob(chunks.join(""));
      const bytes = Uint8Array.from(packed, char => char.charCodeAt(0));
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      const dictionary = JSON.parse(await new Response(stream).text());
      return new ZxcvbnFactory({
        translations: dictionary.translations,
        graphs: dictionary.graphs,
        dictionary: dictionary.dictionary
      });
    })().catch(error => {
      checkerPromise = null;
      throw error;
    });
  }
  return checkerPromise;
}
async function strength(text) {
  if (typeof text !== "string" || text.length > 4096) throw Error("Password length limit 4096.");
  const checker = await loadChecker();
  const result = checker.check(text);
  return {
    score: result.score,
    guessesLog10: result.guessesLog10,
    warning: result.feedback?.warning || "",
    suggestions: result.feedback?.suggestions || [],
    note: "Offline estimate only. No breach database lookup. Strong score does not prove a password is uncompromised."
  };
}
async function hash(text, cost = 10) {
  if (typeof text !== "string" || text.length > 1024) throw Error("Password input length max 1024.");
  if (!Number.isInteger(cost) || cost < 8 || cost > 12) throw Error("bcrypt work factor 8–12.");
  return bcrypt.hash(text, cost);
}
async function compare(text, encoded) {
  if (
    typeof text !== "string" ||
    typeof encoded !== "string" ||
    text.length > 1024 ||
    !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(encoded)
  )
    throw Error("Invalid bcrypt password/hash.");
  return bcrypt.compare(text, encoded);
}
function mnemonic(strength = 128) {
  if (![128, 160, 192, 224, 256].includes(strength)) throw Error("Invalid BIP39 strength.");
  return generateMnemonic(english, strength);
}
function validate(text) {
  if (typeof text !== "string" || text.length > 1000) throw Error("BIP39 phrase length limit.");
  return {
    valid: validateMnemonic(text.trim().toLowerCase(), english),
    warning:
      "Never paste a recovery phrase from a funded wallet into any website. Validation is not proof of ownership."
  };
}
const api = {
  strength,
  hash,
  compare,
  mnemonic,
  validate,
  ulidGenerate: () => ulid(),
  versions: { bcryptjs: "3.0.3", bip39: "2.4.0", ulid: "3.0.2", zxcvbn: "4.3.0" }
};
globalThis.DeveloperToolboxP2SecurityVendor = api;
