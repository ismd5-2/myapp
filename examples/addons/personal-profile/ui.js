"use strict";
(() => {
  async function init() {
    const root = document.querySelector("[data-personal-profile]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    const form = root.querySelector("[data-profile-editor]");
    const toolbar = root.querySelector("[data-profile-actions]");
    const state = root.querySelector("[data-profile-state]");
    const request = async (path, options = {}) =>
      (await App.request("/api/addons/personal-profile" + path, options)).data;
    let data,
      draft,
      dirty = false,
      pending = false;
    const node = (tag, text = "", cls = "") => {
      const e = document.createElement(tag);
      e.textContent = text;
      e.className = cls;
      return e;
    };
    const run = action => async () => {
      if (pending) return;
      pending = true;
      try {
        await action();
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        pending = false;
      }
    };
    function button(label, action, cls = "btn btn-sm btn-light-primary") {
      const e = node("button", label, cls);
      e.type = "button";
      e.addEventListener("click", run(action));
      return e;
    }
    function field(parent, key, caption, value, type = "text", required = false) {
      const label = node("label", "", "d-block mb-4");
      label.append(node("span", caption, "form-label"));
      const input = node(type === "textarea" ? "textarea" : "input", "", "form-control");
      if (type !== "textarea") input.type = type;
      input.dataset.field = key;
      input.value = value ?? "";
      input.required = required;
      if (type === "textarea") input.rows = 3;
      label.append(input);
      parent.append(label);
      return input;
    }
    function check(parent, key, caption, value) {
      const label = node("label", "", "form-check form-switch mb-3");
      const input = node("input", "", "form-check-input");
      input.type = "checkbox";
      input.dataset.field = key;
      input.checked = value;
      label.append(input, node("span", caption, "form-check-label"));
      parent.append(label);
      return input;
    }
    const groups = {
      information: {
        title: "Thông tin hiển thị",
        limit: 30,
        fields: [
          ["label", "Tên thông tin", "text", 100],
          ["value", "Nội dung", "textarea", 500]
        ],
        empty: { label: "", value: "", visible: true }
      },
      links: {
        title: "Liên kết liên hệ / mạng xã hội",
        limit: 30,
        fields: [
          ["label", "Tên liên kết", "text", 100],
          ["url", "Link HTTPS / mailto: / tel: / sms:", "text", 1000]
        ],
        empty: { label: "", url: "", visible: true }
      },
      sections: {
        title: "Giới thiệu / kinh nghiệm / dự án",
        limit: 20,
        fields: [
          ["heading", "Tiêu đề khối", "text", 150],
          ["body", "Nội dung", "textarea", 5000]
        ],
        empty: { heading: "", body: "", visible: true }
      },
      skills: {
        title: "Kỹ năng",
        limit: 30,
        fields: [
          ["label", "Tên kỹ năng", "text", 100],
          ["level", "Mức độ (0–100%)", "number", 3]
        ],
        empty: { label: "", level: 80, visible: true }
      },
      videos: {
        title: "Video YouTube",
        limit: 6,
        fields: [
          ["title", "Tiêu đề video", "text", 150],
          ["url", "Link YouTube (watch / youtu.be / Shorts / embed)", "url", 1000]
        ],
        empty: { title: "", url: "", autoplay: true, loop: false, visible: true }
      }
    };
    const values = parent =>
      Object.fromEntries(
        [...parent.querySelectorAll("[data-field]")].map(e => [
          e.dataset.field,
          e.type === "checkbox" ? e.checked : e.type === "number" ? Number(e.value) : e.value
        ])
      );
    function read() {
      const result = { ...draft, ...values(form.querySelector("[data-profile-basic]")) };
      for (const key of Object.keys(groups))
        result[key] = [...form.querySelectorAll('[data-profile-group="' + key + '"] [data-profile-row]')].map(values);
      return result;
    }
    async function save() {
      if (!form.reportValidity()) throw Error("Kiểm tra các ô thông tin trước khi lưu.");
      const content = read();
      const controls = [...form.querySelectorAll("input,textarea,button")];
      controls.forEach(e => (e.disabled = true));
      try {
        data = await request("/draft", { method: "PUT", body: { version: data.version, content } });
        draft = data.draft;
        dirty = false;
        drawState();
      } finally {
        controls.forEach(e => (e.disabled = false));
      }
    }
    function drawState() {
      state.replaceChildren();
      state.append(
        node("span", dirty ? "Có thay đổi chưa lưu. " : data.version ? "Bản nháp đã lưu. " : "Chưa lưu bản nháp. ")
      );
      state.append(node("span", data.published ? "Đang công khai bản đã xuất bản. " : "Chưa công khai. "));
      if (data.homepage) state.append(node("span", "Đang dùng làm trang chủ. ", "text-success"));
      if (data.publicUrl) {
        const a = node("a", "Mở trang công khai ↗", "link-primary");
        a.href = data.publicUrl;
        a.target = "_blank";
        a.rel = "noopener";
        state.append(a);
      }
      toolbar.replaceChildren(
        button(
          "Lưu bản nháp",
          async () => {
            await save();
            App.toast("Đã lưu bản nháp Profile.");
          },
          "btn btn-sm btn-primary"
        )
      );
      const actions = [
        { label: "Xem trước bản nháp đã lưu ↗", href: "/api/addons/personal-profile/preview", target: "_blank" },
        {
          label: "Xuất bản",
          action: run(async () => {
            if (dirty || data.version === 0) await save();
            if (!(await App.confirm("Xuất bản bản nháp đã lưu để mọi người xem?"))) return;
            data = await request("/publish", { method: "POST", body: { version: data.version, confirm: true } });
            drawState();
            App.toast("Đã xuất bản Profile.");
          })
        },
        {
          label: "Tải lại dữ liệu",
          action: run(async () => {
            if (dirty && !(await App.confirm("Bỏ các thay đổi chưa lưu và tải lại?"))) return;
            await load();
          })
        }
      ];
      if (data.canSetHomepage)
        actions.push({
          label: data.homepage ? "Bỏ đặt làm trang chủ" : "Đặt Profile đã xuất bản làm trang chủ",
          action: run(async () => {
            if (!data.published && !data.homepage) throw Error("Xuất bản Profile trước khi đặt làm trang chủ.");
            if (
              !(await App.confirm(
                data.homepage
                  ? "Bỏ Profile khỏi trang chủ?"
                  : "Dùng Profile đã xuất bản làm trang chủ? Trang chủ đang chọn sẽ được thay thế."
              ))
            )
              return;
            data = await request("/homepage", { method: "PUT", body: { enabled: !data.homepage, confirm: true } });
            drawState();
            App.toast("Đã cập nhật trang chủ.");
          })
        });
      if (data.published)
        actions.push(
          { divider: true },
          {
            label: "Ngừng công khai",
            danger: true,
            action: run(async () => {
              if (
                !(await App.confirm(
                  "Ngừng công khai Profile? Nếu đang là trang chủ, website sẽ trở về trang mặc định."
                ))
              )
                return;
              data = await request("/unpublish", { method: "POST", body: { version: data.version, confirm: true } });
              drawState();
              App.toast("Đã ngừng công khai.");
            })
          }
        );
      actions.push(
        { divider: true },
        {
          label: "Xóa toàn bộ Profile",
          danger: true,
          action: run(async () => {
            if (!(await App.confirm("Xóa bản nháp, avatar và Profile đã xuất bản của bạn?"))) return;
            data = await request("/me", { method: "DELETE", body: { version: data.version, confirm: true } });
            draft = data.draft;
            dirty = false;
            draw();
            App.toast("Đã xóa Profile.");
          })
        }
      );
      toolbar.append(App.actionMenu(actions, { label: "Thao tác" }));
    }
    function card(title) {
      const c = node("section", "", "card card-bordered mb-6");
      const body = node("div", "", "card-body p-5 p-lg-7");
      body.append(node("h3", title, "fs-3 mb-5"));
      c.append(body);
      form.append(c);
      return body;
    }
    function draw() {
      form.replaceChildren();
      const basic = card("Thông tin chính");
      basic.dataset.profileBasic = "1";
      const image = node("img", "", "profile-editor-avatar mb-4");
      image.alt = "Ảnh đại diện đang chỉnh sửa";
      image.src = draft.avatar || "/media/avatars/blank.png";
      basic.append(image);
      const upload = field(basic, "upload", "Thay ảnh đại diện (PNG, JPEG, WebP)", "", "file");
      delete upload.dataset.field;
      upload.accept = "image/png,image/jpeg,image/webp";
      upload.addEventListener(
        "change",
        run(async () => {
          const file = upload.files[0];
          if (!file) return;
          if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024)
            throw Error("Chọn ảnh PNG/JPEG/WebP tối đa 10 MB.");
          const bitmap = await createImageBitmap(file);
          try {
            const canvas = document.createElement("canvas");
            const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            draft.avatar = canvas.toDataURL("image/webp", 0.85);
            image.src = draft.avatar;
            dirty = true;
            drawState();
          } finally {
            bitmap.close();
            upload.value = "";
          }
        })
      );
      basic.append(
        button(
          "Xóa ảnh đại diện",
          async () => {
            draft.avatar = "";
            image.src = "/media/avatars/blank.png";
            dirty = true;
            drawState();
          },
          "btn btn-sm btn-light-danger mb-5"
        )
      );
      const fields = [
        ["name", "Tên hiển thị", 100],
        ["title", "Nghề nghiệp / tiêu đề", 150],
        ["status", "Trạng thái / lời chào", 100],
        ["location", "Địa điểm", 150],
        ["slug", "Đường dẫn riêng", 50],
        ["bio", "Giới thiệu ngắn", 5000]
      ];
      for (const [key, label, max] of fields) {
        const e = field(
          basic,
          key,
          label,
          draft[key],
          key === "bio" ? "textarea" : "text",
          ["name", "slug"].includes(key)
        );
        e.maxLength = max;
        if (key === "slug") e.pattern = "[a-z][a-z0-9-]{2,49}";
      }
      field(basic, "accent", "Màu nhấn", draft.accent, "color");
      for (const [key, group] of Object.entries(groups)) {
        const section = card(group.title);
        section.dataset.profileGroup = key;
        if (key === "videos")
          section.append(
            node(
              "p",
              "Nhập link video, không nhập HTML iframe. Tự phát dùng chế độ tắt tiếng; khách có thể bật âm thanh trong trình phát.",
              "text-muted fs-7"
            )
          );
        draft[key].forEach((item, index) => {
          const row = node("div", "", "border rounded p-4 mb-4");
          row.dataset.profileRow = "1";
          const head = node("div", "", "d-flex justify-content-between align-items-center mb-3");
          head.append(node("strong", "Mục " + (index + 1)));
          const change = action => () => {
            draft = read();
            action(draft[key]);
            dirty = true;
            draw();
          };
          head.append(
            App.actionMenu(
              [
                {
                  label: "Đưa lên",
                  action: change(rows => {
                    if (index > 0) [rows[index - 1], rows[index]] = [rows[index], rows[index - 1]];
                  })
                },
                {
                  label: "Đưa xuống",
                  action: change(rows => {
                    if (index < rows.length - 1) [rows[index], rows[index + 1]] = [rows[index + 1], rows[index]];
                  })
                },
                { divider: true },
                {
                  label: "Xóa mục",
                  danger: true,
                  action: run(async () => {
                    if (!(await App.confirm("Xóa mục thông tin này khỏi bản nháp?"))) return;
                    draft = read();
                    draft[key].splice(index, 1);
                    dirty = true;
                    draw();
                  })
                }
              ],
              { label: "Thao tác" }
            )
          );
          row.append(head);
          for (const [name, label, type, max] of group.fields) {
            const input = field(row, name, label, item[name], type, true);
            input.maxLength = max;
            if (type === "number") {
              input.min = "0";
              input.max = "100";
              input.step = "1";
            }
          }
          check(row, "visible", "Hiển thị mục này", item.visible !== false);
          if (key === "videos") {
            check(row, "autoplay", "Tự động phát (tắt tiếng)", item.autoplay);
            check(row, "loop", "Phát lặp lại", item.loop);
          }
          section.append(row);
        });
        section.append(
          button("Thêm mục", async () => {
            draft = read();
            if (draft[key].length >= group.limit) throw Error("Đã đạt giới hạn " + group.limit + " mục.");
            draft[key].push({ ...group.empty });
            dirty = true;
            draw();
            const rows = form.querySelectorAll('[data-profile-group="' + key + '"] [data-profile-row]');
            rows[rows.length - 1].querySelector("input")?.focus();
          })
        );
      }
      drawState();
    }
    async function load() {
      data = await request("/me");
      draft = data.draft;
      dirty = false;
      draw();
    }
    form.addEventListener("input", () => {
      dirty = true;
      state.firstChild.textContent = "Có thay đổi chưa lưu. ";
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      run(async () => {
        await save();
        App.toast("Đã lưu bản nháp Profile.");
      })();
    });
    window.addEventListener("beforeunload", event => {
      if (dirty && root.isConnected) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    await run(load)();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
