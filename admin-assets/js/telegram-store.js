"use strict";
window.renderTelegramStore = async (host, bot, signal, onEdit = () => {}) => {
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
    offset = 0,
    lastPage,
    locale = document.documentElement.lang === "vi" ? "vi" : "en",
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
    el(
      "div",
      phone,
      p.text[locale].replaceAll("{language}", locale).replaceAll("{count}", String(menu.offers.length)),
      "bg-body p-4 rounded text-break mb-3"
    ).style.whiteSpace = "pre-wrap";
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
            App.toast(item.action + " · " + App.t("telegram.store_preview_only"));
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
      return App.toast(App.t("telegram.store_save_your_draft_first"), true);
    busy = true;
    try {
      if (op !== "draft" && !(await App.confirm(App.t("telegram.store_confirm_for_the_selected_bot")))) return;
      if (!live() || !(await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) || !live()) return;
      const body = { op, bot, version: data.version, ...extra };
      if (["draft", "publish", "test"].includes(op)) body.menu = menu;
      const { data: result } = await App.request(base + "change", { method: "POST", signal, body });
      if (!live()) return;
      if (result?.invalid) return App.toast(App.t("telegram.store_check_field") + result.invalid, true);
      if (op === "reconcile") {
        lastPage = result;
        offset = result?.next ?? 0;
      }
      App.toast(
        result?.unmatched != null
          ? App.t("telegram.store_unmatched") + result.unmatched
          : App.t("telegram.store_processed")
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
    ["page", App.t("telegram.store_page")],
    ["catalog", App.t("telegram.store_catalog")],
    ["orders", App.t("telegram.store_orders")],
    ["profile", App.t("telegram.store_profile")],
    ["wallet", App.t("telegram.store_wallet")],
    ["support", App.t("telegram.store_support")],
    ["language", App.t("telegram.store_language")],
    ["home", App.t("telegram.store_home")],
    ["back", App.t("telegram.store_back")],
    ["clear", App.t("telegram.store_clear_menu")],
    ["terms", App.t("telegram.store_terms")],
    ["privacy", App.t("telegram.store_privacy_alt")],
    ["alerts", App.t("telegram.store_alerts")],
    ["referral", App.t("telegram.store_referrals")],
    ["watchlist", App.t("telegram.store_watchlist")],
    ["ai", App.t("telegram.store_ai_assistant")],
    ["url", App.t("telegram.store_site_page")]
  ];
  const cell = () => ({
    title: { vi: "Menu", en: "New button" },
    action: "home",
    dest: "",
    style: "",
    linked: false,
    icon: ""
  });
  function designer(area) {
    const toolbar = row(area);
    const undo = button(toolbar, App.t("telegram.store_undo"), () => restore(history, redo));
    undo.dataset.menuUndo = "1";
    undo.disabled = !history.length;
    button(toolbar, App.t("telegram.store_redo"), () => restore(redo, history)).disabled = !redo.length;
    const pages = menu.pages,
      p = pages[current];
    field(
      toolbar,
      App.t("telegram.store_screen"),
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
          ...(copy ? structuredClone(p) : { text: { vi: "Menu", en: "Content" }, rows: [[cell()]] }),
          key
        });
        current = pages.length - 1;
        pages.find(q => q.key === "home").rows.push([{ ...cell(), action: "page", dest: key }]);
      });
    };
    button(toolbar, App.t("telegram.store__screen"), () => add(false));
    button(toolbar, App.t("telegram.store_duplicate"), () => add(true));
    if (p.key !== "home")
      button(
        toolbar,
        App.t("telegram.store_remove_screen"),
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
      App.t("telegram.store_preview"),
      locale,
      v => {
        locale = v;
        preview();
      },
      [
        ["vi", "VI"],
        ["en", "English"]
      ]
    );
    phone = box(sticky, "bg-light-success border rounded-4 p-5 mt-3");
    pairs(left, App.t("telegram.store_message"), p.text);
    el("small", left, App.t("telegram.store_fields") + " · {language} · {count}", "text-muted");
    heading(left, App.t("telegram.store_drag_rows_or_use_arrows"));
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
      if (cells.length < 3) button(bar, App.t("telegram.store__button"), () => mutate(() => cells.push(cell())));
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
          App.t("telegram.store_action"),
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
            App.t("telegram.store_target"),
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
          App.t("telegram.store_style"),
          b.style,
          v => {
            mark();
            b.style = v;
            preview();
          },
          [
            ["", App.t("telegram.store_default")],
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
          App.t("telegram.store_linked_only"),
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
          App.t("telegram.store_remove_button"),
          () =>
            mutate(() => {
              cells.splice(j, 1);
              if (!cells.length) p.rows.splice(i, 1);
            }),
          "light-danger"
        );
      });
    });
    if (p.rows.length < 10) button(left, App.t("telegram.store__row"), () => mutate(() => p.rows.push([cell()])));
    preview();
  }
  function settings(area) {
    const flags = row(area);
    for (const [key, caption] of [
      ["wallet", App.t("telegram.store_wallet_view")],
      ["tickets", App.t("telegram.store_support_tickets")],
      ["campaigns", App.t("telegram.store_campaigns")],
      ["ai", App.t("telegram.store_ai_consent_via_mcp")],
      ["tracking", App.t("telegram.store_referrals")],
      ["stock", App.t("telegram.store_stock_alerts")],
      ["sales", App.t("telegram.store_stars_checkout")]
    ])
      field(
        flags,
        caption,
        menu[key],
        value => {
          mark();
          menu[key] = value;
        },
        "checkbox"
      );
    field(area, App.t("telegram.store_support_username_without"), menu.support, v => {
      mark();
      menu.support = v;
    });
    field(area, App.t("telegram.store_inventory_webhook_id_in_notify_mode_blank_"), menu.source, v => {
      mark();
      menu.source = v;
    });
    pairs(area, App.t("telegram.store_help_message"), menu.faq);
    pairs(area, App.t("telegram.store_terms_of_sale"), menu.terms);
    pairs(area, App.t("telegram.store_privacy"), menu.privacy);
  }
  function products(area) {
    el("p", area, App.t("telegram.store_select_products_in_display_order_zero_disa"), "alert alert-light-warning");
    if (!data.products.length) el("p", area, App.t("telegram.store_no_available_products"));
    const list = box(area);
    const search = field(area, App.t("telegram.store_search_sku_or_name"), "", v => {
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
          App.t("telegram.store_stock") + " · " + (p.availableUnits ?? "∞"),
          p.availableUnits ?? "",
          () => {},
          "number"
        );
        button(
          line,
          App.t("telegram.store_save_stock"),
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
      heading(area, App.t("telegram.store_schedule_campaign") + " · " + data.audience);
      const text = field(area, App.t("telegram.store_message_alt"), "", () => {}, "textarea");
      const when = field(area, App.t("telegram.store_local_time_blank_for_now"), "", () => {}, "datetime-local");
      button(
        area,
        App.t("telegram.store_schedule"),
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
          button(line, App.t("telegram.store_stop"), () => submit("cancel", { ref: c._id }), "light-danger");
      }
    }
    if (has("reconcile")) {
      if (data.outstanding)
        el("div", area, App.t("telegram.store_pending_review") + " · " + data.outstanding, "alert alert-warning");
      heading(area, App.t("telegram.store_stars_reconciliation"));
      if (lastPage)
        el(
          "p",
          area,
          App.t("telegram.apiScanned") +
            " " +
            lastPage.offset +
            " + " +
            lastPage.count +
            " · " +
            App.t("telegram.store_unmatched") +
            lastPage.unmatched
        );
      const pager = row(area);
      field(pager, App.t("telegram.apiOffset"), offset, v => (offset = v), "number");
      button(pager, App.t("telegram.apiReconcile"), () => submit("reconcile", { offset }));
      if (lastPage?.next != null)
        button(pager, App.t("telegram.apiNext"), () => submit("reconcile", { offset: lastPage.next }));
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
            App.t("telegram.store_refund"),
            () => submit("refund", { ref: p._id, reason: reason.value }),
            "light-danger"
          );
        if (p.state === "paid_pending_fulfillment")
          button(line, App.t("telegram.store_retry_grant"), () => submit("resolve", { ref: p._id }));
      }
    }
    heading(area, App.t("telegram.store_7_day_activity"));
    if (data.funnel?.length) {
      heading(area, App.t("telegram.store_funnel"));
      for (const f of data.funnel)
        el("p", area, "v" + f._id + " · " + [f.home, f.catalog, f.detail, f.invoice, f.fulfilled].join(" → "));
    }
    if (data.referrals?.length) {
      heading(area, App.t("telegram.store_referrals"));
      for (const source of data.referrals) el("p", area, "r_" + source.code + " · " + source.count);
    }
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
    heading(bar, App.t("telegram.store_store_menu") + " · v" + data.release);
    el(
      "span",
      bar,
      data.paused ? App.t("telegram.store_paused") : App.t("telegram.store_open"),
      "badge badge-light-" + (data.paused ? "warning" : "success")
    );
    button(bar, App.t("telegram.store_reload"), async () => {
      if (!dirty || (await App.confirm(App.t("telegram.store_discard_changes")))) await reload();
    });
    const nav = row(top);
    [
      App.t("telegram.store_design"),
      App.t("telegram.store_settings"),
      App.t("telegram.store_products"),
      App.t("telegram.store_operations"),
      App.t("telegram.store_releases")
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
    reason = field(footer, App.t("telegram.store_reason_for_publishing_opening_restoring_in"), "", () => {});
    const actions = row(footer);
    for (const [op, caption] of [
      ["draft", App.t("telegram.store_save_draft")],
      ["test", App.t("telegram.store_send_test")],
      ["publish", App.t("telegram.store_publish")],
      data.paused ? ["resume", App.t("telegram.store_open_shop")] : ["pause", App.t("telegram.store_pause")]
    ])
      if (has(op))
        button(
          actions,
          caption,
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
          button(line, App.t("telegram.store_restore"), () =>
            submit("restore", { ref: String(h.release), reason: reason.value })
          );
      }
      const compare = box(content, "row g-4");
      for (const [title, obj] of [
        [App.t("telegram.store_live"), data.live],
        [App.t("telegram.store_draft"), menu]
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
