"use strict";
(() => {
  const SCHEMA_VERSION = 1,
    SENSITIVE = /token|secret|pass(word)?|authorization|cookie|jwt|otp|credential|private.?key/i;
  const RESERVED = /(?:theme|draft|editor|pending|idempoten|checkout|wallet|payment)/i;
  const t = key => App.t(["admin_ops", key].join("."));
  const n = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const btn = (label, action) => {
    const el = n("button", label, "btn btn-sm btn-light-primary");
    el.type = "button";
    el.addEventListener("click", () =>
      Promise.resolve()
        .then(action)
        .catch(error => App.toast(error.message, true))
    );
    return el;
  };
  const valueBytes = (key, value) => (key.length + value.length) * 2;
  function jsonValue(raw, mode, original) {
    if (mode === "text") return raw;
    const result = JSON.parse(raw);
    if (
      original !== undefined &&
      original !== null &&
      typeof original === "object" &&
      (Array.isArray(original) !== Array.isArray(result) || typeof result !== "object" || result === null)
    )
      throw new Error(t("schema_mismatch"));
    return result;
  }
  function encodeKey(key) {
    if (key instanceof Date) return { type: "date", value: key.toISOString() };
    if (typeof key === "string" || typeof key === "number") return { type: typeof key, value: key };
    if (Array.isArray(key)) return { type: "array", value: key.map(encodeKey) };
    if (ArrayBuffer.isView(key))
      return { type: "binary", value: Array.from(new Uint8Array(key.buffer, key.byteOffset, key.byteLength)) };
    if (key instanceof ArrayBuffer) return { type: "binary", value: Array.from(new Uint8Array(key)) };
    throw new Error(t("unsupported"));
  }
  function decodeKey(key) {
    if (key.type === "date") return new Date(key.value);
    if (key.type === "array") return key.value.map(decodeKey);
    if (key.type === "binary") return new Uint8Array(key.value).buffer;
    return key.value;
  }
  function serial(value) {
    if (value === undefined) return undefined;
    const seen = new Set();
    const visit = item => {
      if (
        item === null ||
        ["string", "boolean"].includes(typeof item) ||
        (typeof item === "number" && Number.isFinite(item))
      )
        return item;
      if (
        !item ||
        typeof item !== "object" ||
        (Object.getPrototypeOf(item) !== Object.prototype && !Array.isArray(item)) ||
        seen.has(item)
      )
        throw new Error(t("unsupported_value"));
      seen.add(item);
      const result = Array.isArray(item)
        ? item.map(visit)
        : Object.fromEntries(
            Object.keys(item)
              .sort()
              .map(key => [key, visit(item[key])])
          );
      seen.delete(item);
      return result;
    };
    return JSON.stringify(visit(value));
  }
  async function openDatabase(name) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const req = indexedDB.open(name),
        timeout = setTimeout(() => {
          settled = true;
          reject(new Error(t("idb_blocked")));
        }, 3000);
      req.onupgradeneeded = () => {
        req.transaction.abort();
      };
      req.onblocked = () => {
        clearTimeout(timeout);
        settled = true;
        reject(new Error(t("idb_blocked")));
      };
      req.onerror = () => {
        clearTimeout(timeout);
        if (!settled) reject(req.error);
      };
      req.onsuccess = () => {
        clearTimeout(timeout);
        if (settled) return req.result.close();
        req.result.onversionchange = () => req.result.close();
        resolve(req.result);
      };
    });
  }
  const encodeCursor = key => btoa(unescape(encodeURIComponent(JSON.stringify(key))));
  function idbPage(database, storeName, after = null) {
    return queryIdbPage(database, storeName, {
      cursor: after ? encodeCursor(after) : null,
      limit: 10,
      query: {},
      signal: new AbortController().signal
    });
  }
  async function queryIdbPage(database, storeName, { cursor, page, limit, query, numbered, signal }) {
    signal.throwIfAborted();
    const db = await openDatabase(database);
    try {
      signal.throwIfAborted();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const store = tx.objectStore(storeName);
        const rows = [];
        const text = String(query.q || "").toLocaleLowerCase();
        const start = numbered ? (page - 1) * limit : 0;
        const after = cursor ? JSON.parse(decodeURIComponent(escape(atob(cursor)))) : null;
        const keyRange = after ? IDBKeyRange.lowerBound(decodeKey(after), true) : null;
        let matches = 0;
        let total = 0;
        let hasMore = false;
        let advanced = false;
        const abort = () => tx.abort();
        signal.addEventListener("abort", abort, { once: true });
        const cleanup = () => signal.removeEventListener("abort", abort);
        tx.onabort = () => {
          cleanup();
          reject(signal.reason || tx.error || new Error(t("idb_blocked")));
        };

        if (numbered && !text) {
          const count = store.count();
          count.onsuccess = () => (total = count.result);
        }
        const request = store.openKeyCursor(keyRange);
        request.onsuccess = () => {
          const entry = request.result;
          if (!entry) return;
          if (!text && start && !advanced) {
            advanced = true;
            matches = start;
            entry.advance(start);
            return;
          }
          const key = encodeKey(entry.primaryKey);
          if (!text || JSON.stringify(key).toLocaleLowerCase().includes(text)) {
            const position = matches++;
            if (position >= start && position < start + limit) {
              const valueRequest = store.get(entry.primaryKey);
              valueRequest.onsuccess = () => {
                const value = valueRequest.result;
                let raw = null,
                  editable = true;
                try {
                  raw = serial(value);
                } catch {
                  editable = false;
                }
                rows.push({ key, value, raw, editable, keyPath: store.keyPath });
              };
            } else if (!numbered) {
              hasMore = true;
              return;
            }
          }
          if (!numbered || text || matches < start + limit) entry.continue();
        };
        tx.oncomplete = () => {
          cleanup();
          if (numbered) resolve({ items: rows, total: text ? matches : total });
          else
            resolve({
              items: rows,
              nextCursor: hasMore ? encodeCursor(rows.at(-1).key) : null
            });
        };
      });
    } finally {
      db.close();
    }
  }
  async function idbWrite(database, storeName, item, value, remove) {
    const db = await openDatabase(database);
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite"),
          store = tx.objectStore(storeName),
          key = decodeKey(item.key),
          request = store.get(key);
        tx.onabort = () => reject(tx.error || new Error(t("conflict")));
        tx.onerror = () => {};
        tx.oncomplete = resolve;
        request.onsuccess = () => {
          try {
            if (serial(request.result) !== item.raw) {
              tx.abort();
              return;
            }
            if (remove) store.delete(key);
            else {
              if (store.keyPath !== null) {
                const read = path =>
                  String(path)
                    .split(".")
                    .reduce((v, part) => v?.[part], value);
                const inline = Array.isArray(store.keyPath) ? store.keyPath.map(read) : read(store.keyPath);
                if (indexedDB.cmp(inline, key) !== 0) throw new Error(t("immutable_key"));
                store.put(value);
              } else store.put(value, key);
            }
          } catch {
            tx.abort();
          }
        };
      });
    } finally {
      db.close();
    }
  }
  window.BrowserStorageInspector = {
    SCHEMA_VERSION,
    valueBytes,
    jsonValue,
    serial,
    encodeKey,
    decodeKey,
    idbPage,
    idbWrite
  };
  window.renderBrowserStorage = async (host, { has, alive = () => true } = {}) => {
    host.dataset.browserStorageInspector = "1";
    let disposed = false,
      pager = null,
      generation = 0,
      current = "local",
      selectedDb = "",
      selectedStore = "",
      modal = null;
    const active = () => !disposed && alive() && host.isConnected;
    const selections = new Map(),
      localSources = { local: () => localStorage, session: () => sessionStorage };
    const title = n("h3", t("browser_title"), "fs-3 mb-4"),
      note = n("div", location.origin + " · " + t("browser_scope"), "alert alert-light-primary text-break");
    const status = n("p", "", "text-muted text-break");
    const tabs = n("nav", "", "nav nav-tabs flex-nowrap overflow-auto mb-4 pb-2"),
      controls = n("div", "", "d-flex flex-wrap gap-3 mb-4"),
      body = n("div");
    host.append(title, note, status, tabs, controls, body);
    const edit = async (item, save, remove) => {
      const expected = generation;
      if (SENSITIVE.test(item.label) && !(await App.confirm(t("reveal_sensitive")))) return;
      if (!active() || expected !== generation) return;
      const form = n("div"),
        mode = n("select", "", "form-select mb-3"),
        area = n("textarea", "", "form-control font-monospace mb-3");
      for (const kind of ["text", "json"]) {
        const option = n("option", kind);
        option.value = kind;
        mode.append(option);
      }
      mode.value = item.kind === "idb" ? "json" : "text";
      mode.disabled = item.kind === "idb";
      area.rows = 12;
      area.value = item.raw;
      const notice = n(
        "p",
        SENSITIVE.test(item.label) ? t("sensitive") : RESERVED.test(item.label) ? t("preserve_warning") : "",
        "text-warning text-break"
      );
      form.append(n("h4", item.label, "text-break"), notice, mode, area);
      const actions = n("div", "", "d-flex gap-3 flex-wrap mt-4");
      if (has("storage.write"))
        actions.append(
          btn(t("preview_save"), async () => {
            const value = jsonValue(area.value, mode.value, item.kind === "idb" ? item.value : undefined);
            if (
              !(await App.confirm(
                t("confirm_selected") +
                  "\n" +
                  item.label +
                  "\n" +
                  (mode.value === "json" ? JSON.stringify(value, null, 2) : area.value)
              ))
            )
              return;
            if (!active() || expected !== generation) return;
            await save(item.kind === "idb" ? value : mode.value === "json" ? JSON.stringify(value) : area.value);
            App.editors.close(form);
            await show(current);
          }),
          btn(t("delete_selected"), async () => {
            if (!(await App.confirm(t("confirm_delete_selected") + "\n" + item.label))) return;
            if (!active() || expected !== generation) return;
            await remove();
            App.editors.close(form);
            await show(current);
          })
        );
      actions.append(btn(t("close"), () => App.editors.close(form)));
      form.append(actions);
      body.append(form);
      modal = App.editors.open(form, { record: true, title: t("storage_record"), onClose: () => form.remove() });
    };
    const table = labels => {
      const wrap = n("div", "", "table-responsive"),
        table = n("table", "", "table table-row-bordered align-middle"),
        header = n("thead"),
        tr = n("tr"),
        rows = n("tbody");
      for (const label of labels) tr.append(n("th", label, "text-break"));
      header.append(tr);
      table.append(header, rows);
      wrap.append(table);
      body.append(wrap);
      return rows;
    };
    const row = (rows, values) => {
      const tr = n("tr");
      for (const value of values) {
        const cell = n("td", "", "text-break");
        value instanceof Node ? cell.append(value) : (cell.textContent = String(value ?? "—"));
        tr.append(cell);
      }
      rows.append(tr);
    };
    async function storageMetadata() {
      const result = {
        schemaVersion: SCHEMA_VERSION,
        localKeys: null,
        sessionKeys: null,
        approxLocalBytes: null,
        originUsageBytes: null,
        originQuotaBytes: null,
        indexedDatabases: null,
        cacheCount: null,
        serviceWorkers: null
      };
      try {
        result.localKeys = localStorage.length;
        result.approxLocalBytes = Object.keys(localStorage).reduce(
          (sum, key) => sum + valueBytes(key, localStorage.getItem(key) || ""),
          0
        );
      } catch {}
      try {
        result.sessionKeys = sessionStorage.length;
      } catch {}
      try {
        const estimate = await navigator.storage.estimate();
        result.originUsageBytes = Number.isFinite(estimate.usage) ? Math.round(estimate.usage) : null;
        result.originQuotaBytes = Number.isFinite(estimate.quota) ? Math.round(estimate.quota) : null;
      } catch {}
      try {
        result.indexedDatabases = (await indexedDB.databases()).length;
      } catch {}
      try {
        result.cacheCount = (await caches.keys()).length;
      } catch {}
      try {
        result.serviceWorkers = (await navigator.serviceWorker.getRegistrations()).length;
      } catch {}
      return result;
    }
    async function show(kind) {
      const expected = ++generation;
      modal?.dispose();
      modal = null;
      current = kind;
      pager?.destroy();
      pager = null;
      selections.clear();
      controls.replaceChildren();
      body.replaceChildren();
      for (const el of tabs.children) {
        const selected = el.dataset.kind === kind;
        el.classList.toggle("active", selected);
        el.setAttribute("aria-selected", String(selected));
      }
      status.textContent = t("loading");
      const info = await storageMetadata();
      if (!active() || expected !== generation) return;
      status.textContent =
        t("schema") +
        ": " +
        SCHEMA_VERSION +
        " · " +
        t("origin_usage") +
        ": " +
        (info.originUsageBytes ?? "—") +
        " / " +
        (info.originQuotaBytes ?? "—") +
        " B · localStorage ≈ " +
        (info.approxLocalBytes ?? "—") +
        " B";
      if (kind === "local" || kind === "session") {
        let source;
        try {
          source = localSources[kind]();
        } catch {
          body.append(n("p", t("permission_denied")));
          return;
        }
        const keys = Object.keys(source).sort();
        const rows = table([t("select"), t("key"), t("approx_bytes"), t("classification"), t("actions")]);
        if (has("storage.write"))
          controls.append(
            btn(t("create_record"), () => {
              const form = n("div", "", "card card-bordered p-4 mb-4"),
                key = n("input", "", "form-control mb-3"),
                value = n("textarea", "", "form-control mb-3"),
                mode = n("select", "", "form-select mb-3");
              key.placeholder = t("key");
              value.rows = 6;
              for (const type of ["text", "json"]) {
                const option = n("option", type);
                option.value = type;
                mode.append(option);
              }
              form.append(
                n("h4", t("create_record"), "fs-5"),
                key,
                mode,
                value,
                btn(t("preview_save"), async () => {
                  if (!key.value) throw new Error(t("key_required"));
                  const parsed = jsonValue(value.value, mode.value),
                    raw = mode.value === "json" ? JSON.stringify(parsed) : parsed;
                  if (!(await App.confirm(t("confirm_create") + "\n" + key.value + "\n" + raw))) return;
                  if (source.getItem(key.value) !== null) throw new Error(t("conflict"));
                  source.setItem(key.value, raw);
                  await show(kind);
                }),
                btn(t("cancel"), () => form.remove())
              );
              body.prepend(form);
            })
          );
        controls.append(
          btn(t("export_selected"), async () => {
            const data = [];
            for (const key of selections.keys()) {
              const raw = source.getItem(key);
              if (raw !== null)
                data.push({ key, value: SENSITIVE.test(key) ? "[redacted]" : raw, redacted: SENSITIVE.test(key) });
            }
            if (!data.length) throw new Error(t("select_first"));
            if (!(await App.confirm(t("confirm_export")))) return;
            const url = URL.createObjectURL(
              new Blob(
                [
                  JSON.stringify(
                    {
                      origin: location.origin,
                      storage: kind,
                      schemaVersion: SCHEMA_VERSION,
                      exportedAt: new Date().toISOString(),
                      items: data
                    },
                    null,
                    2
                  )
                ],
                { type: "application/json" }
              )
            );
            const link = n("a");
            link.href = url;
            link.download = "app-storage-selected.json";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          })
        );
        pager = App.ui.snapshotTable({
          tableId: kind === "local" ? "admin.browser-local-storage" : "admin.browser-session-storage",
          target: rows,
          items: keys,
          searchText: key => key,
          searchLabel: t("search_keys"),
          isActive: active,
          append: (items, { target }) => {
            for (const key of items) {
              const raw = source.getItem(key);
              if (raw === null) continue;
              const checkbox = n("input");
              checkbox.type = "checkbox";
              checkbox.className = "form-check-input";
              checkbox.checked = selections.has(key);
              checkbox.setAttribute("aria-label", key);
              checkbox.onchange = () => (checkbox.checked ? selections.set(key, true) : selections.delete(key));
              row(target, [
                checkbox,
                key,
                valueBytes(key, raw),
                SENSITIVE.test(key) ? t("sensitive") : RESERVED.test(key) ? t("preserve") : t("data"),
                btn(t("detail"), () =>
                  edit(
                    { label: key, raw, kind },
                    async value => {
                      if (source.getItem(key) !== raw) throw new Error(t("conflict"));
                      source.setItem(key, value);
                    },
                    async () => {
                      if (source.getItem(key) !== raw) throw new Error(t("conflict"));
                      source.removeItem(key);
                    }
                  )
                )
              ]);
            }
          },
          onError: error => App.toast(error.message, true)
        });
        await pager.ready;
      } else if (kind === "idb") {
        if (!window.indexedDB || !indexedDB.databases) {
          body.append(n("p", t("unsupported")));
          return;
        }
        const dbs = await indexedDB.databases();
        if (!active() || expected !== generation) return;
        const dbSelect = n("select", "", "form-select w-auto"),
          storeSelect = n("select", "", "form-select w-auto");
        for (const db of dbs) {
          const option = n("option", db.name);
          option.value = db.name;
          dbSelect.append(option);
        }
        dbSelect.value = dbs.some(db => db.name === selectedDb) ? selectedDb : dbs[0]?.name || "";
        controls.append(dbSelect, storeSelect);
        const populate = async () => {
          selectedDb = dbSelect.value;
          if (!selectedDb) return;
          const db = await openDatabase(selectedDb);
          const stores = Array.from(db.objectStoreNames);
          db.close();
          if (!active() || expected !== generation) return;
          storeSelect.replaceChildren(
            ...stores.map(name => {
              const option = n("option", name);
              option.value = name;
              return option;
            })
          );
          storeSelect.value = stores.includes(selectedStore) ? selectedStore : stores[0] || "";
          selectedStore = storeSelect.value;
        };
        await populate();
        if (!active() || expected !== generation || !selectedStore) return;
        const rows = table([t("key"), t("value_type"), t("actions")]);
        const load = () => {
          selectedStore = storeSelect.value;
          pager?.destroy();
          rows.replaceChildren();
          const database = selectedDb;
          const store = selectedStore;
          pager = App.ui.dataTable({
            tableId: "admin.browser-indexed-db",
            target: rows,
            mode: "cursor",
            search: true,
            searchLabel: t("search_keys"),
            isActive: active,
            fetchPage: context => queryIdbPage(database, store, context),
            append: (items, { target }) =>
              items.forEach(item =>
                row(target, [
                  JSON.stringify(item.key),
                  item.editable ? "JSON" : t("unsupported_value"),
                  item.editable
                    ? btn(t("detail"), () => {
                        return edit(
                          { ...item, label: database + " / " + store + " / " + JSON.stringify(item.key), kind: "idb" },
                          value => idbWrite(database, store, item, value, false),
                          () => idbWrite(database, store, item, null, true)
                        );
                      })
                    : "—"
                ])
              ),
            onError: error => App.toast(error.message, true)
          });
        };
        if (has("storage.write"))
          controls.append(
            btn(t("create_record"), async () => {
              const database = selectedDb,
                storeName = selectedStore,
                db = await openDatabase(database);
              const tx = db.transaction(storeName, "readonly"),
                keyPath = tx.objectStore(storeName).keyPath;
              db.close();
              const form = n("div", "", "card card-bordered p-4 mb-4"),
                key = n("input", "", "form-control mb-3"),
                value = n("textarea", "", "form-control mb-3");
              key.placeholder = t("typed_key_json");
              key.disabled = keyPath !== null;
              value.rows = 6;
              value.value = "{}";
              form.append(
                n("h4", t("create_record"), "fs-5"),
                key,
                value,
                btn(t("preview_save"), async () => {
                  const parsed = jsonValue(value.value, "json");
                  if (
                    !(await App.confirm(
                      t("confirm_create") + "\n" + database + " / " + storeName + "\n" + JSON.stringify(parsed, null, 2)
                    ))
                  )
                    return;
                  const target = await openDatabase(database);
                  try {
                    await new Promise((resolve, reject) => {
                      const tx = target.transaction(storeName, "readwrite"),
                        store = tx.objectStore(storeName);
                      tx.oncomplete = resolve;
                      tx.onabort = () => reject(tx.error || new Error(t("conflict")));
                      tx.onerror = () => {};
                      try {
                        if (keyPath !== null) store.add(parsed);
                        else store.add(parsed, JSON.parse(key.value));
                      } catch (error) {
                        tx.abort();
                        reject(error);
                      }
                    });
                  } finally {
                    target.close();
                  }
                  await show("idb");
                }),
                btn(t("cancel"), () => form.remove())
              );
              body.prepend(form);
            })
          );
        dbSelect.onchange = () => {
          selectedDb = dbSelect.value;
          selectedStore = "";
          show("idb").catch(error => App.toast(error.message, true));
        };
        storeSelect.onchange = load;
        load();
        await pager.ready;
      } else if (kind === "cache") {
        if (!window.caches) {
          body.append(n("p", t("unsupported")));
          return;
        }
        const names = await caches.keys();
        if (!active() || expected !== generation) return;
        const cacheSelect = n("select", "", "form-select w-auto");
        controls.append(cacheSelect);
        for (const name of names) {
          const option = n("option", name);
          option.value = name;
          cacheSelect.append(option);
        }
        if (has("storage.write"))
          controls.append(
            btn(t("delete_cache"), async () => {
              const name = cacheSelect.value;
              if (!name || !(await App.confirm(t("delete_cache_warning") + "\n" + name))) return;
              await caches.delete(name);
              await show("cache");
            })
          );
        const entries = n("div");
        body.append(entries);
        const load = async () => {
          const name = cacheSelect.value;
          if (!name) return;
          const cache = await caches.open(name),
            requests = await cache.keys();
          if (!active() || expected !== generation) return;
          entries.replaceChildren();
          body.replaceChildren(entries);
          const rows = table([t("request"), t("actions")]);
          pager?.destroy();
          pager = App.ui.snapshotTable({
            tableId: "admin.browser-cache-storage",
            target: rows,
            items: requests,
            searchText: request => {
              const url = new URL(request.url);
              return url.origin + url.pathname;
            },
            isActive: active,
            append: (items, { target }) =>
              items.forEach(request => {
                const url = new URL(request.url),
                  shown = url.origin + url.pathname;
                row(target, [
                  shown,
                  has("storage.write")
                    ? btn(t("delete_selected"), async () => {
                        if (!(await App.confirm(t("offline_warning") + "\n" + shown))) return;
                        await cache.delete(request);
                        await load();
                      })
                    : "—"
                ]);
              }),
            onError: error => App.toast(error.message, true)
          });
          await pager.ready;
        };
        cacheSelect.onchange = () => load().catch(error => App.toast(error.message, true));
        await load();
      } else if (kind === "sw") {
        if (!navigator.serviceWorker) {
          body.append(n("p", t("unsupported")));
          return;
        }
        const registrations = await navigator.serviceWorker.getRegistrations();
        if (!active() || expected !== generation) return;
        body.append(
          n("p", t("controller") + ": " + (navigator.serviceWorker.controller?.scriptURL || "—"), "text-break")
        );
        const rows = table([t("scope"), t("version"), t("actions")]);
        pager = App.ui.snapshotTable({
          tableId: "admin.browser-service-workers",
          target: rows,
          items: registrations,
          searchText: reg => [reg.scope, reg.active?.scriptURL || reg.waiting?.scriptURL].join(" "),
          isActive: active,
          append: (registrations, { target }) => {
            for (const reg of registrations)
              row(target, [
                reg.scope,
                reg.active?.scriptURL || reg.waiting?.scriptURL || "—",
                has("storage.write")
                  ? btn(t("unregister"), async () => {
                      if (!(await App.confirm(t("unregister_warning") + "\n" + reg.scope))) return;
                      await reg.unregister();
                      await show("sw");
                    })
                  : "—"
              ]);
          }
        });
        await pager.ready;
      } else if (kind === "diagnostic") {
        const purpose = n("input", "", "form-control"),
          label = n("input", "", "form-control"),
          ttl = n("input", "", "form-control");
        purpose.placeholder = t("purpose");
        label.placeholder = t("device_label");
        ttl.type = "number";
        ttl.min = "5";
        ttl.max = "60";
        ttl.value = "15";
        controls.append(
          label,
          purpose,
          ttl,
          btn(t("share_metadata"), async () => {
            if (!(await App.confirm(t("opt_in_warning") + "\n" + purpose.value))) return;
            await App.request("/api/admin/core/operations/browser/diagnostics", {
              method: "POST",
              body: {
                optIn: true,
                label: label.value,
                purpose: purpose.value,
                ttlMinutes: Number(ttl.value),
                metadata: await storageMetadata()
              }
            });
            await show("diagnostic");
          })
        );
        body.append(n("p", t("metadata_only"), "text-muted"));
        const rows = table([t("device_label"), t("purpose"), t("expires"), t("actions")]);
        pager = App.ui.dataTable({
          tableId: "admin.browser-diagnostics",
          target: rows,
          mode: "cursor",
          search: true,
          isActive: active,
          fetchPage: async ({ page, cursor, limit, query, signal, numbered }) => {
            const params = new URLSearchParams({
              limit,
              ...query,
              ...(numbered ? { page } : cursor ? { cursor } : {})
            });
            return (await App.request("/api/admin/core/operations/browser/diagnostics?" + params, { signal })).data;
          },
          append: (items, { target }) => {
            for (const item of items)
              row(target, [
                item.label || item.origin,
                item.purpose,
                App.formatDateTime(item.expiresAt),
                btn(t("revoke"), async () => {
                  if (!(await App.confirm(t("confirm_selected")))) return;
                  await App.request("/api/admin/core/operations/browser/diagnostics/" + item._id, { method: "DELETE" });
                  await show("diagnostic");
                })
              ]);
          }
        });
        await pager.ready;
      }
      App.ui?.mount?.(controls);
    }
    for (const kind of ["local", "session", "idb", "cache", "sw", "diagnostic"]) {
      const tab = n("a", t("browser_" + kind), "nav-link text-nowrap flex-shrink-0");
      tab.href = "#";
      tab.role = "tab";
      tab.dataset.kind = kind;
      tab.onclick = event => {
        event.preventDefault();
        show(kind).catch(error => {
          if (active()) App.toast(error.message, true);
        });
      };
      tabs.append(tab);
    }
    const changed = event => {
      if (active() && ["local", "session"].includes(current))
        status.textContent = t("storage_changed") + (event.key ? ": " + event.key : "");
    };
    window.addEventListener("storage", changed);
    const controllerChanged = () => {
      if (active() && current === "sw") show("sw").catch(error => App.toast(error.message, true));
    };
    navigator.serviceWorker?.addEventListener("controllerchange", controllerChanged);
    // Versioned metadata only: no bulk invalidation of user preferences, drafts,
    // pending payment/idempotency keys or offline caches during reconnect.
    const syncInspectorSchema = () => {
      try {
        const key = "app.admin.storage.inspector.schema";
        if (Number(sessionStorage.getItem(key)) !== SCHEMA_VERSION) sessionStorage.setItem(key, String(SCHEMA_VERSION));
      } catch {
        /* Metadata remains usable when browser storage writes are denied. */
      }
    };
    const reconnect = () => {
      if (!active()) return;
      syncInspectorSchema();
      // Refresh only the Inspector's numeric metadata. Leave its open editor,
      // user drafts/preferences and application/offline records untouched.
      const expected = generation;
      storageMetadata().then(info => {
        if (active() && expected === generation)
          status.textContent =
            t("reconnected_preserved") +
            " · v" +
            SCHEMA_VERSION +
            " · " +
            t("origin_usage") +
            ": " +
            (info.originUsageBytes ?? "—") +
            " B";
      });
    };
    App.socket?.on("connect", reconnect);
    syncInspectorSchema();
    await show("local");
    return () => {
      disposed = true;
      generation++;
      pager?.destroy();
      modal?.dispose();
      window.removeEventListener("storage", changed);
      navigator.serviceWorker?.removeEventListener("controllerchange", controllerChanged);
      App.socket?.off("connect", reconnect);
      selections.clear();
    };
  };
})();
