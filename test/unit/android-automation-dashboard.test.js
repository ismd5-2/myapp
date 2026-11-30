"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin/automation.js"), "utf8");
const main = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin.js"), "utf8");
const vi = require("../../locales/vi.json");
const en = require("../../locales/en.json");

class Element {
  constructor(tag, text = "") {
    this.tagName = tag.toUpperCase();
    this.textContent = text;
    this.value = "";
    this.dataset = {};
    this.attributes = {};
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.classList = { toggle() {}, add() {}, remove() {} };
  }
  get options() {
    return this.children;
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  addEventListener(name, action) {
    this.listeners[name] = action;
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  querySelectorAll(query) {
    const found = [];
    function walk(element) {
      for (const child of element.children) {
        if (!(child instanceof Element)) continue;
        if (query === "[data-script-write]" && child.dataset.scriptWrite) found.push(child);
        walk(child);
      }
    }
    walk(this);
    return found;
  }
  querySelector() {
    return null;
  }
}

function buildMock() {
  const factories = {};
  const endpoints = [];
  const actions = [];
  const panel = new Element("section");
  const ctx = {
    panel,
    loadScript: async () => {},
    node: (tag, text) => new Element(tag, text),
    button: (label, fn) => {
      const b = new Element("button", label);
      b.listeners.click = fn;
      actions.push(b);
      return b;
    },
    field: (parent, label, control) => {
      const box = new Element("div", label);
      box.append(control);
      parent.append(box);
    },
    heading: label => panel.append(new Element("h2", label)),
    hasGrant: grant => grant === "android.write",
    isActive: name => name === "automation",
    note() {},
    App: {
      t: key => key,
      editors: { open() {}, close() {} },
      media: {
        upload: () => ({
          clear() {},
          destroy() {},
          bindAction(button) {
            button.dataset.uploadAction = "1";
          }
        })
      },
      ensureRecentAuth: async () => true,
      confirm: async () => true,
      prompt: async () => "1",
      ui: {
        dataTable: options => {
          const refresh = async () => {
            const result = await options.fetchPage({ page: 1, limit: 10, query: {}, numbered: true });
            await options.append(result.items, { target: options.target, page: 1, result });
          };
          return { ready: refresh(), refresh, destroy() {} };
        }
      }
    },
    request: async uri => {
      endpoints.push(uri);
      if (uri.includes("/android-devices"))
        return {
          items: [{ id: "507f191e810c19729de860ea", name: "Test device", online: true }]
        };
      if (uri.includes("/runs")) return { items: [] };
      if (uri.includes("/android-automation")) return { items: [], hasMore: false, cursor: null };
      throw new Error("Unexpected route " + uri);
    }
  };
  vm.runInNewContext(source, {
    URLSearchParams,
    window: {
      AndroidAutomationBatchPanel: () => ({ refresh: async () => {}, cleanup() {} }),
      AndroidAutomationPackagePanel: () => ({ refresh: async () => {}, cleanup() {} }),
      AndroidAutomationTriggerPanel: () => ({ refresh: async () => {}, cleanup() {} }),
      AdminModuleRegistry: {
        define(name, fn) {
          factories[name] = fn;
        }
      }
    }
  });
  return { instance: factories.automation(ctx), panel, actions, endpoints };
}

test("S3 admin automation module registers and loads scripts, devices and run receipts", async () => {
  const mock = buildMock();
  assert.equal(typeof mock.instance.views.automation, "function");
  await mock.instance.views.automation();
  assert(mock.endpoints.some(url => url.includes("/api/admin/android-automation/?")));
  assert(mock.endpoints.some(url => url.includes("/api/admin/android-automation/runs?")));
  assert(mock.endpoints.some(url => url.endsWith("/api/admin/android-devices")));
  assert(mock.actions.some(control => control.textContent === "android_automation.save"));
  assert(mock.actions.some(control => control.textContent === "android_automation.run"));
  mock.instance.cleanup();
});

test("S3 navigation uses lazy AdminModuleRegistry and Android group with permission check", () => {
  assert(main.includes('automation: "/api/admin/assets/js/admin/automation.js"'));
  assert(main.includes('automation: "android.read"'));
  assert(main.includes('["automation", App.t("android_automation.title")]'));
  assert(main.includes('if (groups.android.tabs.some(([id]) => id === value)) return "android";'));
  assert(!source.includes("innerHTML"));
  assert(!source.includes("localStorage"));
  assert(!source.includes("sessionStorage"));
});

test("S3 labels are fully defined in both Admin Dashboard languages", () => {
  const keys = [...source.matchAll(/t\("([a-z][\w]*)"\)/g)].map(m => m[1]);
  for (const key of keys) {
    assert.equal(typeof vi.android_automation[key], "string", "missing vi." + key);
    assert.equal(typeof en.android_automation[key], "string", "missing en." + key);
  }
  assert.equal(vi.android_automation.title.length > 0, true);
  assert.equal(en.android_automation.title.length > 0, true);
});

test("S3 remains server/dashboard only with no bundled APK behavior", () => {
  assert(!source.includes("android/agent/"));
  assert(!source.includes("adb shell"));
  assert(!source.includes("Runtime.exec"));
  assert(!source.includes("new Function("));
  assert(source.includes('mode: "cursor"'));
  assert(source.includes("App.ui.dataTable"));
});
