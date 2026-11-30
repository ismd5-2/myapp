/** Shared Metronic UI for Internet utility addons. */
(() => {
  const DEFINITIONS = {
    "domain-dns": {
      title: ["Domain & DNS", "Domain & DNS"],
      description: [
        "WHOIS/RDAP, A/AAAA/CNAME/MX/TXT/NS/SOA và trạng thái DNSSEC.",
        "WHOIS/RDAP, A/AAAA/CNAME/MX/TXT/NS/SOA records and DNSSEC status."
      ],
      fields: [{ key: "domain", label: ["Tên miền", "Domain"], type: "text", placeholder: "example.com" }],
      submit: ["Kiểm tra domain", "Check domain"]
    },
    "ssl-checker": {
      title: ["SSL Checker", "SSL Checker"],
      description: [
        "Kiểm tra chứng chỉ TLS, thời hạn, CA, SAN, protocol và cipher.",
        "Inspect TLS certificate, expiry, CA, SAN, protocol and cipher."
      ],
      fields: [
        { key: "host", label: ["Tên miền", "Hostname"], type: "text", placeholder: "example.com" },
        { key: "port", label: ["Cổng", "Port"], type: "number", value: "443", min: "1", max: "65535" }
      ],
      submit: ["Kiểm tra SSL", "Check SSL"]
    },
    "ip-lookup": {
      title: ["IP Lookup", "IP Lookup"],
      description: [
        "Tra IPv4/IPv6, reverse DNS, ASN/ISP và vị trí gần đúng của IP công khai.",
        "Inspect IPv4/IPv6, reverse DNS, ASN/ISP and approximate location for a public IP."
      ],
      fields: [
        {
          key: "ip",
          label: ["Địa chỉ IP", "IP address"],
          type: "text",
          placeholder: ["Để trống để dùng IP hiện tại", "Leave blank to use your current IP"],
          optional: true
        }
      ],
      submit: ["Tra cứu IP", "Lookup IP"]
    },
    "ping-tcp": {
      title: ["Ping / TCP Check", "Ping / TCP Check"],
      description: [
        "Đo thời gian DNS và thử kết nối TCP tới một cổng trên host công khai.",
        "Measure DNS time and test a TCP connection to a port on a public host."
      ],
      fields: [
        { key: "host", label: ["Domain / IP", "Domain / IP"], type: "text", placeholder: "example.com" },
        { key: "port", label: ["Cổng", "Port"], type: "number", value: "443", min: "1", max: "65535" }
      ],
      submit: ["Kiểm tra kết nối", "Check connection"]
    },
    "http-status": {
      title: ["HTTP Status Checker", "HTTP Status Checker"],
      description: [
        "Kiểm tra tối đa 10 URL, status code, redirect cuối cùng và thời gian phản hồi.",
        "Check up to 10 URLs for status code, final redirect target and response time."
      ],
      fields: [
        {
          key: "urls",
          label: ["Danh sách URL, mỗi dòng một URL", "URLs, one per line"],
          type: "textarea",
          rows: 6,
          placeholder: "https://example.com\nhttps://example.org"
        }
      ],
      submit: ["Kiểm tra HTTP", "Check HTTP"]
    },
    "http-headers": {
      title: ["HTTP Header Viewer", "HTTP Header Viewer"],
      description: [
        "Xem response headers, status, redirect chain, IP đích và thời gian phản hồi.",
        "Inspect response headers, status, redirect chain, destination IP and response time."
      ],
      fields: [{ key: "url", label: ["URL", "URL"], type: "url", placeholder: "https://example.com" }],
      submit: ["Xem HTTP headers", "View HTTP headers"]
    },
    "port-checker": {
      title: ["Port Checker", "Port Checker"],
      description: [
        "Kiểm tra tối đa 12 cổng TCP của một domain/IP công khai.",
        "Check up to 12 TCP ports on a public domain/IP."
      ],
      fields: [
        { key: "host", label: ["Domain / IP", "Domain / IP"], type: "text", placeholder: "example.com" },
        {
          key: "ports",
          label: ["Các cổng", "Ports"],
          type: "text",
          value: "80,443",
          placeholder: "22,80,443,3000"
        }
      ],
      submit: ["Kiểm tra cổng", "Check ports"]
    },
    "redirect-tester": {
      title: ["URL Redirect Tester", "URL Redirect Tester"],
      description: [
        "Theo dõi tối đa 10 bước chuyển hướng và hiển thị URL cuối cùng.",
        "Follow up to 10 redirect hops and show the final URL."
      ],
      fields: [{ key: "url", label: ["URL", "URL"], type: "url", placeholder: "https://example.com" }],
      submit: ["Kiểm tra chuyển hướng", "Test redirects"]
    }
  };

  function init(root, tool) {
    if (!root || root.dataset.internetToolReady) return;
    const definition = DEFINITIONS[tool];
    if (!definition) return;
    root.dataset.internetToolReady = "1";

    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;
    const vi = root.dataset.lang === "vi";
    const tr = pair => (vi ? pair[0] : pair[1]);
    const text = (vn, en) => (vi ? vn : en);

    const node = (tag, value = "", classes = "") => {
      const item = document.createElement(tag);
      item.className = classes;
      item.textContent = value;
      return item;
    };

    const card = node("section", "", "card border");
    const header = node("div", "", "card-header");
    const titleWrap = node("div", "", "card-title flex-column align-items-start gap-1");
    titleWrap.append(
      node("h2", tr(definition.title), "fw-bold mb-0"),
      node("span", tr(definition.description), "text-muted fs-7")
    );
    header.append(titleWrap);

    const body = node("div", "", "card-body");
    const form = document.createElement("form");
    const fields = node("div", "", "row g-4");
    const inputs = {};

    for (const field of definition.fields) {
      const group = node("div", "", definition.fields.length > 1 ? "col-12 col-md-6" : "col-12");
      const label = node("label", tr(field.label), "form-label fw-semibold");
      const input = document.createElement(field.type === "textarea" ? "textarea" : "input");
      input.className = "form-control form-control-sm";
      if (field.type !== "textarea") input.type = field.type || "text";
      else input.rows = field.rows || 5;
      input.name = field.key;
      input.placeholder = Array.isArray(field.placeholder) ? tr(field.placeholder) : field.placeholder || "";
      if (field.value) input.value = field.value;
      if (field.min) input.min = field.min;
      if (field.max) input.max = field.max;
      if (!field.optional) input.required = true;
      input.autocomplete = "off";
      inputs[field.key] = input;
      group.append(label, input);
      fields.append(group);
    }

    const actions = node("div", "", "d-flex justify-content-end mt-5");
    const submit = node("button", tr(definition.submit), "btn btn-sm btn-primary");
    submit.type = "submit";
    actions.append(submit);

    const results = node("div", "", "mt-6 d-none");
    let resultPager;
    form.append(fields, actions);
    body.append(form, results);
    card.append(header, body);
    mount.replaceChildren(card);

    const request = async payload => {
      const base = root.dataset.apiBase
        ? root.dataset.apiBase.replace(/\/$/, "") + "/" + encodeURIComponent(tool)
        : "/api/addons/internet-tools/" + encodeURIComponent(tool);
      const response = await App.request(base, {
        method: "POST",
        body: payload
      });
      return response.data;
    };

    const keyValue = (label, value) => {
      const row = node("div", "", "d-flex flex-wrap justify-content-between gap-2 py-2 border-bottom");
      row.append(
        node("span", label, "text-muted"),
        node("span", value == null || value === "" ? "—" : String(value), "fw-semibold text-break")
      );
      return row;
    };

    const panel = (heading, content) => {
      const item = node("div", "", "card border h-100");
      const contentBody = node("div", "", "card-body");
      contentBody.append(node("h3", heading, "fs-5 mb-4"), content);
      item.append(contentBody);
      return item;
    };

    const list = values => {
      const host = node("div", "", "d-flex flex-column gap-2");
      if (!values?.length) {
        host.append(node("span", "—", "text-muted"));
        return host;
      }
      for (const value of values) {
        const item = node(
          "div",
          typeof value === "string" ? value : JSON.stringify(value),
          "font-monospace fs-7 text-break"
        );
        host.append(item);
      }
      return host;
    };

    function renderDomain(data) {
      const grid = node("div", "", "row g-4");
      const records = data.records || {};
      const recordOrder = ["A", "AAAA", "CNAME", "MX", "NS", "TXT"];
      for (const type of recordOrder) {
        const col = node("div", "", "col-12 col-lg-6");
        const values =
          type === "MX" ? (records.MX || []).map(item => item.priority + " " + item.exchange) : records[type] || [];
        col.append(panel(type, list(values)));
        grid.append(col);
      }

      const soa = node("div");
      for (const [key, value] of Object.entries(records.SOA || {})) soa.append(keyValue(key, value));
      const soaCol = node("div", "", "col-12 col-lg-6");
      soaCol.append(panel("SOA", soa));

      const info = node("div");
      info.append(
        keyValue(text("Tên miền", "Domain"), data.domain),
        keyValue(
          "DNSSEC",
          data.dnssec
            ? data.dnssec.authenticated
              ? text("Đã xác thực", "Authenticated")
              : text("Chưa xác thực", "Not authenticated")
            : text("Không xác định", "Unknown")
        )
      );
      if (data.rdap) {
        info.append(
          keyValue("Handle", data.rdap.handle),
          keyValue(text("WHOIS server", "WHOIS server"), data.rdap.port43),
          keyValue(text("Registrar", "Registrar"), data.rdap.registrarHandle),
          keyValue(text("Trạng thái", "Status"), (data.rdap.status || []).join(", "))
        );
        for (const event of data.rdap.events || [])
          info.append(keyValue(event.action, new Date(event.date).toLocaleString()));
      }
      const infoCol = node("div", "", "col-12 col-lg-6");
      infoCol.append(panel("RDAP / DNSSEC", info));
      grid.append(soaCol, infoCol);
      results.append(grid);
    }

    function renderSsl(data) {
      const summary = node("div", "", "row g-4");
      const connection = node("div");
      connection.append(
        keyValue(text("Tên miền", "Host"), data.host),
        keyValue(text("IP đã kết nối", "Connected IP"), data.resolvedAddress),
        keyValue(text("Cổng", "Port"), data.port),
        keyValue("TLS", data.protocol),
        keyValue(text("Cipher", "Cipher"), data.cipher?.name || ""),
        keyValue(text("Độ trễ", "Latency"), data.latencyMs + " ms"),
        keyValue(
          text("Xác thực", "Verification"),
          data.authorized ? text("Hợp lệ", "Valid") : data.authorizationError || text("Không hợp lệ", "Invalid")
        )
      );

      const certificate = node("div");
      const cert = data.certificate || {};
      certificate.append(
        keyValue(text("Chủ thể", "Subject"), Object.values(cert.subject || {}).join(", ")),
        keyValue(text("Nhà phát hành", "Issuer"), Object.values(cert.issuer || {}).join(", ")),
        keyValue(text("Có hiệu lực từ", "Valid from"), cert.validFrom),
        keyValue(text("Hết hạn", "Valid to"), cert.validTo),
        keyValue("SAN", cert.subjectAltName),
        keyValue("SHA-256", cert.fingerprint256),
        keyValue(text("Serial", "Serial"), cert.serialNumber),
        keyValue(text("Độ dài khóa", "Key bits"), cert.bits)
      );

      for (const [title, content] of [
        [text("Kết nối TLS", "TLS connection"), connection],
        [text("Chứng chỉ", "Certificate"), certificate]
      ]) {
        const col = node("div", "", "col-12 col-xl-6");
        col.append(panel(title, content));
        summary.append(col);
      }
      results.append(summary);
    }

    function renderIp(data) {
      const grid = node("div", "", "row g-4");
      const basic = node("div");
      basic.append(
        keyValue("IP", data.ip),
        keyValue(text("Phiên bản", "Version"), "IPv" + data.version),
        keyValue(text("IP công khai", "Public IP"), data.public ? text("Có", "Yes") : text("Không", "No")),
        keyValue("Reverse DNS", (data.reverse || []).join(", "))
      );

      const network = node("div");
      network.append(
        keyValue("ASN", data.network?.asn),
        keyValue("ISP", data.network?.isp),
        keyValue(text("Tổ chức", "Organization"), data.network?.org),
        keyValue(text("Domain mạng", "Network domain"), data.network?.domain)
      );

      const location = node("div");
      location.append(
        keyValue(text("Quốc gia", "Country"), data.location?.country),
        keyValue(text("Mã quốc gia", "Country code"), data.location?.countryCode),
        keyValue(text("Tỉnh/Bang", "Region"), data.location?.region),
        keyValue(text("Thành phố", "City"), data.location?.city),
        keyValue("Timezone", data.location?.timezone),
        keyValue(
          text("Tọa độ gần đúng", "Approx. coordinates"),
          data.location?.latitude == null ? "" : data.location.latitude + ", " + data.location.longitude
        )
      );

      for (const [title, content] of [
        [text("Thông tin IP", "IP information"), basic],
        [text("Mạng", "Network"), network],
        [text("Vị trí gần đúng", "Approximate location"), location]
      ]) {
        const col = node("div", "", "col-12 col-lg-4");
        col.append(panel(title, content));
        grid.append(col);
      }
      results.append(grid);
    }

    function renderTcp(data) {
      const summary = node("div");
      summary.append(
        keyValue(text("Host", "Host"), data.host),
        keyValue(text("IP đã kiểm tra", "Checked IP"), data.resolvedAddress),
        keyValue(text("Cổng", "Port"), data.port),
        keyValue(
          text("Trạng thái", "Status"),
          data.open ? text("Mở", "Open") : text("Đóng / không phản hồi", "Closed / no response")
        ),
        keyValue(text("Thời gian DNS", "DNS time"), data.dnsMs + " ms"),
        keyValue(text("Thời gian TCP", "TCP time"), data.tcpMs + " ms"),
        keyValue(text("Lỗi", "Error"), data.error || "")
      );
      results.append(panel(text("Kết quả kết nối", "Connection result"), summary));
    }

    function resultTable(tableId, labels, rows) {
      const wrap = node("div", "", "table-responsive");
      const table = node("table", "", "table table-row-bordered align-middle");
      const head = node("thead");
      const headings = node("tr");
      headings.append(...labels.map(label => node("th", label)));
      head.append(headings);
      const body = node("tbody");
      table.append(head, body);
      wrap.append(table);
      results.append(wrap);
      const append = (items, { target }) => {
        for (const item of items) {
          const row = node("tr");
          row.append(...item.map(value => node("td", String(value ?? "—"), "text-break")));
          target.append(row);
        }
      };
      if (!App.ui?.addonTables) {
        append(rows, { target: body });
        return;
      }
      resultPager = App.ui.snapshotTable({
        tableId,
        preferencesUrl: "/api/auth/table-presentation?" + new URLSearchParams({ table: tableId }),
        translate: (key, params) => App.t(["table_controls", key].join("."), params),
        target: body,
        items: rows,
        isActive: () => results.isConnected,
        searchText: item => item.join(" "),
        append
      });
    }

    function renderHttpStatus(data) {
      resultTable(
        "account.internet-http-status-results",
        ["URL", "HTTP", text("URL cuối", "Final URL"), text("Thời gian", "Time")],
        (data || []).map(item => [
          item.input,
          item.statusCode ? item.statusCode + (item.statusMessage ? " " + item.statusMessage : "") : item.error || "—",
          item.finalUrl || "—",
          item.durationMs == null ? "—" : item.durationMs + " ms"
        ])
      );
    }

    function renderHeaders(data) {
      const grid = node("div", "", "row g-4");
      const summary = node("div");
      summary.append(
        keyValue("HTTP", data.statusCode + " " + (data.statusMessage || "")),
        keyValue(text("URL yêu cầu", "Requested URL"), data.requestedUrl),
        keyValue(text("URL cuối", "Final URL"), data.finalUrl),
        keyValue(text("IP đích", "Destination IP"), data.resolvedAddress),
        keyValue(text("Thời gian", "Time"), data.totalDurationMs + " ms")
      );
      const summaryCol = node("div", "", "col-12 col-xl-5");
      summaryCol.append(panel(text("Tóm tắt", "Summary"), summary));

      const headers = node("div");
      for (const [key, value] of Object.entries(data.headers || {})) headers.append(keyValue(key, value));
      const headerCol = node("div", "", "col-12 col-xl-7");
      headerCol.append(panel("Headers", headers));
      grid.append(summaryCol, headerCol);
      results.append(grid);

      if (data.redirects?.length) {
        const redirects = node("div", "", "mt-4");
        for (const item of data.redirects)
          redirects.append(keyValue("HTTP " + item.statusCode, item.from + " → " + item.to));
        results.append(panel(text("Chuỗi chuyển hướng", "Redirect chain"), redirects));
      }
    }

    function renderPorts(data) {
      resultTable(
        "account.internet-port-checker-results",
        [text("Cổng", "Port"), text("Trạng thái", "Status"), "IP", "DNS", "TCP"],
        (data || []).map(item => [
          item.port,
          item.open ? text("Mở", "Open") : text("Đóng / timeout", "Closed / timeout"),
          item.resolvedAddress,
          item.dnsMs + " ms",
          item.tcpMs + " ms"
        ])
      );
    }

    function renderRedirects(data) {
      const summary = node("div", "", "mb-4");
      summary.append(
        keyValue(text("URL yêu cầu", "Requested URL"), data.requestedUrl),
        keyValue(text("URL cuối", "Final URL"), data.finalUrl),
        keyValue("HTTP", data.statusCode + " " + (data.statusMessage || "")),
        keyValue(text("IP đích", "Destination IP"), data.resolvedAddress),
        keyValue(text("Tổng thời gian", "Total time"), data.totalDurationMs + " ms")
      );
      results.append(panel(text("Tóm tắt", "Summary"), summary));

      const chain = node("div", "", "mt-4");
      const hops = data.redirects || [];
      if (!hops.length) {
        chain.append(node("div", text("URL không chuyển hướng.", "The URL did not redirect."), "text-muted"));
      } else {
        hops.forEach((item, index) => {
          const row = node("div", "", "border rounded p-3 mb-2");
          row.append(
            node("div", "#" + (index + 1) + " · HTTP " + item.statusCode, "fw-semibold mb-1"),
            node("div", item.from + " → " + item.to, "font-monospace fs-7 text-break")
          );
          chain.append(row);
        });
      }
      results.append(panel(text("Chuỗi chuyển hướng", "Redirect chain"), chain));
    }

    function render(data) {
      if (!results.isConnected) return;
      resultPager?.destroy();
      resultPager = null;
      results.replaceChildren();
      results.classList.remove("d-none");
      if (tool === "domain-dns") renderDomain(data);
      else if (tool === "ssl-checker") renderSsl(data);
      else if (tool === "ip-lookup") renderIp(data);
      else if (tool === "ping-tcp") renderTcp(data);
      else if (tool === "http-status") renderHttpStatus(data);
      else if (tool === "http-headers") renderHeaders(data);
      else if (tool === "port-checker") renderPorts(data);
      else renderRedirects(data);
    }

    form.addEventListener("submit", async event => {
      event.preventDefault();
      App.clearActionNotice(actions);
      submit.disabled = true;
      try {
        const payload = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value.trim()]));
        render(await request(payload));
        App.actionNotice(actions, text("Đã kiểm tra xong.", "Check completed."));
      } catch (error) {
        App.actionNotice(actions, error.message || text("Không thể kiểm tra.", "Unable to run the check."), true);
      } finally {
        submit.disabled = false;
      }
    });
  }

  window.InternetTools = { init };
})();
