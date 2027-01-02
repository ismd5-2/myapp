"use strict";
(() => {
  function equal(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b))
      return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
  }
  const pages = source => new Map((source.pages || []).map(item => [item.slug, item]));
  // Page content and relative order have independent merge decisions. Missing
  // slugs are resolved by their page row, never by the order selector.
  function plan(base, local, remote) {
    const entries = [],
      sources = [base, local, remote];
    function add(path, values, kind = "field", key) {
      const [original, mine, theirs] = values;
      if (equal(mine, theirs)) return;
      const mineChanged = !equal(original, mine),
        remoteChanged = !equal(original, theirs);
      const both = mineChanged && remoteChanged;
      entries.push({
        path,
        kind,
        key,
        original,
        local: mine,
        remote: theirs,
        both,
        choice: both ? null : mineChanged ? "local" : "remote"
      });
    }
    for (const name of ["header", "homepage", "footer", "css", "js", "head", "design", "navigation"])
      add(
        name,
        sources.map(source => source[name])
      );
    for (const area of ["systemPages", "legalPages", "contact"]) {
      const keys = new Set(sources.flatMap(source => Object.keys(source[area] || {})));
      for (const key of keys)
        if (/^[a-zA-Z0-9_-]+$/.test(key) && !["__proto__", "constructor", "prototype"].includes(key))
          add(
            area + "." + key,
            sources.map(source => source[area]?.[key]),
            area,
            key
          );
    }
    const maps = sources.map(pages);
    const keys = new Set(maps.flatMap(map => [...map.keys()]));
    const localOrder = [...maps[1].keys()];
    for (const slug of keys) {
      const before = entries.length;
      add(
        "pages." + slug,
        maps.map(map => map.get(slug)),
        "page",
        slug
      );
      if (entries.length > before) entries.at(-1).localOrder = localOrder;
    }
    const common = slug => maps.every(map => map.has(slug));
    const order = maps.map(map => [...map.keys()].filter(common));
    add("pages[]", order, "order");
    return entries;
  }
  function combine(remote, entries, choices) {
    const result = structuredClone(remote),
      bySlug = pages(result);
    let order;
    for (const item of entries) {
      const side = choices[item.path] ?? item.choice;
      if (!["local", "remote"].includes(side)) throw new Error("Unresolved area");
      const value = item[side];
      if (item.kind === "page") {
        if (value === undefined) bySlug.delete(item.key);
        else bySlug.set(item.key, structuredClone(value));
      } else if (item.kind === "order") order = value;
      else {
        const group = item.kind === "field" ? result : (result[item.kind] ??= {}),
          key = item.key ?? item.path;
        if (value === undefined) delete group[key];
        else group[key] = structuredClone(value);
      }
    }
    const rank = entries.find(item => item.kind === "page")?.localOrder || [];
    const slugs = [...bySlug.keys()];
    // Place local-only pages before their next surviving neighbour, preserving runs of additions.
    for (const key of [...rank].reverse()) {
      if (!bySlug.has(key) || remote.pages?.some(item => item.slug === key)) continue;
      slugs.splice(slugs.indexOf(key), 1);
      const next = rank.slice(rank.indexOf(key) + 1).find(id => slugs.includes(id));
      slugs.splice(next ? slugs.indexOf(next) : slugs.length, 0, key);
    }
    if (order) {
      const movable = new Set(order);
      let i = 0;
      for (let j = 0; j < slugs.length; j++) if (movable.has(slugs[j])) slugs[j] = order[i++];
    }
    result.pages = slugs.map(slug => bySlug.get(slug));
    return result;
  }
  function download(data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" })),
      link = document.createElement("a");
    link.download = "studio-personal-" + data.revision + ".json";
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function review({ host, base, draft, latest, label, localRevision, personal, onClose }) {
    const t = key => App.t(["studio_pro", key].join("."));
    const el = (tag, value = "", className = "") => {
      const item = document.createElement(tag);
      item.className = className;
      item.textContent = value;
      return item;
    };
    const panel = el("section", "", "card card-bordered mb-5 p-5 min-w-0");
    panel.dataset.studioMerge = String(latest.revision);
    panel.tabIndex = -1;
    const entries = plan(base, draft, latest.draft),
      picks = Object.create(null);
    const controls = el("div", "", "d-flex flex-wrap gap-3 align-items-center");
    const action = (key, text, tone = "light-primary") => {
      const b = el("button", t(text), "btn btn-sm text-wrap btn-" + tone);
      b.type = "button";
      b.dataset.mergeAction = key;
      controls.append(b);
      return b;
    };
    const cancel = action("cancel", "merge_cancel", "light"),
      copy = action("download", "merge_download"),
      save = action("save", "merge_save", "primary");
    const group = crypto.randomUUID();
    const stale = el("p", t("merge_stale"), "alert alert-warning");
    stale.dataset.mergeStale = "1";
    stale.hidden = true;
    const state = el("p", "", "fw-semibold text-break");
    state.setAttribute("aria-live", "polite");
    function update() {
      const todo = entries.filter(row => row.both && !picks[row.path]).length;
      save.disabled = !stale.hidden || todo > 0;
      state.textContent = t("merge_remaining") + " · " + todo;
    }
    panel.append(
      el("h3", t("merge_title"), "fs-4"),
      el("p", t("merge_intro")),
      el("p", t("merge_base") + " " + localRevision + " · " + t("merge_remote") + " " + latest.revision, "text-muted"),
      stale
    );
    if (personal.rich) panel.append(el("p", t("merge_rich"), "alert alert-info text-break"));
    if (!entries.length) panel.append(el("p", t("merge_identical")));
    for (const [index, row] of entries.entries()) {
      const section = el("fieldset", "", "border rounded mb-4 p-4 min-w-0");
      section.dataset.mergeField = row.path;
      section.append(
        el(
          "legend",
          label(row.path) + (row.both ? " · " + t("merge_required") : ""),
          "float-none w-auto fs-6 fw-bold text-break"
        )
      );
      const choices = el("div", "", "d-flex gap-4 flex-wrap mb-3");
      for (const side of ["local", "remote"]) {
        const option = el("label", "", "form-check form-check-custom form-check-sm");
        const radio = el("input", "", "form-check-input");
        radio.type = "radio";
        radio.name = group + "-" + index;
        radio.value = side;
        radio.checked = row.choice === side;
        radio.onchange = () => {
          picks[row.path] = side;
          update();
        };
        option.append(
          radio,
          el(
            "span",
            t("merge_" + side) + (row[side] === undefined ? " · " + t("merge_missing") : ""),
            "form-check-label text-break"
          )
        );
        choices.append(option);
      }
      section.append(choices);
      const detail = el("details");
      detail.append(el("summary", t("merge_details"), "text-primary fw-semibold"));
      detail.ontoggle = () => {
        while (detail.childElementCount > 1) detail.lastElementChild.remove();
        if (!detail.open) return;
        for (const key of ["original", "local", "remote"]) {
          const value = row[key],
            pre = el(
              "pre",
              value === undefined
                ? t("merge_missing")
                : typeof value === "string"
                  ? value
                  : JSON.stringify(value, null, 2),
              "rounded bg-light p-3 text-break"
            );
          pre.style.cssText = "max-height:16rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere";
          detail.append(el("h5", t("merge_" + key), "fs-7 mt-4"), pre);
        }
      };
      section.append(detail);
      panel.append(section);
    }
    panel.append(state, controls);
    host.before(panel);
    update();
    copy.onclick = () => download(personal);
    cancel.onclick = () => onClose(null);
    save.onclick = () => {
      if (!save.disabled) {
        save.disabled = true;
        onClose(combine(latest.draft, entries, picks));
      }
    };
    panel.onkeydown = event => {
      if (event.key === "Escape") onClose(null);
    };
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
    return {
      revision: latest.revision,
      invalidate() {
        stale.hidden = false;
        update();
      },
      dispose() {
        panel.remove();
      }
    };
  }
  window.StudioConflicts = { plan, combine, download, review };
})();
