"use strict";
(() => {
  const t = key => App.t(["studio_pro", "work_" + key].join("."));
  async function mount({
    box,
    active,
    request,
    el,
    button,
    allowed,
    read,
    workspaceId,
    exportCopy,
    toggleSharing,
    sharing,
    clean,
    combine
  }) {
    const cmd = (key, fn) => {
      const b = button(t(key), fn);
      b.dataset.workspaceAction = key;
      return b;
    };
    const requireClean = () => {
      if (!clean()) throw new Error(App.t("studio_pro.themes_pending"));
    };
    function open(id) {
      requireClean();
      const url = new URL(location.href);
      if (id) url.searchParams.set("workspace", id);
      else url.searchParams.delete("workspace");
      url.searchParams.set("editor", "workspaces");
      location.assign(url.href);
    }
    const write = allowed("layout.write");
    async function redraw() {
      const data = await request("/workspaces");
      if (!active()) return;
      const bar = el("div", "", "d-flex gap-2 flex-wrap mb-3");
      box.replaceChildren(el("h3", t("title")), el("p", t("help"), "text-muted"), bar);
      if (workspaceId) bar.append(cmd("shared", () => open()));
      if (data.enabled && write) {
        bar.append(
          cmd(sharing() ? "stop" : "share", async () => {
            toggleSharing();
            await redraw();
          })
        );
        if (!workspaceId)
          bar.append(
            cmd("create", async () => {
              requireClean();
              const name = (await App.prompt(t("name"), ""))?.trim();
              if (!name || !active()) return;
              const item = await request("/workspaces", { name, revision: read().revision });
              if (active()) open(item.id);
            })
          );
      }
      const render = async (row, submitted) => {
        const panel = el("section", "", "card card-bordered p-4 mb-3"),
          buttons = el("div", "", "d-flex flex-wrap gap-2");
        panel.append(
          el("h4", row.name + " · v" + row.revision + " · " + t("base") + " " + row.baseRevision, "text-break"),
          buttons
        );
        const path = "/workspaces/" + row.id;
        const fetch = () => request(path + "?version=" + row.revision);
        if (!submitted && row.id !== workspaceId) buttons.append(cmd("open", () => open(row.id)));
        buttons.append(
          cmd("export", async () => {
            const { draft, revision } = await fetch();
            exportCopy({ format: "app-appearance-v1", draft, revision });
          })
        );
        if (!submitted && !row.proposed && write && data.enabled)
          buttons.append(
            cmd("propose", async () => {
              requireClean();
              if (!(await App.confirm(t("confirm")))) return;
              await request(path + "/propose", { revision: row.revision });
              if (active()) await redraw();
            })
          );
        if (submitted && !workspaceId && write)
          buttons.append(
            cmd("merge", async () => {
              requireClean();
              const source = await fetch();
              if (active()) await combine(source);
            })
          );
        buttons.append(
          cmd("comments", async () => {
            const item = await fetch();
            if (!active()) return;
            panel.querySelector("[data-work-comments]")?.remove();
            const area = el("div", "", "mt-3");
            area.dataset.workComments = "1";
            panel.append(area);
            const select = el("select", "", "form-select form-select-sm");
            select.setAttribute("aria-label", t("block"));
            const add = (page, items) => {
              for (const node of items) {
                select.add(
                  new Option(page + " · " + (node.name || node.kind) + " · " + node.id, JSON.stringify([page, node.id]))
                );
                add(page, node.children);
              }
            };
            for (const page of item.draft.pages) if (page.builder) add(page.slug, page.builder.roots);
            const print = c => area.append(el("p", c.page + " · " + c.block + " — " + c.text, "mt-2 text-break"));
            if (select.options.length && write && data.enabled) {
              const field = el("textarea", "", "form-control my-2");
              field.maxLength = 1000;
              field.setAttribute("aria-label", t("comment"));
              area.append(
                select,
                field,
                cmd("comment", async () => {
                  if (!field.value.trim()) return;
                  const [page, block] = JSON.parse(select.value);
                  const saved = await request(path + "/comments", {
                    page,
                    block,
                    text: field.value,
                    revision: row.revision
                  });
                  print(saved);
                  field.value = "";
                })
              );
            } else if (!item.comments.length) area.append(el("p", t("no_blocks")));
            item.comments.forEach(print);
          })
        );
        box.append(panel);
      };
      for (const [key, group] of [
        ["mine", data.mine],
        ["proposals", data.proposals]
      ]) {
        box.append(el("h4", t(key), "mt-6"));
        if (!group.length) box.append(el("p", t("empty"), "text-muted"));
        for (const item of group) await render(item, key === "proposals");
      }
    }
    await redraw();
  }
  window.StudioWorkspaces = { mount };
})();
