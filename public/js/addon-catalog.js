"use strict";
/** Catalog cards share preference controls and filtering with the personal list. */
(() => {
  const { node, icon, emblem, category } = window.AddonDirectory;
  window.AddonDirectory.card = (item, href, pin, toggle) => {
    const card = node("article", "", "card addon-tile");
    const heading = node("div", "", "d-flex gap-3 align-items-start");
    const title = node("div", "", "flex-grow-1 min-w-0");
    const label = App.t(["mobile_addons", "category_" + category(item.id)].join("."));
    title.append(node("span", label, "addon-category"), node("h3", item.name));
    heading.append(emblem(item.id), title, pin);
    const description = node("p", item.description, "addon-description");
    const footer = node("div", "", "addon-tile-footer");
    const quick = node("label", "", "form-check form-switch form-check-custom form-check-solid");
    quick.append(toggle, node("span", App.t("addons.quick_menu"), "form-check-label"));
    const link = node("a", App.t("frontend.addon_catalog.open_utility"), "btn btn-sm btn-primary");
    link.href = href;
    link.append(icon("arrow-right"));
    link.setAttribute("aria-label", link.textContent + " · " + item.name);
    footer.append(quick, link);
    card.append(heading, description, footer);
    return card;
  };
})();
