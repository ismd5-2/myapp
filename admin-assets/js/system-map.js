"use strict";

(() => {
  const icons = {
    application: "abstract-26",
    primary: "technology-4",
    peer: "technology-4",
    cloudflare: "cloud",
    mongodb: "data",
    redis: "abstract-26",
    container: "cube-2",
    coreWorker: "setting-2",
    fleetWorker: "setting-2"
  };
  const pages = {
    application: "loadbalancer",
    primary: "loadbalancer",
    cloudflare: "cloudflare",
    mongodb: "database",
    redis: "cache",
    container: "docker"
  };
  const colors = {
    ready: "success",
    connected: "success",
    running: "success",
    idle: "success",
    attention: "danger",
    offline: "warning",
    stopped: "warning",
    paused: "warning",
    draining: "warning",
    configured: "primary",
    busy: "primary"
  };
  window.mountSystemMap = (panel, { el, button, api, active, peer, close }) => {
    const t = key => App.t(`vps.map_${key}`);
    const date = new Intl.DateTimeFormat(document.documentElement.lang || "vi", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    });
    const stamp = at => {
      if (!at) return el("span", t("noTime"), "fs-8 text-muted");
      const time = el("time", date.format(at), "fs-8 text-muted");
      time.dateTime = new Date(at).toISOString();
      return time;
    };
    const heading = el("div", "", "map-tools d-flex flex-wrap align-items-center gap-2 mb-4");
    const title = el("h3", t("title"), "fs-4 fw-bold mb-0 me-auto");
    const reload = button(t("refresh"), () => refresh());
    reload.dataset.mapRefresh = "1";
    const exit = button(t("close"), close, "btn btn-sm btn-light");
    exit.dataset.mapClose = "1";
    heading.append(title, reload, exit);
    const status = el("div", "", "mb-3 fs-7 text-muted");
    status.setAttribute("role", "status");
    const canvas = el("div", "", "system-map");
    panel.append(heading, status, canvas);
    let request,
      timer,
      stopped = false;
    const live = () => !stopped && active() && panel.isConnected;

    function tile(row, expirations) {
      const wrap = el("div", "", "map-tile");
      wrap.dataset.mapNode = row.kind;
      const link =
        row.kind === "peer"
          ? button(row.label, () => peer(row.id), "btn btn-link text-start p-0")
          : el("a", row.label || t(row.kind));
      if (link.tagName === "A")
        link.href = pages[row.kind] ? "/admin?tab=core&coreTab=" + pages[row.kind] : "/admin?tab=tasks&taskTab=workers";
      link.classList.add("stretched-link", "map-name", "text-gray-900", "text-hover-primary", "fw-bold", "fs-6");
      const label = el("span", t(row.kind), "text-gray-600 fw-semibold fs-8");
      if (row.label && ["fleetWorker", "coreWorker"].includes(row.kind))
        link.textContent = t(row.kind) + " · " + row.label;
      link.title = t("detail");
      const caption =
        row.label && ["peer", "container"].includes(row.kind)
          ? label
          : el("span", t("relation_" + row.kind), "text-gray-600 fw-semibold fs-8");
      const icon = el("i", "", "ki-outline ki-" + icons[row.kind] + " fs-2");
      icon.setAttribute("aria-hidden", "true");
      const symbol = el("div", "", "map-symbol");
      symbol.append(icon);
      const body = el("div", "", "map-copy");
      body.append(caption, link);
      const badge = el("span");
      const setState = state => {
        const color = colors[state] || "secondary";
        wrap.dataset.mapState = state;
        symbol.className = "map-symbol text-" + (colors[state] || "gray-600") + " bg-light-" + color;
        badge.className = "badge badge-light-" + color + " text-wrap lh-base";
        badge.textContent = t(state);
      };
      setState(row.state);
      if (row.until && row.state !== "unknown")
        expirations.push({ until: row.until, expire: () => setState("unknown") });
      body.append(badge, stamp(row.at));
      wrap.append(symbol, body);
      return wrap;
    }

    function draw(data) {
      clearTimeout(timer);
      const expirations = [];
      const card = row => tile(row, expirations);
      const branch = rows => {
        const list = el("ul", "", "map-branch");
        for (const row of rows) {
          const li = el("li");
          li.append(card(row));
          list.append(li);
        }
        return list;
      };
      const main = el("div", "", "map-runtime");
      main.append(card(data.runtime));
      if (data.services.length) main.append(branch(data.services));
      const graph = el("div", "", "d-grid gap-5");
      graph.append(main);
      const notes = el("div");
      for (const key of data.notes) notes.append(el("p", t("note_" + key), "text-warning-emphasis mb-1 fs-7"));
      if (notes.childElementCount) graph.append(notes);
      const serving = data.hosts.find(host => host.serving);
      for (const host of data.hosts) {
        const section = el("section", "", "map-family");
        section.dataset.mapHost = host.id;
        const top = el("div", "", "map-host");
        top.append(card(host));
        if (host === serving) top.append(el("span", t("serving"), "badge badge-light-primary text-wrap lh-base"));
        section.append(top);
        if (host.docker && host.docker !== "available")
          section.append(el("p", t("docker_" + host.docker), "fs-7 text-muted mt-3 mb-0"));
        const children = [...(host.workers || []), ...(host.containers || [])];
        if (children.length) section.append(branch(children));
        graph.append(section);
      }
      if (data.detached?.length) {
        const group = el("section", "", "map-family");
        group.append(el("h4", t("unplaced"), "fs-6 mb-0"), branch(data.detached));
        graph.append(group);
      }
      canvas.replaceChildren(graph, el("p", t("hint"), "fs-7 text-muted mt-4 mb-0"));
      status.replaceChildren(document.createTextNode(t("sample") + " · "), stamp(data.measuredAt));
      // The clock only expires existing evidence. It never requests or invents a new observation.
      const received = Date.now();
      expirations.sort((a, b) => b.until - a.until);
      function expire() {
        if (!live()) return;
        const now = data.measuredAt + Math.max(0, Date.now() - received);
        while (expirations.length && expirations.at(-1).until <= now) expirations.pop().expire();
        if (expirations.length) timer = setTimeout(expire, expirations.at(-1).until - now);
      }
      expire();
    }

    function clear() {
      clearTimeout(timer);
      request?.abort();
      request = null;
      canvas.replaceChildren();
      panel.removeAttribute("aria-busy");
      reload.disabled = false;
    }
    async function refresh() {
      if (!live() || request) return;
      const controller = new AbortController();
      request = controller;
      status.textContent = t("loading");
      reload.disabled = true;
      panel.setAttribute("aria-busy", "true");
      try {
        const data = await api("/system-map", { signal: controller.signal });
        if (!live() || controller !== request) return;
        if (data.enabled) draw(data);
        else {
          clearTimeout(timer);
          canvas.replaceChildren();
          status.textContent = t("disabledMap");
        }
      } catch {
        if (!live() || controller !== request) return;
        clearTimeout(timer);
        canvas.replaceChildren();
        status.textContent = t("failed");
      } finally {
        if (controller === request) {
          request = null;
          panel.removeAttribute("aria-busy");
          reload.disabled = false;
        }
      }
    }
    const disconnect = () => {
      clear();
      status.textContent = t("disconnected");
    };
    const keydown = event => {
      if (event.key === "Escape" && !event.defaultPrevented) close();
    };
    panel.addEventListener("keydown", keydown);
    App.socket?.on("connect", refresh);
    App.socket?.on("disconnect", disconnect);
    void refresh();
    exit.focus({ preventScroll: true });
    return () => {
      stopped = true;
      clear();
      App.socket?.off("connect", refresh);
      App.socket?.off("disconnect", disconnect);
      panel.removeEventListener("keydown", keydown);
      panel.replaceChildren();
    };
  };
})();
