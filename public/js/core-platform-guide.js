"use strict";

// Read-only, permission-scoped A–Z help for Admin → Advanced System.
// All user-facing strings come from locales/vi.json and locales/en.json.
window.renderCorePlatformGuide = (host, topics, requestedId) => {
  const create = (tag, text = "", className = "") => {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  };
  const t = key => App.t(["core_help", key].join("."));
  const route = (tab, guide) => {
    const url = new URL(location.href);
    url.searchParams.set("tab", "core");
    url.searchParams.set("coreTab", tab);
    if (guide) url.searchParams.set("guide", guide);
    else url.searchParams.delete("guide");
    return url.href;
  };
  const navigate = (target, event) => {
    event?.preventDefault();
    App.navigate(target);
  };
  const active = topics.find(([id]) => id === requestedId) || topics[0];
  host.replaceChildren();

  const intro = create("div", "", "mb-6");
  intro.append(
    create("h3", t("title"), "fs-2 fw-bold mb-2"),
    create("p", t("intro"), "text-muted mb-2"),
    create("p", t("version"), "text-muted fs-8 mb-0")
  );
  host.append(intro);

  const layout = create("div", "", "row g-5");
  const asideColumn = create("div", "", "col-12 col-lg-4 col-xl-3");
  const aside = create("div", "", "card card-flush border border-gray-200");
  const asideBody = create("div", "", "card-body p-4");
  asideBody.append(create("h4", t("index"), "fw-semibold fs-5 mb-4"));
  const search = create("input", "", "form-control form-control-sm mb-4");
  search.type = "search";
  search.placeholder = t("find");
  search.setAttribute("aria-label", t("find"));
  asideBody.append(search);
  const listing = create("nav", "", "nav nav-pills flex-column gap-1");
  listing.setAttribute("aria-label", t("index"));
  asideBody.append(listing);
  aside.append(asideBody);
  asideColumn.append(aside);

  const articleColumn = create("div", "", "col-12 col-lg-8 col-xl-9");
  const card = create("article", "", "card card-flush border border-gray-200");
  const body = create("div", "", "card-body p-5 p-lg-8");
  const titleRow = create("div", "", "d-flex align-items-start justify-content-between flex-wrap gap-3 mb-6");
  const title = create("div");
  title.append(
    create("div", t("title"), "text-muted fs-8 fw-semibold mb-2"),
    create("h3", active?.[1] || t("overview"), "fs-2 fw-bold mb-0")
  );
  titleRow.append(title);
  if (active) {
    const open = create("a", t("back"), "btn btn-sm btn-light-primary");
    open.href = route(active[0]);
    open.addEventListener("click", event => navigate(open.href, event));
    titleRow.append(open);
  }
  body.append(titleRow);

  const addSection = (key, caption, ordered = false) => {
    const value = t(active[0] + "." + key);
    if (!value || value === "core_help." + active[0] + "." + key) return;
    const section = create("section", "", "mb-7");
    section.append(create("h4", caption, "fs-5 fw-bold mb-3"));
    if (key === "summary") {
      section.append(create("p", value, "text-gray-700 mb-0"));
    } else {
      const list = create(ordered ? "ol" : "ul", "", "text-gray-700 ps-6 mb-0 lh-lg");
      value
        .split("\n")
        .map(line => line.trim())
        .filter(Boolean)
        .forEach(line => list.append(create("li", line, "mb-2")));
      section.append(list);
    }
    body.append(section);
  };

  if (active) {
    addSection("summary", active[1]);
    addSection("prepare", t("prepare"));
    addSection("controls", t("controls"));
    addSection("states", t("states"));
    addSection("steps", t("steps"), true);
    addSection("scenario", t("scenario"));
    addSection("check", t("check"));
    addSection("fix", t("fix"));
    addSection("checklist", t("checklist"));
    const caution = create("div", "", "alert alert-light-warning mb-6");
    caution.append(create("h4", t("warning"), "fw-bold fs-5 mb-2"));
    const warningText = t(active[0] + ".warning");
    warningText
      .split("\n")
      .filter(Boolean)
      .forEach(line => caution.append(create("p", line, "mb-2")));
    body.append(caution);
  }

  body.append(create("p", t("related"), "text-muted fs-8 mb-0"));
  card.append(body);
  articleColumn.append(card);
  layout.append(asideColumn, articleColumn);
  host.append(layout);

  const empty = create("p", t("empty"), "text-muted fs-8 px-3 py-4 d-none");
  listing.append(empty);
  const items = topics.map(([id, label]) => {
    const link = create("a", label, "nav-link text-start");
    link.href = route("guide", id);
    link.classList.toggle("active", active?.[0] === id);
    if (active?.[0] === id) link.setAttribute("aria-current", "page");
    link.addEventListener("click", event => navigate(link.href, event));
    listing.append(link);
    return { link, searchText: (id + " " + label).toLocaleLowerCase() };
  });
  search.addEventListener("input", () => {
    const query = search.value.trim().toLocaleLowerCase();
    let visible = 0;
    for (const item of items) {
      const matched = item.searchText.includes(query);
      item.link.hidden = !matched;
      item.link.classList.toggle("d-none", !matched);
      if (matched) visible += 1;
    }
    empty.classList.toggle("d-none", visible > 0);
  });
};
