(() => {
  const init = async () => {
    const root = document.querySelector("[data-telegram-bot]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    const vi = document.documentElement.lang === "vi";
    const tr = (vn, en) => (vi ? vn : en);
    const $ = selector => root.querySelector(selector);
    const settings = $("[data-bot-settings]");
    import("/api/admin/assets/js/telegram-roles.js")
      .then(() => window.watchTelegramRole(settings.elements.token, "addon"))
      .catch(() => {});
    const composer = $("[data-bot-send]");
    const moderator = $("[data-bot-moderate]");
    const profile = $("[data-bot-profile]");
    const inspect = $("[data-bot-inspect]");
    const commandsHost = $("[data-bot-commands]");
    const add = $("[data-bot-add-command]");
    const selected = new Set();
    const tables = new Map();
    let saving = false;
    let settingsLoaded = false;
    let settingsDirty = false;
    settings.querySelectorAll("input, textarea, select, button").forEach(input => (input.disabled = true));
    settings.addEventListener("input", () => (settingsDirty = true));
    settings.addEventListener("change", () => (settingsDirty = true));
    let disposed = false;
    const controller = new AbortController();
    const area = $("[data-store-open]");
    area?.addEventListener(
      "toggle",
      async () => {
        if (disposed || !area.open || area.dataset.loaded) return;
        area.dataset.loaded = "1";
        const slot = $("[data-store-root]");
        try {
          const { data } = await App.request("/api/admin/core/telegram", { signal: controller.signal });
          const bots = data.bots.filter(b => b.purpose === "storefront");
          if (!bots.length) {
            slot.textContent = tr("Chưa có bot cửa hàng.", "No storefront bots yet.");
            return;
          }
          await import("/api/admin/assets/js/telegram-store.js");
          if (disposed) return;
          const picker = document.createElement("select"),
            panel = document.createElement("div");
          picker.className = "form-select mb-4";
          picker.setAttribute("aria-label", tr("Bot cửa hàng", "Storefront bot"));
          for (const b of bots) picker.add(new Option(b.name, b._id));
          slot.replaceChildren(picker, panel);
          picker.onchange = () => {
            const host = document.createElement("div");
            panel.replaceChildren(host);
            window.renderTelegramStore(host, picker.value, controller.signal);
          };
          picker.onchange();
        } catch (e) {
          if (!disposed) {
            delete area.dataset.loaded;
            slot.textContent = e.message;
          }
        }
      },
      { signal: controller.signal }
    );
    let refreshing = false;
    let refreshAgain = false;
    let botBusy = false;
    let savedChatId = "";
    let profileLoaded = false;
    let profileLoading = false;
    const profileDirty = new Set();

    const node = (tag, text = "", className = "") => {
      const value = document.createElement(tag);
      value.textContent = String(text ?? "");
      value.className = className;
      return value;
    };
    const request = async (path, options = {}) => {
      const response = await App.request("/api/addons/telegram-bot" + path, options);
      return response.data;
    };
    const ids = value => [
      ...new Set(
        String(value || "")
          .split(/[,\s]+/)
          .filter(Boolean)
      )
    ];
    const chatPattern = /^(?:-?(?!0+$)\d{1,20}|@[A-Za-z0-9_]{5,32})$/;
    const when = value => (value ? App.formatDateTime(value) : "—");
    const yesNo = value => (value ? tr("Có", "Yes") : tr("Không", "No"));
    const statusText = value => {
      const labels = {
        sent: tr("Đã gửi", "Sent"),
        failed: tr("Thất bại", "Failed"),
        received: tr("Đã nhận", "Received"),
        processed: tr("Đã xử lý", "Processed"),
        replied: tr("Đã trả lời", "Replied"),
        ignored: tr("Đã bỏ qua", "Ignored"),
        pending: tr("Đang chờ", "Pending"),
        unauthorized: tr("Không có quyền", "Unauthorized"),
        denied: tr("Bị từ chối", "Denied"),
        skipped: tr("Chưa gửi", "Not sent"),
        administrator: tr("Quản trị viên", "Administrator"),
        creator: tr("Chủ nhóm", "Owner"),
        member: tr("Thành viên", "Member"),
        restricted: tr("Bị hạn chế", "Restricted"),
        left: tr("Đã rời chat", "Left"),
        kicked: tr("Bị cấm", "Banned")
      };
      return labels[value] || value || "—";
    };
    const errorText = value => {
      if (!value) return "";
      if (typeof value === "string") return value;
      return [
        value.code,
        value.description,
        value.retryAfter ? tr("Thử lại sau ", "Retry after ") + value.retryAfter + "s" : ""
      ]
        .filter(Boolean)
        .join(" · ");
    };
    const detailList = (target, values) => {
      const list = node("dl", "", "row mb-0 fs-7");
      for (const [label, value] of values) {
        list.append(
          node("dt", label, "col-sm-6 text-muted fw-normal py-2"),
          node("dd", value, "col-sm-6 fw-semibold py-2 mb-0 text-break")
        );
      }
      target.replaceChildren(list);
      target.classList.remove("text-muted");
    };
    const busy = async (form, task) => {
      if (form.dataset.busy || disposed) return;
      form.dataset.busy = "1";
      form.setAttribute("aria-busy", "true");
      const submit = form.querySelector('[type="submit"]');
      const submitText = submit?.textContent;
      if (submit) submit.textContent = tr("Đang xử lý…", "Working…");
      const controls = [...form.querySelectorAll("input, textarea, select, button")].map(input => [
        input,
        input.disabled
      ]);
      controls.forEach(([input]) => (input.disabled = true));
      try {
        await task();
      } catch (error) {
        if (!disposed) App.toast(error.message, true);
      } finally {
        controls.forEach(([input, wasDisabled]) => (input.disabled = wasDisabled));
        delete form.dataset.busy;
        form.removeAttribute("aria-busy");
        if (submit) submit.textContent = submitText;
      }
    };
    const showTab = name => {
      for (const button of root.querySelectorAll("[data-bot-tab]")) {
        const active = button.dataset.botTab === name;
        button.classList.toggle("active", active);
        button.setAttribute("aria-selected", String(active));
        button.tabIndex = active ? 0 : -1;
      }
      for (const panel of root.querySelectorAll("[data-bot-panel]")) panel.hidden = panel.dataset.botPanel !== name;
      if (name === "bot" && !profileLoaded) loadProfile();
    };
    for (const button of root.querySelectorAll("[data-bot-tab]")) {
      button.addEventListener("click", () => showTab(button.dataset.botTab));
      button.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = [...root.querySelectorAll("[data-bot-tab]")];
        const index = buttons.indexOf(button);
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : (index + (event.key === "ArrowLeft" ? -1 : 1) + buttons.length) % buttons.length;
        showTab(buttons[next].dataset.botTab);
        buttons[next].focus();
      });
    }
    showTab("settings");

    const makeField = (label, type, value, options = {}) => {
      const wrap = node("label", "", "d-block mb-3");
      const input = document.createElement(type === "textarea" ? "textarea" : type === "select" ? "select" : "input");
      input.className = type === "select" ? "form-select" : "form-control";
      if (type !== "textarea" && type !== "select") input.type = type;
      if (options.choices)
        for (const [key, text] of options.choices) {
          const option = node("option", text);
          option.value = key;
          input.append(option);
        }
      Object.assign(input, options);
      input.value = value ?? "";
      wrap.append(node("span", label, "form-label d-block"), input);
      return { wrap, input };
    };
    const formatting = [
      ["", tr("Văn bản thuần", "Plain text")],
      ["HTML", "HTML"],
      ["MarkdownV2", "MarkdownV2"]
    ];
    const buttonEditor = (host, initial = []) => {
      const rows = node("div", "", "d-flex flex-column gap-3 mb-3");
      const addButton = node("button", tr("Thêm nút", "Add button"), "btn btn-sm btn-light-primary");
      addButton.type = "button";
      host.replaceChildren(rows, addButton);
      host.prepend(
        node(
          "p",
          tr(
            "Nút URL mở liên kết; nút lệnh gọi lệnh đã cấu hình. Số hàng 1–8, tối đa 8 nút mỗi hàng.",
            "URL buttons open a link; command buttons run a configured command. Rows 1–8, up to 8 buttons per row."
          ),
          "text-muted fs-7 mb-3"
        )
      );
      const read = () => {
        const grouped = new Map();
        for (const row of rows.children) {
          const number = Number(row.querySelector("[data-button-row]").value);
          const text = row.querySelector("[data-button-text]").value.trim();
          const action = row.querySelector("[data-button-action]").value;
          const value = row.querySelector("[data-button-value]").value.trim();
          if (!grouped.has(number)) grouped.set(number, []);
          grouped.get(number).push({ text, [action]: value });
        }
        return [...grouped.entries()].sort(([a], [b]) => a - b).map(([, values]) => values);
      };
      const validate = () => {
        const counts = new Map();
        for (const row of rows.children) {
          const input = row.querySelector("[data-button-row]");
          counts.set(input.value, (counts.get(input.value) || 0) + 1);
        }
        for (const row of rows.children) {
          const input = row.querySelector("[data-button-row]");
          input.setCustomValidity(
            counts.get(input.value) > 8 ? tr("Tối đa 8 nút mỗi hàng.", "Maximum 8 buttons per row.") : ""
          );
        }
      };
      const insert = (item = {}, position = 1) => {
        if (rows.children.length >= 64) return;
        const row = node("div", "", "border rounded p-3");
        const grid = node("div", "", "row g-3");
        const text = makeField(tr("Nhãn nút", "Button label"), "text", item.text, { required: true, maxLength: 64 });
        text.input.dataset.buttonText = "1";
        const rowNumber = makeField(tr("Hàng", "Row"), "number", position, { required: true, min: 1, max: 8, step: 1 });
        rowNumber.input.dataset.buttonRow = "1";
        const action = makeField(tr("Thao tác", "Action"), "select", item.command ? "command" : "url", {
          choices: [
            ["url", "URL"],
            ["command", tr("Lệnh", "Command")]
          ]
        });
        action.input.dataset.buttonAction = "1";
        const target = makeField(tr("Liên kết / lệnh", "Link / command"), "text", item.url || item.command, {
          required: true
        });
        target.input.dataset.buttonValue = "1";
        const update = () => {
          const command = action.input.value === "command";
          target.input.type = command ? "text" : "url";
          target.input.pattern = command ? "[a-z0-9_]{1,32}" : "(?:https?://|tg://).+";
          target.input.maxLength = command ? 32 : 2048;
          target.input.placeholder = command ? "start" : "https://example.com";
        };
        action.input.addEventListener("change", update);
        rowNumber.input.addEventListener("input", validate);
        update();
        for (const [field, width] of [
          [text, "col-md-4"],
          [rowNumber, "col-md-2"],
          [action, "col-md-2"],
          [target, "col-md-4"]
        ]) {
          const cell = node("div", "", width);
          cell.append(field.wrap);
          grid.append(cell);
        }
        const remove = node("button", tr("Xóa nút", "Remove button"), "btn btn-sm btn-light-danger");
        remove.type = "button";
        remove.addEventListener("click", () => {
          row.remove();
          host.dispatchEvent(new Event("input", { bubbles: true }));
          addButton.disabled = false;
          validate();
        });
        row.append(grid, remove);
        rows.append(row);
        host.dispatchEvent(new Event("input", { bubbles: true }));
        addButton.disabled = rows.children.length >= 64;
        return text.input;
      };
      addButton.addEventListener("click", () => insert()?.focus());
      for (const [index, row] of initial.entries()) for (const item of row) insert(item, index + 1);
      return { read, validate };
    };
    const sendButtons = buttonEditor($("[data-bot-send-buttons]"));
    const commands = () =>
      [...commandsHost.children].map(row => {
        const value = Object.fromEntries(
          [...row.querySelectorAll("[data-command-field]")].map(input => [
            input.dataset.commandField,
            input.type === "checkbox" ? input.checked : input.value
          ])
        );
        value.buttons = row.buttonEditor.read();
        return value;
      });
    const validateCommands = () => {
      const counts = new Map();
      for (const item of commands()) counts.set(item.command, (counts.get(item.command) || 0) + 1);
      for (const row of commandsHost.children) {
        const input = row.querySelector('[data-command-field="command"]');
        input.setCustomValidity(
          ["id", "bot_status"].includes(input.value)
            ? tr(
                "Tên lệnh này dành cho lệnh hệ thống /id và /bot_status.",
                "This name is reserved for the built-in /id and /bot_status commands."
              )
            : counts.get(input.value) > 1
              ? tr("Lệnh đã tồn tại.", "Command already exists.")
              : ""
        );
        row.buttonEditor.validate();
      }
    };
    const addCommand = (item = {}) => {
      if (commandsHost.children.length >= 100 || saving) return;
      const row = node("div", "", "border rounded p-4");
      const grid = node("div", "", "row g-4");
      for (const [key, label, type, limit] of [
        ["command", tr("Lệnh (không có dấu /)", "Command (without /)"), "text", 32],
        ["description", tr("Mô tả lệnh", "Command description"), "text", 256]
      ]) {
        const field = makeField(label, type, item[key], { required: true, maxLength: limit });
        field.input.dataset.commandField = key;
        if (key === "command") {
          field.input.pattern = "[a-z0-9_]{1,32}";
          field.input.placeholder = "start";
        }
        field.input.addEventListener("input", validateCommands);
        const cell = node("div", "", "col-md-6");
        cell.append(field.wrap);
        grid.append(cell);
      }
      const reply = makeField(tr("Nội dung trả lời", "Reply content"), "textarea", item.reply, {
        required: true,
        rows: 3,
        maxLength: 4096
      });
      reply.input.dataset.commandField = "reply";
      const mode = makeField(tr("Định dạng trả lời", "Reply formatting"), "select", item.parseMode || "", {
        choices: formatting
      });
      mode.input.dataset.commandField = "parseMode";
      const owner = node("label", "", "form-check form-switch form-check-custom form-check-solid mb-4");
      const ownerInput = document.createElement("input");
      ownerInput.type = "checkbox";
      ownerInput.className = "form-check-input";
      ownerInput.dataset.commandField = "ownerOnly";
      ownerInput.checked = Boolean(item.ownerOnly);
      owner.append(
        ownerInput,
        node("span", tr("Chỉ chủ bot được dùng lệnh", "Only bot owners can use this command"), "form-check-label")
      );
      const buttons = node("details", "", "mb-4");
      buttons.append(node("summary", tr("Nút tương tác", "Inline buttons"), "fw-semibold fs-7 cursor-pointer"));
      const editor = node("div", "", "mt-3");
      buttons.append(editor);
      row.buttonEditor = buttonEditor(editor, item.buttons || []);
      const remove = node("button", tr("Xóa lệnh", "Delete command"), "btn btn-sm btn-light-danger");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        if (saving || !(await App.confirm(tr("Xóa dòng lệnh này?", "Delete this command row?"))) || saving) return;
        row.remove();
        settingsDirty = true;
        add.disabled = commandsHost.children.length >= 100;
        validateCommands();
      });
      row.append(grid, reply.wrap, mode.wrap, owner, buttons, remove);
      commandsHost.append(row);
      settingsDirty = true;
      add.disabled = commandsHost.children.length >= 100;
      return row;
    };
    add.addEventListener("click", () => addCommand()?.querySelector("input").focus());
    const renderSettings = value => {
      settings.querySelectorAll("input, textarea, select, button").forEach(input => (input.disabled = false));
      settings.elements.ownerIds.setCustomValidity("");
      settings.elements.chatId.setCustomValidity("");
      savedChatId = value.chatId || "";
      settings.elements.chatId.value = savedChatId;
      settings.elements.token.value = "";
      settings.elements.ownerIds.value = (value.ownerIds || []).join("\n");
      settings.elements.autoReply.checked = value.autoReply !== false;
      settings.elements.welcomeText.value = value.welcomeText || "";
      settings.elements.parseMode.value = value.parseMode || "";
      commandsHost.replaceChildren();
      for (const item of value.commands || []) addCommand(item);
      add.disabled = commandsHost.children.length >= 100;
      const tokenStatus = $("[data-bot-token-status]");
      tokenStatus.classList.toggle("text-danger", !!value.ownershipConflict);
      tokenStatus.textContent = value.ownershipConflict
        ? tr(
            "Bot này trùng với bot đăng nhập hoặc bot Core. Addon đã tạm dừng gửi và nhận tin cho bot này. Hãy lưu token của một bot riêng. Cửa hàng Core vẫn hoạt động.",
            "This bot is already assigned to Login or Core. Sending and receiving are paused for this bot. Save a separate bot token. Core stores remain available."
          )
        : value.hasToken
          ? tr("Token đã được lưu. Để trống để giữ token hiện có.", "A token is saved. Leave empty to keep it.")
          : tr("Chưa lưu token.", "No token saved.");
      settingsLoaded = true;
      settingsDirty = false;
    };
    settings.addEventListener("submit", event => {
      event.preventDefault();
      if (!settingsLoaded || saving) return;
      validateCommands();
      const owners = ids(settings.elements.ownerIds.value);
      settings.elements.ownerIds.setCustomValidity(
        owners.length > 50
          ? tr("Tối đa 50 chủ bot.", "Maximum 50 bot owners.")
          : owners.some(id => !/^[1-9]\d{0,19}$/.test(id))
            ? tr("User ID phải là số dương.", "User IDs must be positive numbers.")
            : commands().some(item => item.ownerOnly) && !owners.length
              ? tr(
                  "Nhập ít nhất một chủ bot để sử dụng lệnh riêng.",
                  "Enter at least one owner to use owner-only commands."
                )
              : ""
      );
      settings.elements.chatId.setCustomValidity(
        savedChatId !== settings.elements.chatId.value &&
          settings.elements.chatId.value &&
          !chatPattern.test(settings.elements.chatId.value.trim())
          ? tr("Chat ID không hợp lệ.", "Invalid Chat ID.")
          : ""
      );
      if (!settings.reportValidity()) return;
      const body = {
        token: settings.elements.token.value,
        chatId: settings.elements.chatId.value.trim(),
        ownerIds: owners,
        autoReply: settings.elements.autoReply.checked,
        welcomeText: settings.elements.welcomeText.value,
        parseMode: settings.elements.parseMode.value,
        commands: commands()
      };
      busy(settings, async () => {
        saving = true;
        try {
          const result = await request("/settings", { method: "PUT", body });
          saving = false;
          if (disposed) return;
          renderSettings(result);
          App.toast(tr("Đã lưu cấu hình bot.", "Bot settings saved."));
          refresh();
        } finally {
          saving = false;
        }
      });
    });
    settings.elements.ownerIds.addEventListener("input", () => settings.elements.ownerIds.setCustomValidity(""));
    settings.elements.chatId.addEventListener("input", () => settings.elements.chatId.setCustomValidity(""));

    const tablePreferences = id => ({
      tableId: id,
      preferencesUrl: "/api/auth/table-presentation?table=" + encodeURIComponent(id),
      translate: (key, params) => App.t(["table_controls", key].join("."), params)
    });
    const renderTable = (selector, items, build, columns) => {
      const target = $(selector);
      tables.get(selector)?.destroy();
      target.replaceChildren();
      if (App.ui?.addonTables) {
        tables.set(
          selector,
          App.ui.snapshotTable({
            ...tablePreferences("account.telegram-broadcast-results"),
            target,
            items,
            isActive: () => !disposed && root.isConnected,
            searchText: item => [item.chatId, item.ok ? statusText("sent") : statusText("failed")].join(" "),
            append: (items, { target }) => target.append(...items.map(build))
          })
        );
        return;
      }
      let shown = 0;
      if (!items.length) {
        const row = node("tr");
        const cell = node("td", tr("Chưa có dữ liệu.", "No data yet."), "text-muted py-5");
        cell.colSpan = columns;
        row.append(cell);
        target.append(row);
      }
      const append = () => {
        for (const item of items.slice(shown, shown + 10)) target.append(build(item));
        shown += 10;
      };
      append();
      tables.set(selector, App.infiniteTable({ target, hasMore: () => shown < items.length, loadMore: append }));
    };
    const tableRow = values => {
      const row = node("tr");
      for (const value of values) {
        const cell = node("td", "", "text-break");
        if (value instanceof Element) cell.append(value);
        else cell.textContent = String(value ?? "—");
        row.append(cell);
      }
      return row;
    };
    const recipients = () => [
      ...new Set(
        [...selected, ...ids(composer.elements.chatIds.value)].map(id => {
          if (!chatPattern.test(id)) return id;
          return id.startsWith("@") ? id.toLowerCase() : String(BigInt(id));
        })
      )
    ];
    const targetCount = () => {
      const count = recipients().length;
      $("[data-bot-target-count]").textContent =
        tr("Đã chọn ", "Selected ") + count + tr(" chat / tối đa 20", " chats / maximum 20");
    };
    const chatTargets = ["[data-bot-targets]", "[data-bot-chats]"];
    const chatHelpers = new Map();
    let chatGeneration = 0;
    let chatRefreshVersion = 0;
    let chatSignature = null;
    let chatQuery = "";
    let chatCursor = null;
    let chatHasMore = false;
    let chatPending = null;
    const syncChatChecks = () => {
      for (const checkbox of root.querySelectorAll("[data-bot-choice]"))
        checkbox.checked = selected.has(checkbox.dataset.botChoice);
      targetCount();
    };
    const targetRow = item => {
      const label = node("label", "", "form-check");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "form-check-input";
      checkbox.dataset.botChoice = String(item.chatId);
      checkbox.checked = selected.has(String(item.chatId));
      checkbox.setAttribute("aria-label", tr("Chọn chat ", "Select chat ") + (item.title || item.chatId));
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selected.add(String(item.chatId));
        else selected.delete(String(item.chatId));
        syncChatChecks();
      });
      label.append(checkbox);
      return tableRow([label, item.title || (item.username ? "@" + item.username : item.type), item.chatId]);
    };
    const chatMenu = item => {
      let menu;
      menu = App.actionMenu(
        [
          {
            label: tr("Kiểm tra quyền", "Inspect permissions"),
            action: () => {
              inspect.elements.chatId.value = item.chatId;
              moderator.elements.chatId.value = item.chatId;
              inspect.requestSubmit();
            }
          },
          {
            label: tr("Soạn tin nhắn", "Compose message"),
            action: () => {
              composer.elements.audience.value = "single";
              composer.elements.chatId.value = item.chatId;
              updateAudience();
              showTab("compose");
              composer.elements.type.focus();
            }
          },
          {
            label: selected.has(String(item.chatId))
              ? tr("Bỏ chọn phát tin", "Remove from broadcast")
              : tr("Chọn để phát tin", "Select for broadcast"),
            action: () => {
              const id = String(item.chatId);
              if (selected.has(id)) selected.delete(id);
              else selected.add(id);
              syncChatChecks();
              menu.replaceWith(chatMenu(item));
              composer.elements.audience.value = "broadcast";
              updateAudience();
              showTab("compose");
            }
          }
        ],
        { label: tr("Thao tác", "Actions") }
      );
      return menu;
    };
    const chatRow = item => {
      const title = node("div");
      title.append(
        node("div", item.title || (item.username ? "@" + item.username : item.chatId), "fw-semibold"),
        node("div", item.type, "text-muted fs-8")
      );
      return tableRow([title, item.chatId, statusText(item.botStatus), when(item.lastSeenAt), chatMenu(item)]);
    };
    const appendChat = item => {
      $(chatTargets[0]).append(targetRow(item));
      $(chatTargets[1]).append(chatRow(item));
    };
    const managedChats = async (reset = false) => {
      const ids = ["account.telegram-broadcast-chats", "account.telegram-known-chats"];
      await Promise.all(
        chatTargets.map((selector, index) => {
          const current = chatHelpers.get(selector);
          if (current) return reset ? current.reload({ search: chatQuery }) : current.refresh();
          const target = $(selector);
          target.replaceChildren();
          const pager = App.ui.dataTable({
            ...tablePreferences(ids[index]),
            target,
            mode: "cursor",
            query: { search: chatQuery },
            isActive: () => !disposed && root.isConnected,
            fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
              request(
                "/chats?" +
                  new URLSearchParams({
                    limit,
                    search: query.search || "",
                    ...(numbered ? { page } : cursor ? { cursor } : {})
                  }),
                { signal }
              ),
            append: (items, { target }) => target.append(...items.map(index === 0 ? targetRow : chatRow)),
            afterRender: syncChatChecks
          });
          chatHelpers.set(selector, pager);
          return pager.ready;
        })
      );
    };
    const refreshChats = async (force = false) => {
      if (App.ui?.addonTables) return managedChats(force);
      const refreshVersion = ++chatRefreshVersion;
      const query = new URLSearchParams({ limit: "10", search: chatQuery });
      const first = await request("/chats?" + query.toString());
      if (disposed || !root.isConnected || refreshVersion !== chatRefreshVersion) return;
      const signature = JSON.stringify(first.items);
      if (!force && signature === chatSignature && chatHelpers.size) return;
      const version = ++chatGeneration;
      chatSignature = signature;
      for (const helper of chatHelpers.values()) helper.destroy();
      chatHelpers.clear();
      chatPending = null;
      chatCursor = first.nextCursor;
      chatHasMore = Boolean(chatCursor);
      for (const selector of chatTargets) $(selector).replaceChildren();
      first.items.forEach(appendChat);
      if (!first.items.length) {
        for (const selector of chatTargets) {
          const row = node("tr");
          const empty = node("td", tr("Không tìm thấy chat.", "No chats found."), "text-muted py-5");
          empty.colSpan = selector === chatTargets[0] ? 3 : 5;
          row.append(empty);
          $(selector).append(row);
        }
      }
      syncChatChecks();
      const loadMore = async () => {
        if (chatPending) return chatPending;
        if (disposed || !chatHasMore || version !== chatGeneration) return;
        const cursor = chatCursor;
        const pending = (async () => {
          const nextQuery = new URLSearchParams({ limit: "10", search: chatQuery, cursor });
          const page = await request("/chats?" + nextQuery.toString());
          if (disposed || !root.isConnected || version !== chatGeneration) return;
          page.items.forEach(appendChat);
          chatCursor = page.nextCursor;
          chatHasMore = Boolean(chatCursor);
          syncChatChecks();
        })();
        chatPending = pending;
        try {
          return await pending;
        } finally {
          if (chatPending === pending) chatPending = null;
        }
      };
      for (const selector of chatTargets) {
        const helper = App.infiniteTable({
          target: $(selector),
          threshold: 0.8,
          hasMore: () => !disposed && version === chatGeneration && chatHasMore,
          loadMore
        });
        chatHelpers.set(selector, helper);
      }
      await Promise.all([...chatHelpers.values()].map(helper => helper.check()));
    };
    for (const box of root.querySelectorAll("[data-bot-chat-filter]")) {
      const input = box.querySelector("input");
      const submit = () => {
        chatQuery = input.value.trim();
        for (const other of root.querySelectorAll("[data-bot-chat-filter] input")) other.value = chatQuery;
        void refreshChats(true).catch(error => App.toast(error.message, true));
      };
      box.querySelector("button").addEventListener("click", submit);
      input.addEventListener("keydown", event => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        submit();
      });
    }
    let updatesGeneration = 0;
    const updateRow = item => {
      const content = node("div", item.text || "—", "text-break");
      if (item.error) content.append(node("div", errorText(item.error), "text-danger fs-8"));
      return tableRow([
        when(item.createdAt),
        item.chatId + (item.senderId ? " / " + item.senderId : ""),
        (item.type || "message") + " · " + statusText(item.status),
        content
      ]);
    };
    const refreshHistoryTable = (selector, id, path, render) => {
      const existing = tables.get(selector);
      if (existing) return existing.refresh();
      const target = $(selector);
      target.replaceChildren();
      const pager = App.ui.dataTable({
        ...tablePreferences(id),
        target,
        mode: "cursor",
        search: true,
        isActive: () => !disposed && root.isConnected,
        fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
          request(
            path +
              "?" +
              new URLSearchParams({
                limit,
                q: query.q || "",
                ...(numbered ? { page } : cursor ? { cursor } : {})
              }),
            { signal }
          ),
        append: (items, { target }) => target.append(...items.map(render))
      });
      tables.set(selector, pager);
      return pager.ready;
    };
    const refreshUpdates = async () => {
      if (App.ui?.addonTables)
        return refreshHistoryTable("[data-bot-updates]", "account.telegram-updates", "/updates", updateRow);
      const target = $("[data-bot-updates]");
      const version = ++updatesGeneration;
      tables.get("[data-bot-updates]")?.destroy();
      target.replaceChildren();
      let cursor = null,
        hasMore = true,
        first = true;
      const loadMore = async () => {
        if (disposed || !target.isConnected || version !== updatesGeneration || !hasMore) return;
        const query = new URLSearchParams({ limit: "10" });
        if (cursor) query.set("cursor", cursor);
        const page = await request("/updates?" + query.toString());
        if (disposed || !target.isConnected || version !== updatesGeneration) return;
        page.items.forEach(item => target.append(updateRow(item)));
        if (first && !page.items.length) {
          const row = node("tr");
          const cell = node("td", tr("Chưa có dữ liệu.", "No data yet."), "text-muted py-5");
          cell.colSpan = 4;
          row.append(cell);
          target.append(row);
        }
        first = false;
        cursor = page.nextCursor;
        hasMore = Boolean(cursor);
      };
      const helper = App.infiniteTable({
        target,
        threshold: 0.8,
        hasMore: () => !disposed && version === updatesGeneration && hasMore,
        loadMore
      });
      tables.set("[data-bot-updates]", helper);
      await helper.check(true);
    };
    let deliveryGeneration = 0;
    const deliveryRow = item => {
      const content = node("div", item.text || (item.messageId ? "Message ID: " + item.messageId : "—"), "text-break");
      if (item.error) content.append(node("div", errorText(item.error), "text-danger fs-8"));
      return tableRow([
        when(item.createdAt),
        item.chatId,
        (item.type || "text") + " · " + statusText(item.status),
        content
      ]);
    };
    const refreshDeliveries = async () => {
      if (App.ui?.addonTables)
        return refreshHistoryTable("[data-bot-deliveries]", "account.telegram-deliveries", "/deliveries", deliveryRow);
      const target = $("[data-bot-deliveries]");
      const version = ++deliveryGeneration;
      tables.get("[data-bot-deliveries]")?.destroy();
      target.replaceChildren();
      let cursor = null,
        hasMore = true,
        first = true;
      const loadMore = async () => {
        if (disposed || !target.isConnected || version !== deliveryGeneration || !hasMore) return;
        const query = new URLSearchParams({ limit: "10" });
        if (cursor) query.set("cursor", cursor);
        const page = await request("/deliveries?" + query.toString());
        if (disposed || !target.isConnected || version !== deliveryGeneration) return;
        page.items.forEach(item => target.append(deliveryRow(item)));
        if (first && !page.items.length) {
          const row = node("tr");
          const cell = node("td", tr("Chưa có dữ liệu.", "No data yet."), "text-muted py-5");
          cell.colSpan = 4;
          row.append(cell);
          target.append(row);
        }
        first = false;
        cursor = page.nextCursor;
        hasMore = Boolean(cursor);
      };
      const helper = App.infiniteTable({
        target,
        threshold: 0.8,
        hasMore: () => !disposed && version === deliveryGeneration && hasMore,
        loadMore
      });
      tables.set("[data-bot-deliveries]", helper);
      await helper.check(true);
    };
    const refresh = async () => {
      if (disposed) return;
      refreshAgain = true;
      if (refreshing) return;
      refreshing = true;
      try {
        do {
          refreshAgain = false;
          const results = await Promise.allSettled([refreshChats(), refreshUpdates(), refreshDeliveries()]);
          if (!disposed)
            for (const result of results) if (result.status === "rejected") App.toast(result.reason.message, true);
        } while (refreshAgain && !disposed);
      } finally {
        refreshing = false;
      }
    };
    const conditional = (form, attribute, value, required) => {
      for (const group of form.querySelectorAll("[" + attribute + "]")) {
        const active = group.getAttribute(attribute).split(" ").includes(value);
        group.hidden = !active;
        group.classList.toggle("d-none", !active);
        for (const input of group.querySelectorAll("input, textarea, select, button")) {
          input.disabled = !active;
          if (input.name && ["INPUT", "TEXTAREA", "SELECT"].includes(input.tagName))
            input.required = active && required.includes(input.name);
        }
      }
    };
    const updateAudience = () => {
      const broadcast = composer.elements.audience.value === "broadcast";
      $("[data-single-target]").hidden = broadcast;
      composer.elements.chatId.disabled = broadcast;
      $("[data-broadcast-targets]").hidden = !broadcast;
      composer.elements.chatIds.disabled = !broadcast;
      $("[data-bot-send-submit]").textContent = broadcast
        ? tr("Phát tin đến chat đã chọn", "Broadcast to selected chats")
        : tr("Gửi tin nhắn", "Send message");
      targetCount();
    };
    const updateComposer = () => {
      const type = composer.elements.type.value;
      conditional(composer, "data-send-for", type, [
        "media",
        "question",
        "options",
        "latitude",
        "longitude",
        "phoneNumber",
        "firstName"
      ]);
      composer.elements.text.required = type === "text";
      composer.elements.text.maxLength = type === "text" ? 4096 : 1024;
      composer.elements.options.setCustomValidity("");
    };
    composer.elements.audience.addEventListener("change", updateAudience);
    composer.elements.chatIds.addEventListener("input", () => {
      composer.elements.chatIds.setCustomValidity("");
      targetCount();
    });
    composer.elements.chatId.addEventListener("input", () => composer.elements.chatId.setCustomValidity(""));
    composer.elements.options.addEventListener("input", () => composer.elements.options.setCustomValidity(""));
    composer.elements.type.addEventListener("change", updateComposer);
    updateAudience();
    updateComposer();
    composer.addEventListener("submit", event => {
      event.preventDefault();
      if (!settingsLoaded) return;
      const broadcast = composer.elements.audience.value === "broadcast";
      const chatIds = recipients();
      const chatId = composer.elements.chatId.value.trim();
      const type = composer.elements.type.value;
      composer.elements.chatIds.setCustomValidity(
        broadcast && (!chatIds.length || chatIds.length > 20 || chatIds.some(id => !chatPattern.test(id)))
          ? tr("Chọn 1–20 Chat ID hợp lệ.", "Select 1–20 valid Chat IDs.")
          : ""
      );
      composer.elements.chatId.setCustomValidity(
        !broadcast && ((!chatId && !savedChatId) || (chatId && !chatPattern.test(chatId)))
          ? tr("Nhập Chat ID hoặc lưu Chat ID mặc định.", "Enter a Chat ID or save a default Chat ID.")
          : ""
      );
      const options = composer.elements.options.value
        .split(/\r?\n/)
        .map(value => value.trim())
        .filter(Boolean);
      composer.elements.options.setCustomValidity(
        type === "poll" && (options.length < 2 || options.length > 12 || options.some(option => option.length > 100))
          ? tr(
              "Bình chọn cần 2–12 lựa chọn, mỗi lựa chọn tối đa 100 ký tự.",
              "Polls need 2–12 options, each up to 100 characters."
            )
          : ""
      );
      sendButtons.validate();
      if (!composer.reportValidity()) return;
      const body = {
        type,
        silent: composer.elements.silent.checked,
        protectContent: composer.elements.protectContent.checked,
        buttons: sendButtons.read()
      };
      if (broadcast) body.chatIds = chatIds;
      else if (chatId) body.chatId = chatId;
      if (["text", "photo", "video", "document", "audio", "voice", "animation"].includes(type))
        Object.assign(body, {
          text: composer.elements.text.value,
          parseMode: composer.elements.parseMode.value
        });
      if (["photo", "video", "document", "audio", "voice", "animation"].includes(type))
        body.media = composer.elements.media.value.trim();
      if (type === "poll")
        Object.assign(body, {
          question: composer.elements.question.value,
          options,
          anonymous: composer.elements.anonymous.checked,
          multipleAnswers: composer.elements.multipleAnswers.checked
        });
      if (type === "dice") body.emoji = composer.elements.emoji.value;
      if (type === "location")
        Object.assign(body, {
          latitude: Number(composer.elements.latitude.value),
          longitude: Number(composer.elements.longitude.value)
        });
      if (type === "contact")
        Object.assign(body, {
          phoneNumber: composer.elements.phoneNumber.value,
          firstName: composer.elements.firstName.value,
          lastName: composer.elements.lastName.value
        });
      if (composer.elements.replyToMessageId.value)
        body.replyToMessageId = Number(composer.elements.replyToMessageId.value);
      busy(composer, async () => {
        if (
          broadcast &&
          !(await App.confirm(
            tr("Gửi nội dung loại ", "Send ") +
              type +
              tr(" đến ", " content to ") +
              chatIds.length +
              tr(" chat này?\n", " selected chats?\n") +
              chatIds.join(", ")
          ))
        )
          return;
        if (disposed) return;
        const result = await request(broadcast ? "/broadcast" : "/send", { method: "POST", body });
        if (disposed) return;
        if (broadcast) {
          $("[data-bot-broadcast-report]").hidden = false;
          renderTable(
            "[data-bot-broadcast-results]",
            result.results || [],
            item =>
              tableRow([
                item.chatId,
                statusText(item.status || (item.ok ? "sent" : "failed")),
                item.messageId ? "Message ID: " + item.messageId : errorText(item.error)
              ]),
            3
          );
          App.toast(
            tr("Đã gửi: ", "Sent: ") + result.sent + tr("; thất bại: ", "; failed: ") + result.failed,
            result.failed > 0
          );
        } else
          App.toast(
            tr("Đã gửi tin nhắn", "Message sent") + (result?.messageId ? " · Message ID: " + result.messageId : "")
          );
        await refresh();
      });
    });

    const rights = [
      ["can_manage_chat", "Quản lý chat", "Manage chat"],
      ["can_delete_messages", "Xóa tin nhắn", "Delete messages"],
      ["can_manage_video_chats", "Quản lý cuộc gọi video", "Manage video chats"],
      ["can_restrict_members", "Hạn chế thành viên", "Restrict members"],
      ["can_promote_members", "Thăng quản trị viên", "Promote members"],
      ["can_change_info", "Đổi thông tin chat", "Change chat information"],
      ["can_invite_users", "Mời / duyệt thành viên", "Invite / approve members"],
      ["can_post_messages", "Đăng bài kênh", "Post channel messages"],
      ["can_edit_messages", "Sửa bài kênh", "Edit channel messages"],
      ["can_pin_messages", "Ghim tin nhắn", "Pin messages"],
      ["can_manage_topics", "Quản lý chủ đề", "Manage topics"],
      ["can_post_stories", "Đăng story", "Post stories"],
      ["can_edit_stories", "Sửa story", "Edit stories"],
      ["can_delete_stories", "Xóa story", "Delete stories"],
      ["can_send_welcome_messages", "Gửi lời chào", "Send welcome messages"],
      ["can_manage_tags", "Quản lý thẻ", "Manage tags"],
      ["can_manage_direct_messages", "Quản lý tin nhắn trực tiếp", "Manage direct messages"],
      ["can_send_messages", "Gửi tin nhắn", "Send messages"],
      ["can_send_audios", "Gửi âm thanh", "Send audio"],
      ["can_send_documents", "Gửi tài liệu", "Send documents"],
      ["can_send_photos", "Gửi ảnh", "Send photos"],
      ["can_send_videos", "Gửi video", "Send videos"],
      ["can_send_video_notes", "Gửi video tròn", "Send video notes"],
      ["can_send_voice_notes", "Gửi tin nhắn thoại", "Send voice notes"],
      ["can_send_polls", "Gửi bình chọn", "Send polls"],
      ["can_send_other_messages", "Gửi nội dung khác", "Send other content"],
      ["can_react_to_messages", "Thả cảm xúc", "React to messages"],
      ["can_edit_tag", "Sửa thẻ", "Edit tag"],
      ["can_add_web_page_previews", "Xem trước liên kết", "Add link previews"]
    ];
    inspect.addEventListener("submit", event => {
      event.preventDefault();
      const chatId = inspect.elements.chatId.value.trim();
      inspect.elements.chatId.setCustomValidity(
        chatPattern.test(chatId) ? "" : tr("Chat ID không hợp lệ.", "Invalid Chat ID.")
      );
      if (!inspect.reportValidity()) return;
      busy(inspect, async () => {
        const result = await request("/chat", { method: "POST", body: { chatId } });
        if (disposed) return;
        const chat = result.chat || {};
        const member = result.member || {};
        const values = [
          [tr("Chat", "Chat"), chat.title || chat.first_name || chat.username || chat.id],
          ["Chat ID", chat.id || chatId],
          [tr("Loại", "Type"), chat.type],
          [tr("Số thành viên", "Members"), result.memberCount ?? "—"],
          [tr("Vai trò bot", "Bot role"), statusText(member.status)]
        ];
        for (const [key, vn, en] of rights) if (key in member) values.push([tr(vn, en), yesNo(member[key])]);
        if (member.until_date) values.push([tr("Hạn chế đến", "Restricted until"), when(member.until_date * 1000)]);
        detailList($("[data-bot-chat-status]"), values);
        moderator.elements.chatId.value = chatId;
        App.toast(tr("Đã kiểm tra quyền trong chat.", "Chat permissions checked."));
      });
    });
    inspect.elements.chatId.addEventListener("input", () => inspect.elements.chatId.setCustomValidity(""));
    const updateModerator = () => {
      const action = moderator.elements.action.value;
      conditional(moderator, "data-moderate-for", action, ["messageId", "userId", "title"]);
    };
    moderator.elements.action.addEventListener("change", updateModerator);
    moderator.elements.chatId.addEventListener("input", () => moderator.elements.chatId.setCustomValidity(""));
    updateModerator();
    moderator.addEventListener("submit", event => {
      event.preventDefault();
      const chatId = moderator.elements.chatId.value.trim();
      moderator.elements.chatId.setCustomValidity(
        chatPattern.test(chatId) ? "" : tr("Chat ID không hợp lệ.", "Invalid Chat ID.")
      );
      if (!moderator.reportValidity()) return;
      const action = moderator.elements.action.value;
      const body = { chatId, action };
      for (const key of ["messageId", "userId", "title", "description"])
        if (!moderator.elements[key].disabled)
          body[key] = key === "messageId" ? Number(moderator.elements[key].value) : moderator.elements[key].value;
      if (!moderator.elements.untilDate.disabled && moderator.elements.untilDate.value)
        body.untilDate = Math.floor(new Date(moderator.elements.untilDate.value).getTime() / 1000);
      busy(moderator, async () => {
        const label = moderator.elements.action.selectedOptions[0].textContent;
        if (
          !(await App.confirm(
            label +
              tr(" trong chat ", " in chat ") +
              chatId +
              (body.userId ? " · User ID: " + body.userId : body.messageId ? " · Message ID: " + body.messageId : "") +
              "?"
          ))
        )
          return;
        if (disposed) return;
        const result = await request("/moderate", { method: "POST", body });
        if (disposed) return;
        if (action === "invite") {
          const link = result?.result?.inviteLink || result?.inviteLink || result?.invite_link;
          if (link) {
            $("[data-bot-invite]").hidden = false;
            $("#bot-invite-link").value = link;
          }
        }
        App.toast(tr("Đã thực hiện: ", "Applied: ") + label);
        await refresh();
      });
    });
    const profileControls = [...profile.querySelectorAll("input, textarea")];
    const profileSave = profile.querySelector('[type="submit"]');
    const profileLoad = $("[data-bot-profile-load]");
    const profileState = $("[data-bot-profile-state]");
    const loadProfile = async (manual = false) => {
      if (disposed || profileLoading || profile.dataset.busy) return;
      profileLoading = true;
      profileLoad.disabled = true;
      try {
        if (
          manual &&
          profileDirty.size &&
          !(await App.confirm(
            tr("Bỏ bản nháp hồ sơ để tải lại từ Telegram?", "Discard profile changes and reload from Telegram?")
          ))
        )
          return;
        if (disposed) return;
        profileState.textContent = tr("Đang tải hồ sơ từ Telegram…", "Loading profile from Telegram…");
        profileSave.disabled = true;
        profileControls.forEach(input => (input.disabled = true));
        const value = await request("/profile");
        if (disposed) return;
        for (const key of ["name", "description", "shortDescription"]) profile.elements[key].value = value[key] || "";
        profileDirty.clear();
        profileLoaded = true;
        profileState.textContent = tr(
          "Đã tải hồ sơ hiện tại. Chỉ những trường được chỉnh sửa sẽ được gửi khi lưu.",
          "Current profile loaded. Only edited fields are submitted when saving."
        );
      } catch (error) {
        if (!disposed) {
          profileState.textContent = tr(
            "Chưa tải được hồ sơ. Bấm Tải hồ sơ để thử lại.",
            "Profile could not be loaded. Choose Load profile to retry."
          );
          App.toast(error.message, true);
        }
      } finally {
        profileLoading = false;
        profileLoad.disabled = false;
        profileSave.disabled = !profileLoaded;
        profileControls.forEach(input => (input.disabled = !profileLoaded));
      }
    };
    profileControls.forEach(input => input.addEventListener("input", () => profileDirty.add(input.name)));
    profileLoad.addEventListener("click", () => loadProfile(true));
    profile.addEventListener("submit", event => {
      event.preventDefault();
      if (!profileLoaded || profileLoading || !profile.reportValidity()) return;
      if (!profileDirty.size) {
        App.toast(tr("Hồ sơ chưa có thay đổi.", "No profile changes to save."));
        return;
      }
      const body = Object.fromEntries([...profileDirty].map(key => [key, profile.elements[key].value]));
      busy(profile, async () => {
        await request("/profile", { method: "POST", body });
        if (disposed) return;
        profileDirty.clear();
        App.toast(tr("Đã cập nhật hồ sơ công khai của bot.", "Bot public profile updated."));
      });
    });
    const renderBot = bot => {
      const values = [
        ["ID", bot.id],
        [tr("Tên", "Name"), bot.first_name],
        ["Username", bot.username ? "@" + bot.username : "—"]
      ];
      for (const [key, vn, en] of [
        ["can_join_groups", "Có thể tham gia nhóm", "Can join groups"],
        ["can_read_all_group_messages", "Đọc toàn bộ tin nhắn nhóm", "Reads all group messages"],
        ["supports_inline_queries", "Hỗ trợ inline query", "Supports inline queries"],
        ["can_connect_to_business", "Kết nối Telegram Business", "Connects to Telegram Business"],
        ["has_main_web_app", "Có Web App chính", "Has a main Web App"],
        ["has_topics_enabled", "Đã bật chủ đề", "Topics enabled"],
        ["allows_users_to_create_topics", "Cho phép tạo chủ đề", "Allows users to create topics"]
      ])
        if (key in bot) values.push([tr(vn, en), yesNo(bot[key])]);
      detailList($("[data-bot-status]"), values);
    };
    const renderWebhook = value =>
      detailList($("[data-bot-webhook-status]"), [
        ["URL", value.url || tr("Chưa kết nối", "Disconnected")],
        [tr("Sự kiện đang chờ", "Pending updates"), value.pending ?? 0],
        [
          tr("Lỗi gần nhất", "Last error"),
          value.lastErrorAt ? when(value.lastErrorAt * 1000) : tr("Chưa ghi nhận", "None recorded")
        ],
        [tr("Sự kiện đăng ký", "Subscribed updates"), (value.allowedUpdates || []).join(", ") || "—"],
        [tr("Kết nối tối đa", "Maximum connections"), value.maxConnections ?? "—"]
      ]);
    const botAction = async task => {
      if (botBusy || disposed) return;
      botBusy = true;
      $("[data-bot-actions]").setAttribute("aria-busy", "true");
      $("[data-bot-action-loading]").classList.remove("d-none");
      try {
        await task();
      } catch (error) {
        if (!disposed) App.toast(error.message, true);
      } finally {
        botBusy = false;
        $("[data-bot-actions]").removeAttribute("aria-busy");
        $("[data-bot-action-loading]").classList.add("d-none");
      }
    };
    $("[data-bot-actions]").append(
      App.actionMenu(
        [
          {
            label: tr("Kiểm tra bot", "Check bot"),
            action: () =>
              botAction(async () => {
                const result = await request("/check", { method: "POST" });
                if (disposed) return;
                renderBot(result);
                showTab("bot");
                App.toast(tr("Đã kiểm tra bot.", "Bot checked."));
              })
          },
          {
            label: tr("Tải lại cấu hình", "Reload settings"),
            action: () =>
              botAction(async () => {
                if (settings.dataset.busy) return;
                if (
                  settingsDirty &&
                  !(await App.confirm(tr("Bỏ cấu hình chưa lưu và tải lại?", "Discard unsaved settings and reload?")))
                )
                  return;
                if (disposed) return;
                const value = await request("/settings");
                if (disposed) return;
                renderSettings(value);
                showTab("settings");
                App.toast(tr("Đã tải lại cấu hình.", "Settings reloaded."));
              })
          },
          {
            label: tr("Đồng bộ lệnh", "Sync commands"),
            action: () =>
              botAction(async () => {
                await request("/commands", { method: "POST" });
                App.toast(tr("Đã đồng bộ menu lệnh Telegram.", "Telegram command menu synchronized."));
              })
          },
          {
            label: tr("Đề xuất đầy đủ quyền quản trị", "Request full administrator rights"),
            action: () =>
              botAction(async () => {
                if (
                  !(await App.confirm(
                    tr(
                      "Đề xuất đầy đủ quyền quản trị khi bot được thêm vào nhóm/kênh? Quản trị viên Telegram phải cấp các quyền này; thao tác này không tự thay đổi quyền thực tế trong chat.",
                      "Request full suggested administrator rights when adding the bot to a group/channel? A Telegram administrator must grant them; this action does not change actual chat permissions."
                    )
                  ))
                )
                  return;
                if (disposed) return;
                await request("/rights", { method: "POST" });
                if (disposed) return;
                $("[data-bot-rights-status]").textContent = tr(
                  "Đã đặt bộ quyền quản trị đề xuất khi mời bot vào nhóm/kênh. Quản trị viên Telegram cần cấp quyền thực tế; dùng Kiểm tra quyền để đối chiếu.",
                  "Suggested invitation rights configured for groups/channels. A Telegram administrator must grant actual rights; use Inspect permissions to verify."
                );
                App.toast(
                  tr(
                    "Đã đặt bộ quyền quản trị đề xuất. Quản trị viên cần cấp quyền trong Telegram.",
                    "Suggested administrator rights set. An administrator must grant them in Telegram."
                  )
                );
              })
          },
          {
            label: tr("Bật webhook", "Enable webhook"),
            action: () =>
              botAction(async () => {
                if (
                  !(await App.confirm(
                    tr(
                      "Kết nối bot với webhook website này? Webhook trước đó của bot sẽ được thay thế.",
                      "Connect this bot to this website’s webhook? The bot’s previous webhook will be replaced."
                    )
                  ))
                )
                  return;
                if (disposed) return;
                await request("/webhook", { method: "POST" });
                if (disposed) return;
                renderWebhook(await request("/webhook"));
                App.toast(tr("Đã bật webhook.", "Webhook enabled."));
              })
          },
          {
            label: tr("Trạng thái webhook", "Webhook status"),
            action: () =>
              botAction(async () => {
                const result = await request("/webhook");
                if (disposed) return;
                renderWebhook(result);
                showTab("bot");
                App.toast(tr("Đã tải trạng thái webhook.", "Webhook status loaded."));
              })
          },
          {
            label: tr("Làm mới nhật ký", "Refresh activity"),
            action: () =>
              botAction(async () => {
                await refresh();
                if (disposed) return;
                showTab("activity");
                App.toast(tr("Đã làm mới nhật ký.", "Activity refreshed."));
              })
          },
          { divider: true },
          {
            label: tr("Tắt webhook", "Disable webhook"),
            danger: true,
            action: () =>
              botAction(async () => {
                if (
                  !(await App.confirm(
                    tr(
                      "Tắt webhook bot? Tự động trả lời và ghi nhận hoạt động sẽ dừng.",
                      "Disable the bot webhook? Automatic replies and activity recording will stop."
                    )
                  ))
                )
                  return;
                if (disposed) return;
                await request("/webhook", { method: "DELETE" });
                if (disposed) return;
                renderWebhook(await request("/webhook"));
                App.toast(tr("Đã tắt webhook.", "Webhook disabled."));
              })
          }
        ],
        { label: tr("Thao tác Bot", "Bot actions") }
      )
    );

    const onChanged = () => refresh();
    const onNavigate = () => cleanup();
    const onResume = () => refresh();
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      controller.abort();
      chatGeneration += 1;
      chatRefreshVersion += 1;
      for (const helper of chatHelpers.values()) helper.destroy();
      chatHelpers.clear();
      updatesGeneration += 1;
      deliveryGeneration += 1;
      settings.elements.token.value = "";
      tables.forEach(table => table.destroy());
      tables.clear();
      App.socket?.off("telegram-bot:changed", onChanged);
      App.socket?.off("connect", onChanged);
      window.removeEventListener("app:navigate", onNavigate);
      window.removeEventListener("app:resume", onResume);
      window.removeEventListener("pagehide", cleanup);
      observer.disconnect();
    };
    const observer = new MutationObserver(() => {
      if (!root.isConnected) cleanup();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    App.socket?.on("telegram-bot:changed", onChanged);
    App.socket?.on("connect", onChanged);
    window.addEventListener("app:navigate", onNavigate);
    window.addEventListener("app:resume", onResume);
    window.addEventListener("pagehide", cleanup);
    const result = await Promise.allSettled([
      request("/settings").then(value => {
        if (disposed) return;
        renderSettings(value);
        composer.elements.parseMode.value = value.parseMode || "";
      }),
      refresh()
    ]);
    if (!disposed) {
      $("[data-bot-loading]").remove();
      for (const value of result) if (value.status === "rejected") App.toast(value.reason.message, true);
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
