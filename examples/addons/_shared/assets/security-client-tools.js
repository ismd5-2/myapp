/** Client-only crypto, identifier, password and JWT utilities. */
(() => {
  function init(root, tool) {
    if (!root?.isConnected || root.dataset.securityToolReady) return;
    root.dataset.securityToolReady = "1";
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
    const output = document.createElement("textarea");
    output.className = "form-control font-monospace";
    output.rows = 10;
    output.readOnly = true;
    outputWrap.append(node("label", t("Kết quả", "Result"), "form-label fw-semibold"), output);
    body.append(actions, outputWrap);
    card.append(header, body);
    mount.replaceChildren(card);

    const notice = (message, error = false) => {
      if (root.isConnected) App.actionNotice(actions, message, error);
    };
    const clearNotice = () => {
      if (root.isConnected) App.clearActionNotice(actions);
    };
    const show = value => {
      output.value = value == null ? "" : String(value);
      outputWrap.classList.remove("d-none");
    };
    const copy = async () => {
      if (!output.value) return;
      await navigator.clipboard.writeText(output.value);
      notice(t("Đã sao chép.", "Copied."));
    };
    const hex = buffer => Array.from(new Uint8Array(buffer), value => value.toString(16).padStart(2, "0")).join("");

    function md5(bytes) {
      const rotate = (value, shift) => (value << shift) | (value >>> (32 - shift));
      const add = (a, b) => (a + b) | 0;
      const originalLength = bytes.length;
      const bitLength = originalLength * 8;
      const paddingLength = (56 - ((originalLength + 1) % 64) + 64) % 64;
      const data = new Uint8Array(originalLength + 1 + paddingLength + 8);
      data.set(bytes);
      data[originalLength] = 0x80;
      const view = new DataView(data.buffer);
      const low = bitLength >>> 0;
      const high = Math.floor(bitLength / 0x100000000) >>> 0;
      view.setUint32(data.length - 8, low, true);
      view.setUint32(data.length - 4, high, true);

      let a0 = 0x67452301;
      let b0 = 0xefcdab89;
      let c0 = 0x98badcfe;
      let d0 = 0x10325476;
      const shifts = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14,
        20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6,
        10, 15, 21
      ];
      const constants = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) | 0);

      for (let offset = 0; offset < data.length; offset += 64) {
        const words = Array.from({ length: 16 }, (_, i) => view.getInt32(offset + i * 4, true));
        let a = a0;
        let b = b0;
        let c = c0;
        let d = d0;

        for (let i = 0; i < 64; i++) {
          let f;
          let g;
          if (i < 16) {
            f = (b & c) | (~b & d);
            g = i;
          } else if (i < 32) {
            f = (d & b) | (~d & c);
            g = (5 * i + 1) % 16;
          } else if (i < 48) {
            f = b ^ c ^ d;
            g = (3 * i + 5) % 16;
          } else {
            f = c ^ (b | ~d);
            g = (7 * i) % 16;
          }
          const nextD = d;
          d = c;
          c = b;
          b = add(b, rotate(add(add(a, f), add(constants[i], words[g])), shifts[i]));
          a = nextD;
        }

        a0 = add(a0, a);
        b0 = add(b0, b);
        c0 = add(c0, c);
        d0 = add(d0, d);
      }

      const result = new ArrayBuffer(16);
      const resultView = new DataView(result);
      resultView.setInt32(0, a0, true);
      resultView.setInt32(4, b0, true);
      resultView.setInt32(8, c0, true);
      resultView.setInt32(12, d0, true);
      return hex(result);
    }

    async function digest(bytes, algorithm) {
      if (algorithm === "MD5") return md5(bytes);
      return hex(await crypto.subtle.digest(algorithm, bytes));
    }

    function setupHash() {
      title.append(
        node("h2", "Hash Generator", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Tạo MD5, SHA-1, SHA-256 và SHA-512 cho text hoặc file; dữ liệu không rời trình duyệt.",
            "Generate MD5, SHA-1, SHA-256 and SHA-512 for text or files without sending data to the server."
          ),
          "text-muted fs-7"
        )
      );
      const input = document.createElement("textarea");
      input.className = "form-control font-monospace";
      input.rows = 7;
      input.placeholder = t("Nhập text cần hash...", "Enter text to hash...");
      const file = document.createElement("input");
      file.type = "file";
      file.className = "form-control form-control-sm";
      const fileRow = node("div", "", "mt-4");
      fileRow.append(
        node(
          "label",
          t("Hoặc chọn file trong giới hạn hiện tại", "Or choose a file within the current limit"),
          "form-label fw-semibold"
        ),
        file
      );
      const algorithm = document.createElement("select");
      algorithm.className = "form-select form-select-sm w-auto";
      for (const value of ["MD5", "SHA-1", "SHA-256", "SHA-512"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value;
        algorithm.append(option);
      }
      algorithm.value = "SHA-256";
      body.insertBefore(input, actions);
      body.insertBefore(fileRow, actions);
      actions.prepend(algorithm);

      const run = async () => {
        clearNotice();
        try {
          let bytes;
          const selected = file.files?.[0];
          if (selected) {
            if (selected.size > (App.addonLimit?.(root, "hashFileBytes", 20971520) ?? 20971520))
              throw new Error(t("File vượt giới hạn hiện tại.", "File exceeds the current limit."));
            bytes = new Uint8Array(await selected.arrayBuffer());
          } else bytes = new TextEncoder().encode(input.value);
          if (!root.isConnected || (selected && file.files?.[0] !== selected)) return;
          const result = await digest(bytes, algorithm.value);
          if (!root.isConnected || (selected && file.files?.[0] !== selected)) return;
          show(result);
          notice(t("Đã tạo hash.", "Hash generated."));
        } catch (error) {
          notice(error.message, true);
        }
      };

      const generate = node("button", t("Tạo hash", "Generate hash"), "btn btn-sm btn-primary");
      generate.type = "button";
      generate.addEventListener("click", run);
      actions.append(
        generate,
        App.actionMenu([{ label: t("Sao chép hash", "Copy hash"), action: copy }], { label: t("Thao tác", "Actions") })
      );
    }

    const randomBytes = length => {
      const result = new Uint8Array(length);
      crypto.getRandomValues(result);
      return result;
    };
    const nanoId = (length = 21) => {
      const alphabet = "_-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
      const bytes = randomBytes(length);
      return Array.from(bytes, value => alphabet[value & 63]).join("");
    };

    function setupUuid() {
      title.append(
        node("h2", "UUID / NanoID Generator", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Tạo UUID v4 hoặc NanoID bằng Web Crypto, hỗ trợ tạo hàng loạt.",
            "Generate UUID v4 or NanoID using Web Crypto, including batch generation."
          ),
          "text-muted fs-7"
        )
      );
      const row = node("div", "", "row g-4");
      const typeGroup = node("div", "", "col-12 col-md-4");
      const countGroup = node("div", "", "col-6 col-md-4");
      const lengthGroup = node("div", "", "col-6 col-md-4");
      const type = document.createElement("select");
      type.className = "form-select form-select-sm";
      for (const value of ["uuid-v4", "nanoid"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value === "uuid-v4" ? "UUID v4" : "NanoID";
        type.append(option);
      }
      const count = document.createElement("input");
      count.className = "form-control form-control-sm";
      count.type = "number";
      count.min = "1";
      count.max = "100";
      count.value = "10";
      const length = document.createElement("input");
      length.className = "form-control form-control-sm";
      length.type = "number";
      length.min = "6";
      length.max = "64";
      length.value = "21";
      typeGroup.append(node("label", t("Loại", "Type"), "form-label fw-semibold"), type);
      countGroup.append(node("label", t("Số lượng", "Count"), "form-label fw-semibold"), count);
      lengthGroup.append(node("label", t("Độ dài NanoID", "NanoID length"), "form-label fw-semibold"), length);
      row.append(typeGroup, countGroup, lengthGroup);
      body.insertBefore(row, actions);

      const generate = () => {
        clearNotice();
        try {
          const total = Number(count.value);
          const size = Number(length.value);
          if (!Number.isInteger(total) || total < 1 || total > 100)
            throw new Error(t("Số lượng phải từ 1–100.", "Count must be 1–100."));
          if (!Number.isInteger(size) || size < 6 || size > 64)
            throw new Error(t("Độ dài NanoID phải từ 6–64.", "NanoID length must be 6–64."));
          const values = Array.from({ length: total }, () =>
            type.value === "uuid-v4" ? crypto.randomUUID() : nanoId(size)
          );
          show(values.join("\n"));
          notice(t("Đã tạo ID.", "IDs generated."));
        } catch (error) {
          notice(error.message, true);
        }
      };

      const button = node("button", t("Tạo ID", "Generate IDs"), "btn btn-sm btn-primary");
      button.type = "button";
      button.addEventListener("click", generate);
      actions.append(
        button,
        App.actionMenu([{ label: t("Sao chép tất cả", "Copy all"), action: copy }], {
          label: t("Thao tác", "Actions")
        })
      );
    }

    function setupPassword() {
      title.append(
        node("h2", "Password Generator", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Tạo mật khẩu ngẫu nhiên bằng Web Crypto; mật khẩu không được gửi hoặc lưu trên server.",
            "Generate random passwords with Web Crypto; passwords are never sent to or stored on the server."
          ),
          "text-muted fs-7"
        )
      );
      const row = node("div", "", "row g-4");
      const length = document.createElement("input");
      length.className = "form-control form-control-sm";
      length.type = "number";
      length.min = "8";
      length.max = "128";
      length.value = "24";
      const lengthGroup = node("div", "", "col-12 col-md-4");
      lengthGroup.append(node("label", t("Độ dài", "Length"), "form-label fw-semibold"), length);
      row.append(lengthGroup);

      const options = [
        ["lower", t("Chữ thường", "Lowercase"), "abcdefghijklmnopqrstuvwxyz", true],
        ["upper", t("Chữ hoa", "Uppercase"), "ABCDEFGHIJKLMNOPQRSTUVWXYZ", true],
        ["number", t("Số", "Numbers"), "0123456789", true],
        ["symbol", t("Ký tự đặc biệt", "Symbols"), "!@#$%^&*()-_=+[]{};:,.?", true]
      ];
      const checks = {};
      const checkGroup = node("div", "", "col-12 col-md-8 d-flex flex-wrap align-items-end gap-4");
      for (const [key, label, chars, checked] of options) {
        const wrap = node("label", "", "form-check form-check-custom form-check-solid");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.className = "form-check-input";
        input.checked = checked;
        checks[key] = { input, chars };
        wrap.append(input, node("span", label, "form-check-label"));
        checkGroup.append(wrap);
      }
      row.append(checkGroup);
      body.insertBefore(row, actions);

      const generate = () => {
        clearNotice();
        try {
          const size = Number(length.value);
          if (!Number.isInteger(size) || size < 8 || size > 128)
            throw new Error(t("Độ dài phải từ 8–128.", "Length must be 8–128."));
          const selected = Object.values(checks).filter(item => item.input.checked);
          if (!selected.length)
            throw new Error(t("Hãy chọn ít nhất một nhóm ký tự.", "Select at least one character group."));
          const alphabet = selected.map(item => item.chars).join("");
          const result = [];
          for (const group of selected) {
            const b = randomBytes(1)[0];
            result.push(group.chars[b % group.chars.length]);
          }
          while (result.length < size) {
            const b = randomBytes(1)[0];
            result.push(alphabet[b % alphabet.length]);
          }
          for (let i = result.length - 1; i > 0; i--) {
            const j = randomBytes(1)[0] % (i + 1);
            [result[i], result[j]] = [result[j], result[i]];
          }
          show(result.join(""));
          notice(t("Đã tạo mật khẩu.", "Password generated."));
        } catch (error) {
          notice(error.message, true);
        }
      };

      const button = node("button", t("Tạo mật khẩu", "Generate password"), "btn btn-sm btn-primary");
      button.type = "button";
      button.addEventListener("click", generate);
      actions.append(
        button,
        App.actionMenu([{ label: t("Sao chép mật khẩu", "Copy password"), action: copy }], {
          label: t("Thao tác", "Actions")
        })
      );
      generate();
    }

    const decodeBase64Url = value => {
      const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
      const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
      const binary = atob(padded);
      const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    };

    function setupJwt() {
      title.append(
        node("h2", "JWT Decoder", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Decode Header/Payload JWT hoàn toàn trên trình duyệt. Công cụ không xác minh chữ ký.",
            "Decode JWT Header/Payload entirely in-browser. This tool does not verify the signature."
          ),
          "text-muted fs-7"
        )
      );
      const input = document.createElement("textarea");
      input.className = "form-control font-monospace";
      input.rows = 7;
      input.placeholder = "eyJhbGciOi... .eyJzdWIiOi... .signature";
      body.insertBefore(input, actions);

      const decode = () => {
        clearNotice();
        try {
          const parts = input.value.trim().split(".");
          if (parts.length !== 3) throw new Error(t("JWT phải có 3 phần.", "JWT must contain 3 parts."));
          const headerData = JSON.parse(decodeBase64Url(parts[0]));
          const payloadData = JSON.parse(decodeBase64Url(parts[1]));
          const timeInfo = {};
          for (const key of ["iat", "nbf", "exp"]) {
            if (Number.isFinite(payloadData[key])) {
              const date = new Date(payloadData[key] * 1000);
              timeInfo[key] = { unix: payloadData[key], iso: date.toISOString(), local: date.toLocaleString() };
            }
          }
          if (Number.isFinite(payloadData.exp)) timeInfo.expired = Date.now() >= payloadData.exp * 1000;
          show(
            JSON.stringify(
              {
                header: headerData,
                payload: payloadData,
                time: timeInfo,
                signature: parts[2],
                warning: t("Chưa xác minh chữ ký.", "Signature not verified.")
              },
              null,
              2
            )
          );
          notice(t("Đã decode JWT. Chữ ký chưa được xác minh.", "JWT decoded. Signature not verified."));
        } catch (error) {
          notice(error.message || t("JWT không hợp lệ.", "Invalid JWT."), true);
        }
      };

      const button = node("button", "Decode JWT", "btn btn-sm btn-primary");
      button.type = "button";
      button.addEventListener("click", decode);
      actions.append(
        button,
        App.actionMenu([{ label: t("Sao chép kết quả", "Copy result"), action: copy }], {
          label: t("Thao tác", "Actions")
        })
      );
    }

    if (tool === "hash-generator") setupHash();
    else if (tool === "uuid-generator") setupUuid();
    else if (tool === "password-generator") setupPassword();
    else if (tool === "jwt-decoder") setupJwt();
  }

  window.SecurityClientTools = { init };
})();
