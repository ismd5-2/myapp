/** QR Studio UI: generator, management, analytics, exports and online scanner. */
(() => {
  const TYPE_META = {
    link: ["Liên kết / URL", "Link / URL", "🔗"],
    pdf: ["PDF", "PDF", "📄"],
    image: ["Hình ảnh", "Images", "🖼️"],
    "pdf-menu": ["Menu PDF", "PDF Menu", "🍽️"],
    "google-docs": ["Google Docs", "Google Docs", "📝"],
    "google-drive": ["Google Drive", "Google Drive", "☁️"],
    "google-forms": ["Google Forms", "Google Forms", "📋"],
    "google-sheets": ["Google Sheets", "Google Sheets", "📊"],
    "google-reviews": ["Google Reviews", "Google Reviews", "⭐"],
    instagram: ["Instagram", "Instagram", "📷"],
    facebook: ["Facebook", "Facebook", "👥"],
    telegram: ["Telegram", "Telegram", "✈️"],
    tiktok: ["TikTok", "TikTok", "🎵"],
    x: ["X / Twitter", "X / Twitter", "𝕏"],
    youtube: ["YouTube", "YouTube", "▶️"],
    spotify: ["Spotify", "Spotify", "🎧"],
    linkedin: ["LinkedIn", "LinkedIn", "💼"],
    paypal: ["PayPal", "PayPal", "💳"],
    map: ["Bản đồ", "Map", "📍"],
    text: ["Văn bản", "Text", "✍️"],
    wifi: ["Wi-Fi", "Wi-Fi", "📶"],
    whatsapp: ["WhatsApp", "WhatsApp", "💬"],
    application: ["Ứng dụng", "Application", "📱"],
    audio: ["Âm thanh", "Audio", "🔊"],
    pptx: ["PowerPoint", "PowerPoint", "📽️"],
    phone: ["Điện thoại", "Phone", "☎️"],
    email: ["Email", "Email", "✉️"],
    sms: ["SMS", "SMS", "💬"],
    vcard: ["Danh thiếp vCard", "vCard", "👤"],
    event: ["Sự kiện / Lịch", "Event / Calendar", "📅"],
    video: ["Video", "Video", "🎬"]
  };
  const URL_TYPES = new Set([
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
  const FILE_TYPES = new Set(["pdf", "pdf-menu", "audio", "pptx", "video"]);
  const ACCEPT = {
    pdf: "application/pdf",
    "pdf-menu": "application/pdf",
    image: "image/jpeg,image/png,image/webp,image/gif",
    audio: "audio/*",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    video: "video/*"
  };
  const KIND = { pdf: "pdf", "pdf-menu": "pdf", image: "image", audio: "audio", pptx: "pptx", video: "video" };

  async function ensureRenderer(assetBase = "/api/addons/qr-studio/assets/assets") {
    if (window.QrStudioRender) return;
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = assetBase.replace(/\/$/, "") + "/qr-studio-render.js";
      script.addEventListener("load", resolve, { once: true });
      script.addEventListener("error", reject, { once: true });
      document.head.append(script);
    });
  }

  function csrf() {
    const match = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : document.querySelector('meta[name="csrf-token"]')?.content || "";
  }

  async function rawUpload(file, kind, apiBase = "/api/addons/qr-studio") {
    const response = await fetch(apiBase.replace(/\/$/, "") + "/files", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        "Content-Type": file.type || "application/octet-stream",
        "X-CSRF-Token": csrf(),
        "X-QR-File-Kind": kind,
        "X-QR-File-Name": encodeURIComponent(file.name || kind)
      },
      body: file
    });
    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.status) throw new Error(json?.message || "Upload failed");
    return json.data;
  }

  async function init(root) {
    if (!root || root.dataset.qrReady) return;
    root.dataset.qrReady = "1";
    const apiBase = root.dataset.apiBase || "/api/addons/qr-studio";
    const assetBase = root.dataset.assetBase || "/api/addons/qr-studio/assets/assets";
    const sharePrefix = root.dataset.sharePrefix || "/share/qr/";
    await ensureRenderer(assetBase);
    const host = root.querySelector("[data-addon-mount]");
    if (!host) return;
    const vi = root.dataset.lang === "vi";
    const tr = (vn, en) => (vi ? vn : en);
    const meta = type => TYPE_META[type] || [type, type, "▦"];
    const api = async (path, options = {}) => (await App.request(apiBase + path, options)).data;
    const node = (tag, text = "", classes = "") => {
      const item = document.createElement(tag);
      item.className = classes;
      item.textContent = text;
      return item;
    };
    const button = (label, classes, handler) => {
      const item = node("button", label, classes);
      item.type = "button";
      item.addEventListener("click", handler);
      return item;
    };

    host.innerHTML =
      '<div class="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6">' +
      '<div><h2 class="mb-1">' +
      tr("QR Studio", "QR Studio") +
      '</h2><div class="text-muted fs-7">' +
      tr("QR động, chỉnh sửa được và có thống kê lượt quét.", "Dynamic, editable QR codes with scan analytics.") +
      "</div></div>" +
      '<ul class="nav nav-pills nav-pills-custom gap-2" data-tabs>' +
      '<li class="nav-item"><button class="nav-link active btn btn-sm" data-tab="create">' +
      tr("Tạo QR", "Create") +
      '</button></li><li class="nav-item"><button class="nav-link btn btn-sm" data-tab="batch">' +
      tr("Hàng loạt", "Batch") +
      '</button></li><li class="nav-item"><button class="nav-link btn btn-sm" data-tab="manage">' +
      tr("Quản lý", "Manage") +
      '</button></li><li class="nav-item"><button class="nav-link btn btn-sm" data-tab="analytics">' +
      tr("Phân tích", "Analytics") +
      '</button></li><li class="nav-item"><button class="nav-link btn btn-sm" data-tab="scan">' +
      tr("Quét QR", "Scanner") +
      "</button></li></ul></div>" +
      '<div class="alert d-none" data-notice role="status"></div>' +
      '<div data-panel="create"></div><div class="d-none" data-panel="batch"></div>' +
      '<div class="d-none" data-panel="manage"></div><div class="d-none" data-panel="analytics"></div>' +
      '<div class="d-none" data-panel="scan"></div>';

    const notice = host.querySelector("[data-notice]");
    const panels = Object.fromEntries(
      Array.from(host.querySelectorAll("[data-panel]")).map(item => [item.dataset.panel, item])
    );
    let activeTab = "create";
    let statsGeneration = 0;
    const statsPagers = [];
    function stopStats() {
      statsGeneration++;
      for (const pager of statsPagers.splice(0)) pager.destroy();
    }
    App.onPageCleanup?.(stopStats);
    let selectedType = "link";
    let editing = null;
    let pendingFiles = [];
    let pendingLogo = null;
    let localLogoData = "";
    let sampleMatrix = null;
    let actualRender = null;
    let scanStream = null;
    let scanTimer = null;

    function show(message, danger = false, anchor = null) {
      if (anchor) return App.actionNotice(anchor, message, danger);
      return App.toast(message, danger);
    }
    function clearNotice() {
      notice.textContent = "";
      notice.className = "alert d-none mb-5";
    }
    function switchTab(name) {
      activeTab = name;
      for (const [key, panel] of Object.entries(panels)) panel.classList.toggle("d-none", key !== name);
      for (const tab of host.querySelectorAll("[data-tab]")) tab.classList.toggle("active", tab.dataset.tab === name);
      if (name !== "scan") stopScanner();
      if (name !== "analytics") stopStats();
      if (name !== "manage") {
        qrListGeneration++;
        qrListInfinite?.destroy();
        qrListInfinite = null;
      }
      if (name === "manage") refreshList();
    }
    host.querySelector("[data-tabs]").addEventListener("click", event => {
      const tab = event.target.closest("[data-tab]");
      if (tab) switchTab(tab.dataset.tab);
    });

    function currentDesign() {
      const panel = panels.create;
      return {
        foreground: panel.querySelector("[data-foreground]")?.value || "#000000",
        background: panel.querySelector("[data-background]")?.value || "#ffffff",
        pattern: panel.querySelector("[data-pattern]")?.value || "rounded",
        eye: panel.querySelector("[data-eye]")?.value || "rounded",
        frame: panel.querySelector("[data-frame]")?.value || "none",
        frameText: panel.querySelector("[data-frame-text]")?.value || "",
        logoMode: panel.querySelector("[data-logo-mode]")?.value || "none",
        logoFileId: editing?.design?.logoFileId || "",
        logoScale: Number(panel.querySelector("[data-logo-scale]")?.value || 0.2)
      };
    }

    function refreshPreview() {
      const preview = panels.create.querySelector("[data-preview]");
      if (!preview || !sampleMatrix) return;
      const design = currentDesign();
      const base = actualRender || {
        title: panels.create.querySelector("[data-title]")?.value || "QR",
        type: selectedType,
        matrix: sampleMatrix,
        logoData: ""
      };
      window.QrStudioRender.preview(
        {
          ...base,
          title: panels.create.querySelector("[data-title]")?.value || base.title || "QR",
          type: selectedType,
          design,
          logoData: design.logoMode === "custom" ? localLogoData || base.logoData || "" : ""
        },
        preview
      );
    }

    function typeLabel(type) {
      const item = meta(type);
      return vi ? item[0] : item[1];
    }

    function renderTypeGrid() {
      const grid = panels.create.querySelector("[data-type-grid]");
      grid.replaceChildren();
      for (const type of Object.keys(TYPE_META)) {
        const info = meta(type);
        const col = node("div", "", "col-6 col-md-4 col-xl-3");
        const item = node(
          "button",
          "",
          "btn btn-sm w-100 h-100 border d-flex align-items-center gap-2 text-start " +
            (type === selectedType ? "btn-light-primary border-primary" : "btn-light")
        );
        item.type = "button";
        const icon = node("span", info[2], "fs-3");
        const label = node("span", vi ? info[0] : info[1], "fw-semibold");
        item.append(icon, label);
        item.addEventListener("click", () => {
          if (selectedType === type) return;
          selectedType = type;
          pendingFiles = [];
          actualRender = editing?.type === type ? actualRender : null;
          renderTypeGrid();
          renderContentFields();
          refreshPreview();
        });
        col.append(item);
        grid.append(col);
      }
    }

    function field(name) {
      return panels.create.querySelector('[data-field="' + name + '"]');
    }

    function addMarkdownToolbar(hostElement, textarea) {
      const toolbar = node("div", "", "d-flex flex-wrap gap-2 mb-2");
      const insert = (before, after = before) => {
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const value = textarea.value;
        const selected = value.slice(start, end);
        textarea.value = value.slice(0, start) + before + selected + after + value.slice(end);
        textarea.focus();
        textarea.selectionStart = start + before.length;
        textarea.selectionEnd = start + before.length + selected.length;
      };
      toolbar.append(
        button("B", "btn btn-sm btn-light fw-bold", () => insert("**", "**")),
        button("I", "btn btn-sm btn-light fst-italic", () => insert("*", "*")),
        button(tr("Danh sách", "List"), "btn btn-sm btn-light", () => insert("- ", "")),
        button(tr("Link", "Link"), "btn btn-sm btn-light", () => insert("https://", ""))
      );
      hostElement.prepend(toolbar);
    }

    function renderContentFields() {
      const hostElement = panels.create.querySelector("[data-content-fields]");
      hostElement.replaceChildren();
      const current = editing?.type === selectedType ? editing.content || {} : {};
      const wrapper = node("div", "", "row g-4");

      const addInput = (label, name, type = "text", value = "", col = "col-12") => {
        const group = node("div", "", col);
        const labelNode = node("label", label, "form-label fw-semibold");
        const input = document.createElement("input");
        input.type = type;
        input.className = type === "checkbox" ? "form-check-input" : "form-control form-control-sm";
        input.dataset.field = name;
        if (type === "checkbox") input.checked = value === true;
        else input.value = value || "";
        group.append(labelNode, input);
        wrapper.append(group);
        return input;
      };
      const addTextarea = (label, name, value = "", rows = 5) => {
        const group = node("div", "", "col-12");
        group.append(node("label", label, "form-label fw-semibold"));
        const textarea = document.createElement("textarea");
        textarea.className = "form-control";
        textarea.rows = rows;
        textarea.dataset.field = name;
        textarea.value = value || "";
        group.append(textarea);
        wrapper.append(group);
        return { group, textarea };
      };

      if (URL_TYPES.has(selectedType)) {
        addInput(tr("Liên kết", "URL"), "url", "url", current.url);
      } else if (FILE_TYPES.has(selectedType)) {
        const group = node("div", "", "col-12");
        group.append(node("label", tr("Tệp", "File"), "form-label fw-semibold"));
        const input = document.createElement("input");
        input.type = "file";
        input.className = "form-control form-control-sm";
        input.accept = ACCEPT[selectedType];
        input.dataset.file = "single";
        input.addEventListener("change", () => (pendingFiles = Array.from(input.files || []).slice(0, 1)));
        group.append(input);
        if (current.fileId)
          group.append(
            node("div", tr("Để trống để giữ tệp hiện tại.", "Leave empty to keep the current file."), "form-text")
          );
        wrapper.append(group);
      } else if (selectedType === "image") {
        const group = node("div", "", "col-12");
        group.append(node("label", tr("Hình ảnh (tối đa 5)", "Images (up to 5)"), "form-label fw-semibold"));
        const input = document.createElement("input");
        input.type = "file";
        input.className = "form-control form-control-sm";
        input.accept = ACCEPT.image;
        input.multiple = true;
        input.dataset.file = "multi";
        input.addEventListener("change", () => (pendingFiles = Array.from(input.files || []).slice(0, 5)));
        group.append(input);
        if (current.fileIds?.length)
          group.append(
            node("div", tr("Để trống để giữ bộ ảnh hiện tại.", "Leave empty to keep current images."), "form-text")
          );
        wrapper.append(group);
      } else if (selectedType === "map") {
        addInput(tr("Địa chỉ / địa điểm", "Address / place"), "query", "text", current.query);
      } else if (selectedType === "text") {
        const item = addTextarea(tr("Nội dung", "Content"), "text", current.text, 9);
        item.textarea.maxLength = 10000;
        addMarkdownToolbar(item.group, item.textarea);
        item.group.append(
          node(
            "div",
            tr("Hỗ trợ **đậm**, *nghiêng*, danh sách và URL.", "Supports **bold**, *italic*, lists and URLs."),
            "form-text"
          )
        );
      } else if (selectedType === "wifi") {
        addInput("SSID", "ssid", "text", current.ssid, "col-md-6");
        const encryption = addInput(
          tr("Bảo mật", "Security"),
          "encryption",
          "text",
          current.encryption || "WPA",
          "col-md-3"
        );
        encryption.setAttribute("list", "qr-encryption");
        const dataList = document.createElement("datalist");
        dataList.id = "qr-encryption";
        for (const value of ["WPA", "WEP", "nopass"]) {
          const option = document.createElement("option");
          option.value = value;
          dataList.append(option);
        }
        wrapper.append(dataList);
        addInput(tr("Mật khẩu", "Password"), "password", "text", current.password, "col-md-6");
        const hidden = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-8 col-md-3");
        const check = document.createElement("input");
        check.type = "checkbox";
        check.className = "form-check-input";
        check.dataset.field = "hidden";
        check.checked = current.hidden === true;
        hidden.append(check, node("span", tr("Mạng ẩn", "Hidden network"), "form-check-label"));
        wrapper.append(hidden);
      } else if (selectedType === "whatsapp") {
        addInput(tr("Số điện thoại", "Phone"), "phone", "tel", current.phone, "col-md-5");
        addTextarea(tr("Tin nhắn", "Message"), "message", current.message, 4);
      } else if (selectedType === "application") {
        addInput("App Store", "appStore", "url", current.appStore);
        addInput("Google Play", "googlePlay", "url", current.googlePlay);
        addInput(tr("Nền tảng khác", "Other platform"), "other", "url", current.other);
      } else if (selectedType === "phone") {
        addInput(tr("Số điện thoại", "Phone"), "phone", "tel", current.phone, "col-md-6");
        addTextarea(tr("Lời chào", "Welcome message"), "message", current.message, 4);
      } else if (selectedType === "email") {
        addInput("Email", "email", "email", current.email, "col-md-6");
        addInput(tr("Chủ đề", "Subject"), "subject", "text", current.subject, "col-md-6");
        addTextarea(tr("Nội dung", "Body"), "body", current.body, 5);
      } else if (selectedType === "sms") {
        addInput(tr("Số điện thoại", "Phone"), "phone", "tel", current.phone, "col-md-6");
        addTextarea(tr("Tin nhắn", "Message"), "message", current.message, 5);
      } else if (selectedType === "vcard") {
        addInput(tr("Họ tên", "Name"), "name", "text", current.name, "col-md-6");
        addInput(tr("Công ty", "Company"), "company", "text", current.company, "col-md-6");
        addInput(tr("Điện thoại", "Phone"), "phone", "tel", current.phone, "col-md-6");
        addInput("Email", "email", "email", current.email, "col-md-6");
        addInput("Website", "website", "url", current.website, "col-md-6");
        addInput(tr("Địa chỉ", "Address"), "address", "text", current.address, "col-md-6");
        addTextarea(tr("Ghi chú", "Note"), "note", current.note, 4);
      } else if (selectedType === "event") {
        addInput(tr("Tên sự kiện", "Event title"), "title", "text", current.title, "col-md-6");
        addInput(tr("Địa điểm", "Location"), "location", "text", current.location, "col-md-6");
        addInput(
          tr("Bắt đầu", "Starts at"),
          "startsAt",
          "datetime-local",
          App.siteTime.localInput(current.startsAt),
          "col-md-6"
        );
        addInput(
          tr("Kết thúc", "Ends at"),
          "endsAt",
          "datetime-local",
          App.siteTime.localInput(current.endsAt),
          "col-md-6"
        );
        addInput(tr("Website sự kiện", "Event website"), "url", "url", current.url);
        addTextarea(tr("Mô tả", "Description"), "description", current.description, 5);
      }

      hostElement.append(wrapper);
    }

    function buildContent() {
      if (URL_TYPES.has(selectedType)) return { url: field("url")?.value.trim() || "" };
      if (FILE_TYPES.has(selectedType))
        return { fileId: editing?.type === selectedType ? editing.content?.fileId || "" : "" };
      if (selectedType === "image")
        return { fileIds: editing?.type === selectedType ? [...(editing.content?.fileIds || [])] : [] };
      if (selectedType === "map") return { query: field("query")?.value.trim() || "" };
      if (selectedType === "text") return { text: field("text")?.value || "" };
      if (selectedType === "wifi")
        return {
          ssid: field("ssid")?.value || "",
          password: field("password")?.value || "",
          encryption: field("encryption")?.value || "WPA",
          hidden: field("hidden")?.checked === true
        };
      if (selectedType === "whatsapp")
        return { phone: field("phone")?.value || "", message: field("message")?.value || "" };
      if (selectedType === "application")
        return {
          appStore: field("appStore")?.value || "",
          googlePlay: field("googlePlay")?.value || "",
          other: field("other")?.value || ""
        };
      if (selectedType === "phone")
        return { phone: field("phone")?.value || "", message: field("message")?.value || "" };
      if (selectedType === "email")
        return {
          email: field("email")?.value || "",
          subject: field("subject")?.value || "",
          body: field("body")?.value || ""
        };
      if (selectedType === "sms") return { phone: field("phone")?.value || "", message: field("message")?.value || "" };
      if (selectedType === "vcard")
        return {
          name: field("name")?.value || "",
          company: field("company")?.value || "",
          phone: field("phone")?.value || "",
          email: field("email")?.value || "",
          website: field("website")?.value || "",
          address: field("address")?.value || "",
          note: field("note")?.value || ""
        };
      if (selectedType === "event")
        return {
          title: field("title")?.value || "",
          location: field("location")?.value || "",
          startsAt: field("startsAt")?.value ? App.siteTime.inputISO(field("startsAt").value) : "",
          endsAt: field("endsAt")?.value ? App.siteTime.inputISO(field("endsAt").value) : "",
          url: field("url")?.value || "",
          description: field("description")?.value || ""
        };
      return {};
    }

    async function uploadPending(content, design, uploaded) {
      if (FILE_TYPES.has(selectedType) && pendingFiles[0]) {
        const file = await rawUpload(pendingFiles[0], KIND[selectedType], apiBase);
        uploaded.push(file._id);
        content.fileId = file._id;
      }
      if (selectedType === "image" && pendingFiles.length) {
        const ids = [];
        for (const pending of pendingFiles) {
          const file = await rawUpload(pending, "image", apiBase);
          uploaded.push(file._id);
          ids.push(file._id);
        }
        content.fileIds = ids;
      }
      if (design.logoMode === "custom" && pendingLogo) {
        const file = await rawUpload(pendingLogo, "logo", apiBase);
        uploaded.push(file._id);
        design.logoFileId = file._id;
      }
    }

    async function cleanupUploads(ids) {
      await Promise.all(
        ids.map(id => App.request(apiBase + "/files/" + encodeURIComponent(id), { method: "DELETE" }).catch(() => {}))
      );
    }

    function resetForm() {
      App.editors.close(panels.create);
      editing = null;
      selectedType = "link";
      pendingFiles = [];
      pendingLogo = null;
      localLogoData = "";
      actualRender = null;
      buildCreatePanel();
    }

    async function saveItem(event) {
      event.preventDefault();
      clearNotice();
      const form = event.currentTarget;
      const saveButton = form.querySelector("[data-save]");
      saveButton.disabled = true;
      const uploaded = [];
      try {
        const qrDesign = currentDesign();
        const value = buildContent();
        await uploadPending(value, qrDesign, uploaded);
        const payload = {
          title: form.querySelector("[data-title]").value.trim(),
          folder: form.querySelector("[data-folder]").value.trim(),
          customSlug: form.querySelector("[data-custom-slug]").value.trim(),
          type: selectedType,
          content: value,
          design: qrDesign,
          active: form.querySelector("[data-active]").checked,
          startsAt: form.querySelector("[data-starts]").value
            ? App.siteTime.inputISO(form.querySelector("[data-starts]").value)
            : null,
          expiresAt: form.querySelector("[data-expires]").value
            ? App.siteTime.inputISO(form.querySelector("[data-expires]").value)
            : null,
          maxScans: form.querySelector("[data-max-scans]").value || null
        };
        const result = editing
          ? await api("/items/" + encodeURIComponent(editing._id), { method: "PUT", body: payload })
          : await api("/items", { method: "POST", body: payload });
        editing = result;
        selectedType = result.type;
        pendingFiles = [];
        pendingLogo = null;
        localLogoData = "";
        actualRender = await api("/items/" + encodeURIComponent(result._id) + "/render");
        renderContentFields();
        populateBasics(result);
        refreshPreview();
        updateDownloadState();
        show(tr("Đã lưu mã QR động.", "Dynamic QR code saved."), false, form.querySelector("[data-create-actions]"));
        refreshList();
      } catch (error) {
        await cleanupUploads(uploaded);
        show(
          error.message || tr("Không thể lưu mã QR.", "Unable to save QR code."),
          true,
          form.querySelector("[data-create-actions]")
        );
      } finally {
        saveButton.disabled = false;
      }
    }

    function populateBasics(item) {
      const panel = panels.create;
      panel.querySelector("[data-title]").value = item?.title || "";
      panel.querySelector("[data-folder]").value = item?.folder || "";
      panel.querySelector("[data-custom-slug]").value = item?.customSlug || "";
      panel.querySelector("[data-active]").checked = item ? item.active !== false : true;
      panel.querySelector("[data-starts]").value = App.siteTime.localInput(item?.startsAt);
      panel.querySelector("[data-expires]").value = App.siteTime.localInput(item?.expiresAt);
      panel.querySelector("[data-max-scans]").value = item?.maxScans || "";
      const design = item?.design || {};
      panel.querySelector("[data-foreground]").value = design.foreground || "#000000";
      panel.querySelector("[data-background]").value = design.background || "#ffffff";
      panel.querySelector("[data-pattern]").value = design.pattern || "rounded";
      panel.querySelector("[data-eye]").value = design.eye || "rounded";
      panel.querySelector("[data-frame]").value = design.frame || "none";
      panel.querySelector("[data-frame-text]").value = design.frameText || "";
      panel.querySelector("[data-logo-mode]").value = design.logoMode || "none";
      panel.querySelector("[data-logo-scale]").value = design.logoScale || 0.2;
    }

    function updateDownloadState() {
      const group = panels.create.querySelector("[data-downloads]");
      group.classList.toggle("d-none", !actualRender?.id);
      const urlNode = panels.create.querySelector("[data-public-url]");
      if (urlNode) urlNode.textContent = actualRender?.url || "";
    }

    function buildCreatePanel() {
      const panel = panels.create;
      panel.innerHTML =
        '<form data-create-form><div class="row g-5">' +
        '<div class="col-12 col-xl-8"><div class="card border mb-5"><div class="card-header"><h3 class="card-title">' +
        tr("1. Chọn loại QR", "1. Choose QR type") +
        '</h3></div><div class="card-body"><div class="row g-3" data-type-grid></div></div></div>' +
        '<div class="card border mb-5"><div class="card-header"><h3 class="card-title">' +
        tr("2. Nội dung", "2. Content") +
        '</h3></div><div class="card-body"><div class="row g-4 mb-5"><div class="col-md-6"><label class="form-label fw-semibold">' +
        tr("Tên QR", "QR name") +
        '</label><input class="form-control form-control-sm" maxlength="160" data-title required></div>' +
        '<div class="col-md-6"><label class="form-label fw-semibold">' +
        tr("Thư mục", "Folder") +
        '</label><input class="form-control form-control-sm" maxlength="120" data-folder></div>' +
        '<div class="col-12"><label class="form-label fw-semibold">' +
        tr("Custom URL", "Custom URL") +
        '</label><div class="input-group input-group-sm"><span class="input-group-text">/share/qr/</span><input class="form-control" maxlength="64" autocomplete="off" placeholder="' +
        tr("menu-quan-quang", "my-custom-qr") +
        '" data-custom-slug></div><div class="form-text">' +
        tr(
          "Để trống để dùng link tự sinh. Có thể nhập chữ có dấu hoặc khoảng trắng, hệ thống sẽ tự chuẩn hóa.",
          "Leave blank to use the generated link. Spaces and accented text are normalized automatically."
        ) +
        "</div></div></div><div data-content-fields></div></div></div>" +
        '<div class="card border"><div class="card-header"><h3 class="card-title">' +
        tr("3. Thiết kế & điều kiện hoạt động", "3. Design & activation rules") +
        '</h3></div><div class="card-body"><div class="row g-4">' +
        '<div class="col-6 col-md-3"><label class="form-label">' +
        tr("Màu QR", "QR color") +
        '</label><input type="color" class="form-control form-control-color w-100" data-foreground value="#000000"></div>' +
        '<div class="col-6 col-md-3"><label class="form-label">' +
        tr("Màu nền", "Background") +
        '</label><input type="color" class="form-control form-control-color w-100" data-background value="#ffffff"></div>' +
        '<div class="col-md-3"><label class="form-label">' +
        tr("Hình ô", "Pattern") +
        '</label><select class="form-select form-select-sm" data-pattern><option value="rounded">' +
        tr("Bo tròn", "Rounded") +
        '</option><option value="square">' +
        tr("Vuông", "Square") +
        '</option><option value="dots">' +
        tr("Chấm", "Dots") +
        "</option></select></div>" +
        '<div class="col-md-3"><label class="form-label">' +
        tr("Mắt QR", "Eyes") +
        '</label><select class="form-select form-select-sm" data-eye><option value="rounded">' +
        tr("Bo tròn", "Rounded") +
        '</option><option value="square">' +
        tr("Vuông", "Square") +
        '</option><option value="circle">' +
        tr("Tròn", "Circle") +
        "</option></select></div>" +
        '<div class="col-md-4"><label class="form-label">' +
        tr("Khung", "Frame") +
        '</label><select class="form-select form-select-sm" data-frame><option value="none">' +
        tr("Không khung", "No frame") +
        '</option><option value="simple">' +
        tr("Đơn giản", "Simple") +
        '</option><option value="rounded">' +
        tr("Bo góc", "Rounded") +
        '</option><option value="label">' +
        tr("Khung + chữ", "Frame + label") +
        '</option><option value="badge">' +
        tr("Badge", "Badge") +
        "</option></select></div>" +
        '<div class="col-md-4"><label class="form-label">' +
        tr("Chữ trên khung", "Frame text") +
        '</label><input class="form-control form-control-sm" maxlength="60" placeholder="SCAN ME" data-frame-text></div>' +
        '<div class="col-md-4"><label class="form-label">Logo</label><select class="form-select form-select-sm" data-logo-mode><option value="none">' +
        tr("Không logo", "No logo") +
        '</option><option value="type">' +
        tr("Biểu tượng theo loại", "Type icon") +
        '</option><option value="custom">' +
        tr("Logo riêng", "Custom logo") +
        "</option></select></div>" +
        '<div class="col-md-8"><label class="form-label">' +
        tr("Tải logo riêng", "Custom logo file") +
        '</label><input type="file" accept="image/jpeg,image/png,image/webp" class="form-control form-control-sm" data-logo-file></div>' +
        '<div class="col-md-4"><label class="form-label">' +
        tr("Kích thước logo", "Logo size") +
        '</label><input type="range" class="form-range" min="0.12" max="0.28" step="0.01" value="0.2" data-logo-scale></div>' +
        '<div class="col-md-4"><label class="form-label">' +
        tr("Bắt đầu", "Starts at") +
        '</label><input type="datetime-local" class="form-control form-control-sm" data-starts></div>' +
        '<div class="col-md-4"><label class="form-label">' +
        tr("Hết hạn", "Expires at") +
        '</label><input type="datetime-local" class="form-control form-control-sm" data-expires></div>' +
        '<div class="col-md-4"><label class="form-label">' +
        tr("Giới hạn lượt quét", "Scan limit") +
        '</label><input type="number" min="1" step="1" class="form-control form-control-sm" data-max-scans></div>' +
        '<div class="col-12"><label class="form-check form-switch form-check-custom form-check-solid"><input type="checkbox" class="form-check-input" data-active checked><span class="form-check-label fw-semibold">' +
        tr("QR đang hoạt động", "QR is active") +
        "</span></label></div></div></div></div>" +
        '<div class="d-flex flex-wrap gap-2 mt-5" data-create-actions><button type="submit" class="btn btn-sm btn-primary" data-save>' +
        tr("Lưu mã QR", "Save QR") +
        '</button><button type="button" class="btn btn-sm btn-light" data-reset>' +
        tr("Tạo mới", "New") +
        "</button></div></div>" +
        '<div class="col-12 col-xl-4"><div class="card border position-sticky" style="top:90px"><div class="card-header"><h3 class="card-title">' +
        tr("Xem trước", "Preview") +
        '</h3></div><div class="card-body text-center"><div class="d-flex justify-content-center" data-preview></div>' +
        '<div class="text-muted fs-8 text-break mt-4" data-public-url></div><div class="d-none mt-5" data-downloads>' +
        '<div class="mb-3"><select class="form-select form-select-sm" data-size><option value="512">512 px</option><option value="1024" selected>1024 px</option><option value="2048">2048 px</option></select></div>' +
        '<div class="d-flex justify-content-center" data-download-menu></div></div></div></div></div>' +
        "</div></form>";

      renderTypeGrid();
      renderContentFields();
      populateBasics(editing);
      panel.querySelector("[data-create-form]").addEventListener("submit", saveItem);
      panel.querySelector("[data-reset]").addEventListener("click", resetForm);
      for (const input of panel.querySelectorAll(
        "[data-foreground],[data-background],[data-pattern],[data-eye],[data-frame],[data-frame-text],[data-logo-mode],[data-logo-scale],[data-title]"
      ))
        input.addEventListener("input", refreshPreview);

      const logoFile = panel.querySelector("[data-logo-file]");
      logoFile.addEventListener("change", () => {
        pendingLogo = logoFile.files?.[0] || null;
        localLogoData = "";
        if (!pendingLogo) return refreshPreview();
        const reader = new FileReader();
        reader.onload = () => {
          localLogoData = String(reader.result || "");
          refreshPreview();
        };
        reader.readAsDataURL(pendingLogo);
      });

      const downloadHost = panel.querySelector("[data-download-menu]");
      const downloadQr = async format => {
        if (!actualRender) return;
        try {
          const design = currentDesign();
          const render = {
            ...actualRender,
            design,
            logoData: design.logoMode === "custom" ? localLogoData || actualRender.logoData || "" : ""
          };
          await window.QrStudioRender.download(
            render,
            format,
            Number(panel.querySelector("[data-size]").value || 1024)
          );
          show(tr("Đã tạo file tải xuống.", "Download created."), false, downloadHost);
        } catch (error) {
          show(error.message || tr("Không thể xuất QR.", "Unable to export QR."), true, downloadHost);
        }
      };
      downloadHost.append(
        App.actionMenu(
          ["png", "svg", "pdf"].map(format => ({
            label: "QR " + format.toUpperCase(),
            action: () => downloadQr(format)
          })),
          { label: tr("Tải xuống", "Download") }
        )
      );
      updateDownloadState();
      refreshPreview();
    }

    function buildBatchPanel() {
      const panel = panels.batch;
      panel.innerHTML =
        '<div class="card border"><div class="card-header"><div class="card-title flex-column align-items-start gap-1"><h3 class="mb-0">' +
        tr("Tạo QR hàng loạt", "Batch QR creation") +
        '</h3><span class="text-muted fs-7">' +
        tr("Tạo tối đa 25 QR Link hoặc Text trong một lần.", "Create up to 25 Link or Text QR codes at once.") +
        '</span></div></div><div class="card-body"><form data-batch-form><div class="row g-4">' +
        '<div class="col-md-3"><label class="form-label fw-semibold">' +
        tr("Loại", "Type") +
        '</label><select class="form-select form-select-sm" data-batch-type><option value="link">' +
        tr("Liên kết", "Link") +
        '</option><option value="text">' +
        tr("Văn bản", "Text") +
        '</option></select></div><div class="col-md-3"><label class="form-label fw-semibold">' +
        tr("Tiền tố tên", "Name prefix") +
        '</label><input class="form-control form-control-sm" maxlength="120" placeholder="Campaign" data-batch-title></div>' +
        '<div class="col-md-3"><label class="form-label fw-semibold">' +
        tr("Thư mục", "Folder") +
        '</label><input class="form-control form-control-sm" maxlength="120" data-batch-folder></div>' +
        '<div class="col-md-3"><label class="form-label fw-semibold">Custom URL prefix</label>' +
        '<input class="form-control form-control-sm" maxlength="64" placeholder="campaign" data-batch-slug></div>' +
        '<div class="col-12"><label class="form-label fw-semibold">' +
        tr("Mỗi dòng tạo một QR", "One QR per line") +
        '</label><textarea class="form-control font-monospace" rows="12" data-batch-lines placeholder="https://example.com/a\nhttps://example.com/b"></textarea>' +
        '<div class="form-text">' +
        tr("Tối đa 25 dòng. Custom URL sẽ tự thêm -1, -2...", "Up to 25 lines. Custom URLs append -1, -2...") +
        '</div></div></div><div class="d-flex justify-content-end mt-5" data-batch-actions>' +
        '<button class="btn btn-sm btn-primary" type="submit">' +
        tr("Tạo hàng loạt", "Create batch") +
        "</button></div></form></div></div>";

      const form = panel.querySelector("[data-batch-form]");
      const actions = panel.querySelector("[data-batch-actions]");
      form.addEventListener("submit", async event => {
        event.preventDefault();
        App.clearActionNotice(actions);
        const submit = form.querySelector('button[type="submit"]');
        submit.disabled = true;
        try {
          const lines = panel
            .querySelector("[data-batch-lines]")
            .value.split(/\r?\n/)
            .map(value => value.trim())
            .filter(Boolean);
          const result = await api("/items/batch", {
            method: "POST",
            body: {
              type: panel.querySelector("[data-batch-type]").value,
              lines,
              titlePrefix: panel.querySelector("[data-batch-title]").value.trim(),
              folder: panel.querySelector("[data-batch-folder]").value.trim(),
              slugPrefix: panel.querySelector("[data-batch-slug]").value.trim()
            }
          });
          show(tr("Đã tạo ", "Created ") + result.count + tr(" mã QR.", " QR codes."), false, actions);
          panel.querySelector("[data-batch-lines]").value = "";
          refreshList();
        } catch (error) {
          show(error.message || tr("Không thể tạo QR hàng loạt.", "Unable to create QR batch."), true, actions);
        } finally {
          submit.disabled = false;
        }
      });
    }

    async function editItem(item) {
      clearNotice();
      editing = item;
      selectedType = item.type;
      pendingFiles = [];
      pendingLogo = null;
      localLogoData = "";
      try {
        actualRender = await api("/items/" + encodeURIComponent(item._id) + "/render");
      } catch {
        actualRender = null;
      }
      buildCreatePanel();
      switchTab("create");
      App.editors.open(panels.create, {
        title: App.t("admin.edit"),
        onClose: () => {
          resetForm();
          switchTab("manage");
        }
      });
    }

    function statusBadge(item) {
      const now = Date.now();
      if (!item.active) return [tr("Đang tắt", "Disabled"), "badge-light-danger"];
      if (item.startsAt && new Date(item.startsAt).getTime() > now)
        return [tr("Đã hẹn giờ", "Scheduled"), "badge-light-warning"];
      if (item.expiresAt && new Date(item.expiresAt).getTime() <= now)
        return [tr("Hết hạn", "Expired"), "badge-light-danger"];
      if (item.maxScans && item.scanCount >= item.maxScans) return [tr("Đủ lượt", "Scan limit"), "badge-light-danger"];
      return [tr("Hoạt động", "Active"), "badge-light-success"];
    }

    async function downloadManagedQr(item, format = "png", anchor = null) {
      clearNotice();
      try {
        const render = await api("/items/" + encodeURIComponent(item._id) + "/render");
        await window.QrStudioRender.download(render, format, 1024);
        show(tr("Đã tạo file tải xuống.", "Download created."), false, anchor);
      } catch (error) {
        show(error.message || tr("Không thể tải mã QR.", "Unable to download QR code."), true, anchor);
      }
    }

    let qrListGeneration = 0,
      qrListInfinite = null;
    async function refreshList() {
      const panel = panels.manage;
      if (!panel.dataset.built) {
        panel.dataset.built = "1";
        panel.innerHTML =
          '<div class="card border"><div class="card-header"><h3 class="card-title">' +
          tr("Quản lý mã QR", "Manage QR codes") +
          '</h3></div><div class="card-body"><div class="row g-3 mb-5"><div class="col-md-5"><input class="form-control form-control-sm" placeholder="' +
          tr("Tìm theo tên hoặc nội dung...", "Search name or content...") +
          '" data-search></div><div class="col-md-3"><select class="form-select form-select-sm" data-type-filter><option value="">' +
          tr("Tất cả loại", "All types") +
          '</option></select></div><div class="col-md-3"><select class="form-select form-select-sm" data-folder-filter><option value="">' +
          tr("Tất cả thư mục", "All folders") +
          '</option></select></div><div class="col-md-1"><button type="button" class="btn btn-sm btn-light-primary w-100" data-refresh>↻</button></div></div><div class="row g-4" data-list></div></div></div>';
        const typeSelect = panel.querySelector("[data-type-filter]");
        for (const type of Object.keys(TYPE_META)) {
          const option = document.createElement("option");
          option.value = type;
          option.textContent = typeLabel(type);
          typeSelect.append(option);
        }
        let timer;
        panel.querySelector("[data-search]").addEventListener("input", () => {
          clearTimeout(timer);
          timer = setTimeout(refreshList, 250);
        });
        panel.querySelector("[data-type-filter]").addEventListener("change", refreshList);
        panel.querySelector("[data-folder-filter]").addEventListener("change", refreshList);
        panel.querySelector("[data-refresh]").addEventListener("click", refreshList);
      }
      const listHost = panel.querySelector("[data-list]");
      const generation = ++qrListGeneration;
      qrListInfinite?.destroy();
      qrListInfinite = null;
      listHost.replaceChildren();
      const query = new URLSearchParams();
      const q = panel.querySelector("[data-search]").value.trim();
      const type = panel.querySelector("[data-type-filter]").value;
      const folder = panel.querySelector("[data-folder-filter]").value;
      if (q) query.set("q", q);
      if (type) query.set("type", type);
      if (folder) query.set("folder", folder);
      let page = 1,
        hasMore = true;
      const appendItem = item => {
        const col = node("div", "", "col-12 col-lg-6 col-xxl-4");
        const card = node("article", "", "card border h-100");
        const cardBody = node("div", "", "card-body d-flex flex-column");
        const heading = node("div", "", "d-flex align-items-start justify-content-between gap-3 mb-3");
        const titleWrap = node("div");
        titleWrap.append(node("h3", item.title, "fs-5 mb-1"), node("div", typeLabel(item.type), "text-muted fs-7"));
        const badgeInfo = statusBadge(item);
        heading.append(titleWrap, node("span", badgeInfo[0], "badge " + badgeInfo[1]));
        const stats = node("div", "", "d-flex gap-4 mb-4");
        stats.append(
          node("span", tr("Quét: ", "Scans: ") + (item.scanCount || 0), "fs-7 fw-semibold"),
          node("span", tr("Unique: ", "Unique: ") + (item.uniqueScanCount || 0), "fs-7 fw-semibold")
        );
        if (item.folder) cardBody.append(node("span", item.folder, "badge badge-light mb-3 align-self-start"));
        const url = location.origin + sharePrefix + (item.customSlug || item.publicId);
        const urlNode = node("div", url, "text-primary fs-8 text-break mb-4");
        const actions = node("div", "", "dropdown mt-auto");
        actions.dataset.qrCardActions = item._id;
        const actionToggle = node("button", tr("Thao tác", "Actions"), "btn btn-sm btn-light-primary dropdown-toggle");
        actionToggle.type = "button";
        actionToggle.setAttribute("data-bs-toggle", "dropdown");
        actionToggle.setAttribute("aria-expanded", "false");
        actionToggle.dataset.qrActions = "1";

        const menu = node("div", "", "dropdown-menu dropdown-menu-end shadow-sm");
        const menuAction = (label, handler, classes = "") => {
          const entry = button(label, "dropdown-item " + classes, handler);
          entry.dataset.qrAction = "1";
          return entry;
        };
        const divider = () => node("div", "", "dropdown-divider");

        const openLink = node("a", tr("Mở liên kết QR", "Open QR link"), "dropdown-item");
        openLink.href = url;
        openLink.target = "_blank";
        openLink.rel = "noopener";

        menu.append(
          menuAction(tr("Sửa", "Edit"), () => editItem(item)),
          menuAction(tr("Phân tích", "Analytics"), () => openStats(item)),
          openLink,
          divider(),
          menuAction(tr("Tải mã QR (PNG)", "Download QR (PNG)"), () => downloadManagedQr(item, "png", actions)),
          menuAction(tr("Tải mã QR (SVG)", "Download QR (SVG)"), () => downloadManagedQr(item, "svg", actions)),
          menuAction(tr("Tải mã QR (PDF)", "Download QR (PDF)"), () => downloadManagedQr(item, "pdf", actions)),
          divider(),
          menuAction(item.active ? tr("Tắt QR", "Disable QR") : tr("Bật QR", "Enable QR"), async () => {
            try {
              await api("/items/" + encodeURIComponent(item._id) + "/toggle", {
                method: "POST",
                body: { active: !item.active }
              });
              await refreshList();
              show(
                item.active ? tr("Đã tắt QR.", "QR disabled.") : tr("Đã bật QR.", "QR enabled."),
                false,
                panels.manage.querySelector("[data-list]")
              );
            } catch (error) {
              show(error.message, true, actions);
            }
          }),
          menuAction(tr("Nhân bản QR", "Duplicate QR"), async () => {
            try {
              await api("/items/" + encodeURIComponent(item._id) + "/clone", { method: "POST", body: {} });
              await refreshList();
              show(tr("Đã nhân bản QR.", "QR duplicated."), false, panels.manage.querySelector("[data-list]"));
            } catch (error) {
              show(error.message, true, actions);
            }
          }),
          menuAction(tr("Chuyển QR", "Transfer QR"), async () => {
            const target = await App.prompt(tr("Nhập username hoặc email người nhận:", "Recipient username or email:"));
            if (!target) return;
            try {
              await api("/items/" + encodeURIComponent(item._id) + "/transfer", {
                method: "POST",
                body: { target }
              });
              await refreshList();
              show(tr("Đã chuyển mã QR.", "QR transferred."), false, panels.manage.querySelector("[data-list]"));
            } catch (error) {
              show(error.message, true, actions);
            }
          }),
          divider(),
          menuAction(
            tr("Xóa QR", "Delete QR"),
            async () => {
              if (
                !(await App.confirm(
                  tr("Xóa mã QR và toàn bộ file/thống kê của nó?", "Delete this QR with its files and analytics?")
                ))
              )
                return;
              try {
                await api("/items/" + encodeURIComponent(item._id), { method: "DELETE" });
                await refreshList();
                show(tr("Đã xóa QR.", "QR deleted."), false, panels.manage.querySelector("[data-list]"));
              } catch (error) {
                show(error.message, true, actions);
              }
            },
            "text-danger"
          )
        );
        actions.append(actionToggle, menu);
        cardBody.append(heading, stats, urlNode, actions);
        card.append(cardBody);
        col.append(card);
        listHost.append(col);
      };
      const loadMore = async () => {
        if (!hasMore || generation !== qrListGeneration || !root.isConnected || !listHost.isConnected) return;
        const current = new URLSearchParams(query);
        current.set("page", String(page));
        current.set("limit", "10");
        const result = await api("/items?" + current.toString());
        if (generation !== qrListGeneration || !root.isConnected || !listHost.isConnected || activeTab !== "manage")
          return;
        if (page === 1) {
          const folderSelect = panel.querySelector("[data-folder-filter]");
          const selectedFolder = folderSelect.value;
          folderSelect.replaceChildren(new Option(tr("Tất cả thư mục", "All folders"), ""));
          for (const value of result.folders || []) folderSelect.append(new Option(value, value));
          folderSelect.value = selectedFolder;
          if (!result.items.length)
            listHost.append(node("div", tr("Chưa có mã QR phù hợp.", "No matching QR codes."), "col-12 text-muted"));
        }
        result.items.forEach(appendItem);
        hasMore = page * 10 < result.total;
        page++;
      };
      qrListInfinite = App.infiniteTable({
        target: listHost,
        threshold: 0.8,
        hasMore: () => generation === qrListGeneration && root.isConnected && activeTab === "manage" && hasMore,
        loadMore,
        onError: error => App.toast(error.message || "Error", true)
      });
      await qrListInfinite.check(true);
    }

    function bars(title, rows) {
      const card = node("div", "", "card border h-100");
      const body = node("div", "", "card-body");
      body.append(node("h3", title, "fs-5 mb-4"));
      const max = Math.max(1, ...rows.map(row => row.value || 0));
      for (const row of rows) {
        const line = node("div", "", "mb-3");
        const top = node("div", "", "d-flex justify-content-between fs-7 mb-1");
        top.append(node("span", row.name || "Other"), node("span", String(row.value || 0), "fw-semibold"));
        const progress = node("div", "", "progress h-6px");
        const fill = node("div", "", "progress-bar");
        fill.style.width = Math.round(((row.value || 0) / max) * 100) + "%";
        progress.append(fill);
        line.append(top, progress);
        body.append(line);
      }
      card.append(body);
      return card;
    }

    async function openStats(item) {
      switchTab("analytics");
      stopStats();
      const generation = statsGeneration;
      const live = () => host.isConnected && activeTab === "analytics" && generation === statsGeneration;
      const panel = panels.analytics;
      panel.replaceChildren(node("div", tr("Đang tải thống kê...", "Loading analytics..."), "text-muted"));
      try {
        const endpoint = "/items/" + encodeURIComponent(item._id) + "/stats";
        const stats = await api(endpoint + "?days=30");
        if (!live()) return;
        panel.replaceChildren();
        const heading = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-5");
        heading.append(
          node("h2", item.title, "mb-0"),
          button(tr("Sửa QR", "Edit QR"), "btn btn-sm btn-light-primary", () => editItem(item))
        );
        panel.append(heading);
        const overview = node("div", "", "row g-4 mb-5");
        for (const [label, value] of [
          [tr("Tổng lượt quét", "Total scans"), stats.summary.total || 0],
          [tr("Lượt quét duy nhất", "Unique scans"), stats.summary.unique || 0],
          [tr("Lần cuối", "Last scan"), stats.summary.lastScanAt ? App.formatDateTime(stats.summary.lastScanAt) : "—"]
        ]) {
          const col = node("div", "", "col-12 col-md-4");
          const card = node("div", "", "card border h-100");
          const body = node("div", "", "card-body");
          body.append(node("div", label, "text-muted fs-7"), node("div", String(value), "fs-2 fw-bold"));
          card.append(body);
          col.append(card);
          overview.append(col);
        }
        panel.append(overview);

        const daily = node("div", "", "card border mb-5");
        const dailyBody = node("div", "", "card-body");
        dailyBody.append(node("h3", tr("30 ngày gần nhất", "Last 30 days"), "fs-5 mb-4"));
        const table = node("div", "", "table-responsive");
        const htmlTable = document.createElement("table");
        htmlTable.className = "table table-row-bordered align-middle";
        htmlTable.innerHTML =
          "<thead><tr><th>" +
          tr("Ngày", "Date") +
          "</th><th>" +
          tr("Tổng", "Total") +
          "</th><th>Unique</th></tr></thead>";
        const tbody = document.createElement("tbody");
        const dailyRow = row => {
          const trNode = document.createElement("tr");
          for (const value of [row.date, row.total, row.unique]) trNode.append(node("td", String(value)));
          return trNode;
        };
        htmlTable.append(tbody);
        table.append(htmlTable);
        dailyBody.append(table);
        daily.append(dailyBody);
        panel.append(daily);
        if (App.ui?.addonTables)
          statsPagers.push(
            App.ui.snapshotTable({
              tableId: "account.qr-scan-daily",
              target: tbody,
              preferencesUrl: "/api/auth/table-presentation?table=account.qr-scan-daily",
              translate: (key, params) => App.t(["table_controls", key].join("."), params),
              items: stats.daily || [],
              isActive: live,
              searchText: row => row.date,
              append: (items, { target }) => target.append(...items.map(dailyRow))
            })
          );
        else tbody.append(...(stats.daily || []).map(dailyRow));

        const breakdown = node("div", "", "row g-4 mb-5");
        for (const card of [
          bars(tr("Trình duyệt", "Browsers"), stats.browsers || []),
          bars(tr("Hệ điều hành", "Operating systems"), stats.operatingSystems || []),
          bars(tr("Thiết bị", "Devices"), stats.devices || [])
        ]) {
          const col = node("div", "", "col-12 col-lg-4");
          col.append(card);
          breakdown.append(col);
        }
        panel.append(breakdown);

        const recentCard = node("div", "", "card border");
        const recentBody = node("div", "", "card-body");
        recentBody.append(node("h3", tr("Lượt quét gần đây", "Recent scans"), "fs-5 mb-4"));
        const recentTableWrap = node("div", "", "table-responsive");
        const recentTable = document.createElement("table");
        recentTable.className = "table table-row-bordered align-middle fs-7";
        recentTable.innerHTML =
          "<thead><tr><th>" +
          tr("Thời gian", "Time") +
          "</th><th>" +
          tr("Thiết bị", "Device") +
          "</th><th>" +
          tr("Trình duyệt", "Browser") +
          "</th><th>OS</th><th>" +
          tr("Nguồn", "Referrer") +
          "</th></tr></thead>";
        const bodyRows = document.createElement("tbody");
        const recentRow = row => {
          const trNode = document.createElement("tr");
          for (const value of [
            App.formatDateTime(row.createdAt),
            row.device || "",
            row.browser || "",
            row.os || "",
            row.referer || ""
          ])
            trNode.append(node("td", String(value), value === row.referer ? "text-break mw-250px" : ""));
          return trNode;
        };
        recentTable.append(bodyRows);
        recentTableWrap.append(recentTable);
        recentBody.append(recentTableWrap);
        recentCard.append(recentBody);
        panel.append(recentCard);
        if (App.ui?.addonTables)
          statsPagers.push(
            App.ui.dataTable({
              tableId: "account.qr-scan-history",
              target: bodyRows,
              preferencesUrl: "/api/auth/table-presentation?table=account.qr-scan-history",
              translate: (key, params) => App.t(["table_controls", key].join("."), params),
              mode: "page",
              search: true,
              isActive: live,
              fetchPage: ({ page, limit, query, signal, numbered }) =>
                api(
                  endpoint +
                    "/recent?" +
                    new URLSearchParams({
                      limit,
                      q: query.q || "",
                      ...(numbered ? { page } : { cursor: (page - 1) * limit })
                    }),
                  { signal }
                ),
              append: (items, { target }) => target.append(...items.map(recentRow))
            })
          );
        else bodyRows.append(...(stats.recent || []).map(recentRow));
      } catch (error) {
        if (live()) App.toast(error.message || "Error", true);
      }
    }

    function scannerPanel() {
      const panel = panels.scan;
      panel.innerHTML =
        '<div class="row g-5"><div class="col-12 col-lg-7"><div class="card border"><div class="card-header"><h3 class="card-title">' +
        tr("Quét bằng camera", "Scan with camera") +
        '</h3></div><div class="card-body"><video class="w-100 rounded bg-dark" playsinline muted data-video style="max-height:480px"></video><div class="d-flex flex-wrap gap-2 mt-4"><button type="button" class="btn btn-sm btn-primary" data-start-scan>' +
        tr("Bật camera", "Start camera") +
        '</button><button type="button" class="btn btn-sm btn-light" data-stop-scan>' +
        tr("Dừng", "Stop") +
        '</button></div></div></div></div><div class="col-12 col-lg-5"><div class="card border h-100"><div class="card-header"><h3 class="card-title">' +
        tr("Quét từ ảnh", "Scan image") +
        '</h3></div><div class="card-body"><input type="file" accept="image/*" class="form-control form-control-sm mb-5" data-scan-file><div class="alert alert-light-primary d-none text-break" data-scan-result></div></div></div></div></div>';
      panel.querySelector("[data-start-scan]").addEventListener("click", startScanner);
      panel.querySelector("[data-stop-scan]").addEventListener("click", stopScanner);
      panel.querySelector("[data-scan-file]").addEventListener("change", scanFile);
    }

    function setScanResult(value) {
      const box = panels.scan.querySelector("[data-scan-result]");
      box.replaceChildren();
      box.classList.remove("d-none");
      box.append(node("div", value, "fw-semibold text-break mb-3"));
      const actions = node("div", "", "d-flex flex-wrap gap-2");
      actions.append(
        button(tr("Sao chép", "Copy"), "btn btn-sm btn-light-primary", async () => {
          await navigator.clipboard?.writeText?.(value);
        })
      );
      if (/^https?:\/\//i.test(value)) {
        const link = node("a", tr("Mở liên kết", "Open link"), "btn btn-sm btn-primary");
        link.href = value;
        link.target = "_blank";
        link.rel = "noopener";
        actions.append(link);
      }
      box.append(actions);
    }

    async function detector() {
      if (!("BarcodeDetector" in window))
        throw new Error(tr("Trình duyệt này chưa hỗ trợ QR Scanner.", "This browser does not support QR Scanner."));
      const formats = await BarcodeDetector.getSupportedFormats?.();
      if (Array.isArray(formats) && !formats.includes("qr_code"))
        throw new Error(tr("Thiết bị không hỗ trợ nhận diện QR.", "QR detection is unavailable on this device."));
      return new BarcodeDetector({ formats: ["qr_code"] });
    }

    async function startScanner() {
      stopScanner();
      try {
        const qrDetector = await detector();
        scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
        const video = panels.scan.querySelector("[data-video]");
        video.srcObject = scanStream;
        await video.play();
        const tick = async () => {
          if (!scanStream || !root.isConnected || activeTab !== "scan") return;
          try {
            const codes = await qrDetector.detect(video);
            if (codes[0]?.rawValue) {
              setScanResult(codes[0].rawValue);
              stopScanner();
              return;
            }
          } catch {}
          scanTimer = setTimeout(tick, 350);
        };
        tick();
      } catch (error) {
        show(error.message || tr("Không thể mở camera.", "Unable to open camera."), true);
      }
    }

    function stopScanner() {
      if (scanTimer) clearTimeout(scanTimer);
      scanTimer = null;
      if (scanStream) for (const track of scanStream.getTracks()) track.stop();
      scanStream = null;
      const video = panels.scan?.querySelector?.("[data-video]");
      if (video) video.srcObject = null;
    }

    async function scanFile(event) {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      try {
        const qrDetector = await detector();
        const bitmap = await createImageBitmap(file);
        try {
          const codes = await qrDetector.detect(bitmap);
          if (!codes[0]?.rawValue)
            throw new Error(tr("Không tìm thấy QR trong ảnh.", "No QR code found in the image."));
          setScanResult(codes[0].rawValue);
        } finally {
          bitmap.close?.();
        }
      } catch (error) {
        show(error.message || tr("Không thể quét ảnh.", "Unable to scan image."), true);
      }
    }

    buildCreatePanel();
    buildBatchPanel();
    scannerPanel();
    api("/preview", { method: "POST", body: { value: location.origin + sharePrefix + "preview" } })
      .then(result => {
        sampleMatrix = result.matrix;
        refreshPreview();
      })
      .catch(error => show(error.message, true));

    window.addEventListener(
      "pagehide",
      () => {
        stopScanner();
        stopStats();
        qrListGeneration++;
        qrListInfinite?.destroy();
      },
      { once: true }
    );
  }

  window.QrStudio = { init };
})();
