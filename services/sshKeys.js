"use strict";
const { utils } = require("ssh2");
function validPrivateKey(value) {
  try {
    return Boolean(utils.parseKey(value)?.getPublicSSH);
  } catch {
    return false;
  }
}
function keypair() {
  // A generated key must be readable by our transport and match the public identity we install.
  for (let attempt = 0; attempt < 16; attempt++) {
    const keys = utils.generateKeyPairSync("ed25519"),
      privateKey = utils.parseKey(keys.private),
      publicKey = utils.parseKey(keys.public);
    if (
      privateKey?.getPublicSSH &&
      publicKey?.getPublicSSH &&
      privateKey.getPublicSSH().equals(publicKey.getPublicSSH())
    )
      return { privateKey: keys.private, publicKey: keys.public };
  }
  throw Object.assign(new Error("managed_key_generation_failed"), {
    code: "managed_key_generation_failed",
    statusCode: 503,
    i18nKey: "errors.service_unavailable"
  });
}
module.exports = { keypair, validPrivateKey };
