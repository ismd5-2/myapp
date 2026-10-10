const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const example = require("../../services/addons/example");

const directory = path.join(__dirname, "../../examples/addons/ai-voice-studio");

function router() {
  const routes = {};
  return {
    routes,
    use() {},
    get(name, fn) {
      routes["GET " + name] = fn;
    },
    post(name, fn) {
      routes["POST " + name] = fn;
    }
  };
}

function response() {
  return {
    code: 200,
    status(n) {
      this.code = n;
      return this;
    },
    set() {
      return this;
    },
    type(value) {
      this.contentType = value;
      return this;
    },
    json(value) {
      this.body = value;
      return this;
    },
    send(value) {
      this.body = value;
      return this;
    }
  };
}

test("Kokoro addon manifest, locales and ZIP example", async () => {
  assert.equal(example.has("ai-voice-studio"), true);
  const meta = await example.manifest("ai-voice-studio");
  assert.equal(meta.id, "ai-voice-studio");
  assert.equal(meta.native.routes[0].public, false);
  const vi = JSON.parse(fs.readFileSync(path.join(directory, "locales/vi.json"), "utf8"));
  const en = JSON.parse(fs.readFileSync(path.join(directory, "locales/en.json"), "utf8"));
  const keys = dict => {
    const walk = (data, prefix = "") =>
      Object.entries(data).flatMap(([key, value]) => {
        const name = prefix ? prefix + "." + key : key;
        return typeof value === "string" ? [name] : walk(value, name);
      });
    return walk(dict).sort();
  };
  assert.deepEqual(keys(vi), keys(en));
  const archive = await example("ai-voice-studio");
  assert.equal(archive.subarray(0, 2).toString(), "PK");
});

test("Kokoro addon validates request before network access", async () => {
  const endpoints = router();
  let counter = 0;
  const { externalApi } = require("../../examples/addons/ai-voice-studio/host")({
    express: { Router: () => (++counter === 3 ? endpoints : router()) },
    middleware: { auth() {} },
    mongoose: require("mongoose"),
    model: () => ({}),
    services: {}
  });
  assert.ok(externalApi);
  const invalid = response();
  await endpoints.routes["POST /speech"]({ body: { input: "", voice: "diem_trinh" } }, invalid);
  assert.equal(invalid.code, 400);
  assert.equal(invalid.body.status, "failed");
});

test("Kokoro addon private TTS proxy returns audio without exposing token", async () => {
  const previousUrl = process.env.KOKORO_VI_URL;
  const previousToken = process.env.KOKORO_VI_TOKEN;
  const previousFetch = global.fetch;
  const endpoints = router();
  let counter = 0;
  const { externalApi } = require("../../examples/addons/ai-voice-studio/host")({
    express: { Router: () => (++counter === 3 ? endpoints : router()) },
    middleware: { auth() {} },
    mongoose: require("mongoose"),
    model: () => ({}),
    services: {}
  });
  assert.ok(externalApi);
  let authorization;
  process.env.KOKORO_VI_URL = "http://127.0.0.1:18988";
  process.env.KOKORO_VI_TOKEN = "test-private-token";
  global.fetch = async (_url, options) => {
    authorization = options.headers.Authorization;
    return {
      ok: true,
      headers: { get: () => "4" },
      arrayBuffer: async () => Uint8Array.from([82, 73, 70, 70]).buffer
    };
  };
  try {
    const out = response();
    await endpoints.routes["POST /speech"](
      { body: { input: "Xin chào QuangIT!", voice: "diem_trinh", speed: 1, response_format: "wav" } },
      out
    );
    assert.equal(out.code, 200);
    assert.equal(out.body.toString(), "RIFF");
    assert.equal(out.contentType, "audio/wav");
    assert.equal(authorization, "Bearer test-private-token");
  } finally {
    if (previousUrl === undefined) delete process.env.KOKORO_VI_URL;
    else process.env.KOKORO_VI_URL = previousUrl;
    if (previousToken === undefined) delete process.env.KOKORO_VI_TOKEN;
    else process.env.KOKORO_VI_TOKEN = previousToken;
    global.fetch = previousFetch;
  }
});
