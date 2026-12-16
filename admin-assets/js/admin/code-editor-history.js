"use strict";
window.createCodeEditorHistory = ctx => {
  const { App, node, button, t, request, perform, mutate, changed, active, alive, base, signal, applyBatch, compare } =
    ctx;
  const panel = node("details", "", "mb-3");
  panel.dataset.editorCheckpoints = "1";
  const body = node("div", "", "my-2");
  panel.append(node("summary", t("checkpoints"), "fw-semibold py-2"), body);
  const ready = () => {
    if (!changed()) return true;
    App.toast(t("save_all_first"), true);
    return false;
  };
  async function create() {
    if (!ready()) return;
    const name = await App.prompt(t("checkpoint_name"), "");
    if (!name || !alive()) return;
    if (await mutate("checkpoints/save", { name }, ready)) await list();
  }
  async function preview(item) {
    if (!ready()) return;
    const batch = await mutate("checkpoints/preview", { id: item.id }, ready);
    if (batch && alive() && ready()) await applyBatch(batch);
  }
  async function drop(item) {
    if (!(await App.confirm(t("checkpoint_confirm", { name: item.name }))) || !alive()) return;
    if (await mutate("checkpoints/drop", { id: item.id })) await list();
  }
  let generation = 0;
  async function list() {
    const id = ++generation;
    body.replaceChildren();
    const data = await request(base + "/checkpoints", { signal });
    if (!alive() || generation !== id || !panel.open) return;
    body.append(node("p", t("checkpoint_info", { size: data.total }), "fs-7 text-muted"));
    if (data.canCreate) {
      const add = button(t("checkpoint_create"), () => perform(create), "btn btn-sm btn-light-primary mb-2");
      add.dataset.editorCheckpoint = "create";
      body.append(add);
    } else body.append(node("p", t("checkpoint_disabled"), "text-warning"));
    for (const item of data.items) {
      const row = node("div", "", "border-bottom py-2 text-break");
      const review = button(
        t("checkpoint_preview"),
        () => perform(() => preview(item)),
        "btn btn-sm btn-light-primary"
      );
      const remove = button(t("delete"), () => perform(() => drop(item)), "btn btn-sm btn-light-danger");
      review.dataset.editorCheckpoint = "preview";
      remove.dataset.editorCheckpoint = "drop";
      const actions = node("div", "", "d-flex flex-wrap gap-2");
      actions.append(review, remove);
      row.append(
        node("div", item.name, "fw-bold"),
        node(
          "p",
          t("checkpoint_stats", {
            time: new Date(item.time).toLocaleString(),
            count: item.count,
            size: item.bytes,
            expires: new Date(item.expiresAt).toLocaleDateString()
          }),
          "fs-8 text-muted"
        ),
        actions
      );
      body.append(row);
    }
  }
  panel.addEventListener(
    "toggle",
    () => {
      if (panel.open) void list().catch(ctx.notify);
      else {
        generation++;
        body.replaceChildren();
      }
    },
    { signal }
  );
  function history(host, tab, versions) {
    if (versions.length < 2) return;
    const form = node("div", "", "d-flex flex-wrap align-items-center gap-2");
    const fields = ["history_before", "history_after"].map((key, i) => {
      const select = node("select", "", "form-select w-auto mw-100");
      select.setAttribute("aria-label", t(key));
      for (const [index, item] of versions.entries()) {
        const option = node("option", String(index + 1) + " · " + new Date(item.at).toLocaleString());
        option.value = item.id;
        select.append(option);
      }
      select.selectedIndex = 1 - i;
      form.append(select);
      return select;
    });
    const view = button(t("history_compare"), () =>
      perform(async () => {
        if (fields[0].value === fields[1].value) return App.toast(t("history_choose"), true);
        const data = await Promise.all(
          fields.map(select =>
            request(base + "/version?" + new URLSearchParams({ path: tab.path, id: select.value }), { signal })
          )
        );
        if (alive() && active() === tab) compare(tab.path, data[0].content, data[1].content);
      })
    );
    view.dataset.editorHistoryCompare = "1";
    form.append(view);
    host.append(form);
  }
  return {
    panel,
    history,
    reset() {
      panel.open = false;
      body.replaceChildren();
      generation++;
    }
  };
};
