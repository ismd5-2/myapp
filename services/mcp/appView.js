"use strict";
// Sent as a self-contained view. The host supplies data through the MCP Apps bridge.
module.exports = function appView(messages) {
  const root = document.querySelector("main"),
    search = document.querySelector("input"),
    status = document.querySelector("output");
  let peer,
    ready = false,
    last = null,
    locale = "vi";
  const send = packet => window.parent.postMessage({ jsonrpc: "2.0", ...packet }, peer && peer !== "null" ? peer : "*");
  const node = (tag, text) => {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  };
  const text = k => messages[locale][k] || k;
  function render() {
    document.documentElement.lang = locale;
    document.querySelector("h1").textContent = text("title");
    search.placeholder = text("search");
    search.setAttribute("aria-label", text("search"));
    root.replaceChildren();
    if (!last) {
      status.textContent = text("empty");
      return;
    }
    const rows = Array.isArray(last.items) ? last.items.slice(0, 64) : [last];
    const filter = search.value.trim().toLocaleLowerCase();
    let count = 0;
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const section = document.createElement("section");
      for (const [key, value] of Object.entries(row)) {
        if (
          key === "title" ||
          !Object.hasOwn(messages[locale], key) ||
          (!["string", "number", "boolean"].includes(typeof value) && value !== null)
        )
          continue;
        const label = text(key);
        const display =
          value === null
            ? text("unknown")
            : typeof value === "boolean"
              ? text(value ? "yes" : "no")
              : typeof value === "number"
                ? value.toLocaleString(locale)
                : String(value).slice(0, 128);
        if (filter && !(label + " " + display).toLocaleLowerCase().includes(filter)) continue;
        const line = document.createElement("article");
        line.append(node("span", label), node("strong", display));
        if (typeof value === "number" && key.endsWith("Pct") && value >= 0 && value <= 100) {
          const bar = document.createElement("progress");
          bar.setAttribute("aria-label", label);
          bar.max = 100;
          bar.value = value;
          line.append(bar);
        }
        section.append(line);
        count++;
      }
      if (section.childElementCount) root.append(section);
    }
    status.textContent =
      (last.limited ? text("partial") + " · " : "") + (count ? text("metrics") + " " + count : text("empty"));
  }
  function context(c) {
    if (typeof c?.locale === "string") locale = c.locale.startsWith("en") ? "en" : "vi";
    if (["light", "dark"].includes(c?.theme)) document.documentElement.style.colorScheme = c.theme;
    render();
  }
  function receive(event) {
    const p = event.data;
    if (
      window.parent === window ||
      event.source !== window.parent ||
      !p ||
      p.jsonrpc !== "2.0" ||
      (ready && peer !== event.origin)
    )
      return;
    if (!ready) {
      if (p.id !== 1 || p.result?.protocolVersion !== "2026-01-26" || p.method) return;
      peer = event.origin;
      ready = true;
      context(p.result.hostContext);
      send({ method: "ui/notifications/initialized", params: {} });
      return;
    }
    if (p.method === "ui/notifications/tool-result") {
      last = (!p.params?.isError && p.params?.structuredContent) || null;
      render();
    }
    if (p.method === "ui/notifications/host-context-changed") context(p.params);
    if (p.method === "ui/resource-teardown" && p.id != null) {
      ready = false;
      last = null;
      render();
      observer.disconnect();
      window.removeEventListener("message", receive);
      send({ id: p.id, result: {} });
    }
  }
  const observer = new ResizeObserver(() => {
    if (ready)
      send({
        method: "ui/notifications/size-changed",
        params: { height: Math.ceil(document.body.getBoundingClientRect().height) }
      });
  });
  observer.observe(document.body);
  search.addEventListener("input", render);
  window.addEventListener("message", receive);
  render();
  if (window.parent !== window)
    send({
      id: 1,
      method: "ui/initialize",
      params: {
        protocolVersion: "2026-01-26",
        appInfo: { name: document.title, version: "1.0.0" },
        appCapabilities: {}
      }
    });
};
