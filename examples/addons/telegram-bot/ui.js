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
    const load = async () => {
      const value = await request("/settings");
      settings.elements.chatId.value = value.chatId;
      settings.elements.token.value = "";
      settings.elements.commands.value = JSON.stringify(
        value.commands.length
          ? value.commands
          : [
              { command: "start", description: tr("Bắt đầu", "Start"), reply: tr("Xin chào!", "Welcome!") },
              {
                command: "help",
                description: tr("Trợ giúp", "Help"),
                reply: tr("Liên hệ quản trị viên để được hỗ trợ.", "Contact the administrator for help.")
              }
            ],
        null,
        2
      );
      status.textContent =
        tr("Đã lưu token: ", "Token saved: ") + (value.hasToken ? tr("Có", "Yes") : tr("Chưa", "No"));
    };
    settings.addEventListener("submit", async event => {
      event.preventDefault();
      const submit = settings.querySelector("button");
      submit.disabled = true;
      try {
        const ok = await perform("/settings", "PUT", {
          token: settings.elements.token.value,
          chatId: settings.elements.chatId.value,
          commands: JSON.parse(settings.elements.commands.value)
        });
        if (ok) await load();
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        submit.disabled = false;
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
