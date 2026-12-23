"use strict";

(() => {
  const localHref = value =>
    typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !/[\\\x00-\x20\x7f]/.test(value);

  function icon(name) {
    const element = document.createElement("i");
    const safe = typeof name === "string" && /^ki-[a-z0-9-]+$/.test(name) ? name : "ki-magnifier";
    element.className = "ki-outline " + safe;
    element.setAttribute("aria-hidden", "true");
    return element;
  }

  function normalize(value) {
    return value
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replaceAll("\u0111", "d");
  }

  function highlight(title, query) {
    const text = title.textContent.normalize("NFC");
    const plain = normalize(text);
    const start = plain.indexOf(query);
    if (start < 0 || plain.length !== text.length) return;
    const match = document.createElement("mark");
    match.textContent = text.slice(start, start + query.length);
    title.replaceChildren(text.slice(0, start), match, text.slice(start + query.length));
  }

  // Both searches keep focus in the input. Each caller supplies its own permitted destinations.
  function navigationSearch(root, close) {
    const input = root.querySelector("input");
    const results = root.querySelector(".nav-search-results");
    const status = root.querySelector(".nav-search-status");
    const clear = root.querySelector(".nav-search-clear");
    const global = root.hasAttribute("data-global-search");
    const retry = root.querySelector("[data-global-search-retry]");
    let active;

    function select(link) {
      if (active === link) return;
      active?.setAttribute("aria-selected", "false");
      active = link;
      if (!link) return input.removeAttribute("aria-activedescendant");
      link.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", link.id);
    }

    function reset() {
      select(null);
      results.replaceChildren();
      status.replaceChildren();
      clear.hidden = !input.value;
      if (retry) retry.hidden = true;
      input.setAttribute("aria-expanded", "false");
    }

    function message(text, state) {
      reset();
      status.dataset.state = state;
      if (state === "loading") {
        const spinner = document.createElement("span");
        spinner.className = "spinner-border spinner-border-sm";
        spinner.setAttribute("aria-hidden", "true");
        spinner.dataset.globalSearchSpinner = "";
        status.append(spinner);
      } else {
        status.append(icon(state === "error" ? "ki-information-2" : "ki-magnifier"));
      }
      status.append(text);
      if (retry) retry.hidden = state !== "error";
    }

    function render(items, heading, empty) {
      reset();
      const query = normalize(input.value.trim());
      for (const item of items) {
        if (!localHref(item?.href)) continue;
        const link = document.createElement("a");
        link.href = item.href;
        link.id = results.id + "-" + results.childElementCount;
        link.className = "nav-search-option";
        link.tabIndex = -1;
        if (global) link.dataset.globalSearchResult = "1";
        link.setAttribute("role", "option");
        link.setAttribute("aria-selected", "false");
        const symbol = document.createElement("span");
        symbol.className = "nav-search-symbol";
        symbol.append(icon(item.icon));
        const body = document.createElement("span");
        body.className = "nav-search-copy";
        const title = document.createElement("strong");
        title.textContent = String(item.title || item.href);
        if (query) highlight(title, query);
        body.append(title);
        if (item.description) {
          const detail = document.createElement("small");
          detail.textContent = String(item.description);
          body.append(detail);
        }
        link.append(symbol, body);
        if (item.group) {
          const group = document.createElement("span");
          group.className = "badge badge-light";
          group.textContent = String(item.group);
          link.append(group);
        }
        link.append(icon("ki-arrow-right"));
        results.append(link);
      }
      if (!results.childElementCount) return message(empty, "empty");
      status.dataset.state = "ready";
      status.textContent = heading;
      if (query) {
        const count = document.createElement("span");
        count.className = "badge badge-light-primary";
        count.textContent = String(results.childElementCount);
        status.append(count);
      }
      results.scrollTop = 0;
      input.setAttribute("aria-expanded", "true");
    }

    input.addEventListener("keydown", event => {
      if (event.isComposing || event.defaultPrevented) return;
      const first = results.firstElementChild;
      if (first && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        select(
          event.key === "ArrowDown"
            ? active?.nextElementSibling || first
            : active?.previousElementSibling || results.lastElementChild
        );
        active.scrollIntoView({ block: "nearest" });
      } else if (first && event.key === "Enter" && (active || input.value.trim())) {
        event.preventDefault();
        (active || first).click();
      }
    });
    results.addEventListener("pointermove", event => {
      const link = event.target.closest('[role="option"]');
      if (link && event.pointerType === "mouse") select(link);
    });
    results.addEventListener("click", event => {
      if (event.target.closest("a")) close();
    });
    root.addEventListener("mousedown", event => {
      if (event.button === 0 && event.target.closest(".nav-search-option, .nav-search-clear")) event.preventDefault();
    });
    clear.addEventListener("click", () => {
      input.value = "";
      input.focus();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return { render, message, reset, normalize };
  }

  window.App.navigationSearch = navigationSearch;
  const root = document.querySelector("[data-global-search]");
  if (!root || root.dataset.bound === "1" || !window.bootstrap?.Dropdown) return;
  root.dataset.bound = "1";
  const toggle = root.querySelector("[data-global-search-toggle]");
  const input = root.querySelector("[data-global-search-input]");
  const retry = root.querySelector("[data-global-search-retry]");
  // Metronic 8.2.1 KTSearch references an undeclared minLength on focus.
  const dropdown = window.bootstrap.Dropdown.getOrCreateInstance(toggle, { autoClose: "outside" });
  const list = navigationSearch(root, () => dropdown.hide());
  let timer, controller;

  function shortcuts() {
    const links = document.querySelectorAll("#kt_app_sidebar .app-sidebar-menu a.menu-link");
    return Array.from(links)
      .filter(link => getComputedStyle(link.parentElement).display !== "none")
      .map(link => ({
        title: link.querySelector(".menu-title")?.textContent.trim(),
        href: link.getAttribute("href"),
        icon: link.querySelector("i")?.className.match(/\bki-(?!outline\b)[a-z0-9-]+/)?.[0]
      }));
  }

  function cancel() {
    window.clearTimeout(timer);
    controller?.abort();
  }

  async function run(query) {
    controller = new AbortController();
    const { signal } = controller;
    try {
      const response = await window.App.request("/api/search?q=" + encodeURIComponent(query), { signal });
      if (signal.aborted || input.value.trim() !== query) return;
      const payload = response?.data || response;
      list.render(Array.isArray(payload?.items) ? payload.items : [], App.t("search.results"), App.t("search.empty"));
    } catch (error) {
      if (!signal.aborted && error?.name !== "AbortError") list.message(App.t("search.error"), "error");
    }
  }

  function schedule() {
    cancel();
    const query = input.value.trim();
    if (!query) {
      list.render(shortcuts(), App.t("search.quick_access"), App.t("search.hint"));
      return;
    }
    list.message(App.t("search.loading"), "loading");
    timer = window.setTimeout(() => run(query), 180);
  }

  input.addEventListener("input", schedule);
  retry.addEventListener("click", () => {
    input.focus();
    schedule();
  });
  toggle.addEventListener("shown.bs.dropdown", () => {
    schedule();
    input.focus();
    input.select();
  });
  toggle.addEventListener("hidden.bs.dropdown", () => {
    cancel();
    list.reset();
  });

  document.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing) return;
    const target = event.target;
    const editable =
      target instanceof HTMLElement &&
      (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable);
    const commandK = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
    const slash = event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !editable;

    if (commandK && document.querySelector("[data-operation-inspector]")) return;
    if (commandK || slash) {
      event.preventDefault();
      dropdown.show();
      input.focus();
      input.select();
    }
  });
})();
