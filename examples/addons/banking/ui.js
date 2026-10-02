"use strict";
(() => {
  const init = async () => {
    const root = document.querySelector("[data-banking]");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    const vi = document.documentElement.lang === "vi",
      tr = (vn, en) => (vi ? vn : en);
    const banks = { tcb: "Techcombank", mb: "MB Bank", vcb: "Vietcombank" };
    const words = {
      disconnected: tr("Chưa kết nối", "Disconnected"),
      connected: tr("Đã kết nối", "Connected"),
      verification_required: tr("Chờ xác thực", "Verification required"),
      preparing: tr("Đang tạo lệnh", "Preparing"),
      awaiting_otp: tr("Chờ OTP", "Awaiting OTP"),
      confirming: tr("Đang xác nhận", "Confirming"),
      confirmed: tr("Thành công", "Confirmed"),
      failed: tr("Thất bại", "Failed"),
      unknown: tr("Chưa xác định — cần đối soát", "Uncertain — reconcile"),
      cancelled: tr("Đã hủy", "Cancelled"),
      submitting: tr("Đang gửi", "Submitting"),
      pending: tr("Chờ xác thực", "Pending")
    };
    const request = async (path, options = {}) => (await App.request("/api/addons/banking" + path, options)).data;
    const node = (tag, text = "", cls = "") => {
      const el = document.createElement(tag);
      el.textContent = text;
      el.className = cls;
      return el;
    };
    const button = (caption, action, cls = "btn btn-sm btn-light-primary") => {
      const el = node("button", caption, cls);
      el.type = "button";
      el.addEventListener("click", () => Promise.resolve(action()).catch(error => App.toast(error.message, true)));
      return el;
    };
    const field = (form, key, caption, type = "text", required = true) => {
      const label = node("label", "", "d-block mb-4");
      label.append(node("span", caption, "form-label d-block"));
      const input = node(
        type === "select" ? "select" : type === "textarea" ? "textarea" : "input",
        "",
        type === "select" ? "form-select" : "form-control"
      );
      if (input.tagName === "INPUT") input.type = type;
      input.name = key;
      input.required = required;
      input.dataset.bankField = key;
      label.append(input);
      form.append(label);
      return input;
    };
    const option = (select, value, caption) => {
      const el = node("option", caption);
      el.value = value;
      select.append(el);
    };
    const submit = (form, caption) => {
      const el = node("button", caption, "btn btn-sm btn-primary");
      el.type = "submit";
      form.append(el);
      return el;
    };
    const section = caption => {
      const card = node("section", "", "card card-bordered mb-6");
      const body = node("div", "", "card-body p-5 p-md-7");
      body.append(node("h3", caption, "fs-3 mb-5"));
      card.append(body);
      root.querySelector("[data-bank-content]").append(card);
      return body;
    };
    const checkbox = (form, key, caption) => {
      const label = node("label", "", "form-check form-switch d-flex align-items-center gap-3 mb-4");
      const input = node("input", "", "form-check-input");
      input.type = "checkbox";
      input.name = key;
      label.append(input, node("span", caption, "form-check-label"));
      form.append(label);
      return input;
    };
    const readForm = form =>
      Object.fromEntries(
        [...form.querySelectorAll("[name]")].map(input => [
          input.name,
          input.type === "checkbox" ? input.checked : input.value
        ])
      );
    const money = value =>
      new Intl.NumberFormat(vi ? "vi-VN" : "en-US", { maximumFractionDigits: 2 }).format(Number(value)) + " VND";
    const busy = async (form, action) => {
      if (form.dataset.busy) return;
      form.dataset.busy = "1";
      const controls = [...form.querySelectorAll("input,textarea,select,button")];
      const disabled = controls.map(el => el.disabled);
      controls.forEach(el => (el.disabled = true));
      try {
        return await action();
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        controls.forEach((el, i) => (el.disabled = disabled[i]));
        delete form.dataset.busy;
      }
    };
    let accounts = [],
      transfers = [],
      editing = null,
      dirty = false,
      txCursor = null;
    const toolbar = root.querySelector("[data-bank-toolbar]");
    const accountSection = section(tr("Tài khoản của tôi", "My bank accounts"));
    const list = node("div", "", "d-flex flex-column gap-3");
    list.dataset.bankAccounts = "1";
    accountSection.append(list);
    const editorSection = section(tr("Thêm / Sửa tài khoản", "Add / Edit account"));
    editorSection.parentElement.hidden = true;
    const accountForm = node("form");
    accountForm.dataset.bankAccountForm = "1";
    editorSection.append(accountForm);
    const bankSelect = field(accountForm, "bank", tr("Ngân hàng", "Bank"), "select");
    Object.entries(banks).forEach(([code, name]) => option(bankSelect, code, name));
    field(accountForm, "name", tr("Tên hiển thị", "Display name")).maxLength = 100;
    field(accountForm, "username", tr("Tên đăng nhập ngân hàng", "Bank username")).maxLength = 100;
    const accountNo = field(accountForm, "accountNumber", tr("Số tài khoản", "Account number"));
    accountNo.maxLength = 34;
    accountNo.pattern = "[A-Za-z0-9-]{3,34}";
    const password = field(
      accountForm,
      "password",
      tr("Mật khẩu ngân hàng — để trống giữ mật khẩu đã lưu", "Bank password — leave blank to keep saved password"),
      "password",
      false
    );
    password.autocomplete = "new-password";
    password.maxLength = 256;
    checkbox(accountForm, "autoRefresh", tr("Tự làm mới phiên đăng nhập", "Automatically refresh session"));
    checkbox(accountForm, "autoSync", tr("Tự đồng bộ số dư và lịch sử", "Automatically sync balance and history"));
    const interval = field(
      accountForm,
      "interval",
      tr("Chu kỳ (giây, tối thiểu 60)", "Interval (seconds, minimum 60)"),
      "number"
    );
    interval.min = "60";
    interval.max = "86400";
    interval.value = "300";
    submit(accountForm, tr("Lưu tài khoản", "Save account"));
    const discard = async () =>
      !dirty || (await App.confirm(tr("Bỏ thay đổi tài khoản chưa lưu?", "Discard unsaved account changes?")));
    accountForm.append(
      button(
        tr("Hủy", "Cancel"),
        async () => {
          if (await discard()) {
            editorSection.parentElement.hidden = true;
            dirty = false;
          }
        },
        "btn btn-sm btn-light ms-3"
      )
    );
    accountForm.addEventListener("input", () => {
      dirty = true;
    });
    async function edit(item) {
      if (!(await discard())) return;
      editing = item?.id || null;
      accountForm.reset();
      for (const input of accountForm.querySelectorAll("[name]")) {
        if (input.type === "checkbox") input.checked = Boolean(item?.[input.name]);
        else
          input.value =
            input.name === "password"
              ? ""
              : (item?.[input.name] ?? (input.name === "interval" ? "300" : input.name === "bank" ? "tcb" : ""));
        input.disabled = Boolean(item) && ["bank", "username", "accountNumber"].includes(input.name);
      }
      dirty = false;
      editorSection.parentElement.hidden = false;
      accountForm.elements.name.focus();
    }
    toolbar.append(
      button(tr("Thêm tài khoản", "Add account"), () => edit(null)),
      button(tr("Tải lại", "Refresh"), () => load())
    );
    accountForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (!accountForm.reportValidity()) return;
      const body = readForm(accountForm);
      await busy(accountForm, async () => {
        await request(editing ? "/accounts/" + editing : "/accounts", { method: editing ? "PUT" : "POST", body });
        dirty = false;
        editorSection.parentElement.hidden = true;
        App.toast(tr("Đã lưu tài khoản.", "Account saved."));
        await load();
      });
    });
    const txSection = section(tr("Lịch sử giao dịch", "Transaction history"));
    const txFilters = node("form", "", "row g-3 mb-4");
    txSection.append(txFilters);
    const accountFilter = field(txFilters, "account", tr("Tài khoản", "Account"), "select", false);
    const from = field(txFilters, "from", tr("Từ ngày", "From"), "date");
    from.value = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
    const to = field(txFilters, "to", tr("Đến ngày", "To"), "date");
    to.value = new Date().toISOString().slice(0, 10);
    for (const label of txFilters.children) label.className = "col-md-4";
    submit(txFilters, tr("Lọc giao dịch", "Filter transactions"));
    const txList = node("div", "", "table-responsive");
    txSection.append(txList);
    const txMore = button(tr("Xem thêm", "Load more"), () => loadTransactions(true));
    txMore.hidden = true;
    txSection.append(txMore);
    txFilters.addEventListener("submit", event => {
      event.preventDefault();
      if (txFilters.reportValidity()) loadTransactions().catch(error => App.toast(error.message, true));
    });
    async function loadTransactions(append = false) {
      const query = new URLSearchParams(readForm(txFilters));
      if (append && txCursor) query.set("before", txCursor);
      const result = await request("/transactions?" + query);
      let body;
      if (!append) {
        txList.replaceChildren();
        const table = node("table", "", "table table-row-dashed align-middle fs-7");
        const head = node("thead");
        const row = node("tr");
        for (const title of [
          tr("Thời gian", "Time"),
          tr("Tài khoản / Mã GD", "Account / Reference"),
          tr("Số tiền", "Amount"),
          tr("Nội dung", "Description")
        ])
          row.append(node("th", title, "text-muted fw-semibold"));
        head.append(row);
        body = node("tbody");
        table.append(head, body);
        txList.append(table);
      } else body = txList.querySelector("tbody");
      for (const item of result.items) {
        const row = node("tr");
        const account = accounts.find(a => a.id === item.account);
        row.append(
          node("td", new Date(item.occurredAt).toLocaleString(vi ? "vi-VN" : "en-US")),
          node("td", (account?.name || banks[item.bank]) + " · " + item.transactionId, "text-break"),
          node(
            "td",
            (item.direction === "credit" ? "+" : "−") + money(Math.abs(Number(item.amount))),
            item.direction === "credit" ? "text-success fw-semibold text-nowrap" : "text-danger fw-semibold text-nowrap"
          ),
          node("td", item.description, "text-break")
        );
        body.append(row);
      }
      if (!append && !result.items.length) {
        const row = node("tr");
        const empty = node(
          "td",
          tr("Chưa có giao dịch trong khoảng ngày này.", "No transactions in this date range."),
          "text-muted py-5"
        );
        empty.colSpan = 4;
        row.append(empty);
        body.append(row);
      }
      txCursor = result.nextCursor;
      txMore.hidden = !txCursor;
    }
    const transferSection = section(tr("Chuyển khoản", "Transfer"));
    transferSection.append(
      node(
        "p",
        tr(
          "Tạo lệnh trước, kiểm tra người nhận và số tiền, sau đó xác nhận bằng OTP ở phần Yêu cầu xác thực.",
          "Prepare a transfer, verify recipient and amount, then confirm via OTP in Verification requests."
        ),
        "text-muted fs-7"
      )
    );
    const transferForm = node("form");
    transferForm.dataset.bankTransferForm = "1";
    transferSection.append(transferForm);
    const source = field(transferForm, "account", tr("Tài khoản gửi", "Source account"), "select");
    field(transferForm, "bankCode", tr("Mã/BIN ngân hàng nhận", "Recipient bank code/BIN")).maxLength = 30;
    const destination = field(transferForm, "accountNumber", tr("Số tài khoản nhận", "Recipient account number"));
    destination.maxLength = 34;
    destination.pattern = "[A-Za-z0-9-]{3,34}";
    field(transferForm, "accountName", tr("Tên người nhận", "Recipient name")).maxLength = 100;
    const amount = field(transferForm, "amount", tr("Số tiền (VND)", "Amount (VND)"));
    amount.inputMode = "numeric";
    amount.pattern = "[1-9][0-9]{0,14}";
    amount.maxLength = 15;
    field(transferForm, "description", tr("Nội dung chuyển khoản", "Transfer description"), "textarea").maxLength = 200;
    submit(transferForm, tr("Tạo lệnh và yêu cầu xác thực", "Prepare transfer and verification"));
    transferForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (!transferForm.reportValidity()) return;
      const payload = readForm(transferForm);
      const accountId = payload.account;
      delete payload.account;
      await busy(transferForm, async () => {
        await request("/accounts/" + accountId + "/transfers", { method: "POST", body: payload });
        App.toast(
          tr("Đã tạo lệnh. Kiểm tra và xác nhận OTP bên dưới.", "Transfer prepared. Verify and confirm below.")
        );
        await load();
      });
    });
    const jobSection = section(tr("Yêu cầu xác thực / OTP", "Verification / OTP requests"));
    const jobList = node("div", "", "d-flex flex-column gap-4");
    jobList.dataset.bankJobs = "1";
    jobSection.append(jobList);
    const transferListSection = section(tr("Lệnh chuyển khoản gần đây", "Recent transfers"));
    const transferList = node("div", "", "d-flex flex-column gap-3");
    transferListSection.append(transferList);
    async function loadJobs() {
      const jobs = await request("/jobs");
      jobList.replaceChildren();
      for (const job of jobs) {
        const card = node("div", "", "border rounded p-4");
        const account = accounts.find(a => a.id === job.account);
        card.append(
          node(
            "h4",
            (job.kind === "transfer"
              ? tr("Xác nhận chuyển khoản", "Confirm transfer")
              : tr("Xác thực đăng nhập", "Verify login")) +
              " · " +
              (account?.name || ""),
            "fs-5"
          )
        );
        const transfer = job.transferDetails
          ? { details: job.transferDetails }
          : transfers.find(t => t.id === job.transfer);
        if (transfer)
          card.append(
            node(
              "p",
              `${transfer.details.accountName} · ${transfer.details.bankCode} · ${transfer.details.accountNumber}\n${money(transfer.details.amount)}\n${transfer.details.description}`,
              "text-break fw-semibold"
            )
          );
        if (job.prompt) card.append(node("p", job.prompt, "text-muted text-break"));
        card.append(
          node(
            "small",
            tr("Hết hạn: ", "Expires: ") + new Date(job.expiresAt).toLocaleString(),
            "text-muted d-block mb-3"
          )
        );
        if (job.state !== "pending" || (job.kind === "transfer" && !transfer)) {
          card.append(node("span", words[job.state] || job.state, "badge badge-light-warning"));
          jobList.append(card);
          continue;
        }
        if (job.image) {
          const image = node("img");
          image.src = job.image;
          image.alt = tr("Mã captcha", "Captcha");
          image.className = "mw-100 mb-3";
          card.append(image);
        }
        const form = node("form");
        const code = field(
          form,
          "code",
          job.type === "captcha" ? "Captcha" : tr("Mã OTP", "OTP code"),
          "password",
          job.type !== "approval"
        );
        code.maxLength = 128;
        code.autocomplete = "one-time-code";
        if (job.type === "approval") code.parentElement.hidden = true;
        submit(
          form,
          job.kind === "transfer"
            ? tr("Xác nhận chuyển khoản", "Confirm transfer")
            : tr("Gửi mã xác thực", "Submit verification")
        );
        if (job.kind === "login")
          form.append(
            button(
              tr("Hủy yêu cầu", "Cancel request"),
              async () => {
                if (await App.confirm(tr("Hủy yêu cầu đăng nhập này?", "Cancel this login verification?"))) {
                  await request("/jobs/" + job.id, { method: "DELETE" });
                  await loadJobs();
                }
              },
              "btn btn-sm btn-light-danger ms-3"
            )
          );
        form.addEventListener("submit", async event => {
          event.preventDefault();
          if (!form.reportValidity()) return;
          if (
            transfer &&
            !(await App.confirm(
              tr("Xác nhận chuyển ", "Confirm transfer of ") +
                money(transfer.details.amount) +
                tr(" từ ", " from ") +
                (account?.accountNumber || "") +
                tr(" đến ", " to ") +
                transfer.details.accountName +
                " · " +
                transfer.details.accountNumber +
                " · " +
                transfer.details.bankCode +
                "?"
            ))
          )
            return;
          const payload = { code: code.value, confirm: job.kind === "transfer" };
          await busy(form, async () => {
            try {
              await request("/jobs/" + job.id + "/submit", { method: "POST", body: payload });
              App.toast(tr("Đã hoàn tất xác thực.", "Verification completed."));
              await load();
            } finally {
              code.value = "";
            }
          });
        });
        card.append(form);
        jobList.append(card);
      }
      if (!jobs.length)
        jobList.append(
          node("p", tr("Không có yêu cầu chờ xác thực.", "No pending verification requests."), "text-muted mb-0")
        );
    }
    function drawTransfers() {
      transferList.replaceChildren();
      for (const item of transfers) {
        const row = node(
          "div",
          "",
          "border rounded p-4 d-flex flex-wrap align-items-center justify-content-between gap-3"
        );
        const text = node("div");
        text.append(
          node("strong", money(item.details.amount) + " → " + item.details.accountName, "d-block"),
          node(
            "span",
            item.details.accountNumber + " · " + item.details.bankCode + " · " + (words[item.status] || item.status),
            "text-muted fs-7 text-break"
          )
        );
        if (item.receipt)
          text.append(node("span", tr("Mã kết quả: ", "Receipt: ") + item.receipt, "d-block fs-8 text-muted"));
        row.append(text);
        if (["unknown", "awaiting_otp", "confirming", "preparing"].includes(item.status))
          row.append(
            button(tr("Kiểm tra / Đối soát", "Check / Reconcile"), async () => {
              await request("/transfers/" + item.id + "/status", { method: "POST" });
              App.toast(tr("Đã cập nhật trạng thái.", "Status updated."));
              await load();
            })
          );
        if (item.status === "awaiting_otp")
          row.append(
            button(
              tr("Hủy lệnh", "Cancel transfer"),
              async () => {
                if (
                  !(await App.confirm(tr("Hủy lệnh chuyển khoản chưa xác nhận?", "Cancel this unconfirmed transfer?")))
                )
                  return;
                await request("/transfers/" + item.id + "/cancel", { method: "POST" });
                App.toast(tr("Đã hủy lệnh.", "Transfer cancelled."));
                await load();
              },
              "btn btn-sm btn-light-danger"
            )
          );
        transferList.append(row);
      }
      if (!transfers.length)
        transferList.append(node("p", tr("Chưa có lệnh chuyển khoản.", "No transfers yet."), "text-muted mb-0"));
    }
    async function action(item, operation) {
      const payload = operation === "sync" ? { from: from.value, to: to.value } : {};
      const result = await request("/accounts/" + item.id + "/" + operation, { method: "POST", body: payload });
      App.toast(
        operation === "sync"
          ? tr("Đã đồng bộ ", "Synced ") +
              result.count +
              tr(" giao dịch.", " transactions.") +
              (result.hasMore ? tr(" Bấm Đồng bộ tiếp để lấy trang sau.", " Sync again to fetch the next page.") : "")
          : tr("Thao tác thành công.", "Operation successful.")
      );
      await load();
    }
    function drawAccounts() {
      list.replaceChildren();
      const previousFilter = accountFilter.value,
        previousSource = source.value;
      accountFilter.replaceChildren();
      option(accountFilter, "", tr("Tất cả tài khoản", "All accounts"));
      source.replaceChildren();
      for (const item of accounts) {
        option(accountFilter, item.id, item.name + " · " + item.accountNumber);
        if (item.status === "connected") option(source, item.id, item.name + " · " + item.accountNumber);
        const row = node(
          "div",
          "",
          "d-flex flex-wrap justify-content-between align-items-center border rounded p-4 gap-3"
        );
        const text = node("div");
        text.append(
          node("strong", item.name + " · " + banks[item.bank], "d-block mb-1"),
          node("span", item.accountNumber + " · " + money(item.balance), "d-block fs-7"),
          node("span", words[item.status] || item.status, "badge badge-light-primary mt-2")
        );
        if (item.lastSyncAt)
          text.append(
            node(
              "span",
              tr("Đồng bộ: ", "Synced: ") + new Date(item.lastSyncAt).toLocaleString(),
              "text-muted fs-8 d-block mt-2"
            )
          );
        if (item.lastError)
          text.append(
            node(
              "span",
              tr(
                "Lần xử lý gần nhất chưa thành công. Có thể thử lại trong menu.",
                "The last operation failed. Retry from the action menu."
              ),
              "text-muted fs-8 d-block"
            )
          );
        row.append(
          text,
          App.actionMenu(
            [
              { label: tr("Sửa", "Edit"), action: () => edit(item) },
              { label: tr("Đăng nhập", "Login"), action: () => action(item, "login") },
              { label: tr("Làm mới phiên", "Refresh session"), action: () => action(item, "refresh") },
              { label: tr("Lấy số dư", "Get balance"), action: () => action(item, "balance") },
              { label: tr("Đồng bộ lịch sử", "Sync history"), action: () => action(item, "sync") },
              {
                label: tr("Xem giao dịch", "View transactions"),
                action: async () => {
                  accountFilter.value = item.id;
                  await loadTransactions();
                }
              },
              { divider: true },
              {
                label: tr("Xóa tài khoản", "Remove account"),
                danger: true,
                action: async () => {
                  if (
                    await App.confirm(
                      tr(
                        "Xóa tài khoản khỏi danh sách quản lý? Lịch sử giao dịch vẫn được giữ.",
                        "Remove this account from management? Transaction history will be retained."
                      )
                    )
                  ) {
                    await request("/accounts/" + item.id, { method: "DELETE" });
                    App.toast(tr("Đã xóa tài khoản.", "Account removed."));
                    await load();
                  }
                }
              }
            ],
            { label: tr("Thao tác", "Actions") }
          )
        );
        list.append(row);
      }
      if (accounts.some(item => item.id === previousFilter)) accountFilter.value = previousFilter;
      if ([...source.options].some(o => o.value === previousSource)) source.value = previousSource;
      if (!accounts.length)
        list.append(
          node(
            "p",
            tr("Chưa có tài khoản. Bấm Thêm tài khoản để bắt đầu.", "No accounts yet. Select Add account to begin."),
            "text-muted mb-0"
          )
        );
    }
    async function load() {
      accounts = await request("/accounts");
      transfers = await request("/transfers");
      drawAccounts();
      drawTransfers();
      await Promise.all([loadJobs(), loadTransactions()]);
    }
    async function providerForms() {
      if (root.dataset.admin !== "1") return;
      const sectionBody = section(tr("Kết nối API/connector — Quản trị", "API/connector connections — Admin"));
      sectionBody.append(
        node(
          "p",
          tr(
            "Nhập URL gốc và khóa API của connector hỗ trợ hợp đồng Banking v1. Mỗi ngân hàng được bật riêng; khóa để trống giữ giá trị cũ.",
            "Enter the base URL and API key of a connector implementing Banking v1. Enable each bank separately; a blank key keeps the saved value."
          ),
          "text-muted fs-7"
        )
      );
      for (const provider of await request("/providers")) {
        const form = node("form", "", "border rounded p-4 mb-4");
        form.dataset.bankProvider = provider.bank;
        form.append(node("h4", provider.name, "fs-4 mb-4"));
        const url = field(form, "url", tr("URL gốc connector", "Connector base URL"), "url");
        url.value = provider.url;
        url.maxLength = 2000;
        url.placeholder = "https://connector.example.com";
        const key = field(form, "apiKey", tr("Khóa API", "API key"), "password", false);
        key.autocomplete = "new-password";
        key.maxLength = 2000;
        key.placeholder = provider.hasKey ? tr("Đã lưu — để trống giữ khóa", "Saved — blank keeps key") : "";
        checkbox(form, "enabled", tr("Bật kết nối ngân hàng này", "Enable this bank connection")).checked =
          provider.enabled;
        submit(form, tr("Lưu kết nối", "Save connection"));
        form.append(
          button(
            tr("Kiểm tra kết nối đã lưu", "Test saved connection"),
            async () => {
              const result = await request("/providers/" + provider.bank + "/test", { method: "POST" });
              App.toast(tr("Connector phản hồi thành công: ", "Connector responded: ") + result.operations.join(", "));
            },
            "btn btn-sm btn-light ms-3"
          )
        );
        form.addEventListener("submit", async event => {
          event.preventDefault();
          if (!form.reportValidity()) return;
          const payload = readForm(form);
          await busy(form, async () => {
            await request("/providers/" + provider.bank, { method: "PUT", body: payload });
            key.value = "";
            key.placeholder = tr("Đã lưu — để trống giữ khóa", "Saved — blank keeps key");
            App.toast(tr("Đã lưu kết nối.", "Connection saved."));
          });
        });
        sectionBody.append(form);
      }
    }
    try {
      await providerForms();
      await load();
    } catch (error) {
      App.toast(error.message, true);
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
