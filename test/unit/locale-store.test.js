const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const store = require("../../services/localeStore");
test("file locales persist, import before cleanup, preserve edits, reject concurrent writer and fail closed", () => {
  const previous = process.env.LOCALES_RUNTIME_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "locale-store-"));
  process.env.LOCALES_RUNTIME_DIR = dir;
  try {
    const legacy = [
      { key: "language_vi", value: { code: "vi", name: "Vietnamese", messages: { login: "Đăng nhập mới" } } },
      { key: "language_keys", value: [{ key: "custom.x", values: { vi: "X", en: "Y" } }] }
    ];
    assert.equal(store.importLegacy(legacy).length, 2);
    assert.equal(store.read().languages.vi.messages.login, "Đăng nhập mới");
    store.update(state => {
      state.languages.vi.messages.login = "Edited";
    });
    store.importLegacy(legacy);
    assert.equal(store.read().languages.vi.messages.login, "Edited");
    assert.equal(store.read().keys.length, 1);
    const child = spawnSync(
      process.execPath,
      ["-e", 'console.log(require("./services/i18n").translate("vi", "login"))'],
      { cwd: path.join(__dirname, "../.."), encoding: "utf8" }
    );
    assert.equal(child.status, 0);
    assert.equal(child.stdout.trim(), "Edited");
    fs.writeFileSync(path.join(dir, ".write-lock"), "");
    assert.throws(() => store.update(() => {}), { statusCode: 409 });
    assert.equal(store.read().languages.vi.messages.login, "Edited");
    fs.unlinkSync(path.join(dir, ".write-lock"));
    assert.throws(
      () =>
        store.update(() => {
          throw new Error("write failed");
        }),
      /write failed/
    );
    assert.equal(store.read().languages.vi.messages.login, "Edited");
    fs.writeFileSync(path.join(dir, "managed.json"), "{bad");
    assert.throws(() => store.read());
    assert.throws(() => store.importLegacy(legacy));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    if (previous === undefined) delete process.env.LOCALES_RUNTIME_DIR;
    else process.env.LOCALES_RUNTIME_DIR = previous;
  }
});
