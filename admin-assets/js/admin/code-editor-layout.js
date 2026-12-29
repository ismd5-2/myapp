"use strict";
window.createCodeEditorLayout = ctx => {
  const {
    node,
    button,
    t,
    primary,
    host,
    main,
    toolbar,
    tabBar,
    tabs,
    current,
    active,
    select,
    attach,
    options,
    monaco,
    signal,
    preferences,
    setPreferences
  } = ctx;
  const modeButtons = new Map();
  const controls = node("div", "", "editor-layout d-flex flex-wrap align-items-center gap-1");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", t("editor_layout"));
  const media = matchMedia("(min-width: 992px)");
  const bounded = (value, min, max) => Math.min(max, Math.max(min, value));
  const first = ctx.primaryHost;
  first.dataset.editorPane = "primary";
  const divider = node("div", "", "bg-light-primary rounded");
  const bottom = node("div", "", "bg-light-primary rounded");
  const full = button(t("fullscreen"), () => fullscreen(!maximized), "btn btn-sm btn-light-primary");
  full.dataset.editorLayout = "fullscreen";
  let mode = preferences.split || "single",
    ratio = preferences.ratio || 50,
    height = preferences.height || 520;
  let maximized = false,
    previousOverflow = "",
    second,
    secondary,
    detached,
    restoreSecondary,
    dragging;
  host.style.display = "grid";
  host.style.overflow = "hidden";
  host.after(bottom);
  controls.append(full);
  for (const key of ["vertical", "horizontal", "single"]) {
    const control = button("", () => split(key), "btn btn-sm btn-icon btn-light-primary");
    control.title = t("split_" + key);
    control.setAttribute("aria-label", control.title);
    control.append(node("span", "", "editor-split-icon"));
    control.dataset.editorLayout = key;
    modeButtons.set(key, control);
    controls.append(control);
  }
  toolbar.append(controls);
  function dimensions() {
    const vertical = mode === "vertical";
    const tracks = "minmax(0,calc(" + ratio + "% - 5px)) 10px minmax(0,1fr)";
    host.style.gridTemplateColumns = secondary && vertical ? tracks : "minmax(0,1fr)";
    host.style.gridTemplateRows = secondary && !vertical ? tracks : "minmax(0,1fr)";
    host.style.height = maximized
      ? "max(300px,calc(100dvh - " +
        (Math.ceil(host.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop) + 88) +
        "px))"
      : height + "px";
    divider.style.cursor = vertical ? "col-resize" : "row-resize";
    divider.setAttribute("aria-orientation", vertical ? "vertical" : "horizontal");
    divider.setAttribute("aria-valuenow", String(ratio));
    bottom.setAttribute("aria-valuenow", String(height));
    bottom.hidden = maximized;
    host.dataset.editorSplit = secondary ? mode : "single";
    for (const [key, control] of modeButtons) {
      control.hidden = !media.matches;
      control.setAttribute("aria-pressed", String(key === host.dataset.editorSplit));
      control.classList.toggle("active", key === host.dataset.editorSplit);
    }
  }
  function fullscreen(enabled) {
    if (enabled === maximized) return;
    maximized = enabled;
    if (enabled) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      main.classList.add("bg-body", "p-4");
      Object.assign(main.style, {
        position: "fixed",
        inset: "0",
        width: "100%",
        maxWidth: "none",
        height: "100dvh",
        overflow: "auto",
        zIndex: "1044",
        margin: "0"
      });
      main.scrollTop = 0;
    } else {
      document.body.style.overflow = previousOverflow;
      main.classList.remove("bg-body", "p-4");
      for (const key of ["position", "inset", "width", "maxWidth", "height", "overflow", "zIndex", "margin"])
        main.style[key] = "";
    }
    full.textContent = t(enabled ? "exit_fullscreen" : "fullscreen");
    full.setAttribute("aria-pressed", String(enabled));
    main.dataset.editorFullscreen = String(enabled);
    dimensions();
    current().focus();
  }
  function separator(el, splitter) {
    const min = splitter ? 20 : 280,
      max = splitter ? 80 : 1400;
    el.tabIndex = 0;
    el.style.touchAction = "none";
    el.dataset.editorResize = splitter ? "split" : "height";
    el.setAttribute("role", "separator");
    el.setAttribute("aria-label", t(splitter ? "resize_split" : "resize_height"));
    el.setAttribute("aria-valuemin", String(min));
    el.setAttribute("aria-valuemax", String(max));
    if (!splitter) {
      el.style.height = "8px";
      el.style.cursor = "row-resize";
      el.setAttribute("aria-orientation", "horizontal");
    }
    const commit = () => setPreferences(splitter ? { ratio } : { height });
    function adjust(value) {
      const next = bounded(Math.round(value), min, max);
      if (splitter) ratio = next;
      else height = next;
      dimensions();
    }
    el.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      el.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    el.addEventListener("pointermove", event => {
      if (!el.hasPointerCapture(event.pointerId)) return;
      const rect = host.getBoundingClientRect();
      const across = splitter && mode === "vertical";
      const pixels = across ? event.clientX - rect.left : event.clientY - rect.top;
      adjust(splitter ? (100 * pixels) / (across ? rect.width : rect.height) : pixels);
    });
    el.addEventListener("lostpointercapture", commit);
    el.addEventListener("keydown", event => {
      const across = splitter && mode === "vertical";
      const back = across ? "ArrowLeft" : "ArrowUp",
        next = across ? "ArrowRight" : "ArrowDown";
      if (!["Home", "End", back, next].includes(event.key)) return;
      event.preventDefault();
      const step = splitter ? 5 : 24;
      adjust(
        event.key === "Home"
          ? min
          : event.key === "End"
            ? max
            : (splitter ? ratio : height) + (event.key === back ? -step : step)
      );
      commit();
    });
  }
  separator(divider, true);
  separator(bottom, false);
  function present() {
    for (const pane of [primary, secondary].filter(Boolean)) {
      const el = pane === primary ? first : second;
      const focused = pane === current();
      el.style.boxShadow = focused && secondary ? "inset 0 0 0 2px var(--bs-primary)" : "";
      el.dataset.editorFocused = String(focused);
      if (!pane.getModel() && active()?.model && !active().model.isDisposed()) pane.setModel(active().model);
    }
  }
  function describe(pane) {
    const tab = [...tabs.values()].find(item => item.model === pane.getModel());
    if (!tab) return null;
    return {
      path: tab.path,
      position: pane.getPosition(),
      scrollTop: Math.round(pane.getScrollTop()),
      scrollLeft: Math.round(pane.getScrollLeft())
    };
  }
  function restoreView(pane, state) {
    const tab = tabs.get(state?.path);
    if (!tab || tab.model.isDisposed()) return;
    pane.setModel(tab.model);
    if (state.position) pane.setPosition(state.position);
    pane.setScrollPosition({ scrollTop: state.scrollTop, scrollLeft: state.scrollLeft });
  }
  function snapshot() {
    const a = describe(primary);
    const b = secondary ? describe(secondary) : restoreSecondary?.other;
    if (!a || !b || !tabs.has(b.path) || mode === "single") return;
    const swapped = !secondary && restoreSecondary?.swapped;
    return { views: swapped ? [b, a] : [a, b], focus: swapped || current() === secondary ? 1 : 0 };
  }
  function restore(state) {
    if (!state || mode === "single") return;
    const { views, focus } = state;
    if (!secondary) {
      restoreSecondary = { other: views[1 - focus], swapped: focus === 1 };
      return;
    }
    restoreView(primary, views[0]);
    restoreView(secondary, views[1]);
    const view = focus ? secondary : primary;
    select(view);
    view.focus();
  }
  function collapse() {
    if (!secondary) return;
    const model = secondary.getModel();
    const view = secondary.saveViewState();
    const swapped = current() === secondary;
    restoreSecondary = mode !== "single" ? { other: describe(swapped ? primary : secondary), swapped } : null;
    if (current() === secondary) {
      primary.setModel(model);
      if (view) primary.restoreViewState(view);
      select(primary);
    }
    detached?.();
    secondary.dispose();
    secondary = null;
    second.remove();
    divider.remove();
  }
  function adapt() {
    if (!media.matches || mode === "single") collapse();
    else if (!secondary) {
      second = node("div", "", "min-w-0 h-100 p-1");
      second.style.minHeight = "0";
      second.style.overflow = "hidden";
      second.dataset.editorPane = "secondary";
      host.append(divider, second);
      secondary = monaco.editor.create(second, {
        ...options(),
        automaticLayout: true,
        scrollBeyondLastLine: false,
        model: primary.getModel(),
        ariaLabel: t("secondary_editor")
      });
      if (primary.getModel()) secondary.restoreViewState(primary.saveViewState());
      detached = attach(secondary);
      if (restoreSecondary) {
        const { other, swapped } = restoreSecondary;
        restoreSecondary = null;
        restoreView(swapped ? primary : secondary, other);
        if (swapped) select(secondary);
      }
    }
    dimensions();
    present();
  }
  function split(next) {
    mode = next;
    if (next === "single") restoreSecondary = null;
    adapt();
    setPreferences({ split: mode });
    if (secondary) secondary.focus();
    else primary.focus();
    ctx.update();
  }
  function reorder(source, target) {
    const order = [...tabs.values()];
    const from = order.indexOf(source);
    if (from < 0 || target < 0 || target >= order.length || from === target) return;
    order.splice(from, 1);
    order.splice(target, 0, source);
    tabs.clear();
    for (const tab of order) tabs.set(tab.path, tab);
    ctx.update();
    const link = tabBar.querySelectorAll('[role="tab"]')[target];
    link?.focus();
    link?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function movable(link, tab) {
    link.draggable = true;
    link.setAttribute("aria-keyshortcuts", "Alt+Shift+ArrowLeft Alt+Shift+ArrowRight");
    link.addEventListener("keydown", event => {
      if (!event.altKey || !event.shiftKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      reorder(tab, [...tabs.values()].indexOf(tab) + (event.key === "ArrowLeft" ? -1 : 1));
    });
    link.addEventListener("dragstart", event => {
      dragging = tab;
      event.dataTransfer.setData("application/x-editor-tab", "move");
      event.dataTransfer.effectAllowed = "move";
    });
    link.addEventListener("dragend", () => {
      dragging = null;
    });
    link.addEventListener("dragover", event => {
      if (dragging) event.preventDefault();
    });
    link.addEventListener("drop", event => {
      if (!dragging || !event.dataTransfer.types.includes("application/x-editor-tab")) return;
      event.preventDefault();
      reorder(dragging, [...tabs.values()].indexOf(tab));
      dragging = null;
    });
  }
  window.addEventListener(
    "keydown",
    event => {
      if (window.Swal?.isVisible() || event.defaultPrevented) return;
      if (event.key === "Escape" && maximized) fullscreen(false);
      if (event.ctrlKey && event.altKey && secondary && ["1", "2"].includes(event.key)) {
        event.preventDefault();
        (event.key === "1" ? primary : secondary).focus();
      }
    },
    { signal }
  );
  media.addEventListener("change", adapt, { signal });
  window.addEventListener("resize", dimensions, { signal });
  adapt();
  return {
    movable,
    present,
    snapshot,
    restore,
    configure(values) {
      primary.updateOptions(values);
      secondary?.updateOptions(values);
    },
    cleanup() {
      if (maximized) fullscreen(false);
      detached?.();
      secondary?.dispose();
      primary.dispose();
      restoreSecondary = null;
    }
  };
};
