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
  assert.equal((ci.match(/\$api \?\?= 'releaseEvidenceWorkflowApi';/g) || []).length, 2);
  assert.match(evidence, /if \(releaseCiUsesGithubApp\(\)\)/);
  assert.match(evidence, /return productionReleaseApi\('release_evidence', \$path, \$body\);/);
  assert.equal((evidence.match(/releaseEvidenceWorkflowApi\('\/actions\//g) || []).length, 4);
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
  const documentListeners = new Map();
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
    available: true,
    fullCi: { available: true, sha, status: "not_run" },
    production: {
      repository: "issmd5/myapp",
      runs: []
    }
  };
  const setup = (repository, revision = 1) => ({
    version: 2,
    revision,
    observedAt: Date.now(),
    identity: { status: "current", configuredName: repository, canonicalName: repository },
    setup: { repository, activeRepository: repository, status: "active", appConfigured: true }
  });
  const App = {
    ...require("../helpers/frontend-i18n").frontendApp,
    socket,
    ui: {
      snapshotTable: () => ({ setItems: async () => {}, destroy() {} })
    },
    formatDateTime: value => value,
    toast() {},
    ensureRecentAuth: async () => true,
    request: async (url, options) => {
      requests.push({ url, options });
      if (url.endsWith("/github/config")) return { data: setup("issmd5/myapp") };
      return {
        data:
          options?.method === "POST" ? { started: true, fullCi: { available: true, sha, status: "requested" } } : state
      };
    }
  };
  const context = {
    AbortController,
    DOMException,
    URLSearchParams,
    location: { search: "?tab=updates" },
    window: { App },
    App,
    setTimeout,
    clearTimeout,
    document: {
      createElement: tag => new Element(tag),
      addEventListener: (name, callback) => documentListeners.set(name, callback),
      removeEventListener: name => documentListeners.delete(name)
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, "admin-assets/js/admin-updates.js"), "utf8"), context);
  const cleanup = context.window.renderSystemUpdates(new Element("panel"), true, {
    canWrite: true,
    canManageSecrets: true
  });
  const repositoryField = elements.find(el => el.id === "production-update-repository");
  const githubLink = elements.find(el => el.tag === "a" && el.rel === "noopener noreferrer" && "hidden" in el);
  assert.equal(repositoryField.value, "", "must not flash the old repository before loading");
  assert.equal(githubLink.hidden, true, "link must be hidden until production config loads");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(repositoryField.value, "issmd5/myapp");
  assert.equal(githubLink.hidden, false);
  assert.ok(
    elements.some(el => el.tag === "a" && el.href === "https://github.com/issmd5/myapp/actions/workflows/full-ci.yml")
  );
  const repository = elements.find(el => el.id === "production-update-repository");
  assert.equal(repository.readOnly, false);
  repository.value = "new-owner/renamed";
  repository.events.input();
  listeners.get("system:updates:production")({ repository: "issmd5/myapp", runs: [] });
  assert.equal(repository.value, "new-owner/renamed");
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
      repository: "issmd5/myapp",
      url: "https://github.com/issmd5/myapp/actions/runs/12",
      failures: [
        {
          job: "Full regression checks",
          step: "<script>Run full checks</script>",
          conclusion: "failure",
          url: "https://github.com/issmd5/myapp/actions/runs/12/job/100"
        }
      ]
    }
  });
  const errors = elements.find(el => el.className === "text-danger fs-7 mt-3 text-break");
  assert.match(
    errors.children[0].children[0].textContent,
    /Full regression checks → <script>Run full checks<\/script> · Thất bại/
  );
  assert.equal(errors.children[0].children[1].href, "https://github.com/issmd5/myapp/actions/runs/12/job/100");
  listeners.get("system:updates:meta")({
    fullCi: {
      available: true,
      sha,
      status: "completed",
      conclusion: "failure",
      url: "https://github.com/isrsa/myapp/actions/runs/12",
      failures: [
        {
          job: "Old repository",
          step: "Old run",
          conclusion: "failure",
          url: "https://github.com/isrsa/myapp/actions/runs/12/job/100"
        }
      ]
    }
  });
  assert.equal(errors.children[0].children.length, 1);
  listeners.get("system:updates:setup")(setup("next-owner/myapp", 2));
  assert.equal(
    githubLink.href,
    "https://github.com/next-owner/myapp/actions/workflows/full-ci.yml",
    "switching the activated repository must update the link without a page reload"
  );
  listeners.get("system:updates:setup")(setup("issmd5/myapp", 3));
  assert.equal(
    githubLink.href,
    "https://github.com/issmd5/myapp/actions/workflows/full-ci.yml",
    "unrelated CI payload cannot change the production workflow link"
  );
  assert.ok(
    elements.some(el => el.tag === "a" && el.href === "https://github.com/issmd5/myapp/actions/workflows/full-ci.yml")
  );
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
  assert.equal(documentListeners.size, 0);
});
