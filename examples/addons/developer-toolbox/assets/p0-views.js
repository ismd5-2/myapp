/* Developer Toolbox P0 views; no network calls or persistence of input contents. */
(function (global) {
  "use strict";
  const create = (tag, value, klass) => {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (klass) node.className = klass;
    return node;
  };
  function jsonWorker(action, left, right) {
    return new Promise((resolve, reject) => {
      if (typeof Worker === "undefined") return reject(new Error("Web Workers are required for JSON processing."));
      let worker;
      try {
        worker = new Worker("/api/addons/developer-toolbox/assets/assets/json-diff-worker.js");
      } catch (e) {
        reject(e);
        return;
      }
      const end = () => {
        clearTimeout(timer);
        worker.terminate();
      };
      const timer = setTimeout(() => {
        end();
        reject(new Error("JSON operation timed out."));
      }, 15000);
      worker.onmessage = e => {
        end();
        if (e.data && e.data.ok) resolve(e.data.result);
        else reject(new Error((e.data && e.data.error) || "JSON worker failed."));
      };
      worker.onerror = () => {
        end();
        reject(new Error("JSON worker failed."));
      };
      worker.postMessage({ action, left, right });
    });
  }
  function init(root, tool) {
    if (!root || root.dataset.p0Ready) return;
    root.dataset.p0Ready = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;
    const vi = root.dataset.lang === "vi",
      t = (vn, en) => (vi ? vn : en);
    const card = create("section", undefined, "dt-form");
    const body = create("div", undefined, "dt-fields");
    const source = create("div", undefined, "dt-source");
    const form = create("div", undefined, "d-flex flex-column gap-3");
    const actions = create("div", undefined, "d-flex flex-wrap gap-2");
    const summary = create("div", undefined, "small text-muted");
    summary.setAttribute("role", "status");
    const output = create("textarea", undefined, "form-control font-monospace");
    output.rows = 13;
    output.readOnly = true;
    output.setAttribute("aria-label", t("Kết quả", "Result"));
    output.placeholder = t("Kết quả sẽ hiện ở đây", "Results will appear here");
    const outputLabel = create("label", t("Kết quả", "Result"), "form-label fw-semibold");
    outputLabel.append(output);
    outputLabel.classList.add("dt-result");
    source.append(form, actions, summary);
    body.append(source, outputLabel);
    card.append(body);
    mount.replaceChildren(card);
    function field(label, tag, placeholder, rows) {
      const wrap = create("label", undefined, "d-block");
      wrap.append(create("span", label, "form-label fw-semibold"));
      const input = create(tag, undefined, "form-control font-monospace");
      if (tag === "textarea") input.rows = rows || 8;
      if (placeholder) input.placeholder = placeholder;
      wrap.append(input);
      form.append(wrap);
      return input;
    }
    function button(label, fn, style) {
      const b = create("button", label, style || "btn btn-sm btn-primary");
      b.type = "button";
      b.addEventListener("click", fn);
      actions.append(b);
      return b;
    }
    function show(value, message) {
      output.value = typeof value === "string" ? value : JSON.stringify(value, null, 2);
      summary.textContent = message || "";
    }
    function fail(error) {
      summary.textContent = (error && error.message) || String(error);
      summary.className = "small text-danger";
      output.value = "";
    }
    function resetStatus() {
      summary.className = "small text-muted";
      summary.textContent = "";
    }
    async function copy() {
      if (!output.value) return;
      try {
        resetStatus();
        await navigator.clipboard.writeText(output.value);
        summary.textContent = t("Đã sao chép.", "Copied.");
      } catch {
        summary.className = "small text-danger";
        summary.textContent = t(
          "Không thể sao chép. Hãy chọn nội dung trong ô kết quả.",
          "Copy failed. Select the text in the result field."
        );
      }
    }
    function download(filename, type) {
      if (!output.value) return;
      const blob = new Blob([output.value], { type: type || "text/plain;charset=utf-8" });
      const href = URL.createObjectURL(blob),
        link = create("a");
      link.href = href;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(href), 1500);
    }
    if (tool === "json-minify") {
      const input = field(t("JSON đầu vào", "Input JSON"), "textarea", '{"hello":"ISMD5", "items":[1,2]}', 12);
      button(t("Thu gọn", "Minify"), async () => {
        resetStatus();
        try {
          show(await jsonWorker("minify", input.value), t("Đã thu gọn JSON.", "JSON minified."));
        } catch (e) {
          fail(e);
        }
      });
      button(t("Sao chép", "Copy"), copy, "btn btn-sm btn-light");
      button(
        t("Tải JSON", "Download JSON"),
        () => download("minified.json", "application/json"),
        "btn btn-sm btn-light"
      );
      return;
    }
    if (tool === "json-diff") {
      const left = field(t("JSON trước", "Before JSON"), "textarea", '{"name":"ISMD5","enabled":true}', 9);
      const right = field(t("JSON sau", "After JSON"), "textarea", '{"name":"ISMD5","enabled":false}', 9);
      card.classList.add("dt-compare");
      const pair = create("div", undefined, "dt-input-pair");
      pair.append(left.parentElement, right.parentElement);
      form.append(pair);
      left.value = '{"name":"ISMD5","enabled":true}';
      right.value = '{"name":"ISMD5","enabled":false}';
      const outputMode = create("select", undefined, "form-select form-select-sm");
      for (const [value, label] of [
        ["summary", t("Chi tiết thay đổi", "Change details")],
        ["patch", "RFC 6902 JSON Patch"]
      ]) {
        const option = create("option", label);
        option.value = value;
        outputMode.append(option);
      }
      const selectLabel = create("label", t("Kiểu kết quả", "Output mode"), "form-label");
      selectLabel.append(outputMode);
      form.append(selectLabel);
      button(t("So sánh", "Compare"), async () => {
        resetStatus();
        try {
          const r = await jsonWorker("diff", left.value, right.value);
          show(
            outputMode.value === "patch" ? JSON.stringify(r.patch, null, 2) : JSON.stringify(r.changes, null, 2),
            r.count + " " + t("thay đổi", "changes") + " · " + r.visited + " " + t("nút đã kiểm tra", "nodes visited")
          );
        } catch (e) {
          fail(e);
        }
      });
      button(t("Sao chép", "Copy"), copy, "btn btn-sm btn-light");
      button(
        t("Tải JSON", "Download JSON"),
        () => download("json-diff.json", "application/json"),
        "btn btn-sm btn-light"
      );
      return;
    }
    if (tool === "docker-compose") {
      const input = field("docker run", "textarea", "docker run -d --name web -p 8080:80 nginx:alpine", 9);
      input.value = "docker run -d --name web -p 8080:80 nginx:alpine";
      const warning = create(
        "div",
        t(
          "Công cụ chỉ chuyển đổi văn bản. Lệnh Docker sẽ không được thực thi. Tùy chọn không hỗ trợ sẽ bị từ chối.",
          "Text-only conversion. Docker commands are never executed. Unsupported flags are rejected."
        ),
        "small text-muted"
      );
      form.append(warning);
      button(t("Chuyển đổi", "Convert"), () => {
        resetStatus();
        try {
          const r = global.DeveloperToolboxDocker.convert(input.value);
          show(
            r.yaml,
            r.warnings.length
              ? r.warnings.join(" | ")
              : t("Đã tạo YAML. Kiểm tra trước khi triển khai.", "YAML created. Review before deployment.")
          );
        } catch (e) {
          fail(e);
        }
      });
      button(t("Sao chép", "Copy"), copy, "btn btn-sm btn-light");
      button("compose.yaml", () => download("compose.yaml", "application/yaml"), "btn btn-sm btn-light");
      return;
    }
    if (tool === "jwt-decoder") {
      const input = field("JWT", "textarea", "eyJhbGciOi...", 7);
      const selector = create("select", undefined, "form-select form-select-sm");
      let option = create("option", t("Chọn thuật toán xác minh", "Select verification algorithm"));
      option.value = "";
      selector.append(option);
      for (const alg of Object.keys(global.DeveloperToolboxJwt.algorithms)) {
        option = create("option", alg);
        option.value = alg;
        selector.append(option);
      }
      const selectLabel = create("label", t("Thuật toán kỳ vọng", "Expected signature algorithm"), "form-label");
      selectLabel.append(selector);
      form.append(selectLabel);
      const key = field(
        t("Secret (HMAC) hoặc SPKI public key PEM (RSA/ECDSA)", "HMAC secret or SPKI public PEM key"),
        "textarea",
        "-----BEGIN PUBLIC KEY-----",
        5
      );
      key.setAttribute("autocomplete", "off");
      key.spellcheck = false;
      const explain = create(
        "p",
        t(
          "Decode không đồng nghĩa với xác thực. Secret không được lưu hoặc gửi tới backend.",
          "Decoding is NOT signature verification. The key is never stored or sent to the backend."
        ),
        "small text-muted"
      );
      form.append(explain);
      button(t("Giải mã", "Decode"), () => {
        resetStatus();
        try {
          const result = global.DeveloperToolboxJwt.decode(input.value);
          const { header, payload, time } = result;
          show(
            { header, payload, time, signature: "NOT VERIFIED" },
            t("Chưa xác minh chữ ký.", "Signature NOT verified.")
          );
        } catch (e) {
          fail(e);
        }
      });
      button(
        t("Xác minh chữ ký", "Verify signature"),
        async () => {
          resetStatus();
          if (!selector.value) {
            fail(new Error(t("Hãy chọn thuật toán kỳ vọng.", "Select expected algorithm first.")));
            return;
          }
          try {
            const r = await global.DeveloperToolboxJwt.verify(input.value, key.value, { expectedAlg: selector.value });
            const { header, payload, time, verified, claimsValid, expired, notYetValid } = r;
            show(
              { header, payload, time, signatureVerified: verified, claimsValid, expired, notYetValid },
              verified && claimsValid
                ? t("Chữ ký và thời hạn hợp lệ.", "Signature and time claims valid.")
                : t("Chữ ký hoặc thời hạn không hợp lệ.", "Invalid signature or time claims.")
            );
          } catch (e) {
            fail(e);
          }
        },
        "btn btn-sm btn-light-primary"
      );
      button(
        t("Xóa khóa", "Clear key"),
        () => {
          key.value = "";
          summary.textContent = t("Đã xóa khóa trên biểu mẫu.", "Key cleared from form.");
        },
        "btn btn-sm btn-light"
      );
      return;
    }
    if (tool === "regex-tester") {
      const pattern = field(t("Biểu thức chính quy", "Regular expression"), "input", "(?<word>[a-z]+)");
      const flags = field(t("Cờ", "Flags"), "input", "gi");
      flags.value = "gi";
      const input = field(t("Văn bản kiểm tra", "Test text"), "textarea", "ISMD5 hello", 9);
      const replace = field(t("Chuỗi thay thế", "Replacement"), "input", "$1");
      const casesInput = field(
        t(
          "Mỗi dòng một mẫu. Dùng + nếu phải khớp, - nếu không được khớp.",
          "Test cases: + must match, - must not match (one per line)"
        ),
        "textarea",
        "+ ISMD5\\n- 123",
        4
      );
      casesInput.value = "";
      const hints = create(
        "p",
        t("Gợi ý cú pháp sẽ xuất hiện sau khi chạy kiểm tra.", "Quick syntax hints appear after testing."),
        "small text-muted"
      );
      form.append(hints);
      const highlights = create("pre", undefined, "border rounded p-3 text-break");
      highlights.style.whiteSpace = "pre-wrap";
      const resultHost = create("div");
      resultHost.append(create("h3", t("Các kết quả khớp", "Matches"), "fs-6"), highlights);
      body.append(resultHost);
      let worker = null,
        timer = null;
      const stop = () => {
        if (worker) {
          worker.terminate();
          worker = null;
        }
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      };
      const currentRun = { n: 0 };
      const run = () => {
        resetStatus();
        stop();
        const text = input.value;
        if (pattern.value.length > 4000 || text.length > 200000) {
          fail(new Error("Regex input exceeds limit."));
          return;
        }
        if (typeof Worker === "undefined") {
          fail(new Error("Web Workers are required to safely evaluate regex."));
          return;
        }
        try {
          worker = new Worker("/api/addons/developer-toolbox/assets/assets/regex-worker.js");
        } catch (e) {
          fail(new Error("Regex worker blocked by browser policy: " + e.message));
          return;
        }
        const task = ++currentRun.n;
        worker.onmessage = e => {
          if (task !== currentRun.n) return;
          stop();
          if (!e.data || !e.data.ok) {
            fail(new Error((e.data && e.data.error) || "Regex failed."));
            return;
          }
          const data = e.data.result;
          const items = data.matches || [];
          show(
            {
              count: data.count,
              matches: items,
              replaced: data.replaced,
              testCases: data.testCases,
              allCasesPassed: data.allCasesPassed
            },
            data.count + " " + t("kết quả", "matches")
          );
          const hintsList = [];
          const expression = pattern.value;
          if (expression.includes("^")) hintsList.push("^ " + t("bắt đầu chuỗi", "start of input"));
          if (expression.includes("$")) hintsList.push("$ " + t("kết thúc chuỗi", "end of input"));
          if (expression.includes("(?<")) hintsList.push("(?<...>) " + t("nhóm có tên", "named capture group"));
          if (expression.includes("\\d")) hintsList.push("\\d " + t("chữ số", "digit"));
          if (expression.includes("\\w")) hintsList.push("\\w " + t("ký tự từ", "word character"));
          if (expression.includes("+")) hintsList.push("+ " + t("lặp ít nhất một lần", "one or more"));
          if (expression.includes("*")) hintsList.push("* " + t("lặp 0 hoặc nhiều", "zero or more"));
          hints.textContent =
            t("Gợi ý cú pháp: ", "Quick syntax hints: ") +
            (hintsList.join("; ") || t("không có gợi ý", "no basic hints")) +
            " · JS RegExp";
          highlights.replaceChildren();
          let pos = 0;
          for (const m of items) {
            if (m.index < pos || m.match === "") continue;
            highlights.append(document.createTextNode(text.slice(pos, m.index)));
            const mark = create("mark", m.match);
            highlights.append(mark);
            pos = m.index + m.match.length;
          }
          highlights.append(document.createTextNode(text.slice(pos)));
        };
        worker.onerror = () => {
          stop();
          fail(new Error("Regex worker failed."));
        };
        timer = setTimeout(() => {
          stop();
          fail(new Error(t("Regex vượt thời gian xử lý 1500ms.", "Regex timed out after 1500ms.")));
        }, 1500);
        try {
          const cases = casesInput.value
            .split("\n")
            .map(s => s.trim())
            .filter(Boolean)
            .map(line => {
              if (line.startsWith("+ ")) return { expected: true, value: line.slice(2) };
              if (line.startsWith("- ")) return { expected: false, value: line.slice(2) };
              throw new Error("Test cases must begin with + or - followed by a space.");
            });
          worker.postMessage({ pattern: pattern.value, flags: flags.value, text, replacement: replace.value, cases });
        } catch (e) {
          stop();
          fail(e);
        }
      };
      button(t("Kiểm tra Regex", "Test regex"), run);
      button(
        t("Dừng", "Cancel"),
        () => {
          currentRun.n++;
          stop();
          summary.textContent = t("Đã hủy.", "Cancelled.");
        },
        "btn btn-sm btn-light"
      );
      button(t("Sao chép", "Copy"), copy, "btn btn-sm btn-light");
      if (global.MutationObserver) {
        const observer = new MutationObserver(() => {
          if (!root.isConnected) {
            stop();
            observer.disconnect();
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
      }
      return;
    }
    summary.textContent = t("Công cụ không hỗ trợ", "Unsupported tool");
    fail(new Error("Unknown P0 tool: " + tool));
  }
  global.DeveloperToolboxP0Views = { init };
})(window);
