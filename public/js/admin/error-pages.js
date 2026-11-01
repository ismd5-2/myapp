"use strict";
(() => {
  window.renderErrorPageManager = async (host, ctx) => {
    const vi = ctx.vi;
    const t = (en, vn) => (vi ? vn : en);
    const App = ctx.App;
    const request = ctx.request;
    const canEdit = ctx.hasGrant("settings.write");
    const canStatic = ctx.hasGrant("system.write");
    const el = (tag, text = "", cls = "") => {
      const item = document.createElement(tag);
      if (text != null) item.textContent = String(text);
      item.className = cls;
      return item;
    };
    const btn = (label, action, cls = "btn btn-sm btn-light") => {
      const button = el("button", label, cls);
      button.type = "button";
      button.addEventListener("click", action);
      return button;
    };
    const codes = [400, 401, 403, 404, 429, 500, 502, 503, 504];
    const names = {
      400: t("Bad request", "Yêu cầu không hợp lệ"),
      401: t("Sign-in required", "Cần đăng nhập"),
      403: t("Access denied", "Không có quyền"),
      404: t("Not found", "Không tìm thấy"),
      429: t("Too many requests", "Quá nhiều yêu cầu"),
      500: t("Server error", "Lỗi máy chủ"),
      502: t("Bad gateway", "Mất kết nối"),
      503: t("Unavailable", "Tạm gián đoạn"),
      504: t("Gateway timeout", "Quá thời gian")
    };
    let rows = await request("/api/admin/error-pages");
    if (!host.isConnected) return;
    let selected = 404;
    let lang = vi ? "vi" : "en";
    let current = null;
    let busy = false;

    host.replaceChildren();
    const header = el("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3 mb-6");
    const intro = el("div");
    intro.append(
      el("h2", t("HTTP error page manager", "Quản lý trang lỗi HTTP"), "fs-2 fw-bold mb-1"),
      el(
        "p",
        t(
          "Edit safe content, preview and publish with revision history.",
          "Chỉnh sửa nội dung an toàn, xem trước và xuất bản có lịch sử phiên bản."
        ),
        "text-muted fs-7 mb-0"
      )
    );
    const refresh = btn(
      t("Refresh", "Làm mới"),
      async () => {
        try {
          rows = await request("/api/admin/error-pages");
          if (!host.isConnected) return;
          renderRows();
          await choose(selected);
        } catch (error) {
          App.toast(error.message, true);
        }
      },
      "btn btn-sm btn-light-primary"
    );
    header.append(intro, refresh);
    const grid = el("div", "", "row g-5");
    const left = el("div", "", "col-12 col-xl-4");
    const right = el("div", "", "col-12 col-xl-8");
    grid.append(left, right);
    host.append(header, grid);

    const listCard = el("div", "", "card card-flush border border-gray-200 shadow-sm");
    const listHead = el("div", "", "card-header");
    listHead.append(el("h3", t("HTTP statuses", "Mã lỗi HTTP"), "card-title fs-5 fw-bold"));
    const listBody = el("div", "", "card-body p-0");
    const responsive = el("div", "", "table-responsive");
    const table = el("table", "", "table align-middle table-row-dashed fs-7 gy-3 mb-0");
    const thead = el("thead", "", "text-gray-500 fw-semibold text-uppercase fs-8");
    const hr = el("tr");
    for (const name of ["HTTP", t("Page", "Trang lỗi"), t("Mode", "Chế độ")]) hr.append(el("th", name, "px-3"));
    thead.append(hr);
    const tbody = el("tbody");
    table.append(thead, tbody);
    responsive.append(table);
    listBody.append(responsive);
    listCard.append(listHead, listBody);
    left.append(listCard);

    const editCard = el("section", "", "card card-flush border border-gray-200 shadow-sm mb-5");
    const editHeader = el("div", "", "card-header flex-wrap gap-3");
    const heading = el("h3", "", "card-title fw-bold fs-5");
    const kindBadge = el("span", "", "badge badge-light-primary");
    editHeader.append(heading, kindBadge);
    const form = el("form", "", "card-body p-6");
    const callout = el("div", "", "alert alert-light-warning fs-7 mb-5");
    const toggleWrap = el("label", "", "form-check form-switch form-check-custom form-check-solid mb-5");
    const enabled = document.createElement("input");
    enabled.type = "checkbox";
    enabled.className = "form-check-input";
    enabled.disabled = !canEdit;
    toggleWrap.append(
      enabled,
      el("span", t("Use customized content", "Sử dụng nội dung tùy chỉnh"), "form-check-label fw-semibold ms-3")
    );
    const langs = el("div", "", "nav nav-pills nav-pills-custom mb-5 gap-2");
    const langButtons = {};
    const chooseLang = value => {
      saveInputs();
      lang = value;
      for (const [key, b] of Object.entries(langButtons)) b.classList.toggle("active", key === lang);
      fillInputs();
    };
    for (const [key, name] of [
      ["vi", "Tiếng Việt"],
      ["en", "English"]
    ]) {
      const b = btn(name, () => chooseLang(key), "btn btn-sm btn-light-primary");
      langButtons[key] = b;
      langs.append(b);
    }
    const controls = el("div", "", "row g-5");
    const field = (title, control, width = "col-12") => {
      const wrap = el("div", "", width);
      wrap.append(el("label", title, "form-label fw-semibold fs-7"), control);
      controls.append(wrap);
    };
    const titleInput = el("input", "", "form-control");
    titleInput.type = "text";
    titleInput.maxLength = 120;
    titleInput.required = true;
    titleInput.disabled = !canEdit;
    const descInput = el("textarea", "", "form-control");
    descInput.rows = 4;
    descInput.maxLength = 1000;
    descInput.required = true;
    descInput.disabled = !canEdit;
    const accent = el("input", "", "form-control form-control-color");
    accent.type = "color";
    accent.disabled = !canEdit;
    field(t("Title", "Tiêu đề"), titleInput);
    field(t("Description", "Mô tả"), descInput);
    field(t("Accent color", "Màu chủ đạo"), accent, "col-6");
    const actions = el("div", "", "d-flex flex-wrap align-items-center gap-2 mt-6");
    const save = btn(t("Save draft", "Lưu nháp"), () => saveDraft(), "btn btn-sm btn-primary");
    const preview = btn(t("Preview", "Xem trước"), () => showPreview(), "btn btn-sm btn-light-info");
    const publish = btn(t("Publish", "Xuất bản"), () => publishDraft(), "btn btn-sm btn-light-success");
    const revision = el("span", "", "text-muted ms-auto fs-8");
    actions.append(save, preview, publish, revision);
    const publicationNote = el("div", "", "form-text mt-4");
    form.append(callout, toggleWrap, langs, controls, actions, publicationNote);
    form.addEventListener("submit", event => event.preventDefault());
    editCard.append(editHeader, form);
    right.append(editCard);

    const previewCard = el("section", "", "card card-flush border border-gray-200 shadow-sm mb-5");
    const previewHead = el("div", "", "card-header flex-wrap gap-2");
    previewHead.append(el("h3", t("Responsive preview", "Xem trước responsive"), "card-title fs-5 fw-bold"));
    const sizeControl = el("div", "", "btn-group btn-group-sm");
    const frameHost = el("div", "", "card-body bg-light text-center p-3 overflow-auto");
    const iframe = document.createElement("iframe");
    iframe.title = t("Error-page preview", "Bản xem trước trang lỗi");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.referrerPolicy = "no-referrer";
    iframe.style.cssText =
      "display:block;border:1px solid var(--bs-gray-300);border-radius:12px;max-width:100%;width:390px;height:540px;margin:auto;background:white";
    frameHost.append(iframe);
    for (const [width, text] of [
      [390, t("Mobile", "Di động")],
      [1280, "Desktop"]
    ])
      sizeControl.append(
        btn(
          text,
          () => {
            iframe.style.width = width + "px";
            iframe.style.maxWidth = width === 390 ? "100%" : "none";
            iframe.style.height = (width === 390 ? 540 : 630) + "px";
          },
          "btn btn-light-primary"
        )
      );
    previewHead.append(sizeControl);
    previewCard.append(previewHead, frameHost);
    right.append(previewCard);

    const historyCard = el("section", "", "card card-flush border border-gray-200 shadow-sm mb-5");
    const historyHead = el("div", "", "card-header");
    historyHead.append(el("h3", t("Publication history", "Lịch sử xuất bản"), "card-title fs-5 fw-bold"));
    const historyList = el("div", "", "card-body pt-0");
    historyCard.append(historyHead, historyList);
    right.append(historyCard);

    let formDraft = null;
    function saveInputs() {
      if (!formDraft) return;
      formDraft.title[lang] = titleInput.value;
      formDraft.description[lang] = descInput.value;
      formDraft.accent = accent.value;
      formDraft.enabled = enabled.checked;
    }
    function fillInputs() {
      if (!formDraft) return;
      titleInput.value = formDraft.title[lang] || "";
      descInput.value = formDraft.description[lang] || "";
      accent.value = formDraft.accent || "#6554f1";
      enabled.checked = formDraft.enabled;
    }
    function renderRows() {
      tbody.replaceChildren();
      for (const code of codes) {
        const item = rows.find(x => x.code === code);
        const tr = el("tr");
        if (code === selected) tr.classList.add("table-active");
        const name = btn(
          names[code],
          () => choose(code),
          "btn btn-sm btn-link text-start text-gray-800 fw-semibold text-decoration-none p-0"
        );
        const state = item?.published ? t("Published", "Đã xuất bản") : t("Default", "Mặc định");
        tr.append(el("td", String(code), "px-3 fw-bold"), el("td", "", "px-3"), el("td", "", "px-3"));
        tr.children[1].append(name);
        tr.children[2].append(el("span", state, "badge badge-light-" + (item?.published ? "success" : "secondary")));
        tbody.append(tr);
      }
    }
    function renderHistory() {
      historyList.replaceChildren();
      const records = [...(current?.history || [])].reverse();
      if (!records.length)
        return historyList.append(el("p", t("No publications yet.", "Chưa có bản xuất bản."), "text-muted fs-7"));
      for (const item of records) {
        const row = el("div", "", "d-flex justify-content-between align-items-center border-bottom py-3 gap-2");
        const info = el("div");
        info.append(
          el(
            "div",
            "#" + item.revision + " · " + new Date(item.at).toLocaleString(vi ? "vi-VN" : "en-US"),
            "fw-semibold fs-7"
          ),
          el("div", item.note || t("Previous publication", "Bản xuất bản trước"), "text-muted fs-8")
        );
        const restore = btn(
          t("Restore to draft", "Phục hồi thành nháp"),
          async () => {
            if (
              !canEdit ||
              !(await App.confirm(t("Restore this publication as a draft?", "Phục hồi bản này thành nháp?")))
            )
              return;
            await mutation("restore", { id: item.id });
          },
          "btn btn-sm btn-light-warning"
        );
        restore.disabled = !canEdit;
        row.append(info, restore);
        historyList.append(row);
      }
    }
    async function choose(code) {
      selected = code;
      const details = await request("/api/admin/error-pages/" + code);
      if (!host.isConnected || selected !== code) return;
      current = details;
      formDraft = JSON.parse(JSON.stringify(current.draft));
      heading.textContent = "HTTP " + code + " — " + names[code];
      kindBadge.textContent = current.static
        ? t("Nginx offline", "Nginx độc lập")
        : t("Node.js template", "Template Node.js");
      revision.textContent = "Revision " + current.revision;
      callout.textContent = current.static
        ? t(
            "Gateway pages remain available when Node is down. Publishing requires a configured shared static directory and system.write permission.",
            "Trang gateway vẫn hiển thị khi Node lỗi. Xuất bản cần thư mục tĩnh dùng chung và quyền system.write."
          )
        : t(
            "Published changes apply to the Express error page after cache refresh (up to 12 seconds).",
            "Nội dung xuất bản áp dụng cho trang lỗi Express sau khi làm mới cache (tối đa 12 giây)."
          );
      publicationNote.textContent = current.staticSyncPending
        ? t(
            "Static publication requires resynchronization. The live Nginx file may be older.",
            "Trang Nginx chưa đồng bộ hoàn tất; file đang chạy có thể là phiên bản cũ."
          )
        : t(
            "Disabling customization restores the built-in design and response status.",
            "Tắt tùy chỉnh sẽ dùng thiết kế mặc định, giữ nguyên mã HTTP."
          );
      save.disabled = !canEdit;
      publish.disabled = !canEdit || (current.static && (!canStatic || !current.staticPublishConfigured));
      renderRows();
      lang = vi ? "vi" : "en";
      for (const [key, b] of Object.entries(langButtons)) b.classList.toggle("active", key === lang);
      fillInputs();
      renderHistory();
      iframe.removeAttribute("src");
      iframe.srcdoc = "";
    }
    async function mutation(action, extra = {}) {
      if (!current || busy) return;
      busy = true;
      save.disabled = true;
      publish.disabled = true;
      try {
        const result = await request("/api/admin/error-pages/" + selected + "/" + action, {
          method: "POST",
          body: { revision: current.revision, ...(action === "save" ? { draft: formDraft } : {}), ...extra }
        });
        current = result;
        formDraft = JSON.parse(JSON.stringify(result.draft));
        rows = rows.map(item => (item.code === selected ? result : item));
        renderRows();
        renderHistory();
        revision.textContent = "Revision " + result.revision;
        App.toast(t("Updated successfully", "Đã cập nhật thành công"));
        return true;
      } catch (error) {
        App.toast(error.message, true);
        if (String(error.message).includes("409")) await choose(selected);
        return false;
      } finally {
        busy = false;
        save.disabled = !canEdit;
        publish.disabled = !canEdit || (current?.static && (!canStatic || !current.staticPublishConfigured));
      }
    }
    async function saveDraft() {
      saveInputs();
      if (!form.checkValidity()) return form.reportValidity();
      await mutation("save");
    }
    async function showPreview() {
      if (!current || busy) return;
      saveInputs();
      if (!form.checkValidity()) return form.reportValidity();
      busy = true;
      try {
        const result = await request("/api/admin/error-pages/" + selected + "/preview", {
          method: "POST",
          body: { draft: formDraft }
        });
        if (!host.isConnected) return;
        iframe.removeAttribute("src");
        iframe.srcdoc = result.html;
        iframe.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        busy = false;
      }
    }
    async function publishDraft() {
      if (!current || !canEdit || publish.disabled) return;
      saveInputs();
      if (!form.checkValidity()) return form.reportValidity();
      const approved = await App.confirm(t("Publish the current draft?", "Xuất bản bản nháp hiện tại?"));
      if (!approved) return;
      const saved = await mutation("save");
      if (saved) await mutation("publish", { note: t("Published from Admin", "Xuất bản từ Admin") });
    }
    renderRows();
    await choose(selected);
    return () => {
      iframe.removeAttribute("src");
      iframe.srcdoc = "";
    };
  };
})();
