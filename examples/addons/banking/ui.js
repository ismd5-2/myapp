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
    const section = (caption, anchor, label) => {
      const card = node("section", "", "card card-bordered mb-6");
      const body = node("div", "", "card-body p-5 p-md-7");
      body.append(node("h3", caption, "fs-3 mb-5"));
      if (anchor) {
        const nav = root.querySelector("[data-bank-links]");
        card.id = "bank-" + anchor;
        card.tabIndex = -1;
        const link = button(
          label,
          () => {
            card.focus({ preventScroll: true });
            card.scrollIntoView({ block: "start" });
          },
          "btn btn-sm btn-light-primary"
        );
        link.setAttribute("aria-controls", card.id);
        nav.append(link);
      }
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
      txCursor = null,
      txGeneration = 0,
      txInfinite = null,
      transferGeneration = 0,
      transferCursor = null,
      transferInfinite = null,
      disposed = false;
    const toolbar = root.querySelector("[data-bank-toolbar]");
    const accountSection = section(
      tr("Tài khoản của tôi", "My bank accounts"),
      "accounts",
      tr("Tài khoản", "Accounts")
    );
    const list = node("div", "", "d-flex flex-column gap-3");
    list.dataset.bankAccounts = "1";
    accountSection.append(list);
    const editorSection = section(tr("Thêm / Sửa tài khoản", "Add / Edit account"));
    editorSection.parentElement.hidden = true;
    const accountForm = node("form");
    accountForm.dataset.bankAccountForm = "1";
    editorSection.append(accountForm);
    const bankSelect = field(accountForm, "bank", tr("Ngân hàng", "Bank"), "select");
    Object.entries(banks)
      .filter(([code]) => code !== "mb")
      .forEach(([code, name]) => option(bankSelect, code, name));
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
            App.editors.close(editorSection.parentElement);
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
      App.editors.open(editorSection.parentElement, {
        title: App.t("admin.edit"),
        onClose: () => {
          editorSection.parentElement.hidden = true;
          dirty = false;
        }
      });
      accountForm.elements.name.focus();
    }
    toolbar.append(
      button(tr("Thêm tài khoản", "Add account"), () => edit(null), "btn btn-sm btn-primary"),
      button(tr("Tải lại", "Refresh"), () => load())
    );
    accountForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (!accountForm.reportValidity()) return;
      const body = readForm(accountForm);
      await busy(accountForm, async () => {
        await request(editing ? "/accounts/" + editing : "/accounts", { method: editing ? "PUT" : "POST", body });
        dirty = false;
        App.editors.close(editorSection.parentElement);
        editorSection.parentElement.hidden = true;
        App.toast(tr("Đã lưu tài khoản.", "Account saved."));
        await load();
      });
    });
    const txSection = section(
      tr("Lịch sử giao dịch", "Transaction history"),
      "transactions",
      tr("Giao dịch", "Transactions")
    );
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
    txFilters.addEventListener("submit", event => {
      event.preventDefault();
      if (txFilters.reportValidity()) loadTransactions().catch(error => App.toast(error.message, true));
    });
    async function loadTransactions() {
      const generation = ++txGeneration;
      txInfinite?.destroy();
      txInfinite = null;
      txCursor = null;
      txList.replaceChildren();
      const table = node("table", "", "table table-row-dashed align-middle fs-7");
      const head = node("thead");
      const header = node("tr");
      for (const title of [
        tr("Thời gian", "Time"),
        tr("Tài khoản / Mã GD", "Account / Reference"),
        tr("Số tiền", "Amount"),
        tr("Nội dung", "Description")
      ])
        header.append(node("th", title, "text-muted fw-semibold"));
      head.append(header);
      const body = node("tbody");
      table.append(head, body);
      txList.append(table);
      const filter = new URLSearchParams(readForm(txFilters));
      const txRow = item => {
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
        return row;
      };
      if (App.ui?.addonTables) {
        txInfinite = App.ui.dataTable({
          tableId: "account.banking-transactions",
          target: body,
          mode: "cursor",
          search: true,
          preferencesUrl: "/api/auth/table-presentation?table=account.banking-transactions",
          translate: (key, params) => App.t(["table_controls", key].join("."), params),
          isActive: () => !disposed && root.isConnected && generation === txGeneration,
          fetchPage: ({ page, cursor, limit, query, signal, numbered }) => {
            const params = new URLSearchParams(filter);
            params.set("limit", String(limit));
            if (query.q) params.set("q", query.q);
            if (numbered) params.set("page", String(page));
            else if (cursor) params.set("before", cursor);
            return request("/transactions?" + params, { signal });
          },
          append: (items, { target }) => target.append(...items.map(txRow))
        });
        await txInfinite.ready;
        return;
      }
      let hasMore = true,
        first = true;
      const loadNext = async () => {
        if (disposed || !root.isConnected || generation !== txGeneration || !hasMore) return;
        const query = new URLSearchParams(filter);
        query.set("limit", "10");
        if (txCursor) query.set("before", txCursor);
        const result = await request("/transactions?" + query);
        if (disposed || !root.isConnected || generation !== txGeneration) return;
        body.append(...result.items.map(txRow));
        if (first && !result.items.length) {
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
        first = false;
        txCursor = result.nextCursor;
        hasMore = Boolean(txCursor);
      };
      txInfinite = App.infiniteTable({
        target: body,
        threshold: 0.8,
        hasMore: () => !disposed && generation === txGeneration && hasMore,
        loadMore: loadNext
      });
      await txInfinite.check(true);
    }
    const transferSection = section(tr("Chuyển khoản", "Transfer"), "transfer", tr("Chuyển khoản", "Transfer"));
    transferSection.append(
      node(
        "p",
        tr(
          "Chuyển khoản Vietcombank: nhập đúng tên ngân hàng trả về, kiểm tra người nhận và số tiền rồi xác nhận Smart OTP. Techcombank chưa có chuyển khoản trong mã cũ.",
          "Vietcombank transfers: enter the bank-returned recipient name, verify the details and confirm Smart OTP. The legacy Techcombank code has no transfer API."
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
    const jobSection = section(
      tr("Yêu cầu xác thực / OTP", "Verification / OTP requests"),
      "verification",
      tr("Xác thực", "Verification")
    );
    const jobList = node("div", "", "d-flex flex-column gap-4");
    jobList.dataset.bankJobs = "1";
    jobSection.append(jobList);
    const transferListSection = section(
      tr("Lệnh chuyển khoản gần đây", "Recent transfers"),
      "recent",
      tr("Lệnh gần đây", "Recent transfers")
    );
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
        if (job.type === "otp") {
          code.autocomplete = "one-time-code";
          App.otp?.mount(code, "provider");
        } else code.autocomplete = "off";
        if (job.type === "approval") code.parentElement.hidden = true;
        submit(
          form,
          job.type === "approval"
            ? tr("Tôi đã xác nhận trên Techcombank", "I approved in Techcombank")
            : job.kind === "transfer"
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
              App.toast(tr("Đã cập nhật yêu cầu xác thực.", "Verification request updated."));
              await load();
            } finally {
              code.value = "";
              code.dispatchEvent(new Event("change"));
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
    function reconcileForm(item, row) {
      if (row.querySelector("[data-bank-reconcile]")) return;
      const form = node("form", "", "w-100 border-top pt-4");
      form.dataset.bankReconcile = "1";
      form.append(
        node(
          "p",
          tr(
            "Kiểm tra lịch sử trong ứng dụng ngân hàng trước. Việc lưu ở đây chỉ ghi nhận kết quả bạn đã đối chiếu; không tra cứu hoặc gửi lại giao dịch.",
            "Check the bank app history first. Saving records your manual review; it does not query or resubmit the payment."
          ),
          "text-muted fs-7"
        )
      );
      const status = field(form, "status", tr("Kết quả đã đối chiếu", "Reviewed result"), "select");
      option(status, "", tr("Chọn kết quả", "Select result"));
      option(status, "confirmed", tr("Ngân hàng đã chuyển thành công", "Bank confirms payment succeeded"));
      option(status, "failed", tr("Ngân hàng xác nhận không chuyển", "Bank confirms no payment"));
      const receipt = field(
        form,
        "receipt",
        tr("Mã giao dịch trên ngân hàng", "Bank transaction receipt"),
        "text",
        false
      );
      receipt.maxLength = 200;
      status.addEventListener("change", () => {
        receipt.required = status.value === "confirmed";
      });
      field(form, "note", tr("Ghi chú đối chiếu", "Reconciliation notes"), "textarea").maxLength = 1000;
      submit(form, tr("Lưu kết quả đối soát", "Save reviewed result"));
      form.append(button(tr("Hủy", "Cancel"), () => form.remove(), "btn btn-sm btn-light ms-3"));
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!form.reportValidity()) return;
        if (
          !(await App.confirm(
            tr(
              "Bạn đã kiểm tra giao dịch này trên ngân hàng và xác nhận kết quả đã chọn?",
              "Have you checked this transaction in the bank and verified the selected result?"
            )
          ))
        )
          return;
        const payload = { ...readForm(form), confirm: true };
        await busy(form, async () => {
          await request("/transfers/" + item.id + "/reconcile", { method: "POST", body: payload });
          App.toast(tr("Đã ghi kết quả đối soát thủ công.", "Manual reconciliation recorded."));
          await load();
        });
      });
      row.append(form);
    }
    function drawTransfers(items = transfers, reset = true) {
      if (reset) transferList.replaceChildren();
      for (const item of items) {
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
        if (item.reconciliation === "manual")
          text.append(node("span", tr("Đối soát thủ công", "Manually reconciled"), "d-block fs-8 text-muted"));
        if (item.receipt)
          text.append(node("span", tr("Mã kết quả: ", "Receipt: ") + item.receipt, "d-block fs-8 text-muted"));
        row.append(text);
        if (item.status === "unknown")
          row.append(button(tr("Ghi kết quả đối soát", "Record reconciliation"), () => reconcileForm(item, row)));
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
      if (reset && !items.length)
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
        if (item.status === "connected" && item.bank === "vcb")
          option(source, item.id, item.name + " · " + item.accountNumber);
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
      if (!source.options.length)
        option(source, "", tr("Cần đăng nhập tài khoản Vietcombank", "Sign in to a Vietcombank account"));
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
    async function loadTransfers() {
      const generation = ++transferGeneration;
      transferInfinite?.destroy();
      transferInfinite = null;
      transferCursor = null;
      let first = true,
        hasMore = true;
      transferList.replaceChildren();
      const loadMore = async () => {
        if (disposed || generation !== transferGeneration || !transferList.isConnected || !hasMore) return;
        const query = new URLSearchParams({ limit: "10" });
        if (transferCursor) query.set("cursor", transferCursor);
        const result = await request("/transfers?" + query.toString());
        if (disposed || generation !== transferGeneration || !transferList.isConnected) return;
        if (first) {
          transfers = result.items;
          drawTransfers();
          first = false;
        } else drawTransfers(result.items, false);
        transferCursor = result.nextCursor;
        hasMore = Boolean(transferCursor);
      };
      transferInfinite = App.infiniteTable({
        target: transferList,
        threshold: 0.8,
        hasMore: () => !disposed && generation === transferGeneration && hasMore,
        loadMore
      });
      await transferInfinite.check(true);
    }
    async function load() {
      accounts = await request("/accounts");
      if (disposed || !root.isConnected) return;
      drawAccounts();
      await Promise.all([loadTransfers(), loadJobs(), loadTransactions()]);
    }
    async function providerForms() {
      if (root.dataset.admin !== "1") return;
      const sectionBody = section(
        tr("API ngân hàng trực tiếp — Quản trị", "Direct bank APIs — Admin"),
        "providers",
        tr("Cấu hình API", "API settings")
      );
      sectionBody.append(
        node(
          "p",
          tr(
            "Không cần URL hoặc khóa connector. Techcombank dùng Chromium để đăng nhập; Vietcombank dùng CAPTCHA/Smart OTP nhập trên form. Kiểm tra cấu hình không đăng nhập ngân hàng.",
            "No connector URL or API key is needed. Techcombank signs in through Chromium; Vietcombank uses form-entered CAPTCHA/Smart OTP. Configuration checks do not sign in to a bank."
          ),
          "text-muted fs-7"
        )
      );
      for (const provider of await request("/providers")) {
        const form = node("form", "", "border rounded p-4 mb-4");
        form.dataset.bankProvider = provider.bank;
        form.dataset.editModal = "admin.edit";
        form.append(node("h4", provider.name, "fs-4 mb-4"));
        if (provider.bank === "vcb") {
          const key = field(
            form,
            "publicKey",
            tr("Khóa công khai Vietcombank (PEM)", "Vietcombank public key (PEM)"),
            "textarea"
          );
          key.value = provider.publicKey;
          key.rows = 5;
          key.maxLength = 5000;
          form.append(
            node(
              "p",
              tr(
                "Chỉ thay khi ngân hàng đổi khóa công khai. Khóa hiện tại lấy từ app cũ năm 2023.",
                "Replace only after the bank rotates its public key. The default comes from the 2023 legacy app."
              ),
              "text-muted fs-7"
            )
          );
        }
        checkbox(form, "enabled", tr("Bật ngân hàng này", "Enable this bank")).checked = provider.enabled;
        submit(form, tr("Lưu cấu hình", "Save settings"));
        form.append(
          button(
            tr("Kiểm tra cấu hình đã lưu", "Check saved configuration"),
            async () => {
              const result = await request("/providers/" + provider.bank + "/test", { method: "POST" });
              App.toast(tr("Cấu hình sẵn sàng: ", "Configuration ready: ") + result.operations.join(", "));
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
            App.toast(tr("Đã lưu cấu hình ngân hàng.", "Bank configuration saved."));
          });
        });
        sectionBody.append(form);
      }
    }

    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      txGeneration++;
      transferGeneration++;
      txInfinite?.destroy();
      transferInfinite?.destroy();
      observer.disconnect();
      window.removeEventListener("pagehide", cleanup);
    };
    const observer = new MutationObserver(() => {
      if (!root.isConnected) cleanup();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("pagehide", cleanup, { once: true });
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
