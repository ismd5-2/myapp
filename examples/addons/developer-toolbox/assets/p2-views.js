/* P2 general-purpose Workbench UI; native DOM creation only, no unsafe HTML writes. */
(function (global) {
  "use strict";
  const create = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const samples = {
    "integer-base": "11111111",
    "roman-numeral": "2026",
    "color-converter": "#2563EB",
    "case-converter": "Hello ISMD5 Developer Toolbox",
    "nato-alphabet": "ISMD5 2026",
    "text-to-binary": "Xin chào!",
    "text-to-unicode": "Hà Tĩnh ❤️",
    "markdown-to-html": "# Hello ISMD5\n\n**Bold** and [safe link](https://example.com).",
    "html-entities": "<h1>Hello & welcome</h1>",
    "meta-tag-generator":
      '{"title":"ISMD5 Developer Toolbox","description":"Local developer tools.","url":"https://example.com"}',
    "mime-types": "example.pdf",
    slugify: "Tiếng Việt Hà Tĩnh – Developer Toolbox",
    "html-editor": "<h2>Local HTML editor</h2><p>Scripts and remote resources are blocked.</p>",
    "safelink-decoder": "https://nam01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fdocs",
    "svg-placeholder": '{"width":640,"height":360,"bg":"#e5e7eb","fg":"#374151","text":"ISMD5"}',
    "random-port": "49152-65535",
    "email-normalizer": "User.Name@example.COM",
    "math-evaluator": "sqrt(16)+2^3",
    "eta-calculator": '{"completed":25,"total":100,"elapsedSeconds":50}',
    "percentage-calculator": '{"part":25,"total":200,"before":100,"after":125}',
    "temperature-converter": "36.6 C",
    "lorem-ipsum": "2",
    "text-statistics": "Xin chào Hà Tĩnh!\nThis is ISMD5.",
    "emoji-explorer": "heart",
    "string-obfuscator": "Hello World",
    numeronym: "internationalization",
    "ascii-art": "ISMD5",
    "iban-validator": "GB82 WEST 1234 5698 7654 32",
    "keycode-tester": ""
  };
  const converterIds = new Set([
    "integer-base",
    "roman-numeral",
    "color-converter",
    "case-converter",
    "nato-alphabet",
    "text-to-binary",
    "text-to-unicode",
    "html-entities",
    "meta-tag-generator",
    "mime-types",
    "slugify",
    "safelink-decoder",
    "svg-placeholder",
    "random-port",
    "email-normalizer",
    "random-mac"
  ]);
  const options = {
    "integer-base": {
      from: ["2", "8", "10", "16", "36"],
      to: ["2", "8", "10", "16", "36"],
      fromDefault: "2",
      toDefault: "16"
    },
    "case-converter": {
      mode: ["lower", "upper", "title", "sentence", "snake", "kebab", "camel", "pascal", "constant", "dot"]
    },
    "text-to-binary": { mode: ["encode", "decode"] },
    "text-to-unicode": { mode: ["encode", "decode"] },
    "html-entities": { mode: ["encode", "decode"] }
  };
  const privilegedNoInput = new Set(["device-info", "random-mac", "keycode-tester"]);
  function init(root, id) {
    if (!root || root.dataset.p2Ready) return;
    root.dataset.p2Ready = "1";
    const container = root.querySelector("[data-addon-mount]");
    if (!container) return;
    const vi = root.dataset.lang === "vi",
      t = (v, e) => (vi ? v : e);
    const engine = converterIds.has(id) ? global.DeveloperToolboxP2Convert : global.DeveloperToolboxP2Math;
    const card = create("section", undefined, "dt-form");
    const fields = create("div", undefined, "dt-fields");
    const body = create("div", undefined, "dt-source");
    const desc = create(
      "p",
      t(
        "Xử lý cục bộ trên trình duyệt. Không lưu lịch sử hay gửi dữ liệu tới server.",
        "Local browser processing. No history storage or server submission."
      ),
      "small text-muted"
    );
    card.append(desc);
    const inputLabel = create("label", t("Đầu vào", "Input"), "form-label fw-semibold d-block");
    const input = create("textarea", undefined, "form-control font-monospace");
    input.rows = 7;
    input.spellcheck = false;
    input.value = samples[id] || "";
    inputLabel.append(input);
    if (!privilegedNoInput.has(id)) body.append(inputLabel);
    const opts = options[id] || {},
      selects = {};
    const optionBox = create("div", undefined, "d-flex flex-wrap gap-2 mb-3");
    for (const [key, values] of Object.entries(opts)) {
      if (!Array.isArray(values)) continue;
      const lab = create("label", key, "form-label small");
      const select = create("select", undefined, "form-select form-select-sm");
      values.forEach(x => {
        const op = create("option", x.toUpperCase());
        op.value = x;
        select.append(op);
      });
      select.value = opts[key + "Default"] || values[0];
      selects[key] = select;
      lab.append(select);
      optionBox.append(lab);
    }
    body.append(optionBox);
    if (id === "device-info")
      desc.textContent = t(
        "Chỉ hiển thị thông tin browser hiện có; không truyền ra mạng.",
        "Only shows currently available browser properties; no network transfer."
      );
    if (id === "random-mac")
      desc.textContent = t(
        "MAC địa chỉ riêng (locally administered); cần kiểm tra trùng trước khi sử dụng.",
        "Locally administered MAC address. Check collision before use."
      );
    if (id === "string-obfuscator")
      desc.textContent = t(
        "ROT13 là phương pháp che giấu đơn giản, không phải mã hóa bảo mật.",
        "ROT13 is reversible text obfuscation, NOT encryption."
      );
    if (id === "safelink-decoder")
      desc.textContent = t(
        "Chỉ giải mã URL Outlook Safe Links, không tự mở liên kết.",
        "Only decodes Outlook Safe Links; does not open destinations."
      );
    if (id === "html-editor" || id === "markdown-to-html")
      desc.textContent = t(
        "HTML được làm sạch và xem trước trong sandbox không có script hoặc mạng.",
        "HTML is sanitized and previewed in a script-free, network-free sandbox."
      );
    const actions = create("div", undefined, "d-flex gap-2 flex-wrap my-3");
    const run = create(
      "button",
      id === "keycode-tester" ? t("Nhấn phím trong ô nhập", "Press a key in the input") : t("Chạy công cụ", "Run tool"),
      "btn btn-sm btn-primary"
    );
    run.type = "button";
    const copy = create("button", t("Sao chép", "Copy"), "btn btn-sm btn-light");
    copy.type = "button";
    const download = create("button", t("Tải kết quả", "Download"), "btn btn-sm btn-light");
    download.type = "button";
    actions.append(run, copy, download);
    body.append(actions);
    const status = create("p", undefined, "small text-muted");
    status.setAttribute("role", "status");
    body.append(status);
    const outputLab = create("label", t("Kết quả", "Output"), "d-block form-label fw-semibold");
    const output = create("textarea", undefined, "form-control font-monospace");
    output.rows = 11;
    output.readOnly = true;
    outputLab.append(output);
    outputLab.classList.add("dt-result");
    output.placeholder = t("Kết quả sẽ hiện ở đây", "Results will appear here");
    fields.append(body, outputLab);
    const preview = create("div", undefined, "mt-3");
    card.append(fields, preview);
    container.replaceChildren(card);
    let lastPreview = null,
      sequence = 0;
    function clearPreview() {
      preview.replaceChildren();
      if (lastPreview) {
        URL.revokeObjectURL(lastPreview);
        lastPreview = null;
      }
    }
    function show(value) {
      output.value = typeof value === "string" ? value : JSON.stringify(value, null, 2);
      status.className = "small text-muted";
      status.textContent = t("Đã xử lý thành công.", "Completed.");
    }
    function error(e) {
      output.value = "";
      clearPreview();
      status.className = "small text-danger";
      status.textContent = e?.message || String(e);
    }
    function addSafePreview(html) {
      clearPreview();
      const frame = create("iframe", undefined, "w-100 border rounded");
      frame.title = t("HTML xem trước an toàn", "Sandboxed HTML preview");
      frame.setAttribute("sandbox", "");
      frame.style.minHeight = "240px";
      const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
      frame.srcdoc = '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' + html;
      preview.append(frame);
    }
    function svgPreview(svg) {
      clearPreview();
      const blob = new Blob([svg], { type: "image/svg+xml" });
      const img = create("img");
      img.alt = "SVG preview";
      img.className = "img-fluid border rounded";
      lastPreview = URL.createObjectURL(blob);
      img.src = lastPreview;
      preview.append(img);
    }
    function deviceInfo() {
      return {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        language: navigator.language,
        languages: navigator.languages,
        viewport: { width: innerWidth, height: innerHeight },
        screen: { width: screen.width, height: screen.height, colorDepth: screen.colorDepth },
        devicePixelRatio,
        hardwareConcurrency: navigator.hardwareConcurrency || null,
        deviceMemory: navigator.deviceMemory || null,
        online: navigator.onLine,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        note: "Values may be rounded, spoofed, unavailable or permission-controlled. No fingerprint stored."
      };
    }
    const keyInput = id === "keycode-tester" ? create("input", undefined, "form-control mt-3") : null;
    if (keyInput) {
      keyInput.placeholder = t("Chạm ô rồi nhấn phím", "Focus then press a key");
      keyInput.setAttribute("aria-label", keyInput.placeholder);
      keyInput.setAttribute("autocomplete", "off");
      body.insertBefore(keyInput, actions);
      run.addEventListener("click", () => keyInput.focus());
      keyInput.addEventListener("keydown", e => {
        e.stopPropagation();
        e.preventDefault();
        show({
          key: e.key,
          code: e.code,
          keyCode: e.keyCode,
          location: e.location,
          ctrl: e.ctrlKey,
          alt: e.altKey,
          shift: e.shiftKey,
          meta: e.metaKey,
          note: "Only this event is displayed; no keystroke history is stored."
        });
      });
    }
    run.addEventListener("click", async () => {
      if (id === "keycode-tester") {
        keyInput.focus();
        return;
      }
      const task = ++sequence;
      run.disabled = true;
      status.className = "small text-muted";
      status.textContent = t("Đang xử lý...", "Processing...");
      clearPreview();
      try {
        const selections = Object.fromEntries(Object.entries(selects).map(([k, v]) => [k, v.value]));
        let value;
        if (id === "markdown-to-html") {
          if (!global.DeveloperToolboxP2Render) throw Error("Markdown renderer unavailable.");
          value = global.DeveloperToolboxP2Render.markdown(input.value);
          addSafePreview(value);
        } else if (id === "html-editor") {
          if (!global.DeveloperToolboxP2Render) throw Error("HTML sanitizer unavailable.");
          value = global.DeveloperToolboxP2Render.safeHtml(input.value);
          addSafePreview(value);
        } else if (id === "device-info") value = deviceInfo();
        else if (converterIds.has(id)) {
          switch (id) {
            case "integer-base":
              value = engine.intBase(input.value, selections.from, selections.to);
              break;
            case "roman-numeral":
              value = engine.roman(input.value);
              break;
            case "color-converter":
              value = engine.color(input.value);
              break;
            case "case-converter":
              value = engine.caseConvert(input.value, selections.mode);
              break;
            case "nato-alphabet":
              value = engine.nato(input.value);
              break;
            case "text-to-binary":
              value = engine.binary(input.value, selections.mode);
              break;
            case "text-to-unicode":
              value = engine.unicode(input.value, selections.mode);
              break;
            case "html-entities":
              value = selections.mode === "decode" ? engine.htmlDecode(input.value) : engine.htmlEncode(input.value);
              break;
            case "meta-tag-generator":
              value = engine.metaTags(input.value);
              break;
            case "mime-types":
              value = engine.mime(input.value);
              break;
            case "slugify":
              value = engine.slugify(input.value);
              break;
            case "safelink-decoder":
              value = engine.safelink(input.value);
              break;
            case "svg-placeholder":
              value = engine.svgPlaceholder(input.value);
              svgPreview(value);
              break;
            case "random-port":
              value = engine.randomPort(input.value);
              break;
            case "email-normalizer":
              value = engine.normalizeEmail(input.value);
              break;
            case "random-mac":
              value = engine.randomMac();
              break;
          }
        } else {
          switch (id) {
            case "math-evaluator":
              value = engine.evaluate(input.value);
              break;
            case "eta-calculator":
              value = engine.eta(input.value);
              break;
            case "percentage-calculator":
              value = engine.percentage(input.value);
              break;
            case "temperature-converter":
              value = engine.temperature(input.value);
              break;
            case "lorem-ipsum":
              value = engine.lorem(input.value);
              break;
            case "text-statistics":
              value = engine.stats(input.value);
              break;
            case "emoji-explorer":
              value = engine.emojis(input.value);
              break;
            case "string-obfuscator":
              value = engine.rot13(input.value);
              break;
            case "numeronym":
              value = engine.numeronym(input.value);
              break;
            case "ascii-art":
              value = engine.ascii(input.value);
              break;
            case "iban-validator":
              value = engine.iban(input.value);
              break;
            default:
              throw Error("Unsupported tool: " + id);
          }
        }
        if (task === sequence && root.isConnected) show(value);
      } catch (e) {
        if (task === sequence && root.isConnected) error(e);
      } finally {
        if (task === sequence && root.isConnected) run.disabled = false;
      }
    });
    copy.addEventListener("click", async () => {
      if (!output.value) return;
      try {
        await navigator.clipboard.writeText(output.value);
        status.textContent = t("Đã sao chép.", "Copied.");
      } catch (e) {
        status.textContent = String(e?.message || e);
      }
    });
    download.addEventListener("click", () => {
      if (!output.value) return;
      const type = id === "svg-placeholder" ? "image/svg+xml" : "text/plain;charset=utf-8";
      const blob = new Blob([output.value], { type }),
        url = URL.createObjectURL(blob),
        link = create("a");
      link.download = "ismd5-" + id + (id === "svg-placeholder" ? ".svg" : ".txt");
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    });
    if (global.MutationObserver) {
      const ob = new MutationObserver(() => {
        if (!root.isConnected) {
          sequence++;
          clearPreview();
          ob.disconnect();
        }
      });
      ob.observe(document.body, { childList: true, subtree: true });
    }
  }
  global.DeveloperToolboxP2Views = { init };
})(window);
