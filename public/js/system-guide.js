"use strict";

// Detailed read-only system handbook. Text is managed via system_guide.* locales.
window.renderSystemGuide = (panel, permittedTopics, requestedId) => {
  const t = key => App.t(["system_guide", key].join("."));
  const el = (tag, text = "", className = "") => {
    const result = document.createElement(tag);
    result.className = className;
    result.textContent = text;
    return result;
  };
  const topics = permittedTopics || [];
  const selected = topics.find(([id]) => id === requestedId) || topics[0];
  const urlFor = (id, openGuide = false) => {
    const target = new URL(location.href);
    target.searchParams.set("tab", openGuide ? "systemGuide" : id);
    if (openGuide) target.searchParams.set("guide", id);
    else target.searchParams.delete("guide");
    target.searchParams.delete("coreTab");
    return target.href;
  };
  const navigate = (link, event) => {
    event.preventDefault();
    App.navigate(link.href);
  };
  const link = (text, href, cls) => {
    const result = el("a", text, cls);
    result.href = href;
    result.addEventListener("click", event => navigate(result, event));
    return result;
  };

  panel.replaceChildren();
  const header = el("div", "", "d-flex flex-wrap align-items-start justify-content-between gap-3 mb-7");
  const heading = el("div");
  heading.append(
    el("h2", t("title"), "fs-2 fw-bold mb-2"),
    el("p", t("intro"), "text-muted fs-6 mb-1"),
    el("p", t("visibility_note"), "text-muted fs-8 mb-0")
  );
  header.append(heading);
  if (selected) header.append(link(t("go_to_feature"), urlFor(selected[0]), "btn btn-sm btn-light-primary"));
  panel.append(header);

  const layout = el("div", "", "row g-6");
  const asideCol = el("div", "", "col-12 col-lg-4 col-xl-3");
  const index = el("div", "", "card card-flush border border-gray-300");
  const indexBody = el("div", "", "card-body p-4");
  indexBody.append(el("h3", t("topics"), "fw-bold fs-5 mb-4"));
  const search = el("input", "", "form-control form-control-sm mb-4");
  search.type = "search";
  search.placeholder = t("search");
  search.setAttribute("aria-label", t("search"));
  indexBody.append(search);
  const nav = el("nav", "", "nav nav-pills flex-column gap-1");
  nav.setAttribute("aria-label", t("topics"));
  const links = topics.map(([id, label]) => {
    const item = link(label, urlFor(id, true), "nav-link text-start fs-6");
    if (id === selected?.[0]) {
      item.classList.add("active");
      item.setAttribute("aria-current", "page");
    }
    nav.append(item);
    return { item, searchable: label.toLocaleLowerCase() + " " + id };
  });
  const noMatches = el("div", t("no_results"), "text-muted fs-8 d-none p-3");
  nav.append(noMatches);
  search.addEventListener("input", () => {
    const query = search.value.trim().toLocaleLowerCase();
    let visible = 0;
    for (const entry of links) {
      const match = entry.searchable.includes(query);
      entry.item.hidden = !match;
      if (match) visible++;
    }
    noMatches.classList.toggle("d-none", visible > 0);
  });
  indexBody.append(nav);
  index.append(indexBody);
  asideCol.append(index);

  const mainCol = el("div", "", "col-12 col-lg-8 col-xl-9");
  const article = el("article", "", "card card-flush border border-gray-300");
  const content = el("div", "", "card-body p-5 p-lg-8");
  if (selected) {
    const [id, name] = selected;
    content.append(el("h3", name, "fs-2 fw-bold mb-5"));
    const sections = [
      ["purpose", "purpose", "plain"],
      ["prerequisites", "prerequisites", "list"],
      ["controls", "controls", "list"],
      ["steps", "steps", "ordered"],
      ["scenario", "scenario", "plain"],
      ["verification", "verification", "list"],
      ["errors", "errors", "list"],
      ["safety", "safety", "warning"]
    ];
    for (const [key, caption, variant] of sections) {
      const value = t(id + "." + key);
      if (!value || value === "system_guide." + id + "." + key) continue;
      const section = el("section", "", "mb-8");
      if (variant === "warning") {
        section.className = "alert alert-light-warning mb-6";
      }
      section.append(el("h4", t(caption), "fw-bold fs-5 mb-3"));
      const lines = value
        .split("\n")
        .map(item => item.trim())
        .filter(Boolean);
      if (variant === "plain" || variant === "warning") {
        const body = el("div", "", "text-gray-800 lh-lg");
        for (const [i, line] of lines.entries()) {
          if (i) body.append(el("p", "", "mb-2"));
          body.append(el("p", line, "mb-2"));
        }
        section.append(body);
      } else {
        const list = el(variant === "ordered" ? "ol" : "ul", "", "ps-6 mb-0 text-gray-800 lh-lg");
        lines.forEach(line => list.append(el("li", line, "mb-3")));
        section.append(list);
      }
      content.append(section);
    }
    content.append(
      el("p", t("status_note"), "text-muted fs-8 mb-4"),
      link(t("go_to_feature"), urlFor(id), "btn btn-sm btn-light-primary")
    );
  } else content.append(el("p", t("no_permission"), "alert alert-light-warning"));
  article.append(content);
  mainCol.append(article);
  layout.append(asideCol, mainCol);
  panel.append(layout);
};
