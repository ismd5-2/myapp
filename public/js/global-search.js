"use strict";

(() => {
  const root = document.querySelector("[data-global-search]");
  if (!root || root.dataset.bound === "1") return;
  root.dataset.bound = "1";

  const toggle = root.querySelector("[data-global-search-toggle]");
  const input = root.querySelector("[data-global-search-input]");
  const results = root.querySelector("[data-global-search-results]");
  const status = root.querySelector("[data-global-search-status]");
  const spinner = root.querySelector("[data-global-search-spinner]");
  const clear = root.querySelector("[data-global-search-clear]");
  if (!toggle || !input || !results || !status || !window.bootstrap?.Dropdown) return;

  const dropdown = window.bootstrap.Dropdown.getOrCreateInstance(toggle, { autoClose: "outside" });
  // Reuse Metronic's KTSearch lifecycle for focus/clear behavior while app logic handles debounced remote results.
  const metronicSearch =
    typeof window.KTSearch === "function"
      ? new window.KTSearch(root, { layout: "inline", keypress: false, enter: false, showOnFocus: false })
      : null;
  const labels = {
    hint: root.dataset.searchHint || App.t("frontend.global_search.search"),
    empty: root.dataset.searchEmpty || App.t("frontend.global_search.no_results"),
    error: root.dataset.searchError || App.t("frontend.global_search.search_failed")
  };

  let timer = null;
  let controller = null;
  let activeIndex = -1;

  const localHref = value =>
    typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !/[\\\x00-\x20\x7f]/.test(value);

  function entries() {
    return Array.from(results.querySelectorAll("[data-global-search-result]"));
  }

  function setBusy(value) {
    spinner?.classList.toggle("d-none", !value);
    clear?.classList.toggle("d-none", value || !input.value);
  }

  function showStatus(message) {
    results.replaceChildren();
    status.textContent = message;
    status.classList.remove("d-none");
    activeIndex = -1;
    input.removeAttribute("aria-activedescendant");
  }

  function setActive(index) {
    const items = entries();
    if (!items.length) {
      activeIndex = -1;
      return;
    }
    activeIndex = (index + items.length) % items.length;
    for (const [position, item] of items.entries()) {
      const active = position === activeIndex;
      item.classList.toggle("bg-light-primary", active);
      item.setAttribute("aria-selected", String(active));
      if (active) {
        input.setAttribute("aria-activedescendant", item.id);
        item.scrollIntoView({ block: "nearest" });
      }
    }
  }

  function icon(name) {
    const element = document.createElement("i");
    const safe = typeof name === "string" && /^ki-[a-z0-9-]+$/.test(name) ? name : "ki-magnifier";
    element.className = "ki-duotone " + safe + " fs-2 text-primary";
    return element;
  }

  function render(items) {
    results.replaceChildren();
    activeIndex = -1;
    input.removeAttribute("aria-activedescendant");

    if (!Array.isArray(items) || !items.length) {
      showStatus(labels.empty);
      return;
    }

    status.classList.add("d-none");
    items.forEach((item, index) => {
      if (!localHref(item?.href)) return;

      const link = document.createElement("a");
      link.href = item.href;
      link.id = "global-search-result-" + index;
      link.className = "d-flex align-items-center gap-3 p-3 rounded-3 text-decoration-none text-gray-800";
      link.dataset.globalSearchResult = "1";
      link.setAttribute("role", "option");
      link.setAttribute("aria-selected", "false");

      const symbol = document.createElement("span");
      symbol.className = "symbol symbol-40px flex-shrink-0";
      const symbolLabel = document.createElement("span");
      symbolLabel.className = "symbol-label bg-light-primary";
      symbolLabel.append(icon(item.icon));
      symbol.append(symbolLabel);

      const body = document.createElement("span");
      body.className = "d-flex flex-column flex-grow-1 min-w-0";

      const top = document.createElement("span");
      top.className = "d-flex align-items-center gap-2";
      const title = document.createElement("strong");
      title.className = "text-gray-900 fs-7 text-break";
      title.textContent = String(item.title || item.href);
      top.append(title);

      if (item.group) {
        const badge = document.createElement("span");
        badge.className = "badge badge-light-primary fs-9 flex-shrink-0";
        badge.textContent = String(item.group);
        top.append(badge);
      }

      const detail = document.createElement("span");
      detail.className = "text-muted fs-8 text-break mt-1";
      detail.textContent = String(item.description || item.href);

      body.append(top, detail);
      link.append(symbol, body);
      link.addEventListener("mouseenter", () => setActive(entries().indexOf(link)));
      link.addEventListener("click", () => dropdown.hide());
      results.append(link);
    });

    if (!entries().length) showStatus(labels.empty);
  }

  async function run(query) {
    controller?.abort();
    controller = new AbortController();
    setBusy(true);

    try {
      const response = await window.App.request("/api/search?q=" + encodeURIComponent(query), {
        signal: controller.signal
      });
      if (input.value.trim() !== query) return;
      const payload = response?.data || response;
      render(payload?.items || []);
    } catch (error) {
      if (error?.name === "AbortError") return;
      if (input.value.trim() === query) showStatus(error?.message || labels.error);
    } finally {
      if (input.value.trim() === query) setBusy(false);
    }
  }

  function schedule() {
    if (timer) window.clearTimeout(timer);
    controller?.abort();

    const query = input.value.trim();
    setBusy(false);
    clear?.classList.toggle("d-none", !query);

    if (!query) {
      showStatus(labels.hint);
      return;
    }

    spinner?.classList.remove("d-none");
    clear?.classList.add("d-none");
    timer = window.setTimeout(() => run(query), 180);
  }

  function openSearch() {
    dropdown.show();
    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 0);
  }

  input.addEventListener("input", schedule);
  input.addEventListener("keydown", event => {
    const items = entries();
    if (event.key === "ArrowDown" && items.length) {
      event.preventDefault();
      setActive(activeIndex + 1);
    } else if (event.key === "ArrowUp" && items.length) {
      event.preventDefault();
      setActive(activeIndex - 1);
    } else if (event.key === "Enter" && activeIndex >= 0 && items[activeIndex]) {
      event.preventDefault();
      items[activeIndex].click();
    } else if (event.key === "Escape") {
      dropdown.hide();
      toggle.focus();
    }
  });

  clear?.addEventListener("click", () => {
    input.value = "";
    controller?.abort();
    if (timer) window.clearTimeout(timer);
    setBusy(false);
    showStatus(labels.hint);
    input.focus();
  });

  toggle.addEventListener("shown.bs.dropdown", () => input.focus());

  document.addEventListener("keydown", event => {
    const target = event.target;
    const editable =
      target instanceof HTMLElement &&
      (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable);
    const commandK = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
    const slash = event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !editable;

    if (commandK || slash) {
      event.preventDefault();
      openSearch();
    }
  });
})();
