"use strict";
const assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

// Room sync and private session autosave are independent. Yield to the SQLite
// writer only when it actually holds the barrier. Never retry a mutation.
async function readDraft(service, account, file) {
  for (let attempt = 0; ; attempt++) {
    try {
      return (await service.read(account, file)).content;
    } catch (error) {
      if (error.statusCode !== 409 || error.i18nKey !== "code_editor.busy" || attempt >= 40) throw error;
      await delay(25);
    }
  }
}

module.exports = async function editorRoom({ directory, owner, pageFor, api, other }) {
  const service = require("../../services/codeEditor");
  const file = "together.txt";
  for (const [account, value] of [
    [owner, "original"],
    [other, "only in my personal draft"]
  ]) {
    await service.create(account, { path: file });
    await service.save(account, { ...(await service.read(account, file)), content: value });
    await service.create(account, { path: "personal.txt" });
    await service.save(account, { ...(await service.read(account, "personal.txt")), content: "unrelated" });
  }
  const first = await pageFor(0);
  const second = await pageFor(1, "vi", "dark", 390);
  const a = first.page,
    b = second.page;
  const idle = p => p.waitForSelector('[data-editor-action="refresh"]:enabled');
  const click = async (p, selector) => {
    await p.waitForSelector(selector);
    await p.$eval(selector, e => e.click());
  };
  const action = (p, name) => click(p, '[data-room-action="' + name + '"]');
  const confirm = async p => {
    await p.waitForSelector(".swal2-confirm", { visible: true });
    await click(p, ".swal2-confirm");
    await p.waitForSelector(".swal2-container", { hidden: true });
    await idle(p);
  };
  const fill = (p, name, value) =>
    p.$eval(
      '[data-room-field="' + name + '"]',
      (el, value) => {
        el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
      },
      value
    );
  const shared = async p =>
    p.evaluate(() =>
      monaco.editor
        .getEditors()
        .find(e => e.getModel()?.uri.scheme === "shared")
        ?.getValue()
    );
  const state = (p, value) => p.waitForSelector('[data-room-state="' + value + '"]', { visible: true });
  const insert = (p, word) =>
    p.evaluate(word => {
      const editor = monaco.editor.getEditors().find(e => e.getModel()?.uri.scheme === "shared");
      editor.focus();
      editor.setPosition({ lineNumber: 1, column: 1 });
      editor.trigger("keyboard", "type", { text: word });
    }, word);
  const waitFor = (p, word) =>
    p.waitForFunction(
      word =>
        monaco.editor
          .getEditors()
          .find(e => e.getModel()?.uri.scheme === "shared")
          ?.getValue()
          .includes(word),
      {},
      word
    );
  async function open(role) {
    await fill(a, "username", "editorother");
    await a.select('[data-room-field="role"]', role);
    await action(a, "create");
    await a.waitForSelector("[data-room-review]");
    const review = await a.$eval("[data-room-review]", el => el.textContent);
    assert.match(review, /original/);
    assert.doesNotMatch(review, /unrelated/);
    await confirm(a);
    await state(a, "synced");
    const code = await a.$eval('[data-room-field="code"]', el => el.value);
    assert.match(code, /^[a-f0-9]{48}$/);
    await fill(b, "invitation", code);
    await action(b, "join");
    await state(b, "synced");
    await a.waitForSelector('[data-room-online="true"]');
    assert.equal(await shared(b), "original");
    return code;
  }
  try {
    for (const p of [a, b]) {
      p.setDefaultTimeout(10500);
      await idle(p);
      await p.waitForFunction(() => window.App?.socket?.connected);
      await click(p, '[data-editor-path="together.txt"]');
      await p.waitForFunction(() => monaco.editor.getEditors()[0].getModel()?.uri.path === "/together.txt");
      await idle(p);
      await click(p, "[data-editor-room] summary");
    }
    const code = await open("edit");
    await Promise.all([insert(a, "A_"), insert(b, "B_")]);
    await Promise.all([waitFor(a, "B_"), waitFor(b, "A_")]);
    await state(a, "synced");
    await state(b, "synced");
    assert.equal(await shared(a), await shared(b));
    await a.evaluate(() =>
      monaco.editor
        .getEditors()
        .find(e => e.getModel()?.uri.scheme === "shared")
        .setPosition({ lineNumber: 1, column: 6 })
    );
    await b.waitForFunction(() => document.querySelector("[data-room-online]")?.textContent.includes("1:6"));
    await b.evaluate(() => App.socket.disconnect());
    await state(b, "offline");
    await Promise.all([insert(a, "host_"), insert(b, "khách_")]);
    await state(a, "synced");
    await b.evaluate(() => App.socket.connect());
    await Promise.all([waitFor(a, "khách_"), waitFor(b, "host_")]);
    await state(b, "synced");
    const value = await shared(a);
    assert.equal(value, await shared(b));
    for (const word of ["A_", "B_", "host_", "khách_"]) assert.equal(value.split(word).length, 2);
    assert.equal(await readDraft(service, owner, file), "original");
    assert.equal(await readDraft(service, other, file), "only in my personal draft");
    await action(a, "lock");
    await confirm(a);
    await state(b, "locked");
    await action(b, "copy");
    await b.waitForSelector(".swal2-html-container details");
    await confirm(b);
    assert.equal(await readDraft(service, other, file), value);
    assert.equal(await readDraft(service, owner, file), "original");
    assert.equal(await readDraft(service, other, "personal.txt"), "unrelated");
    await action(a, "revoke");
    await confirm(a);
    await b.waitForFunction(() => monaco.editor.getEditors().length === 1);
    assert.equal((await api(b, "/rooms/join", { id: code })).status, 403);
    await action(a, "leave");
    await confirm(a);
    await a.waitForFunction(() => monaco.editor.getEditors().length === 1);
    await open("edit");
    await b.evaluate(() => App.socket.disconnect());
    await state(b, "offline");
    await insert(b, "chưa gửi_");
    await action(a, "lock");
    await confirm(a);
    await state(a, "locked");
    await b.evaluate(() => App.socket.connect());
    await state(b, "locked_pending");
    assert.equal(await shared(a), "original");
    assert.equal(await shared(b), "chưa gửi_original");
    assert.equal(await b.$eval('[data-room-action="copy"]', el => el.disabled), true);
    const downloadPath = await fs.mkdtemp(path.join(directory, "room-download-"));
    const cdp = await b.target().createCDPSession();
    await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath });
    await action(b, "download");
    const filename = file + ".unsynced.txt";
    const deadline = Date.now() + 10000;
    while (!(await fs.readdir(downloadPath)).includes(filename) && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(await fs.readFile(path.join(downloadPath, filename), "utf8"), "chưa gửi_original");
    await cdp.detach();
    assert.equal(await readDraft(service, other, file), value);
    await action(b, "leave");
    await confirm(b);
    await b.waitForFunction(() => monaco.editor.getEditors().length === 1);
    await action(a, "leave");
    await confirm(a);
    await a.waitForFunction(() => monaco.editor.getEditors().length === 1);
    const viewCode = await open("view");
    assert.ok(
      await b.evaluate(() =>
        monaco.editor
          .getEditors()
          .find(e => e.getModel()?.uri.scheme === "shared")
          .getOption(monaco.editor.EditorOption.readOnly)
      )
    );
    assert.equal((await api(b, "/rooms/copy", { id: viewCode, revision: 0 })).status, 403);
    await insert(a, "visible");
    await waitFor(b, "visible");
    await action(a, "leave");
    await confirm(a);
    await b.waitForFunction(() => monaco.editor.getEditors().length === 1);
  } finally {
    await second.context.close();
    await first.context.close();
    for (const id of [owner, other]) {
      await fs.rm(path.join(directory, id), { recursive: true, force: true });
      await fs.rm(path.join(directory, ".workspace", id), { recursive: true, force: true });
    }
  }
};
