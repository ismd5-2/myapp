"use strict";
window.renderTelegramStore = async (host, bot, signal, onEdit = () => {}) => {
  const tr = (vi, en) => (document.documentElement.lang === "vi" ? vi : en);
  const base = "/api/admin/core/telegram/shop/";
  const live = () => host.isConnected && !signal.aborted;
  const el = (tag, parent, label = "", cls = "") => {
    const node = document.createElement(tag);
    node.textContent = label;
    node.className = cls;
    parent?.append(node);
    return node;
  };
  const box = (parent, cls = "d-flex flex-column gap-3 min-w-0") => el("div", parent, "", cls);
  const row = parent => box(parent, "d-flex flex-wrap align-items-center gap-2");
  const heading = (parent, text) => el("h4", parent, text, "fs-5 fw-bold mt-3 mb-1");
  let data,
    menu,
    busy = false,
    dirty = false,
    section = 0,
    current = 0,
    locale = tr("vi", "en"),
    history = [],
    redo = [],
    drag;
  function button(parent, label, fn, tone = "light-primary") {
    const b = el("button", parent, label, "btn btn-sm text-wrap btn-" + tone);
    b.type = "button";
    b.onclick = async () => {
      if (!busy && live())
        try {
          await fn();
        } catch (error) {
          if (live()) App.toast(error.message, true);
        }
    };
    return b;
  }
  function field(parent, label, value, fn, type = "text") {
    const wrapper = el(
      "label",
      parent,
      "",
      "d-flex gap-2 flex-grow-1 min-w-0 " + (type === "checkbox" ? "align-items-center" : "flex-column")
    );
    el("span", wrapper, label, "fw-semibold fs-7 text-gray-700");
    const n = el(type === "textarea" ? "textarea" : Array.isArray(type) ? "select" : "input", wrapper);
    if (Array.isArray(type)) for (const [k, v] of type) n.add(new Option(v, k));
    else if (type !== "textarea") n.type = type;
    if (type === "checkbox") {
      n.checked = value;
      n.className = "form-check-input m-0";
    } else {
      n.value = value ?? "";
      n.className = Array.isArray(type) ? "form-select form-select-sm" : "form-control form-control-sm";
      if (type === "textarea") n.rows = 3;
    }
    n.addEventListener(type === "checkbox" || Array.isArray(type) ? "change" : "input", () =>
      fn(type === "checkbox" ? n.checked : type === "number" ? Number(n.value) : n.value)
    );
    return n;
  }
  function snapshot() {
    return JSON.stringify(menu);
  }
  function mark() {
    if (!history.length) {
      const first = host.querySelector("[data-menu-undo]");
      if (first) first.disabled = false;
    }
    history.push(snapshot());
    if (history.length > 40) history.shift();
    redo = [];
    dirty = true;
    onEdit();
  }
  function mutate(fn) {
    mark();
    fn();
    draw();
  }
  function restore(stack, other) {
    if (stack.length) {
      other.push(snapshot());
      menu = JSON.parse(stack.pop());
      dirty = true;
      onEdit();
      draw();
    }
  }
  function pairs(area, title, obj) {
    heading(area, title);
    for (const key of ["vi", "en"])
      field(
        area,
        key.toUpperCase(),
        obj[key],
        v => {
          mark();
          obj[key] = v;
          preview();
        },
        "textarea"
      );
  }
  let phone;
  function preview() {
    if (!phone?.isConnected) return;
    phone.replaceChildren();
    const p = menu.pages[current];
    if (!p) return;
    el("div", phone, p.text[locale], "bg-body p-4 rounded text-break mb-3").style.whiteSpace = "pre-wrap";
    for (const cells of p.rows) {
      const line = row(phone);
      for (const item of cells) {
        const b = button(
          line,
          item.title[locale] || "…",
          () => {
            if (item.action === "page" || item.action === "home") {
              const index = menu.pages.findIndex(q => q.key === (item.action === "home" ? "home" : item.dest));
              if (index >= 0) {
                current = index;
                draw();
                return;
              }
            }
            App.toast(item.action + " · " + tr("Xem thử, chưa gửi", "Preview only"));
          },
          item.style || "light-primary"
        );
        b.classList.add("flex-grow-1", "mb-2");
      }
    }
  }
  async function reload() {
    const result = await App.request(base + bot, { signal });
    if (!live()) return;
    data = result.data;
    menu = data.menu;
    history = [];
    redo = [];
    dirty = false;
    draw();
  }
  const has = op => data.permissions.includes(op);
  async function submit(op, extra = {}) {
    if (!has(op) || busy) return;
    if (dirty && !["draft", "publish", "test"].includes(op))
      return App.toast(tr("Lưu nháp trước khi chuyển thao tác.", "Save your draft first."), true);
    busy = true;
    try {
      if (
        op !== "draft" &&
        !(await App.confirm(tr("Xác nhận thao tác cho bot đang chọn?", "Confirm for the selected bot?")))
      )
        return;
      if (!live() || !(await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) || !live()) return;
      const body = { op, bot, version: data.version, ...extra };
      if (["draft", "publish", "test"].includes(op)) body.menu = menu;
      const { data: result } = await App.request(base + "change", { method: "POST", signal, body });
      if (!live()) return;
      if (result?.invalid) return App.toast(tr("Cần sửa mục ", "Check field ") + result.invalid, true);
      App.toast(
        result?.unmatched != null ? tr("Chưa khớp · ", "Unmatched · ") + result.unmatched : tr("Đã xử lý", "Processed")
      );
      if (op !== "test") await reload();
    } finally {
      busy = false;
    }
  }
  function move(from, to) {
    const a = menu.pages[current].rows;
    if (to < 0 || to >= a.length || from === to || from == null) return;
    mutate(() => a.splice(to, 0, a.splice(from, 1)[0]));
  }
  const actionNames = [
    ["page", "Màn hình", "Page"],
    ["catalog", "Danh mục", "Catalog"],
    ["orders", "Đơn mua", "Orders"],
    ["profile", "Hồ sơ", "Profile"],
    ["wallet", "Xem ví", "Wallet"],
    ["support", "Hỗ trợ", "Support"],
    ["language", "Ngôn ngữ", "Language"],
    ["home", "Trang chủ", "Home"],
    ["back", "Quay lại", "Back"],
    ["clear", "Dọn menu", "Clear menu"],
    ["terms", "Điều khoản", "Terms"],
    ["privacy", "Riêng tư", "Privacy"],
    ["alerts", "Thông báo", "Alerts"],
    ["referral", "Giới thiệu", "Referrals"],
    ["watchlist", "Theo dõi", "Watchlist"],
    ["ai", "Trợ lý AI", "AI assistant"],
    ["url", "Trang website", "Site page"]
  ].map(([k, v, e]) => [k, tr(v, e)]);
  const cell = () => ({
    title: { vi: "Nút mới", en: "New button" },
    action: "home",
    dest: "",
    style: "",
    linked: false,
    icon: ""
  });
  function designer(area) {
    const toolbar = row(area);
    const undo = button(toolbar, tr("Hoàn tác", "Undo"), () => restore(history, redo));
    undo.dataset.menuUndo = "1";
    undo.disabled = !history.length;
    button(toolbar, tr("Làm lại", "Redo"), () => restore(redo, history)).disabled = !redo.length;
    const pages = menu.pages,
      p = pages[current];
    field(
      toolbar,
      tr("Màn hình", "Screen"),
      p.key,
      v => {
        current = pages.findIndex(x => x.key === v);
        draw();
      },
      pages.map(x => [x.key, x.key])
    );
    const add = copy => {
      if (pages.length >= 15) return;
      mutate(() => {
        const key = "page_" + Date.now();
        pages.push({
          ...(copy ? structuredClone(p) : { text: { vi: "Nội dung", en: "Content" }, rows: [[cell()]] }),
          key
        });
        current = pages.length - 1;
        pages.find(q => q.key === "home").rows.push([{ ...cell(), action: "page", dest: key }]);
      });
    };
    button(toolbar, tr("+ Màn hình", "+ Screen"), () => add(false));
    button(toolbar, tr("Nhân bản", "Duplicate"), () => add(true));
    if (p.key !== "home")
      button(
        toolbar,
        tr("Xóa trang", "Remove screen"),
        () =>
          mutate(() => {
            pages.splice(current, 1);
            current = 0;
            for (const q of pages)
              q.rows = q.rows.map(r => r.filter(b => b.action !== "page" || b.dest !== p.key)).filter(r => r.length);
          }),
        "light-danger"
      );
    const grid = box(area, "row g-4"),
      left = box(grid, "col-12 col-xl-7"),
      right = box(grid, "col-12 col-xl-5 order-first order-xl-last");
    const sticky = box(right, "position-sticky top-0 pt-3");
    field(
      sticky,
      tr("Xem thử", "Preview"),
      locale,
      v => {
        locale = v;
        preview();
      },
      [
        ["vi", "Tiếng Việt"],
        ["en", "English"]
      ]
    );
    phone = box(sticky, "bg-light-success border rounded-4 p-5 mt-3");
    pairs(left, tr("Lời nhắn", "Message"), p.text);
    heading(left, tr("Kéo các hàng hoặc dùng mũi tên", "Drag rows or use arrows"));
    p.rows.forEach((cells, i) => {
      const pane = box(left, "border rounded p-3 my-3");
      pane.ondragover = e => e.preventDefault();
      pane.ondrop = e => {
        e.preventDefault();
        move(drag, i);
        drag = null;
      };
      const bar = row(pane);
      const handle = el("span", bar, "⠿ " + (i + 1), "cursor-move fw-bold");
      handle.draggable = true;
      handle.ondragstart = e => {
        drag = i;
        e.dataTransfer.setData("text/plain", String(i));
      };
      handle.ondragend = () => {
        drag = null;
      };
      button(bar, "↑", () => move(i, i - 1)).disabled = !i;
      button(bar, "↓", () => move(i, i + 1)).disabled = i === p.rows.length - 1;
      if (cells.length < 3) button(bar, tr("+ Nút", "+ Button"), () => mutate(() => cells.push(cell())));
      cells.forEach((b, j) => {
        const details = el("details", pane, "", "mt-3");
        const name = el(
          "summary",
          details,
          b.title[locale] + " · " + b.action,
          "cursor-pointer text-primary fw-semibold"
        );
        const fields = row(details);
        for (const lang of ["vi", "en"])
          field(fields, lang.toUpperCase(), b.title[lang], v => {
            mark();
            b.title[lang] = v;
            name.textContent = b.title[locale];
            preview();
          });
        const opts = row(details);
        field(
          opts,
          tr("Hành động", "Action"),
          b.action,
          v =>
            mutate(() => {
              b.action = v;
              b.dest = v === "page" ? "home" : "";
            }),
          actionNames
        );
        if (b.action === "page")
          field(
            opts,
            tr("Đích", "Target"),
            b.dest,
            v => {
              mark();
              b.dest = v;
            },
            pages.map(q => [q.key, q.key])
          );
        if (b.action === "url")
          field(opts, "HTTPS", b.dest, v => {
            mark();
            b.dest = v;
          });
        field(
          opts,
          tr("Màu", "Style"),
          b.style,
          v => {
            mark();
            b.style = v;
            preview();
          },
          [
            ["", tr("Mặc định", "Default")],
            ["primary", "🔵"],
            ["success", "🟢"],
            ["danger", "🔴"]
          ]
        );
        field(opts, "Emoji ID", b.icon, v => {
          mark();
          b.icon = v;
        });
        field(
          opts,
          tr("Cần liên kết", "Linked only"),
          b.linked,
          v => {
            mark();
            b.linked = v;
          },
          "checkbox"
        );
        const actions = row(details);
        if (j) button(actions, "←", () => mutate(() => cells.splice(j - 1, 0, cells.splice(j, 1)[0])));
        button(
          actions,
          tr("Xóa nút", "Remove button"),
          () =>
            mutate(() => {
              cells.splice(j, 1);
              if (!cells.length) p.rows.splice(i, 1);
            }),
          "light-danger"
        );
      });
    });
    if (p.rows.length < 10) button(left, tr("+ Hàng", "+ Row"), () => mutate(() => p.rows.push([cell()])));
    preview();
  }
  function settings(area) {
    const flags = row(area);
    for (const [key, v, e] of [
      ["wallet", "Ví chỉ đọc", "Wallet view"],
      ["tickets", "Ticket hỗ trợ", "Support tickets"],
      ["campaigns", "Chiến dịch", "Campaigns"],
      ["ai", "Đồng ý AI qua MCP", "AI consent via MCP"],
      ["tracking", "Giới thiệu", "Referrals"],
      ["stock", "Theo dõi kho", "Stock alerts"],
      ["sales", "Bán bằng Stars", "Stars checkout"]
    ])
      field(
        flags,
        tr(v, e),
        menu[key],
        value => {
          mark();
          menu[key] = value;
        },
        "checkbox"
      );
    field(area, tr("Tên Telegram hỗ trợ, bỏ @", "Support username without @"), menu.support, v => {
      mark();
      menu.support = v;
    });
    field(
      area,
      tr(
        "ID webhook kho nhận thông báo · bỏ trống để quản lý thủ công",
        "Inventory webhook ID in notify mode · blank for manual stock"
      ),
      menu.source,
      v => {
        mark();
        menu.source = v;
      }
    );
    pairs(area, tr("Hướng dẫn hỗ trợ", "Help message"), menu.faq);
    pairs(area, tr("Điều khoản mua hàng", "Terms of sale"), menu.terms);
    pairs(area, tr("Quyền riêng tư", "Privacy"), menu.privacy);
  }
  function products(area) {
    el(
      "p",
      area,
      tr(
        "Chọn sản phẩm theo thứ tự hiển thị. Giá 0 chỉ tra cứu. Tồn kho áp dụng cho cả website sau khi ghi.",
        "Select products in display order. Zero disables checkout. Saving inventory affects the website too."
      ),
      "alert alert-light-warning"
    );
    if (!data.products.length) el("p", area, tr("Chưa có sản phẩm khả dụng.", "No available products."));
    const list = box(area);
    const search = field(area, tr("Tìm SKU hoặc tên", "Search SKU or name"), "", v => {
      for (const n of list.children) n.hidden = !n.dataset.term.includes(v.toLowerCase());
    });
    area.insertBefore(search.parentNode, list);
    for (const p of data.products) {
      const item = box(list, "p-3 border rounded");
      item.dataset.term = (p.sku + " " + p.name).toLowerCase();
      const line = row(item),
        offer = menu.offers.find(x => x.sku === p.sku);
      field(
        line,
        p.sku + " · " + p.name,
        !!offer,
        on =>
          mutate(() => {
            if (on) menu.offers.push({ sku: p.sku, stars: 0 });
            else menu.offers = menu.offers.filter(x => x.sku !== p.sku);
          }),
        "checkbox"
      );
      if (offer && p.kind === "service")
        field(
          line,
          "XTR",
          offer.stars,
          v => {
            mark();
            offer.stars = v;
          },
          "number"
        );
      if (offer && data.live?.stock && has("inventory")) {
        el(
          "span",
          line,
          "rev " + (p.stockRevision || 0) + (p.stockUntil ? " · " + App.formatDateTime(p.stockUntil) : "")
        );
        const stock = field(
          line,
          tr("Tồn", "Stock") + " · " + (p.availableUnits ?? "∞"),
          p.availableUnits ?? "",
          () => {},
          "number"
        );
        button(
          line,
          tr("Ghi tồn", "Save stock"),
          () =>
            stock.value &&
            submit("inventory", {
              quantity: Number(stock.value),
              ref: p.sku,
              text: String(p.stockRevision || 0),
              reason: reason.value
            })
        );
      }
    }
    for (const o of menu.offers)
      if (!data.products.some(p => p.sku === o.sku))
        button(area, "× " + o.sku, () => mutate(() => menu.offers.splice(menu.offers.indexOf(o), 1)));
  }
  let reason;
  function operations(area) {
    if (has("campaign")) {
      heading(area, tr("Lên lịch phát tin", "Schedule campaign") + " · " + data.audience);
      const text = field(area, tr("Nội dung", "Message"), "", () => {}, "textarea");
      const when = field(
        area,
        tr("Giờ thiết bị, bỏ trống để gửi ngay", "Local time, blank for now"),
        "",
        () => {},
        "datetime-local"
      );
      button(
        area,
        tr("Lên lịch", "Schedule"),
        () => submit("campaign", { text: text.value, when: when.value ? new Date(when.value).getTime() : Date.now() }),
        "primary"
      );
      for (const c of data.campaigns) {
        const line = row(area);
        el(
          "span",
          line,
          App.formatDateTime(c.due) +
            " · " +
            c.state +
            " · " +
            data.stats
              .filter(x => x._id.campaign === c._id)
              .map(x => x._id.state + " " + x.count)
              .join(", ")
        );
        if (c.state !== "cancelled" && has("cancel"))
          button(line, tr("Dừng", "Stop"), () => submit("cancel", { ref: c._id }), "light-danger");
      }
    }
    if (has("reconcile")) {
      heading(area, tr("Đối soát Stars", "Stars reconciliation"));
      button(area, tr("Kiểm tra 100 giao dịch mới nhất", "Check last 100 transactions"), () => submit("reconcile"));
      for (const r of data.totals) el("div", area, r._id + " · " + r.count + " · " + r.stars + " XTR");
      for (const p of data.payments) {
        const line = row(area);
        el(
          "span",
          line,
          App.formatDateTime(p.createdAt) + " · " + p._id.slice(-10) + " · " + p.state + " · " + p.amount + " XTR"
        );
        if (has("refund") && ["fulfilled", "review"].includes(p.state))
          button(
            line,
            tr("Hoàn tiền", "Refund"),
            () => submit("refund", { ref: p._id, reason: reason.value }),
            "light-danger"
          );
        if (p.state === "paid_pending_fulfillment")
          button(line, tr("Thử cấp lại", "Retry grant"), () => submit("resolve", { ref: p._id }));
      }
    }
    heading(area, tr("Hoạt động 7 ngày", "7-day activity"));
    const stats = row(area);
    for (const x of data.counts) el("span", stats, x._id + " · " + x.count, "badge badge-light-primary");
    for (const r of data.events)
      el("div", area, App.formatDateTime(r.createdAt) + " · " + r.kind + " · " + r.status, "small text-muted");
  }
  function draw() {
    current = Math.min(current, menu.pages.length - 1);
    host.replaceChildren();
    phone = null;
    const top = box(host, "card card-body gap-4");
    const bar = row(top);
    el("code", top, bot, "text-muted");
    heading(bar, tr("Menu cửa hàng", "Store menu") + " · v" + data.release);
    el(
      "span",
      bar,
      data.paused ? tr("Tạm dừng", "Paused") : tr("Đang mở", "Open"),
      "badge badge-light-" + (data.paused ? "warning" : "success")
    );
    button(bar, tr("Tải lại", "Reload"), async () => {
      if (!dirty || (await App.confirm(tr("Bỏ sửa đổi chưa lưu?", "Discard changes?")))) await reload();
    });
    const nav = row(top);
    [
      tr("Thiết kế", "Design"),
      tr("Cài đặt", "Settings"),
      tr("Sản phẩm", "Products"),
      tr("Vận hành", "Operations"),
      tr("Phiên bản", "Releases")
    ].forEach((label, i) =>
      button(
        nav,
        label,
        () => {
          section = i;
          draw();
        },
        section === i ? "primary" : "light"
      )
    );
    const content = box(top);
    const footer = box(top, "border-top pt-4");
    reason = field(
      footer,
      tr(
        "Lý do khi xuất bản, mở, khôi phục, ghi tồn hoặc hoàn tiền",
        "Reason for publishing, opening, restoring, inventory or refunds"
      ),
      "",
      () => {}
    );
    const actions = row(footer);
    for (const [op, v, e] of [
      ["draft", "Lưu nháp", "Save draft"],
      ["test", "Gửi thử", "Send test"],
      ["publish", "Xuất bản", "Publish"],
      data.paused ? ["resume", "Mở cửa hàng", "Open shop"] : ["pause", "Tạm dừng", "Pause"]
    ])
      if (has(op))
        button(
          actions,
          tr(v, e),
          () => submit(op, ["publish", "resume"].includes(op) ? { reason: reason.value } : {}),
          op === "publish" ? "primary" : op === "pause" ? "light-danger" : "light-primary"
        );
    if (section === 0) designer(content);
    if (section === 1) settings(content);
    if (section === 2) products(content);
    if (section === 3) operations(content);
    if (section === 4) {
      for (const h of data.history) {
        const line = row(content);
        el("span", line, "v" + h.release + " · " + App.formatDateTime(h.at));
        if (has("restore"))
          button(line, tr("Khôi phục", "Restore"), () =>
            submit("restore", { ref: String(h.release), reason: reason.value })
          );
      }
      const compare = box(content, "row g-4");
      for (const [title, obj] of [
        [tr("Đang dùng", "Live"), data.live],
        [tr("Bản nháp", "Draft"), menu]
      ]) {
        const col = box(compare, "col-12 col-lg-6");
        heading(col, title);
        el("pre", col, JSON.stringify(obj, null, 2) || "—", "mh-400px overflow-auto");
      }
    }
  }
  try {
    await reload();
  } catch (e) {
    if (live()) host.textContent = e.message;
  }
};
