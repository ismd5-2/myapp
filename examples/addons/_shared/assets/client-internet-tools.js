/** Client-only Internet developer tools: URL codec, JSON and Base64. */
(() => {
  function init(root, tool) {
    if (!root?.isConnected || root.dataset.clientToolReady) return;
    root.dataset.clientToolReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const node = (tag, value = "", classes = "") => {
      const item = document.createElement(tag);
      item.className = classes;
      item.textContent = value;
      return item;
    };

    const card = node("section", "", "card border");
    const header = node("div", "", "card-header");
    const title = node("div", "", "card-title flex-column align-items-start gap-1");
    const body = node("div", "", "card-body");
    const actions = node("div", "", "d-flex flex-wrap justify-content-end gap-2 mt-4");
    const outputWrap = node("div", "", "mt-5 d-none");
    const outputLabel = node("label", t("Kết quả", "Result"), "form-label fw-semibold");
    const output = document.createElement("textarea");
    output.className = "form-control font-monospace";
    output.rows = 10;
    output.readOnly = true;
    outputWrap.append(outputLabel, output);
    body.append(actions, outputWrap);
    card.append(header, body);
    mount.replaceChildren(card);

    const notice = (message, error = false) => {
      if (root.isConnected) App.actionNotice(actions, message, error);
    };
    const clearNotice = () => {
      if (root.isConnected) App.clearActionNotice(actions);
    };
    const showOutput = value => {
      output.value = value == null ? "" : String(value);
      outputWrap.classList.remove("d-none");
    };
    const copyOutput = async () => {
      if (!output.value) return;
      await navigator.clipboard.writeText(output.value);
      notice(t("Đã sao chép kết quả.", "Result copied."));
    };
    const downloadText = (value, name, type = "text/plain;charset=utf-8") => {
      const blob = new Blob([value], { type });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1200);
    };

    function setupUrlCodec() {
      title.append(
        node("h2", "URL Encoder / Decoder", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Encode/decode URL, phân tích cấu trúc URL và query string ngay trên trình duyệt.",
            "Encode/decode URLs and inspect URL/query-string structure entirely in your browser."
          ),
          "text-muted fs-7"
        )
      );
      const input = document.createElement("textarea");
      input.className = "form-control font-monospace";
      input.rows = 8;
      input.placeholder = "https://example.com/search?q=hello world&lang=vi";
      body.insertBefore(input, actions);

      const run = action => {
        clearNotice();
        try {
          const value = input.value;
          if (action === "encode") showOutput(encodeURIComponent(value));
          else if (action === "decode") showOutput(decodeURIComponent(value));
          else if (action === "encode-url") showOutput(encodeURI(value));
          else if (action === "decode-url") showOutput(decodeURI(value));
          else {
            const parsed = new URL(value);
            const data = {
              protocol: parsed.protocol,
              username: parsed.username,
              password: parsed.password ? "••••••" : "",
              hostname: parsed.hostname,
              port: parsed.port,
              pathname: parsed.pathname,
              search: parsed.search,
              hash: parsed.hash,
              origin: parsed.origin,
              query: Object.fromEntries(parsed.searchParams.entries())
            };
            showOutput(JSON.stringify(data, null, 2));
          }
          notice(t("Đã xử lý URL.", "URL processed."));
        } catch (error) {
          notice(error.message || t("URL/dữ liệu không hợp lệ.", "Invalid URL/data."), true);
        }
      };

      const primary = node("button", t("Encode component", "Encode component"), "btn btn-sm btn-primary");
      primary.type = "button";
      primary.addEventListener("click", () => run("encode"));
      actions.append(
        primary,
        App.actionMenu(
          [
            { label: t("Decode component", "Decode component"), action: () => run("decode") },
            { label: "Encode URL", action: () => run("encode-url") },
            { label: "Decode URL", action: () => run("decode-url") },
            { divider: true },
            { label: t("Phân tích URL", "Parse URL"), action: () => run("parse") },
            { label: t("Sao chép kết quả", "Copy result"), action: copyOutput }
          ],
          { label: t("Thao tác khác", "More actions") }
        )
      );
    }

    function sortObject(value) {
      if (Array.isArray(value)) return value.map(sortObject);
      if (!value || typeof value !== "object") return value;
      return Object.fromEntries(
        Object.keys(value)
          .sort((a, b) => a.localeCompare(b))
          .map(key => [key, sortObject(value[key])])
      );
    }

    function setupJson() {
      title.append(
        node("h2", "JSON Tools", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Validate, format, minify và sắp xếp key JSON ngay trên trình duyệt.",
            "Validate, format, minify and sort JSON keys entirely in your browser."
          ),
          "text-muted fs-7"
        )
      );
      const input = document.createElement("textarea");
      input.className = "form-control font-monospace";
      input.rows = 12;
      input.placeholder = '{"hello":"world","items":[1,2,3]}';
      body.insertBefore(input, actions);

      const parse = () => JSON.parse(input.value);
      const run = action => {
        clearNotice();
        try {
          const value = parse();
          if (action === "format") showOutput(JSON.stringify(value, null, 2));
          else if (action === "minify") showOutput(JSON.stringify(value));
          else if (action === "sort") showOutput(JSON.stringify(sortObject(value), null, 2));
          else {
            showOutput(t("JSON hợp lệ.", "Valid JSON."));
          }
          notice(t("JSON hợp lệ.", "JSON is valid."));
        } catch (error) {
          notice(t("JSON không hợp lệ: ", "Invalid JSON: ") + (error.message || ""), true);
        }
      };

      const primary = node("button", t("Định dạng JSON", "Format JSON"), "btn btn-sm btn-primary");
      primary.type = "button";
      primary.addEventListener("click", () => run("format"));
      actions.append(
        primary,
        App.actionMenu(
          [
            { label: t("Kiểm tra hợp lệ", "Validate"), action: () => run("validate") },
            { label: t("Thu gọn JSON", "Minify JSON"), action: () => run("minify") },
            { label: t("Sắp xếp key", "Sort keys"), action: () => run("sort") },
            { divider: true },
            { label: t("Sao chép kết quả", "Copy result"), action: copyOutput },
            {
              label: t("Tải JSON", "Download JSON"),
              action: () => downloadText(output.value || input.value, "data.json", "application/json;charset=utf-8")
            }
          ],
          { label: t("Thao tác khác", "More actions") }
        )
      );
    }

    const bytesToBase64 = bytes => {
      let binary = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      return btoa(binary);
    };
    const base64ToBytes = value => {
      const clean = value.replace(/^data:[^,]+,/, "").replace(/\s+/g, "");
      const binary = atob(clean);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    };

    function setupBase64() {
      title.append(
        node("h2", "Base64 Tools", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Text ↔ Base64 và file ↔ Base64; xử lý cục bộ theo giới hạn hiện tại.",
            "Text ↔ Base64 and file ↔ Base64; processed locally with the current file limit."
          ),
          "text-muted fs-7"
        )
      );
      const input = document.createElement("textarea");
      input.className = "form-control font-monospace";
      input.rows = 10;
      input.placeholder = t("Nhập text hoặc Base64...", "Enter text or Base64...");
      const fileRow = node("div", "", "mt-4");
      const file = document.createElement("input");
      file.type = "file";
      file.className = "form-control form-control-sm";
      fileRow.append(node("label", t("File → Base64", "File → Base64"), "form-label fw-semibold"), file);
      body.insertBefore(input, actions);
      body.insertBefore(fileRow, actions);

      const run = action => {
        clearNotice();
        try {
          if (action === "encode") {
            showOutput(bytesToBase64(new TextEncoder().encode(input.value)));
          } else {
            showOutput(new TextDecoder("utf-8", { fatal: true }).decode(base64ToBytes(input.value)));
          }
          notice(t("Đã xử lý Base64.", "Base64 processed."));
        } catch (error) {
          notice(t("Dữ liệu Base64/UTF-8 không hợp lệ.", "Invalid Base64/UTF-8 data."), true);
        }
      };

      file.addEventListener("change", async () => {
        clearNotice();
        const selected = file.files?.[0];
        if (!selected) return;
        if (selected.size > (App.addonLimit?.(root, "clientFileBytes", 10485760) ?? 10485760)) {
          notice(t("File vượt giới hạn hiện tại.", "File exceeds the current limit."), true);
          file.value = "";
          return;
        }
        const bytes = new Uint8Array(await selected.arrayBuffer());
        if (!root.isConnected || file.files?.[0] !== selected) return;
        showOutput(bytesToBase64(bytes));
        notice(t("Đã chuyển file sang Base64.", "File converted to Base64."));
      });

      const primary = node("button", t("Text → Base64", "Text → Base64"), "btn btn-sm btn-primary");
      primary.type = "button";
      primary.addEventListener("click", () => run("encode"));
      actions.append(
        primary,
        App.actionMenu(
          [
            { label: t("Base64 → Text", "Base64 → Text"), action: () => run("decode") },
            { label: t("Sao chép kết quả", "Copy result"), action: copyOutput },
            {
              label: t("Tải Base64 dạng text", "Download Base64 text"),
              action: () => downloadText(output.value || input.value, "base64.txt")
            },
            {
              label: t("Giải mã Base64 thành file", "Decode Base64 to file"),
              action: () => {
                try {
                  const bytes = base64ToBytes(input.value || output.value);
                  const blob = new Blob([bytes], { type: "application/octet-stream" });
                  const url = URL.createObjectURL(blob);
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = "decoded.bin";
                  document.body.append(link);
                  link.click();
                  link.remove();
                  setTimeout(() => URL.revokeObjectURL(url), 1200);
                  notice(t("Đã tạo file tải xuống.", "Download created."));
                } catch {
                  notice(t("Base64 không hợp lệ.", "Invalid Base64."), true);
                }
              }
            }
          ],
          { label: t("Thao tác khác", "More actions") }
        )
      );
    }

    if (tool === "url-codec") setupUrlCodec();
    else if (tool === "json-tools") setupJson();
    else if (tool === "base64-tools") setupBase64();
  }

  window.ClientInternetTools = { init };
})();
