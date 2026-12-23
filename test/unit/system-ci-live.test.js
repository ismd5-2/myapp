require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const live = require("../../services/systemCiLive");
const reporter = require("../../scripts/ci-live-reporter");
const sha = "a".repeat(40);
test("CI progress verifies RSA signature, audience, expiry, repo/workflow/ref/run/attempt and deployed SHA", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const key = { ...publicKey.export({ format: "jwk" }), kid: "fixture" };
  const values = {
    repository: "previous-user/widget",
    repository_id: "78102345",
    workflow_ref: "previous-user/widget/.github/workflows/full-ci.yml@refs/heads/main",
    ref: "refs/heads/main",
    event_name: "workflow_dispatch",
    sha,
    run_id: "123",
    run_attempt: "1"
  };
  const sign = (change = {}, options = {}) =>
    jwt.sign({ ...values, ...change }, privateKey, {
      algorithm: "RS256",
      keyid: "fixture",
      issuer: "https://token.actions.githubusercontent.com",
      audience: live.AUDIENCE,
      expiresIn: 300,
      ...options
    });
  assert.equal(live.claims(sign(), [key], sha).run_id, "123");
  const source = { repositoryId: 78102345, repository: values.repository };
  const gate = { workflow_ref: values.repository + "/.github/workflows/deploy.yml@refs/heads/main", workflow_sha: sha };
  const start = { audience: live.AUDIENCE + "/deployment/start" };
  const notice = sign(gate, start);
  assert.equal(live.claims(notice, [key], sha, source, "start").run_id, "123");
  assert.throws(() => live.claims(notice, [key], sha, source, "finish"));
  assert.throws(() => live.claims(notice, [key], sha));
  assert.throws(() => live.claims(sign(), [key], sha, source, "start"));
  assert.throws(() => live.claims(sign({}, start), [key], sha, source, "start"));
  assert.throws(() => live.claims(sign({ ...gate, workflow_sha: "x" }, start), [key], sha, source, "start"));
  assert.equal(
    live.claims(
      sign({
        repository: "next-owner/renamed",
        workflow_ref: "next-owner/renamed/.github/workflows/full-ci.yml@refs/heads/main"
      }),
      [key],
      sha
    ).run_id,
    "123"
  );
  assert.throws(() =>
    live.claims(
      sign({
        repository: "other/widget",
        repository_id: "123",
        workflow_ref: "other/widget/.github/workflows/full-ci.yml@refs/heads/main"
      }),
      [key],
      sha
    )
  );
  for (const field of [
    "repository",
    "repository_id",
    "workflow_ref",
    "ref",
    "event_name",
    "sha",
    "run_id",
    "run_attempt"
  ])
    assert.throws(() => live.claims(sign({ [field]: "wrong" }), [key], sha), field);
  assert.throws(() => live.claims(sign({}, { audience: "wrong" }), [key], sha));
  assert.throws(() => live.claims(sign({}, { expiresIn: -60 }), [key], sha));
  assert.throws(() => live.claims(sign(), [{ ...key, kid: "other" }], sha));
  assert.throws(() => live.claims(jwt.sign(values, "fixture-secret"), [key], sha));
});
test("CI log packets are bounded, filtered and redact credential-bearing test lines", () => {
  const text =
    "ok 1 - test\n  error: password=example-secret\n# token: eyJaaaaaaaaaaaaaaaaaa\nhttps://user:password@example.invalid/";
  const data = live.packet({ sha, sequence: 1, phase: "checks", text });
  assert.doesNotMatch(data.text, /example-secret|eyJ|user:password/);
  for (const change of [{ phase: "deploy" }, { sha: "main" }, { sequence: -1 }, { text: "a".repeat(16385) }])
    assert.throws(() => live.packet({ sha, sequence: 1, phase: "checks", text: "", ...change }));
  const output = reporter.filter(
    "app private raw output\nok 1 - fixture\n# Subtest: safe\n  error: secret=value\n  error: fixture-env-value",
    { JWT_SECRET: "fixture-env-value" }
  );
  assert.match(output, /ok 1/);
  assert.doesNotMatch(output, /app private|secret=value|fixture-env-value/);
});

test("CI progress only goes to the configured HTTPS origin", () => {
  const origin = "https://ci.example.org",
    audience = origin + "/api/system/ci-progress";
  assert.equal(reporter.liveEndpoint(origin, audience), true);
  for (const value of [
    undefined,
    "http://localhost",
    "https://user@ci.example.org",
    origin + "/x",
    "https://other.example.org"
  ])
    assert.equal(reporter.liveEndpoint(value, audience), false);
});

test("the first deployment step requests separate start and finish identities without forwarding runner access", async t => {
  const { notify } = require("../../scripts/ci/deployment-notice.cjs");
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url: new URL(url), ...options });
    return { ok: true, json: async () => ({ value: "signed-notice" }) };
  });
  const env = {
    UPDATE_NOTICE_ORIGIN: "https://production.example",
    ACTIONS_ID_TOKEN_REQUEST_URL: "https://runner.actions.githubusercontent.com/identity",
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: "runner",
    GITHUB_SHA: sha
  };
  for (const action of ["start", "finish"]) {
    await notify(action, env);
    const [issuer, notice] = calls.splice(0);
    assert.equal(issuer.url.searchParams.get("audience"), notice.url.href);
    assert.equal(notice.url.href, env.UPDATE_NOTICE_ORIGIN + "/api/system/ci-progress/deployment/" + action);
    assert.equal(issuer.headers.Authorization, "Bearer runner");
    assert.equal(notice.headers.Authorization, "Bearer signed-notice");
    assert.equal(notice.redirect, "error");
    assert.equal(issuer.redirect, "error");
    assert.deepEqual(JSON.parse(notice.body), { sha });
  }
  await assert.rejects(notify("start", { ...env, UPDATE_NOTICE_ORIGIN: "http://example.org" }));
  assert.equal(calls.length, 0);
});
