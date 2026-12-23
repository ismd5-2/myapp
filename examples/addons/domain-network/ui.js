/** Real Domain, DNS & Network utility. */
(() => {
  const root = document.querySelector('[data-addon-page="domain-network"]');
  if (!root || root.dataset.loaderReady) return;
  root.dataset.loaderReady = "1";

  window.DomainNetworkSummary = {
    async init(child) {
      const mount = child.querySelector("[data-addon-mount]");
      const vi = child.dataset.lang === "vi";
      const t = (vn, en) => (vi ? vn : en);
      const card = document.createElement("div");
      card.className = "card border";
      card.innerHTML =
        '<div class="card-body"><h2 class="fs-4 mb-2">' +
        t("Kiểm tra tổng hợp", "Full check") +
        '</h2><p class="text-muted fs-7">' +
        t(
          "Nhập domain hoặc URL một lần để chạy DNS, SSL, IP, HTTP, redirect và port.",
          "Enter one domain or URL to run DNS, SSL, IP, HTTP, redirects and ports."
        ) +
        '</p><form class="d-flex flex-column flex-md-row gap-3"><input class="form-control form-control-sm" required placeholder="example.com"><button class="btn btn-sm btn-primary flex-shrink-0">' +
        t("Kiểm tra", "Check") +
        '</button></form><div class="row g-3 mt-2" data-results></div></div>';
      mount.replaceChildren(card);
      const form = card.querySelector("form");
      const input = card.querySelector("input");
      const results = card.querySelector("[data-results]");
      input.setAttribute("aria-label", t("Tên miền hoặc URL", "Domain or URL"));
      results.setAttribute("aria-live", "polite");
      const call = async (id, body) =>
        (await App.request("/api/addons/domain-network/" + id, { method: "POST", body })).data;
      const result = (title, value, ok = true) => {
        const col = document.createElement("div");
        col.className = "col-12 col-md-6 col-xl-4";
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
        let url;
        try {
          url = new URL(
            /^[a-z][a-z0-9+.-]*:\/\//i.test(input.value.trim()) ? input.value.trim() : "https://" + input.value.trim()
          );
        } catch {
          return App.toast(t("Domain/URL không hợp lệ.", "Invalid domain/URL."), true);
        }
        const host = url.hostname;
        const jobs = [
          ["DNS / WHOIS", "domain-dns", { domain: host }],
          ["SSL / TLS", "ssl-checker", { host, port: 443 }],
          ["TCP 443", "ping-tcp", { host, port: 443 }],
          ["HTTP", "http-status", { urls: url.toString() }],
          ["Headers", "http-headers", { url: url.toString() }],
          ["Redirect", "redirect-tester", { url: url.toString() }],
          ["Ports 80/443", "port-checker", { host, ports: "80,443" }]
        ];
        const values = await Promise.all(
          jobs.map(async ([title, id, body]) => {
            try {
              return [title, await call(id, body), true];
            } catch (error) {
              return [title, error.message || String(error), false];
            }
          })
        );
        for (const row of values) result(...row);
        const dns = values[0]?.[1];
        const ip = dns?.records?.A?.[0] || dns?.records?.AAAA?.[0];
        if (ip) {
          try {
            result("IP Lookup", await call("ip-lookup", { ip }), true);
          } catch (error) {
            result("IP Lookup", error.message || String(error), false);
          }
        }
      });
    }
  };

  const start = () =>
    window.CompositeUtility?.init?.(root, {
      id: "domain-network",
      tools: [
        { id: "summary", name: ["Tổng hợp", "Overview"], global: "DomainNetworkSummary" },
        ...[
          "domain-dns",
          "ssl-checker",
          "ip-lookup",
          "ping-tcp",
          "http-status",
          "http-headers",
          "port-checker",
          "redirect-tester"
        ].map(id => ({
          id,
          name: {
            "domain-dns": ["Tên miền & DNS", "Domain & DNS"],
            "ssl-checker": ["Chứng chỉ SSL", "SSL certificate"],
            "ip-lookup": ["Tra cứu IP", "IP lookup"],
            "ping-tcp": ["Ping TCP", "Ping TCP"],
            "http-status": ["Trạng thái HTTP", "HTTP status"],
            "http-headers": ["HTTP Headers", "HTTP Headers"],
            "port-checker": ["Kiểm tra cổng", "Port check"],
            "redirect-tester": ["Chuyển hướng", "Redirects"]
          }[id],
          assets: ["components/domain-dns/assets/internet-tools.js"],
          global: "InternetTools",
          args: [id],
          apiBase: "/api/addons/domain-network"
        })),
        {
          id: "subnet-calculator",
          name: ["Subnet", "Subnet"],
          assets: ["components/subnet-calculator/assets/part9-tools.js"],
          global: "Part9Tools",
          args: ["subnet-calculator"]
        }
      ]
    });
  if (window.CompositeUtility?.layout === 2) return start();
  const script = document.createElement("script");
  script.src = "/api/addons/domain-network/assets/assets/composite-ui.js?v=2";
  script.defer = true;
  script.addEventListener("load", start, { once: true });
  document.head.append(script);
})();
