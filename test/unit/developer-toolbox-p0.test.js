"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const dir = process.env.TOOLBOX_SOURCE_ROOT
  ? path.join(process.env.TOOLBOX_SOURCE_ROOT, "assets")
  : path.resolve(__dirname, "../../examples/addons/developer-toolbox/assets");
const JSONTOOL = require(path.join(dir, "json-diff.js"));
const DOCKER = require(path.join(dir, "docker-convert.js"));
const JWT = require(path.join(dir, "jwt-verifier.js"));
const b64 = b => Buffer.from(b).toString("base64url");
const enc = v => b64(JSON.stringify(v));
const payload = { sub: "quangit", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 };
async function tokenFor(alg, privateKey, signAlgorithm) {
  const head = enc({ alg, typ: "JWT" }),
    body = enc(payload),
    input = head + "." + body;
  const sig = await crypto.subtle.sign(signAlgorithm, privateKey, new TextEncoder().encode(input));
  return input + "." + b64(Buffer.from(sig));
}
test("JSON formatter minify preserves unicode and JSON primitive roots", () => {
  assert.equal(
    JSONTOOL.minify(' { "name": "Hà Tĩnh", "value": null, "items": [0,true] } '),
    '{"name":"Hà Tĩnh","value":null,"items":[0,true]}'
  );
  assert.equal(JSONTOOL.minify("true"), "true");
  assert.equal(JSONTOOL.minify("null"), "null");
  assert.throws(() => JSONTOOL.minify("{invalid"), SyntaxError);
});
test("JSON diff produces RFC 6902 paths, preserves ordering, and handles prototype-like keys", () => {
  const before = '{"a":1,"arr":[3,4,5],"x/y":{"~k":true},"__proto__":1}';
  const after = '{"a":2,"arr":[3],"x/y":{"~k":false},"new":null,"__proto__":1}';
  const r = JSONTOOL.diffJson(before, after);
  assert.deepEqual(
    r.patch.map(v => [v.op, v.path]),
    [
      ["replace", "/a"],
      ["remove", "/arr/2"],
      ["remove", "/arr/1"],
      ["add", "/new"],
      ["replace", "/x~1y/~0k"]
    ]
  );
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(r.count, 5);
  assert.equal(JSONTOOL.diffJson('{"x":1,"y":2}', '{"y":2,"x":1}').count, 0);
  assert.equal(JSONTOOL.diffJson("[1,2]", "[1,2,3]").patch[0].path, "/2");
  assert.equal(JSONTOOL.diffJson("false", "true").patch[0].path, "");
});
test("Docker Run converts options and command to YAML with no execution", () => {
  const r = DOCKER.convert(
    'docker run -dit --name=web -p8080:80 -p 127.0.0.1:9000:90 -v "/srv/file:/etc/file:ro" -e KEY="hello world" --restart unless-stopped nginx:alpine nginx -g "daemon off;"'
  );
  assert.match(r.yaml, /container_name: "web"/);
  assert.match(r.yaml, /ports:/);
  assert.match(r.yaml, /127.0.0.1:9000:90/);
  assert.match(r.yaml, /KEY=hello world/);
  assert.match(r.yaml, /command:\n      - "nginx"\n      - "-g"\n      - "daemon off;"/);
  assert.doesNotMatch(r.yaml, /\bundefined\b/);
  assert.deepEqual(DOCKER.tokenize('docker run --name "hello world" alpine'), [
    "docker",
    "run",
    "--name",
    "hello world",
    "alpine"
  ]);
});
test("Docker Run rejects unsupported shell operators and unsupported flags", () => {
  assert.throws(() => DOCKER.convert("docker run --cap-add SYS_ADMIN nginx"), /Unsupported/);
  assert.throws(() => DOCKER.convert("docker run nginx ; rm -rf /"), /Shell operators/);
  assert.throws(() => DOCKER.convert("echo docker run nginx"), /Expected/);
  assert.throws(() => DOCKER.convert("docker run --name"), /Missing value/);
  assert.deepEqual(DOCKER.convert("docker run --rm nginx").warnings, [
    "--rm has no Compose equivalent and was omitted."
  ]);
});
test("JWT decoder reports unverified and validates signature / time claims", async () => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("example-dev-secret-12345"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
  const token = await tokenFor("HS256", key, { name: "HMAC" });
  const decoded = JWT.decode(token);
  assert.equal(decoded.payload.sub, "quangit");
  assert.equal(decoded.verified, false);
  const result = await JWT.verify(token, "example-dev-secret-12345", { expectedAlg: "HS256" });
  assert.equal(result.verified, true);
  assert.equal(result.claimsValid, true);
  assert.equal((await JWT.verify(token, "wrong-secret", { expectedAlg: "HS256" })).verified, false);
  await assert.rejects(
    JWT.verify(token, "example-dev-secret-12345", { expectedAlg: "HS384" }),
    /algorithm does not match/
  );
  assert.throws(() => JWT.decode("invalid"), /JWT must contain/);
});
test("JWT rejects alg none and expired nbf claims", async () => {
  const none = enc({ alg: "none" }) + "." + enc({ sub: "demo" }) + "." + b64("signature");
  await assert.rejects(JWT.verify(none, "secret"), /Unsupported/);
  const expired =
    enc({ alg: "HS256" }) + "." + enc({ exp: Math.floor(Date.now() / 1000) - 50 }) + "." + b64("signature");
  const result = await JWT.verify(expired, "some-key");
  assert.equal(result.expired, true);
  assert.equal(result.claimsValid, false);
});
test("JWT verification supports RS256 and ES256 SPKI keys", async () => {
  for (const [alg, params, signAlg] of [
    [
      "RS256",
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      { name: "RSASSA-PKCS1-v1_5" }
    ],
    ["ES256", { name: "ECDSA", namedCurve: "P-256" }, { name: "ECDSA", hash: "SHA-256" }]
  ]) {
    const keys = await crypto.subtle.generateKey(params, true, ["sign", "verify"]);
    const token = await tokenFor(alg, keys.privateKey, signAlg);
    const pub = await crypto.subtle.exportKey("spki", keys.publicKey);
    const spki = Buffer.from(pub)
      .toString("base64")
      .match(/.{1,64}/g)
      .join("\n");
    const pem = "-----BEGIN PUBLIC KEY-----\n" + spki + "\n-----END PUBLIC KEY-----";
    const verify = await JWT.verify(token, pem, { expectedAlg: alg });
    assert.equal(verify.verified, true, alg);
  }
});

test("Docker --mount and healthcheck convert without executing commands", () => {
  const r = DOCKER.convert(
    'docker run --mount type=bind,source=/srv/data,target=/app/data,readonly --health-cmd="curl -f http://localhost:80 || exit 1" --health-interval 30s --health-retries 3 nginx'
  );
  assert.match(r.yaml, /volumes:/);
  assert.match(r.yaml, /\/srv\/data:\/app\/data:ro/);
  assert.match(r.yaml, /healthcheck:/);
  assert.match(r.yaml, /CMD-SHELL/);
  assert.match(r.yaml, /retries: 3/);
  assert.throws(() => DOCKER.convert("docker run --mount type=bind,source=/srv nginx"), /missing target/);
});
test("JWT disallows critical headers and malformed NumericDate", async () => {
  const make = (header, payload) => enc(header) + "." + enc(payload) + "." + b64("sig");
  await assert.rejects(JWT.verify(make({ alg: "HS256", crit: ["unknown"] }, { exp: 1 }), "secret"), /critical/);
  await assert.rejects(JWT.verify(make({ alg: "HS256" }, { exp: "tomorrow" }), "secret"), /NumericDate/);
});
