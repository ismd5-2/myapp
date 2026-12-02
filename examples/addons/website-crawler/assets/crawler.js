/** Metronic UI: shared authenticated socket, no polling or downloaded HTML execution. */
(() => {
  async function init(root) {
    if (!root || root.dataset.crawlerReady) return;
    root.dataset.crawlerReady = "1";
    const t = key => App.addonT(root, key);
    const form = root.querySelector("[data-crawler-form]"),
      list = root.querySelector("[data-crawler-jobs]");
    const start = root.querySelector("[data-crawler-start]"),
      refresh = root.querySelector("[data-crawler-refresh]");
    const base = "/api/addons/website-crawler",
      event = "addon:website-crawler:job";
    const rows = new Map(),
      tombstones = new Map();
    let disposed = false,
      syncing = false,
      reloadAgain = false,
      epoch = 0,
      pendingId = "",
      pendingSignature = "";
    const node = (tag, text = "", classes = "") => {
      const n = document.createElement(tag);
      n.textContent = text;
      n.className = classes;
      return n;
    };
    const api = async (path, method = "GET", body) =>
      (await App.request(base + path, { method, ...(body ? { body } : {}) })).data;
    const field = name => form.elements.namedItem(name);
    const value = name => field(name).value;
    const mode = form.querySelector("[data-crawler-mode]");
    const dynamic = () => value("engine") === "chromium";
    let chromiumLimits;
    const fields = [
      ["maxPages", "crawlPages", 100, "pages", 1],
      ["maxDepth", "crawlDepth", 10, "depth", 1],
      ["maxMiB", "crawlBytes", 104857600, "bytes", 1048576]
    ];
    const httpValues = {};
    function modeChanged() {
      const isChromium = dynamic();
      for (const group of form.querySelectorAll("[data-crawler-http]")) {
        group.hidden = isChromium;
        for (const control of group.querySelectorAll("input, select, textarea")) control.disabled = isChromium;
      }
      form.querySelector("[data-crawler-chromium]").hidden = !isChromium;
      for (const [name, key, fallback, limit, scale] of fields) {
        const input = field(name);
        const httpMax = App.addonLimit(root, key, fallback);
        const chromiumMax = Math.min(httpMax, chromiumLimits?.[limit] ?? Infinity);
        const max = Math.floor((isChromium ? chromiumMax : httpMax) / scale);
        if (Number.isFinite(max)) {
          input.max = String(max);
          if (Number(input.value) > max) input.value = String(max);
        } else input.removeAttribute("max");
      }
    }
    function selectMode() {
      for (const [name] of fields) {
        if (dynamic()) httpValues[name] = value(name);
        else if (httpValues[name] !== undefined) field(name).value = httpValues[name];
      }
      modeChanged();
    }
    mode.addEventListener("change", selectMode);
    root.addEventListener("addon:limits-changed", modeChanged);
    modeChanged();
    void api("/capabilities")
      .then(config => {
        if (disposed || !config.chromium) return;
        chromiumLimits = config.limits;
        mode.hidden = false;
      })
      .catch(() => {});
    function render() {
      if (disposed) return;
      // Keep existing row/menu nodes so realtime does not disconnect an open action menu.
      const existing = new Map([...list.children].map(n => [n.dataset.job, n]));
      for (const row of [...rows.values()].sort((a, b) => b.id.localeCompare(a.id))) {
        let card = existing.get(row.id);
        if (!card) {
          card = node("div", "", "border rounded p-4 mb-4");
          card.dataset.job = row.id;
          card.append(
            node("div", "", "fw-semibold text-break"),
            node("div", "", "text-muted fs-7 mt-2"),
            node("div", "", "fs-7 mt-2"),
            node("div", "", "text-muted fs-8 mt-2"),
            node("div", "", "mt-3")
          );
          list.append(card);
        }
        existing.delete(row.id);
        const parts = card.children;
        const chromiumRow = row.engine === "chromium";
        parts[0].textContent = row.url;
        parts[1].textContent = chromiumRow
          ? t("engine.chromium") + " · " + t(row.phase ? "phase." + row.phase : "status." + row.status)
          : t("engine.http") +
            " · " +
            t("status." + row.status) +
            " · " +
            row.done +
            " / " +
            (row.done + row.queued) +
            " · " +
            t("queue") +
            ": " +
            row.queued;
        parts[2].textContent =
          t("pages") +
          ": " +
          row.pages +
          " · " +
          t("assets") +
          ": " +
          row.assets +
          " · " +
          t("errors") +
          ": " +
          row.errors +
          " · " +
          (row.bytes / 1048576).toFixed(2) +
          " MiB";
        const explanation = row.stopCode && t("reason." + row.stopCode);
        parts[3].textContent =
          t("expires") +
          ": " +
          new Date(row.expiresAt).toLocaleString(App.lang || "vi") +
          (chromiumRow && explanation && explanation !== "reason." + row.stopCode ? " · " + explanation : "");
        const active = ["queued", "running", "cancel_requested"].includes(row.status);
        const signature = active + ":" + row.archive + ":" + row.status;
        if (card.dataset.actions !== signature) {
          card.dataset.actions = signature;
          const entries = [];
          if (row.archive && !active)
            entries.push({
              label: t(chromiumRow ? "snapshotDownload" : "download"),
              action: () => {
                window.location.href = base + "/jobs/" + row.id + "/download";
              }
            });
          if (active && row.status !== "cancel_requested")
            entries.push({ label: t("cancel"), danger: true, action: () => act(row.id, "cancel") });
          if (!active) entries.push({ label: t("delete"), danger: true, action: () => act(row.id, "delete") });
          parts[4].replaceChildren();
          if (entries.length) parts[4].append(App.actionMenu(entries, { label: t("actions") }));
        }
      }
      for (const n of existing.values()) n.remove();
      list.querySelector("[data-empty]")?.remove();
      if (!rows.size) {
        const empty = node("p", t("empty"), "text-muted mb-0");
        empty.dataset.empty = "1";
        list.append(empty);
      }
    }
    function apply(row) {
      if (
        disposed ||
        (tombstones.get(row.id) ?? -1) >= row.revision ||
        (rows.get(row.id)?.revision ?? -1) > row.revision
      )
        return;
      epoch++;
      if (row.deleted) {
        tombstones.set(row.id, row.revision);
        rows.delete(row.id);
      } else rows.set(row.id, row);
      render();
    }
    async function load() {
      if (disposed) return;
      if (syncing) {
        reloadAgain = true;
        return;
      }
      syncing = true;
      refresh.disabled = true;
      const at = epoch;
      try {
        const result = await api("/jobs");
        if (disposed) return;
        if (at === epoch) rows.clear();
        for (const row of result)
          if ((tombstones.get(row.id) ?? -1) < row.revision && (rows.get(row.id)?.revision ?? -1) <= row.revision)
            rows.set(row.id, row);
        render();
      } catch {
        if (!disposed) App.toast(t("error"), true);
      } finally {
        syncing = false;
        if (!disposed) {
          refresh.disabled = false;
          if (reloadAgain) {
            reloadAgain = false;
            load();
          }
        }
      }
    }
    const busyActions = new Set();
    async function act(id, action) {
      if (busyActions.has(id)) return;
      busyActions.add(id);
      try {
        if (!(await App.confirm(t(action === "cancel" ? "confirmCancel" : "confirmDelete"))) || disposed) return;
        const result = await api(
          "/jobs/" + id + (action === "cancel" ? "/cancel" : ""),
          action === "cancel" ? "POST" : "DELETE",
          action === "cancel" ? {} : undefined
        );
        if (action === "delete") apply({ id, deleted: true, revision: (rows.get(id)?.revision || 0) + 1 });
        else apply(result);
      } catch {
        if (!disposed) App.toast(t("error"), true);
      } finally {
        busyActions.delete(id);
      }
    }
    form.addEventListener("submit", async e => {
      e.preventDefault();
      if (start.disabled || disposed) return;
      start.disabled = true;
      try {
        const body = {
          url: value("url"),
          ...(dynamic()
            ? { engine: "chromium", scroll: field("scroll").checked }
            : {
                method: value("method"),
                body: value("body"),
                headers: JSON.parse(value("headers") || "{}"),
                cookie: value("cookie"),
                auth: {
                  type: value("auth"),
                  username: value("username"),
                  password: value("password"),
                  token: value("token")
                },
                login: value("loginUrl")
                  ? {
                      url: value("loginUrl"),
                      method: value("loginMethod"),
                      body: value("loginBody"),
                      headers: JSON.parse(value("loginHeaders") || "{}")
                    }
                  : null
              }),
          maxPages: Number(value("maxPages")),
          maxDepth: Number(value("maxDepth")),
          maxBytes: Number(value("maxMiB")) * 1048576,
          delayMs: Number(value("delayMs")),
          respectRobots: dynamic() || field("respectRobots").checked,
          exclude: value("exclude")
            .split(/\r?\n/)
            .map(x => x.trim())
            .filter(Boolean)
        };
        const signature = JSON.stringify(body);
        if (signature !== pendingSignature) {
          pendingId = crypto.randomUUID();
          pendingSignature = signature;
        }
        const row = await api("/jobs", "POST", { ...body, requestId: pendingId });
        pendingId = "";
        pendingSignature = "";
        apply(row);
        if (row.engine !== "chromium") {
          for (const name of [
            "headers",
            "cookie",
            "username",
            "password",
            "token",
            "body",
            "loginBody",
            "loginHeaders"
          ])
            field(name).value = ["headers", "loginHeaders"].includes(name) ? "{}" : "";
        }
        App.toast(row.engine === "chromium" ? t("started") : t("started") + " " + t("credentialsCleared"));
      } catch (error) {
        const code = error.data?.data?.crawlCode;
        if (!disposed) App.toast(t(code ? "reason." + code : "error"), true);
      } finally {
        if (!disposed) start.disabled = false;
      }
    });
    refresh.addEventListener("click", load);
    const changed = row => apply(row),
      connected = () => load();
    App.socket?.on(event, changed);
    App.socket?.on("connect", connected);
    const observer = new MutationObserver(() => {
      if (!root.isConnected) cleanup();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    function cleanup() {
      disposed = true;
      pendingSignature = "";
      App.socket?.off(event, changed);
      App.socket?.off("connect", connected);
      root.removeEventListener("addon:limits-changed", modeChanged);
      observer.disconnect();
    }
    await load();
  }
  window.QuangWebsiteCrawler = { init, version: "1.3.0" };
})();
