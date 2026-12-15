"use strict";
window.createCodeEditorMobile = ctx => {
  const { node, button, t, host, main, sidebar, toolbar, tabBar, primary, signal, save, active, setPreferences } = ctx;
  const narrow = matchMedia("(max-width: 991.98px)");
  const viewport = window.visualViewport;
  const more = node("div");
  const available = node("div", "", "d-flex flex-wrap align-items-center gap-2 pb-2");
  more.append(available);
  const commands = [...toolbar.children].slice(1);
  const grid = sidebar.parentElement;
  const keys = node("div", "", "overflow-auto mb-1");
  keys.dataset.editorKeys = "1";
  keys.setAttribute("role", "group");
  keys.setAttribute("aria-label", t("mobile_keys"));
  keys.style.whiteSpace = "nowrap";
  const files = button(t("mobile_files"), () => drawer(sidebar.hidden), "btn btn-sm btn-light-primary");
  const expand = button(t("mobile_more"), () => details(more.hidden), "btn btn-sm btn-light");
  const toggle = button(
    t("mobile_keys"),
    () => {
      enabled = !enabled;
      setPreferences({ mobileKeys: enabled });
      present();
    },
    "btn btn-sm btn-light"
  );
  files.dataset.editorDrawer = "1";
  expand.dataset.editorMore = "1";
  toggle.dataset.editorKeysToggle = "1";
  sidebar.id = "code-editor-files";
  more.id = "code-editor-actions";
  files.setAttribute("aria-controls", sidebar.id);
  expand.setAttribute("aria-controls", more.id);
  toolbar.after(more, keys);
  let previous,
    composing = false,
    ctrl = false,
    enabled = ctx.preferences.mobileKeys !== false,
    frame;
  function drawer(open) {
    sidebar.hidden = narrow.matches && !!active() && !open;
    files.setAttribute("aria-expanded", String(!sidebar.hidden));
    if (open && narrow.matches) {
      details(false);
      sidebar.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
      sidebar.scrollIntoView({ block: "nearest" });
    }
  }
  function details(open) {
    more.hidden = !narrow.matches || !open;
    expand.setAttribute("aria-expanded", String(!more.hidden));
    if (open) drawer(false);
    measure();
  }
  function measure() {
    cancelAnimationFrame(frame);
    if (!narrow.matches || signal.aborted) return;
    frame = requestAnimationFrame(() => {
      if (composing || !active() || !narrow.matches || signal.aborted) return;
      const nav = document.querySelector("[data-mobile-bottom-nav]")?.getBoundingClientRect();
      const height = Math.min(
        viewport?.height || innerHeight,
        nav?.height && main.dataset.editorFullscreen !== "true" ? nav.top - (viewport?.offsetTop || 0) : innerHeight
      );
      const space = tabBar.offsetHeight + toolbar.offsetHeight + keys.offsetHeight + 26;
      host.style.maxHeight = Math.max(80, Math.floor(height - space)) + "px";
      if (!primary.hasTextFocus() || !sidebar.hidden || !more.hidden) return;
      primary.layout();
      primary.revealPositionInCenterIfOutsideViewport(primary.getPosition());
      const rect = host.getBoundingClientRect();
      const bottom = (viewport?.offsetTop || 0) + height;
      const difference =
        rect.bottom > bottom
          ? rect.bottom - bottom + 5
          : Math.min(0, rect.top - (viewport?.offsetTop || 0) - keys.offsetHeight - 5);
      if (Math.abs(difference) > 1) (main.dataset.editorFullscreen === "true" ? main : window).scrollBy(0, difference);
    });
  }
  function latch(value) {
    ctrl = value;
    control.setAttribute("aria-pressed", String(value));
    control.classList.toggle("active", value);
    shortcuts.hidden = !value;
    normal.hidden = value;
    keys.scrollLeft = 0;
  }
  function key(parent, name, label, command, text) {
    const el = button(
      label,
      () => {
        if (!narrow.matches || !primary.hasTextFocus() || composing || keys.hidden || window.Swal?.isVisible()) return;
        if (name === "ctrl") return latch(!ctrl);
        latch(false);
        if (name === "save") return save();
        if (name === "escape") {
          primary.trigger("keyboard", "hideSuggestWidget");
          primary.trigger("keyboard", "closeFindWidget");
          primary.trigger("keyboard", "cancelSelection");
          return;
        }
        primary.trigger("keyboard", command, text ? { text } : undefined);
      },
      "btn btn-sm btn-light fw-bold px-3 me-1"
    );
    el.dataset.editorKey = name;
    el.style.minWidth = "39px";
    el.style.minHeight = "39px";
    el.tabIndex = -1;
    parent.append(el);
    return el;
  }
  // Keep the IME attached to Monaco while tapping a key. Never focus a
  // hidden pane or forward a key intended for a terminal, dialog or search.
  for (const event of ["pointerdown", "mousedown"]) keys.addEventListener(event, e => e.preventDefault(), { signal });
  const control = key(keys, "ctrl", "Ctrl");
  const normal = node("span"),
    shortcuts = node("span");
  keys.append(normal, shortcuts);
  key(normal, "tab", "Tab", "tab");
  key(normal, "escape", "Esc");
  for (const [direction, label] of [
    ["Left", "←"],
    ["Right", "→"],
    ["Up", "↑"],
    ["Down", "↓"]
  ]) {
    const arrow = key(normal, direction, label, "cursor" + direction);
    arrow.setAttribute("aria-label", t("move_" + direction.toLowerCase()));
  }
  for (const symbol of ["(", ")", "{", "}", "[", "]", "'", '"', ":", ";", "=", "/", "_", "<", ">"]) {
    key(normal, symbol, symbol, "type", symbol);
  }
  key(shortcuts, "save", "S");
  key(shortcuts, "undo", "Z", "undo");
  key(shortcuts, "redo", "Y", "redo");
  key(shortcuts, "all", "A", "editor.action.selectAll");
  latch(false);
  function present() {
    const tab = active();
    if (tab !== previous) {
      previous = tab;
      drawer(!tab);
      details(false);
      latch(false);
      measure();
    }
    keys.hidden = !narrow.matches || !enabled || !tab;
    toggle.classList.toggle("active", enabled);
    toggle.setAttribute("aria-pressed", String(enabled));
    files.disabled = !tab;
  }
  function adapt() {
    if (narrow.matches) {
      available.append(...commands, toggle);
      toolbar.prepend(files);
      toolbar.append(expand);
      more.after(sidebar);
      sidebar.style.margin = "0 0 0.5rem";
      sidebar.style.padding = "0";
      sidebar.style.width = "100%";
    } else {
      toolbar.append(...commands);
      grid.prepend(sidebar);
      files.remove();
      expand.remove();
      toggle.remove();
      host.style.maxHeight = "";
      for (const prop of ["margin", "padding", "width"]) sidebar.style[prop] = "";
    }
    drawer(!active());
    details(false);
    present();
  }
  main.addEventListener(
    "keydown",
    event => {
      if (event.key !== "Escape" || !narrow.matches || event.defaultPrevented || window.Swal?.isVisible()) return;
      if (active() && !sidebar.hidden) {
        drawer(false);
        files.focus();
      } else if (!more.hidden) {
        details(false);
        expand.focus();
      } else return;
      event.preventDefault();
    },
    { signal }
  );
  const subscriptions = [
    primary.onDidFocusEditorText(() => {
      drawer(false);
      details(false);
    }),
    primary.onDidBlurEditorText(() => latch(false)),
    primary.onDidCompositionStart(() => {
      composing = true;
    }),
    primary.onDidCompositionEnd(() => {
      composing = false;
      measure();
    })
  ];
  narrow.addEventListener("change", adapt, { signal });
  (viewport || window).addEventListener("resize", measure, { signal });
  signal.addEventListener(
    "abort",
    () => {
      cancelAnimationFrame(frame);
      subscriptions.forEach(event => event.dispose());
    },
    { once: true }
  );
  adapt();
  return { present };
};
