/** Public landing page for QR Studio dynamic codes. */
(() => {
  function init() {
    const root = document.querySelector("[data-public-qr]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    const vi = document.documentElement.lang === "vi";
    const tr = (vn, en) => (vi ? vn : en);
    const stateBox = root.querySelector("[data-qr-state]");
    const content = root.querySelector("[data-qr-content]");
    const loading = root.querySelector("[data-qr-loading]");
    const body = root.querySelector("[data-qr-body]");
    const publicId = root.dataset.publicId;
    const state = root.dataset.state;

    const stateText = {
      disabled: tr("Mã QR hiện đang tạm tắt.", "This QR code is currently disabled."),
      scheduled: tr("Mã QR chưa tới thời gian hoạt động.", "This QR code is not active yet."),
      expired: tr("Mã QR đã hết thời gian hoạt động.", "This QR code has expired."),
      exhausted: tr("Mã QR đã đạt giới hạn lượt quét.", "This QR code reached its scan limit.")
    };
    if (state !== "active") {
      stateBox.textContent = stateText[state] || tr("Mã QR không khả dụng.", "This QR code is unavailable.");
      return;
    }

    const node = (tag, text = "", classes = "") => {
      const item = document.createElement(tag);
      item.className = classes;
      item.textContent = text;
      return item;
    };
    const action = (label, href, style = "primary") => {
      const link = node("a", label, "btn btn-sm btn-" + style);
      link.href = href;
      link.target = href.startsWith("http") ? "_blank" : "";
      if (link.target) link.rel = "noopener";
      return link;
    };
    const fileSize = bytes => {
      const value = Number(bytes || 0);
      if (value < 1024) return value + " B";
      if (value < 1024 * 1024) return (value / 1024).toFixed(1) + " KB";
      return (value / 1024 / 1024).toFixed(1) + " MB";
    };
    const copy = async value => {
      if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
      const textarea = document.createElement("textarea");
      textarea.value = value;
      document.body.append(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    };
    const copyButton = value => {
      const button = node("button", tr("Sao chép", "Copy"), "btn btn-sm btn-light-primary");
      button.type = "button";
      button.addEventListener("click", async () => {
        await copy(value);
        const old = button.textContent;
        button.textContent = tr("Đã sao chép", "Copied");
        setTimeout(() => (button.textContent = old), 1200);
      });
      return button;
    };

    function renderMarkdown(value, host) {
      const lines = String(value || "").split("\n");
      let list = null;
      const inline = (text, parent) => {
        const pattern = /(https?:\/\/[^\s]+)|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
        let last = 0;
        let match;
        while ((match = pattern.exec(text))) {
          if (match.index > last) parent.append(document.createTextNode(text.slice(last, match.index)));
          if (match[1]) {
            const link = document.createElement("a");
            link.href = match[1];
            link.target = "_blank";
            link.rel = "noopener";
            link.textContent = match[1];
            parent.append(link);
          } else if (match[2]) {
            const strong = document.createElement("strong");
            strong.textContent = match[2];
            parent.append(strong);
          } else {
            const em = document.createElement("em");
            em.textContent = match[3];
            parent.append(em);
          }
          last = pattern.lastIndex;
        }
        if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
      };
      for (const line of lines) {
        const bullet = /^\s*[-*]\s+(.+)/.exec(line);
        if (bullet) {
          if (!list) {
            list = document.createElement("ul");
            list.className = "mb-3";
            host.append(list);
          }
          const li = document.createElement("li");
          inline(bullet[1], li);
          list.append(li);
          continue;
        }
        list = null;
        const p = node("p", "", "text-gray-800 fs-5 lh-lg mb-3");
        inline(line, p);
        host.append(p);
      }
    }

    function renderFile(file, label) {
      const card = node(
        "div",
        "",
        "border rounded p-5 d-flex align-items-center justify-content-between gap-3 flex-wrap"
      );
      const info = node("div");
      info.append(
        node("div", file.name, "fw-bold text-gray-900"),
        node("div", fileSize(file.bytes), "text-muted fs-7")
      );
      card.append(info, action(label, file.url, "primary"));
      body.append(card);
    }

    function render(data) {
      body.replaceChildren();
      const type = data.type;
      const value = data.content || {};
      const urlTypes = new Set([
        "link",
        "google-docs",
        "google-drive",
        "google-forms",
        "google-sheets",
        "google-reviews",
        "instagram",
        "facebook",
        "telegram",
        "tiktok",
        "x",
        "youtube",
        "spotify",
        "linkedin",
        "paypal"
      ]);

      if (urlTypes.has(type)) {
        body.append(node("p", tr("Liên kết đích:", "Destination:"), "text-muted mb-2"));
        body.append(node("div", value.url || "", "fw-semibold text-primary text-break mb-5"));
        body.append(action(tr("Mở liên kết", "Open link"), value.url || "#"));
      } else if (["pdf", "pdf-menu", "audio", "pptx", "video"].includes(type) && value.file) {
        renderFile(value.file, tr("Mở / tải tệp", "Open / download"));
        if (type === "audio") {
          const audio = document.createElement("audio");
          audio.controls = true;
          audio.className = "w-100 mt-5";
          audio.src = value.file.url;
          body.append(audio);
        }
        if (type === "video") {
          const video = document.createElement("video");
          video.controls = true;
          video.className = "w-100 rounded mt-5";
          video.src = value.file.url;
          body.append(video);
        }
      } else if (type === "image") {
        const row = node("div", "", "row g-4");
        for (const file of value.files || []) {
          const col = node("div", "", "col-12 col-md-6");
          const link = document.createElement("a");
          link.href = file.url;
          link.target = "_blank";
          link.rel = "noopener";
          const image = document.createElement("img");
          image.src = file.url;
          image.alt = file.name;
          image.className = "img-fluid w-100 rounded border";
          image.style.maxHeight = "520px";
          image.style.objectFit = "contain";
          link.append(image);
          col.append(link);
          row.append(col);
        }
        body.append(row);
      } else if (type === "text") {
        renderMarkdown(value.text || "", body);
      } else if (type === "map") {
        const url = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(value.query || "");
        body.append(node("div", value.query || "", "fs-5 fw-semibold mb-5"), action(tr("Mở bản đồ", "Open map"), url));
      } else if (type === "wifi") {
        const grid = node("div", "", "row g-4 mb-5");
        for (const [label, text] of [
          [tr("Tên Wi-Fi", "Wi-Fi name"), value.ssid],
          [tr("Bảo mật", "Security"), value.encryption],
          [tr("Mật khẩu", "Password"), value.password || tr("Không có", "None")]
        ]) {
          const col = node("div", "", "col-12 col-md-4");
          col.append(node("div", label, "text-muted fs-7"), node("div", text || "", "fw-semibold text-break"));
          grid.append(col);
        }
        const wifi =
          "WIFI:T:" +
          (value.encryption || "WPA") +
          ";S:" +
          (value.ssid || "") +
          ";P:" +
          (value.password || "") +
          ";H:" +
          (value.hidden ? "true" : "false") +
          ";;";
        body.append(grid, copyButton(wifi));
      } else if (type === "whatsapp") {
        const digits = String(value.phone || "").replace(/\D/g, "");
        const url = "https://wa.me/" + digits + (value.message ? "?text=" + encodeURIComponent(value.message) : "");
        if (value.message) body.append(node("p", value.message, "text-gray-800 fs-5 mb-5"));
        body.append(action(tr("Mở WhatsApp", "Open WhatsApp"), url));
      } else if (type === "application") {
        const actions = node("div", "", "d-flex flex-wrap gap-2");
        if (value.appStore) actions.append(action("App Store", value.appStore));
        if (value.googlePlay) actions.append(action("Google Play", value.googlePlay));
        if (value.other) actions.append(action(tr("Nền tảng khác", "Other platform"), value.other, "light-primary"));
        body.append(actions);
      } else if (type === "phone") {
        if (value.message) body.append(node("p", value.message, "fs-5 text-gray-800 mb-5"));
        body.append(action(tr("Gọi ngay", "Call now"), "tel:" + encodeURIComponent(value.phone || "")));
      } else if (type === "email") {
        const href =
          "mailto:" +
          encodeURIComponent(value.email || "") +
          "?subject=" +
          encodeURIComponent(value.subject || "") +
          "&body=" +
          encodeURIComponent(value.body || "");
        if (value.subject) body.append(node("h2", value.subject, "fs-4 mb-3"));
        if (value.body) body.append(node("p", value.body, "fs-5 text-gray-800 mb-5"));
        body.append(action(tr("Gửi email", "Send email"), href));
      } else if (type === "sms") {
        if (value.message) body.append(node("p", value.message, "fs-5 text-gray-800 mb-5"));
        body.append(
          action(
            tr("Gửi SMS", "Send SMS"),
            "sms:" + encodeURIComponent(value.phone || "") + "?body=" + encodeURIComponent(value.message || "")
          )
        );
      } else if (type === "vcard") {
        const fields = [
          [tr("Họ tên", "Name"), value.name],
          [tr("Công ty", "Company"), value.company],
          [tr("Điện thoại", "Phone"), value.phone],
          ["Email", value.email],
          [tr("Website", "Website"), value.website],
          [tr("Địa chỉ", "Address"), value.address]
        ];
        const grid = node("div", "", "row g-3 mb-5");
        for (const [label, text] of fields) {
          if (!text) continue;
          const col = node("div", "", "col-12 col-md-6");
          col.append(node("div", label, "text-muted fs-7"), node("div", text, "fw-semibold text-break"));
          grid.append(col);
        }
        body.append(grid);
        const button = node("button", tr("Lưu danh bạ", "Save contact"), "btn btn-sm btn-primary");
        button.type = "button";
        button.addEventListener("click", () => {
          const lines = [
            "BEGIN:VCARD",
            "VERSION:3.0",
            "FN:" + (value.name || ""),
            value.company ? "ORG:" + value.company : "",
            value.phone ? "TEL:" + value.phone : "",
            value.email ? "EMAIL:" + value.email : "",
            value.website ? "URL:" + value.website : "",
            value.address ? "ADR:;;" + value.address.replace(/\n/g, " ") : "",
            value.note ? "NOTE:" + value.note.replace(/\n/g, "\\n") : "",
            "END:VCARD"
          ].filter(Boolean);
          const blob = new Blob([lines.join("\r\n")], { type: "text/vcard;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = (value.name || "contact").replace(/[^a-z0-9_-]+/gi, "-") + ".vcf";
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        });
        body.append(button);
      } else if (type === "event") {
        const fields = [
          [tr("Sự kiện", "Event"), value.title],
          [tr("Địa điểm", "Location"), value.location],
          [tr("Bắt đầu", "Starts"), value.startsAt ? new Date(value.startsAt).toLocaleString() : ""],
          [tr("Kết thúc", "Ends"), value.endsAt ? new Date(value.endsAt).toLocaleString() : ""]
        ];
        const grid = node("div", "", "row g-3 mb-5");
        for (const [label, text] of fields) {
          if (!text) continue;
          const col = node("div", "", "col-12 col-md-6");
          col.append(node("div", label, "text-muted fs-7"), node("div", text, "fw-semibold text-break"));
          grid.append(col);
        }
        body.append(grid);
        if (value.description) body.append(node("p", value.description, "text-gray-800 mb-5"));
        const actions = node("div", "", "d-flex flex-wrap gap-2");
        const calendar = node("button", tr("Thêm vào lịch", "Add to calendar"), "btn btn-sm btn-primary");
        calendar.type = "button";
        calendar.addEventListener("click", () => {
          const escapeIcs = text =>
            String(text || "")
              .replace(/\\/g, "\\\\")
              .replace(/\n/g, "\\n")
              .replace(/,/g, "\\,")
              .replace(/;/g, "\\;");
          const stamp = input =>
            new Date(input)
              .toISOString()
              .replace(/[-:]/g, "")
              .replace(/\.\d{3}Z$/, "Z");
          const lines = [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//QR Studio//Event//EN",
            "BEGIN:VEVENT",
            "UID:" + (data.publicId || "event") + "@qr",
            "DTSTAMP:" + stamp(new Date()),
            "DTSTART:" + stamp(value.startsAt),
            value.endsAt ? "DTEND:" + stamp(value.endsAt) : "",
            "SUMMARY:" + escapeIcs(value.title),
            value.location ? "LOCATION:" + escapeIcs(value.location) : "",
            value.description ? "DESCRIPTION:" + escapeIcs(value.description) : "",
            value.url ? "URL:" + value.url : "",
            "END:VEVENT",
            "END:VCALENDAR"
          ].filter(Boolean);
          const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = (value.title || "event").replace(/[^a-z0-9_-]+/gi, "-") + ".ics";
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        });
        actions.append(calendar);
        if (value.url) actions.append(action(tr("Mở website", "Open website"), value.url, "light-primary"));
        body.append(actions);
      } else {
        body.append(node("p", tr("Nội dung QR không được hỗ trợ.", "Unsupported QR content."), "text-muted"));
      }

      loading.classList.add("d-none");
      body.classList.remove("d-none");
    }

    fetch("/share/qr/" + encodeURIComponent(publicId) + "/data", {
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    })
      .then(async response => {
        const json = await response.json().catch(() => null);
        if (!response.ok || !json?.status) throw new Error(json?.message || "Unable to load");
        return json.data;
      })
      .then(render)
      .catch(error => {
        loading.classList.add("d-none");
        body.classList.remove("d-none");
        App.toast(error.message || tr("Không thể tải nội dung.", "Unable to load content."), true);
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
