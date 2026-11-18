/* Developer Toolbox P2: client-only security operations. No storage, telemetry or remote fetch. */
(function (global) {
  "use strict";
  const crypto = global.crypto;
  function random(n) {
    if (!crypto?.getRandomValues || !Number.isInteger(n) || n < 1 || n > 65536)
      throw Error("Secure randomness or byte length invalid.");
    const b = new Uint8Array(n);
    crypto.getRandomValues(b);
    return b;
  }
  function base64url(bytes) {
    let b = "";
    for (const x of bytes) b += String.fromCharCode(x);
    return btoa(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function bytesFromB64(value) {
    // AES envelope fields are emitted as unpadded, canonical Base64URL.
    // atob() tolerates distinct strings with nonzero unused trailing bits;
    // accepting those aliases makes literal tampering undetectable.
    if (
      typeof value !== "string" ||
      value.length > 2000000 ||
      value.length % 4 === 1 ||
      !/^[A-Za-z0-9_-]+$/.test(value)
    )
      throw Error("Invalid Base64URL.");
    const s = value.replace(/-/g, "+").replace(/_/g, "/");
    let bytes;
    try {
      bytes = Uint8Array.from(atob(s + "=".repeat((4 - (s.length % 4)) % 4)), c => c.charCodeAt(0));
    } catch {
      throw Error("Invalid Base64URL.");
    }
    if (base64url(bytes) !== value) throw Error("Invalid Base64URL.");
    return bytes;
  }
  const hex = bytes => [...bytes].map(x => x.toString(16).padStart(2, "0")).join("");
  function token(bytes = 32, format = "hex") {
    if (!Number.isInteger(bytes) || bytes < 8 || bytes > 256) throw Error("Token must contain 8–256 random bytes.");
    const buf = random(bytes);
    if (!["hex", "base64url"].includes(format)) throw Error("Invalid token format.");
    return { token: format === "hex" ? hex(buf) : base64url(buf), entropyBits: bytes * 8, format };
  }
  async function derive(pass, salt, iterations = 310000) {
    if (typeof pass !== "string" || pass.length < 8 || pass.length > 4096)
      throw Error("Passphrase 8–4096 characters required.");
    if (!crypto?.subtle) throw Error("WebCrypto required in a secure context.");
    if (!Number.isInteger(iterations) || iterations < 200000 || iterations > 500000)
      throw Error("Unsupported PBKDF2 iterations.");
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations },
      key,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }
  async function encrypt(text, pass) {
    if (typeof text !== "string" || new TextEncoder().encode(text).length > 1048576)
      throw Error("Plaintext limit 1 MiB.");
    const salt = random(16),
      iv = random(12),
      iterations = 310000,
      key = await derive(pass, salt, iterations);
    const data = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, new TextEncoder().encode(text))
    );
    return JSON.stringify({
      v: 1,
      alg: "AES-256-GCM",
      kdf: "PBKDF2-HMAC-SHA256",
      iterations,
      salt: base64url(salt),
      iv: base64url(iv),
      ciphertext: base64url(data)
    });
  }
  async function decrypt(payload, pass) {
    if (typeof payload !== "string" || payload.length > 2000000) throw Error("Encrypted payload too large.");
    const blob = JSON.parse(payload);
    if (!blob || blob.v !== 1 || blob.alg !== "AES-256-GCM" || blob.kdf !== "PBKDF2-HMAC-SHA256")
      throw Error("Unrecognized AES envelope.");
    let salt, iv, ciphertext;
    try {
      salt = bytesFromB64(blob.salt);
      iv = bytesFromB64(blob.iv);
      ciphertext = bytesFromB64(blob.ciphertext);
    } catch {
      throw Error("Decryption failed: incorrect passphrase or modified ciphertext.");
    }
    if (salt.length !== 16 || iv.length !== 12 || ciphertext.length > 1048608) throw Error("Malformed AES envelope.");
    const key = await derive(pass, salt, blob.iterations);
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, ciphertext);
      return new TextDecoder("utf-8", { fatal: true }).decode(plain);
    } catch {
      throw Error("Decryption failed: incorrect passphrase or modified ciphertext.");
    }
  }
  async function hmac(message, secret, alg = "SHA-256") {
    if (
      typeof message !== "string" ||
      typeof secret !== "string" ||
      message.length > 1048576 ||
      secret.length > 8192 ||
      !secret
    )
      throw Error("Invalid HMAC input/secret.");
    if (!["SHA-256", "SHA-384", "SHA-512"].includes(alg)) throw Error("Unsupported HMAC hash.");
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: alg },
      false,
      ["sign"]
    );
    const data = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
    return { algorithm: alg, hex: hex(data), base64url: base64url(data) };
  }
  function pem(buf, label) {
    const base = base64url(new Uint8Array(buf)).replace(/-/g, "+").replace(/_/g, "/");
    const raw = base + "=".repeat((4 - (base.length % 4)) % 4);
    return "-----BEGIN " + label + "-----\n" + raw.match(/.{1,64}/g).join("\n") + "\n-----END " + label + "-----";
  }
  async function rsaKeypair(bits = 2048) {
    if (![2048, 3072].includes(bits)) throw Error("RSA key size must be 2048 or 3072 bits.");
    const keys = await crypto.subtle.generateKey(
      { name: "RSA-OAEP", modulusLength: bits, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["encrypt", "decrypt"]
    );
    const publicKey = await crypto.subtle.exportKey("spki", keys.publicKey);
    const privateKey = await crypto.subtle.exportKey("pkcs8", keys.privateKey);
    return {
      publicKeyPem: pem(publicKey, "PUBLIC KEY"),
      privateKeyPem: pem(privateKey, "PRIVATE KEY"),
      bits,
      algorithm: "RSA-OAEP SHA-256",
      warning: "Private key is visible in this tab. No key material is saved or uploaded. Protect the private key."
    };
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  function b32(bytes) {
    let out = "",
      value = 0,
      bits = 0;
    for (const b of bytes) {
      value = (value << 8) | b;
      bits += 8;
      while (bits >= 5) {
        out += alphabet[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
    return out;
  }
  function unb32(text) {
    if (typeof text !== "string" || text.length > 4096) throw Error("Invalid Base32 secret.");
    const encoded = text.toUpperCase().replace(/[\s-]/g, "");
    if (!/^[A-Z2-7]+=*$/.test(encoded)) throw Error("Invalid Base32 secret.");
    const raw = encoded.replace(/=+$/, "");
    const padding = encoded.length - raw.length;
    const remainder = raw.length % 8;
    if (
      !raw ||
      raw.length > 256 ||
      ![0, 2, 4, 5, 7].includes(remainder) ||
      (padding > 0 && (encoded.length % 8 !== 0 || padding !== (8 - remainder) % 8))
    )
      throw Error("Invalid Base32 secret.");
    let value = 0,
      bits = 0;
    const out = [];
    for (const ch of raw) {
      value = (value << 5) | alphabet.indexOf(ch);
      bits += 5;
      if (bits >= 8) {
        out.push((value >>> (bits - 8)) & 255);
        bits -= 8;
      }
    }
    // RFC 4648 requires unused trailing bits to be zero. Without this,
    // visibly different OTP secrets can decode to the same key.
    if (bits && value & ((1 << bits) - 1)) throw Error("Invalid Base32 secret.");
    return Uint8Array.from(out);
  }
  function otpSecret() {
    return { base32: b32(random(20)), warning: "Store this secret securely. Never send it to another server." };
  }
  async function totp(secret, time = Date.now(), digits = 6, algorithm = "SHA-1") {
    if (
      !Number.isFinite(time) ||
      time < 0 ||
      time > 8.64e15 ||
      !Number.isInteger(digits) ||
      ![6, 8].includes(digits) ||
      !["SHA-1", "SHA-256", "SHA-512"].includes(algorithm)
    )
      throw Error("Invalid TOTP parameters.");
    const raw = unb32(secret);
    if (raw.length < 10) throw Error("TOTP secret must contain at least 10 bytes.");
    const counter = Math.floor(time / 1000 / 30),
      buf = new Uint8Array(8),
      view = new DataView(buf.buffer);
    view.setUint32(0, Math.floor(counter / 4294967296), false);
    view.setUint32(4, counter >>> 0, false);
    const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: algorithm }, false, ["sign"]);
    const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, buf)),
      offset = signature[signature.length - 1] & 15;
    const n =
      (((signature[offset] & 127) << 24) |
        (signature[offset + 1] << 16) |
        (signature[offset + 2] << 8) |
        signature[offset + 3]) >>>
      0;
    return {
      code: String(n % 10 ** digits).padStart(digits, "0"),
      remainingSeconds: 30 - (Math.floor(time / 1000) % 30),
      period: 30,
      digits,
      algorithm,
      warning: "TOTP is time-sensitive. Device clocks must be synchronized."
    };
  }
  function pdfSignatureInspect(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length > 20 * 1024 * 1024 || bytes.length < 8)
      throw Error("PDF file must be 8 bytes to 20 MiB.");
    if (new TextDecoder("ascii").decode(bytes.slice(0, 5)) !== "%PDF-") throw Error("Not a PDF header.");
    const raw = new TextDecoder("latin1").decode(bytes);
    // Read at most 21 matches. Spreading matchAll over an attacker-supplied
    // 20 MiB document can allocate a huge array of matching fake fields.
    const matches = raw.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g);
    const found = [];
    for (let i = 0; i < 20; i++) {
      const m = matches.next().value;
      if (!m) break;
      const [start, a, b, c] = m.slice(1).map(Number),
        end1 = start + a,
        end2 = b + c;
      const valid =
        [start, a, b, c].every(Number.isSafeInteger) &&
        start === 0 &&
        a >= 0 &&
        b >= end1 &&
        c >= 0 &&
        end2 <= bytes.length;
      found.push({
        byteRange: [start, a, b, c],
        structureValid: valid,
        signedBytes: valid ? a + c : null,
        coveredEnd: valid ? end2 : null,
        appendedBytes: valid ? bytes.length - end2 : null,
        verification: "NOT VERIFIED - CMS cryptographic signature and certificate chain NOT checked"
      });
    }
    return {
      pdfVersion: raw.slice(0, 12).split(/\r?\n/)[0],
      signatureFieldsFound: found.length,
      signatures: found,
      // Mark an incomplete scan rather than silently reporting exactly 20.
      additionalFieldsOmitted: Boolean(matches.next().value),
      cryptographicallyVerified: false,
      verdict: "UNVERIFIED: This is a ByteRange structural inspector, not a digital signature validator.",
      warning: "Do not trust any document or certificate based on this inspection alone."
    };
  }
  const api = { token, encrypt, decrypt, hmac, rsaKeypair, otpSecret, totp, pdfSignatureInspect, b32, unb32 };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.DeveloperToolboxP2Security = api;
})(typeof globalThis === "object" ? globalThis : self);
