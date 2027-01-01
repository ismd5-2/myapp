"use strict";

window.renderStudioPages = ({
  slot,
  allowed,
  button,
  content,
  changed,
  el,
  field,
  input,
  openPage,
  getDraft,
  render,
  run
}) => {
  if (slot === "pages") {
    content.append(
      button(App.t("frontend.layout_editor.add_page"), async () => {
        const slug = await App.prompt(App.t("frontend.layout_editor.path_p_page_name"), "");
        if (!slug) return;
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || getDraft().pages.some(p => p.slug === slug))
          throw new Error(App.t("frontend.layout_editor.invalid_or_duplicate_page_name"));
        getDraft().pages.push({
          slug,
          title: slug,
          description: "",
          enabled: true,
          mode: allowed("layout.code") ? "full" : "safe",
          html:
            '<section class="card"><div class="card-body"><h1>' +
            slug +
            "</h1><p>" +
            App.escapeHtml(App.t("frontend.layout_editor.page_content")) +
            "</p></div></section>",
          visibility: "public"
        });
        changed();
        openPage(slug);
      })
    );
    for (const { slug: pageSlug, title } of getDraft().pages) {
      const row = el("div", "", "d-flex justify-content-between border-bottom py-4 gap-4");
      row.append(el("span", title + " · /p/" + pageSlug));
      row.append(
        App.actionMenu(
          [
            {
              label: App.t("admin.edit"),
              action: () => {
                openPage(pageSlug);
              }
            },
            {
              label: App.t("frontend.layout_editor.duplicate"),
              action: () =>
                run(async () => {
                  const slug = await App.prompt(App.t("frontend.layout_editor.new_page_name"), pageSlug + "-copy");
                  if (!slug) return;
                  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || getDraft().pages.some(p => p.slug === slug))
                    throw new Error(App.t("frontend.layout_editor.invalid_or_duplicate_page_name"));
                  const current = getDraft().pages.find(p => p.slug === pageSlug);
                  getDraft().pages.push({ ...structuredClone(current), slug });
                  changed();
                  render();
                })
            },
            { divider: true },
            {
              label: App.t("frontend.layout_editor.remove_from_draft"),
              danger: true,
              action: () =>
                run(async () => {
                  if (!(await App.confirm(App.t("frontend.layout_editor.remove_this_page_from_the_draft")))) return;
                  getDraft().pages = getDraft().pages.filter(p => p.slug !== pageSlug);
                  changed();
                  render();
                })
            }
          ],
          { label: App.t("login_security.actions") }
        )
      );
      content.append(row);
    }

    return;
  }
  content.append(
    button(App.t("frontend.layout_editor.add_menu_item"), () => {
      getDraft().navigation.push({ label: App.t("frontend.layout_editor.menu"), href: "/", newTab: false });
      changed();
      render();
    })
  );
  getDraft().navigation.forEach((_, index) => {
    // Moving or removing a row renders the list again. Saving preserves the order.
    const item = () => getDraft().navigation[index];
    const row = el("div", "", "border rounded p-4 my-4");
    field(
      App.t("frontend.layout_editor.label"),
      input(item().label, value => (item().label = value)),
      row
    );
    field(
      App.t("frontend.layout_editor.link"),
      input(item().href, value => (item().href = value)),
      row
    );
    field(
      App.t("frontend.layout_editor.open_new_tab"),
      input(item().newTab, value => (item().newTab = value), "checkbox"),
      row
    );
    row.append(
      App.actionMenu(
        [
          {
            label: App.t("frontend.layout_editor.move_up"),
            action: () => {
              if (index) {
                [getDraft().navigation[index - 1], getDraft().navigation[index]] = [
                  item(),
                  getDraft().navigation[index - 1]
                ];
                changed();
                render();
              }
            }
          },
          {
            label: App.t("frontend.layout_editor.move_down"),
            action: () => {
              if (index + 1 < getDraft().navigation.length) {
                [getDraft().navigation[index + 1], getDraft().navigation[index]] = [
                  item(),
                  getDraft().navigation[index + 1]
                ];
                changed();
                render();
              }
            }
          },
          { divider: true },
          {
            label: App.t("passkey.remove"),
            danger: true,
            action: () => {
              getDraft().navigation.splice(index, 1);
              changed();
              render();
            }
          }
        ],
        { label: App.t("login_security.actions") }
      )
    );
    content.append(row);
  });
};
