"use strict";
/** Grouped user-facing utility workspace. Component addons remain isolated underneath. */
(() => {
  async function init() {
    const root = document.querySelector("[data-addon-group]");
    if (!root || root.dataset.ready === "1") return;
    root.dataset.ready = "1";

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const groupId = root.dataset.groupId;
    const toolsHost = root.querySelector("[data-group-tools]");
    const toolHost = root.querySelector("[data-group-tool-host]");
    const combinedHost = root.querySelector("[data-group-combined-host]");

    const node = (tag, text = "", classes = "") => {
      const el = document.createElement(tag);
      el.className = classes;
      el.textContent = text;
      return el;
    };
    const request = async (url, body) =>
      (await App.request(url, body === undefined ? {} : { method: "POST", body })).data;

    const response = await App.request("/api/addons");
    const group = (response.data || []).find(item => item.kind === "group" && item.id === groupId);
    if (!group) {
      App.toast(t("Tiện ích không khả dụng.", "Utility is unavailable."), true);
      return;
    }

    function addStyle(url) {
      if (!url || document.querySelector('link[data-group-style="' + CSS.escape(url) + '"]')) return;
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = url;
      link.dataset.groupStyle = url;
      document.head.append(link);
    }

    function openTool(member, button) {
      for (const item of toolsHost.querySelectorAll(".active")) item.classList.remove("active");
      button.classList.add("active");
      toolHost.replaceChildren();

      for (const style of member.styles || []) addStyle(style);

      const toolbar = node("div", "", "d-flex justify-content-end mb-3");
      const direct = node("a", t("Mở trang riêng", "Open standalone page"), "btn btn-sm btn-light");
      direct.href = "/addons/" + encodeURIComponent(member.id);
      toolbar.append(direct);

      const child = document.createElement("section");
      child.dataset.addonPage = member.id;
      child.dataset.lang = root.dataset.lang || "vi";
      child.dataset.addonRevision = member.revision || "";
      const mount = document.createElement("div");
      mount.dataset.addonMount = "";
      child.append(mount);
      toolHost.append(toolbar, child);

      const script = document.createElement("script");
      script.src =
        "/api/addons/" +
        encodeURIComponent(member.id) +
        "/ui.js?v=" +
        encodeURIComponent(member.revision || Date.now());
      script.async = true;
      script.addEventListener(
        "error",
        () => {
          mount.replaceChildren(
            node(
              "div",
              t(
                "Không thể nạp giao diện này tại trang hợp nhất. Hãy dùng nút Mở trang riêng.",
                "Unable to load this tool inline. Use Open standalone page."
              ),
              "alert alert-warning mb-0"
            )
          );
        },
        { once: true }
      );
      document.head.append(script);
    }

    for (const member of group.members || []) {
      const button = node("button", member.name, "btn btn-sm btn-light-primary flex-shrink-0");
      button.type = "button";
      button.addEventListener("click", () => openTool(member, button));
      toolsHost.append(button);
    }

    const has = id => (group.members || []).some(member => member.id === id);
    const valueRow = (label, value) => {
      const row = node("div", "", "d-flex justify-content-between gap-3 py-2 border-bottom");
      row.append(node("span", label, "text-muted"), node("span", value || "—", "fw-semibold text-break text-end"));
      return row;
    };
    const resultCard = (title, ok, rows) => {
      const col = node("div", "", "col-12 col-lg-6 col-xl-4");
      const card = node("div", "", "card border h-100");
      const body = node("div", "", "card-body p-5");
      const head = node("div", "", "d-flex align-items-center justify-content-between gap-2 mb-3");
      head.append(
        node("h3", title, "fs-6 fw-bold mb-0"),
        node(
          "span",
          ok ? t("OK", "OK") : t("Lỗi", "Error"),
          "badge " + (ok ? "badge-light-success" : "badge-light-danger")
        )
      );
      body.append(head);
      for (const [label, value] of rows) body.append(valueRow(label, value == null ? "" : String(value)));
      card.append(body);
      col.append(card);
      return col;
    };

    function normalizeTarget(raw) {
      const input = String(raw || "").trim();
      if (!input) throw new Error(t("Hãy nhập domain hoặc URL.", "Enter a domain or URL."));
      const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : "https://" + input);
      if (!["http:", "https:"].includes(url.protocol)) throw new Error(t("URL không hợp lệ.", "Invalid URL."));
      return { url: url.toString(), host: url.hostname };
    }

    function renderCombinedShell(title, description, placeholder, runner) {
      combinedHost.classList.remove("d-none");
      const card = node("section", "", "card border border-primary border-dashed");
      const body = node("div", "", "card-body p-5 p-lg-6");
      const heading = node("div", "", "mb-4");
      heading.append(node("h2", title, "fs-4 fw-bold mb-1"), node("p", description, "text-muted mb-0"));
      const form = document.createElement("form");
      form.className = "d-flex flex-column flex-md-row gap-3";
      const input = document.createElement("input");
      input.type = "text";
      input.className = "form-control form-control-sm flex-grow-1";
      input.placeholder = placeholder;
      input.autocomplete = "off";
      input.required = true;
      const submit = node("button", t("Kiểm tra tổng hợp", "Run full check"), "btn btn-sm btn-primary flex-shrink-0");
      submit.type = "submit";
      form.append(input, submit);
      const status = node("div", "", "mt-4");
      const results = node("div", "", "row g-4 mt-1");
      body.append(heading, form, status, results);
      card.append(body);
      combinedHost.replaceChildren(card);

      form.addEventListener("submit", async event => {
        event.preventDefault();
        submit.disabled = true;
        status.replaceChildren(
          node("div", t("Đang chạy nhiều kiểm tra cùng lúc…", "Running checks in parallel…"), "text-muted fs-7")
        );
        results.replaceChildren();
        try {
          await runner(input.value, results);
          status.replaceChildren(
            node("div", t("Đã hoàn tất kiểm tra tổng hợp.", "Full check completed."), "text-success fs-7 fw-semibold")
          );
        } catch (error) {
          status.replaceChildren(node("div", error.message || String(error), "text-danger fs-7"));
        } finally {
          submit.disabled = false;
        }
      });
    }

    if (root.dataset.groupCombined === "domain-scan") {
      renderCombinedShell(
        t("Kiểm tra Domain / Website một lần", "One-shot Domain / Website check"),
        t(
          "Nhập domain hoặc URL. Hệ thống sẽ chạy DNS/WHOIS, SSL, IP, HTTP, redirect và TCP/port cùng lúc.",
          "Enter a domain or URL to run DNS/WHOIS, SSL, IP, HTTP, redirects and TCP/port checks together."
        ),
        "example.com",
        async (raw, results) => {
          const target = normalizeTarget(raw);
          const tasks = {};
          const put = (key, promise) => {
            tasks[key] = promise.then(data => ({ ok: true, data })).catch(error => ({ ok: false, error }));
          };

          if (has("domain-dns")) put("dns", request("/api/addons/internet-tools/domain-dns", { domain: target.host }));
          if (has("ssl-checker"))
            put("ssl", request("/api/addons/internet-tools/ssl-checker", { host: target.host, port: 443 }));
          if (has("ping-tcp"))
            put("tcp", request("/api/addons/internet-tools/ping-tcp", { host: target.host, port: 443 }));
          if (has("http-status")) put("http", request("/api/addons/internet-tools/http-status", { urls: target.url }));
          if (has("http-headers"))
            put("headers", request("/api/addons/internet-tools/http-headers", { url: target.url }));
          if (has("redirect-tester"))
            put("redirects", request("/api/addons/internet-tools/redirect-tester", { url: target.url }));
          if (has("port-checker"))
            put("ports", request("/api/addons/internet-tools/port-checker", { host: target.host, ports: "80,443" }));

          await Promise.all(Object.values(tasks));
          const resolved = Object.fromEntries(
            await Promise.all(Object.entries(tasks).map(async ([key, promise]) => [key, await promise]))
          );
          const dns = resolved.dns;
          let ip = null;
          const address = dns?.ok ? dns.data?.records?.A?.[0] || dns.data?.records?.AAAA?.[0] : null;
          if (address && has("ip-lookup")) {
            try {
              ip = { ok: true, data: await request("/api/addons/internet-tools/ip-lookup", { ip: address }) };
            } catch (error) {
              ip = { ok: false, error };
            }
          }

          if (dns)
            results.append(
              resultCard(
                "WHOIS / DNS",
                dns.ok,
                dns.ok
                  ? [
                      ["Domain", dns.data.domain],
                      ["A", (dns.data.records?.A || []).join(", ")],
                      ["NS", (dns.data.records?.NS || []).join(", ")],
                      [t("Registrar", "Registrar"), dns.data.rdap?.registrarHandle || dns.data.rdap?.port43]
                    ]
                  : [[t("Lỗi", "Error"), dns.error?.message]]
              )
            );
          if (resolved.ssl)
            results.append(
              resultCard(
                "SSL / TLS",
                resolved.ssl.ok,
                resolved.ssl.ok
                  ? [
                      ["TLS", resolved.ssl.data.protocol],
                      [
                        t("Trạng thái", "Status"),
                        resolved.ssl.data.authorized ? t("Hợp lệ", "Valid") : resolved.ssl.data.authorizationError
                      ],
                      [t("Hết hạn", "Expires"), resolved.ssl.data.certificate?.validTo],
                      ["IP", resolved.ssl.data.resolvedAddress]
                    ]
                  : [[t("Lỗi", "Error"), resolved.ssl.error?.message]]
              )
            );
          if (ip)
            results.append(
              resultCard(
                "IP Lookup",
                ip.ok,
                ip.ok
                  ? [
                      ["IP", ip.data.ip],
                      ["ISP", ip.data.network?.isp],
                      [t("Quốc gia", "Country"), ip.data.location?.country],
                      [t("Thành phố", "City"), ip.data.location?.city]
                    ]
                  : [[t("Lỗi", "Error"), ip.error?.message]]
              )
            );
          if (resolved.http) {
            const first = resolved.http.ok ? resolved.http.data?.[0] : null;
            results.append(
              resultCard(
                "HTTP",
                resolved.http.ok && !!first,
                first
                  ? [
                      ["HTTP", first.statusCode + " " + (first.statusMessage || "")],
                      [t("URL cuối", "Final URL"), first.finalUrl],
                      [t("Thời gian", "Time"), first.durationMs + " ms"]
                    ]
                  : [[t("Lỗi", "Error"), resolved.http.error?.message || first?.error]]
              )
            );
          }
          if (resolved.redirects)
            results.append(
              resultCard(
                t("Chuyển hướng", "Redirects"),
                resolved.redirects.ok,
                resolved.redirects.ok
                  ? [
                      [t("Số bước", "Hops"), (resolved.redirects.data.redirects || []).length],
                      [t("URL cuối", "Final URL"), resolved.redirects.data.finalUrl],
                      ["HTTP", resolved.redirects.data.statusCode]
                    ]
                  : [[t("Lỗi", "Error"), resolved.redirects.error?.message]]
              )
            );
          if (resolved.tcp)
            results.append(
              resultCard(
                "TCP 443",
                resolved.tcp.ok && resolved.tcp.data.open,
                resolved.tcp.ok
                  ? [
                      [t("Trạng thái", "Status"), resolved.tcp.data.open ? t("Mở", "Open") : t("Đóng", "Closed")],
                      ["IP", resolved.tcp.data.resolvedAddress],
                      ["TCP", resolved.tcp.data.tcpMs + " ms"]
                    ]
                  : [[t("Lỗi", "Error"), resolved.tcp.error?.message]]
              )
            );
          if (resolved.ports)
            results.append(
              resultCard(
                t("Cổng 80 / 443", "Ports 80 / 443"),
                resolved.ports.ok,
                resolved.ports.ok
                  ? (resolved.ports.data || []).map(item => [
                      String(item.port),
                      item.open ? t("Mở", "Open") + " · " + item.tcpMs + " ms" : t("Đóng", "Closed")
                    ])
                  : [[t("Lỗi", "Error"), resolved.ports.error?.message]]
              )
            );
        }
      );
    } else if (root.dataset.groupCombined === "website-scan") {
      renderCombinedShell(
        t("Kiểm tra Website tổng hợp", "Full website inspection"),
        t(
          "Kiểm tra Meta/OG, robots/sitemap, công nghệ và chuẩn bị screenshot chỉ với một URL.",
          "Inspect Meta/OG, robots/sitemap, technologies and prepare a screenshot from one URL."
        ),
        "https://example.com",
        async (raw, results) => {
          const target = normalizeTarget(raw);
          const definitions = [
            ["meta-checker", "Meta / Open Graph", "/api/addons/meta-checker/check"],
            ["robots-sitemap", "Robots / Sitemap", "/api/addons/robots-sitemap/check"],
            ["technology-detector", t("Công nghệ", "Technologies"), "/api/addons/technology-detector/check"],
            ["website-screenshot", "Screenshot", "/api/addons/website-screenshot/prepare"]
          ].filter(([id]) => has(id));
          const settled = await Promise.all(
            definitions.map(async ([id, title, url]) => {
              try {
                return { id, title, ok: true, data: await request(url, { url: target.url }) };
              } catch (error) {
                return { id, title, ok: false, error };
              }
            })
          );
          for (const item of settled) {
            let rows;
            if (!item.ok) rows = [[t("Lỗi", "Error"), item.error?.message]];
            else if (item.id === "meta-checker")
              rows = [
                ["Title", item.data.title],
                ["Description", item.data.description],
                ["Canonical", item.data.canonical],
                ["Open Graph", Object.keys(item.data.openGraph || {}).length]
              ];
            else if (item.id === "robots-sitemap")
              rows = [
                ["robots.txt", item.data.robots?.statusCode || item.data.robotsStatus],
                ["Sitemap", (item.data.sitemaps || item.data.declaredSitemaps || []).length],
                [t("URL cuối", "Final URL"), item.data.finalUrl || target.url]
              ];
            else if (item.id === "technology-detector")
              rows = [
                [t("Tín hiệu", "Signals"), (item.data.technologies || item.data.matches || []).length],
                [t("URL cuối", "Final URL"), item.data.finalUrl || target.url]
              ];
            else
              rows = [
                ["HTTP", item.data.statusCode],
                [t("URL cuối", "Final URL"), item.data.finalUrl],
                ["Preview", item.data.provider]
              ];
            results.append(resultCard(item.title, item.ok, rows));
          }
        }
      );
    }

    const firstButton = toolsHost.querySelector("button");
    if (firstButton) firstButton.click();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
