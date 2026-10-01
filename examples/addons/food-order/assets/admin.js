/** Vietnamese announcement uses the purchased item snapshot, including topping quantities. */
window.FoodOrderAnnouncement = order => {
  const customer = order.customer;
  const table = "Bàn " + customer.table;
  const items = order.items.map(item => {
    const extras = (item.selections || [])
      .map(s => `${s.quantity ?? 1} ${s.name}${s.unit ? " " + s.unit : ""}`)
      .join(", ");
    return `${item.name} x ${item.quantity} phần${extras ? ", thêm " + extras + " mỗi phần" : ""}.`;
  });
  const source = customer.mode === "dine_in" ? table : customer.phone;
  const address =
    customer.mode === "dine_in" ? table : customer.mode === "takeaway" ? "Mang về" : "Giao tới " + customer.address;
  return ["Có một đơn mới.", ...items, "Đến từ " + source + ".", "Địa chỉ " + address + "."].join(" ");
};
/** Staff order queue and a versioned menu editor, all shipped inside the addon ZIP. */
window.FoodOrderAdmin = async root => {
  const host = root.querySelector("[data-food-admin]");
  if (!host || host.dataset.ready) return;
  host.dataset.ready = "1";
  const content = host.querySelector("[data-admin-content]"),
    notice = host.querySelector("[data-admin-notice]");
  const money = value => new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(value);
  const statuses = {
    new: "Mới",
    confirmed: "Đã xác nhận",
    preparing: "Đang chuẩn bị",
    ready: "Sẵn sàng",
    shipping: "Đang giao",
    delivered: "Đã giao",
    completed: "Hoàn tất",
    cancelled: "Đã hủy"
  };
  const transitions = {
    new: ["confirmed", "cancelled"],
    confirmed: ["preparing", "cancelled"],
    preparing: ["ready", "cancelled"],
    ready: ["completed", "cancelled"],
    completed: [],
    cancelled: []
  };
  const modes = { dine_in: "Tại bàn", takeaway: "Mang về", delivery: "Giao hàng" };
  const node = (tag, text = "", cls = "") => {
    const e = document.createElement(tag);
    e.textContent = text;
    e.className = cls;
    return e;
  };
  const show = (message, error = false) => {
    notice.textContent = message;
    notice.className = "alert " + (error ? "alert-danger" : "alert-success");
  };
  const request = async (url, options = {}) => (await App.request("/api/addons/food-order" + url, options)).data;
  const button = (label, action, style = "light-primary") => {
    const b = node("button", label, "btn btn-sm btn-" + style);
    b.type = "button";
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        await action();
      } catch (error) {
        show(error.message, true);
      } finally {
        b.disabled = false;
      }
    });
    return b;
  };
  const field = (parent, label, value, type = "text", change = null) => {
    const wrap = node("label", label, "form-label d-block mb-3"),
      input = node(type === "textarea" ? "textarea" : "input", "", "form-control form-control-sm mt-2");
    if (type !== "textarea") input.type = type;
    if (type === "checkbox") {
      input.checked = value;
      input.className = "form-check-input ms-3";
    } else input.value = value ?? "";
    if (change)
      input.addEventListener("input", () =>
        change(type === "checkbox" ? input.checked : type === "number" ? Number(input.value) : input.value)
      );
    wrap.append(input);
    parent.append(wrap);
    return input;
  };
  const id = () => "item-" + crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  let draft = null,
    canEdit = false,
    recipients = [],
    currentUserId = "",
    tab = "orders",
    filter = new URLSearchParams(location.search).has("order") ? "all" : "new",
    page = 1,
    generation = 0,
    reportPeriod = "1",
    reviewPage = 1;
  const voiceStorageKey = "food-order-voice";
  let voiceSettings = {};
  try {
    voiceSettings = JSON.parse(window.localStorage?.getItem(voiceStorageKey) || "{}");
    if (!voiceSettings || typeof voiceSettings !== "object") voiceSettings = {};
  } catch {
    /* Storage may be disabled by the browser. */
  }
  let autoBusy = false,
    autoSession = 0,
    voiceEnabled = voiceSettings.enabled !== false,
    selectedVoice = typeof voiceSettings.voice === "string" ? voiceSettings.voice : "",
    voiceSelect,
    voiceToggle,
    voiceNotice,
    receiveToggle,
    feedbackArea,
    feedbackGeneration = 0,
    orderSignature = "",
    autoEnabled = voiceSettings.receive === true;
  const announced = new Set();
  const activeAuto = session => host.isConnected && tab === "orders" && !document.hidden && session === autoSession;
  const voiceId = voice => JSON.stringify([voice.voiceURI || voice.name, voice.lang]);
  const voices = () => window.speechSynthesis?.getVoices() || [];
  function saveVoiceSettings() {
    try {
      window.localStorage?.setItem(
        voiceStorageKey,
        JSON.stringify({ enabled: voiceEnabled, voice: selectedVoice, receive: autoEnabled })
      );
    } catch {
      /* Keep working with in-memory settings when storage is unavailable. */
    }
  }
  function chosenVoice() {
    const available = voices();
    return selectedVoice
      ? available.find(voice => voiceId(voice) === selectedVoice)
      : available.find(voice => voice.lang.toLowerCase().startsWith("vi"));
  }
  function updateVoiceControls() {
    if (voiceToggle) {
      voiceToggle.checked = voiceEnabled;
      voiceToggle.disabled = !window.speechSynthesis;
    }
    if (tab !== "menu" || !voiceSelect) return;
    voiceSelect.replaceChildren();
    const automatic = node("option", "Tự động chọn giọng tiếng Việt");
    automatic.value = "";
    voiceSelect.append(automatic);
    for (const voice of voices()
      .slice()
      .sort((a, b) => Number(b.lang.startsWith("vi")) - Number(a.lang.startsWith("vi")))) {
      const option = node("option", `${voice.name} (${voice.lang})`);
      option.value = voiceId(voice);
      voiceSelect.append(option);
    }
    if (selectedVoice && !chosenVoice()) {
      const missing = node("option", "Giọng đã chọn hiện không có trên thiết bị");
      missing.value = selectedVoice;
      voiceSelect.append(missing);
    }
    voiceSelect.value = selectedVoice;
    voiceSelect.disabled = !window.speechSynthesis;
    voiceNotice.textContent = !window.speechSynthesis
      ? "Trình duyệt không hỗ trợ giọng đọc."
      : !chosenVoice()
        ? "Chưa có giọng phù hợp. Chọn giọng trong danh sách hoặc cài giọng tiếng Việt trên thiết bị rồi tải lại trang."
        : "Giọng đọc và trạng thái bật/tắt được lưu riêng trên trình duyệt này.";
  }
  function speak(text) {
    if (!voiceEnabled || !window.speechSynthesis) return;
    const voice = chosenVoice();
    if (!voice) {
      updateVoiceControls();
      return;
    }
    const speech = new SpeechSynthesisUtterance(text);
    speech.lang = voice.lang;
    speech.voice = voice;
    speech.onerror = event => {
      if (!["canceled", "interrupted"].includes(event.error))
        show("Không phát được giọng đọc. Chọn giọng khác trong Cài đặt Quán hoặc tắt rồi bật lại.", true);
    };
    window.speechSynthesis.speak(speech);
  }
  function switchControl(parent, label, checked, change, key) {
    const wrap = node("label", "", "form-check form-switch form-check-custom form-check-solid");
    const input = node("input", "", "form-check-input");
    input.type = "checkbox";
    input.checked = checked;
    input.dataset.switch = key;
    input.setAttribute("role", "switch");
    input.setAttribute("aria-label", label);
    input.addEventListener("change", change);
    wrap.append(input, node("span", label, "form-check-label"));
    parent.append(wrap);
    return input;
  }
  function orderControls(parent) {
    const controls = node("div", "", "d-flex flex-wrap gap-5 mb-4");
    receiveToggle = switchControl(
      controls,
      "Tự nhận đơn",
      autoEnabled,
      () => {
        autoEnabled = receiveToggle.checked;
        autoSession++;
        saveVoiceSettings();
        autoReceive();
      },
      "receive"
    );
    voiceToggle = switchControl(
      controls,
      "Tự đọc đơn",
      voiceEnabled,
      () => {
        voiceEnabled = voiceToggle.checked;
        window.speechSynthesis?.cancel();
        saveVoiceSettings();
        updateVoiceControls();
        if (voiceEnabled) speak("Đã bật giọng đọc thông báo đơn mới.");
      },
      "voice"
    );
    voiceToggle.disabled = !window.speechSynthesis;
    parent.append(controls);
  }
  function voicePanel(parent) {
    const area = node("section", "", "border rounded p-4 mb-5");
    const label = node("label", "Giọng đọc thông báo đơn", "form-label d-block");
    voiceSelect = node("select", "", "form-select form-select-sm mt-2");
    voiceSelect.setAttribute("aria-label", "Chọn giọng đọc thông báo đơn");
    voiceSelect.addEventListener("change", () => {
      selectedVoice = voiceSelect.value;
      window.speechSynthesis?.cancel();
      saveVoiceSettings();
      updateVoiceControls();
      speak("Có một đơn mới. Đây là giọng đọc bạn đã chọn.");
    });
    label.append(voiceSelect);
    voiceNotice = node("p", "", "text-muted fs-7 mb-0");
    area.append(label, voiceNotice);
    parent.append(area);
    updateVoiceControls();
  }
  window.speechSynthesis?.addEventListener("voiceschanged", updateVoiceControls);
  async function autoReceive() {
    const session = autoSession;
    if (autoBusy || !activeAuto(session)) return;
    autoBusy = true;
    try {
      // Drain page one; accepted orders leave the new queue. A bounded batch keeps the UI responsive.
      const result = await request("/orders?status=new&page=1");
      for (const order of result.items.slice().reverse()) {
        if (!activeAuto(session)) break;
        let accepted = order;
        if (autoEnabled) {
          try {
            accepted = await request(`/orders/${order.id}/status`, {
              method: "POST",
              body: { from: "new", status: "confirmed" }
            });
          } catch (error) {
            if (error.status === 409 || error.statusCode === 409) continue;
            throw error;
          }
        }
        if (!activeAuto(session)) break;
        if (voiceEnabled && !announced.has(accepted.id) && chosenVoice()) {
          announced.add(accepted.id);
          speak(window.FoodOrderAnnouncement(accepted));
        }
      }
      if (activeAuto(session)) await orders(true);
    } catch (error) {
      if (activeAuto(session)) show(error.message, true);
    } finally {
      autoBusy = false;
    }
  }
  const autoTimer = setInterval(autoReceive, 5000);
  const visibilityChanged = () => {
    autoSession++;
    if (document.hidden) {
      if (voiceEnabled) window.speechSynthesis?.cancel();
    } else autoReceive();
  };
  document.addEventListener("visibilitychange", visibilityChanged);
  function dialog(title) {
    const d = node("dialog", "", "border-0 rounded shadow p-5");
    d.style.width = "min(650px, calc(100vw - 24px))";
    d.style.maxHeight = "90dvh";
    const header = node("div", "", "d-flex justify-content-between align-items-center mb-5");
    header.append(
      node("h3", title, "fs-4"),
      button("Đóng", () => d.close())
    );
    d.append(header);
    root.append(d);
    d.addEventListener("close", () => d.remove(), { once: true });
    d.showModal();
    return d;
  }
  async function upload(file) {
    if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024)
      throw new Error("Chọn ảnh JPEG, PNG hoặc WebP tối đa 10 MB.");
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = Math.min(1, 640 / image.width, 640 / image.height),
        canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      let data = canvas.toDataURL("image/jpeg", 0.78);
      if (data.length > 210000) data = canvas.toDataURL("image/jpeg", 0.5);
      if (data.length > 210000) throw new Error("Ảnh vẫn quá lớn. Vui lòng chọn ảnh nhỏ hơn.");
      return data;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function imageField(parent, label, current, onChange) {
    const wrap = node("div", "", "border rounded p-3 mb-4"),
      caption = node("p", label, "fw-semibold mb-2"),
      preview = node("img");
    preview.style.width = "100%";
    preview.style.maxHeight = "180px";
    preview.style.objectFit = "cover";
    preview.className = "rounded mb-3";
    preview.hidden = !current;
    if (current) preview.src = current;
    const input = node("input", "", "form-control form-control-sm");
    input.type = "file";
    input.accept = "image/jpeg,image/png,image/webp";
    input.setAttribute("aria-label", label);
    input.addEventListener("change", async () => {
      try {
        const data = await upload(input.files[0]);
        preview.src = data;
        preview.hidden = false;
        onChange(data);
      } catch (error) {
        show(error.message, true);
      }
    });
    wrap.append(
      caption,
      preview,
      input,
      button("Bỏ ảnh", () => {
        preview.hidden = true;
        preview.removeAttribute("src");
        input.value = "";
        onChange("");
      })
    );
    parent.append(wrap);
  }
  async function orders(background = false) {
    const current = ++generation;
    if (!background) content.textContent = "Đang tải đơn…";
    const result = await request(`/orders?status=${filter}&page=${page}`);
    if (!host.isConnected || tab !== "orders" || current !== generation) return;
    const signature = JSON.stringify(result);
    if (background && signature === orderSignature) return;
    orderSignature = signature;
    content.replaceChildren();
    orderControls(content);
    const tools = node("div", "", "d-flex flex-wrap align-items-center gap-3 mb-5"),
      select = node("select", "", "form-select form-select-sm w-auto");
    for (const [value, label] of [["all", "Tất cả"], ...Object.entries(statuses)]) {
      const option = node("option", label);
      option.value = value;
      select.append(option);
    }
    select.value = filter;
    select.setAttribute("aria-label", "Lọc trạng thái đơn");
    select.addEventListener("change", () => {
      filter = select.value;
      page = 1;
      orders().catch(error => show(error.message, true));
    });
    tools.append(
      select,
      button("Làm mới", orders),
      node("span", result.total + " đơn · Trang " + result.page + "/" + result.pages, "text-muted")
    );
    content.append(tools);
    if (!result.items.length) content.append(node("p", "Chưa có đơn trong nhóm này.", "text-muted"));
    for (const order of result.items) {
      const card = node("article", "", "border rounded p-4 mb-4"),
        heading = node("div", "", "d-flex justify-content-between flex-wrap gap-3 mb-3");
      heading.append(
        node("h3", order.code, "fs-5 mb-0"),
        node("span", statuses[order.status], "badge badge-light-primary")
      );
      card.append(
        heading,
        node("p", new Date(order.createdAt).toLocaleString("vi-VN"), "text-muted fs-7 mb-2"),
        node(
          "p",
          [
            order.customer.name,
            order.customer.phone,
            modes[order.customer.mode],
            order.customer.table ? "Bàn " + order.customer.table : ""
          ]
            .filter(Boolean)
            .join(" · "),
          "mb-2"
        )
      );
      if (order.customer.address) card.append(node("p", order.customer.address));
      for (const item of order.items) {
        card.append(node("p", `${item.quantity} × ${item.name} · ${money(item.total)}`, "fw-semibold mb-1"));
        if (item.quantity > 1 && item.selections.some(s => s.unit))
          card.append(node("p", "Topping cho mỗi phần món:", "text-muted fs-7 mb-1"));
        for (const s of item.selections)
          card.append(
            node(
              "p",
              s.unit
                ? `${s.name} × ${s.quantity ?? 1}/${s.unit} = ${money(s.price * (s.quantity ?? 1))}`
                : `${s.name} = ${money(s.price * (s.quantity ?? 1))}`,
              "text-muted fs-7 mb-1 selection-line"
            )
          );
        if (item.note) card.append(node("p", item.note, "text-danger fw-semibold fs-7 dish-note"));
      }
      if (order.coupon)
        card.append(node("p", "Giảm giá · " + order.coupon.code + ": − " + money(order.discount), "mb-2"));
      if (order.customer.note) card.append(node("p", "Ghi chú: " + order.customer.note, "alert alert-light"));
      card.append(
        node(
          "p",
          "Tổng: " + money(order.total) + (order.deliveryFee ? " (gồm phí giao " + money(order.deliveryFee) + ")" : ""),
          "fw-bold mt-3"
        )
      );
      const actions = node("div", "", "d-flex gap-3 flex-wrap");
      for (const next of order.nextStatuses || transitions[order.status] || [])
        actions.append(
          button(
            statuses[next],
            async () => {
              await request(`/orders/${order.id}/status`, {
                method: "POST",
                body: { from: order.status, status: next }
              });
              show("Đã cập nhật " + order.code);
              await orders();
            },
            next === "cancelled" ? "light-danger" : "primary"
          )
        );
      card.append(actions);
      content.append(card);
    }
    const pager = node("div", "", "d-flex gap-3");
    if (page > 1)
      pager.append(
        button("← Trang trước", () => {
          page--;
          return orders();
        })
      );
    if (page < result.pages)
      pager.append(
        button("Trang sau →", () => {
          page++;
          return orders();
        })
      );
    content.append(pager);
  }
  async function statistics() {
    const current = ++generation;
    content.textContent = "Đang tải thống kê…";
    const data = await request("/statistics?period=" + reportPeriod);
    if (!host.isConnected || tab !== "statistics" || current !== generation) return;
    content.replaceChildren();
    const tools = node("div", "", "d-flex flex-wrap gap-3 mb-4");
    for (const [value, label] of [
      ["1", "Hôm nay"],
      ["7", "7 ngày"],
      ["30", "30 ngày"]
    ]) {
      const b = button(
        label,
        async () => {
          reportPeriod = value;
          await statistics();
        },
        value === reportPeriod ? "primary" : "light-primary"
      );
      b.setAttribute("aria-pressed", String(value === reportPeriod));
      tools.append(b);
    }
    tools.append(button("Làm mới", statistics));
    content.append(tools);
    content.append(node("p", `${data.from} → ${data.to} · Giờ Việt Nam (UTC+7)`, "text-muted"));
    const cards = node("div", "", "row g-3 mb-5");
    for (const [label, value] of [
      ["Khách đặt (ước tính)", data.customers],
      ["Đơn đặt", data.orders],
      ["Đơn hủy", data.cancelled],
      ["Tiền đơn đã giao/hoàn tất", money(data.revenue)],
      ["Tiền món trước giảm", money(data.dishRevenue)],
      ["Giảm giá", money(data.discounts)],
      ["Phí giao hàng", money(data.deliveryFees)]
    ]) {
      const col = node("div", "", "col-12 col-sm-6 col-xl-4"),
        card = node("div", "", "border rounded p-4 h-100");
      card.dataset.stat = label;
      card.append(node("p", label, "text-muted mb-2"), node("strong", String(value), "fs-3"));
      col.append(card);
      cards.append(col);
    }
    content.append(
      cards,
      node(
        "p",
        "Khách đặt được ước tính theo số điện thoại hoặc trình duyệt. Tiền đơn tính khi đã giao/hoàn tất, gồm tiền món và phí giao, đã trừ giảm giá; chưa đối soát thanh toán.",
        "text-muted fs-7"
      ),
      node(
        "p",
        `${data.fulfilledOrders} đơn đã giao/hoàn tất trong kỳ · Giá trị đơn đặt chưa hủy: ${money(data.orderValue)}`,
        "text-muted"
      )
    );
    content.append(node("h3", "Món bán nhiều nhất", "fs-5 mt-5"));
    const wrapper = node("div", "", "table-responsive"),
      table = node("table", "", "table align-middle");
    const head = node("thead"),
      tr = node("tr");
    for (const label of ["Món", "Số phần", "Số đơn", "Tiền món trước giảm"]) tr.append(node("th", label));
    head.append(tr);
    table.append(head);
    const rows = node("tbody");
    data.topProducts.forEach(product => {
      const row = node("tr");
      row.append(
        node("td", product.name),
        node("td", String(product.quantity)),
        node("td", String(product.orders)),
        node("td", money(product.revenue))
      );
      rows.append(row);
    });
    table.append(rows);
    wrapper.append(table);
    content.append(wrapper);
    if (!data.topProducts.length) content.append(node("p", "Chưa có món đã bán trong kỳ.", "text-muted"));
    content.append(node("h3", "Doanh thu theo ngày", "fs-5 mt-5"));
    const max = Math.max(1, ...data.daily.map(day => day.revenue));
    for (const day of data.daily) {
      const row = node("div", "", "mb-3"),
        label = node("div", "", "d-flex justify-content-between flex-wrap gap-2 fs-7"),
        track = node("div", "", "progress h-6px mt-2"),
        bar = node("div", "", "progress-bar bg-primary");
      label.append(node("span", day.date + " · " + day.orders + " đơn"), node("strong", money(day.revenue)));
      bar.style.width = (100 * day.revenue) / max + "%";
      track.setAttribute("role", "img");
      track.setAttribute("aria-label", `${day.date}: ${money(day.revenue)}`);
      track.append(bar);
      row.append(label, track);
      content.append(row);
    }
    content.append(node("h3", "Góp ý món ăn", "fs-5 mt-5"));
    feedbackArea = node("section");
    content.append(feedbackArea);
    await feedback();
  }
  async function feedback(target = feedbackArea) {
    if (!target) return;
    const current = ++feedbackGeneration;
    target.textContent = "Đang tải góp ý…";
    const data = await request("/feedback?page=" + reviewPage);
    if (!host.isConnected || tab !== "statistics" || !target.isConnected || current !== feedbackGeneration) return;
    target.replaceChildren(
      button("Làm mới", feedback),
      node("p", `${data.total} góp ý · Trang ${data.page}/${data.pages}`, "text-muted mt-3")
    );
    for (const item of data.items) {
      const card = node("article", "", "border rounded p-4 mb-3");
      card.append(
        node("strong", item.productName),
        node("p", "★".repeat(item.rating) + " · " + item.rating + "/5", "text-warning my-2"),
        node("p", item.comment, "text-break mb-2")
      );
      card.append(
        node(
          "small",
          `${item.customerName} · ${item.code} · ${new Date(item.at).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`,
          "text-muted"
        )
      );
      if (canEdit) {
        const controls = node("div", "", "mt-3");
        const toggle = switchControl(
          controls,
          "Hiển thị trên trang chủ",
          item.visible === true,
          async () => {
            toggle.disabled = true;
            try {
              await request(`/feedback/${item.orderId}/${encodeURIComponent(item.productId)}/visibility`, {
                method: "POST",
                body: { visible: toggle.checked }
              });
              App.actionNotice(controls, "Đã cập nhật hiển thị góp ý.");
            } catch (error) {
              toggle.checked = !toggle.checked;
              App.actionNotice(controls, error.message, true);
            } finally {
              toggle.disabled = false;
            }
          },
          "feedback"
        );
        card.append(controls);
      }
      target.append(card);
    }
    if (!data.items.length) target.append(node("p", "Chưa có góp ý cho món ăn.", "text-muted"));
    const pager = node("div", "", "d-flex gap-3");
    if (reviewPage > 1)
      pager.append(
        button("← Trang trước", async () => {
          reviewPage--;
          await feedback();
        })
      );
    if (reviewPage < data.pages)
      pager.append(
        button("Trang sau →", async () => {
          reviewPage++;
          await feedback();
        })
      );
    target.append(pager);
  }
  function optionGroups(parent, product) {
    const area = node("div");
    parent.append(area);
    function render() {
      area.replaceChildren();
      product.groups.forEach((group, index) => {
        const section = node("div", "", "border rounded p-3 mb-3"),
          head = node("div", "", "d-flex justify-content-between");
        head.append(
          node("strong", "Nhóm lựa chọn " + (index + 1)),
          button(
            "Xóa nhóm",
            () => {
              product.groups.splice(index, 1);
              render();
            },
            "light-danger"
          )
        );
        section.append(head);
        field(section, "Tên nhóm", group.name, "text", v => (group.name = v));
        const type = node("select", "", "form-select form-select-sm mb-3");
        for (const [value, label] of [
          ["topping", "Topping — thêm số lượng tùy ý"],
          ["size", "Size — chọn một lựa chọn"]
        ]) {
          const o = node("option", label);
          o.value = value;
          type.append(o);
        }
        type.value = group.kind || (group.quantityEnabled ? "topping" : "size");
        type.setAttribute("aria-label", "Loại nhóm");
        type.addEventListener("change", () => {
          group.kind = type.value;
          group.quantityEnabled = type.value === "topping";
          if (!group.quantityEnabled)
            group.options = group.options.map(option => {
              if (!option.toppingId) return option;
              const t = draft.toppings.find(t => t.id === option.toppingId);
              return { id: option.id, name: t.name, price: t.price, unit: "" };
            });
          render();
        });
        section.append(node("label", "Loại nhóm", "form-label"), type);
        const topping = type.value === "topping";
        section.append(
          node(
            "p",
            topping
              ? "Topping không bắt buộc. Giá là giá một đơn vị; khách có thể thêm số lượng trên mỗi phần món."
              : "Khách chọn đúng một size cho mỗi phần món.",
            "text-muted fs-7"
          )
        );
        group.options.forEach((option, i) => {
          const row = node("div", "", "d-flex gap-2 align-items-end flex-wrap");
          if (option.toppingId) {
            const t = draft.toppings.find(t => t.id === option.toppingId);
            row.append(
              node(
                "span",
                t ? `${t.name} · ${money(t.price)}/${t.unit} · Dùng chung` : "Topping đã bị xóa",
                "fw-semibold flex-grow-1"
              )
            );
            row.append(
              button(
                "Bỏ khỏi món",
                () => {
                  group.options.splice(i, 1);
                  render();
                },
                "light-danger"
              )
            );
            section.append(row);
            return;
          }
          field(row, "Lựa chọn", option.name, "text", v => (option.name = v));
          field(row, "Giá thêm (₫)", option.price, "number", v => (option.price = v));
          if (topping) {
            const unit = field(row, "Đơn vị (con, cái, viên…)", option.unit || "phần", "text", v => (option.unit = v));
            unit.maxLength = 30;
            unit.required = true;
          }
          if (topping)
            row.append(
              button("Lưu vào kho topping", () => {
                if (
                  !option.name?.trim() ||
                  !option.unit?.trim() ||
                  !Number.isSafeInteger(option.price) ||
                  option.price < 0 ||
                  option.price > 10000000
                ) {
                  App.actionNotice(row, "Điền tên, giá và đơn vị hợp lệ trước khi lưu vào kho.", true);
                  return;
                }
                draft.toppings ||= [];
                let t = draft.toppings.find(
                  t => t.name === option.name.trim() && t.price === option.price && t.unit === option.unit.trim()
                );
                if (!t) {
                  t = { id: id(), name: option.name.trim(), price: option.price, unit: option.unit.trim() };
                  draft.toppings.push(t);
                }
                if (group.options.some((o, index) => index !== i && o.toppingId === t.id)) {
                  App.actionNotice(row, "Nhóm đã dùng topping này. Bỏ lựa chọn trùng trước khi chuyển vào kho.", true);
                  return;
                }
                group.options[i] = { id: option.id, toppingId: t.id };
                render();
              })
            );
          row.append(
            button(
              "×",
              () => {
                group.options.splice(i, 1);
                render();
              },
              "light-danger"
            )
          );
          section.append(row);
        });
        if (topping) {
          const picker = node("select", "", "form-select form-select-sm mb-2"),
            empty = node("option", "Chọn topping từ kho…");
          empty.value = "";
          picker.append(empty);
          picker.setAttribute("aria-label", "Chọn topping dùng chung nhóm " + (index + 1));
          for (const t of draft.toppings || []) {
            if (group.options.some(o => o.toppingId === t.id)) continue;
            const choice = node("option", `${t.name} · ${money(t.price)}/${t.unit}`);
            choice.value = t.id;
            picker.append(choice);
          }
          section.append(
            picker,
            button("Thêm topping từ kho", () => {
              if (!picker.value) {
                App.actionNotice(picker, "Chọn topping trong kho trước.", true);
                return;
              }
              if (group.options.length >= 12) {
                App.actionNotice(picker, "Mỗi nhóm tối đa 12 lựa chọn.", true);
                return;
              }
              group.options.push({ id: id(), toppingId: picker.value });
              render();
            })
          );
        }
        section.append(
          button("Thêm lựa chọn", () => {
            group.options.push({ id: id(), name: "Lựa chọn mới", price: 0, unit: "phần" });
            render();
          })
        );
        area.append(section);
      });
      area.append(
        button("+ Thêm nhóm size/topping", () => {
          product.groups.push({
            id: id(),
            name: "Topping",
            kind: "topping",
            quantityEnabled: true,
            options: draft.toppings?.length ? [] : [{ id: id(), name: "Lựa chọn mới", price: 0, unit: "phần" }]
          });
          render();
        })
      );
    }
    render();
  }
  function productEditor(existing = null) {
    if (!draft.categories.length) return show("Thêm danh mục trước khi thêm món.", true);
    const p = existing
        ? structuredClone(existing)
        : {
            id: id(),
            name: "",
            categoryId: draft.categories[0].id,
            description: "",
            price: 0,
            image: "",
            available: true,
            featured: false,
            groups: []
          },
      d = dialog(existing ? "Sửa món" : "Thêm món"),
      form = node("form");
    field(form, "Tên món *", p.name, "text", v => (p.name = v)).required = true;
    field(form, "Mô tả", p.description, "textarea", v => (p.description = v));
    const category = node("select", "", "form-select form-select-sm mb-4");
    for (const c of draft.categories) {
      const o = node("option", c.name);
      o.value = c.id;
      category.append(o);
    }
    category.value = p.categoryId;
    category.setAttribute("aria-label", "Danh mục món");
    category.addEventListener("change", () => (p.categoryId = category.value));
    form.append(node("label", "Danh mục", "form-label"), category);
    field(form, "Giá (₫) *", p.price, "number", v => (p.price = v)).min = 0;
    imageField(form, "Ảnh món (ảnh lớn ngoài menu)", p.image, v => (p.image = v));
    field(form, "Đang còn món", p.available, "checkbox", v => (p.available = v));
    field(form, "Món được yêu thích", p.featured, "checkbox", v => (p.featured = v));
    const owner = node("select", "", "form-select form-select-sm mb-4");
    const selectedOwner = p.notifyUserId || currentUserId;
    for (const user of recipients) {
      const o = node("option", user.name + (user.username ? " (@" + user.username + ")" : ""));
      o.value = user.id;
      owner.append(o);
    }
    if (!recipients.some(user => user.id === selectedOwner)) {
      const o = node("option", "Người nhận hiện tại không còn hoạt động — chọn lại để nhận đơn");
      o.value = selectedOwner;
      owner.append(o);
    }
    owner.value = selectedOwner;
    p.notifyUserId = selectedOwner;
    owner.setAttribute("aria-label", "Người nhận thông báo đơn");
    owner.addEventListener("change", () => (p.notifyUserId = owner.value));
    form.append(node("label", "Người nhận thông báo đơn (mặc định là người đăng món)", "form-label"), owner);
    optionGroups(form, p);
    const save = node("button", "Áp dụng vào bản nháp", "btn btn-sm btn-primary mt-4");
    save.type = "submit";
    form.append(save);
    form.addEventListener("submit", e => {
      e.preventDefault();
      if (existing) {
        const index = draft.products.findIndex(i => i.id === p.id);
        draft.products[index] = p;
      } else draft.products.push(p);
      d.close();
      renderEditor();
      show("Đã sửa bản nháp. Bấm Lưu menu để công bố.");
    });
    d.append(form);
  }
  function toppingLibrary() {
    draft.toppings ||= [];
    const section = node("details", "", "border rounded p-4 mb-5");
    section.open = true;
    section.append(
      node("summary", "Kho topping dùng chung", "fw-bold mb-4"),
      node(
        "p",
        "Tạo một lần, chọn lại trong nhóm topping của từng món. Sửa tên, giá hoặc đơn vị tại đây sẽ áp dụng cho mọi món đang dùng; đơn đã đặt giữ nguyên. Bấm Lưu menu để công bố.",
        "text-muted fs-7"
      )
    );
    for (const [index, t] of draft.toppings.entries()) {
      const row = node("div", "", "border rounded p-3 mb-3");
      row.dataset.toppingId = t.id;
      field(row, "Tên topping", t.name, "text", value => (t.name = value)).maxLength = 80;
      const price = field(row, "Giá topping (₫)", t.price, "number", value => (t.price = value));
      price.min = 0;
      price.max = 10000000;
      price.step = 1;
      field(row, "Đơn vị topping", t.unit, "text", value => (t.unit = value)).maxLength = 30;
      const used = draft.products.filter(p => p.groups.some(g => g.options.some(o => o.toppingId === t.id)));
      row.append(
        node(
          "p",
          used.length ? "Đang dùng: " + used.map(p => p.name).join(", ") : "Chưa gắn vào món",
          "text-muted fs-7"
        )
      );
      const remove = button(
        "Xóa topping",
        () => {
          draft.toppings.splice(index, 1);
          renderEditor();
        },
        "light-danger"
      );
      remove.disabled = used.length > 0;
      if (used.length) row.append(node("p", "Bỏ topping khỏi các món đang dùng trước khi xóa.", "text-muted fs-7"));
      row.append(remove);
      section.append(row);
    }
    section.append(
      button("+ Thêm topping dùng chung", () => {
        draft.toppings.push({ id: id(), name: "", price: 0, unit: "con" });
        renderEditor();
      })
    );
    content.append(section);
  }
  function couponEditor() {
    draft.coupons ||= [];
    const section = node("details", "", "border rounded p-4 mb-5");
    section.open = true;
    section.append(
      node("summary", "Mã giảm giá", "fw-bold mb-4"),
      node(
        "p",
        "Mỗi bill dùng một mã. Giảm trên tiền món cộng phí giao, làm tròn đến đồng; mức tối thiểu tính trước giảm. Bấm Lưu menu để công bố.",
        "text-muted fs-7"
      )
    );
    for (const [index, coupon] of draft.coupons.entries()) {
      const card = node("div", "", "border rounded p-3 mb-3");
      field(card, "Mã", coupon.code, "text", v => (coupon.code = v.toUpperCase())).maxLength = 40;
      const type = node("select", "", "form-select form-select-sm mb-3");
      type.setAttribute("aria-label", "Loại giảm giá " + (index + 1));
      for (const [value, label] of [
        ["percent", "Phần trăm tổng bill (%)"],
        ["fixed", "Số tiền mỗi bill (₫)"]
      ]) {
        const option = node("option", label);
        option.value = value;
        type.append(option);
      }
      type.value = coupon.type;
      type.addEventListener("change", () => {
        coupon.type = type.value;
        renderEditor();
      });
      card.append(type);
      const amount = field(
        card,
        coupon.type === "percent" ? "Giảm (%)" : "Giảm (₫)",
        coupon.value,
        "number",
        v => (coupon.value = v)
      );
      amount.min = 1;
      amount.max = coupon.type === "percent" ? 100 : 10000000;
      amount.step = 1;
      field(card, "Bill tối thiểu (₫)", coupon.minimum, "number", v => (coupon.minimum = v)).min = 0;
      field(card, "Bật mã", coupon.enabled, "checkbox", v => (coupon.enabled = v));
      card.append(
        button(
          "Xóa mã",
          () => {
            draft.coupons.splice(index, 1);
            renderEditor();
          },
          "light-danger"
        )
      );
      section.append(card);
    }
    section.append(
      button("+ Thêm mã giảm giá", () => {
        draft.coupons.push({ code: "", type: "percent", value: 10, minimum: 0, enabled: true });
        renderEditor();
      })
    );
    content.append(section);
  }
  function tableQr(target) {
    target.replaceChildren(
      node("h3", "QR bàn", "fs-5"),
      node(
        "p",
        "Nhập tên bàn, tạo QR rồi tải ảnh hoặc in để dán tại bàn. Khách quét QR sẽ được điền sẵn bàn khi đặt món.",
        "text-muted"
      )
    );
    const form = node("form"),
      table = field(form, "Tên bàn", "B1"),
      submit = node("button", "Tạo QR", "btn btn-sm btn-primary"),
      result = node("div", "", "mt-5");
    table.maxLength = 40;
    table.required = true;
    table.setAttribute("aria-label", "Tên bàn");
    submit.type = "submit";
    form.append(submit);
    target.append(form, result);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        const qr = await request("/table-qr?table=" + encodeURIComponent(table.value));
        if (tab !== "menu" || !host.isConnected || !target.isConnected) return;
        const img = node("img");
        img.src = qr.image;
        img.alt = "QR bàn " + qr.table;
        img.style.width = "min(280px, 100%)";
        const url = node("a", qr.url, "d-block text-break mb-3");
        url.href = qr.url;
        url.target = "_blank";
        url.rel = "noopener";
        const download = node("a", "Tải PNG", "btn btn-sm btn-light-primary");
        download.href = qr.image;
        download.download = "QR-ban-" + qr.table + ".png";
        const print = button("In QR bàn", () => {
          const frame = node("iframe");
          frame.title = "In QR bàn";
          frame.style.position = "fixed";
          frame.style.width = "0";
          frame.style.height = "0";
          frame.style.border = "0";
          document.body.append(frame);
          const doc = frame.contentDocument;
          doc.title = "QR bàn " + qr.table;
          const style = doc.createElement("style");
          style.textContent =
            "body{text-align:center;font-family:Arial,sans-serif;padding:20px}img{width:70mm;height:70mm}p{overflow-wrap:anywhere}@page{margin:15mm}";
          doc.head.append(style);
          const h = doc.createElement("h1");
          h.textContent = "Bàn " + qr.table;
          const photo = doc.createElement("img");
          photo.src = qr.image;
          photo.alt = img.alt;
          const caption = doc.createElement("p");
          caption.textContent = "Quét mã để xem menu và đặt món";
          const link = doc.createElement("p");
          link.textContent = qr.url;
          doc.body.append(h, photo, caption, link);
          photo.onload = () => {
            frame.contentWindow.focus();
            frame.contentWindow.print();
          };
          frame.contentWindow.addEventListener("afterprint", () => frame.remove(), { once: true });
        });
        result.replaceChildren(node("h4", "Bàn " + qr.table, "fs-5"), img, url);
        const actions = node("div", "", "d-flex gap-3 flex-wrap");
        actions.append(download, print);
        result.append(actions);
      } catch (error) {
        show(error.message, true);
      } finally {
        submit.disabled = false;
      }
    });
  }
  function renderEditor() {
    if (!host.isConnected || tab !== "menu") return;
    content.replaceChildren();
    voicePanel(content);
    const qrSection = node("details", "", "border rounded p-4 mb-5");
    qrSection.append(node("summary", "QR bàn", "fw-semibold"));
    const qrContent = node("div", "", "mt-4");
    qrSection.append(qrContent);
    content.append(qrSection);
    tableQr(qrContent);
    if (!canEdit) {
      content.append(node("p", "Chỉ Admin được sửa menu. Moderator có thể xử lý đơn.", "alert alert-info"));
      return;
    }
    const tools = node("div", "", "d-flex flex-wrap gap-3 mb-5");
    tools.append(
      button(
        "Lưu menu",
        async () => {
          draft = await request("/menu", { method: "PUT", body: draft });
          renderEditor();
          show("Đã lưu menu công khai.");
        },
        "primary"
      ),
      button("Tải lại menu", async () => {
        draft = await request("/menu");
        renderEditor();
      })
    );
    content.append(
      tools,
      node(
        "p",
        "Giá mẫu và ảnh mẫu dùng để minh họa. Cập nhật menu thực tế, địa chỉ và giờ mở cửa trước khi bật nhận đơn.",
        "alert alert-light-warning"
      )
    );
    const info = node("details", "", "border rounded p-4 mb-5");
    info.open = true;
    info.append(node("summary", "Thông tin quán & nhận đơn", "fw-bold mb-4"));
    for (const [key, label, type] of [
      ["name", "Tên quán", "text"],
      ["tagline", "Giới thiệu ngắn", "text"],
      ["description", "Giới thiệu quán", "textarea"],
      ["phone", "Số điện thoại", "tel"],
      ["address", "Địa chỉ", "text"],
      ["hours", "Giờ mở cửa", "text"],
      ["accent", "Màu chủ đạo", "color"],
      ["deliveryFee", "Phí giao hàng (₫)", "number"],
      ["minimumOrder", "Giá trị đơn tối thiểu (₫)", "number"],
      ["acceptOrders", "Bật nhận đơn công khai", "checkbox"]
    ])
      field(info, label, draft.restaurant[key], type, v => (draft.restaurant[key] = v));
    imageField(info, "Ảnh giới thiệu quán", draft.restaurant.cover, v => (draft.restaurant.cover = v));
    for (const [value, label] of Object.entries(modes))
      field(info, label, draft.restaurant.modes.includes(value), "checkbox", checked => {
        draft.restaurant.modes = draft.restaurant.modes.filter(m => m !== value);
        if (checked) draft.restaurant.modes.push(value);
      });
    content.append(info);
    toppingLibrary();
    couponEditor();
    const cats = node("details", "", "border rounded p-4 mb-5");
    cats.open = true;
    cats.append(node("summary", "Danh mục", "fw-bold mb-4"));
    draft.categories.forEach((c, index) => {
      const row = node("div", "", "d-flex align-items-end gap-2");
      field(row, "Tên danh mục", c.name, "text", v => (c.name = v));
      row.append(
        button("↑", () => {
          if (index) {
            [draft.categories[index - 1], draft.categories[index]] = [
              draft.categories[index],
              draft.categories[index - 1]
            ];
            renderEditor();
          }
        }),
        button(
          "Xóa",
          () => {
            if (draft.products.some(p => p.categoryId === c.id))
              throw new Error("Chuyển hoặc xóa các món trong danh mục trước.");
            draft.categories.splice(index, 1);
            renderEditor();
          },
          "light-danger"
        )
      );
      cats.append(row);
    });
    cats.append(
      button("+ Thêm danh mục", () => {
        draft.categories.push({ id: id(), name: "Danh mục mới" });
        renderEditor();
      })
    );
    content.append(cats);
    const heading = node("div", "", "d-flex justify-content-between align-items-center mb-4");
    heading.append(
      node("h3", "Món ăn (" + draft.products.length + ")", "fs-5"),
      button("+ Thêm món", () => productEditor(), "primary")
    );
    content.append(heading);
    draft.products.forEach((p, index) => {
      const row = node("div", "", "border rounded p-3 mb-3 d-flex gap-3 align-items-center flex-wrap");
      if (p.image) {
        const img = node("img");
        img.src = p.image;
        img.alt = p.name;
        img.width = 80;
        img.height = 70;
        img.style.objectFit = "cover";
        img.className = "rounded";
        row.append(img);
      }
      const info = node("div", "", "flex-grow-1");
      info.append(
        node("strong", p.name),
        node("p", money(p.price) + " · " + (p.available ? "Còn món" : "Tạm hết"), "mb-0 text-muted fs-7")
      );
      row.append(
        info,
        button("Sửa", () => productEditor(p)),
        button("↑", () => {
          if (index) {
            [draft.products[index - 1], draft.products[index]] = [draft.products[index], draft.products[index - 1]];
            renderEditor();
          }
        }),
        button(
          "Xóa",
          () => {
            draft.products.splice(index, 1);
            renderEditor();
          },
          "light-danger"
        )
      );
      content.append(row);
    });
  }
  for (const b of host.querySelectorAll("[data-tab]"))
    b.addEventListener("click", async () => {
      try {
        autoSession++;
        if (voiceEnabled) window.speechSynthesis?.cancel();
        tab = b.dataset.tab;
        for (const item of host.querySelectorAll("[data-tab]"))
          item.className = "btn btn-sm btn-" + (item === b ? "primary" : "light-primary");
        if (tab === "orders") await orders();
        else if (tab === "statistics") await statistics();
        else {
          generation++;
          if (!draft) draft = await request("/menu");
          if (host.isConnected) renderEditor();
        }
      } catch (error) {
        show(error.message, true);
      }
    });
  const onNotification = event => {
    if (!host.isConnected) {
      window.removeEventListener("notification:new", onNotification);
      return;
    }
    if (event.detail?.data?.addon === "food-order") {
      if (tab === "orders") autoReceive();
      else show("Có đơn mới. Mở Đơn hàng để xử lý.");
    }
  };
  window.addEventListener("notification:new", onNotification);
  const observer = new MutationObserver(() => {
    if (!host.isConnected) {
      window.removeEventListener("notification:new", onNotification);
      clearInterval(autoTimer);
      window.speechSynthesis?.removeEventListener("voiceschanged", updateVoiceControls);
      document.removeEventListener("visibilitychange", visibilityChanged);
      if (voiceEnabled) window.speechSynthesis?.cancel();
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  try {
    const context = await request("/context");
    canEdit = context.canEditMenu;
    recipients = context.recipients;
    currentUserId = context.currentUserId;
    await orders();
  } catch (error) {
    show(error.message, true);
  }
};
