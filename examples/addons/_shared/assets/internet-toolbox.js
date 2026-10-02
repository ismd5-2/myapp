/** Searchable Internet Toolbox dashboard with local favorites and recent tools. */
(() => {
  const CATEGORIES = {
    Network: [
      "domain-dns",
      "ssl-checker",
      "ip-lookup",
      "ping-tcp",
      "http-status",
      "http-headers",
      "uptime-monitor",
      "port-checker",
      "redirect-tester",
      "dns-ssl-monitor",
      "subnet-calculator"
    ],
    Developer: [
      "url-codec",
      "json-tools",
      "base64-tools",
      "hash-generator",
      "uuid-generator",
      "password-generator",
      "jwt-decoder",
      "timestamp-converter",
      "cron-expression",
      "regex-tester",
      "code-formatter",
      "webhook-tester",
      "request-builder",
      "user-agent-parser",
      "source-viewer"
    ],
    Content: [
      "markdown-editor",
      "text-tools",
      "image-tools",
      "favicon-generator",
      "qr-studio",
      "website-screenshot"
    ],
    Web: ["email-tools", "meta-checker", "robots-sitemap", "technology-detector"],
    Share: [
      "personal-notes",
      "url-shortener",
      "file-manager",
      "share-clipboard",
      "temporary-file-share",
      "pastebin"
    ]
  };

  function init(root) {
    if (!root || root.dataset.toolboxReady) return;
    root.dataset.toolboxReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const storageKey = "internet-toolbox:v1";
    const state = (() => {
      try {
        const value = JSON.parse(localStorage.getItem(storageKey) || "{}");
        return {
          favorites: Array.isArray(value.favorites) ? value.favorites.slice(0, 100) : [],
          recent: Array.isArray(value.recent) ? value.recent.slice(0, 20) : []
        };
      } catch {
        return { favorites: [], recent: [] };
      }
    })();

    function persist() {
      localStorage.setItem(storageKey, JSON.stringify(state));
    }

    function category(id) {
      for (const [name, ids] of Object.entries(CATEGORIES)) if (ids.includes(id)) return name;
      return "Other";
    }

    function remember(id) {
      state.recent = [id, ...state.recent.filter(value => value !== id)].slice(0, 12);
      persist();
    }

    function favorite(id) {
      state.favorites = state.favorites.includes(id)
        ? state.favorites.filter(value => value !== id)
        : [id, ...state.favorites].slice(0, 100);
      persist();
    }

    const heading = document.createElement("div");
    heading.className = "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-5";
    const title = document.createElement("div");
    title.innerHTML =
      '<h2 class="mb-1">' +
      t("Internet Toolbox", "Internet Toolbox") +
      '</h2><div class="text-muted fs-7">' +
      t(
        "Tìm nhanh tiện ích Internet, đánh dấu yêu thích và mở lại công cụ gần đây.",
        "Quickly find Internet utilities, favorite tools and reopen recent items."
      ) +
      "</div>";
    const search = document.createElement("input");
    search.className = "form-control form-control-sm w-250px";
    search.type = "search";
    search.placeholder = t("Tìm tiện ích…", "Search utilities…");
    heading.append(title, search);

    const quick = document.createElement("div");
    quick.className = "row g-4 mb-6";
    const host = document.createElement("div");
    host.className = "row g-4";
    mount.replaceChildren(heading, quick, host);

    let all = [];

    function card(item, compact = false) {
      const col = document.createElement("div");
      col.className = compact ? "col-12 col-md-6 col-xl-3" : "col-12 col-md-6 col-xl-4";
      const box = document.createElement("article");
      box.className = "card border h-100";
      const body = document.createElement("div");
      body.className = "card-body d-flex flex-column";
      const top = document.createElement("div");
      top.className = "d-flex justify-content-between gap-3 mb-3";

      const info = document.createElement("div");
      const name = document.createElement("h3");
      name.className = "fs-5 mb-1";
      name.textContent = item.name;
      const badge = document.createElement("span");
      badge.className = "badge badge-light-primary";
      badge.textContent = category(item.id);
      info.append(name, badge);

      const star = document.createElement("button");
      star.type = "button";
      star.className = "btn btn-sm btn-icon btn-light-warning";
      star.title = t("Yêu thích", "Favorite");
      star.textContent = state.favorites.includes(item.id) ? "★" : "☆";
      star.addEventListener("click", () => {
        favorite(item.id);
        render();
      });
      top.append(info, star);

      const description = document.createElement("div");
      description.className = "text-muted fs-7 mb-4";
      description.textContent = item.description || "";

      const open = document.createElement("a");
      open.className = "btn btn-sm btn-primary mt-auto";
      open.href = "/addons/" + encodeURIComponent(item.id);
      open.textContent = t("Mở tiện ích", "Open utility");
      open.addEventListener("click", () => remember(item.id));

      body.append(top, description, open);
      box.append(body);
      col.append(box);
      return col;
    }

    function section(titleText, items, target) {
      if (!items.length) return;
      const headingCol = document.createElement("div");
      headingCol.className = "col-12";
      const h = document.createElement("h3");
      h.className = "fs-5 mb-0";
      h.textContent = titleText;
      headingCol.append(h);
      target.append(headingCol);
      for (const item of items) target.append(card(item, target === quick));
    }

    function render() {
      const query = search.value.trim().toLowerCase();
      const visible = all.filter(item => {
        const haystack = (item.name + " " + (item.description || "") + " " + item.id + " " + category(item.id)).toLowerCase();
        return !query || haystack.includes(query);
      });

      quick.replaceChildren();
      host.replaceChildren();

      if (!query) {
        section(
          t("Yêu thích", "Favorites"),
          state.favorites.map(id => all.find(item => item.id === id)).filter(Boolean),
          quick
        );
        section(
          t("Dùng gần đây", "Recent"),
          state.recent.map(id => all.find(item => item.id === id)).filter(Boolean),
          quick
        );
      }

      const groups = new Map();
      for (const item of visible) {
        const key = category(item.id);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(item);
      }

      for (const [group, items] of groups) section(group, items, host);

      if (!visible.length) {
        const empty = document.createElement("div");
        empty.className = "col-12 text-center text-muted py-10";
        empty.textContent = t("Không tìm thấy tiện ích.", "No utilities found.");
        host.append(empty);
      }
    }

    search.addEventListener("input", render);

    App.request("/api/addons")
      .then(response => {
        all = (response.data || []).filter(item => item.id !== "internet-toolbox");
        render();
      })
      .catch(error => App.toast(error.message, true));
  }

  window.InternetToolbox = { init };
})();
