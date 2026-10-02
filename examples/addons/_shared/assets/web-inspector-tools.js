/** Shared Metronic UI for Internet utilities Part 8. */
(() => {
  const TOOLS = {
    "meta-checker": {
      title: ["Meta Tag / Open Graph Checker", "Meta Tag / Open Graph Checker"],
      description: [
        "Kiểm tra title, description, canonical, favicon, Open Graph, Twitter Card và SEO headers.",
        "Inspect title, description, canonical, favicon, Open Graph, Twitter Card and SEO headers."
      ]
    },
    "robots-sitemap": {
      title: ["Robots.txt & Sitemap Checker", "Robots.txt & Sitemap Checker"],
      description: [
        "Đọc robots.txt, nhóm crawler, sitemap khai báo và tóm tắt sitemap đầu tiên.",
        "Read robots.txt, crawler groups, declared sitemaps and summarize the first sitemap."
      ]
    },
    "technology-detector": {
      title: ["Website Technology Detector", "Website Technology Detector"],
      description: [
        "Phát hiện dấu hiệu công nghệ từ HTML và HTTP headers; kết quả chỉ mang tính nhận diện.",
        "Detect technology signals from HTML and HTTP headers; results are indicative, not definitive."
      ]
    },
    "user-agent-parser": {
      title: ["User-Agent Parser", "User-Agent Parser"],
      description: [
        "Phân tích browser, hệ điều hành, thiết bị và engine hoàn toàn trên trình duyệt.",
        "Parse browser, operating system, device and engine entirely in your browser."
      ]
    }
  };

  function init(root, tool) {
    if (!root || root.dataset.webInspectorReady) return;
    const definition = TOOLS[tool];
    if (!definition) return;
    root.dataset.webInspectorReady = "1";

    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;
    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const tr = pair => (vi ? pair[0] : pair[1]);
    const node = (tag, value = "", classes = "") => {
      const element = document.createElement(tag);
      element.className = classes;
      element.textContent = value;
      return element;
    };
    const keyValue = (label, value) => {
      const row = node("div", "", "d-flex flex-wrap justify-content-between gap-2 py-2 border-bottom");
      row.append(
        node("span", label, "text-muted"),
        node("span", value == null || value === "" ? "—" : String(value), "fw-semibold text-break")
      );
      return row;
    };
    const panel = (title, content) => {
      const card = node("section", "", "card border h-100");
      const body = node("div", "", "card-body");
      body.append(node("h3", title, "fs-5 fw-bold mb-4"), content);
      card.append(body);
      return card;
    };
    const copyJson = async value => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(value, null, 2));
        App.toast(t("Đã sao chép JSON.", "JSON copied."));
      } catch {
        App.toast(t("Không thể sao chép.", "Unable to copy."), true);
      }
    };

    const card = node("section", "", "card border");
    const header = node("div", "", "card-header");
    const title = node("div", "", "card-title flex-column align-items-start gap-1");
    title.append(
      node("h2", tr(definition.title), "fw-bold mb-0"),
      node("span", tr(definition.description), "text-muted fs-7")
    );
    header.append(title);
    const body = node("div", "", "card-body");
    const results = node("div", "", "mt-6 d-none");
    card.append(header, body);
    mount.replaceChildren(card);

    if (tool === "user-agent-parser") setupUserAgent();
    else setupRemote();

    function setupRemote() {
      const form = document.createElement("form");
      const label = node("label", "URL", "form-label fw-semibold");
      const input = document.createElement("input");
      input.type = "url";
      input.required = true;
      input.maxLength = 3000;
      input.autocomplete = "off";
      input.placeholder = "https://example.com";
      input.className = "form-control form-control-sm";

      const actions = node("div", "", "d-flex justify-content-end mt-5");
      const submit = node(
        "button",
        tool === "meta-checker"
          ? t("Kiểm tra Meta", "Check metadata")
          : tool === "robots-sitemap"
            ? t("Kiểm tra Robots/Sitemap", "Check robots/sitemap")
            : t("Phát hiện công nghệ", "Detect technologies"),
        "btn btn-sm btn-primary"
      );
      submit.type = "submit";
      actions.append(submit);
      form.append(label, input, actions);
      body.append(form, results);

      form.addEventListener("submit", async event => {
        event.preventDefault();
        submit.disabled = true;
        try {
          const base = root.dataset.apiBase
            ? root.dataset.apiBase.replace(/\/$/, "") + "/" + encodeURIComponent(tool)
            : "/api/addons/internet-tools/" + encodeURIComponent(tool);
          const response = await App.request(base + "/check", {
            method: "POST",
            body: { url: input.value.trim() }
          });
          renderRemote(response.data);
          App.toast(t("Đã kiểm tra xong.", "Check completed."));
        } catch (error) {
          App.toast(error.message || t("Không thể kiểm tra.", "Unable to run the check."), true);
        } finally {
          submit.disabled = false;
        }
      });
    }

    function resultToolbar(data) {
      const toolbar = node("div", "", "d-flex justify-content-end mb-4");
      const menu = App.actionMenu([{ label: t("Sao chép JSON", "Copy JSON"), action: () => copyJson(data) }], {
        label: t("Thao tác", "Actions")
      });
      toolbar.append(menu);
      return toolbar;
    }

    function renderRemote(data) {
      results.replaceChildren(resultToolbar(data));
      results.classList.remove("d-none");
      if (tool === "meta-checker") renderMeta(data);
      else if (tool === "robots-sitemap") renderRobots(data);
      else renderTechnology(data);
    }

    function renderMeta(data) {
      const grid = node("div", "", "row g-4");
      const basics = node("div");
      basics.append(
        keyValue("HTTP", data.statusCode),
        keyValue("URL", data.url),
        keyValue(t("IP đích", "Destination IP"), data.resolvedAddress),
        keyValue(t("Thời gian", "Duration"), data.durationMs + " ms"),
        keyValue("Title", data.title),
        keyValue("Description", data.description),
        keyValue("Canonical", data.canonical),
        keyValue("Favicon", data.favicon),
        keyValue(t("Ngôn ngữ", "Language"), data.language),
        keyValue("Charset", data.charset),
        keyValue("Robots", data.robots),
        keyValue("Viewport", data.viewport),
        keyValue("Generator", data.generator)
      );
      const basicsCol = node("div", "", "col-12 col-xl-6");
      basicsCol.append(panel(t("Thông tin trang", "Page information"), basics));

      const og = node("div");
      for (const [label, value] of Object.entries(data.openGraph || {})) og.append(keyValue("og:" + label, value));
      const twitter = node("div", "", "mt-5");
      twitter.append(node("h4", "Twitter Card", "fs-6 fw-bold mb-2"));
      for (const [label, value] of Object.entries(data.twitter || {})) twitter.append(keyValue(label, value));
      const socialCol = node("div", "", "col-12 col-xl-6");
      const social = node("div");
      social.append(og, twitter);
      socialCol.append(panel("Open Graph / Twitter", social));
      grid.append(basicsCol, socialCol);
      results.append(grid);

      const headers = node("div", "", "mt-4");
      for (const [label, value] of Object.entries(data.headers || {})) headers.append(keyValue(label, value));
      results.append(panel(t("SEO / Security headers", "SEO / Security headers"), headers));

      const imageUrl = data.openGraph?.image || data.twitter?.image;
      if (imageUrl) {
        const preview = node("div", "", "mt-4");
        const image = document.createElement("img");
        image.src = imageUrl;
        image.alt = "";
        image.loading = "lazy";
        image.referrerPolicy = "no-referrer";
        image.className = "img-fluid rounded border mb-3";
        image.style.maxHeight = "320px";
        preview.append(
          image,
          node("div", data.openGraph?.title || data.title || "", "fw-bold fs-5"),
          node("div", data.openGraph?.description || data.description || "", "text-muted mt-1")
        );
        results.append(panel(t("Xem trước chia sẻ", "Share preview"), preview));
      }
    }

    function renderRobots(data) {
      const summary = node("div");
      summary.append(
        keyValue(t("Website", "Website"), data.origin),
        keyValue("robots.txt", data.robots?.url),
        keyValue("HTTP robots.txt", data.robots?.statusCode),
        keyValue(t("Số nhóm crawler", "Crawler groups"), data.robots?.groups?.length || 0),
        keyValue(t("Sitemap khai báo", "Declared sitemaps"), data.robots?.sitemaps?.length || 0),
        keyValue(t("Sitemap kiểm tra", "Checked sitemap"), data.sitemap?.url),
        keyValue(t("Loại sitemap", "Sitemap type"), data.sitemap?.kind),
        keyValue(t("URL trong sitemap", "URLs in sitemap"), data.sitemap?.urlCount ?? 0),
        keyValue(t("Sitemap con", "Child sitemaps"), data.sitemap?.sitemapCount ?? 0)
      );
      results.append(panel(t("Tóm tắt", "Summary"), summary));

      const sitemapList = node("div", "", "mt-4 d-flex flex-column gap-2");
      for (const value of data.robots?.sitemaps || [])
        sitemapList.append(node("div", value, "font-monospace fs-7 text-break"));
      if (!sitemapList.children.length) sitemapList.append(node("div", "—", "text-muted"));
      results.append(panel("Sitemaps", sitemapList));

      const groups = node("div", "", "mt-4 row g-3");
      for (const group of data.robots?.groups || []) {
        const col = node("div", "", "col-12 col-lg-6");
        const content = node("div");
        content.append(keyValue("User-agent", (group.agents || []).join(", ")));
        for (const rule of group.rules || []) content.append(keyValue(rule.directive, rule.value || "—"));
        col.append(panel(t("Nhóm crawler", "Crawler group"), content));
        groups.append(col);
      }
      if (groups.children.length) results.append(groups);

      if (data.sitemap?.locations?.length) {
        const locations = node("div", "", "mt-4 d-flex flex-column gap-2");
        for (const value of data.sitemap.locations)
          locations.append(node("div", value, "font-monospace fs-7 text-break"));
        results.append(panel(t("URL mẫu từ sitemap", "Sample sitemap URLs"), locations));
      }

      const details = document.createElement("details");
      details.className = "mt-4";
      const summaryNode = node("summary", t("Xem robots.txt gốc", "View raw robots.txt"), "fw-semibold cursor-pointer");
      const pre = node("pre", data.robots?.text || "", "bg-light rounded p-4 mt-3 fs-8 text-wrap");
      details.append(summaryNode, pre);
      results.append(details);
    }

    function renderTechnology(data) {
      const summary = node("div");
      summary.append(
        keyValue("URL", data.url),
        keyValue("HTTP", data.statusCode),
        keyValue(t("IP đích", "Destination IP"), data.resolvedAddress),
        keyValue(t("Thời gian", "Duration"), data.durationMs + " ms"),
        keyValue("Server", data.headers?.server),
        keyValue("X-Powered-By", data.headers?.xPoweredBy),
        keyValue("Via", data.headers?.via)
      );
      results.append(panel(t("Tóm tắt", "Summary"), summary));

      const warning = node(
        "div",
        t(
          "Kết quả dựa trên dấu hiệu công khai trong HTML/headers và có thể không đầy đủ hoặc có sai số.",
          "Results are based on public HTML/header signals and may be incomplete or contain false positives."
        ),
        "alert alert-warning mt-4 mb-4"
      );
      results.append(warning);

      const rows = node("div", "", "row g-3");
      for (const item of data.technologies || []) {
        const col = node("div", "", "col-12 col-md-6 col-xl-4");
        const tech = node("div", "", "card border h-100");
        const techBody = node("div", "", "card-body");
        const top = node("div", "", "d-flex justify-content-between gap-2 mb-2");
        const confidence =
          item.confidence === "high"
            ? ["High", "badge-light-success"]
            : item.confidence === "low"
              ? ["Low", "badge-light"]
              : ["Medium", "badge-light-warning"];
        top.append(node("h3", item.name, "fs-5 fw-bold mb-0"), node("span", confidence[0], "badge " + confidence[1]));
        techBody.append(
          top,
          node("div", item.category, "text-primary fs-7 mb-2"),
          node("div", item.evidence, "text-muted fs-8 text-break")
        );
        tech.append(techBody);
        col.append(tech);
        rows.append(col);
      }
      if (!rows.children.length)
        rows.append(
          node(
            "div",
            t("Chưa phát hiện dấu hiệu công nghệ rõ ràng.", "No clear technology signals detected."),
            "col-12 text-muted"
          )
        );
      results.append(rows);
    }

    function setupUserAgent() {
      const textarea = document.createElement("textarea");
      textarea.className = "form-control font-monospace";
      textarea.rows = 5;
      textarea.maxLength = 4000;
      textarea.value = navigator.userAgent || "";
      textarea.placeholder = "Mozilla/5.0 ...";

      const actions = node("div", "", "d-flex flex-wrap justify-content-end gap-2 mt-4");
      const parse = node("button", t("Phân tích", "Parse"), "btn btn-sm btn-primary");
      parse.type = "button";
      const secondary = App.actionMenu(
        [
          {
            label: t("Dùng User-Agent hiện tại", "Use current User-Agent"),
            action: () => {
              textarea.value = navigator.userAgent || "";
              parseNow();
            }
          },
          {
            label: t("Sao chép kết quả JSON", "Copy result JSON"),
            action: () => currentResult && copyJson(currentResult)
          }
        ],
        { label: t("Thao tác", "Actions") }
      );
      actions.append(parse, secondary);
      body.append(textarea, actions, results);
      let currentResult = null;

      function browserInfo(ua) {
        const rules = [
          ["Edge", /(?:Edg|EdgA|EdgiOS)\/([\d.]+)/],
          ["Opera", /(?:OPR|Opera)\/([\d.]+)/],
          ["Samsung Internet", /SamsungBrowser\/([\d.]+)/],
          ["Firefox", /(?:Firefox|FxiOS)\/([\d.]+)/],
          ["Chrome", /(?:Chrome|CriOS)\/([\d.]+)/],
          ["Safari", /Version\/([\d.]+).*Safari/]
        ];
        if (/; wv\)|Version\/4\.0.*Chrome/i.test(ua)) {
          const match = ua.match(/Chrome\/([\d.]+)/i);
          return { name: "Android WebView", version: match?.[1] || "" };
        }
        for (const [name, regex] of rules) {
          const match = ua.match(regex);
          if (match) return { name, version: match[1] || "" };
        }
        return { name: t("Không xác định", "Unknown"), version: "" };
      }

      function osInfo(ua) {
        const windows = ua.match(/Windows NT ([\d.]+)/i);
        if (windows) {
          const names = {
            "10.0": "Windows 10/11",
            6.3: "Windows 8.1",
            6.2: "Windows 8",
            6.1: "Windows 7"
          };
          return { name: names[windows[1]] || "Windows", version: windows[1] };
        }
        const android = ua.match(/Android\s+([\d.]+)/i);
        if (android) return { name: "Android", version: android[1] };
        const ios = ua.match(/(?:iPhone OS|CPU OS)\s+([\d_]+)/i);
        if (ios) return { name: /iPad/i.test(ua) ? "iPadOS" : "iOS", version: ios[1].replace(/_/g, ".") };
        const mac = ua.match(/Mac OS X\s+([\d_]+)/i);
        if (mac) return { name: "macOS", version: mac[1].replace(/_/g, ".") };
        const chromeOs = ua.match(/CrOS\s+[^\s]+\s+([\d.]+)/i);
        if (chromeOs) return { name: "ChromeOS", version: chromeOs[1] };
        if (/Linux/i.test(ua)) return { name: "Linux", version: "" };
        return { name: t("Không xác định", "Unknown"), version: "" };
      }

      function parseUa(ua) {
        const browser = browserInfo(ua);
        const os = osInfo(ua);
        const device =
          /iPad|Tablet|PlayBook/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))
            ? "Tablet"
            : /Mobile|iPhone|iPod|Android/i.test(ua)
              ? "Mobile"
              : "Desktop";
        const engine = /Firefox|FxiOS/i.test(ua)
          ? "Gecko"
          : /AppleWebKit/i.test(ua) && !/(Chrome|CriOS|Edg|OPR|SamsungBrowser)/i.test(ua)
            ? "WebKit"
            : /(Chrome|CriOS|Edg|OPR|SamsungBrowser)/i.test(ua)
              ? "Blink"
              : t("Không xác định", "Unknown");
        const architecture = /(?:arm64|aarch64)/i.test(ua)
          ? "ARM64"
          : /(?:x86_64|Win64|x64|amd64)/i.test(ua)
            ? "x64"
            : /(?:i[3-6]86|x86)/i.test(ua)
              ? "x86"
              : "";
        return {
          browser,
          os,
          device,
          engine,
          architecture,
          mobile: device !== "Desktop",
          userAgent: ua
        };
      }

      function parseNow() {
        const ua = textarea.value.trim();
        if (!ua) return App.toast(t("Hãy nhập User-Agent.", "Enter a User-Agent."), true);
        currentResult = parseUa(ua);
        results.replaceChildren();
        results.classList.remove("d-none");
        const grid = node("div", "", "row g-4");
        for (const [heading, values] of [
          [t("Trình duyệt", "Browser"), currentResult.browser],
          [t("Hệ điều hành", "Operating system"), currentResult.os],
          [
            t("Thiết bị", "Device"),
            {
              type: currentResult.device,
              engine: currentResult.engine,
              architecture: currentResult.architecture,
              mobile: currentResult.mobile ? t("Có", "Yes") : t("Không", "No")
            }
          ]
        ]) {
          const content = node("div");
          for (const [key, value] of Object.entries(values)) content.append(keyValue(key, value));
          const col = node("div", "", "col-12 col-lg-4");
          col.append(panel(heading, content));
          grid.append(col);
        }
        results.append(grid);
        App.toast(t("Đã phân tích User-Agent.", "User-Agent parsed."));
      }

      parse.addEventListener("click", parseNow);
      parseNow();
    }
  }

  window.WebInspectorTools = { init };
})();
