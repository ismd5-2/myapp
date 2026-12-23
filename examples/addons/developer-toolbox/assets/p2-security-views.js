/* P2 security views. No password, mnemonic, secret or private key is persisted or sent to a server. */
(function (global) {
  "use strict";
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const samples = {
    "token-generator": "32",
    encryption: "Xin chào ISMD5!",
    "hmac-generator": "ISMD5 message",
    "password-strength": "",
    bip39: "",
    "rsa-keypair": "",
    "pdf-signature-checker": "",
    "otp-generator": ""
  };
  function init(root, id) {
    if (!root || root.dataset.securityReady) return;
    root.dataset.securityReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;
    const vi = root.dataset.lang === "vi",
      t = (a, b) => (vi ? a : b);
    const card = node("section", undefined, "dt-form"),
      fields = node("div", undefined, "dt-fields");
    const body = node("div", undefined, "dt-source"),
      notice = node(
        "p",
        t(
          "Dữ liệu nhạy cảm chỉ được xử lý trong trình duyệt, không lưu lại hoặc gửi lên máy chủ.",
          "Browser-local operations; sensitive inputs are not submitted or stored."
        ),
        "small text-muted"
      );
    // Native password inputs mask secrets across browsers; -webkit-text-security
    // on a textarea is non-standard and may reveal plaintext in Firefox.
    const passwordInput = ["bcrypt-tool", "password-strength", "otp-generator"].includes(id);
    const input = node(passwordInput ? "input" : "textarea", undefined, "form-control font-monospace");
    if (passwordInput) {
      input.type = "password";
      input.autocomplete = id === "otp-generator" ? "off" : "new-password";
    } else {
      input.rows = 5;
      input.autocomplete = "off";
    }
    input.value = samples[id] || "";
    input.spellcheck = false;
    const inputLab = node("label", t("Đầu vào", "Input"), "form-label fw-semibold d-block");
    inputLab.append(input);
    const selections = node("div", undefined, "d-flex gap-3 flex-wrap mb-3");
    const opts = {};
    function select(label, items, selected) {
      const lab = node("label", label, "form-label small d-block"),
        s = node("select", undefined, "form-select form-select-sm");
      for (const x of items) {
        const option = node("option", x);
        option.value = x;
        s.append(option);
      }
      s.value = selected || items[0];
      lab.append(s);
      selections.append(lab);
      return s;
    }
    const secret = node("input", undefined, "form-control"),
      secretLab = node("label", t("Khóa / mật khẩu", "Key / passphrase"), "form-label fw-semibold d-block");
    secret.type = "password";
    secret.autocomplete = "new-password";
    secret.spellcheck = false;
    secretLab.append(secret);
    const aux = node("textarea", undefined, "form-control font-monospace"),
      auxLab = node("label", t("Bcrypt hash hiện có", "Existing bcrypt hash"), "form-label fw-semibold d-block");
    aux.rows = 3;
    aux.autocomplete = "off";
    auxLab.append(aux);
    const file = node("input", undefined, "form-control form-control-sm");
    file.type = "file";
    file.accept = ".pdf,application/pdf";
    const fileLab = node(
      "label",
      t("Chọn PDF (tối đa 20 MiB)", "Choose PDF (max 20 MiB)"),
      "form-label fw-semibold d-block"
    );
    fileLab.append(file);
    const run = node("button", t("Chạy", "Run"), "btn btn-sm btn-primary");
    run.type = "button";
    const copy = node("button", t("Sao chép", "Copy"), "btn btn-sm btn-light");
    copy.type = "button";
    const clear = node("button", t("Xóa dữ liệu", "Clear data"), "btn btn-sm btn-light-danger");
    clear.type = "button";
    const generate = node("button", t("Tạo khóa bí mật mới", "Generate secret"), "btn btn-sm btn-light-primary");
    generate.type = "button";
    generate.hidden = true;
    const actions = node("div", undefined, "d-flex gap-2 flex-wrap my-3");
    actions.append(run, generate, copy, clear);
    const status = node("p", undefined, "small text-muted");
    status.setAttribute("role", "status");
    const output = node("textarea", undefined, "form-control font-monospace");
    output.rows = 11;
    output.readOnly = true;
    output.spellcheck = false;
    const outLab = node("label", t("Kết quả", "Output"), "form-label fw-semibold d-block");
    outLab.append(output);
    body.append(inputLab, selections, secretLab, auxLab, fileLab, actions, status);
    outLab.classList.add("dt-result");
    output.placeholder = t("Kết quả sẽ hiện ở đây", "Results will appear here");
    fields.append(body, outLab);
    card.append(notice, fields);
    mount.replaceChildren(card);
    const secure = global.DeveloperToolboxP2Security,
      vendor = global.DeveloperToolboxP2SecurityVendor;
    let mode = null,
      algorithm = null,
      length = null,
      sequence = 0;
    auxLab.hidden = true;
    fileLab.hidden = true;
    secretLab.hidden = true;
    switch (id) {
      case "token-generator":
        inputLab.firstChild.textContent = t("Độ dài (byte)", "Length (bytes)");
        input.inputMode = "numeric";
        input.rows = 1;
        run.textContent = t("Tạo token", "Generate token");
        output.rows = 5;
        mode = select(t("Định dạng", "Format"), ["hex", "base64url"]);
        notice.textContent = t(
          "Chọn từ 8 đến 256 byte. Trình duyệt tạo token ngẫu nhiên ngay trên thiết bị.",
          "Choose 8 to 256 bytes. Your browser generates a secure random token on this device."
        );
        break;
      case "bcrypt-tool":
        mode = select(t("Thao tác", "Operation"), ["hash", "verify"]);
        length = select("Cost", ["8", "9", "10", "11", "12"], "10");
        inputLab.firstChild.textContent = t("Mật khẩu", "Password");
        auxLab.hidden = false;
        notice.textContent = t(
          "Bcrypt chỉ dùng cục bộ. Mật khẩu dài có thể bị cắt ở giới hạn 72 byte của bcrypt.",
          "Local bcrypt. Original bcrypt hashes use only the first 72 UTF-8 password bytes."
        );
        break;
      case "ulid-generator":
        inputLab.hidden = true;
        break;
      case "encryption":
        secretLab.hidden = false;
        mode = select(t("Chế độ", "Mode"), ["encrypt", "decrypt"]);
        notice.textContent = t(
          "AES-256-GCM; PBKDF2-SHA256 310.000 vòng, salt và IV ngẫu nhiên. Không lưu passphrase.",
          "AES-256-GCM with PBKDF2-SHA256 310,000 iterations and random salt/IV. No passphrase storage."
        );
        break;
      case "bip39":
        mode = select(t("Chế độ", "Mode"), ["generate", "validate"]);
        length = select("Entropy bits", ["128", "160", "192", "224", "256"], "128");
        notice.textContent = t(
          "Chỉ dùng cho kiểm thử! Không nhập recovery phrase ví thật vào website. Không tạo ví hoặc gửi dữ liệu.",
          "TESTING ONLY. Never enter a funded wallet recovery phrase on a website. No wallet or network calls."
        );
        break;
      case "hmac-generator":
        secretLab.hidden = false;
        algorithm = select("Hash", ["SHA-256", "SHA-384", "SHA-512"]);
        break;
      case "rsa-keypair":
        inputLab.hidden = true;
        length = select("RSA bits", ["2048", "3072"], "2048");
        notice.textContent = t(
          "Khóa riêng sẽ hiển thị trong kết quả. Không tải lên server. Bảo vệ khóa riêng.",
          "Private key will be shown in output; protect it. No server upload."
        );
        break;
      case "password-strength":
        inputLab.firstChild.textContent = t("Mật khẩu để đánh giá", "Password to assess");
        notice.textContent = t(
          "Đánh giá sức mạnh offline với từ điển; KHÔNG kiểm tra mật khẩu từng bị rò rỉ.",
          "Offline dictionary-based strength estimate. Does NOT check known breaches."
        );
        break;
      case "pdf-signature-checker":
        inputLab.hidden = true;
        fileLab.hidden = false;
        notice.textContent = t(
          "CHỈ KIỂM TRA CẤU TRÚC ByteRange; KHÔNG xác minh chữ ký số, chứng thư hoặc chuỗi tin cậy.",
          "ByteRange structure INSPECTION ONLY. Does NOT validate cryptographic signatures or certificates."
        );
        break;
      case "otp-generator":
        inputLab.firstChild.textContent = t("Base32 secret", "Base32 secret");
        generate.hidden = false;
        algorithm = select("Hash", ["SHA-1", "SHA-256", "SHA-512"]);
        length = select("Digits", ["6", "8"], "6");
        notice.textContent = t(
          "TOTP RFC 6238, chu kỳ 30 giây. Không lưu secret. Mã phụ thuộc đồng hồ thiết bị.",
          "TOTP RFC 6238, 30-second step. Secret not stored. Codes depend on device time."
        );
        break;
      default:
        notice.textContent = t("Không hỗ trợ công cụ này.", "Unsupported security tool.");
    }
    function show(value) {
      output.value = typeof value === "string" ? value : JSON.stringify(value, null, 2);
      status.className = "small text-muted";
      status.textContent = t("Xử lý thành công.", "Completed.");
    }
    function fail(e) {
      output.value = "";
      status.className = "small text-danger";
      status.textContent = e?.message || String(e);
    }
    run.addEventListener("click", async () => {
      const task = ++sequence;
      run.disabled = true;
      output.value = "";
      status.className = "small text-muted";
      status.textContent = t("Đang xử lý...", "Processing...");
      try {
        let value;
        if (!secure) throw Error("Security engine unavailable.");
        switch (id) {
          case "token-generator":
            value = secure.token(Number(input.value), mode.value);
            break;
          case "bcrypt-tool":
            if (!vendor) throw Error("Bcrypt engine unavailable.");
            if (mode.value === "hash")
              value = {
                hash: await vendor.hash(input.value, Number(length.value)),
                cost: Number(length.value),
                warning: "Protect passwords; bcrypt uses the first 72 bytes."
              };
            else value = { matches: await vendor.compare(input.value, aux.value) };
            break;
          case "ulid-generator":
            if (!vendor) throw Error("ULID engine unavailable.");
            value = { ulid: vendor.ulidGenerate() };
            break;
          case "encryption":
            if (mode.value === "encrypt") value = await secure.encrypt(input.value, secret.value);
            else value = await secure.decrypt(input.value, secret.value);
            break;
          case "bip39":
            if (!vendor) throw Error("BIP39 engine unavailable.");
            value =
              mode.value === "generate"
                ? {
                    mnemonic: vendor.mnemonic(Number(length.value)),
                    words: (Number(length.value) / 32) * 3,
                    warning: "TESTING ONLY. Never use an online phrase to secure real funds."
                  }
                : vendor.validate(input.value);
            break;
          case "hmac-generator":
            value = await secure.hmac(input.value, secret.value, algorithm.value);
            break;
          case "rsa-keypair":
            value = await secure.rsaKeypair(Number(length.value));
            break;
          case "password-strength":
            if (!vendor) throw Error("Password estimator unavailable.");
            value = await vendor.strength(input.value);
            break;
          case "pdf-signature-checker": {
            const f = file.files?.[0];
            if (!f) throw Error("Choose a PDF file.");
            if (f.size > 20 * 1024 * 1024) throw Error("PDF size exceeds 20 MiB.");
            value = secure.pdfSignatureInspect(new Uint8Array(await f.arrayBuffer()));
            break;
          }
          case "otp-generator":
            value = await secure.totp(input.value, Date.now(), Number(length.value), algorithm.value);
            break;
          default:
            throw Error("Unsupported security tool.");
        }
        if (task === sequence && root.isConnected) show(value);
      } catch (e) {
        if (task === sequence && root.isConnected) fail(e);
      } finally {
        if (task === sequence && root.isConnected) run.disabled = false;
      }
    });
    generate.addEventListener("click", () => {
      try {
        input.value = secure.otpSecret().base32;
        output.value = "";
        status.textContent = t("Đã tạo secret mới. Hãy bảo vệ nó.", "New secret generated. Keep it safe.");
      } catch (e) {
        fail(e);
      }
    });
    copy.addEventListener("click", async () => {
      if (!output.value) return;
      try {
        await navigator.clipboard.writeText(output.value);
        status.textContent = t("Đã sao chép.", "Copied.");
      } catch (e) {
        fail(e);
      }
    });
    clear.addEventListener("click", () => {
      sequence++;
      // Pending async results are stale after Clear; allow a fresh run immediately.
      run.disabled = false;
      input.value = "";
      secret.value = "";
      aux.value = "";
      file.value = "";
      output.value = "";
      status.textContent = t("Đã xóa các trường trên màn hình.", "Form values cleared.");
    });
    if (global.MutationObserver) {
      const obs = new MutationObserver(() => {
        if (!root.isConnected) {
          sequence++;
          input.value = "";
          secret.value = "";
          aux.value = "";
          file.value = "";
          output.value = "";
          obs.disconnect();
        }
      });
      obs.observe(document.body, { childList: true, subtree: true });
    }
  }
  global.DeveloperToolboxP2SecurityViews = { init };
})(window);
