require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const sha = "a".repeat(40);
const phpAvailable = spawnSync("php", ["-v"]).status === 0;

test("Full CI and release recorder prefer the configured GitHub App rather than an obsolete read token", () => {
  const ci = fs.readFileSync(path.join(root, "scripts/system-ci.php"), "utf8");
  const evidence = fs.readFileSync(path.join(root, "scripts/verify-release-evidence.php"), "utf8");
  assert.equal((ci.match(/=> releaseEvidenceWorkflowApi\(\$path, (?:source: |\$body, )\$source\)/g) || []).length, 2);
  assert.match(evidence, /if \(releaseCiUsesGithubApp\(\)\)/);
  assert.match(evidence, /return productionReleaseApi\('release_evidence', \$path, \$body, \$source\);/);
  assert.match(evidence, /=> releaseEvidenceWorkflowApi\(\$path, \$body, \$source\)/);
  const recorder = evidence.slice(evidence.indexOf("function releaseEvidenceMain"));
  assert.match(recorder, /\$api\('\/actions\/runs\/' \. \$id\)/);
  assert.match(recorder, /\$api\('\/actions\/workflows\/full-ci\.yml\/runs\?/);
  assert.match(recorder, /\$api\('\/actions\/workflows\/full-ci\.yml\/dispatches'/);
});

test("CI permissions reuse updates.read/write and forbid users from requesting CI", () => {
  const permissions = require("../../services/adminPermissions");
  const admin = require("../../middleware/admin");
  assert.equal(permissions.forRequest({ originalUrl: "/api/admin/system/updates/ci", method: "GET" }), "updates.read");
  assert.equal(
    permissions.forRequest({ originalUrl: "/api/admin/system/updates/ci", method: "POST" }),
    "updates.write"
  );
  let status;
  admin(
    { originalUrl: "/api/admin/system/updates/ci", method: "POST", user: { role: "user" } },
    {
      apiError(code) {
        status = code;
      }
    },
    () => assert.fail("user was allowed")
  );
  assert.equal(status, 403);
  const service = require("../../services/systemUpdates");
  assert.equal(service.allowed("ci-run " + sha), true);
  assert.equal(service.allowed("ci-status"), true);
  assert.equal(service.allowed("ci-run " + sha + " 123 2"), true);
  assert.equal(service.allowed("ci-run " + sha + " 123;id 2"), false);
  for (const value of [
    "ci-run HEAD",
    "ci-run " + sha + ";id",
    "ci-run " + sha.toUpperCase(),
    "ci-run",
    "ci-status; id"
  ])
    assert.equal(service.allowed(value), false);
});

test(
  "Full CI host dispatch deduplicates requests, separates SHAs and never borrows old PASS",
  { skip: !phpAvailable },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "system-ci-"));
    try {
      const result = spawnSync("php", ["test/fixtures/system-ci.php"], {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, SYSTEM_CI_STATE_FILE: path.join(dir, "ci.json") }
      });
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /host CI assertions passed/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test("Full CI UI sends one test request, renders status and cleans up socket subscriptions", async () => {
  const elements = [];
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.isConnected = true;
      this.children = [];
      this.events = {};
      this.style = {};
      this.dataset = {};
      this.attributes = {};
      this.classList = { add() {}, remove() {}, toggle() {} };
      elements.push(this);
    }
    append(...nodes) {
      this.children.push(...nodes);
    }
    prepend(...nodes) {
      this.children.unshift(...nodes);
    }
    replaceChildren(...nodes) {
      this.children = nodes;
    }
    setAttribute(name, value) {
      this.attributes[name] = value;
    }
    getAttribute(name) {
      return this.attributes[name];
    }
    after() {}
    close() {}
    closest() {
      return null;
    }
    querySelectorAll() {
      return [];
    }
    addEventListener(event, fn) {
      this.events[event] = fn;
    }
  }
  const requests = [];
  const listeners = new Map();
  const socket = {
    connected: false,
    on(name, fn) {
      listeners.set(name, fn);
    },
    off(name) {
      listeners.delete(name);
    },
    emit() {}
  };
  const state = {
    fullCi: { available: true, sha, repository: "old-user/widget", status: "not_run" }
  };
  const App = {
    ...require("../helpers/frontend-i18n").frontendApp,
    socket,
    formatDateTime: value => value,
    toast() {},
    ensureRecentAuth: async () => true,
    request: async (url, options) => {
      requests.push({ url, options });
      return {
        data:
          options?.method === "POST" ? { started: true, fullCi: { available: true, sha, status: "requested" } } : state
      };
    }
  };
  const context = { AbortController, window: { App }, App, document: { createElement: tag => new Element(tag) } };
  vm.runInNewContext(fs.readFileSync(path.join(root, "admin-assets/js/admin-github-center.js"), "utf8"), context);
  const cleanup = context.window.renderAdminFullCi(new Element("panel"), { vi: true, canWrite: true });
  const githubLink = elements.find(el => el.tag === "a" && el.rel === "noopener noreferrer" && "hidden" in el);
  assert.equal(githubLink.hidden, true, "link must be hidden until production config loads");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(githubLink.hidden, false);
  assert.ok(
    elements.some(
      el => el.tag === "a" && el.href === "https://github.com/old-user/widget/actions/workflows/full-ci.yml"
    )
  );
  const run = elements.find(el => el.tag === "button" && el.textContent === "Chạy Full CI");
  assert.ok(run);
  assert.equal(run.disabled, false);
  await run.events.click();
  const post = requests.filter(r => r.options?.method === "POST");
  assert.equal(post.length, 1);
  assert.equal(post[0].url, "/api/admin/system/updates/ci");
  assert.equal(post[0].options.body.confirm, "FULL_CI");
  assert.equal(run.disabled, true);
  assert.ok(elements.some(el => String(el.textContent).includes("Đã yêu cầu, đang chờ GitHub")));
  listeners.get("system:updates:meta")({
    fullCi: { available: false, sha, status: "unavailable", reason: "token_missing" }
  });
  assert.equal(run.disabled, true);
  assert.ok(elements.some(el => String(el.textContent).includes("quyền Actions đọc/ghi")));
  listeners.get("system:updates:meta")({
    fullCi: {
      available: true,
      sha,
      status: "completed",
      conclusion: "failure",
      repository: "old-user/widget",
      retryable: true,
      runId: 12,
      attempt: 2,
      url: "https://github.com/old-user/widget/actions/runs/12",
      failures: [
        {
          job: "Full regression checks",
          step: "<script>Run full checks</script>",
          conclusion: "failure",
          url: "https://github.com/old-user/widget/actions/runs/12/job/100"
        }
      ]
    }
  });
  const errors = elements.find(el => el.className === "text-danger fs-7 mt-3 text-break");
  assert.match(errors.children[0].children[0].textContent, /<script>Run full checks<\/script> · Thất bại/);
  assert.equal(errors.children[0].children[1].href, "https://github.com/old-user/widget/actions/runs/12/job/100");
  const retry = elements.find(el => el.tag === "button" && el.textContent === "Chạy lại job lỗi");
  assert.ok(retry);
  assert.equal(retry.disabled, false);
  await retry.events.click();
  assert.equal(requests.at(-1).options.body.retry.runId, 12);
  assert.equal(requests.at(-1).options.body.retry.attempt, 2);
  listeners.get("system:updates:meta")({
    fullCi: {
      available: true,
      sha: "b".repeat(40),
      status: "not_run",
      previousFailure: { runId: 12, attempt: 2, sha }
    }
  });
  assert.equal(retry.disabled, false);
  assert.equal(retry.hidden, false);
  assert.ok(elements.some(el => String(el.textContent).includes("làm mốc")));
  listeners.get("system:updates:meta")({
    fullCi: {
      available: true,
      sha,
      status: "completed",
      conclusion: "failure",
      url: "https://github.com/past-team/widget/actions/runs/12",
      failures: [
        {
          job: "Old repository",
          step: "Old run",
          conclusion: "failure",
          url: "https://github.com/past-team/widget/actions/runs/12/job/100"
        }
      ]
    }
  });
  assert.equal(errors.children[0].children.length, 1);
  listeners.get("system:updates:meta")({
    fullCi: { available: true, sha, status: "completed", conclusion: "failure", failureDetailsUnavailable: true }
  });
  assert.match(errors.children[0].textContent, /Chưa lấy được bước lỗi/);
  listeners.get("system:updates:meta")({
    fullCi: { available: true, sha, status: "completed", conclusion: "success" }
  });
  assert.equal(errors.children.length, 0);
  cleanup();
  assert.equal(listeners.size, 0);
});

test("Full CI only reuses verified successful suites with unchanged inputs for a corrected SHA", () => {
  const { plan } = require("../../scripts/full-ci-resume");
  const target = "b".repeat(40);
  const fingerprint = "c".repeat(64);
  const env = {
    TARGET_SHA: target,
    RESUME_RUN: "12",
    GITHUB_REPOSITORY: "sample-team/widget",
    GITHUB_REPOSITORY_ID: "78102345",
    GITHUB_SHA: target,
    GITHUB_REF: "refs/heads/main",
    GITHUB_RUN_ID: "13",
    PRODUCTION: "true",
    RUNNER_BACKEND: "hosted"
  };
  const run = {
    id: 12,
    path: ".github/workflows/full-ci.yml",
    head_branch: "main",
    event: "workflow_dispatch",
    status: "completed",
    conclusion: "failure",
    run_attempt: 2,
    updated_at: new Date().toISOString(),
    head_sha: sha,
    display_title: "Full CI " + sha,
    repository: { id: 78102345 }
  };
  const job = (suite, conclusion, attempt, step = "Execute checks") => ({
    name: "Full CI / " + suite,
    run_id: 12,
    run_attempt: attempt,
    status: "completed",
    conclusion,
    steps: ["Validate release checkout", "Full CI runner " + fingerprint, step].map(name => ({ name, conclusion }))
  });
  const jobs = [
    job("integration", "success", 1),
    job("integration", "failure", 2),
    job("browser", "success", 1, "Reuse verified result"),
    job("release", "success", 1),
    job("production-smoke", "success", 1)
  ];
  const evaluate = ({ paths = "", candidate = run, count = jobs.length, revised = "" } = {}) =>
    plan(env, (command, args) => {
      if (command === "gh")
        return JSON.stringify(args[1].includes("/jobs?") ? { total_count: count, jobs } : candidate);
      if (args[0] === "fetch") return "";
      return args.includes("-z") ? paths : revised;
    });
  assert.deepEqual(evaluate({ paths: "test/integration/example.test.js\0" }), {
    suites: ["release", "integration", "browser", "production-smoke"],
    reuse: { browser: fingerprint }
  });
  assert.deepEqual(evaluate({ paths: "services/auth.js\0" }).reuse, {});
  assert.deepEqual(evaluate({ paths: "test/helpers/env.js\0" }).reuse, {});
  assert.deepEqual(evaluate({ paths: "test/integration/example.test.js\0", count: 99 }).reuse, {});
  assert.deepEqual(evaluate({ revised: ".github/workflows/full-ci.yml" }).reuse, {});
  assert.deepEqual(evaluate({ candidate: { ...run, repository: { id: 123 } } }).reuse, {});
  assert.deepEqual(evaluate().reuse, { release: fingerprint, browser: fingerprint });
});
