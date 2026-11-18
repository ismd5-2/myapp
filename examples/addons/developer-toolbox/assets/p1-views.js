/* Developer Toolbox P1: unified input/output view for built-in data/network/developer tools. */
(function (global) {
  "use strict";
  const dataNames = new Set([
    "yaml-to-json",
    "yaml-to-toml",
    "json-to-yaml",
    "json-to-toml",
    "list-converter",
    "toml-to-json",
    "toml-to-yaml",
    "xml-to-json",
    "json-to-xml",
    "json-to-csv",
    "xml-formatter",
    "yaml-viewer"
  ]);
  const networkNames = new Set([
    "url-parser",
    "basic-auth",
    "http-status",
    "ipv4-subnet",
    "ipv4-converter",
    "ipv4-range-expander",
    "ipv6-ula"
  ]);
  const devNames = new Set(["git-memo", "sql-formatter", "chmod-calculator", "regex-cheatsheet", "text-diff"]);
  const samples = {
    "yaml-to-json": "name: QuangIT\nactive: true\nports:\n  - 3000\n  - 8080",
    "yaml-to-toml": "name: QuangIT\nactive: true\nports:\n  - 3000",
    "json-to-yaml": '{"name":"QuangIT","active":true,"ports":[3000,8080]}',
    "json-to-toml": '{"name":"QuangIT","active":true,"ports":[3000,8080]}',
    "list-converter": "one\ntwo\nthree",
    "toml-to-json": 'name = "QuangIT"\nactive = true\nports = [3000,8080]',
    "toml-to-yaml": 'name = "QuangIT"\nactive = true\nports = [3000,8080]',
    "xml-to-json": "<root><name>QuangIT</name><active>true</active></root>",
    "json-to-xml": '{"root":{"name":"QuangIT","active":"true"}}',
    "json-to-csv": '[{"name":"QuangIT","port":3000},{"name":"Toolbox","port":8080}]',
    "xml-formatter": "<root><name>QuangIT</name><port>3000</port></root>",
    "yaml-viewer": "name: QuangIT\nitems:\n  - one\n  - two",
    "url-parser": "https://example.com:8443/path?name=QuangIT&debug=1#section",
    "basic-auth": "demo:secret",
    "http-status": "404",
    "ipv4-subnet": "192.168.1.10/24",
    "ipv4-converter": "192.168.1.10",
    "ipv4-range-expander": "192.168.1.0/30",
    "ipv6-ula": "",
    "git-memo": "",
    "sql-formatter": "select name, port from servers where active = true order by name;",
    "chmod-calculator": "755",
    "regex-cheatsheet": "",
    "text-diff": "line one\nline two"
  };
  function elt(tag, text, cls) {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  function init(root, name) {
    if (!root || root.dataset.p1Ready === "1") return;
    root.dataset.p1Ready = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;
    const vi = root.dataset.lang === "vi",
      t = (v, e) => (vi ? v : e);
    const card = elt("section", undefined, "card border");
    const header = elt("div", undefined, "card-header");
    const heading = elt(
      "h2",
      name
        .split("-")
        .map(x => x[0].toUpperCase() + x.slice(1))
        .join(" "),
      "fw-bold fs-4 mb-0"
    );
    header.append(heading);
    const body = elt("div", undefined, "card-body");
    const desc = elt(
      "p",
      t(
        "Công cụ chạy trên trình duyệt và không tự gửi dữ liệu lên server.",
        "This tool processes inputs in the browser and does not submit data to the server."
      ),
      "text-muted small"
    );
    const inputLabel = elt("label", t("Đầu vào", "Input"), "form-label fw-semibold");
    const input = elt("textarea", undefined, "form-control font-monospace");
    input.rows = 9;
    input.value = samples[name] || "";
    input.spellcheck = false;
    inputLabel.append(input);
    const options = elt("div", undefined, "d-flex flex-wrap gap-3 mb-3");
    let from = null,
      to = null,
      extra = null;
    function selection(label, items) {
      const wrap = elt("label", label, "form-label small");
      const select = elt("select", undefined, "form-select form-select-sm");
      for (const key of items) {
        const o = elt("option", key.toUpperCase());
        o.value = key;
        select.append(o);
      }
      wrap.append(select);
      options.append(wrap);
      return select;
    }
    if (name === "list-converter") {
      from = selection(t("Từ", "From"), ["lines", "csv", "tsv", "json"]);
      to = selection(t("Sang", "To"), ["json", "lines", "csv", "tsv"]);
    }
    const xmlMode = ["xml-to-json", "json-to-xml"].includes(name)
      ? selection(t("Kiểu chuyển đổi XML", "XML mapping"), ["compact", "preserve"])
      : null;
    const sqlDialect =
      name === "sql-formatter"
        ? selection(t("SQL dialect", "SQL dialect"), [
            "sql",
            "postgresql",
            "mysql",
            "mariadb",
            "sqlite",
            "tsql",
            "plsql",
            "bigquery",
            "db2",
            "snowflake",
            "spark",
            "redshift",
            "trino"
          ])
        : null;
    if (name === "ipv4-range-expander")
      extra = selection(t("Giới hạn kết quả", "Result limit"), ["16", "64", "256", "1024"]);
    if (name === "text-diff") {
      const other = elt("label", t("Văn bản sau", "After text"), "form-label fw-semibold");
      const text = elt("textarea", undefined, "form-control font-monospace");
      text.rows = 9;
      text.value = "line one\nline three";
      other.append(text);
      body.append(desc, inputLabel, other, options);
      extra = text;
    } else body.append(desc, inputLabel, options);
    if (name === "ipv6-ula") inputLabel.hidden = true;
    if (name === "git-memo" || name === "regex-cheatsheet") {
      input.rows = 2;
      input.placeholder = t("Tìm nhanh...", "Filter...");
      inputLabel.firstChild.textContent = t("Tìm kiếm", "Filter");
    }
    if (["yaml-to-json", "yaml-to-toml", "toml-to-json", "toml-to-yaml", "yaml-viewer"].includes(name)) {
      desc.textContent = t(
        "Parser YAML 1.2 và TOML từ thư viện chuẩn. Hỗ trợ comment, YAML anchor/alias, chuỗi nhiều dòng và TOML datetime. Chuyển ngày giờ TOML sang JSON/YAML có cảnh báo mất kiểu dữ liệu.",
        "Standards-based YAML 1.2 and TOML parsers support comments, YAML anchors/aliases, multiline strings and TOML datetimes. TOML date conversions warn about type loss."
      );
    }
    if (["xml-to-json", "json-to-xml", "xml-formatter"].includes(name)) {
      desc.textContent = t(
        "Chế độ compact ánh xạ @attrs/#text, có thể mất thứ tự hoặc thông tin XML. Chọn Preserve để giữ cấu trúc phần tử, comment, CDATA, namespace và mixed content bằng XML AST.",
        "Compact maps @attrs/#text and may lose XML information. Preserve uses an XML AST to retain ordered children, comments, CDATA, namespaces and mixed content."
      );
    }
    if (name === "basic-auth") {
      input.rows = 3;
      desc.textContent = t(
        "Chỉ nhập tài khoản thử nghiệm. Base64 KHÔNG mã hóa mật khẩu; luôn dùng HTTPS.",
        "Use test credentials only. Base64 is NOT encryption. Always use HTTPS."
      );
    }
    const toolbar = elt("div", undefined, "d-flex flex-wrap gap-2 mt-4");
    const run = elt(
      "button",
      name === "ipv6-ula" ? t("Tạo ULA", "Generate ULA") : t("Chạy công cụ", "Run tool"),
      "btn btn-sm btn-primary"
    );
    run.type = "button";
    const cancel = elt("button", t("Dừng", "Cancel"), "btn btn-sm btn-light-danger");
    cancel.type = "button";
    cancel.hidden = true;
    const copy = elt("button", t("Sao chép", "Copy"), "btn btn-sm btn-light");
    copy.type = "button";
    const download = elt("button", t("Tải kết quả", "Download"), "btn btn-sm btn-light");
    download.type = "button";
    const upload = elt("input", undefined, "form-control form-control-sm");
    upload.type = "file";
    const uploadLabel = elt(
      "label",
      t("Nhập tệp (tối đa 2 MiB)", "Import file (2 MiB max)"),
      "form-label fw-semibold mt-3"
    );
    uploadLabel.append(upload);
    if (!dataNames.has(name) && name !== "sql-formatter" && name !== "text-diff") uploadLabel.hidden = true;
    const status = elt("p", undefined, "small text-muted mt-3");
    status.setAttribute("role", "status");
    const output = elt("textarea", undefined, "form-control font-monospace");
    output.rows = 12;
    output.readOnly = true;
    output.setAttribute("aria-label", t("Kết quả", "Output"));
    const outputLabel = elt("label", t("Kết quả", "Output"), "form-label fw-semibold d-block mt-3");
    outputLabel.append(output);
    toolbar.append(run, cancel, copy, download);
    body.append(uploadLabel, toolbar, status, outputLabel);
    card.append(header, body);
    mount.replaceChildren(card);
    const engine = dataNames.has(name)
      ? global.DeveloperToolboxP1Data
      : networkNames.has(name)
        ? global.DeveloperToolboxP1Network
        : global.DeveloperToolboxP1Dev;
    if (!engine) {
      status.textContent = t("Thiếu engine xử lý.", "Missing tool engine.");
      return;
    }
    function result(value, warnings = []) {
      output.value = typeof value === "string" ? value : JSON.stringify(value, null, 2);
      status.className = warnings.length ? "small text-warning mt-3" : "small text-muted mt-3";
      status.textContent = warnings.length
        ? t("Đã xử lý, lưu ý: ", "Completed with warnings: ") + warnings.join(" | ")
        : t("Đã xử lý thành công.", "Completed successfully.");
    }
    function error(err) {
      output.value = "";
      status.className = "small text-danger mt-3";
      status.textContent = (err && err.message) || String(err);
    }
    const workerOperations = new Set([
      "yaml-to-json",
      "yaml-to-toml",
      "json-to-yaml",
      "json-to-toml",
      "list-converter",
      "toml-to-json",
      "toml-to-yaml",
      "json-to-xml",
      "json-to-csv",
      "yaml-viewer",
      "sql-formatter",
      "text-diff"
    ]);
    let pending = null,
      sequence = 0;
    function abortWorker(reason = new Error("Cancelled.")) {
      if (!pending) return;
      const job = pending;
      pending = null;
      clearTimeout(job.timer);
      job.worker.terminate();
      job.reject(reason);
    }
    function runInWorker(toolName, value, workerOptions) {
      return new Promise((resolve, reject) => {
        if (typeof Worker === "undefined") {
          reject(new Error("Web Worker not available (required for conversion isolation)."));
          return;
        }
        let worker;
        try {
          worker = new Worker("/api/addons/developer-toolbox/assets/assets/p1-worker.js");
        } catch (e) {
          reject(new Error("P1 Worker could not be started: " + e.message));
          return;
        }
        const timer = setTimeout(() => abortWorker(new Error("Conversion timed out after 15 seconds.")), 15000);
        pending = { worker, timer, reject };
        const finish = () => {
          if (pending?.worker !== worker) return false;
          clearTimeout(timer);
          pending = null;
          worker.terminate();
          return true;
        };
        worker.onmessage = event => {
          if (!finish()) return;
          if (event.data?.ok) resolve(event.data.result);
          else reject(new Error(event.data?.error || "P1 worker failed."));
        };
        worker.onerror = event => {
          if (!finish()) return;
          reject(new Error("P1 worker failed to load or execute."));
        };
        worker.postMessage({ name: toolName, text: value, options: workerOptions });
      });
    }
    cancel.addEventListener("click", () => {
      sequence++;
      abortWorker();
      run.disabled = false;
      cancel.hidden = true;
      status.className = "small text-muted mt-3";
      status.textContent = t("Đã hủy xử lý.", "Processing cancelled.");
    });
    if (global.MutationObserver && document.body) {
      const observer = new MutationObserver(() => {
        if (!root.isConnected) {
          sequence++;
          abortWorker();
          observer.disconnect();
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
    run.addEventListener("click", async () => {
      const task = ++sequence;
      abortWorker();
      output.value = "";
      status.textContent = t("Đang xử lý...", "Processing...");
      status.className = "small text-muted mt-3";
      const workerNeeded = workerOperations.has(name) && !(name === "json-to-xml" && xmlMode?.value === "preserve");
      run.disabled = workerNeeded;
      cancel.hidden = !workerNeeded;
      try {
        let value,
          warnings = [];
        const userOptions = {
          from: from?.value,
          to: to?.value,
          other: name === "text-diff" ? extra?.value : undefined,
          dialect: sqlDialect?.value,
          xmlMode: xmlMode?.value
        };
        if (workerNeeded) {
          const done = await runInWorker(name, input.value, userOptions);
          value = done.text;
          warnings = done.warnings || [];
        } else if (dataNames.has(name)) {
          const done = engine.convertDetailed(name, input.value, userOptions);
          value = done.text;
          warnings = done.warnings || [];
        } else if (networkNames.has(name)) {
          switch (name) {
            case "ipv4-subnet":
              value = engine.cidr(input.value);
              break;
            case "ipv4-converter":
              value = engine.convertIp(input.value);
              break;
            case "ipv4-range-expander":
              value = engine.expand(input.value, extra?.value);
              break;
            case "ipv6-ula":
              value = engine.ula();
              break;
            case "url-parser":
              value = engine.urlParser(input.value);
              break;
            case "basic-auth":
              value = engine.basicAuth(input.value);
              break;
            case "http-status":
              value = engine.httpStatus(input.value);
              break;
          }
        } else value = engine.run(name, input.value, userOptions);
        if (task === sequence && root.isConnected) result(value, warnings);
      } catch (e) {
        if (task === sequence && root.isConnected) error(e);
      } finally {
        if (task === sequence && root.isConnected) {
          run.disabled = false;
          cancel.hidden = true;
        }
      }
    });
    copy.addEventListener("click", async () => {
      if (!output.value) return;
      try {
        await navigator.clipboard.writeText(output.value);
        status.textContent = t("Đã sao chép.", "Copied.");
      } catch (e) {
        error(e);
      }
    });
    download.addEventListener("click", () => {
      if (!output.value) return;
      const format =
        name.endsWith("-json") || name === "yaml-viewer"
          ? "json"
          : name.endsWith("-toml")
            ? "toml"
            : name.endsWith("-yaml")
              ? "yaml"
              : name.endsWith("-xml") || name === "xml-formatter"
                ? "xml"
                : name.endsWith("-csv")
                  ? "csv"
                  : name === "list-converter" && to
                    ? to.value
                    : "txt";
      const type =
        format === "json"
          ? "application/json"
          : format === "csv"
            ? "text/csv;charset=utf-8"
            : "text/plain;charset=utf-8";
      const file = "result." + format;
      const url = URL.createObjectURL(new Blob([output.value], { type })),
        link = elt("a");
      link.href = url;
      link.download = file;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    });
    upload.addEventListener("change", async () => {
      const f = upload.files && upload.files[0];
      if (!f) return;
      if (f.size > 2 * 1024 * 1024) {
        error(new Error("File limit is 2 MiB."));
        upload.value = "";
        return;
      }
      try {
        const contents = await f.text();
        if (!root.isConnected) return;
        input.value = contents;
        status.textContent = t("Đã nhập tệp.", "Imported file.");
      } catch (e) {
        error(e);
      }
      upload.value = "";
    });
  }
  global.DeveloperToolboxP1Views = { init };
})(window);
