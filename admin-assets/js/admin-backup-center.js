"use strict";

// One workspace owns the mounted panels. Switching tabs must not interrupt an upload
// or replace an unsaved form, a selection, or an in-flight recovery preview.
window.createBackupCenter = ({ ctx, read, active, signal, formatBytes, getTable, refreshLocal, initial }) => {
  const { App, node, button, panel, hasGrant, loadScript, formatted } = ctx;
  const t = (key, vars) => App.t(["backup_center", key].join("."), vars);
  const icon = name => {
    const el = node("i", "", "ki-outline ki-" + name);
    el.setAttribute("aria-hidden", "true");
    return el;
  };
  const sheet = node("link");
  sheet.rel = "stylesheet";
  sheet.href = "/api/admin/assets/css/backup-center.css?v=" + encodeURIComponent(ctx.root.dataset.release || "dev");
  const root = node("div", "", "backup-center");
  const toolbar = node("div", "", "admin-view-heading");
  toolbar.dataset.backupToolbar = "1";
  const title = node("div", "", "me-auto");
  const timestamp = node("div", "", "backup-stamp");
  title.append(node("h2", ctx.words.backups, "mb-0"), timestamp);
  toolbar.append(title);
  const metrics = node("div", "", "backup-metrics");
  metrics.dataset.backupSummary = "";
  metrics.append(node("div", t("loading"), "text-muted p-3"));
  const notice = node("div");
  const tabs = node("nav", "", "nav nav-tabs nav-line-tabs nav-line-tabs-2x backup-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", ctx.words.backups);
  const content = node("div", "", "tab-content");
  root.append(toolbar, metrics, notice, tabs, content);
  panel.replaceChildren(sheet, root);
  const panes = {},
    links = {};
  let current,
    dashboard,
    pending,
    library,
    mounting,
    dirty = false,
    manual = false,
    refreshQueued = false;
  const names = { local: "data", library: "folder", recovery: "arrows-circle", drill: "shield-tick", offsite: "cloud" };
  if (hasGrant("trash.read")) names.trash = "trash";
  function activate(key, focus = false) {
    if (!active() || !panes[key]) return;
    current = key;
    for (const [id, link] of Object.entries(links)) {
      const selected = id === key;
      link.classList.toggle("active", selected);
      link.setAttribute("aria-selected", String(selected));
      link.tabIndex = selected ? 0 : -1;
      panes[id].classList.toggle("active", selected);
      panes[id].hidden = !selected;
    }
    const link = links[key];
    if (focus) link.focus({ preventScroll: true });
    if (link.offsetLeft < tabs.scrollLeft || link.offsetLeft + link.offsetWidth > tabs.scrollLeft + tabs.clientWidth)
      tabs.scrollLeft = link.offsetLeft;
    const details = panes[key].querySelector(":scope > details");
    if (details && !details.open) details.open = true;
    if (key === "library") void openLibrary();
    link.dispatchEvent(new CustomEvent("shown.bs.tab", { bubbles: true }));
  }
  for (const [key, symbol] of Object.entries(names)) {
    const link = node("a", t(key), "nav-link fw-semibold");
    const pane = node("section", "", "tab-pane");
    pane.id = "backup-pane-" + key;
    pane.setAttribute("role", "tabpanel");
    pane.dataset.backupPane = key;
    link.id = "backup-tab-" + key;
    link.dataset.backupTab = key;
    link.href = "#" + pane.id;
    link.setAttribute("role", "tab");
    link.setAttribute("aria-controls", pane.id);
    pane.setAttribute("aria-labelledby", link.id);
    link.prepend(icon(symbol));
    link.onclick = event => {
      event.preventDefault();
      activate(key);
    };
    link.onkeydown = event => {
      const keys = Object.keys(links);
      const index = keys.indexOf(key);
      const indexByKey = {
        ArrowRight: (index + 1) % keys.length,
        ArrowLeft: (index + keys.length - 1) % keys.length,
        Home: 0,
        End: keys.length - 1,
        " ": index
      };
      const next = keys[indexByKey[event.key]];
      if (!next) return;
      event.preventDefault();
      activate(next, true);
    };
    tabs.append(link);
    content.append(pane);
    panes[key] = pane;
    links[key] = link;
  }

  // The library, trash and destination retain their disclosure controls and handlers.
  function disclosure(key, box) {
    box.addEventListener("toggle", () => {
      if (!active()) return;
      if (box.open && key !== current) activate(key);
      if (!box.open && key === current) activate("local", true);
    });
    if (current === key) box.open = true;
  }
  const details = node("details");
  details.dataset.backupLibrary = "";
  const host = node("div", "", "mt-3");
  details.append(node("summary", App.t("backup_library.title"), "fw-semibold cursor-pointer"), host);
  panes.library.append(details);
  disclosure("library", details);

  let preset = "all",
    showCapacity = false;
  async function openLibrary() {
    if (mounting || !active()) return;
    mounting = true;
    try {
      if (!library) {
        host.replaceChildren(node("div", t("loading"), "text-muted py-4"));
        await loadScript("/api/admin/assets/js/admin-backup-library.js");
        if (!active()) return;
        const initialStatus = preset || "all";
        preset = null;
        dirty = false;
        library = await window.renderBackupLibrary({
          ctx,
          host,
          read,
          active,
          signal,
          refresh: refreshLocal,
          getDashboard,
          initialStatus
        });
      }
      while (active() && (preset || dirty)) {
        const status = preset;
        const reset = manual;
        preset = null;
        dirty = manual = false;
        if (status) await library.filter(status);
        else if (reset) await library.invalidate();
        else await library.changed();
      }
    } catch (error) {
      if (!active()) return;
      library = null;
      host.replaceChildren(node("p", error.message, "text-break"), button(t("retry"), openLibrary));
    } finally {
      mounting = false;
      if (showCapacity && active() && current === "library") {
        const capacity = host.querySelector("[data-library-capacity]");
        if (capacity) capacity.open = true;
      }
      showCapacity = false;
    }
  }
  function showLibrary(status) {
    preset = status;
    activate("library", true);
  }

  const localTools = node("div", "", "backup-tools");
  const shortcuts = node("div", "", "backup-shortcuts");
  const filterToggle = button(
    t("filters"),
    () => {
      form.hidden = !form.hidden;
      filterToggle.setAttribute("aria-expanded", String(!form.hidden));
    },
    "btn btn-sm btn-light-primary"
  );
  filterToggle.dataset.backupFilterToggle = "";
  filterToggle.setAttribute("aria-controls", "backup-filters");
  const form = node("form", "", "backup-filters");
  form.id = "backup-filters";
  form.dataset.backupFilters = "";
  const controls = {};
  function field(key, type) {
    const group = node("div");
    const label = node("label", App.t(["recovery_center", key].join(".")), "form-label fs-7");
    const select = type === "select";
    const input = node(
      select ? "select" : "input",
      "",
      select ? "form-select form-select-sm" : "form-control form-control-sm"
    );
    if (!select) input.type = type;
    if (select) input.dataset.uiSelect = "1";
    if (type === "date") input.dataset.uiDate = "date";
    input.id = "backup-filter-" + key;
    label.htmlFor = input.id;
    controls[key] = input;
    group.append(label, input);
    form.append(group);
    return input;
  }
  const origin = field("origin", "select");
  for (const key of ["", "manual", "scheduled", "release", "recovery", "import", "other"])
    origin.add(new Option(App.t(["recovery_center", "origin_" + (key || "all")].join(".")), key));
  const sha = field("sha", "text");
  sha.pattern = "[0-9a-fA-F]{4,40}";
  sha.placeholder = t("shaHelp");
  sha.maxLength = 40;
  sha.dataset.uiMaxlength = "1";
  const since = field("since", "date"),
    until = field("until", "date");
  const filterActions = node("div", "", "d-flex flex-wrap align-items-center gap-2");
  const apply = node("button", App.t("recovery_center.filter"), "btn btn-sm btn-primary");
  apply.type = "submit";
  const reset = node("button", App.t("recovery_center.reset"), "btn btn-sm btn-light");
  reset.type = "reset";
  function setInputs(filters) {
    for (const [key, input] of Object.entries(controls)) {
      input.value = filters[key] || "";
      input._flatpickr?.setDate(input.value, false);
    }
  }
  function applied(filters) {
    const count = Object.keys(controls).filter(key => filters[key]).length;
    filterToggle.replaceChildren(icon("filter"), t("filters") + (count ? " (" + count + ")" : ""));
    return count;
  }
  setInputs(initial.query);
  form.hidden = !applied(initial.query);
  filterToggle.setAttribute("aria-expanded", String(!form.hidden));
  function search(filters) {
    applied(filters);
    void getTable()?.reload(filters);
  }
  form.onsubmit = event => {
    event.preventDefault();
    if (since.value && until.value && since.value > until.value) return App.toast(t("invalidDates"), true);
    search(Object.fromEntries(Object.entries(controls).map(([key, el]) => [key, el.value])));
  };
  form.onreset = event => {
    event.preventDefault();
    setInputs({});
    search({ q: "" });
  };
  for (const days of [7, 30]) {
    const choice = button(
      t("days", { days }),
      () => {
        const today = App.siteTime.localInput(Date.now()).slice(0, 10);
        setInputs({ origin: origin.value, sha: sha.value, since: App.siteTime.addDays(today, 1 - days), until: today });
        form.requestSubmit();
      },
      "btn btn-sm btn-light-primary"
    );
    choice.dataset.backupDays = days;
    filterActions.append(choice);
  }
  filterActions.append(reset, apply);
  form.append(filterActions);
  localTools.append(filterToggle);
  panes.local.append(localTools, form, shortcuts);
  function find(id) {
    activate("local", true);
    setInputs({});
    search({ q: id || "" });
  }
  function renderSummary(data) {
    const { local, verified, disk, overview } = data;
    timestamp.textContent = overview?.checkedAt ? t("asOf", { at: formatted(overview.checkedAt) }) : "";
    const metric = (key, value, detail, symbol, fn, tone) => {
      const tile = button("", fn, "backup-metric " + tone);
      tile.dataset.backupMetric = key;
      const glyph = icon(symbol);
      const info = node("span", "", "backup-reading");
      info.append(node("span", t(key)), node("strong", value), node("small", detail));
      tile.append(glyph, info);
      return tile;
    };
    const total = metric(
      "inventory",
      local.count === 1 ? t("single") : t("count", { count: local.count }),
      local.unknown
        ? t("unmeasured", { size: formatBytes(local.bytes), count: local.unknown })
        : formatBytes(local.bytes),
      "archive",
      () => find(""),
      "backup-total"
    );
    const latest = local.latest;
    const checked = latest && verified?.id === latest;
    const stamp = latest?.replace(
      /T(\d\d)-(\d\d)-(\d\d)(?:[.-](\d{3}))?Z(?:-\d+)?$/,
      (_, h, m, s, ms = "000") => "T" + h + ":" + m + ":" + s + "." + ms + "Z"
    );
    const state = metric(
      "latest",
      latest && Number.isFinite(Date.parse(stamp)) ? formatted(stamp) : latest || "—",
      t(!latest ? "noBackups" : checked ? "verified" : "checkNeeded"),
      checked ? "shield-tick" : "shield-search",
      () => find(latest),
      checked ? "is-verified" : "is-pending"
    );
    const diskState = metric(
      "disk",
      t("free", { size: formatBytes(disk.free) }),
      t("used", { percent: Math.round(disk.percent) }),
      "disk",
      () => {
        showCapacity = true;
        activate("library", true);
      },
      disk.threshold ? "is-pending" : ""
    );
    const gauge = node("progress");
    gauge.max = 100;
    gauge.value = disk.percent;
    gauge.setAttribute("aria-label", t("disk"));
    diskState.lastChild.append(gauge);
    metrics.replaceChildren(total, state, diskState);
    shortcuts.replaceChildren();
    for (const [status, glyph] of [
      ["pinned", "pin"],
      ["duplicate", "copy"],
      ["unverified", "shield-search"]
    ]) {
      const action = button(t(status), () => showLibrary(status), "backup-shortcut");
      action.dataset.backupShortcut = status;
      action.prepend(icon(glyph));
      if (Number.isInteger(local[status])) action.append(node("span", local[status], "fw-bold"));
      shortcuts.append(action);
    }
    if (verified?.id && !checked) {
      const go = button(t("lastVerified"), () => find(verified.id), "backup-shortcut");
      go.title = verified.id;
      go.prepend(icon("shield-tick"));
      shortcuts.append(go);
    }
    if (links.trash && Number.isInteger(local.trash)) {
      links.trash.querySelector(".badge")?.remove();
      if (local.trash) links.trash.append(node("span", local.trash, "badge badge-light-primary"));
    }
    notice.replaceChildren();
    if (disk.threshold)
      notice.append(
        node("p", App.t("backup_library.threshold", { n: disk.threshold }), "text-warning-emphasis mt-2 mb-0")
      );
    if (overview?.recovery || overview?.dispatchHeld) {
      const key = overview.recovery
        ? overview.recovery.status === "recovery_required"
          ? "rescue"
          : "in_progress"
        : "dispatch_held";
      const open = button(
        App.t(["recovery_center", key].join(".")),
        () => activate("drill", true),
        "btn btn-sm btn-light-warning mt-3 text-start"
      );
      notice.append(open);
    }
  }

  // A dashboard and the release panel share the same point-in-time receipts.
  function getDashboard({ force = false } = {}) {
    if (pending) {
      if (force) refreshQueued = true;
      return pending;
    }
    if (dashboard && !force) return Promise.resolve(dashboard);
    // A write may finish during an older read. Coalesce its notifications and
    // publish only the snapshot fetched after the last change.
    pending = (async () => {
      let data;
      do {
        refreshQueued = false;
        data = await read("/api/admin/backups/library/dashboard");
      } while (active() && refreshQueued);
      return data;
    })()
      .then(data => {
        if (active()) renderSummary(data);
        dashboard = data;
        return data;
      })
      .catch(error => {
        dashboard = null;
        if (active()) {
          timestamp.textContent = "";
          shortcuts.replaceChildren();
          notice.replaceChildren();
          links.trash?.querySelector(".badge")?.remove();
          metrics.replaceChildren(
            node("span", t("unavailable"), "text-muted"),
            button(t("retry"), () => getDashboard().catch(() => {}))
          );
        }
        throw error;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  }
  const getOverview = async () => {
    const data = await getDashboard({ force: true }).catch(() => null);
    return data?.overview || (active() && (await read("/api/admin/backups/overview")));
  };
  activate(initial.pane);
  return {
    toolbar,
    panes,
    icon,
    t,
    activate,
    disclosure,
    localTools,
    controls,
    getOverview,
    changed(explicit = false) {
      if (!library && !mounting) return;
      dirty = true;
      if (current === "library") {
        if (explicit) manual = true;
        return openLibrary();
      }
    }
  };
};
