/* Developer Toolbox Workbench: a scoped, lazy-loaded client runtime. */
(function (global) {
  "use strict";
  const scripts = new Map();
  function load(src) {
    if (scripts.has(src)) return scripts.get(src);
    const task = new Promise((resolve, reject) => {
      const tag = document.createElement("script");
      tag.src = src;
      tag.defer = true;
      tag.addEventListener("load", resolve, { once: true });
      tag.addEventListener(
        "error",
        () => {
          tag.remove();
          reject(new Error("Failed to load tool module."));
        },
        { once: true }
      );
      document.head.append(tag);
    });
    scripts.set(src, task);
    task.catch(() => {
      if (scripts.get(src) === task) scripts.delete(src);
    });
    return task;
  }
  function globalPath(path) {
    return String(path || "")
      .split(".")
      .reduce((obj, k) => obj && obj[k], global);
  }
  function create(tag, text, klass) {
    const el = document.createElement(tag);
    if (klass) el.className = klass;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function init(root, options) {
    if (!root || root.dataset.workbenchReady === "1") return;
    root.dataset.workbenchReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;
    const vi = root.dataset.lang === "vi";
    const t = (a, b) => (vi ? a : b);
    const config = options || {},
      tools = config.tools || [],
      id = config.id || "developer-toolbox";
    const storageKey = "quangit:developer-toolbox:favorites:v1";
    let favorites = [];
    try {
      const raw = global.localStorage.getItem(storageKey);
      const data = JSON.parse(raw || "[]");
      if (Array.isArray(data)) favorites = data.filter(v => typeof v === "string").slice(0, 86);
    } catch {}
    let selected = null,
      sequence = 0,
      searchText = "",
      category = "all";
    const categories = [
      ["all", t("Tất cả", "All")],
      ["favorites", t("Yêu thích", "Favorites")],
      ["development", "Development"],
      ["crypto", "Crypto"],
      ["converter", "Converter"],
      ["web", "Web"],
      ["network", "Network"],
      ["image", "Media"],
      ["math", "Math"],
      ["measurement", "Measurement"],
      ["text", "Text"],
      ["data", "Data"]
    ];
    const card = create("div", undefined, "card");
    const body = create("div", undefined, "card-body");
    const row = create("div", undefined, "row g-4");
    const sidebar = create("aside", undefined, "col-12 col-lg-3");
    const workspace = create("main", undefined, "col-12 col-lg-9");
    sidebar.setAttribute("aria-label", t("Danh sách công cụ", "Tool list"));
    const search = create("input", undefined, "form-control mb-3");
    search.type = "search";
    search.placeholder = t("Tìm công cụ...", "Search tools...");
    search.setAttribute("aria-label", search.placeholder);
    const categoryWrap = create("div", undefined, "d-flex flex-wrap gap-2 mb-3");
    categoryWrap.setAttribute("role", "group");
    categoryWrap.setAttribute("aria-label", t("Nhóm công cụ", "Tool categories"));
    const toolList = create("div", undefined, "list-group overflow-auto");
    toolList.setAttribute("role", "tablist");
    toolList.setAttribute("aria-orientation", "vertical");
    toolList.style.maxHeight = "min(60vh, 650px)";
    const count = create("p", undefined, "text-muted fs-8 mt-3 mb-0");
    sidebar.append(search, categoryWrap, toolList, count);
    const top = create("div", undefined, "d-flex align-items-center justify-content-between gap-3 mb-4");
    const heading = create("h2", t("Chọn công cụ", "Choose a tool"), "fs-3 fw-bold mb-0");
    const star = create("button", t("☆ Yêu thích", "☆ Favorite"), "btn btn-sm btn-light");
    star.type = "button";
    star.hidden = true;
    top.append(heading, star);
    const host = create("div");
    const hostId = "developer-toolbox-panel-" + Math.random().toString(36).slice(2);
    host.id = hostId;
    host.setAttribute("role", "tabpanel");
    host.setAttribute("tabindex", "0");
    const status = create("div", undefined, "text-muted fs-8 mt-3");
    status.setAttribute("role", "status");
    workspace.append(top, host, status);
    row.append(sidebar, workspace);
    body.append(row);
    card.append(body);
    mount.replaceChildren(card);
    function matches(tool) {
      const group = tool.category || "development";
      if (category === "favorites" && !favorites.includes(tool.id)) return false;
      if (category !== "all" && category !== "favorites" && category !== group) return false;
      const q = searchText.trim().toLocaleLowerCase();
      return (
        !q ||
        [tool.id, tool.name && tool.name[0], tool.name && tool.name[1], tool.description || "", group]
          .join(" ")
          .toLocaleLowerCase()
          .includes(q)
      );
    }
    function updateFavorite() {
      star.hidden = !selected;
      if (!selected) return;
      const active = favorites.includes(selected.id);
      star.textContent = active ? t("★ Đã lưu", "★ Saved") : t("☆ Yêu thích", "☆ Favorite");
      star.setAttribute("aria-pressed", String(active));
    }
    function renderList() {
      categoryWrap.replaceChildren();
      for (const [key, label] of categories) {
        if (key !== "all" && key !== "favorites" && !tools.some(x => x.category === key)) continue;
        const button = create("button", label, key === category ? "btn btn-sm btn-primary" : "btn btn-sm btn-light");
        button.type = "button";
        button.setAttribute("aria-pressed", String(key === category));
        button.addEventListener("click", () => {
          category = key;
          renderList();
        });
        categoryWrap.append(button);
      }
      toolList.replaceChildren();
      const visible = tools.filter(matches);
      count.textContent =
        String(visible.length) + " / " + String(tools.length) + " " + t("công cụ sẵn dùng", "available tools");
      for (const tool of visible) {
        const tab = create(
          "button",
          (vi ? tool.name[0] : tool.name[1] || tool.name[0]) + (favorites.includes(tool.id) ? " ★" : ""),
          "list-group-item list-group-item-action text-start"
        );
        tab.type = "button";
        tab.dataset.toolId = tool.id;
        tab.id = "dt-tab-" + tool.id;
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-controls", hostId);
        tab.setAttribute("aria-selected", String(selected === tool));
        tab.tabIndex = (visible.includes(selected) ? selected : visible[0]) === tool ? 0 : -1;
        if (selected === tool) tab.classList.add("active");
        tab.addEventListener("click", () => open(tool));
        toolList.append(tab);
      }
      if (!visible.length)
        toolList.append(create("div", t("Không tìm thấy công cụ", "No matching tools"), "text-muted p-3"));
    }
    function cleanup() {
      const child = host.querySelector("[data-addon-page]");
      if (child && global.App && typeof App.unmountAddon === "function") App.unmountAddon(child);
      if (global.App && App.ui && typeof App.ui.unmount === "function") App.ui.unmount(host);
      host.replaceChildren();
    }
    async function open(tool) {
      if (!tool) return;
      selected = tool;
      const ticket = ++sequence;
      heading.textContent = vi ? tool.name[0] : tool.name[1] || tool.name[0];
      updateFavorite();
      renderList();
      const active = () => root.isConnected && ticket === sequence;
      cleanup();
      status.textContent = t("Đang tải công cụ...", "Loading tool...");
      try {
        for (const asset of tool.assets || []) {
          await load("/api/addons/" + encodeURIComponent(id) + "/assets/" + asset);
          if (!active()) return;
        }
        if (!active()) return;
        const feature = globalPath(tool.global),
          method = tool.method || "init";
        if (!feature || typeof feature[method] !== "function") throw new Error("Tool module unavailable.");
        const section = create("section");
        section.dataset.addonPage = tool.id;
        section.dataset.lang = root.dataset.lang || "vi";
        section.dataset.addonRevision = root.dataset.addonRevision || "";
        if (tool.apiBase) section.dataset.apiBase = tool.apiBase;
        if (tool.assetBase) section.dataset.assetBase = tool.assetBase;
        section.append(create("div"));
        section.firstChild.dataset.addonMount = "";
        const limits = root.querySelector("[data-addon-limits-json]");
        if (limits) section.append(limits.cloneNode(true));
        host.append(section);
        await feature[method](section, ...(tool.args || []));
        if (active()) status.textContent = "";
      } catch (err) {
        if (!active()) return;
        cleanup();
        const alert = create(
          "div",
          (err && err.message) || t("Không thể mở công cụ.", "Cannot open tool."),
          "alert alert-danger"
        );
        const retry = create("button", t("Thử lại", "Retry"), "btn btn-sm btn-light-danger ms-3");
        retry.type = "button";
        retry.addEventListener("click", () => open(tool));
        alert.append(retry);
        host.append(alert);
        status.textContent = t("Lỗi tải công cụ", "Tool load failed");
      }
    }
    function focusTab(next) {
      const tabs = [...toolList.querySelectorAll('[role="tab"]')];
      if (!tabs.length) return;
      const index = tabs.indexOf(document.activeElement);
      const position =
        next === "Home"
          ? 0
          : next === "End"
            ? tabs.length - 1
            : (index + (next === "ArrowDown" ? 1 : -1) + tabs.length) % tabs.length;
      tabs[position].focus();
      tabs[position].click();
    }
    toolList.addEventListener("keydown", event => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      focusTab(event.key);
    });
    search.addEventListener("input", () => {
      searchText = search.value;
      renderList();
    });
    star.addEventListener("click", () => {
      if (!selected) return;
      favorites = favorites.includes(selected.id)
        ? favorites.filter(v => v !== selected.id)
        : [...favorites, selected.id];
      try {
        global.localStorage.setItem(storageKey, JSON.stringify(favorites));
      } catch {}
      updateFavorite();
      renderList();
    });
    renderList();
    const deep = new URL(global.location.href).searchParams.get("dt_tool");
    open(tools.find(x => x.id === deep) || tools[0]);
  }
  global.DeveloperToolboxWorkbench = { init };
})(window);
