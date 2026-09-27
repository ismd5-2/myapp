"use strict";
(() => {
  function init() {
    const root = document.querySelector("[data-admin-root]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    const vi = root.dataset.lang === "vi";
    const words = vi ? {
      users: "Người dùng", admins: "Quản trị viên", configs: "Cấu hình", cron: "Tác vụ", backups: "Bản sao lưu",
      key: "Khóa", value: "Giá trị", type: "Kiểu", description: "Mô tả", public: "Công khai",
      name: "Tên", role: "Vai trò", status: "Trạng thái", login: "Đăng nhập", actions: "Thao tác",
      save: "Lưu", create: "Tạo", edit: "Sửa", remove: "Xóa", run: "Chạy", inspect: "Kiểm tra",
      restore: "Khôi phục", time: "Thời gian", actor: "Người thực hiện", target: "Đối tượng",
      search: "Tìm người dùng", more: "Tải thêm", empty: "Không có dữ liệu", yes: "Có", no: "Không",
      saved: "Đã lưu", removed: "Đã xóa", created: "Đã tạo", failed: "Yêu cầu thất bại",
      confirm: "Xác nhận xóa?", maintenance: "Hãy bật chế độ bảo trì trước khi khôi phục.",
      prompt: "Nhập chính xác chuỗi xác nhận sau để khôi phục:", backup: "Sao lưu ngay",
      cancel: "Hủy", enable: "Bật", disable: "Tắt", next: "Lần chạy tiếp theo"
    } : {
      users: "Users", admins: "Admins", configs: "Configs", cron: "Jobs", backups: "Backups",
      key: "Key", value: "Value", type: "Type", description: "Description", public: "Public",
      name: "Name", role: "Role", status: "Status", login: "Login", actions: "Actions",
      save: "Save", create: "Create", edit: "Edit", remove: "Delete", run: "Run", inspect: "Inspect",
      restore: "Restore", time: "Time", actor: "Actor", target: "Target",
      search: "Search users", more: "Load more", empty: "No data", yes: "Yes", no: "No",
      saved: "Saved", removed: "Deleted", created: "Created", failed: "Request failed",
      confirm: "Confirm deletion?", maintenance: "Enable maintenance mode before restoring.",
      prompt: "Type this exact confirmation to restore:", backup: "Back up now",
      cancel: "Cancel", enable: "Enable", disable: "Disable", next: "Next run"
    };
    const panel = root.querySelector("[data-admin-panel]");
    const message = root.querySelector("[data-admin-message]");
    let tab = "users", userPage = 1, auditCursor = null, editingKey = null;
    const node = (tag, text = "", cls = "") => {
      const item = document.createElement(tag);
      item.textContent = text == null ? "" : String(text);
      if (cls) item.className = cls;
      return item;
    };
    const button = (label, action, cls = "btn btn-sm btn-light") => {
      const item = node("button", label, cls); item.type = "button"; item.addEventListener("click", action); return item;
    };
    const input = (value = "", type = "text") => {
      const item = document.createElement("input"); item.type = type; item.className = "form-control form-control-sm";
      if (type === "checkbox") item.checked = Boolean(value); else item.value = value == null ? "" : String(value);
      return item;
    };
    const select = (values, current) => {
      const item = document.createElement("select"); item.className = "form-select form-select-sm";
      values.forEach(value => { const opt = node("option", value); opt.value = value; item.append(opt); });
      item.value = current; return item;
    };
    const cell = (row, content) => {
      const td = document.createElement("td");
      if (content instanceof Node) td.append(content); else td.textContent = content == null ? "" : String(content);
      row.append(td); return td;
    };
    const table = labels => {
      const wrap = node("div", "", "table-responsive");
      const t = node("table", "", "table table-row-bordered align-middle");
      const head = document.createElement("thead"), tr = document.createElement("tr");
      labels.forEach(label => tr.append(node("th", label))); head.append(tr); t.append(head);
      const body = document.createElement("tbody"); t.append(body); wrap.append(t); panel.append(wrap); return body;
    };
    const field = (form, label, control) => {
      const wrap = node("label", "", "d-block mb-3");
      wrap.append(node("span", label, "form-label"), control); form.append(wrap); return control;
    };
    const request = async (url, options) => (await App.request(url, options)).data;
    const note = (value, error = false) => {
      message.textContent = value; message.className = "alert " + (error ? "alert-danger" : "alert-success");
    };
    async function perform(task, success) {
      try { await task(); note(success || words.saved); await summary(); }
      catch (error) { note(error.message || words.failed, true); }
    }
    const heading = title => panel.append(node("h2", title, "fs-3 mb-5"));
    const empty = body => { if (!body.children.length) { const row = document.createElement("tr"); cell(row, words.empty); body.append(row); } };
    const formatted = value => value == null ? "" : new Date(value).toLocaleString(vi ? "vi-VN" : "en-US");
    const valueText = value => typeof value === "string" ? value : JSON.stringify(value);
    const parseValue = (raw, type) => {
      if (type === "string") return raw;
      if (type === "null") return null;
      if (type === "number") { const number = Number(raw); if (!raw.trim() || !Number.isFinite(number)) throw new Error("Invalid number"); return number; }
      if (type === "boolean") { if (raw !== "true" && raw !== "false") throw new Error("Use true or false"); return raw === "true"; }
      const parsed = JSON.parse(raw);
      if (type === "array" && !Array.isArray(parsed)) throw new Error("Expected array");
      if (type === "object" && (parsed === null || Array.isArray(parsed) || typeof parsed !== "object")) throw new Error("Expected object");
      return parsed;
    };
    async function summary() {
      const result = await request("/api/admin");
      const box = root.querySelector("[data-admin-summary]"); box.replaceChildren();
      for (const [key, value] of [["users", result.users], ["admins", result.admins], ["cron", result.cronJobs], ["backups", result.backups]]) {
        const col = node("div", "", "col-6 col-lg-3"), card = node("div", "", "card card-body");
        card.append(node("div", words[key], "text-muted"), node("strong", value, "fs-2")); col.append(card); box.append(col);
      }
    }
    async function users(page = 1, query = "") {
      if (page === 1) { panel.replaceChildren(); heading(words.users); }
      let search = panel.querySelector("[data-admin-search]");
      if (!search) {
        search = input(query, "search"); search.placeholder = words.search; search.dataset.adminSearch = "1";
        panel.append(search);
        search.addEventListener("change", () => { userPage = 1; users(1, search.value).catch(error => note(error.message, true)); });
      }
      const result = await request("/api/admin/users?page=" + page + "&limit=25&q=" + encodeURIComponent(query));
      let body = panel.querySelector("tbody");
      if (!body) body = table([words.users, words.role, words.status, words.login, "Active", words.actions]);
      if (page === 1) body.replaceChildren();
      for (const user of result.items) {
        const row = document.createElement("tr"), who = node("div");
        who.append(node("strong", user.name || user.username || user.email), node("div", user.email, "text-muted"));
        cell(row, who);
        const role = select(["user", "admin"], user.role), status = select(["active", "disabled", "banned"], user.status);
        const login = input(user.permissions?.login !== false, "checkbox");
        const active = input(user.active !== false, "checkbox");
        cell(row, role); cell(row, status); cell(row, login); cell(row, active);
        cell(row, button(words.save, () => perform(async () => {
          await request("/api/admin/users/" + encodeURIComponent(user._id), {
            method: "PATCH", body: { role: role.value, status: status.value, active: active.checked, permissions: { login: login.checked } }
          }); await users(1, search.value);
        })));
        body.append(row);
      }
      empty(body);
      panel.querySelector("[data-admin-more]")?.remove();
      if (page * 25 < result.total) {
        const more = button(words.more, () => { userPage++; users(userPage, search.value).catch(error => note(error.message, true)); });
        more.dataset.adminMore = "1"; panel.append(more);
      }
    }
    async function configs() {
      editingKey = null; panel.replaceChildren(); heading(words.configs);
      const form = document.createElement("form"); form.className = "row mb-5";
      const key = field(form, words.key, input()), type = field(form, words.type, select(["string", "number", "boolean", "array", "object", "null"], "string"));
      const value = field(form, words.value, document.createElement("textarea")); value.className = "form-control";
      const description = field(form, words.description, input()), publicInput = field(form, words.public, input(false, "checkbox"));
      form.append(button(words.cancel, () => { editingKey = null; form.reset(); key.disabled = false; }));
      const submit = node("button", words.save, "btn btn-primary ms-2"); submit.type = "submit"; form.append(submit);
      panel.append(form);
      form.addEventListener("submit", event => {
        event.preventDefault();
        perform(async () => {
          const payload = { value: parseValue(value.value, type.value), type: type.value, description: description.value, public: publicInput.checked };
          if (editingKey) await request("/api/admin/configs/" + encodeURIComponent(editingKey), { method: "PUT", body: payload });
          else await request("/api/admin/configs", { method: "POST", body: { key: key.value.trim(), ...payload } });
          editingKey = null; await configs();
        });
      });
      const body = table([words.key, words.value, words.type, words.public, words.actions]);
      const items = await request("/api/admin/configs");
      for (const item of items) {
        const row = document.createElement("tr");
        cell(row, item.key); cell(row, valueText(item.value)); cell(row, item.type); cell(row, item.public ? words.yes : words.no);
        const actions = node("div", "", "d-flex gap-2");
        actions.append(button(words.edit, () => {
          editingKey = item.key; key.value = item.key; key.disabled = true; type.value = item.type;
          value.value = valueText(item.value); description.value = item.description || ""; publicInput.checked = item.public; key.focus();
        }));
        actions.append(button(words.remove, () => {
          if (confirm(words.confirm)) perform(async () => { await request("/api/admin/configs/" + encodeURIComponent(item.key), { method: "DELETE" }); await configs(); }, words.removed);
        }, "btn btn-sm btn-light-danger"));
        cell(row, actions); body.append(row);
      }
      empty(body);
    }
    async function cron() {
      panel.replaceChildren(); heading(words.cron);
      const form = document.createElement("form");
      const name = field(form, words.name, input()), time = field(form, words.next + " (HH:MM)", input("03:00", "time"));
      name.required = true; time.required = true;
      const submit = node("button", words.create, "btn btn-primary mb-5"); submit.type = "submit"; form.append(submit); panel.append(form);
      form.addEventListener("submit", event => { event.preventDefault(); perform(async () => {
        await request("/api/admin/cron", { method: "POST", body: { name: name.value, schedule: { type: "daily", time: time.value } } }); await cron();
      }, words.created); });
      const body = table([words.name, words.next, words.status, words.actions]);
      const items = await request("/api/admin/cron");
      for (const job of items) {
        const row = document.createElement("tr"); cell(row, job.name); cell(row, formatted(job.nextRunAt)); cell(row, job.lastStatus);
        const actions = node("div", "", "d-flex gap-2");
        actions.append(button(job.enabled ? words.disable : words.enable, () => perform(async () => {
          await request("/api/admin/cron/" + job._id, { method: "PATCH", body: { enabled: !job.enabled } }); await cron();
        })));
        actions.append(button(words.edit, () => {
          const nextTime = prompt(words.next + " (HH:MM)", job.schedule?.time || "03:00");
          if (nextTime === null) return;
          perform(async () => { await request("/api/admin/cron/" + job._id, { method: "PATCH", body: { schedule: { type: "daily", time: nextTime } } }); await cron(); });
        }));
        actions.append(button(words.run, () => perform(async () => {
          await request("/api/admin/cron/" + job._id + "/run", { method: "POST" }); await cron();
        })));
        actions.append(button(words.remove, () => { if (confirm(words.confirm)) perform(async () => {
          await request("/api/admin/cron/" + job._id, { method: "DELETE" }); await cron();
        }, words.removed); }, "btn btn-sm btn-light-danger"));
        cell(row, actions); body.append(row);
      }
      empty(body);
    }
    async function backups() {
      panel.replaceChildren(); heading(words.backups);
      panel.append(button(words.backup, () => perform(async () => {
        await request("/api/admin/backups", { method: "POST" }); await backups();
      }, words.created), "btn btn-primary mb-5"));
      const body = table(["ID", words.time, words.actions]);
      const items = await request("/api/admin/backups");
      for (const item of items) {
        const row = document.createElement("tr"); cell(row, item.id); cell(row, formatted(item.createdAt));
        const actions = node("div", "", "d-flex gap-2");
        actions.append(button(words.inspect, () => perform(async () => {
          const info = await request("/api/admin/backups/" + encodeURIComponent(item.id) + "/inspect");
          if (!info.restorable) throw new Error(info.reason || words.failed);
          const summary = (info.collections || []).map(collection => collection.name + ": " + collection.documents).join("\n");
          const confirmation = prompt(words.prompt + "\n" + summary + "\n" + info.confirmation);
          if (confirmation !== info.confirmation) return;
          await request("/api/admin/backups/" + encodeURIComponent(item.id) + "/restore", { method: "POST", body: { confirmation } });
          await backups();
        }, words.saved)));
        cell(row, actions); body.append(row);
      }
      empty(body);
      panel.append(node("p", words.maintenance, "text-muted mt-3"));
    }
    async function audit(cursor = null) {
      if (!cursor) { panel.replaceChildren(); heading(vi ? "Nhật ký quản trị" : "Audit log"); }
      const result = await request("/api/admin/audit?limit=25" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
      let body = panel.querySelector("tbody");
      if (!body) body = table([words.time, words.actor, words.actions, words.target]);
      for (const item of result.items) {
        const row = document.createElement("tr");
        cell(row, formatted(item.createdAt)); cell(row, item.actor?.email || item.actor?.name || "");
        cell(row, item.action); cell(row, item.target); body.append(row);
      }
      empty(body);
      panel.querySelector("[data-admin-more]")?.remove();
      auditCursor = result.nextCursor;
      if (auditCursor) { const more = button(words.more, () => audit(auditCursor).catch(error => note(error.message, true))); more.dataset.adminMore = "1"; panel.append(more); }
    }
    const views = { users, configs, cron, backups, audit };
    async function show(next) {
      tab = next; message.classList.add("d-none"); panel.replaceChildren();
      for (const button of root.querySelectorAll("[data-admin-tab]")) {
        button.classList.toggle("btn-primary", button.dataset.adminTab === tab);
        button.classList.toggle("btn-light", button.dataset.adminTab !== tab);
      }
      try { await views[tab](); } catch (error) { note(error.message || words.failed, true); }
    }
    root.querySelectorAll("[data-admin-tab]").forEach(item => item.addEventListener("click", () => show(item.dataset.adminTab)));
    root.querySelector("[data-admin-refresh]").addEventListener("click", () => { summary().catch(error => note(error.message, true)); show(tab); });
    summary().catch(error => note(error.message, true)); show("users");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true }); else init();
})();
