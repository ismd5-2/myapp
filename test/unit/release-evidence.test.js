require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { spawnSync } = require("node:child_process");
const identity = require("../../services/releaseIdentity");
const smoke = require("../../services/releaseSmoke");
const ProviderSmoke = require("../../models/ProviderSmoke");
const incidents = require("../../services/incidents");
const { requestJson } = require("../../services/authHttp");
const app = require("../../package.json");

test("R2 bounds streamed, oversized, malformed and slow provider responses", async () => {
  const closed = Promise.withResolvers();
  const server = http.createServer((req, res) => {
    if (req.url === "/large") {
      res.writeHead(200, { "content-length": 70000 });
      res.end("x".repeat(70000));
    } else if (req.url === "/chunked") {
      res.write("x".repeat(40000));
      res.end("x".repeat(40000));
    } else if (req.url === "/slow") {
      req.once("close", () => closed.resolve(true));
      res.write('{"ok":');
      // No final chunk: the request deadline must abort a body already being read.
    } else if (req.url === "/utf8") {
      res.end(Buffer.from([0xff]));
    } else if (req.url === "/invalid") {
      res.end("<html>");
    } else {
      res.writeHead(400);
      res.end('{"error":"invalid_grant"}');
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    for (const path of ["/large", "/chunked"])
      await assert.rejects(requestJson(base + path), /provider_response_too_large/);
    await assert.rejects(requestJson(base + "/invalid"), /provider_invalid_json/);
    await assert.rejects(requestJson(base + "/utf8"));
    const start = Date.now();
    await assert.rejects(requestJson(base + "/slow", {}, { timeoutMs: 100 }));
    assert.ok(Date.now() - start < 2000);
    const signal = AbortSignal.timeout(2000);
    const deadline = new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("slow provider connection did not close")), {
        once: true
      });
    });
    assert.equal(await Promise.race([closed.promise, deadline]), true);
    assert.deepEqual(await requestJson(base + "/oauth"), {
      status: 400,
      ok: false,
      data: { error: "invalid_grant" }
    });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test("R2 requires exact identity, environment, verified browser source and freshness", async t => {
  const env = { sha: process.env.RELEASE_SHA, node: process.env.NODE_ENV };
  const configs = globalThis.configs;
  const sha = "a".repeat(40);
  process.env.NODE_ENV = "production";
  process.env.RELEASE_SHA = sha;
  globalThis.configs = { site_url: "https://example.test" };
  const rows = ["browser_ci", "browser_public"].map(provider => ({
    _id: provider,
    item: {
      provider,
      status: "pass",
      source: "github-ci",
      environment: "production",
      coreVersion: app.version,
      releaseSha: sha,
      completedAt: new Date(),
      details: { verified: true }
    }
  }));
  t.mock.method(ProviderSmoke, "aggregate", async () => rows);
  let captured;
  t.mock.method(incidents, "capture", async payload => {
    captured = payload;
  });
  try {
    assert.equal((await smoke.snapshot()).ready, true);
    globalThis.configs.login_google_enabled = true;
    assert.equal(smoke.state().google_oauth.enabled, true);
    assert.equal(smoke.state().google_oauth.configured, false);
    assert.equal((await smoke.snapshot()).ready, false);
    globalThis.configs.login_google_enabled = false;
    for (const [field, value] of [
      ["releaseSha", "b".repeat(40)],
      ["environment", "test"],
      ["source", "manual"],
      ["completedAt", new Date(Date.now() - smoke.FRESH_MS - 1000)],
      ["completedAt", new Date(Date.now() + 60000)]
    ]) {
      const old = rows[0].item[field];
      rows[0].item[field] = value;
      assert.equal((await smoke.snapshot()).ready, false, field);
      rows[0].item[field] = old;
    }
    rows[0].item.status = "fail";
    assert.equal((await smoke.gate()).state, "failed");
    assert.equal(captured.error.code, "failed");
    rows[0].item.status = "pass";
    delete process.env.RELEASE_SHA;
    assert.equal(identity.current().identity, "unknown");
    assert.equal((await smoke.gate()).ready, false);
    assert.equal(captured.error.code, "unknown");
    await assert.rejects(smoke.recordBrowserCi({ status: "pass", releaseSha: sha }));
    process.env.RELEASE_SHA = "b".repeat(40);
    assert.throws(() => identity.assertExpected(sha), /release_identity_mismatch/);
    await assert.rejects(smoke.recordBrowserPublic({ status: "pass", releaseSha: sha }));
  } finally {
    globalThis.configs = configs;
    if (env.sha === undefined) delete process.env.RELEASE_SHA;
    else process.env.RELEASE_SHA = env.sha;
    if (env.node === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = env.node;
  }
});

// A host installation can select its GitHub App even when the test token is absent.
// Restrict PHP to the checkout and keep its HTTP stream wrapper offline.
const verifierArgs = [
  "-n",
  "-d",
  "open_basedir=" + require("node:path").resolve(__dirname, "../../scripts"),
  "-d",
  "allow_url_fopen=0",
  "-d",
  "display_errors=stderr"
];
const phpAvailable = spawnSync("php", ["-v"]).status === 0;
test(
  "R2 verifies actual workflow metadata and required job steps before PASS",
  { skip: !phpAvailable && "PHP verifier runs on Ubuntu CI/VPS" },
  () => {
    const sha = "a".repeat(40);
    const now = Math.floor(Date.now() / 1000);
    const run = {
      id: 123,
      run_attempt: 2,
      display_title: "Full CI " + sha,
      path: ".github/workflows/full-ci.yml",
      head_branch: "main",
      repository: { full_name: "previous-user/widget", id: 78102345 },
      event: "workflow_dispatch",
      status: "completed",
      conclusion: "success",
      updated_at: new Date().toISOString()
    };
    const jobs = {
      total_count: 1,
      jobs: [
        {
          name: "Full regression checks",
          run_id: 123,
          run_attempt: 2,
          status: "completed",
          conclusion: "success",
          steps: ["Validate release checkout", "Run full checks", "Run production public browser smoke"].map(name => ({
            name,
            conclusion: "success"
          }))
        }
      ]
    };
    function verify(r, j) {
      return spawnSync(
        "php",
        [
          ...verifierArgs,
          "-r",
          'require "scripts/verify-release-evidence.php"; $x=json_decode(stream_get_contents(STDIN),true); echo json_encode(verifyReleaseEvidence($x["run"],$x["jobs"],$x["sha"],"previous-user/widget",$x["now"]));'
        ],
        {
          cwd: require("node:path").resolve(__dirname, "../.."),
          input: JSON.stringify({ run: r, jobs: j, sha, now }),
          encoding: "utf8"
        }
      );
    }
    assert.equal(JSON.parse(verify(run, jobs).stdout).status, "pass");
    assert.notEqual(verify({ ...run, repository: { ...run.repository, id: 987654321 } }, jobs).status, 0);
    const suite = (name, attempt, steps, conclusion = "success") => ({
      name,
      run_id: 123,
      run_attempt: attempt,
      status: "completed",
      conclusion,
      steps: steps.map(name => ({ name, conclusion }))
    });
    const split = [
      suite("Full CI / release", 1, ["Validate release checkout", "Reuse verified result"]),
      suite("Full CI / integration", 1, ["Validate release checkout", "Execute checks"], "failure"),
      suite("Full CI / integration", 2, ["Validate release checkout", "Execute checks"]),
      suite("Full CI / browser", 1, ["Validate release checkout", "Execute checks"]),
      suite("Full CI / production-smoke", 1, ["Validate release checkout", "Run production public browser smoke"]),
      suite("Plan Full CI", 1, ["Select suites and verify previous results"]),
      suite("Full regression checks", 2, ["Run full checks"])
    ];
    const splitResult = jobs => JSON.parse(verify(run, { total_count: jobs.length, jobs }).stdout).status;
    assert.equal(splitResult(split), "pass");
    assert.equal(splitResult(split.filter(job => job.name !== "Full CI / production-smoke")), "fail");
    assert.equal(
      splitResult(split.filter(job => job.name !== "Full CI / integration" || job.run_attempt !== 2)),
      "fail"
    );

    assert.equal(JSON.parse(verify({ ...run, event: "schedule" }, jobs).stdout).status, "pass");
    for (const patch of [
      { display_title: "Full CI " + "b".repeat(40) },
      { status: "in_progress" },
      { path: ".github/workflows/ci.yml" },
      { head_branch: "feature" },
      { repository: { full_name: "someone/widget" } },
      { repository: { full_name: "past-team/widget" } },
      { updated_at: new Date((now - 8 * 86400) * 1000).toISOString() }
    ])
      assert.notEqual(verify({ ...run, ...patch }, jobs).status, 0);
    assert.equal(JSON.parse(verify({ ...run, conclusion: "failure" }, jobs).stdout).status, "fail");
    assert.equal(
      JSON.parse(verify({ ...run, conclusion: "cancelled" }, { total_count: 0, jobs: [] }).stdout).status,
      "fail"
    );
    jobs.jobs[0].steps[2].conclusion = "skipped";
    assert.equal(JSON.parse(verify(run, jobs).stdout).status, "fail");
    jobs.total_count = 2;
    assert.notEqual(verify(run, jobs).status, 0);
  }
);

test("routine deploy retains identity/provider checks without Full CI dispatch", () => {
  const source = require("node:fs").readFileSync(require("node:path").resolve(__dirname, "../../deploy.sh"), "utf8");
  const functionBody = source.slice(
    source.indexOf("verify_release_evidence() {"),
    source.indexOf("normalize_source_permissions()")
  );
  function invoke(workflow, dockerStatus, phpStatus) {
    return spawnSync(
      "bash",
      [
        "-c",
        functionBody +
          "\nSERVICE=app; NEW_COMMIT=" +
          "a".repeat(40) +
          '; docker() { echo "docker:$*"; return ' +
          dockerStatus +
          '; }; php() { echo "php:$*"; return ' +
          phpStatus +
          "; }; verify_release_evidence"
      ],
      {
        encoding: "utf8",
        env: { ...process.env, ISMD5_DEPLOY_WORKFLOW: workflow }
      }
    );
  }
  const manual = invoke("", 0, 0);
  assert.equal(manual.status, 0);
  assert.match(manual.stdout, /deploy-check --sha a{40}/);
  assert.doesNotMatch(manual.stdout, /php:/);
  assert.doesNotMatch(invoke("1", 0, 0).stdout, /php:/);
  const providerFail = invoke("", 1, 0);
  assert.notEqual(providerFail.status, 0);
  assert.doesNotMatch(providerFail.stdout, /php:/);
  assert.equal(invoke("", 0, 1).status, 0);
});

test(
  "R2 manual dispatch with no host token fails explicitly without recording evidence",
  { skip: !phpAvailable },
  () => {
    const result = spawnSync(
      "php",
      [...verifierArgs, "scripts/verify-release-evidence.php", "dispatch", "a".repeat(40)],
      {
        cwd: require("node:path").resolve(__dirname, "../.."),
        encoding: "utf8",
        env: {
          UPDATE_GITHUB_REPOSITORY: process.env.UPDATE_GITHUB_REPOSITORY,
          UPDATE_GITHUB_REPOSITORY_ID: process.env.UPDATE_GITHUB_REPOSITORY_ID,
          UPDATE_GITHUB_TOKEN_FILE: "/tmp/nonexistent-ismd5-test-token"
        }
      }
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /github_evidence_token_missing/);
  }
);
