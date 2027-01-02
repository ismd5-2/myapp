/** Real Website Inspector composite utility. */
(() => {
  const root = document.querySelector('[data-addon-page="website-inspector"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";

  window.WebsiteInspectorSummary = {
    init(child) {
      const mount = child.querySelector("[data-addon-mount]");
      const vi = child.dataset.lang === "vi";
      const t = (vn, en) => (vi ? vn : en);
      const card = document.createElement("div");
      card.className = "card border";
      card.innerHTML =
        '<div class="card-body"><h2 class="fs-4 mb-2">' +
        t("Kiểm tra Website tổng hợp", "Full website inspection") +
        '</h2><p class="text-muted fs-7">' +
        t(
          "Nhập một URL để kiểm tra Meta/OG, robots/sitemap, công nghệ và screenshot cùng lúc.",
          "Enter one URL to inspect Meta/OG, robots/sitemap, technologies and screenshot together."
        ) +
        '</p><form class="d-flex flex-column flex-md-row gap-3"><input type="url" class="form-control form-control-sm" required placeholder="https://example.com"><button class="btn btn-sm btn-primary flex-shrink-0">' +
        t("Kiểm tra", "Inspect") +
        '</button></form><div class="row g-3 mt-2" data-results></div></div>';
      mount.replaceChildren(card);
      const form = card.querySelector("form"),
        input = card.querySelector("input"),
        results = card.querySelector("[data-results]");
      input.setAttribute("aria-label", "URL");
      results.setAttribute("aria-live", "polite");
      const add = (title, value, ok = true) => {
        const col = document.createElement("div");
        col.className = "col-12 col-lg-6";
        const box = document.createElement("div");
        box.className = "border rounded p-4 h-100";
        const h = document.createElement("div");
        h.className = "fw-bold mb-2";
        h.textContent = title;
        const pre = document.createElement("pre");
        pre.className = "fs-8 mb-0 text-break " + (ok ? "" : "text-danger");
        pre.style.whiteSpace = "pre-wrap";
        pre.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
        box.append(h, pre);
        col.append(box);
        results.append(col);
      };
      form.addEventListener("submit", async event => {
        event.preventDefault();
        results.replaceChildren();
        const url = input.value.trim();
        const jobs = [
          ["Meta / Open Graph", "meta-checker", "/check"],
          ["Robots / Sitemap", "robots-sitemap", "/check"],
          [t("Công nghệ", "Technology"), "technology-detector", "/check"],
          ["Screenshot", "website-screenshot", "/prepare"]
        ];
        const rows = await Promise.all(
          jobs.map(async ([title, id, path]) => {
            try {
              return [
                title,
                (await App.request("/api/addons/website-inspector/" + id + path, { method: "POST", body: { url } }))
                  .data,
                true
              ];
            } catch (error) {
              return [title, error.message || String(error), false];
            }
          })
        );
        for (const row of rows) add(...row);
      });
    }
  };

  const start = () =>
    window.CompositeUtility?.init?.(root, {
      id: "website-inspector",
      tools: [
        { id: "summary", name: ["Tổng hợp", "Overview"], global: "WebsiteInspectorSummary" },
        {
          id: "meta-checker",
          name: ["Meta / OG", "Meta / OG"],
          assets: ["assets/web-inspector-tools.js"],
          global: "WebInspectorTools",
          args: ["meta-checker"],
          apiBase: "/api/addons/website-inspector"
        },
        {
          id: "robots-sitemap",
          name: ["Robots / Sitemap", "Robots / Sitemap"],
          assets: ["assets/web-inspector-tools.js"],
          global: "WebInspectorTools",
          args: ["robots-sitemap"],
          apiBase: "/api/addons/website-inspector"
        },
        {
          id: "technology-detector",
          name: ["Công nghệ", "Technology"],
          assets: ["assets/web-inspector-tools.js"],
          global: "WebInspectorTools",
          args: ["technology-detector"],
          apiBase: "/api/addons/website-inspector"
        },
        {
          id: "website-screenshot",
          name: ["Screenshot", "Screenshot"],
          assets: ["assets/part9-tools.js"],
          global: "Part9Tools",
          args: ["website-screenshot"],
          apiBase: "/api/addons/website-inspector/website-screenshot"
        },
        {
          id: "source-viewer",
          name: ["Source", "Source"],
          assets: ["assets/part9-tools.js"],
          global: "Part9Tools",
          args: ["source-viewer"],
          apiBase: "/api/addons/website-inspector/source-viewer"
        }
      ]
    });
  if (window.CompositeUtility?.layout === 2) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/website-inspector/assets/assets/composite-ui.js?v=2";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
