/** JSON Formatter & Validator workspace for the Developer Toolbox composite addon. */
(() => {
  "use strict";

  const EXAMPLE =
    '{"project":"QuangIT","enabled":true,"members":[{"id":1,"role":"admin"},{"id":2,"role":"user"}],"settings":{"theme":"dark","retry":3}}';
  const MAX_TREE_ITEMS = 150;

  function repairJson(source) {
    const original = String(source);
    let stripped = "";
    for (let i = 0; i < original.length;) {
      const ch = original[i];
      const next = original[i + 1];
      if (ch === '"') {
        const start = i++;
        let closed = false;
        while (i < original.length) {
          if (original[i] === "\\") {
            i += 2;
          } else if (original[i++] === '"') {
            closed = true;
            break;
          }
        }
        stripped += original.slice(start, i);
        if (!closed) break;
        continue;
      }
      if (ch === "'") {
        let decoded = "";
        let closed = false;
        i++;
        while (i < original.length) {
          const current = original[i++];
          if (current === "'") {
            closed = true;
            break;
          }
          if (current !== "\\" || i >= original.length) {
            decoded += current;
            continue;
          }
          const escaped = original[i++];
          const escapes = {
            n: "\n",
            r: "\r",
            t: "\t",
            b: "\b",
            f: "\f",
            "'": "'",
            '"': '"',
            "\\": "\\",
          };
          if (
            escaped === "u" &&
            /^[\da-fA-F]{4}$/.test(original.slice(i, i + 4))
          ) {
            decoded += String.fromCharCode(
              parseInt(original.slice(i, i + 4), 16),
            );
            i += 4;
          } else {
            decoded += Object.hasOwn(escapes, escaped)
              ? escapes[escaped]
              : "\\" + escaped;
          }
        }
        if (!closed) throw new SyntaxError("Unterminated single-quoted string");
        stripped += JSON.stringify(decoded);
        continue;
      }
      if (ch === "/" && next === "/") {
        i += 2;
        while (i < original.length && original[i] !== "\n") i++;
        continue;
      }
      if (ch === "/" && next === "*") {
        const end = original.indexOf("*/", i + 2);
        if (end === -1) throw new SyntaxError("Unterminated block comment");
        i = end + 2;
        stripped += " ";
        continue;
      }
      stripped += ch;
      i++;
    }

    let result = "";
    let previous = "";
    for (let i = 0; i < stripped.length;) {
      const ch = stripped[i];
      if (ch === '"') {
        const start = i++;
        while (i < stripped.length) {
          if (stripped[i] === "\\") i += 2;
          else if (stripped[i++] === '"') break;
        }
        result += stripped.slice(start, i);
        previous = '"';
        continue;
      }
      if (ch === ",") {
        let look = i + 1;
        while (/\s/.test(stripped[look] || "") && look < stripped.length)
          look++;
        if (stripped[look] === "}" || stripped[look] === "]") {
          i++;
          continue;
        }
      }
      if (/[A-Za-z_$\d-]/.test(ch)) {
        const match = /^[A-Za-z_$\d-][\w$-]*/.exec(stripped.slice(i));
        if (match) {
          const token = match[0];
          let look = i + token.length;
          while (look < stripped.length && /\s/.test(stripped[look])) look++;
          if (
            (previous === "{" || previous === ",") &&
            stripped[look] === ":"
          ) {
            result += JSON.stringify(token);
            previous = '"';
          } else {
            result +=
              { True: "true", False: "false", None: "null" }[token] || token;
            previous = token[token.length - 1];
          }
          i += token.length;
          continue;
        }
      }
      result += ch;
      if (!/\s/.test(ch)) previous = ch;
      i++;
    }
    return { text: result, changed: result !== original };
  }

  function locateError(error, source) {
    const message = String(error && error.message ? error.message : error);
    const position = /position\s+(\d+)/i.exec(message);
    const coordinates = /line\s+(\d+)\s+column\s+(\d+)/i.exec(message);
    let index = position ? Number(position[1]) : null;
    if (index == null && coordinates) {
      const targetLine = Number(coordinates[1]);
      const targetColumn = Number(coordinates[2]);
      const lines = source.split("\n");
      if (targetLine >= 1 && targetLine <= lines.length) {
        index =
          lines
            .slice(0, targetLine - 1)
            .reduce((sum, line) => sum + line.length + 1, 0) +
          targetColumn -
          1;
      }
    }
    if (index == null && /end of json input/i.test(message))
      index = source.length;
    if (index == null || !Number.isFinite(index))
      return { message, index: null, line: null, column: null };
    index = Math.max(0, Math.min(source.length, index));
    const before = source.slice(0, index);
    return {
      message,
      index,
      line: before.split("\n").length,
      column: before.length - before.lastIndexOf("\n"),
    };
  }

  function parseJson(source, specification = "rfc8259") {
    const parsed = JSON.parse(source);
    if (
      specification === "rfc4627" &&
      (parsed === null || typeof parsed !== "object")
    ) {
      throw new SyntaxError(
        "RFC 4627 requires a JSON object or array at the root",
      );
    }
    return parsed;
  }

  function sortKeys(value) {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort((a, b) => a.localeCompare(b))
        .map((key) => [key, sortKeys(value[key])]),
    );
  }

  function statistics(value) {
    const stats = {
      objects: 0,
      arrays: 0,
      keys: 0,
      values: 0,
      maxDepth: 0,
      truncated: false,
    };
    const stack = [{ value, depth: 0 }];
    const budget = 100000;
    while (stack.length && stats.values < budget) {
      const current = stack.pop();
      stats.values++;
      stats.maxDepth = Math.max(stats.maxDepth, current.depth);
      if (Array.isArray(current.value)) {
        stats.arrays++;
        for (let i = current.value.length - 1; i >= 0; i--) {
          if (stack.length >= budget) {
            stats.truncated = true;
            break;
          }
          stack.push({ value: current.value[i], depth: current.depth + 1 });
        }
      } else if (current.value && typeof current.value === "object") {
        stats.objects++;
        const keys = Object.keys(current.value);
        stats.keys += keys.length;
        for (let i = keys.length - 1; i >= 0; i--) {
          if (stack.length >= budget) {
            stats.truncated = true;
            break;
          }
          stack.push({
            value: current.value[keys[i]],
            depth: current.depth + 1,
          });
        }
      }
    }
    if (stack.length) stats.truncated = true;
    return stats;
  }

  function jsonPath(base, key, isArray) {
    if (isArray) return base + "[" + key + "]";
    return /^[A-Za-z_$][\w$]*$/.test(key)
      ? base + "." + key
      : base + "[" + JSON.stringify(key) + "]";
  }

  function init(root) {
    if (!root || !root.isConnected || root.dataset.jsonFormatterReady) return;
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;
    root.dataset.jsonFormatterReady = "1";

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const el = (tag, text = "", className = "") => {
      const item = document.createElement(tag);
      item.className = className;
      item.textContent = text;
      return item;
    };
    const button = (label, style, action) => {
      const item = el("button", label, "btn btn-sm " + style);
      item.type = "button";
      item.addEventListener("click", action);
      return item;
    };
    const field = (label, control, className = "col-12 col-md-6") => {
      const wrap = el("div", "", className);
      wrap.append(el("label", label, "form-label fw-semibold"), control);
      return wrap;
    };
    const select = (options, className = "form-select form-select-sm") => {
      const item = el("select", "", className);
      for (const [value, text] of options) {
        const option = el("option", text);
        option.value = value;
        item.append(option);
      }
      return item;
    };
    const card = el("section", "", "card border");
    const header = el("div", "", "card-header");
    const heading = el(
      "div",
      "",
      "card-title flex-column align-items-start gap-1",
    );
    heading.append(
      el("h2", "JSON Formatter & Validator", "fw-bold mb-0"),
      el(
        "span",
        t(
          "Định dạng, xác thực, sửa lỗi và khám phá JSON an toàn ngay trong trình duyệt.",
          "Format, validate, repair and explore JSON locally in your browser.",
        ),
        "text-muted fs-7",
      ),
    );
    header.append(heading);
    const body = el("div", "", "card-body");
    const options = el("div", "", "row g-3 mb-4");
    const template = select([
      ["2", t("2 dấu cách", "2 spaces")],
      ["3", t("3 dấu cách", "3 spaces")],
      ["4", t("4 dấu cách", "4 spaces")],
      ["tab", "Tab"],
      ["compact", t("Thu gọn", "Compact")],
    ]);
    const spec = select([
      ["rfc8259", "RFC 8259"],
      ["rfc7159", "RFC 7159"],
      ["ecma404", "ECMA-404"],
      ["rfc4627", "RFC 4627"],
    ]);
    options.append(
      field(t("Kiểu định dạng", "Formatting template"), template),
      field(t("Tiêu chuẩn JSON", "JSON specification"), spec),
    );

    const input = el("textarea", "", "form-control font-monospace");
    input.rows = 13;
    input.spellcheck = false;
    input.placeholder = t(
      "Dán dữ liệu JSON tại đây hoặc kéo thả tệp .json...",
      "Paste JSON here or drop a .json file...",
    );
    input.setAttribute("aria-label", t("Dữ liệu JSON đầu vào", "JSON input"));
    const inputHeading = el(
      "div",
      "",
      "d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2",
    );
    inputHeading.append(
      el(
        "label",
        t("Dữ liệu JSON", "JSON data"),
        "form-label fw-semibold mb-0",
      ),
    );
    const file = el("input", "", "form-control form-control-sm");
    file.type = "file";
    file.accept = ".json,.txt,application/json,text/plain";
    file.setAttribute("aria-label", t("Mở tệp JSON", "Open JSON file"));
    const inputFileWrap = el("div", "", "col-12 col-md-6");
    inputFileWrap.append(file);
    const inputActions = el("div", "", "d-flex gap-2 flex-wrap mt-3");
    const sourceGroup = el("div", "", "mb-4");
    sourceGroup.append(inputHeading, input, inputActions);

    const url = el("input", "", "form-control form-control-sm");
    url.type = "url";
    url.placeholder = "https://example.com/data.json";
    url.setAttribute(
      "aria-label",
      t("Địa chỉ JSON công khai", "Public JSON URL"),
    );
    const urlButton = button(
      t("Tải URL", "Load URL"),
      "btn-light-primary",
      () => void loadUrl(),
    );
    const urlRow = el("div", "", "d-flex flex-column flex-md-row gap-2 mb-4");
    urlRow.append(url, urlButton);

    const notice = el("div", "", "alert d-none mb-4");
    notice.setAttribute("role", "status");
    const jumpButton = button(
      t("Đi đến lỗi", "Go to error"),
      "btn-light-danger",
      () => {
        if (lastErrorIndex == null) return;
        input.focus();
        input.setSelectionRange(
          lastErrorIndex,
          Math.min(input.value.length, lastErrorIndex + 1),
        );
      },
    );
    const statusRow = el(
      "div",
      "",
      "d-flex flex-wrap align-items-center gap-2",
    );
    notice.append(statusRow);

    const tabs = el("div", "", "nav nav-tabs nav-line-tabs gap-3 mb-3");
    tabs.setAttribute("role", "tablist");
    const codeTab = button(
      t("JSON đã định dạng", "Formatted JSON"),
      "nav-link active",
      () => chooseView("code"),
    );
    const treeTab = button(t("Dạng cây", "Tree view"), "nav-link", () =>
      chooseView("tree"),
    );
    codeTab.className = "nav-link active";
    treeTab.className = "nav-link";
    codeTab.setAttribute("role", "tab");
    treeTab.setAttribute("role", "tab");
    tabs.append(codeTab, treeTab);
    const output = el("textarea", "", "form-control font-monospace");
    output.rows = 14;
    output.readOnly = true;
    output.spellcheck = false;
    output.setAttribute("aria-label", t("JSON kết quả", "JSON output"));
    const tree = el(
      "div",
      "",
      "d-none border rounded p-3 overflow-auto font-monospace",
    );
    tree.style.maxHeight = "540px";
    tree.setAttribute("aria-label", t("Cấu trúc JSON", "JSON tree"));
    const stats = el("div", "", "text-muted fs-7 mt-3");
    const resultActions = el("div", "", "d-flex flex-wrap gap-2 mt-3");
    const resultSection = el("div", "", "mt-5 d-none");
    resultSection.append(tabs, output, tree, stats, resultActions);
    body.append(
      options,
      sourceGroup,
      field(t("Mở tệp JSON", "Open JSON file"), file, "mb-3"),
      field(
        t(
          "Tải JSON từ URL (yêu cầu CORS)",
          "Load JSON from URL (requires CORS)",
        ),
        urlRow,
        "mb-3",
      ),
      notice,
      resultSection,
    );
    card.append(header, body);
    mount.replaceChildren(card);

    let parsed = undefined;
    let outputText = "";
    let lastErrorIndex = null;
    let activeView = "code";

    function message(text, isError = false, at = null) {
      statusRow.replaceChildren(el("span", text, "flex-grow-1"));
      lastErrorIndex = at;
      if (at != null) statusRow.append(jumpButton);
      notice.className =
        "alert mb-4 " + (isError ? "alert-danger" : "alert-success");
    }

    function clearResult() {
      parsed = undefined;
      outputText = "";
      output.value = "";
      tree.replaceChildren();
      stats.textContent = "";
      resultSection.classList.add("d-none");
    }

    function chooseView(view) {
      activeView = view;
      const code = view === "code";
      codeTab.classList.toggle("active", code);
      treeTab.classList.toggle("active", !code);
      codeTab.setAttribute("aria-selected", String(code));
      treeTab.setAttribute("aria-selected", String(!code));
      output.classList.toggle("d-none", !code);
      tree.classList.toggle("d-none", code);
      if (!code && parsed !== undefined && !tree.childNodes.length) drawTree();
    }

    function drawTree() {
      tree.replaceChildren();
      const describe = (value) => {
        if (Array.isArray(value)) return "[" + value.length + "]";
        if (value && typeof value === "object")
          return "{" + Object.keys(value).length + "}";
        if (typeof value === "string")
          return JSON.stringify(
            value.length > 180 ? value.slice(0, 180) + "…" : value,
          );
        return JSON.stringify(value);
      };
      function item(value, name, path, depth) {
        const wrap = el("div", "", depth ? "ms-3 my-1" : "my-1");
        const complex = value !== null && typeof value === "object";
        if (!complex) {
          wrap.append(
            el("span", name + ": ", "text-primary"),
            el("span", describe(value)),
          );
          return wrap;
        }
        const details = el("details");
        const summary = el(
          "summary",
          name + " " + describe(value),
          "text-primary",
        );
        summary.style.cursor = "pointer";
        const children = el("div", "", "border-start ps-2");
        let shown = 0;
        const isArray = Array.isArray(value);
        const keys = isArray ? null : Object.keys(value);
        const total = isArray ? value.length : keys.length;
        const addBatch = () => {
          const end = Math.min(total, shown + MAX_TREE_ITEMS);
          for (; shown < end; shown++) {
            const key = isArray ? String(shown) : keys[shown];
            const entry = value[key];
            children.append(
              item(entry, key, jsonPath(path, key, isArray), depth + 1),
            );
          }
          if (shown < total) {
            children.append(
              button(
                t("Xem thêm 150 mục", "Show 150 more"),
                "btn-light btn-sm",
                (event) => {
                  event.currentTarget.remove();
                  addBatch();
                },
              ),
            );
          }
        };
        details.addEventListener("toggle", () => {
          if (details.open && !details.dataset.populated) {
            details.dataset.populated = "1";
            addBatch();
          }
        });
        details.append(summary, children);
        if (depth === 0) {
          details.open = true;
          details.dataset.populated = "1";
          addBatch();
        }
        wrap.append(details);
        return wrap;
      }
      tree.append(item(parsed, "$", "$", 0));
    }

    function outputResult(data, action, wasRepaired = false) {
      parsed = data;
      outputText =
        action === "minify"
          ? JSON.stringify(data)
          : JSON.stringify(
              data,
              null,
              template.value === "compact"
                ? 0
                : template.value === "tab"
                  ? "\t"
                  : Number(template.value),
            );
      output.value = outputText;
      tree.replaceChildren();
      const values = statistics(data);
      const bytes = new TextEncoder().encode(outputText).length;
      stats.textContent =
        t("Dung lượng", "Size") +
        ": " +
        bytes.toLocaleString() +
        " B · " +
        t("Đối tượng", "Objects") +
        ": " +
        values.objects +
        " · " +
        t("Mảng", "Arrays") +
        ": " +
        values.arrays +
        " · " +
        t("Key", "Keys") +
        ": " +
        values.keys +
        " · " +
        t("Độ sâu", "Depth") +
        ": " +
        values.maxDepth;
      resultSection.classList.remove("d-none");
      if (activeView === "tree") drawTree();
      message(
        wasRepaired
          ? t(
              "Đã sửa lỗi phổ biến và xác thực JSON. Kiểm tra lại ý nghĩa dữ liệu trước khi sử dụng.",
              "Common syntax issues repaired. Review data semantics before use.",
            )
          : t("JSON hợp lệ.", "Valid JSON."),
      );
    }

    function limit() {
      return Math.min(
        10485760,
        window.App?.addonLimit?.(root, "clientFileBytes", 10485760) ?? 10485760,
      );
    }

    function process(action) {
      const source = input.value;
      clearResult();
      if (!source.trim()) {
        message(
          t("Vui lòng nhập dữ liệu JSON.", "Please enter JSON data."),
          true,
        );
        return;
      }
      if (new TextEncoder().encode(source).length > limit()) {
        message(
          t(
            "JSON vượt quá giới hạn dung lượng cho phép.",
            "JSON exceeds the permitted size limit.",
          ),
          true,
        );
        return;
      }
      try {
        const candidate =
          action === "repair"
            ? repairJson(source)
            : { text: source, changed: false };
        const data = parseJson(candidate.text, spec.value);
        outputResult(
          action === "sort" ? sortKeys(data) : data,
          action,
          candidate.changed,
        );
      } catch (error) {
        const found = locateError(error, source);
        const at =
          found.index === null
            ? ""
            : " (" +
              t("dòng", "line") +
              " " +
              found.line +
              ", " +
              t("cột", "column") +
              " " +
              found.column +
              ")";
        message(
          t("JSON không hợp lệ", "Invalid JSON") + at + ": " + found.message,
          true,
          found.index,
        );
      }
    }

    function download() {
      if (!outputText) return;
      const blob = new Blob([outputText], {
        type: "application/json;charset=utf-8",
      });
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = "formatted.json";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1500);
    }

    async function copyResult() {
      if (!outputText) return;
      try {
        await navigator.clipboard.writeText(outputText);
        message(t("Đã sao chép JSON.", "JSON copied."));
      } catch {
        message(
          t(
            "Không thể truy cập clipboard. Vui lòng sao chép thủ công.",
            "Clipboard access failed. Please copy manually.",
          ),
          true,
        );
      }
    }

    async function importFile(selected) {
      if (!selected) return;
      if (selected.size > limit()) {
        message(
          t("Tệp vượt giới hạn dung lượng.", "File exceeds size limit."),
          true,
        );
        return;
      }
      const value = await selected.text();
      if (!root.isConnected) return;
      input.value = value;
      clearResult();
      message(
        t(
          "Đã nạp tệp. Chọn Định dạng JSON để tiếp tục.",
          "File loaded. Select Format JSON to continue.",
        ),
      );
    }

    async function loadUrl() {
      try {
        const parsedUrl = new URL(url.value);
        if (
          !["https:", "http:"].includes(parsedUrl.protocol) ||
          parsedUrl.username ||
          parsedUrl.password
        )
          throw new Error(
            t(
              "Chỉ hỗ trợ URL HTTP(S) không có thông tin đăng nhập.",
              "Only HTTP(S) URLs without embedded credentials are supported.",
            ),
          );
        urlButton.disabled = true;
        const response = await fetch(parsedUrl.href, {
          credentials: "omit",
          mode: "cors",
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const expected = Number(response.headers.get("content-length") || 0);
        if (expected > limit())
          throw new Error(t("Tệp vượt giới hạn.", "File exceeds size limit."));
        const reader = response.body?.getReader();
        if (!reader)
          throw new Error(
            t(
              "Trình duyệt không hỗ trợ tải dữ liệu này.",
              "This browser cannot stream the response.",
            ),
          );
        const chunks = [];
        let length = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.length;
          if (length > limit()) {
            await reader.cancel();
            throw new Error(
              t(
                "Dữ liệu từ URL vượt giới hạn.",
                "URL response exceeds size limit.",
              ),
            );
          }
          chunks.push(value);
        }
        const bytes = new Uint8Array(length);
        let position = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, position);
          position += chunk.length;
        }
        if (!root.isConnected) return;
        input.value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        clearResult();
        message(
          t(
            "Đã nạp JSON từ URL. Dữ liệu chỉ xử lý trên trình duyệt.",
            "JSON loaded from URL. Processing remains in your browser.",
          ),
        );
      } catch (error) {
        message(
          t(
            "Không thể tải URL (kiểm tra CORS, mạng và địa chỉ): ",
            "Unable to load URL (check CORS, network and address): ",
          ) + error.message,
          true,
        );
      } finally {
        urlButton.disabled = false;
      }
    }

    inputActions.append(
      button(t("Định dạng JSON", "Format JSON"), "btn-primary", () =>
        process("format"),
      ),
      button(t("Kiểm tra", "Validate"), "btn-light-primary", () =>
        process("validate"),
      ),
      button(t("Sửa JSON", "Fix JSON"), "btn-light-warning", () =>
        process("repair"),
      ),
      button("Minify", "btn-light", () => process("minify")),
      button(t("Sắp xếp key", "Sort keys"), "btn-light", () => process("sort")),
      button(t("Ví dụ", "Example"), "btn-light", () => {
        input.value = EXAMPLE;
        process("format");
      }),
      button(t("Xóa", "Clear"), "btn-light-danger", () => {
        input.value = "";
        clearResult();
        notice.classList.add("d-none");
      }),
    );
    resultActions.append(
      button(
        t("Sao chép", "Copy"),
        "btn-light-primary",
        () => void copyResult(),
      ),
      button(t("Tải .json", "Download .json"), "btn-light", download),
    );
    file.addEventListener("change", () => {
      void importFile(file.files?.[0]).catch((error) =>
        message(error.message, true),
      );
      file.value = "";
    });
    input.addEventListener("dragover", (event) => event.preventDefault());
    input.addEventListener("drop", (event) => {
      event.preventDefault();
      void importFile(event.dataTransfer?.files?.[0]).catch((error) =>
        message(error.message, true),
      );
    });
    input.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        process("format");
      }
    });
    template.addEventListener("change", () => {
      if (parsed !== undefined) outputResult(parsed, "format");
    });
    spec.addEventListener("change", () => {
      clearResult();
      notice.classList.add("d-none");
    });
  }

  window.DeveloperJsonFormatter = {
    init,
    repairJson,
    locateError,
    parseJson,
    sortKeys,
    statistics,
    jsonPath,
  };
})();
