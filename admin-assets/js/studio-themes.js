"use strict";
(() => {
  const t = key => App.t(["studio_pro", "themes_" + key].join("."));
  async function mount({ el, button, box, request, active, allowed, read, getDraft, use, activate }) {
    const path = row => "/themes/" + row.id + "/" + row.version;
    const key = row => ({ id: row.id, version: row.version });
    const cmd = (label, fn, style) => {
      const b = button(t(label), fn, style);
      b.dataset.themeAction = label;
      return b;
    };
    const redraw = async () => {
      const { items, writable } = await request("/themes");
      if (!active()) return;
      const can = allowed("layout.write") && writable;
      const bar = el("div", "", "d-flex flex-wrap gap-2 mb-4"),
        grid = el("div", "", "d-grid gap-4");
      grid.style.gridTemplateColumns = "repeat(auto-fit,minmax(min(100%,19rem),1fr))";
      const view = el("div");
      box.replaceChildren(el("h3", t("title")), bar, view, grid);
      const clone = async row => {
        const name = (await App.prompt(t("name"), row?.name || ""))?.trim();
        if (!name || !active()) return;
        await request("/themes/clone", { name, ...(row ? key(row) : {}) });
        if (active()) await redraw();
      };
      if (can) {
        const file = el("input", "", "form-control form-control-sm mw-100");
        file.type = "file";
        file.accept = ".json,application/json";
        file.setAttribute("aria-label", t("import"));
        bar.append(
          cmd("new", () => clone()),
          file,
          cmd("import", async () => {
            if (!file.files[0]) return file.click();
            const pack = JSON.parse(await file.files[0].text()),
              name = (await App.prompt(t("name"), pack.name || ""))?.trim();
            if (!name || !active()) return;
            const info = await request("/themes/check", { pack, name });
            if (
              !active() ||
              !(await App.confirm(
                t("accept") +
                  " " +
                  info.name +
                  " · " +
                  info.pages +
                  " " +
                  t("pages") +
                  " · " +
                  info.assets.length +
                  " " +
                  t("assets")
              ))
            )
              return;
            await request("/themes/save", { pack, name });
            if (active()) await redraw();
          })
        );
      }
      const rows = new Map();
      for (const row of items) {
        if (!rows.has(row.id)) rows.set(row.id, []);
        rows.get(row.id).push(row);
      }
      for (const versions of rows.values()) {
        const top = versions[0],
          card = el("section", "", "card card-bordered p-4 min-w-0"),
          tools = el("div", "", "d-flex flex-wrap gap-2 mt-3");
        card.dataset.studioThemeId = top.id;
        if (top.cover) {
          const img = el("img", "", "rounded mb-3 w-100");
          img.src = top.cover;
          img.alt = top.name;
          img.loading = "lazy";
          img.style.maxHeight = "11rem";
          img.style.objectFit = "cover";
          card.append(img);
        }
        const live = read().activeTheme;
        if (live?.id === top.id)
          card.append(el("span", t("live") + " · v" + live.version, "badge badge-light-success mb-2"));
        if (top.archived) card.append(el("span", t("archived"), "badge badge-light-warning"));
        const select = el("select", "", "form-select form-select-sm");
        select.setAttribute("aria-label", t("version"));
        for (const row of versions)
          if (!row.archived)
            select.add(
              new Option(
                "v" + row.version + " · " + row.name + " · " + new Date(row.createdAt).toLocaleString(),
                row.version
              )
            );
        const chosen = () => versions.find(row => row.version === Number(select.value));
        card.append(
          el("h4", top.name, "text-break"),
          el("p", top.description || "", "text-muted text-break"),
          select,
          tools
        );
        tools.append(
          cmd("preview", async () => {
            const row = chosen(),
              result = await request("/preview", { themeVersion: key(row), slot: "all", renderMode: "metronic" });
            if (!active()) return;
            const frame = el("iframe", "", "w-100 border rounded");
            frame.height = "500";
            frame.title = t("preview");
            frame.setAttribute("sandbox", "");
            frame.src = result.url;
            view.replaceChildren(el("h4", row.name + " · v" + row.version), frame);
            view.scrollIntoView({ block: "nearest" });
          }),
          cmd("export", async () => {
            const row = chosen(),
              pack = await request(path(row));
            if (!active()) return;
            const link = el("a");
            link.href = URL.createObjectURL(new Blob([JSON.stringify(pack)], { type: "application/json" }));
            link.download = "theme-" + row.id + "-" + row.version + ".json";
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          })
        );
        if (can) tools.append(cmd("clone", () => clone(chosen())));
        if (can && !top.archived)
          tools.append(
            cmd("use", async () => {
              const data = await request(path(chosen()));
              if (active() && (await App.confirm(t("replace"))))
                use((await request("/preview", { draft: data.draft })).draft);
            }),
            cmd("save", async () => {
              const name = (await App.prompt(t("name"), top.name))?.trim();
              if (!name) return;
              const description = await App.prompt(t("description"), top.description);
              if (description == null) return;
              const cover = await App.prompt(t("cover"), top.cover);
              if (cover == null || !active()) return;
              if (!(await App.confirm(t("save_confirm") + " " + name + " · v" + (top.version + 1)))) return;
              await request("/themes/save", {
                ...key(top),
                name,
                description,
                cover,
                pack: { format: "app-appearance-v1", draft: getDraft() }
              });
              if (active()) await redraw();
            }),
            cmd(
              "archive",
              async () => {
                if (await App.confirm(t("archive_confirm") + " " + top.name)) {
                  await request("/themes/archive", key(top));
                  if (active()) await redraw();
                }
              },
              "light-warning"
            )
          );
        if (allowed("layout.publish") && !top.archived && writable)
          tools.append(cmd("activate", () => activate(chosen()), "primary"));
        grid.append(card);
      }
      if (!rows.size) grid.append(el("p", t("empty"), "text-muted"));
    };
    await redraw();
  }
  window.StudioThemes = { mount };
})();
