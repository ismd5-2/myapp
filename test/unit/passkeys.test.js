const test = require("node:test");
const assert = require("node:assert/strict");
const passkeys = require("../../services/passkeys");
const User = require("../../models/User");
const users = require("../../services/user");

test("passkey RP uses only the configured HTTPS origin or loopback development origin", () => {
  const previous = process.env.APP_URL;
  try {
    for (const [url, origin, rpID] of [
      ["https://login.example.test:8443/path", "https://login.example.test:8443", "login.example.test"],
      ["http://localhost:3000", "http://localhost:3000", "localhost"],
      ["http://127.0.0.1:3000", "http://127.0.0.1:3000", "127.0.0.1"]
    ]) {
      process.env.APP_URL = url;
      assert.equal(passkeys.relyingParty().origin, origin);
      assert.equal(passkeys.relyingParty().rpID, rpID);
    }
    for (const url of ["http://example.test", "ftp://localhost", "https://user:password@example.test", "invalid"]) {
      process.env.APP_URL = url;
      assert.throws(
        () => passkeys.relyingParty(),
        error => error.statusCode === 503
      );
    }
  } finally {
    if (previous === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previous;
  }
});

test("passkey user handle stays private in model JSON and safe account serialization", () => {
  const user = new User({
    name: "Passkey user",
    email: "passkey@example.invalid",
    passwordHash: "hash",
    passkeyUserHandle: "opaque-handle"
  });
  assert.equal(user.toJSON().passkeyUserHandle, undefined);
  assert.equal(users.createSafeUser(user).passkeyUserHandle, undefined);
});
