// Test authenticator: real ES256 keys, COSE public keys and signed WebAuthn data.
const crypto = require("node:crypto");
const { isoCBOR } = require("@simplewebauthn/server/helpers");
const hash = value => crypto.createHash("sha256").update(value).digest();

function authenticator() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const key = publicKey.export({ format: "jwk" });
  const credentialID = crypto.randomBytes(32);
  const id = credentialID.toString("base64url");
  const cose = isoCBOR.encode(
    new Map([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(key.x, "base64url")],
      [-3, Buffer.from(key.y, "base64url")]
    ])
  );
  let userHandle,
    counter = 0;
  const clientData = (options, type, origin, extra = {}) =>
    Buffer.from(
      JSON.stringify({
        type,
        challenge: options.challenge,
        origin,
        crossOrigin: false,
        ...extra
      })
    );
  const authData = (rpID, flags, count) => {
    const suffix = Buffer.alloc(5);
    suffix[0] = flags;
    suffix.writeUInt32BE(count, 1);
    return Buffer.concat([hash(rpID), suffix]);
  };
  return {
    id,
    register(options, origin, { flags = 0x45, rpID = options.rp.id, client = {} } = {}) {
      userHandle = options.user.id;
      const length = Buffer.alloc(2);
      length.writeUInt16BE(credentialID.length);
      const data = Buffer.concat([authData(rpID, flags, 0), Buffer.alloc(16), length, credentialID, cose]);
      const attestation = isoCBOR.encode(
        new Map([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", data]
        ])
      );
      return {
        id,
        rawId: id,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientData(options, "webauthn.create", origin, client).toString("base64url"),
          attestationObject: Buffer.from(attestation).toString("base64url"),
          transports: ["internal"]
        }
      };
    },
    assert(options, origin, { flags = 0x05, rpID = options.rpId, count = ++counter, client = {} } = {}) {
      const data = authData(rpID, flags, count);
      const collected = clientData(options, "webauthn.get", origin, client);
      return {
        id,
        rawId: id,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          authenticatorData: data.toString("base64url"),
          clientDataJSON: collected.toString("base64url"),
          signature: crypto.sign("sha256", Buffer.concat([data, hash(collected)]), privateKey).toString("base64url"),
          userHandle
        }
      };
    }
  };
}
module.exports = { authenticator };
