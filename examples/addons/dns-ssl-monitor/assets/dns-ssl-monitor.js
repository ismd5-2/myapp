/** Metronic UI for persistent DNS / SSL Monitor. */
(() => {
  function init(root) {
    if (!root || root.dataset.dnsSslMonitorReady) return;
    root.dataset.dnsSslMonitorReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const api = (root.dataset.apiBase || "/api/addons/internet-tools/dns-ssl-monitor") + "/monitors";
    const node = (tag, value = "", classes = "") => {
      const el = document.createElement(tag);
      el.className = classes;
      el.textContent = value;
      return el;
    };
    const request = async (path = "", options = {}) => (await App.request(api + path, options)).data;

    const heading = node("div", "", "mb-5");
    heading.append(
      node("h2", t("DNS / SSL Monitor", "DNS / SSL Monitor"), "mb-1"),
      node(
        "div",
        t(
          "Theo dõi A/AAAA/NS và chứng chỉ SSL; nhận thông báo khi DNS/chứng chỉ thay đổi hoặc kiểm tra bị lỗi.",
          "Monitor A/AAAA/NS and SSL certificates; get notified when DNS/certificates change or checks fail."
        ),
        "text-muted fs-7"
      )
    );

    const editor = node("section", "", "card border mb-5");
    const body = node("div", "", "card-body");
    const form = document.createElement("form");
    const fields = node("div", "", "row g-4");
    const nameWrap = node("div", "", "col-12 col-md-4");
    const domainWrap = node("div", "", "col-12 col-md-5");
    const intervalWrap = node("div", "", "col-12 col-md-3");
    const name = document.createElement("input");
    const domain = document.createElement("input");
    const interval = document.createElement("input");
    for (const input of [name, domain, interval]) input.className = "form-control form-control-sm";
    name.required = true;
    name.maxLength = 120;
    name.placeholder = t("Website chính", "Main website");
    domain.required = true;
    domain.maxLength = 253;
    domain.placeholder = "example.com";
    interval.type = "number";
    interval.required = true;
    interval.min = "5";
    interval.max = "1440";
    interval.value = "60";
    nameWrap.append(node("label", t("Tên monitor", "Monitor name"), "form-label fw-semibold"), name);
    domainWrap.append(node("label", t("Tên miền", "Domain"), "form-label fw-semibold"), domain);
    intervalWrap.append(node("label", t("Chu kỳ (phút)", "Interval (minutes)"), "form-label fw-semibold"), interval);
    fields.append(nameWrap, domainWrap, intervalWrap);
    const actions = node("div", "", "d-flex justify-content-end gap-2 mt-5");
    const cancel = node("button", t("Hủy sửa", "Cancel edit"), "btn btn-sm btn-light d-none");
    cancel.type = "button";
    const save = node("button", t("Thêm monitor", "Add monitor"), "btn btn-sm btn-primary");
    save.type = "submit";
    actions.append(cancel, save);
    form.append(fields, actions);
    body.append(form);
    editor.append(body);

    const list = node("div", "", "row g-4");
    mount.replaceChildren(heading, editor, list);

    let editing = null;
    function reset() {
      App.editors.close(editor);
      editing = null;
      name.value = "";
      domain.value = "";
      interval.value = "60";
      save.textContent = t("Thêm monitor", "Add monitor");
      cancel.classList.add("d-none");
    }
    cancel.addEventListener("click", reset);

    function edit(item) {
      editing = item.id;
      name.value = item.name;
      domain.value = item.domain;
      interval.value = String(item.intervalMinutes);
      save.textContent = t("Lưu thay đổi", "Save changes");
      cancel.classList.remove("d-none");
      App.editors.open(editor, { title: App.t("admin.edit"), onClose: reset });
      name.focus({ preventScroll: true });
    }

    function badge(item) {
      if (item.status === "ok") return node("span", "OK", "badge badge-light-success");
      if (item.status === "error") return node("span", "ERROR", "badge badge-light-danger");
      return node("span", t("Chưa kiểm tra", "Not checked"), "badge badge-light");
    }

    function keyValue(label, value) {
      const row = node("div", "", "d-flex justify-content-between gap-2 py-2 border-bottom");
      row.append(
        node("span", label, "text-muted fs-8"),
        node("span", String(value ?? "—"), "fw-semibold fs-8 text-break")
      );
      return row;
    }

    async function load() {
      const items = await request();
      list.replaceChildren();
      if (!items.length) {
        list.append(node("div", t("Chưa có monitor DNS/SSL.", "No DNS/SSL monitors yet."), "col-12 text-muted"));
        return;
      }

      for (const item of items) {
        const col = node("div", "", "col-12 col-xl-6");
        const card = node("article", "", "card border h-100");
        const cardBody = node("div", "", "card-body d-flex flex-column");
        const top = node("div", "", "d-flex justify-content-between gap-3 mb-3");
        const title = node("div");
        title.append(node("h3", item.name, "fs-5 mb-1"), node("div", item.domain, "text-primary fs-7"));
        top.append(title, badge(item));

        const details = node("div", "", "row g-3 mb-4");
        const dnsBox = node("div", "", "col-12 col-md-6");
        const dnsCard = node("div", "", "border rounded p-3 h-100");
        dnsCard.append(
          node("div", "DNS", "fw-bold mb-2"),
          keyValue("A", (item.dns?.a || []).join(", ") || "—"),
          keyValue("AAAA", (item.dns?.aaaa || []).join(", ") || "—"),
          keyValue("NS", (item.dns?.ns || []).join(", ") || "—")
        );
        dnsBox.append(dnsCard);

        const sslBox = node("div", "", "col-12 col-md-6");
        const sslCard = node("div", "", "border rounded p-3 h-100");
        sslCard.append(
          node("div", "SSL", "fw-bold mb-2"),
          keyValue(t("Hợp lệ", "Authorized"), item.ssl?.authorized ? t("Có", "Yes") : t("Không", "No")),
          keyValue(t("Hết hạn", "Valid to"), item.ssl?.validTo || "—"),
          keyValue(t("Ngày còn lại", "Days remaining"), item.ssl?.daysRemaining ?? "—"),
          keyValue(t("Nhà phát hành", "Issuer"), item.ssl?.issuer || "—")
        );
        sslBox.append(sslCard);
        details.append(dnsBox, sslBox);

        const meta = node("div", "", "text-muted fs-8 mb-4");
        meta.textContent =
          (item.lastRunAt ? t("Kiểm tra: ", "Checked: ") + new Date(item.lastRunAt).toLocaleString() : "") +
          (item.nextRunAt ? " · " + t("Tiếp theo: ", "Next: ") + new Date(item.nextRunAt).toLocaleString() : "");
        const message = node("div", item.lastMessage || "—", "text-muted fs-8 mb-4 text-break");

        let menu;
        const run = async (task, messageText) => {
          try {
            await task();
            await load();
            if (messageText) App.toast(messageText);
          } catch (error) {
            App.toast(error.message, true);
          }
        };
        menu = App.actionMenu(
          [
            {
              label: t("Kiểm tra ngay", "Check now"),
              action: () =>
                run(
                  () => request("/" + encodeURIComponent(item.id) + "/run", { method: "POST", body: {} }),
                  t("Đã kiểm tra DNS/SSL.", "DNS/SSL checked.")
                )
            },
            { label: t("Sửa", "Edit"), action: () => edit(item) },
            {
              label: item.enabled ? t("Tạm dừng", "Pause") : t("Bật lại", "Resume"),
              action: () =>
                run(
                  () =>
                    request("/" + encodeURIComponent(item.id), {
                      method: "PATCH",
                      body: { enabled: !item.enabled }
                    }),
                  item.enabled ? t("Đã tạm dừng.", "Paused.") : t("Đã bật lại.", "Resumed.")
                )
            },
            { divider: true },
            {
              label: t("Xóa", "Delete"),
              danger: true,
              action: async () => {
                if (!(await App.confirm(t("Xóa monitor này?", "Delete this monitor?")))) return;
                await run(
                  () => request("/" + encodeURIComponent(item.id), { method: "DELETE" }),
                  t("Đã xóa monitor.", "Monitor deleted.")
                );
              }
            }
          ],
          { label: t("Thao tác", "Actions") }
        );

        if (item.history?.length) {
          const history = document.createElement("details");
          history.className = "mt-4";
          history.append(node("summary", t("Lịch sử gần đây", "Recent history"), "fw-semibold fs-7 cursor-pointer"));
          const rows = node("div", "", "mt-3 d-flex flex-column gap-2");
          for (const event of [...item.history].reverse().slice(0, 10)) {
            const row = node("div", "", "border-bottom pb-2 fs-8");
            row.append(
              node("div", new Date(event.at).toLocaleString() + " · " + event.type.toUpperCase(), "fw-semibold"),
              node("div", event.message, "text-muted text-break")
            );
            rows.append(row);
          }
          history.append(rows);
          cardBody.append(top, details, meta, message, menu, history);
        } else cardBody.append(top, details, meta, message, menu);

        card.append(cardBody);
        col.append(card);
        list.append(col);
      }
    }

    form.addEventListener("submit", async event => {
      event.preventDefault();
      save.disabled = true;
      try {
        const payload = {
          name: name.value.trim(),
          domain: domain.value.trim(),
          intervalMinutes: Number(interval.value)
        };
        if (editing) await request("/" + encodeURIComponent(editing), { method: "PATCH", body: payload });
        else await request("", { method: "POST", body: payload });
        App.toast(editing ? t("Đã lưu thay đổi.", "Changes saved.") : t("Đã thêm monitor.", "Monitor added."));
        reset();
        await load();
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        save.disabled = false;
      }
    });

    load().catch(error => App.toast(error.message, true));
  }

  window.DnsSslMonitor = { init };
})();
