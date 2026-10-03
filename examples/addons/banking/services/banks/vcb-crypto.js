"use strict";
const crypto = require("node:crypto");
const { NodeRSA } = require("node-rsa");
const defaultPublicKey = require("./vcb-public-key");
const { BankingError } = require("../validation");
function publicKey(value = defaultPublicKey) {
  try {
    if (typeof value !== "string" || !/^-----BEGIN (RSA )?PUBLIC KEY-----/.test(value.trim())) throw new Error();
    const key = crypto.createPublicKey(value);
    if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 2048) throw new Error();
    return value;
  } catch {
    throw new BankingError("public_key_invalid", 400);
  }
}
function pair() {
  const keys = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs1", format: "pem" }
  });
  return { publicKey: keys.publicKey.toString("base64"), privateKey: keys.privateKey };
}
function encrypt(data, keys, bankKey) {
  const key = crypto.randomBytes(32),
    iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-ctr", key, iv);
  const body = Buffer.concat([
    iv,
    cipher.update(JSON.stringify({ ...data, clientPubKey: keys.publicKey })),
    cipher.final()
  ]);
  const wrapped = crypto.publicEncrypt(
    {
      key: publicKey(bankKey),
      padding: crypto.constants.RSA_PKCS1_PADDING
    },
    Buffer.from(key.toString("base64"))
  );
  return { d: body.toString("base64"), k: wrapped.toString("base64") };
}
function decrypt(data, keys) {
  try {
    if (!data || typeof data.k !== "string" || typeof data.d !== "string") throw new Error();
    const rsa = new NodeRSA(keys.privateKey);
    rsa.setOptions({ encryptionScheme: "pkcs1" });
    const key = Buffer.from(rsa.decrypt(Buffer.from(data.k, "base64"), "utf8"), "base64");
    const body = Buffer.from(data.d, "base64");
    if (key.length !== 32 || body.length < 17) throw new Error();
    const cipher = crypto.createDecipheriv("aes-256-ctr", key, body.subarray(0, 16));
    return JSON.parse(Buffer.concat([cipher.update(body.subarray(16)), cipher.final()]).toString("utf8"));
  } catch {
    throw new BankingError("api_invalid", 502);
  }
}
module.exports = { publicKey, pair, encrypt, decrypt, defaultPublicKey };
