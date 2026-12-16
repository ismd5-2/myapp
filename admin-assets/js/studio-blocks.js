/** One registry for Website quick insert, the visual library and safe HTML checks. */
(() => {
  const escape = value =>
    String(value).replace(
      /[&<>"']/g,
      c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
    );
  const modes = ["safe", "full"];
  const tone = value => (value === "primary" ? " bg-light-primary" : value === "success" ? " bg-light-success" : "");
  const count = value => ([2, 3, 4].includes(Number(value)) ? Number(value) : 3);
  const columns = (number, content) =>
    '<section class="row g-4 py-6">' +
    Array.from(
      { length: number },
      (_, i) => '<div class="col-12 col-md-' + 12 / number + '">' + content(i) + "</div>"
    ).join("") +
    "</section>";
  const card = (body, color) =>
    '<article class="card card-bordered h-100' + tone(color) + '"><div class="card-body">' + body + "</div></article>";
  const heading = (title, detail) => "<h3>" + title + "</h3><p>" + detail + "</p>";
  function catalog(t) {
    const tr = key => escape(t(key));
    const names = ["plan_basic", "plan_pro", "plan_team", "block_custom"];
    const make = (key, category, fields, build) => ({
      key,
      category,
      fields,
      modes,
      render(values = {}) {
        const title = escape(values.title?.trim() || "{{siteName}}");
        const detail = escape(values.detail?.trim() || "{{siteDescription}}");
        return build({
          title,
          detail,
          number: count(values.columns),
          color: values.tone,
          custom: !!values.title?.trim()
        });
      }
    });
    const basic = ["title", "detail", "tone"];
    const grid = [...basic, "columns"];
    return [
      make("grid", "layout", grid, ({ number, title, detail, color }) =>
        columns(number, i => card(heading(title + " " + (i + 1), detail), color))
      ),
      make("card", "layout", basic, ({ title, detail, color }) => card(heading(title, detail), color)),
      make(
        "cta",
        "content",
        basic,
        ({ title, detail, color }) =>
          '<section class="card' +
          tone(color ?? "primary") +
          '"><div class="card-body p-8 text-center"><h2>' +
          title +
          "</h2><p>" +
          detail +
          '</p><a class="btn btn-primary" href="/addons">' +
          tr("explore") +
          "</a></div></section>"
      ),
      make(
        "faq",
        "content",
        basic,
        ({ title, detail, color, custom }) =>
          '<section class="card mb-8' +
          tone(color) +
          '"><div class="card-body"><h2>' +
          (custom ? title : tr("block_faq")) +
          "</h2>" +
          [1, 2]
            .map(
              i => '<div class="border rounded p-4 mb-3">' + heading(tr("block_question") + " " + i, detail) + "</div>"
            )
            .join("") +
          "</div></section>"
      ),
      make("pricing", "content", grid, ({ title, detail, color, number, custom }) =>
        columns(number, i =>
          card(
            heading(custom ? title + " " + (i + 1) : tr(names[i]), detail) +
              '<a class="btn btn-light-primary" href="/contact">' +
              tr("contact") +
              "</a>",
            color
          )
        )
      ),
      make(
        "hero",
        "content",
        basic,
        ({ title, detail, color }) =>
          '<section class="card mb-8' +
          tone(color ?? "primary") +
          '"><div class="card-body p-8"><h1 class="fw-bold">' +
          title +
          '</h1><p class="fs-3">' +
          detail +
          '</p><a class="btn btn-primary" href="/p/lien-he">' +
          tr("contact") +
          "</a></div></section>"
      ),
      make("cards", "layout", grid, ({ title, detail, color, number, custom }) =>
        columns(number, i => card(heading((custom ? title : tr("block_feature")) + " " + (i + 1), detail), color))
      ),
      make(
        "image",
        "content",
        ["title", "detail"],
        ({ title, detail }) =>
          '<section class="mb-8"><img class="w-100 rounded" src="/media/logos/logo-2.svg" alt="' +
          title +
          '"><p class="text-muted mt-3">' +
          detail +
          "</p></section>"
      ),
      make("contact", "content", basic, ({ title, detail, color, custom }) =>
        card(
          heading(custom ? title : tr("contact"), detail) +
            '<a class="btn btn-light-primary" href="mailto:contact@example.com">' +
            tr("block_contact") +
            "</a>",
          color
        )
      ),
      make("stats", "layout", ["columns", "tone"], ({ number, color }) =>
        columns(number, i =>
          card('<strong class="fs-1">' + (i + 1) + "00+</strong><p>" + tr("stat_label") + "</p>", color)
        )
      ),
      make("testimonial", "content", ["tone"], ({ color }) =>
        card(
          '<blockquote class="fs-4">' +
            tr("testimonial_text") +
            '</blockquote><p class="text-muted">' +
            tr("customer") +
            "</p>",
          color
        )
      ),
      make(
        "menu",
        "navigation",
        [],
        () =>
          '<nav class="d-flex align-items-center flex-wrap gap-4 p-4"><a class="fw-bold fs-3" href="/">{{siteName}}</a>{{navigation}}</nav>'
      ),
      make(
        "footer",
        "navigation",
        [],
        () =>
          '<footer class="border-top py-8"><div class="d-flex flex-wrap justify-content-between gap-4"><span>© {{year}} {{siteName}}</span><nav class="d-flex gap-3">{{navigation}}</nav></div></footer>'
      )
    ];
  }
  function mount({ box, n, t, button, items, insert, canWrite, htmlMode }) {
    const search = n("input", "", "form-control form-control-sm mb-3");
    search.type = "search";
    search.placeholder = t("search_blocks");
    search.setAttribute("aria-label", search.placeholder);
    const filters = n("div", "", "d-flex flex-wrap gap-2 mb-4");
    const grid = n("div", "", "studio-block-grid");
    const empty = n("p", t("block_empty"), "text-muted");
    empty.setAttribute("role", "status");
    let current = "all";
    function filter() {
      const needle = search.value.trim().toLocaleLowerCase();
      let matches = 0;
      for (const tile of grid.children) {
        tile.hidden = (current !== "all" && current !== tile.dataset.category) || !tile.dataset.search.includes(needle);
        if (!tile.hidden) matches++;
      }
      empty.hidden = matches > 0;
      for (const b of filters.children) {
        const active = b.dataset.blockCategory === current;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      }
    }
    search.addEventListener("input", filter);
    for (const key of ["all", "layout", "content", "navigation"]) {
      const tab = n("button", t("block_group_" + key), "btn btn-sm btn-light-primary");
      tab.type = "button";
      tab.dataset.blockCategory = key;
      tab.onclick = () => {
        current = key;
        filter();
      };
      filters.append(tab);
    }
    for (const item of items) {
      const name = t("block_" + item.key);
      const tile = n("article", "", "card card-bordered p-3 min-w-0");
      tile.dataset.blockKey = item.key;
      tile.dataset.category = item.category;
      tile.dataset.search = (name + " " + item.key).toLocaleLowerCase();
      const preview = n("div", "", "studio-block-thumb mb-3");
      preview.setAttribute("aria-hidden", "true");
      const values = () =>
        Object.fromEntries(
          [...tile.querySelectorAll("[data-block-field]")].map(el => [el.dataset.blockField, el.value])
        );
      const paint = () => {
        const props = values();
        const color = tone(props.tone ?? (["cta", "hero"].includes(item.key) ? "primary" : ""));
        const many = item.fields.includes("columns") ? count(props.columns) : 1;
        preview.replaceChildren();
        for (let i = 0; i < many; i++) {
          const pane = n("div", "", "rounded border p-2 flex-grow-1" + color);
          if (item.key === "image") pane.append(n("i", "", "ki-solid ki-picture fs-2 text-primary"));
          else {
            const head = n("div", "", "rounded bg-primary mb-1");
            head.style.width = item.key === "menu" ? "100%" : "55%";
            pane.append(head);
            if (item.key !== "menu") pane.append(n("div", "", "rounded bg-secondary mb-1"));
            if (["cta", "pricing", "hero", "contact"].includes(item.key))
              pane.append(n("div", "", "rounded bg-primary w-50"));
            if (item.key === "faq") pane.append(n("div", "", "rounded bg-secondary"));
          }
          preview.append(pane);
        }
      };
      const primary = button(
        "block_" + item.key,
        () => {
          if (!item.modes.includes(htmlMode())) throw new Error(t("choose_html"));
          return insert(item.render(values()));
        },
        true
      );
      primary.setAttribute("aria-label", t("block_insert") + " · " + name);
      tile.append(
        preview,
        primary,
        n("span", item.modes.map(value => t("block_mode_" + value)).join(" · "), "text-muted fs-8 mt-2")
      );
      if (item.fields.length) {
        const properties = n("details", "", "mt-2");
        properties.append(n("summary", t("block_options"), "fw-semibold cursor-pointer"));
        for (const key of item.fields) {
          const label = n("label", "", "d-block mt-3");
          const choices = key === "columns" ? ["2", "3", "4"] : key === "tone" ? ["plain", "primary", "success"] : null;
          const field = n(
            choices ? "select" : "input",
            "",
            choices ? "form-select form-select-sm" : "form-control form-control-sm"
          );
          field.dataset.blockField = key;
          field.disabled = !canWrite();
          if (choices) {
            for (const value of choices)
              field.add(new Option(key === "tone" ? t("block_tone_" + value) : value, value));
            field.value = key === "columns" ? "3" : ["hero", "cta"].includes(item.key) ? "primary" : "plain";
            field.onchange = paint;
          } else {
            field.placeholder = key === "title" ? "{{siteName}}" : "{{siteDescription}}";
            field.maxLength = key === "title" ? 150 : 800;
          }
          label.append(n("span", t("block_field_" + key), "form-label"), field);
          properties.append(label);
        }
        tile.append(properties);
      }
      paint();
      grid.append(tile);
    }
    box.dataset.websiteBlocks = "1";
    box.append(search, filters, grid, empty);
    filter();
    search.focus({ preventScroll: true });
  }

  // One deterministic HTML projection in the editor and the server. The service
  // validates all input and applies the normal section policy before storage.
  const breakpoints = ["mobile", "tablet", "desktop"];
  const node = (kind, id, props = {}) => ({ id, kind, props, children: [], responsive: {} });
  const tree = {
    node,
    breakpoints,
    fromHtml(html, id) {
      return { version: 1, state: "active", original: html, roots: [node("html", id, { html })] };
    },
    render(builder) {
      const emit = item => {
        const classes = [];
        if (item.kind === "grid" || item.kind === "flex") classes.push("sb-" + item.kind);
        if (item.props.tone) classes.push("bg-light-" + item.props.tone);
        for (const [index, key] of breakpoints.entries()) {
          const rule = item.responsive[key];
          if (!rule) continue;
          const prefix = "sb-" + ["xs", "md", "lg"][index] + "-";
          if (rule.columns) classes.push(prefix + rule.columns);
          if (rule.direction) classes.push(prefix + rule.direction);
          if (rule.gap !== undefined) classes.push(prefix + "gap-" + rule.gap);
          if (rule.hidden !== undefined) classes.push(prefix + (rule.hidden ? "hide" : "show"));
        }
        let body;
        if (item.kind === "html") body = item.props.html || "";
        else if (item.kind === "text") body = "<p>" + escape(item.props.text || "") + "</p>";
        else body = item.children.map(emit).join("");
        return classes.length ? '<div class="' + classes.join(" ") + '">' + body + "</div>" : body;
      };
      return builder.roots.map(emit).join("");
    }
  };
  const components = {
    linked(node) {
      return !!node.link || node.children.some(child => components.linked(child));
    },
    instantiate(record, link = false, rootId) {
      const block = structuredClone(record.block);
      function renew(item) {
        item.id = crypto.randomUUID();
        delete item.link;
        item.children.forEach(renew);
      }
      renew(block);
      if (rootId) block.id = rootId;
      if (link) block.link = { id: record.id, version: record.version, digest: record.digest };
      return block;
    },
    style(target, source) {
      if (source.props.tone) target.props.tone = source.props.tone;
      else delete target.props.tone;
      const fields = { grid: ["columns", "gap"], flex: ["direction", "gap"] };
      target.responsive = {};
      for (const [device, rule] of Object.entries(source.responsive)) {
        target.responsive[device] = Object.fromEntries(
          Object.entries(rule).filter(([k]) => k === "hidden" || fields[target.kind]?.includes(k))
        );
      }
    },
    affected(project, id, archived = false) {
      const contains = items => items.some(item => item.link?.id === id || contains(item.children));
      return (project.pages || [])
        .filter(p => p.builder && (archived || p.builder.state === "active") && contains(p.builder.roots))
        .map(p => p.slug);
    },
    update(project, record) {
      const slugs = new Set(components.affected(project, record.id));
      function replace(items, locked = false) {
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item.link?.id === record.id) {
            if (locked) throw new Error("locked");
            if (item.link.version !== record.version || item.link.digest !== record.digest)
              items[i] = components.instantiate(record, true, item.id);
          } else replace(item.children, locked || item.locked);
        }
      }
      return project.pages.map(page => {
        if (!slugs.has(page.slug)) return page;
        const builder = structuredClone(page.builder);
        replace(builder.roots);
        return { ...page, builder, html: tree.render(builder) };
      });
    }
  };
  if (typeof module === "object" && module.exports) module.exports = { tree, components };
  else window.StudioBlocks = { catalog, mount, tree, components };
})();
