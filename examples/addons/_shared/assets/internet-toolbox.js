/** Searchable Internet Toolbox dashboard with local favorites and recent tools. */
(() => {
  const CATEGORIES = {
    Network: ["domain-network", "website-monitor"],
    Developer: ["developer-toolbox", "api-tools"],
    Content: ["media-studio"],
    Web: ["website-inspector"],
    Share: ["quick-share", "personal-notes", "url-shortener", "file-manager"]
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
      try {
        localStorage.setItem(storageKey, JSON.stringify(state));
      } catch {
        // Keep favorites usable in memory when this browser disallows storage.
      }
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

    mount.classList.add("tool-space", "internet-space");
    const titles = {
      Network: t("Mạng", "Network"),
      Developer: t("Lập trình", "Developer"),
      Content: t("Nội dung", "Content"),
      Web: "Web",
      Share: t("Chia sẻ", "Sharing"),
      Other: t("Khác", "Other")
    };
    const heading = document.createElement("div");
    heading.className = "tool-filter";
    const search = document.createElement("input");
    search.className = "form-control form-control-sm";
    search.type = "search";
    search.placeholder = t("Tìm tiện ích…", "Search utilities…");
    search.setAttribute("aria-label", search.placeholder);
    const scope = document.createElement("select");
    scope.className = "form-select form-select-sm";
    scope.setAttribute("aria-label", t("Hiển thị", "Show"));
    scope.add(new Option(t("Tất cả tiện ích", "All utilities"), "all"));
    scope.add(new Option(t("Yêu thích", "Favorites"), "favorites"));
    scope.add(new Option(t("Dùng gần đây", "Recent"), "recent"));
    for (const [value, caption] of Object.entries(titles)) {
      scope.add(new Option(caption, value));
    }
    const count = document.createElement("output");
    count.className = "tool-count";
    count.setAttribute("aria-label", t("Kết quả", "Results"));
    const clear = document.createElement("button");
    clear.className = "btn btn-sm btn-light-primary";
    clear.type = "button";
    clear.textContent = t("Xóa bộ lọc", "Clear filters");
    clear.addEventListener("click", () => {
      search.value = "";
      scope.value = "all";
      render();
      search.focus();
    });
    heading.append(search, scope, count, clear);
    const host = document.createElement("div");
    host.className = "tool-catalog";
    host.setAttribute("aria-busy", "true");
    host.textContent = t("Đang tải tiện ích…", "Loading utilities…");
    mount.replaceChildren(heading, host);

    let all = [];

    function card(item) {
      const col = document.createElement("div");
      col.className = "tool-item";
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
      badge.textContent = titles[category(item.id)];
      info.append(name, badge);

      const star = document.createElement("button");
      star.type = "button";
      star.className = "btn btn-sm btn-icon btn-light-warning";
      star.title = t("Yêu thích", "Favorite");
      star.setAttribute("aria-pressed", String(state.favorites.includes(item.id)));
      star.setAttribute("aria-label", star.title + " · " + item.name);
      star.dataset.favorite = item.id;
      star.textContent = state.favorites.includes(item.id) ? "★" : "☆";
      star.addEventListener("click", () => {
        favorite(item.id);
        render();
        (
          Array.from(host.querySelectorAll("[data-favorite]")).find(button => button.dataset.favorite === item.id) ||
          scope
        ).focus({ preventScroll: true });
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

    const normalize = value =>
      String(value)
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d");
    function render() {
      const words = normalize(search.value.trim()).split(/\s+/);
      const group = scope.value;
      const items =
        group === "all"
          ? all
          : Object.hasOwn(titles, group)
            ? all.filter(item => category(item.id) === group)
            : state[group].map(id => all.find(item => item.id === id)).filter(Boolean);
      const visible = items.filter(item => {
        const haystack = normalize(
          [item.name, item.description, item.id, category(item.id), titles[category(item.id)]].join(" ")
        );
        return words.every(word => haystack.includes(word));
      });
      count.textContent = visible.length + " / " + items.length;
      clear.disabled = !search.value && group === "all";
      host.replaceChildren();
      for (const item of visible) host.append(card(item));
      if (!visible.length) {
        const empty = document.createElement("p");
        empty.className = "tool-status tool-wide";
        empty.textContent =
          !items.length && group === "favorites"
            ? t("Bấm ngôi sao trên thẻ để lưu tiện ích tại đây.", "Select the star on a card to save it here.")
            : !items.length && group === "recent"
              ? t(
                  "Các tiện ích bạn mở từ đây sẽ xuất hiện trong danh sách này.",
                  "Tools you open here will appear in this list."
                )
              : t("Không tìm thấy tiện ích.", "No utilities found.");
        host.append(empty);
      }
    }
    async function load() {
      host.setAttribute("aria-busy", "true");
      search.disabled = scope.disabled = clear.disabled = true;
      try {
        const response = await App.request("/api/addons");
        all = (response.data || []).filter(item => item.id !== "internet-toolbox");
        search.disabled = scope.disabled = false;
        render();
      } catch (error) {
        const retry = document.createElement("button");
        retry.className = "btn btn-sm btn-light-primary";
        retry.type = "button";
        retry.textContent = t("Thử lại", "Retry");
        retry.addEventListener("click", load, { once: true });
        host.replaceChildren(document.createTextNode(error.message), retry);
      } finally {
        host.removeAttribute("aria-busy");
      }
    }
    scope.addEventListener("change", render);
    search.addEventListener("input", render);
    void load();
  }

  window.InternetToolbox = { init };
})();
