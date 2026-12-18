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
    const storageKey = "ismd5:developer-toolbox:favorites:v1";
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
      ["development", t("Lập trình", "Development")],
      ["crypto", t("Mật mã", "Crypto")],
      ["converter", t("Chuyển đổi", "Converter")],
      ["web", "Web"],
      ["network", t("Mạng", "Network")],
      ["image", t("Đa phương tiện", "Media")],
      ["math", t("Toán học", "Math")],
      ["measurement", t("Đo lường", "Measurement")],
      ["text", t("Văn bản", "Text")],
      ["data", t("Dữ liệu", "Data")]
    ];
    const labels = new Map(categories);
    const normalize = value => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("đ", "d");
    const searchable = new Map(
      tools.map(tool => [
        tool,
        normalize([tool.id, ...tool.name, tool.description, tool.category, labels.get(tool.category)].join(" "))
      ])
    );
    const layout = create("div", undefined, "dt-layout");
    const sidebar = create("aside", undefined, "card dt-catalog");
    sidebar.setAttribute("aria-label", t("Danh mục công cụ", "Tool catalog"));
    const titlebar = create("div", undefined, "dt-catalog-bar");
    const catalogTitle = create("h2", t("Danh mục", "Catalog"), "fs-4 fw-bold mb-0");
    const toggle = create("button", t("Chọn công cụ", "Choose a tool"), "btn btn-sm btn-primary dt-toggle");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    titlebar.append(catalogTitle, toggle);
    const controls = create("div", undefined, "dt-catalog-controls");
    const suffix = Math.random().toString(36).slice(2);
    controls.id = "dt-catalog-" + suffix;
    toggle.setAttribute("aria-controls", controls.id);
    const search = create("input", undefined, "form-control dt-search");
    search.type = "search";
    search.placeholder = t("Tìm theo tên hoặc nhóm…", "Search by name or category…");
    search.setAttribute("aria-label", t("Tìm công cụ", "Find tools"));
    search.autocomplete = "off";
    const categoryWrap = create("div", undefined, "dt-categories");
    categoryWrap.setAttribute("role", "group");
    categoryWrap.setAttribute("aria-label", t("Nhóm công cụ", "Tool categories"));
    const toolList = create("div", undefined, "list-group dt-tool-list");
    toolList.setAttribute("role", "tablist");
    toolList.setAttribute("aria-label", t("Công cụ", "Tools"));
    toolList.setAttribute("aria-orientation", "vertical");
    const count = create("p", undefined, "dt-result-count mb-0");
    count.setAttribute("role", "status");
    const empty = create("div", undefined, "dt-empty");
    empty.hidden = true;
    const emptyText = create("p", undefined, "mb-2");
    const reset = create("button", t("Xem tất cả công cụ", "Show all tools"), "btn btn-sm btn-light");
    reset.type = "button";
    empty.append(emptyText, reset);
    controls.append(search, categoryWrap, count, toolList, empty);
    sidebar.append(titlebar, controls);
    const workspace = create("section", undefined, "card dt-workspace");
    const top = create("div", undefined, "dt-workspace-bar");
    const identity = create("div", undefined, "dt-identity");
    const sectionLabel = create("div", t("Bàn làm việc", "Workbench"), "dt-eyebrow");
    const heading = create("h2", t("Chọn công cụ", "Choose a tool"), "fs-2 fw-bold mb-0");
    heading.id = "dt-title-" + suffix;
    heading.tabIndex = -1;
    identity.append(sectionLabel, heading);
    const star = create("button", t("☆ Yêu thích", "☆ Favorite"), "btn btn-sm btn-light dt-favorite");
    star.type = "button";
    star.hidden = true;
    top.append(identity, star);
    const host = create("div", undefined, "dt-panel");
    const hostId = "dt-panel-" + suffix;
    host.id = hostId;
    host.setAttribute("role", "tabpanel");
    host.setAttribute("aria-labelledby", heading.id);
    host.setAttribute("tabindex", "0");
    const status = create("div", undefined, "dt-tool-status");
    status.setAttribute("role", "status");
    workspace.append(top, status, host);
    layout.append(sidebar, workspace);
    mount.replaceChildren(layout);

    function setCatalog(expanded) {
      sidebar.classList.toggle("dt-catalog-open", expanded);
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.textContent = expanded ? t("Đóng danh mục", "Close catalog") : t("Chọn công cụ", "Choose a tool");
    }
    toggle.addEventListener("click", () => setCatalog(toggle.getAttribute("aria-expanded") !== "true"));
    controls.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !toggle.getClientRects().length) return;
      event.preventDefault();
      setCatalog(false);
      toggle.focus();
    });

    const categoryButtons = new Map();
    for (const [key, label] of categories) {
      if (key !== "all" && key !== "favorites" && !tools.some(x => x.category === key)) continue;
      const button = create("button", label, "btn btn-sm");
      button.type = "button";
      button.dataset.dtCategory = key;
      button.addEventListener("click", () => {
        category = key;
        renderList();
      });
      categoryButtons.set(key, button);
      categoryWrap.append(button);
    }
    function matches(tool, terms) {
      const group = tool.category || "development";
      if (category === "favorites" && !favorites.includes(tool.id)) return false;
      if (category !== "all" && category !== "favorites" && category !== group) return false;
      return terms.every(term => searchable.get(tool).includes(term));
    }
    function updateFavorite() {
      star.hidden = !selected;
      if (!selected) return;
      const active = favorites.includes(selected.id);
      star.textContent = active ? t("★ Đã lưu", "★ Saved") : t("☆ Yêu thích", "☆ Favorite");
      star.setAttribute("aria-pressed", String(active));
    }
    function renderList() {
      for (const [key, button] of categoryButtons) {
        button.classList.toggle("btn-primary", key === category);
        button.classList.toggle("btn-light", key !== category);
        button.setAttribute("aria-pressed", String(key === category));
      }
      const activeToolId = toolList.contains(document.activeElement) ? document.activeElement.dataset.toolId : null;
      const terms = normalize(searchText).trim().split(/\s+/).filter(Boolean);
      const visible = tools.filter(tool => matches(tool, terms));
      count.textContent = String(visible.length) + " / " + String(tools.length) + " " + t("công cụ", "tools");
      let focusTarget = null;
      const fragment = document.createDocumentFragment();
      for (const tool of visible) {
        const tab = create(
          "button",
          (vi ? tool.name[0] : tool.name[1] || tool.name[0]) + (favorites.includes(tool.id) ? " ★" : ""),
          "list-group-item list-group-item-action text-start dt-tool"
        );
        tab.type = "button";
        tab.dataset.toolId = tool.id;
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-controls", hostId);
        tab.setAttribute("aria-selected", String(selected === tool));
        tab.tabIndex = (visible.includes(selected) ? selected : visible[0]) === tool ? 0 : -1;
        if (selected === tool) tab.classList.add("active");
        if (activeToolId === tool.id) focusTarget = tab;
        tab.addEventListener("click", () => {
          open(tool);
          if (toggle.getClientRects().length) {
            setCatalog(false);
            heading.focus();
          }
        });
        fragment.append(tab);
      }
      const scroll = toolList.scrollTop;
      toolList.replaceChildren(fragment);
      toolList.scrollTop = scroll;
      if (focusTarget) focusTarget.focus({ preventScroll: true });
      empty.hidden = visible.length !== 0;
      emptyText.textContent =
        category === "favorites" && !terms.length
          ? t("Chưa có công cụ yêu thích.", "No favorite tools yet.")
          : t("Không tìm thấy công cụ.", "No matching tools.");
    }
    reset.addEventListener("click", () => {
      category = "all";
      search.value = searchText = "";
      renderList();
      search.focus();
    });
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
      sectionLabel.textContent = labels.get(tool.category) || t("Bàn làm việc", "Workbench");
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
      for (const tab of tabs) tab.tabIndex = tab === tabs[position] ? 0 : -1;
      tabs[position].focus();
    }
    toolList.addEventListener("keydown", event => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      focusTab(event.key);
    });
    search.addEventListener("input", () => {
      searchText = search.value;
      toolList.scrollTop = 0;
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
