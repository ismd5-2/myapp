"use strict";
(() => {
  // Only the current working value needs all fields. Copy mutable containers,
  // sharing immutable strings, and retain serialized edits instead of old drafts.
  function copyDraft(value) {
    if (Array.isArray(value)) return value.map(item => copyDraft(item) ?? null);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => [key, copyDraft(item)])
    );
  }
  function spliceText(before, after) {
    const limit = Math.min(before.length, after.length),
      block = 32768;
    let start = 0,
      end = 0;
    while (start + block <= limit && before.slice(start, start + block) === after.slice(start, start + block))
      start += block;
    while (start < limit && before.charCodeAt(start) === after.charCodeAt(start)) start++;
    while (
      end + block <= limit - start &&
      before.slice(before.length - end - block, before.length - end) ===
        after.slice(after.length - end - block, after.length - end)
    )
      end += block;
    while (
      end < limit - start &&
      before.charCodeAt(before.length - end - 1) === after.charCodeAt(after.length - end - 1)
    )
      end++;
    return [start, before.slice(start, before.length - end), after.slice(start, after.length - end)];
  }
  function edits(before, after, path, output) {
    if (before === after) return;
    const location = path.length === 1 && typeof path[0] === "string" ? path[0] : path;
    if (typeof before === "string" && typeof after === "string") {
      output.push([location, ...spliceText(before, after)]);
    } else if (Array.isArray(before) && Array.isArray(after)) {
      const length = Math.min(before.length, after.length);
      for (let i = 0; i < length; i++) edits(before[i], after[i], [...path, i], output);
      if (before.length !== after.length) output.push([location, length, before.slice(length), after.slice(length)]);
    } else if (
      before &&
      after &&
      typeof before === "object" &&
      typeof after === "object" &&
      !Array.isArray(before) &&
      !Array.isArray(after)
    ) {
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
        edits(
          Object.hasOwn(before, key) ? before[key] : undefined,
          Object.hasOwn(after, key) ? after[key] : undefined,
          [...path, key],
          output
        );
    } else output.push([location, before === undefined ? [] : [before], after === undefined ? [] : [after]]);
  }
  function replayEdits(current, encoded, forward) {
    const root = { draft: current };
    for (const change of JSON.parse(encoded)) {
      const path = ["draft"].concat(change[0]),
        key = path.pop();
      let target = root;
      for (const field of path) target = target[field];
      if (change.length === 3) {
        const replacement = change[forward ? 2 : 1];
        if (replacement.length)
          Object.defineProperty(target, key, {
            value: replacement[0],
            writable: true,
            enumerable: true,
            configurable: true
          });
        else delete target[key];
      } else {
        const at = change[1],
          removed = change[forward ? 2 : 3],
          inserted = change[forward ? 3 : 2],
          value = target[key];
        target[key] = value.slice(0, at).concat(inserted, value.slice(at + removed.length));
      }
    }
    return root.draft;
  }
  function packHistory(value, budget) {
    // Avoid encoding huge pastes/checkpoints just to learn they exceed the budget.
    let remaining = budget / 2;
    const fits = item => {
      if (typeof item === "string") remaining -= item.length;
      else if (item && typeof item === "object") return Object.values(item).every(fits);
      return remaining >= 0;
    };
    if (!fits(value)) return null;
    const text = JSON.stringify(value);
    return text.length * 2 <= budget ? text : null;
  }
  function createHistory(initial, { maxSteps = 100, maxBytes = 16 * 1024 * 1024, classic = false } = {}) {
    if (classic) return createSnapshotHistory(initial, { maxSteps, maxBytes });
    let current = copyDraft(initial),
      position = 0,
      bytes = 0,
      limited = false,
      serial = 0;
    const steps = [];
    function record(value) {
      const next = copyDraft(value),
        patch = [];
      edits(current, next, [], patch);
      if (!patch.length) return false;
      current = next;
      for (const discarded of steps.splice(position)) bytes -= discarded.bytes;
      const delta = packHistory(patch, maxBytes);
      if (!delta || maxSteps < 1) {
        steps.length = position = bytes = serial = 0;
        limited = true;
        return true;
      }
      const size = delta.length * 2;
      const checkpoint =
        ++serial % 16 === 0 ? packHistory(current, Math.min(maxBytes / 4, maxBytes - size - bytes)) : null;
      const cost = size + (checkpoint?.length || 0) * 2;
      steps.push({ delta, checkpoint, bytes: cost });
      bytes += cost;
      limited = false;
      while (steps.length > maxSteps || bytes > maxBytes) {
        bytes -= steps.shift().bytes;
        limited = true;
      }
      position = steps.length;
      return true;
    }
    function move(forward) {
      const step = steps[forward ? position : position - 1];
      if (!step) return null;
      const target = position + (forward ? 1 : -1),
        checkpoint = steps[target - 1]?.checkpoint;
      current = checkpoint ? JSON.parse(checkpoint) : replayEdits(current, step.delta, forward);
      position = target;
      return copyDraft(current);
    }
    return {
      record,
      undo: () => move(false),
      redo: () => move(true),
      state: () => ({
        undo: position,
        redo: steps.length - position,
        bytes,
        limited,
        checkpoints: steps.filter(entry => entry.checkpoint).length
      })
    };
  }
  function createSnapshotHistory(initial, { maxSteps = 100, maxBytes = 16 * 1024 * 1024 } = {}) {
    let values = [JSON.stringify(initial)],
      index = 0,
      bytes = values[0].length * 2,
      limited = bytes > maxBytes;
    const record = value => {
      const next = JSON.stringify(value);
      if (next === values[index]) return false;
      values = values.slice(0, index + 1);
      values.push(next);
      index++;
      bytes = values.reduce((sum, item) => sum + item.length * 2, 0);
      limited = false;
      while (values.length > 1 && (values.length > maxSteps + 1 || bytes > maxBytes)) {
        bytes -= values.shift().length * 2;
        index--;
        limited = true;
      }
      return true;
    };
    return {
      record,
      undo: () => (index > 0 ? JSON.parse(values[--index]) : null),
      redo: () => (index + 1 < values.length ? JSON.parse(values[++index]) : null),
      state: () => ({ undo: index, redo: values.length - index - 1, bytes, limited })
    };
  }
  function validUrl(value, image = false) {
    if (!value) return true;
    try {
      const url = new URL(value, location.origin);
      return ["http:", "https:", ...(image ? [] : ["mailto:", "tel:"])].includes(url.protocol);
    } catch {
      return false;
    }
  }
  function createAutosave(available, write, clock = window) {
    let timer,
      pending = false;
    const cancel = () => {
      clock.clearTimeout(timer);
      timer = undefined;
      pending = false;
    };
    const flush = () => {
      if (!pending || !available()) return;
      pending = false;
      write();
    };
    const schedule = () => {
      cancel();
      timer = clock.setTimeout(() => {
        timer = undefined;
        pending = true;
        flush();
      }, 1200);
    };
    return { schedule, cancel, flush };
  }
  function compareDrafts(published, draft, keys) {
    const changes = [];
    const fields = (a, b) => new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
    const equal = (a, b) => {
      if (a === b) return true;
      if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b))
        return false;
      for (const key of fields(a, b)) if (!equal(a[key], b[key])) return false;
      return true;
    };
    const add = (path, before, after) => {
      if (equal(before, after)) return;
      const kind = before === undefined ? "added" : after === undefined ? "deleted" : "modified";
      changes.push({ path, kind, before: structuredClone(before), after: structuredClone(after) });
    };
    const localized = (path, before, after) => {
      if (before && after && typeof before === "object" && typeof after === "object") {
        for (const key of fields(before, after)) localized(path + "." + key, before[key], after[key]);
      } else add(path, before, after);
    };
    for (const key of keys || ["header", "footer", "homepage", "css", "js", "head", "design", "navigation"])
      add(key, published[key], draft[key]);
    if (keys) return changes;
    const pages = value => new Map((value.pages || []).map(page => [page.slug, page]));
    const oldPages = pages(published),
      newPages = pages(draft);
    for (const slug of new Set([...oldPages.keys(), ...newPages.keys()]))
      add("pages." + slug, oldPages.get(slug), newPages.get(slug));
    add(
      "pages[]",
      [...oldPages.keys()].filter(k => newPages.has(k)),
      [...newPages.keys()].filter(k => oldPages.has(k))
    );
    for (const key of ["systemPages", "legalPages", "contact"]) localized(key, published[key] || {}, draft[key] || {});
    return changes;
  }
  function createPreviewTracker(read) {
    let latest = null;
    const stamp = () => JSON.stringify(read());
    const current = ticket => !!ticket && latest === ticket && ticket.stamp === stamp();
    return {
      begin() {
        latest = { stamp: stamp(), loaded: false };
        return latest;
      },
      current,
      loaded(ticket) {
        if (!current(ticket)) return false;
        ticket.loaded = true;
        return true;
      },
      ready: () => current(latest) && latest.loaded,
      clear() {
        latest = null;
      }
    };
  }
  const areas = (a, b) => compareDrafts(a, b).map(item => item.path);
  function reviewScope(published, saved, local) {
    return { unsaved: areas(saved, local), saved: areas(published, saved), total: areas(published, local) };
  }
  function sameReview(local, saved, previous, revision) {
    return revision === previous + 1 && areas(local, saved).length === 0;
  }
  window.LayoutStudioProfessional = {
    reviewScope,
    sameReview,
    createHistory,
    validUrl,
    createAutosave,
    compareDrafts,
    createPreviewTracker
  };
  // Keep document editors on their shared inline layout.
  function studioIcon(name) {
    const glyph = document.createElement("i");
    glyph.className = "fa-solid fa-" + name;
    glyph.setAttribute("aria-hidden", "true");
    return glyph;
  }

  // Keep the real tabs and their existing permission and unsaved-change checks.
  function createStudioNavigator(side, navigation, make, iconButton, signal, close) {
    const text = key => App.t(["studio_pro", key].join("."));
    const groups = [
      [
        "structure",
        {
          homepage: "house",
          header: "window-maximize",
          footer: "window-minimize",
          navigation: "bars",
          pages: "file-lines"
        }
      ],
      ["brand", { design: "palette", themes: "swatchbook", assets: "images" }],
      ["code", { css: "paintbrush", js: "code", head: "magnifying-glass" }],
      ["manage", { approvals: "clipboard-check", workspaces: "folder-open" }],
      [
        "pages",
        { systemPages: "gear", contact: "envelope", legalPages: "scale-balanced", errorPages: "triangle-exclamation" }
      ]
    ];
    const searchBox = make("div", "studio-search");
    const search = make("input", "form-control form-control-sm");
    search.type = "search";
    search.autocomplete = "off";
    search.dataset.studioSearch = "1";
    search.placeholder = text("search_panel");
    search.setAttribute("aria-label", search.placeholder);
    navigation.id = "studio-page-list";
    search.setAttribute("aria-controls", navigation.id);
    const clear = iconButton(text("clear_search"), "xmark");
    const empty = make("p", "text-muted fs-7 mt-3");
    empty.setAttribute("role", "status");
    empty.textContent = text("no_matches");
    searchBox.append(studioIcon("magnifying-glass"), search, clear);
    side.append(searchBox, navigation, empty);
    const fold = value => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("\u0111", "d").trim();
    let sections = [];
    function filter() {
      const query = fold(search.value);
      clear.hidden = !search.value;
      let first, selected;
      for (const { heading, rows } of sections) {
        let matches = false;
        for (const { tab, index } of rows) {
          tab.hidden = !index.includes(query);
          tab.tabIndex = -1;
          if (tab.hidden) continue;
          matches = true;
          first ||= tab;
          if (tab.getAttribute("aria-selected") === "true") selected = tab;
        }
        heading.hidden = !matches;
      }
      empty.hidden = !first;
      const target = selected || first;
      if (target) target.tabIndex = 0;
      return first;
    }
    const reset = () => {
      search.value = "";
      filter();
      search.focus();
    };
    clear.addEventListener("click", reset, { signal });
    search.addEventListener("input", filter, { signal });
    search.addEventListener(
      "keydown",
      event => {
        if (event.isComposing) return;
        if (event.key === "Escape" && search.value) {
          event.preventDefault();
          reset();
        } else if (event.key === "Enter" || event.key === "ArrowDown") {
          event.preventDefault();
          const first = filter();
          if (!first) return;
          first.focus();
          if (event.key === "Enter") {
            first.click();
            close();
          }
        }
      },
      { signal }
    );
    return () => {
      const tabs = [...navigation.children];
      const pending = new Set(tabs);
      const fragment = document.createDocumentFragment();
      sections = [];
      for (const [group, icons] of groups) {
        const heading = make("div", "studio-nav-heading");
        heading.setAttribute("aria-hidden", "true");
        heading.textContent = text("group_" + group);
        const rows = [];
        for (const tab of pending) {
          const id = tab.dataset.studioSlot;
          const page = id.startsWith("page:");
          if (group !== "pages" && !Object.hasOwn(icons, id) && !(group === "structure" && page)) continue;
          tab.prepend(studioIcon(page ? "file" : icons[id] || "file-lines"));
          if (page) {
            tab.classList.add("studio-custom-page");
            tab.title = "/p/" + id.slice(5);
          }
          rows.push({ tab, index: fold([tab.textContent, page ? tab.title : id, heading.textContent].join(" ")) });
          pending.delete(tab);
        }
        if (!rows.length) continue;
        sections.push({ heading, rows });
        fragment.append(heading, ...rows.map(row => row.tab));
      }
      navigation.replaceChildren(fragment);
      search.value = "";
      filter();
    };
  }

  window.LayoutStudioProfessional.workspace = ctx => {
    const { host, header, navigation, content, actions, previewControls, contextControls, preview, history } = ctx;
    const compact = window.matchMedia("(max-width: 1199.98px)");
    const controller = new AbortController();
    const { signal } = controller;
    const make = (tag, cls) => {
      const node = document.createElement(tag);
      node.className = cls;
      return node;
    };
    const iconButton = (label, icon) => {
      const b = make("button", "btn btn-sm btn-icon btn-light-primary");
      b.type = "button";
      b.setAttribute("aria-label", label);
      b.title = label;
      b.append(studioIcon(icon));
      return b;
    };
    const grid = make("div", "studio-grid");
    const center = make("div", "studio-center min-w-0");
    const expand = iconButton(App.t("studio_pro.workspace_expand"), "maximize");
    expand.dataset.studioExpand = "1";
    expand.setAttribute("aria-pressed", "false");
    header.append(expand);
    host.dataset.studioWorkspace = "1";
    const setExpanded = value => {
      host.classList.toggle("studio-expanded", value);
      expand.setAttribute("aria-pressed", String(value));
      expand.title = value ? App.t("studio_pro.workspace_exit") : App.t("studio_pro.workspace_expand");
      expand.setAttribute("aria-label", expand.title);
      expand.replaceChildren(studioIcon(value ? "minimize" : "maximize"));
    };
    expand.addEventListener("click", () => setExpanded(!host.classList.contains("studio-expanded")), { signal });
    let active = null;
    const setPanel = (entry, visible) => {
      entry.visible = visible;
      if (compact.matches) return;
      entry.node.hidden = !visible;
      entry.toggle.setAttribute("aria-expanded", String(visible));
    };
    const close = () => active?.drawer.hide();
    const panel = (side, label, icon) => {
      const node = make("aside", "studio-side bg-body rounded p-3");
      const toggle = iconButton(label, icon);
      const dismiss = iconButton(App.t("studio_pro.close"), "xmark");
      const heading = make("div", "d-flex align-items-center justify-content-between mb-3 gap-2");
      const title = make("h3", "fs-6 mb-0");
      title.textContent = label;
      heading.append(title, dismiss);
      node.append(heading);
      node.dataset.studioPanel = side;
      node.id = "studio-panel-" + side;
      node.setAttribute("aria-label", label);
      toggle.dataset.studioOpen = side;
      toggle.setAttribute("aria-controls", node.id);
      toggle.setAttribute("aria-expanded", "false");
      header.insertBefore(toggle, expand);
      const entry = { node, toggle, dismiss, visible: side === "start", drawer: null, hiddenId: null };
      toggle.addEventListener(
        "click",
        () => {
          if (!entry.drawer) return setPanel(entry, !entry.visible);
          close();
          active = entry;
          node.inert = false;
          toggle.setAttribute("aria-expanded", "true");
          entry.drawer.show();
          dismiss.focus({ preventScroll: true });
        },
        { signal }
      );
      dismiss.addEventListener("click", close, { signal });
      return entry;
    };
    const start = panel("start", App.t("studio_pro.workspace_pages"), "list-ul");
    const end = panel("end", App.t("studio_pro.workspace_tools"), "sliders");
    const sides = [start, end];
    navigation.classList.remove("flex-nowrap", "text-nowrap");
    navigation.classList.remove("nav-tabs", "overflow-auto", "gap-2", "mb-5");
    navigation.classList.add("flex-column", "studio-page-list");
    navigation.setAttribute("aria-orientation", "vertical");
    navigation.addEventListener(
      "click",
      event => {
        if (event.detail && event.target.closest('[role="tab"]')) close();
      },
      { signal }
    );
    const renderNavigation = createStudioNavigator(start.node, navigation, make, iconButton, signal, close);
    const versions = make("details", "studio-versions");
    const versionHeading = make("summary", "fw-semibold cursor-pointer");
    versionHeading.textContent = App.t("frontend.layout_editor.version_history");
    versionHeading.prepend(studioIcon("clock-rotate-left"));
    versions.append(versionHeading, history);
    actions.className = "studio-draft-tools";
    center.append(actions, content, preview, versions);
    previewControls.setAttribute("role", "group");
    previewControls.setAttribute("aria-label", App.t("studio_pro.workspace_devices"));
    previewControls.dataset.studioDevices = "1";
    end.node.append(previewControls, contextControls);
    grid.append(start.node, center, end.node);
    host.append(grid);
    const destroy = entry => {
      if (!entry.drawer) return;
      if (active === entry) close();
      entry.drawer.off("kt.drawer.after.hidden", entry.hiddenId);
      entry.drawer.destroy();
      entry.drawer = null;
      const node = entry.node;
      node.removeAttribute("data-kt-drawer");
      node.classList.remove("drawer", "drawer-start", "drawer-end", "drawer-on");
      node.removeAttribute("role");
      node.removeAttribute("aria-modal");
      node.style.removeProperty("width");
    };
    const resize = () => {
      for (const entry of sides) {
        const { node, toggle, dismiss } = entry;
        if (!compact.matches) destroy(entry);
        dismiss.hidden = !compact.matches;
        node.hidden = !compact.matches && !entry.visible;
        toggle.setAttribute("aria-expanded", String(compact.matches ? active === entry : entry.visible));
        node.inert = compact.matches && active !== entry;
        if (!compact.matches || entry.drawer) continue;
        node.dataset.ktDrawerName = "studio-" + node.dataset.studioPanel;
        node.dataset.ktDrawerActivate = "true";
        node.dataset.ktDrawerDirection = node.dataset.studioPanel;
        node.dataset.ktDrawerEscape = "false";
        node.setAttribute("role", "dialog");
        node.setAttribute("aria-modal", "true");
        entry.drawer = new window.KTDrawer(node, { width: "340px" });
        entry.hiddenId = entry.drawer.on("kt.drawer.after.hidden", () => {
          node.inert = compact.matches;
          toggle.setAttribute("aria-expanded", "false");
          if (active !== entry) return;
          active = null;
          if (host.isConnected && !signal.aborted) toggle.focus({ preventScroll: true });
        });
      }
    };
    const keydown = event => {
      if (
        window.Swal?.isVisible() ||
        event.defaultPrevented ||
        event.target.closest?.(".ck-balloon-panel,.select2-container--open")
      )
        return;
      if (event.key === "Escape") {
        if (active) close();
        else if (!compact.matches && end.node.contains(event.target)) {
          setPanel(end, false);
          end.toggle.focus();
        } else if (host.classList.contains("studio-expanded")) {
          setExpanded(false);
          expand.focus();
        } else return;
        event.preventDefault();
      } else if (active && event.key === "Tab") {
        const elements = [...active.node.querySelectorAll("button,a[href],input,select,textarea,[tabindex]")].filter(
          el => el.tabIndex >= 0 && !el.disabled && el.getClientRects().length
        );
        const first = elements[0],
          last = elements.at(-1);
        if (
          !active.node.contains(document.activeElement) ||
          document.activeElement === (event.shiftKey ? first : last)
        ) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }
    };
    document.addEventListener("keydown", keydown, { signal });
    compact.addEventListener("change", resize, { signal });
    resize();
    return {
      start: start.node,
      end: end.node,
      devices: previewControls,
      renderNavigation,
      showInspector() {
        if (!compact.matches) setPanel(end, true);
      },
      close,
      cleanup() {
        controller.abort();
        for (const entry of sides) destroy(entry);
        setExpanded(false);
      }
    };
  };
  // Pure design checks shared by field hints, preview, autosave and publication.
  const colorFields = ["primary", "background", "color"];
  const hex = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
  const size = /^\d+(?:\.\d+)?(?:px|rem|em|%|vw)$/;
  const expandHex = value => {
    if (!hex.test(value)) return "";
    return value.length <= 5 ? "#" + value.slice(1).replace(/./g, "$&$&") : value;
  };
  const designPattern = key => (colorFields.includes(key) ? hex : size);
  function invalidDesignField(design) {
    return [...colorFields, "radius", "width"].find(key => {
      const value = design[key];
      return value && !designPattern(key).test(value);
    });
  }
  window.StudioDesignRules = { colorFields, expandHex, designPattern, invalidDesignField };

  window.createStudioProfessional = ctx => {
    const { host, content, preview, source } = ctx;
    let frame = ctx.frame;
    const runtimeBase = ctx.runtimeBase || "/api/admin/layout",
      rootSelector = ctx.rootSelector || "#appearance-preview-content";
    if (!document.querySelector("link[data-studio-pro-css]")) {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href =
        "/api/admin/assets/css/layout-studio.css?v=" +
        encodeURIComponent(document.querySelector('script[src*="/js/scripts.js?v="]')?.src.split("?v=")[1] || "dev");
      css.dataset.studioProCss = "1";
      document.head.append(css);
    }
    const t = key => App.t(["studio_pro", key].join("."));
    const n = (tag, text = "", cls = "") => {
      const el = document.createElement(tag);
      el.textContent = text;
      el.className = cls;
      return el;
    };
    let disposed = false,
      recordTimer = null,
      replay = false,
      selected = null,
      rich = null,
      richOriginal = "",
      richBase = "",
      richTarget = null,
      richModule = null,
      richDirty = false,
      richGeneration = 0,
      treeTimer = null,
      treeRoot = null,
      mode = "code";
    const active = () => !disposed && host.isConnected;
    const history = createHistory(ctx.getDraft(), {
      classic: new URLSearchParams(location.search).get("studioHistory") === "classic"
    });
    const marker = "data-q-studio-selected-" + crypto.randomUUID().slice(0, 8),
      marks = new WeakMap();
    const owned = n("section", "", "studio-professional mb-5");
    owned.dataset.studioProfessional = "1";
    content.before(owned);
    const compactTools = !!ctx.workspace || !!host.closest("[data-studio-document]");
    const toolbar = n("div", "", "d-flex flex-wrap gap-2 align-items-center mb-4"),
      status = n("span", "", "text-muted fs-8 text-break");
    const modes = n("nav", "", "nav nav-tabs flex-nowrap overflow-auto mb-4"),
      richHost = n("div", "", "min-w-0"),
      workbench = n("div", "", "row g-4 mt-4");
    const layersColumn = n("div", "", "col-12 col-xl-5"),
      propsColumn = n("div", "", "col-12 col-xl-7");
    const layers = n("div", "", "card card-bordered"),
      props = n("div", "", "card card-bordered");
    const layersBody = n("div", "", "card-body p-4"),
      properties = n("div", "", "card-body p-4");
    properties.dataset.studioProperties = "1";
    layersBody.append(n("h3", t("layers"), "fs-5"));
    layers.append(layersBody);
    props.append(properties);
    layersColumn.append(layers);
    propsColumn.append(props);
    workbench.append(layersColumn, propsColumn);
    owned.append(toolbar, modes, richHost, status);
    if (ctx.workspace) {
      layersColumn.className = propsColumn.className = "min-w-0 mb-4";
      ctx.workspace.start.append(layersColumn);
      ctx.workspace.end.insertBefore(propsColumn, ctx.workspace.devices);
    } else preview.after(workbench);
    const showWorkbench = show => {
      workbench.hidden = layersColumn.hidden = propsColumn.hidden = !show;
    };
    const controls = new Set(),
      menus = new Set(),
      aborts = new Set();
    const button = (key, action, write = false) => {
      const el = n("button", t(key), "btn btn-sm btn-light-primary");
      el.type = "button";
      el.dataset.studioAction = key;
      el.disabled = write && !ctx.canWrite();
      el.onclick = async () => {
        if (el.disabled || !active()) return;
        el.disabled = true;
        try {
          await action();
        } catch (error) {
          if (active() && error.name !== "AbortError") App.toast(error.message, true);
        } finally {
          if (el.isConnected) {
            el.disabled = write && !ctx.canWrite();
            updateStatus();
          }
        }
      };
      return el;
    };
    const input = (label, value, change, parent = properties) => {
      const wrap = n("label", "", "d-block mb-3"),
        el = n("input", "", "form-control form-control-sm");
      el.value = value || "";
      el.disabled = !ctx.canWrite();
      el.dataset.studioProperty = label;
      wrap.append(n("span", label, "form-label"), el);
      parent.append(wrap);
      el.onchange = () => {
        try {
          change(el.value);
        } catch (error) {
          App.toast(error.message, true);
        }
      };
      return el;
    };
    const updateStatus = () => {
      const state = history.state();
      status.textContent =
        t("history_state") +
        ": " +
        state.undo +
        " / " +
        state.redo +
        (state.limited ? " · " + t("history_budget") : "") +
        (richDirty ? " · " + t("rich_unsaved") : "");
      if (compactTools) {
        status.classList.toggle("visually-hidden", !richDirty && !state.limited);
        undo.title = t("undo") + " (" + state.undo + ")";
        redo.title = t("redo") + " (" + state.redo + ")";
      }
      undo.disabled = !ctx.canWrite() || !state.undo;
      redo.disabled = !ctx.canWrite() || !state.redo;
    };
    const flushHistory = () => {
      clearTimeout(recordTimer);
      if (!replay && active()) history.record(ctx.getDraft());
      updateStatus();
    };
    const record = () => {
      if (replay || disposed) return;
      clearTimeout(recordTimer);
      recordTimer = setTimeout(flushHistory, 350);
    };
    const applyHistory = async direction => {
      flushHistory();
      if (richDirty && !(await App.confirm(t("discard_rich")))) return;
      const value = history[direction]();
      if (!value) return;
      replay = true;
      try {
        ctx.replaceDraft(value);
        ctx.changed();
        ctx.render();
        if (!preview.hidden && ctx.isHtml()) await ctx.showPreview(false);
      } finally {
        replay = false;
        updateStatus();
      }
    };
    let lineView = null,
      lineRevision = 0;
    function clearLines() {
      lineRevision++;
      lineView?.dispose();
      lineView = null;
      owned.querySelector("[data-studio-line-diff]")?.remove();
    }
    const closeComparison = () => {
      clearLines();
      owned.querySelector("[data-studio-comparison]")?.remove();
    };
    function showComparison(previous, leftTitle, heading) {
      const changes = compareDrafts(previous, ctx.getDraft(), ctx.compareKeys);
      const labels = {
        added: App.t("code_editor.change_added"),
        modified: App.t("code_editor.change_modified"),
        deleted: App.t("code_editor.change_deleted")
      };
      closeComparison();
      const box = n("details", "", "card card-bordered p-4 mb-4");
      box.dataset.studioComparison = "1";
      box.ontoggle = () => {
        if (!box.open && box.isConnected) clearLines();
      };
      box.open = true;
      box.append(n("summary", heading + " · " + changes.length, "fw-bold"));
      if (richDirty) box.append(n("p", t("rich_unsaved"), "text-warning mt-3"));
      if (!changes.length) box.append(n("p", App.t("frontend.data_transfer.unchanged_2"), "text-muted mt-3"));
      for (const { path, kind, before, after } of changes) {
        const details = n("details", "", "mt-4");
        details.dataset.studioDiff = path;
        const label = ctx.compareLabel?.(path) || path;
        details.append(n("summary", labels[kind] + " · " + label, "fw-semibold text-break"));
        details.ontoggle = () => {
          if (!details.open) {
            if (details.contains(owned.querySelector("[data-studio-line-diff]"))) clearLines();
            return;
          }
          if (details.childElementCount > 1) return;
          const row = n("div", "", "row g-3");
          for (const [title, value] of [
            [leftTitle, before],
            [t("draft"), after]
          ]) {
            const col = n("div", "", "col-12 col-lg-6"),
              pre = n(
                "pre",
                typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "—"),
                "bg-light p-3 rounded fs-8"
              );
            pre.style.cssText = "max-height:360px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere";
            col.append(n("h4", title, "fs-6"), pre);
            row.append(col);
          }
          details.append(row);
          if (!ctx.monacoService) return;
          const html = ["homepage", "header", "footer"].includes(path) || path.startsWith("pages.");
          const read = value =>
            html ? (value?.html ?? "") : typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
          const left = read(before),
            right = read(after);
          if (
            left === right ||
            left.length + right.length > 256 * 1024 ||
            new TextEncoder().encode(left + right).length > 256 * 1024
          )
            return;
          const open = button("line_diff", async () => {
            clearLines();
            const version = lineRevision;
            const area = n("div", "", "border rounded overflow-hidden mt-3");
            area.dataset.studioLineDiff = "1";
            details.append(area);
            try {
              const api = await ctx.monacoService(left, right);
              if (!active() || !details.open || !box.open || !area.isConnected || version !== lineRevision) {
                area.remove();
                return;
              }
              if (!api) {
                area.remove();
                return;
              }
              lineView = api.diff(area, left, right, html ? "html" : api.language(path) || "plaintext");
            } catch {
              area.remove();
              if (active() && version === lineRevision) App.toast(t("diff_fallback"), true);
            }
          });
          if (html) open.textContent += " · HTML";
          details.append(open);
        };
        box.append(details);
      }
      box.append(button("close", closeComparison));
      owned.append(box);

      return box;
    }
    const undo = button("undo", () => applyHistory("undo"), true),
      redo = button("redo", () => applyHistory("redo"), true);
    toolbar.append(
      undo,
      redo,
      button("compare_published", () =>
        showComparison(ctx.getState().published || {}, t("published"), t("draft_published"))
      ),
      button("audit", audit),
      button("library", library)
    );
    const help = n("details", "", "mb-4");
    help.append(n("summary", t("help_title"), "fw-semibold"), n("p", t("help"), "text-muted text-break mt-3"));
    owned.append(help);
    for (const value of ["code", "rich", "canvas"]) {
      const tab = n("a", t("mode_" + value), "nav-link text-nowrap flex-shrink-0");
      tab.href = "#";
      tab.role = "tab";
      tab.dataset.studioMode = value;
      tab.onclick = event => {
        event.preventDefault();
        setMode(value).catch(error => App.toast(error.message, true));
      };
      modes.append(tab);
    }
    if (compactTools) {
      const strip = n("div", "", "studio-edit-strip");
      const bar = n("div", "", "studio-edit-actions");
      toolbar.setAttribute("role", "group");
      toolbar.setAttribute("aria-label", t("editor_tools"));
      toolbar.className = "studio-icon-tools";
      const glyphs = {
        undo: "rotate-left",
        redo: "rotate-right",
        compare_published: "code-compare",
        audit: "list-check",
        library: "cubes"
      };
      for (const tool of toolbar.children) {
        const action = tool.dataset.studioAction;
        tool.title = tool.textContent;
        tool.setAttribute("aria-label", tool.title);
        tool.className = "btn btn-sm btn-icon btn-active-light-primary";
        tool.replaceChildren(studioIcon(glyphs[action]));
        if (action === "library") {
          tool.className = "btn btn-sm btn-light-primary studio-blocks-button";
          tool.append(n("span", t("short_blocks")));
        }
      }
      modes.className = "studio-modes";
      modes.setAttribute("role", "tablist");
      modes.setAttribute("aria-label", t("editor_modes"));
      for (const tab of modes.children) {
        const value = tab.dataset.studioMode;
        tab.title = tab.textContent;
        if (value !== "rich") tab.textContent = t("short_" + value);
        tab.prepend(studioIcon({ code: "code", rich: "pen", canvas: "object-group" }[value]));
      }
      modes.onkeydown = event => {
        const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
        if (!keys.includes(event.key)) return;
        const tabs = [...modes.children].filter(tab => !tab.hidden);
        const current = tabs.indexOf(event.target);
        if (current < 0) return;
        event.preventDefault();
        const position =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? tabs.length - 1
              : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
        tabs[position].focus();
      };
      const guide = help.querySelector("summary");
      help.className = "studio-guide";
      guide.title = guide.textContent;
      guide.setAttribute("aria-label", guide.title);
      guide.replaceChildren(studioIcon("circle-question"));
      // The toolbar is outside the editor buffer so changes never rebuild the editing surface.
      bar.append(toolbar, help);
      strip.append(modes, bar);
      owned.prepend(strip);
    }
    function select(node) {
      if (selected && marks.has(selected)) {
        const old = marks.get(selected);
        old === null ? selected.removeAttribute(marker) : selected.setAttribute(marker, old);
        marks.delete(selected);
      }
      selected = node && treeRoot?.contains(node) && node !== treeRoot ? node : null;
      ctx.select(selected);
      if (selected) {
        marks.set(selected, selected.getAttribute(marker));
        selected.setAttribute(marker, "active");
      }
      renderProperties();
      renderTree();
    }
    function renderProperties() {
      properties.replaceChildren(n("h3", t("properties"), "fs-5"));
      if (!selected) {
        properties.append(n("p", t("select_element"), "text-muted"));
        return;
      }
      const element = selected;
      properties.append(n("code", element.tagName.toLowerCase(), "d-block text-break mb-3"));
      if (
        !element.children.length &&
        !["IMG", "INPUT", "VIDEO", "AUDIO", "IFRAME", "SCRIPT", "STYLE"].includes(element.tagName)
      )
        input(t("text"), element.textContent, value => {
          element.textContent = value;
          ctx.syncVisual();
        });
      for (const attr of [
        "id",
        "class",
        "title",
        "aria-label",
        ...(["A"].includes(element.tagName) ? ["href"] : []),
        ...(["IMG"].includes(element.tagName) ? ["src", "alt"] : [])
      ])
        input(attr, element.getAttribute(attr), value => {
          if (["href", "src"].includes(attr) && !validUrl(value, attr === "src")) throw new Error(t("invalid_url"));
          value ? element.setAttribute(attr, value) : element.removeAttribute(attr);
          ctx.syncVisual();
        });
      const styles = n("details", "", "mt-3");
      styles.open = true;
      styles.append(n("summary", t("styles"), "fw-semibold"));
      const grid = n("div", "", "row g-3 mt-1");
      styles.append(grid);
      properties.append(styles);
      for (const css of [
        "display",
        "gap",
        "padding",
        "margin",
        "width",
        "max-width",
        "border-radius",
        "color",
        "background-color",
        "font-size",
        "font-weight",
        "text-align"
      ]) {
        const col = n("div", "", "col-12 col-sm-6");
        grid.append(col);
        input(
          css,
          element.style.getPropertyValue(css),
          value => {
            if (value && (!CSS.supports(css, value) || /url\s*\(|expression\s*\(|@import/i.test(value)))
              throw new Error(t("invalid_style"));
            value ? element.style.setProperty(css, value) : element.style.removeProperty(css);
            ctx.syncVisual();
          },
          col
        );
      }
      const actions = n("div", "", "d-flex flex-wrap gap-2 mt-4");
      actions.append(
        button(
          "duplicate",
          () => {
            const copy = element.cloneNode(true);
            copy.removeAttribute(marker);
            copy.querySelectorAll("[" + marker + "]").forEach(node => node.removeAttribute(marker));
            // Duplicate IDs must be reviewed, not silently published as invalid markup.
            const drag = ctx.dragAttribute(element);
            if (drag.present)
              drag.value === null ? copy.removeAttribute("draggable") : copy.setAttribute("draggable", drag.value);
            copy.removeAttribute("id");
            copy.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
            element.after(copy);
            select(copy);
            ctx.syncVisual();
          },
          true
        ),
        button(
          "move_up",
          () => {
            if (element.previousElementSibling) {
              element.parentElement.insertBefore(element, element.previousElementSibling);
              ctx.syncVisual();
              renderTree();
            }
          },
          true
        ),
        button(
          "move_down",
          () => {
            if (element.nextElementSibling) {
              element.parentElement.insertBefore(element.nextElementSibling, element);
              ctx.syncVisual();
              renderTree();
            }
          },
          true
        ),
        button(
          "delete_element",
          async () => {
            if (!(await App.confirm(t("confirm_delete_element")))) return;
            element.remove();
            select(null);
            ctx.syncVisual();
          },
          true
        )
      );
      properties.append(actions);
    }
    function renderTree() {
      const old = layersBody.querySelector("[data-layer-tree]");
      old?.remove();
      const list = n("ol", "", "list-unstyled mb-0");
      list.dataset.layerTree = "1";
      let count = 0;
      const draw = (parent, target, depth) => {
        for (const element of parent.children) {
          if (count++ >= 250 || depth > 8) break;
          const item = n("li", "", "mb-1"),
            link = n(
              "button",
              element.tagName.toLowerCase() +
                (element.id ? "#" + element.id : "") +
                " · " +
                element.textContent.trim().slice(0, 45),
              "btn btn-sm text-start text-break w-100 " + (element === selected ? "btn-light-primary" : "btn-light")
            );
          link.type = "button";
          link.onclick = () => select(element);
          item.append(link);
          target.append(item);
          if (element.children.length) {
            const child = n("ol", "", "list-unstyled ps-3 border-start");
            item.append(child);
            draw(element, child, depth + 1);
          }
        }
      };
      if (treeRoot) draw(treeRoot, list, 0);
      if (count >= 250) list.append(n("li", t("tree_budget"), "text-muted fs-8"));
      layersBody.append(list);
    }
    function serialize(root, clone) {
      const restore = (original, copy) => {
        if (marks.has(original)) {
          const old = marks.get(original);
          old === null ? copy.removeAttribute(marker) : copy.setAttribute(marker, old);
        }
        for (let i = 0; i < original.children.length; i++)
          if (copy.children[i]) restore(original.children[i], copy.children[i]);
      };
      restore(root, clone);
      return clone;
    }
    function onCanvas(root) {
      treeRoot = root;
      selected = null;
      showWorkbench(true);
      const style = root.ownerDocument.createElement("style");
      style.textContent = "[" + marker + "=active]{outline:2px solid #1b84ff!important;outline-offset:2px!important}";
      root.ownerDocument.head.append(style);
      root.addEventListener("click", event => {
        event.preventDefault();
        select(event.target);
      });
      renderTree();
      renderProperties();
    }
    async function setMode(next) {
      if (!active()) return;
      if (next === mode && (next !== "rich" || rich)) return;
      if (next !== "code" && ctx.treeActive?.()) throw new Error(t("tree_linked"));
      if (next !== "code" && !ctx.isHtml()) throw new Error(t("choose_html"));
      if (richDirty && next !== mode) {
        if (!(await App.confirm(t("discard_rich")))) return;
        await destroyRich();
      }
      if (mode === "canvas" && ctx.previewChanged) ctx.syncVisual();
      mode = next;
      ctx.previewChanged?.();
      for (const tab of modes.children) {
        const selected = tab.dataset.studioMode === next;
        tab.classList.toggle("active", selected);
        tab.setAttribute("aria-selected", String(selected));
      }
      owned.dataset.editorMode = next;
      const sourceField = source.parentElement;
      if (sourceField) sourceField.hidden = next !== "code";
      ctx.codeMode?.(next === "code");
      richHost.hidden = next !== "rich";
      showWorkbench(next === "canvas");
      if (next === "code") {
        ctx.canvas(false);
        if (treeRoot) treeRoot.contentEditable = "false";
      }
      if (next === "rich") {
        if (treeRoot) treeRoot.contentEditable = "false";
        await openRich();
      }
      if (next === "canvas") {
        ctx.workspace?.showInspector();
        await ctx.showPreview(true);
      }
    }
    async function openRich() {
      const generation = ++richGeneration;
      await destroyRich();
      if (!active() || generation !== richGeneration) return;
      richHost.replaceChildren(n("p", t("rich_note"), "text-muted"));
      const element = n("div", "", "studio-ckeditor-host");
      richHost.append(element);
      const runtime = (await App.request(runtimeBase + "/studio-runtime")).data;
      if (!active() || generation !== richGeneration) return;
      if (!richModule) {
        const base = runtimeBase + "/vendor/",
          version = encodeURIComponent(runtime.ckeditorVersion);
        if (!document.querySelector("link[data-studio-ckeditor-css]")) {
          const link = n("link");
          link.rel = "stylesheet";
          link.href = base + "ckeditor.css?v=" + version;
          link.dataset.studioCkeditorCss = "1";
          document.head.append(link);
        }
        richModule = await import(base + "ckeditor.js?v=" + version);
      }
      if (!active() || generation !== richGeneration) return;
      richBase = ctx.getSource();
      richTarget =
        selected && treeRoot?.contains(selected) && /^(SECTION|ARTICLE|DIV|MAIN|HEADER|FOOTER)$/.test(selected.tagName)
          ? selected
          : null;
      const raw = richTarget ? richTarget.innerHTML : richBase,
        safe = richModule.cleanContent(raw);
      element.textContent = "";
      const instance = await richModule.createRichEditor(element, {
        language: ctx.vi ? "vi" : "en",
        licenseKey: runtime.licenseKey,
        readOnly: !ctx.canWrite(),
        upload: async (file, signal) => {
          if (!ctx.canWrite()) throw new Error(t("read_only"));
          if (ctx.canUploadAsset && !ctx.canUploadAsset()) throw new Error(t("read_only"));
          const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            const abort = () => {
              reader.abort();
              reject(new DOMException("Aborted", "AbortError"));
            };
            signal.addEventListener("abort", abort, { once: true });
            reader.onload = () => {
              signal.removeEventListener("abort", abort);
              resolve(String(reader.result).split(",")[1]);
            };
            reader.onerror = () => {
              signal.removeEventListener("abort", abort);
              reject(reader.error);
            };
            reader.readAsDataURL(file);
          });
          return (
            await App.request("/api/admin/site-assets", { method: "POST", body: { name: file.name, base64 }, signal })
          ).data.url;
        },
        onChange: () => {
          if (rich) {
            richDirty = rich.getData() !== richOriginal;
            updateStatus();
          }
        }
      });
      if (!active() || generation !== richGeneration) {
        await instance.destroy();
        return;
      }
      rich = instance;
      rich.setData(safe);
      richOriginal = rich.getData();
      richDirty = false;
      const scope = n(
        "p",
        richTarget ? t("rich_selected") : t("rich_section"),
        "badge badge-light-info mt-3 text-wrap"
      );
      richHost.prepend(scope);
      richHost.append(
        button("apply_rich", applyRich, true),
        button("reload_rich", async () => {
          if (richDirty && !(await App.confirm(t("discard_rich")))) return;
          await openRich();
        })
      );
      updateStatus();
    }
    async function applyRich() {
      if (!rich || !ctx.canWrite()) return false;
      if (ctx.getSource() !== richBase || (richTarget && !treeRoot?.contains(richTarget)))
        throw new Error(t("rich_conflict"));
      const html = richModule.cleanContent(rich.getData());
      if (!(await App.confirm(t("confirm_apply_rich")))) return false;
      if (!active()) return false;
      if (richTarget) {
        richTarget.innerHTML = html;
        ctx.syncVisual();
      } else ctx.setSource(html);
      source.value = ctx.getSource();
      richBase = ctx.getSource();
      richOriginal = rich.getData();
      richDirty = false;
      flushHistory();
      updateStatus();
      return true;
    }
    async function destroyRich() {
      const old = rich;
      rich = null;
      richDirty = false;
      if (old) await old.destroy();
    }
    function library() {
      const box = n("details", "", "card card-bordered p-4 my-4");
      box.open = true;
      box.append(n("summary", t("library"), "fw-bold"), n("p", t("library_note"), "text-muted"));
      if (ctx.websiteBlocks?.length && new URLSearchParams(location.search).get("studioBlocks") !== "classic") {
        owned.querySelector("[data-website-blocks]")?.remove();
        owned.append(box);
        window.StudioBlocks.mount({
          box,
          n,
          t,
          button,
          items: ctx.websiteBlocks,
          insert: ctx.insertBlock,
          canWrite: ctx.canWrite,
          htmlMode: ctx.htmlMode
        });
        box.append(button("close", () => box.remove()));
        box.scrollIntoView({ block: "start" });
        return;
      }
      const values = (ctx.websiteBlocks || []).map(item => [item.key, item.render()]);
      const search = input(
        t("search_blocks"),
        "",
        value => {
          for (const item of grid.children) item.hidden = !item.textContent.toLowerCase().includes(value.toLowerCase());
        },
        box
      );
      search.disabled = false;
      const grid = n("div", "", "d-flex flex-wrap gap-3");
      for (const [key, html, label] of ctx.blocks || values) {
        const insert = button(
          "block_" + key,
          async () => {
            if (!ctx.isHtml()) throw new Error(t("choose_html"));
            if (ctx.insertBlock) return ctx.insertBlock(html);
            if (ctx.appendBlock) ctx.appendBlock(html);
            else ctx.setSource(ctx.getSource() + "\n" + html);
            source.value = ctx.getSource();
            flushHistory();
          },
          true
        );
        if (label) insert.textContent = label;
        grid.append(insert);
      }
      box.append(
        grid,
        button("close", () => box.remove())
      );
      owned.append(box);
    }
    async function waitFrame() {
      if (frame.contentDocument?.querySelector(rootSelector) && frame.getAttribute("aria-busy") !== "true") return;
      const controller = new AbortController();
      aborts.add(controller);
      try {
        await new Promise((resolve, reject) => {
          const finish = () => {
            clearTimeout(timer);
            frame.removeEventListener("load", loaded);
            controller.signal.removeEventListener("abort", abort);
          };
          const loaded = () => {
              finish();
              resolve();
            },
            abort = () => {
              finish();
              reject(new DOMException("Aborted", "AbortError"));
            };
          const timer = setTimeout(() => {
            finish();
            reject(new Error(t("preview_required")));
          }, 15000);
          frame.addEventListener("load", loaded, { once: true });
          controller.signal.addEventListener("abort", abort, { once: true });
        });
      } finally {
        aborts.delete(controller);
      }
    }
    async function audit() {
      let root;
      if (ctx.auditRoot) {
        root = await ctx.auditRoot();
        if (!root || !active() || !ctx.previewReady()) return;
      } else {
        if (preview.hidden || !frame.contentDocument?.querySelector(rootSelector)) await ctx.showPreview(false, true);
        await waitFrame();
        root = frame.contentDocument?.querySelector(rootSelector);
      }
      const doc = root?.ownerDocument;
      if (!root) throw new Error(t("preview_required"));
      const findings = [],
        ids = new Set(),
        elements = [...root.querySelectorAll("*")].slice(0, 500);
      for (const element of elements) {
        const add = key => findings.push({ key, element });
        if (element.id) {
          if (ids.has(element.id)) add("duplicate_id");
          ids.add(element.id);
        }
        if (element.tagName === "IMG" && !element.hasAttribute("alt")) add("missing_alt");
        if (/^H[1-6]$/.test(element.tagName) && !element.textContent.trim()) add("empty_heading");
        if (
          ["A", "BUTTON"].includes(element.tagName) &&
          !element.textContent.trim() &&
          !element.getAttribute("aria-label") &&
          !element.querySelector("img[alt]")
        )
          add("empty_action");
        if (
          element.tagName === "A" &&
          element.getAttribute("href")?.startsWith("#") &&
          element.getAttribute("href").length > 1 &&
          !doc.getElementById(element.getAttribute("href").slice(1))
        )
          add("missing_anchor");
        if (
          ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName) &&
          element.getAttribute("type") !== "hidden" &&
          !element.getAttribute("aria-label") &&
          !element.closest("label") &&
          ![...root.querySelectorAll("label[for]")].some(label => label.htmlFor === element.id && element.id)
        )
          add("missing_label");
        if (
          element.scrollWidth > element.clientWidth + 2 &&
          element.clientWidth > 0 &&
          getComputedStyle(element).overflowX === "visible"
        )
          add("overflow");
        if (findings.length >= 100) break;
      }
      const box = n("details", "", "card card-bordered p-4 mt-4");
      owned.querySelector("[data-studio-audit]")?.remove();
      box.dataset.studioAudit = "1";
      box.open = true;
      box.append(
        n("summary", t("audit"), "fw-bold"),
        n("p", t("audit_scope") + " " + elements.length + " / 500 · " + findings.length, "text-muted")
      );
      const list = n("div", "", "d-flex flex-column gap-2");
      for (const item of findings)
        list.append(
          button("issue_" + item.key, () => {
            if (treeRoot?.contains(item.element)) select(item.element);
            item.element.scrollIntoView({ block: "center" });
          })
        );
      if (!findings.length) list.append(n("p", t("audit_clear"), "text-success"));
      box.append(
        list,
        button("close", () => box.remove())
      );
      owned.append(box);
    }
    const previewTools = ctx.workspace?.devices || n("div", "", "d-flex flex-wrap gap-3 mb-4");
    const setWidth = width => {
      ctx.clearVisual?.();
      frame.style.width = width;
      for (const button of previewTools.querySelectorAll("[data-studio-action^=device_]"))
        button.setAttribute(
          "aria-pressed",
          String(button.dataset.studioAction === "device_" + (width === "100%" ? "fit" : width.slice(0, -2)))
        );
      const custom = previewTools.querySelector('input[type="number"]');
      if (custom) custom.value = "";
    };
    if (ctx.workspace) previewTools.prepend(button("device_fit", () => setWidth("100%")));
    for (const width of [320, 390, 768, 1280])
      previewTools.append(
        button("device_" + width, () => {
          setWidth(width + "px");
        })
      );
    const theme = n("select", "", "form-select form-select-sm w-auto"),
      zoom = n("select", "", "form-select form-select-sm w-auto");
    theme.setAttribute("aria-label", t("preview_theme"));
    zoom.setAttribute("aria-label", t("zoom"));
    const system = ctx.changePreviewTheme ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const previewTheme = () => (theme.value === "system" ? (system.matches ? "dark" : "light") : theme.value);
    for (const value of system ? ["light", "dark", "system"] : ["light", "dark"]) {
      const option = n("option", t(value));
      option.value = value;
      theme.append(option);
    }
    for (const value of [50, 75, 100, 125]) {
      const option = n("option", value + "%");
      option.value = value;
      zoom.append(option);
    }
    zoom.value = "100";
    theme.dataset.studioTheme = "1";
    zoom.dataset.studioZoom = "1";
    const onSystemTheme = () => {
      if (active() && theme.value === "system") ctx.changePreviewTheme(previewTheme(), true);
    };
    system?.addEventListener("change", onSystemTheme);
    theme.onchange = () => {
      if (ctx.changePreviewTheme) ctx.changePreviewTheme(previewTheme());
      else frame.contentDocument?.documentElement.setAttribute("data-bs-theme", theme.value);
    };
    zoom.onchange = () => {
      frame.style.zoom = Number(zoom.value) / 100;
    };
    previewTools.append(theme, zoom);
    if (!ctx.workspace) preview.before(previewTools);
    else {
      const sizes = n("div", "", "studio-device-sizes");
      const other = n("div", "", "studio-display-options");
      sizes.append(...previewTools.querySelectorAll("[data-studio-action^=device_]"));
      other.append(previewTools.querySelector("input[type=number]"), theme, zoom);
      previewTools.prepend(sizes, other);
      sizes.firstElementChild.setAttribute("aria-pressed", "true");
    }
    function onRender() {
      closeComparison();
      flushHistory();
      selected = null;
      treeRoot = null;
      showWorkbench(false);
      richGeneration++;
      destroyRich().catch(() => {});
      richHost.replaceChildren();
      richHost.hidden = true;
      mode = "code";
      owned.dataset.editorMode = "code";
      if (compactTools) {
        modes.hidden = !ctx.isHtml() || !!ctx.treeActive?.();
        toolbar.querySelector('[data-studio-action="library"]').hidden = modes.hidden;
      }
      for (const tab of modes.children) {
        const isCode = tab.dataset.studioMode === "code";
        tab.classList.toggle("active", isCode);
        tab.setAttribute("aria-selected", String(isCode));
        tab.hidden = (!ctx.isHtml() || ctx.treeActive?.()) && !isCode;
      }
      if (source.parentElement) source.parentElement.hidden = false;
      ctx.codeMode?.(true);
      updateStatus();
    }
    return {
      record,
      showComparison,
      compareLabel: ctx.compareLabel,
      flushHistory,
      onRender,
      serialize,
      onCanvas,
      async prepareBlock() {
        if (richDirty && !(await applyRich())) return false;
        if (mode === "rich") await setMode("code");
        if (mode === "canvas") await waitFrame();
        return active();
      },
      setMode,
      undo: () => applyHistory("undo"),
      redo: () => applyHistory("redo"),
      unapplied: () =>
        richDirty && rich ? { slot: ctx.getSlot(), selected: !!richTarget, html: rich.getData() } : null,
      isDirty: () => richDirty,
      applyRich,
      changedCanvas() {
        clearTimeout(treeTimer);
        treeTimer = setTimeout(() => {
          if (active() && treeRoot) renderTree();
        }, 250);
      },
      previewTheme,
      themePreference: () => theme.value,
      previewMode: () => mode,
      bindFrame(next) {
        frame = next;
      },
      onPreview(editing) {
        frame.contentDocument?.documentElement.setAttribute("data-bs-theme", previewTheme());
        if (ctx.changePreviewTheme)
          frame.contentDocument?.documentElement.setAttribute("data-bs-theme-mode", theme.value);
        if (!editing) {
          selected = null;
          treeRoot = null;
          ctx.select(null);
          showWorkbench(false);
          renderTree();
          renderProperties();
        }
      },
      cleanup() {
        disposed = true;
        closeComparison();
        selected = null;
        treeRoot = null;
        clearTimeout(recordTimer);
        clearTimeout(treeTimer);
        richGeneration++;
        destroyRich().catch(() => {});
        for (const controller of aborts) controller.abort();
        for (const menu of menus) menu.cleanup?.();
        owned.remove();
        layersColumn.remove();
        propsColumn.remove();
        workbench.remove();
        system?.removeEventListener("change", onSystemTheme);
        previewTools.remove();
        controls.clear();
      }
    };
  };
})();
