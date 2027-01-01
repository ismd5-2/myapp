"use strict";

window.renderStudioHistory = ({
  allowed,
  button,
  active,
  el,
  history,
  modern,
  previewChanged,
  previewClient,
  nextPreview,
  pro,
  renderHistory,
  request,
  revisionLabel,
  run,
  state,
  tReview,
  wn,
  restore
}) => {
  App.ui.unmount(history);
  history.replaceChildren();
  if (!modern) history.append(el("h3", App.t("frontend.layout_editor.version_history"), "fs-5 mt-8"));
  if (!state.history.length)
    history.append(el("p", App.t("frontend.layout_editor.no_previous_versions"), "text-muted"));
  else history.append(el("p", tReview("history_snapshot"), "text-muted fs-7"));
  if (state.history.length) {
    const search = el("input", "", "form-control form-control-sm my-3");
    search.type = "search";
    search.placeholder = wn("versionFilter");
    search.setAttribute("aria-label", search.placeholder);
    search.oninput = () => {
      for (const item of history.querySelectorAll("[data-studio-version]"))
        item.hidden = !item.firstElementChild.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
    };
    history.append(search);
  }
  for (const version of state.history) {
    const row = el("div", "", "d-flex flex-wrap align-items-center justify-content-between border-bottom py-3 gap-3");
    row.dataset.studioVersion = version.id;
    const label = App.formatDateTime(version.at) + " · " + revisionLabel(version.revision);
    const caption = el("div", "", "flex-grow-1 text-break min-w-0");
    caption.append(
      el("strong", label),
      el(
        "div",
        tReview("history_action") + " · " + (version.actorName || version.actor || tReview("history_unknown")),
        "text-muted fs-7"
      )
    );
    if (Number.isInteger(version.revision) && version.revision === state.publicationRevision)
      caption.append(el("span", wn("publicVersion"), "badge badge-light-success"));
    if (version.note) caption.append(el("div", version.note, "fs-7 text-break"));
    const actions = [
      {
        label: tReview("history_compare"),
        action: () =>
          run(async () => {
            const item = await request("/history/" + encodeURIComponent(version.id));
            if (!active() || !row.isConnected) return;
            pro
              .showComparison(item.layout, tReview("history_before"), tReview("history_compare") + " · " + label)
              .scrollIntoView({ block: "center" });
          })
      },
      {
        label: tReview("history_preview"),
        action: () =>
          run(async () => {
            previewChanged();
            const result = await request("/preview", {
              historyId: version.id,
              slot: "all",
              renderMode: "metronic",
              theme: pro.previewTheme(),
              previewClient,
              previewNumber: nextPreview()
            });
            if (!active() || !row.isConnected) return;
            history.querySelector("[data-version-view]")?.remove();
            const box = el("section", "", "w-100"),
              view = el("iframe", "", "border w-100 rounded bg-white");
            box.dataset.versionView = version.id;
            view.dataset.historyPreview = version.id;
            view.title = tReview("history_snapshot") + " · " + label;
            view.setAttribute("sandbox", "");
            view.style.height = "60vh";
            view.src = result.url;
            box.append(
              el("h4", view.title, "fs-6 mt-3"),
              view,
              button(tReview("close"), () => box.remove())
            );
            row.after(box);
            box.scrollIntoView({ block: "center" });
          })
      }
    ];
    if (allowed("layout.code") && allowed("layout.write"))
      actions.push({
        label: App.t("frontend.layout_editor.restore_as_draft"),
        action: () =>
          run(async () => {
            await restore(version.id);
          })
      });
    row.append(caption, App.actionMenu(actions, { label: App.t("login_security.actions") }));
    history.append(row);
  }
  if (state.history.length >= 20 && !state.historyEnd)
    history.append(
      button(App.t("frontend.layout_editor.load_more_versions"), async () => {
        const last = state.history.at(-1);
        const items = await request("/history?before=" + encodeURIComponent(last.at + "~" + last.id));
        if (!active()) return;
        const seen = new Set(state.history.map(v => v.id));
        for (const v of items)
          if (!seen.has(v._id)) {
            seen.add(v._id);
            state.history.push({
              id: v._id,
              at: v.createdAt,
              actor: v.actor,
              actorName: v.actorName,
              note: v.note,
              revision: v.revision
            });
          }
        state.historyEnd = items.length < 50 || last === state.history.at(-1);
        renderHistory();
      })
    );
};
