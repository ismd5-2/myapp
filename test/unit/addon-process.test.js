const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const runner = require("../../services/addons/processRunner");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");

test(
  "R6 disposable process reaps CPU loops, heap exhaustion, hanging sockets and leaked timers while core responds",
  { timeout: 60000 },
  async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "r6-process-"));
    const definition = (await pkg.inspect(await example("process-probe"))).manifest;
    const hanging = Promise.withResolvers();
    const server = http.createServer((req, res) => {
      if (req.url === "/hang") return hanging.resolve(); // Real socket with no response.
      res.end("core-alive");
    });
    const sockets = new Set();
    server.on("connection", socket => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const source = `module.exports=()=>({api:async r=>{
    if(r.fault==="cpu") { while(true) {} }
    if(r.fault==="heap") { const a=[]; while(true) a.push(new Array(100000).fill(Math.random())); }
    if(r.fault==="network") return new Promise(()=>require("node:http").get("http://127.0.0.1:${port}/hang",()=>{}));
    if(r.fault==="timer") { setInterval(()=>{},1); process.on("warning",()=>{}); return {ok:true}; }
    if(r.fault==="denied") return require("node:fs").readFileSync("/etc/passwd","utf8");
    return {ok:true};
  }});`;
    try {
      await fs.writeFile(path.join(root, definition.native.entry), source);
      for (const fault of ["cpu", "heap", "network", "denied", "timer"]) {
        let done = false;
        // The timer case must return successfully before cleanup is checked.
        const options = fault === "timer" ? {} : { timeoutMs: 1200 };
        const work = runner
          .run(root, definition, { fault }, options)
          .then(
            value => {
              assert.equal(fault, "timer");
              assert.deepEqual(value, { ok: true });
            },
            error => {
              assert.notEqual(fault, "timer");
              assert.ok([429, 500, 504].includes(error.statusCode));
            }
          )
          .finally(() => {
            done = true;
          });
        try {
          assert.equal(runner.active(), 1, fault + ": child must own the slot");
          if (fault === "network") {
            await Promise.race([hanging.promise, work]);
            assert.equal(done, false, "child must reach the hanging socket");
          }
          assert.equal(await (await fetch(`http://127.0.0.1:${port}/health`)).text(), "core-alive");
          if (fault === "network") assert.equal(done, false, "core must respond while the child is blocked");
        } finally {
          await work;
        }
        assert.equal(done, true);
        assert.equal(runner.active(), 0, fault + ": child must be reaped before releasing the slot");
        assert.deepEqual(await runner.run(root, definition), { ok: true });
      }
      const work = runner.run(root, definition, { fault: "cpu" });
      runner.cancel(definition.id);
      await assert.rejects(work, error => error.statusCode === 409);
      assert.equal(runner.active(), 0);
    } finally {
      runner.stop();
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => server.close(resolve));
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);

test("R6 process declarations are opt-in and cannot claim a native homepage", async () => {
  const definition = (await pkg.inspect(await example("process-probe"))).manifest;
  assert.equal(definition.native.execution, "process");
  assert.throws(() => pkg.manifest({ ...definition, native: { ...definition.native, execution: "sandbox" } }));
  assert.throws(() => pkg.manifest({ ...definition, native: { ...definition.native, homepage: "api" } }));
  assert.ok(!(await example.list()).some(item => item.id === "process-probe"));
});

test("R6 cached native packages still require the current native trust grant", async t => {
  const definition = (await pkg.inspect(await example("process-probe"))).manifest;
  t.mock.method(require("../../models/AddonTrust"), "findById", () => ({
    lean: async () => ({ allowNative: false, revokedAt: null })
  }));
  await assert.rejects(
    require("../../services/addons/replicas").ensure({
      _id: definition.id,
      manifest: definition,
      digest: "a".repeat(64),
      trust: { source: "checksum", contentDigest: "b".repeat(64), allowNative: true }
    }),
    error => error.i18nKey === "addons.native_trust_required"
  );
});
