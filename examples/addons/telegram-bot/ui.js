(() => {
  const init = async () => {
    const root = document.querySelector("[data-telegram-bot]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    const vi = document.documentElement.lang === "vi";
    const tr = (vn, en) => (vi ? vn : en);
    const settings = root.querySelector("[data-bot-settings]");
    const status = root.querySelector("[data-bot-status]");
    const request = async (path, options = {}) => (await App.request("/api/addons/telegram-bot" + path, options)).data;
    const perform = async (path, method = "POST", body) => {
      try {
        const result = await request(path, { method, body });
        status.textContent = JSON.stringify(result, null, 2);
        App.toast(tr("Thao tác thành công", "Operation successful"));
        return true;
      } catch (error) {
        App.toast(error.message, true);
        return false;
      }
    };
    const commandRows = root.querySelector("[data-bot-commands]");
    const add = root.querySelector("[data-bot-add-command]");
    let saving = false;
    const commands = () =>
      [...commandRows.children].map(row =>
        Object.fromEntries(
          [...row.querySelectorAll("[data-command-field]")].map(input => [input.dataset.commandField, input.value])
        )
      );
    const validateCommands = () => {
      const counts = new Map();
      for (const item of commands()) counts.set(item.command, (counts.get(item.command) || 0) + 1);
      for (const row of commandRows.children) {
        const input = row.querySelector('[data-command-field="command"]');
        input.setCustomValidity(counts.get(input.value) > 1 ? tr("Lệnh đã tồn tại.", "Command already exists.") : "");
      }
    };
    const addCommand = (item = {}) => {
      if (commandRows.children.length >= 100 || saving) return;
      const row = document.createElement("div");
      row.className = "border rounded p-4";
      for (const [field, label, limit] of [
        ["command", tr("Lệnh (không có dấu /)", "Command (without /)"), 32],
        ["description", tr("Mô tả lệnh", "Command description"), 256],
        ["reply", tr("Nội dung trả lời", "Reply content"), 4096]
      ]) {
        const wrap = document.createElement("label");
        wrap.className = "d-block mb-3";
        const caption = document.createElement("span");
        caption.className = "form-label d-block";
        caption.textContent = label;
        const input = document.createElement(field === "reply" ? "textarea" : "input");
        input.className = "form-control";
        input.dataset.commandField = field;
        input.value = item[field] || "";
        input.required = true;
        input.maxLength = limit;
        if (field === "reply") input.rows = 3;
        if (field === "command") {
          input.pattern = "[a-z0-9_]{1,32}";
          input.placeholder = "start";
        }
        input.addEventListener("input", validateCommands);
        wrap.append(caption, input);
        row.append(wrap);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-sm btn-light-danger";
      remove.textContent = tr("Xóa lệnh", "Delete command");
      remove.addEventListener("click", async () => {
        if (saving || !(await App.confirm(tr("Xóa dòng lệnh này?", "Delete this command row?"))) || saving) return;
        row.remove();
        add.disabled = commandRows.children.length >= 100;
        validateCommands();
      });
      row.append(remove);
      commandRows.append(row);
      add.disabled = commandRows.children.length >= 100;
      return row;
    };
    add.addEventListener("click", () => addCommand()?.querySelector("input").focus());
    const load = async () => {
      const value = await request("/settings");
      settings.elements.chatId.value = value.chatId;
      settings.elements.token.value = "";
      commandRows.replaceChildren();
      for (const item of value.commands) addCommand(item);
      add.disabled = commandRows.children.length >= 100;
      status.textContent =
        tr("Đã lưu token: ", "Token saved: ") + (value.hasToken ? tr("Có", "Yes") : tr("Chưa", "No"));
    };
    settings.addEventListener("submit", async event => {
      event.preventDefault();
      if (saving) return;
      validateCommands();
      if (!settings.reportValidity()) return;
      const body = {
        token: settings.elements.token.value,
        chatId: settings.elements.chatId.value,
        commands: commands()
      };
      saving = true;
      const controls = [...settings.querySelectorAll("input, textarea, button")];
      controls.forEach(input => {
        input.disabled = true;
      });
      try {
        const ok = await perform("/settings", "PUT", body);
        if (ok) {
          saving = false;
          await load();
        }
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        saving = false;
        controls.forEach(input => {
          input.disabled = false;
        });
        add.disabled = commandRows.children.length >= 100;
      }
    });
    const updates = async () => {
      const values = await request("/updates");
      const list = root.querySelector("[data-bot-updates]");
      list.replaceChildren();
      for (const item of values) {
        const row = document.createElement("div");
        row.className = "border-bottom py-3";
        row.textContent = `${new Date(item.createdAt).toLocaleString()} · ${item.chatId}: ${item.text}`;
        list.append(row);
      }
    };
    root.querySelector("[data-bot-actions]").append(
      App.actionMenu(
        [
          { label: tr("Kiểm tra bot", "Check bot"), action: () => perform("/check") },
          { label: tr("Đồng bộ lệnh", "Sync commands"), action: () => perform("/commands") },
          {
            label: tr("Bật webhook", "Enable webhook"),
            action: async () => {
              if (
                await App.confirm(
                  tr("Kết nối bot với webhook website này?", "Connect this bot to the website webhook?")
                )
              )
                await perform("/webhook");
            }
          },
          { label: tr("Trạng thái webhook", "Webhook status"), action: () => perform("/webhook", "GET") },
          {
            label: tr("Tin nhắn gần đây", "Recent messages"),
            action: () => updates().catch(error => App.toast(error.message, true))
          },
          { divider: true },
          {
            label: tr("Tắt webhook", "Disable webhook"),
            danger: true,
            action: async () => {
              if (await App.confirm(tr("Tắt webhook bot?", "Disable the bot webhook?")))
                await perform("/webhook", "DELETE");
            }
          }
        ],
        { label: tr("Thao tác Bot", "Bot actions") }
      )
    );
    root.querySelector("[data-bot-send]").addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const submit = form.querySelector("button");
      submit.disabled = true;
      try {
        if (await perform("/send", "POST", { text: form.elements.text.value })) form.reset();
      } finally {
        submit.disabled = false;
      }
    });
    try {
      await load();
      await updates();
    } catch (error) {
      App.toast(error.message, true);
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
