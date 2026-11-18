/* Media P2: QR / WiFi QR / phone formatting and explicit-permission camera recorder. */
(function (global) {
  "use strict";
  const make = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  function init(root, id) {
    if (!root || root.dataset.mediaReady) return;
    root.dataset.mediaReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;
    const vi = root.dataset.lang === "vi",
      t = (a, b) => (vi ? a : b);
    const card = make("section", undefined, "card border"),
      header = make("h2", id.replace(/-/g, " "), "card-header fs-4 fw-bold"),
      body = make("div", undefined, "card-body"),
      notice = make(
        "p",
        t("Xử lý trong browser, không tải lên máy chủ.", "Browser-local processing, no uploads."),
        "small text-muted"
      );
    const input = make("textarea", undefined, "form-control font-monospace");
    input.rows = 5;
    const run = make("button", t("Chạy", "Run"), "btn btn-sm btn-primary");
    run.type = "button";
    const stop = make("button", t("Dừng", "Stop"), "btn btn-sm btn-light-danger");
    stop.type = "button";
    const download = make("button", t("Tải tệp", "Download"), "btn btn-sm btn-light");
    download.type = "button";
    download.disabled = true;
    const action = make("div", undefined, "d-flex flex-wrap gap-2 my-3");
    action.append(run, stop, download);
    const status = make("p", undefined, "small text-muted");
    status.setAttribute("role", "status");
    const output = make("textarea", undefined, "form-control font-monospace");
    output.readOnly = true;
    output.rows = 6;
    const preview = make("div", undefined, "mt-3");
    body.append(notice, input, action, status, output, preview);
    card.append(header, body);
    mount.replaceChildren(card);
    let blob = null,
      uri = null,
      stream = null,
      recorder = null,
      timeout = null,
      sequence = 0;
    const vendor = global.DeveloperToolboxP2MediaVendor;
    function cleanupUri() {
      if (uri) {
        URL.revokeObjectURL(uri);
        uri = null;
      }
      preview.replaceChildren();
    }
    function dispose() {
      sequence++;
      if (timeout) clearTimeout(timeout);
      timeout = null;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {}
      }
      if (stream) {
        stream.getTracks().forEach(track => track.stop());
        stream = null;
      }
      cleanupUri();
    }
    function error(e) {
      status.className = "small text-danger";
      status.textContent = e?.message || String(e);
    }
    function showSvg(svg, filename) {
      cleanupUri();
      blob = new Blob([svg], { type: "image/svg+xml" });
      uri = URL.createObjectURL(blob);
      const img = make("img");
      img.src = uri;
      img.alt = "Generated QR Code";
      img.className = "img-fluid border rounded";
      preview.append(img);
      output.value = svg;
      download.disabled = false;
      download.dataset.filename = filename;
      status.className = "small text-muted";
      status.textContent = t("Đã tạo SVG.", "SVG generated.");
    }
    const rowOptions = make("div", undefined, "d-flex gap-3 flex-wrap mt-3");
    if (id === "qr-code") {
      input.value = "https://quangit.pro";
      notice.textContent = t(
        "Tạo mã QR ngoại tuyến từ văn bản hoặc URL; giới hạn 2.000 ký tự.",
        "Generate QR Code locally from text or a URL; max 2,000 characters."
      );
      stop.hidden = true;
      run.addEventListener("click", async () => {
        run.disabled = true;
        try {
          if (!vendor) throw Error("QR vendor unavailable.");
          showSvg(await vendor.qrSvg(input.value), "qr-code.svg");
        } catch (e) {
          error(e);
        } finally {
          run.disabled = false;
        }
      });
    } else if (id === "wifi-qr") {
      input.hidden = true;
      stop.hidden = true;
      output.rows = 3;
      notice.textContent = t(
        "Mã QR WiFi có thể chứa mật khẩu mạng. Giữ ảnh an toàn, không chia sẻ công khai.",
        "WiFi QR contains your network password. Do not distribute the QR publicly."
      );
      const ssid = make("input", undefined, "form-control"),
        password = make("input", undefined, "form-control");
      ssid.value = "QuangIT-WiFi";
      password.type = "password";
      password.autocomplete = "off";
      const ssidLabel = make("label", "SSID", "form-label d-block"),
        passLabel = make("label", t("Mật khẩu", "Password"), "form-label d-block");
      ssidLabel.append(ssid);
      passLabel.append(password);
      const auth = make("select", undefined, "form-select form-select-sm");
      for (const val of ["WPA", "WEP", "nopass"]) {
        const option = make("option", val);
        option.value = val;
        auth.append(option);
      }
      const hidden = make("input");
      hidden.type = "checkbox";
      const hiddenLabel = make("label", t("Mạng ẩn", "Hidden network"), "form-check-label");
      hiddenLabel.prepend(hidden);
      rowOptions.append(ssidLabel, passLabel, auth, hiddenLabel);
      body.insertBefore(rowOptions, action);
      run.addEventListener("click", async () => {
        run.disabled = true;
        try {
          if (!vendor) throw Error("QR vendor unavailable.");
          const code = vendor.wifiPayload({
            ssid: ssid.value,
            password: password.value,
            auth: auth.value,
            hidden: hidden.checked
          });
          showSvg(await vendor.qrSvg(code), "wifi-qr.svg");
          output.value = t(
            "Mã QR đã tạo. Nội dung bao gồm SSID và mật khẩu (không hiển thị văn bản).",
            "QR generated. Payload includes SSID and password (not displayed as text)."
          );
        } catch (e) {
          error(e);
        } finally {
          run.disabled = false;
        }
      });
    } else if (id === "phone-parser") {
      input.value = "0912345678";
      stop.hidden = true;
      download.hidden = true;
      notice.textContent = t(
        "Phân tích cú pháp số điện thoại ngoại tuyến; không kiểm tra số còn hoạt động.",
        "Offline phone-number syntax, not number ownership/active status."
      );
      const countries = ["VN", "US", "GB", "SG", "FR", "DE", "JP", "AU", "IN"];
      const country = make("select", undefined, "form-select form-select-sm mb-3");
      for (const value of countries) {
        const o = make("option", value);
        o.value = value;
        country.append(o);
      }
      body.insertBefore(country, action);
      run.addEventListener("click", () => {
        try {
          if (!vendor) throw Error("Phone parser unavailable.");
          output.value = JSON.stringify(vendor.phone(input.value, country.value), null, 2);
          status.className = "small text-muted";
          status.textContent = t("Đã phân tích.", "Parsed.");
        } catch (e) {
          error(e);
        }
      });
    } else if (id === "camera-recorder") {
      input.hidden = true;
      output.hidden = true;
      notice.textContent = t(
        "Chỉ bật camera sau khi nhấn Bắt đầu và browser cho phép. Tối đa 60 giây; video lưu cục bộ, không tải lên server.",
        "Camera starts only after your click and browser permission. Up to 60 seconds; video is local and never uploaded."
      );
      run.textContent = t("Bắt đầu quay", "Start recording");
      stop.disabled = true;
      download.disabled = true;
      const audio = make("input");
      audio.type = "checkbox";
      const audioLabel = make("label", t("Ghi cả âm thanh", "Record microphone too"), "form-check-label mb-3");
      audioLabel.prepend(audio);
      body.insertBefore(audioLabel, action);
      const video = make("video");
      video.muted = true;
      video.autoplay = true;
      video.playsInline = true;
      video.controls = false;
      video.style.maxWidth = "100%";
      video.style.maxHeight = "320px";
      preview.append(video);
      run.addEventListener("click", async () => {
        if (stream || recorder) {
          error(new Error("Recording already active."));
          return;
        }
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
          error(new Error("Camera/MediaRecorder not supported."));
          return;
        }
        run.disabled = true;
        const task = ++sequence;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: audio.checked });
          if (!root.isConnected || task !== sequence) {
            stream.getTracks().forEach(x => x.stop());
            stream = null;
            return;
          }
          video.srcObject = stream;
          await video.play().catch(() => {});
          const chunks = [],
            type = MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
              ? "video/webm;codecs=vp8,opus"
              : "video/webm";
          recorder = new MediaRecorder(stream, { mimeType: type });
          recorder.ondataavailable = e => {
            if (e.data?.size) chunks.push(e.data);
          };
          recorder.onstop = () => {
            if (stream) {
              stream.getTracks().forEach(x => x.stop());
              stream = null;
            }
            if (!root.isConnected || task !== sequence) return;
            video.srcObject = null;
            blob = new Blob(chunks, { type: recorder.mimeType || "video/webm" });
            download.disabled = !blob.size;
            status.textContent = t("Đã dừng quay. Tải video xuống để lưu.", "Recording stopped; download to save.");
            stop.disabled = true;
            run.disabled = false;
            if (timeout) clearTimeout(timeout);
            timeout = null;
            recorder = null;
          };
          recorder.start(1000);
          stop.disabled = false;
          status.textContent = t("Đang ghi hình...", "Recording...");
          timeout = setTimeout(() => {
            if (recorder?.state === "recording") recorder.stop();
          }, 60000);
        } catch (e) {
          if (stream) {
            stream.getTracks().forEach(x => x.stop());
            stream = null;
          }
          error(e);
          run.disabled = false;
          stop.disabled = true;
        }
      });
      stop.addEventListener("click", () => {
        if (recorder?.state === "recording") recorder.stop();
      });
    }
    download.addEventListener("click", () => {
      if (!blob) return;
      if (id === "camera-recorder") {
        const href = URL.createObjectURL(blob),
          a = make("a");
        a.href = href;
        a.download = "quangit-camera.webm";
        a.click();
        setTimeout(() => URL.revokeObjectURL(href), 2000);
      } else {
        const a = make("a");
        a.href = uri;
        a.download = download.dataset.filename || "quangit-qr.svg";
        a.click();
      }
    });
    if (global.MutationObserver) {
      const obs = new MutationObserver(() => {
        if (!root.isConnected) {
          dispose();
          obs.disconnect();
        }
      });
      obs.observe(document.body, { childList: true, subtree: true });
    }
  }
  global.DeveloperToolboxP2MediaViews = { init };
})(window);
