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
    global.DeveloperToolboxWorkbench.revision = root.dataset.addonRevision || "";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;
    const vi = root.dataset.lang === "vi";
    const t = (a, b) => (vi ? a : b);
    const { tools, id } = options;
    const nameOf = tool => (vi ? tool.name[0] : tool.name[1] || tool.name[0]);
    const groups = new Map([
      ["crypto", [t("Mật mã", "Crypto"), "shield-tick", "violet"]],
      ["development", [t("Lập trình", "Development"), "code", "blue"]],
      ["converter", [t("Chuyển đổi", "Conversion"), "arrow-right-left", "teal"]],
      ["web", ["Web", "chrome", "blue"]],
      ["network", [t("Mạng", "Network"), "router", "amber"]],
      ["image", [t("Đa phương tiện", "Media"), "picture", "rose"]],
      ["math", [t("Toán học", "Math"), "calculator", "violet"]],
      ["measurement", [t("Đo lường", "Measurement"), "time", "teal"]],
      ["text", [t("Văn bản", "Text"), "text", "amber"]],
      ["data", [t("Dữ liệu", "Data"), "data", "teal"]]
    ]);
    const symbols = {
      "token-generator": "key-square",
      "bcrypt-tool": "lock",
      "ulid-generator": "barcode",
      "rsa-keypair": "key",
      "password-strength": "password-check",
      "pdf-signature-checker": "file",
      "otp-generator": "time",
      "qr-code": "scan-barcode",
      "phone-parser": "phone",
      "camera-recorder": "picture",
      "color-converter": "color-swatch",
      "git-memo": "book-open",
      "code-formatter": "message-programming",
      "json-diff": "arrow-right-left",
      "text-diff": "arrow-right-left",
      "json-tools": "code",
      "json-minify": "size",
      "sql-formatter": "data",
      "keycode-tester": "keyboard",
      "device-info": "devices",
      "regex-tester": "magnifier",
      "text-statistics": "chart-simple",
      "markdown-editor": "notepad-edit"
    };
    function icon(name) {
      const el = create("i", undefined, "ki-outline ki-" + name);
      el.setAttribute("aria-hidden", "true");
      return el;
    }
    function emblem(tool) {
      const [, symbol, tone] = groups.get(tool.category);
      const tile = create("span", undefined, "dt-symbol dt-tone-" + tone);
      tile.append(icon(symbols[tool.id] || symbol));
      return tile;
    }
    function button(klass, label, symbol) {
      const el = create("button", undefined, "btn btn-sm " + klass);
      el.type = "button";
      if (symbol) el.append(icon(symbol));
      if (label) el.append(create("span", label));
      return el;
    }
    function annotate(el, label) {
      el.title = label;
      el.setAttribute("aria-label", label);
    }
    const storageKey = "ismd5:developer-toolbox:favorites:v1";
    const favorites = new Set();
    try {
      const saved = JSON.parse(global.localStorage.getItem(storageKey) || "[]");
      if (Array.isArray(saved)) for (const tool of tools) if (saved.includes(tool.id)) favorites.add(tool.id);
    } catch {}
    let selected = null,
      sequence = 0,
      savedOnly = false;
    const normalize = value => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("đ", "d");
    const searchable = new Map(
      tools.map(tool => [
        tool,
        normalize([tool.id, ...tool.name, tool.category, groups.get(tool.category)[0]].join(" "))
      ])
    );
    const suffix = Math.random().toString(36).slice(2);
    const layout = create("div", undefined, "dt-layout");
    const sidebar = create("aside", undefined, "card dt-catalog");
    sidebar.setAttribute("aria-label", t("Danh mục công cụ", "Tool catalog"));
    const titlebar = create("div", undefined, "dt-catalog-bar");
    const catalogTitle = create("h2", t("Công cụ", "Tools"), "fs-4 fw-bold mb-0");
    const count = create("span", undefined, "dt-result-count");
    count.setAttribute("role", "status");
    const toggle = button("btn-light-primary dt-toggle", t("Chọn công cụ", "Choose tool"), "magnifier");
    toggle.setAttribute("aria-expanded", "false");
    titlebar.append(catalogTitle, count, toggle);
    const controls = create("div", undefined, "dt-catalog-controls");
    controls.id = "dt-catalog-" + suffix;
    sidebar.id = "dt-sidebar-" + suffix;
    toggle.setAttribute("aria-controls", controls.id);
    const field = create("div", undefined, "dt-search-box");
    const search = create("input", undefined, "form-control dt-search");
    search.type = "search";
    search.placeholder = t("Tìm công cụ…", "Find a tool…");
    search.setAttribute("aria-label", t("Tìm công cụ", "Find tools"));
    search.autocomplete = "off";
    search.spellcheck = false;
    field.append(icon("magnifier"), search);
    const group = create("select", undefined, "form-select form-select-sm dt-group");
    group.setAttribute("aria-label", t("Nhóm công cụ", "Tool category"));
    group.dataset.uiSelect = "plain";
    group.add(new Option(t("Tất cả các nhóm", "All categories"), "all"));
    const inventory = [];
    for (const [key, [label]] of groups) {
      const members = tools.filter(tool => tool.category === key);
      if (!members.length) continue;
      group.add(new Option(label + " (" + members.length + ")", key));
      inventory.push(...members);
    }
    const tabs = create("div", undefined, "nav nav-tabs nav-line-tabs dt-categories");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", t("Lọc danh sách", "Filter list"));
    const all = button("nav-link", t("Tất cả", "All"));
    const saved = button("nav-link", t("Yêu thích", "Favorites"), "star");
    all.dataset.dtCategory = "all";
    saved.dataset.dtCategory = "favorites";
    const savedCount = create("span", undefined, "badge badge-light");
    saved.append(savedCount);
    tabs.append(all, saved);
    const toolList = create("div", undefined, "dt-tool-list");
    toolList.setAttribute("role", "tablist");
    toolList.setAttribute("aria-label", t("Công cụ", "Tools"));
    toolList.setAttribute("aria-orientation", "vertical");
    const empty = create("div", undefined, "dt-empty");
    const emptyText = create("p", undefined, "mb-3");
    const reset = button("btn-light-primary", t("Xem tất cả công cụ", "Show all tools"));
    empty.append(icon("magnifier"), emptyText, reset);
    empty.hidden = true;
    const groupField = create("div", undefined, "dt-group-field");
    const groupLabel = create("label", group.getAttribute("aria-label"), "visually-hidden");
    group.id = "dt-group-" + suffix;
    groupLabel.htmlFor = group.id;
    groupField.append(groupLabel, group);
    controls.append(field, groupField, tabs, toolList, empty);
    sidebar.append(titlebar, controls);

    const workspace = create("section", undefined, "card dt-workspace");
    const top = create("div", undefined, "dt-workspace-bar");
    const identity = create("div", undefined, "dt-identity");
    const sectionLabel = create("div", undefined, "dt-eyebrow");
    const heading = create("h2", undefined, "fw-bold mb-0");
    heading.id = "dt-title-" + suffix;
    heading.tabIndex = -1;
    identity.append(sectionLabel, heading);
    const star = button("btn-icon dt-favorite", "", "star");
    const share = button("btn-icon dt-share", "", "share");
    annotate(share, t("Sao chép liên kết công cụ", "Copy tool link"));
    share.hidden = !global.App?.copyText && !global.navigator.clipboard?.writeText;
    const expand = button("btn-icon dt-expand", "", "maximize");
    expand.setAttribute("aria-controls", sidebar.id);
    const actions = create("div", undefined, "dt-actions");
    actions.append(star, share, expand);
    top.append(identity, actions);
    const host = create("div", undefined, "dt-panel");
    host.id = "dt-panel-" + suffix;
    host.setAttribute("role", "tabpanel");
    host.setAttribute("aria-labelledby", heading.id);
    host.tabIndex = 0;
    const status = create("div", undefined, "dt-tool-status");
    status.setAttribute("role", "status");
    workspace.append(top, status, host);
    layout.append(sidebar, workspace);
    mount.replaceChildren(layout);
    global.App?.ui?.mount?.(controls);

    function setWide(wide) {
      layout.classList.toggle("dt-wide", wide);
      if (!wide && selected) reveal(entries.get(selected));
      expand.setAttribute("aria-pressed", String(wide));
      annotate(expand, wide ? t("Hiện danh mục", "Show catalog") : t("Mở rộng vùng làm việc", "Expand workspace"));
      expand.replaceChildren(icon(wide ? "row-horizontal" : "maximize"));
    }
    setWide(false);
    expand.addEventListener("click", () => setWide(!layout.classList.contains("dt-wide")));
    share.addEventListener("click", async () => {
      // Build a clean deep link. Never include inputs, filters or the current query.
      const url = new URL("/addons/" + encodeURIComponent(id), global.location.origin);
      url.searchParams.set("dt_tool", selected.id);
      if (global.App?.copyText) return global.App.copyText(url.href, { isActive: () => layout.isConnected });
      try {
        await global.navigator.clipboard.writeText(url.href);
        global.App?.toast?.(t("Đã sao chép liên kết.", "Link copied."));
      } catch {
        global.App?.toast?.(t("Không thể sao chép liên kết.", "Could not copy link."), true);
      }
    });

    function reveal(tab) {
      if (!tab?.isConnected || !toolList.clientHeight) return;
      const offset = tab.getBoundingClientRect().top - toolList.getBoundingClientRect().top;
      if (offset < 0) toolList.scrollTop += offset;
      else if (offset + tab.offsetHeight > toolList.clientHeight)
        toolList.scrollTop += offset + tab.offsetHeight - toolList.clientHeight;
    }
    function setCatalog(expanded) {
      sidebar.classList.toggle("dt-catalog-open", expanded);
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.replaceChildren(
        icon(expanded ? "cross" : "magnifier"),
        create("span", expanded ? t("Đóng", "Close") : t("Chọn công cụ", "Choose tool"))
      );
      if (expanded) reveal(toolList.querySelector('[aria-selected="true"]'));
    }
    toggle.addEventListener("click", () => setCatalog(toggle.getAttribute("aria-expanded") !== "true"));
    controls.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !toggle.getClientRects().length || search.value) return;
      event.preventDefault();
      setCatalog(false);
      toggle.focus();
    });
    function updateFavorite() {
      const active = favorites.has(selected.id);
      annotate(star, active ? t("Bỏ yêu thích", "Remove from favorites") : t("Thêm vào yêu thích", "Add to favorites"));
      star.setAttribute("aria-pressed", String(active));
    }
    function choose(tool) {
      if (selected !== tool) open(tool);
      if (toggle.getClientRects().length) {
        setCatalog(false);
        heading.focus();
      }
    }
    // Keep tab nodes (and keyboard focus) when the selection changes.
    const entries = new Map(
      inventory.map(tool => {
        const tab = create("button", undefined, "dt-tool");
        tab.type = "button";
        tab.dataset.toolId = tool.id;
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-controls", host.id);
        tab.append(emblem(tool), create("span", nameOf(tool)), icon("star"));
        tab.addEventListener("click", () => choose(tool));
        return [tool, tab];
      })
    );
    function renderList(refilter = false) {
      all.classList.toggle("active", !savedOnly);
      saved.classList.toggle("active", savedOnly);
      all.setAttribute("aria-pressed", String(!savedOnly));
      saved.setAttribute("aria-pressed", String(savedOnly));
      const terms = normalize(search.value).trim().split(/\s+/).filter(Boolean);
      const filtered = inventory.filter(
        tool =>
          (group.value === "all" || group.value === tool.category) &&
          terms.every(term => searchable.get(tool).includes(term))
      );
      const pinned = filtered.filter(tool => favorites.has(tool.id));
      savedCount.textContent = String(pinned.length);
      const visible = savedOnly ? pinned : filtered;
      count.textContent =
        visible.length === tools.length ? String(tools.length) : visible.length + " / " + tools.length;
      const first = visible.includes(selected) ? selected : visible[0];
      for (const tool of visible) {
        const tab = entries.get(tool);
        tab.setAttribute("aria-selected", String(selected === tool));
        tab.classList.toggle("active", selected === tool);
        tab.tabIndex = first === tool ? 0 : -1;
        tab.lastChild.hidden = !favorites.has(tool.id);
      }
      if (refilter) {
        toolList.replaceChildren(...visible.map(x => entries.get(x)));
        toolList.scrollTop = 0;
      }
      empty.hidden = visible.length !== 0;
      emptyText.textContent =
        savedOnly && group.value === "all" && !terms.length
          ? t("Bấm ngôi sao cạnh tên công cụ để lưu vào đây.", "Use the star next to a tool’s name to save it here.")
          : t("Không tìm thấy công cụ.", "No matching tools.");
    }
    reset.addEventListener("click", () => {
      savedOnly = false;
      group.value = "all";
      search.value = "";
      renderList(true);
      search.focus();
    });
    all.addEventListener("click", () => {
      savedOnly = false;
      renderList(true);
    });
    saved.addEventListener("click", () => {
      savedOnly = true;
      renderList(true);
    });
    group.addEventListener("change", () => renderList(true));
    search.addEventListener("input", () => renderList(true));
    search.addEventListener("keydown", event => {
      if (event.isComposing) return;
      const first = toolList.firstElementChild;
      if (!first || !["Enter", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "ArrowDown") first.focus();
      else {
        first.click();
        heading.focus();
      }
    });
    star.addEventListener("click", () => {
      if (favorites.has(selected.id)) favorites.delete(selected.id);
      else favorites.add(selected.id);
      try {
        global.localStorage.setItem(storageKey, JSON.stringify([...favorites]));
      } catch {
        global.App?.toast?.(t("Chỉ lưu trong lần mở này.", "Saved for this visit only."), true);
      }
      updateFavorite();
      renderList(savedOnly);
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
      heading.textContent = nameOf(tool);
      top.querySelector(".dt-symbol")?.remove();
      top.prepend(emblem(tool));
      sectionLabel.textContent = groups.get(tool.category)[0];
      updateFavorite();
      renderList();
      reveal(entries.get(tool));
      const active = () => layout.isConnected && ticket === sequence;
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
    global.App?.mountAddon?.(root, ctx => {
      ctx.onCleanup(() => {
        ++sequence;
        cleanup();
        global.App?.ui?.unmount?.(controls);
      });
    });
    renderList(true);
    const deep = new URL(global.location.href).searchParams.get("dt_tool");
    open(tools.find(x => x.id === deep) || tools[0]);
  }
  global.DeveloperToolboxWorkbench = { init };
})(window);
