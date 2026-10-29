/** Metronic UI for persistent Website Uptime Monitor. */
(() => {
  function init(root) {
    if (!root || root.dataset.uptimeReady) return;
    root.dataset.uptimeReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const api = (root.dataset.apiBase || "/api/addons/internet-tools/uptime-monitor") + "/monitors";
    const node = (tag, value = "", classes = "") => {
      const item = document.createElement(tag);
      item.className = classes;
      item.textContent = value;
      return item;
    };
    const request = async (path = "", options = {}) => (await App.request(api + path, options)).data;

    const header = node("div", "", "d-flex flex-wrap justify-content-between align-items-center gap-3 mb-5");
    const heading = node("div");
    heading.append(
      node("h2", t("Website Uptime Monitor", "Website Uptime Monitor"), "mb-1"),
      node(
        "div",
        t(
          "Theo dõi website định kỳ và thông báo khi trạng thái UP/DOWN thay đổi.",
          "Monitor websites periodically and notify when UP/DOWN state changes."
        ),
        "text-muted fs-7"
      )
    );
    header.append(heading);

    const editor = node("div", "", "card border mb-5");
    const editorBody = node("div", "", "card-body");
    const form = document.createElement("form");
    const fields = node("div", "", "row g-4");
    const nameGroup = node("div", "", "col-12 col-md-4");
    const targetGroup = node("div", "", "col-12 col-md-5");
    const intervalGroup = node("div", "", "col-12 col-md-3");
    const name = document.createElement("input");
    const target = document.createElement("input");
    const interval = document.createElement("input");
    for (const input of [name, target, interval]) input.className = "form-control form-control-sm";
    name.required = true;
    name.maxLength = 120;
    name.placeholder = t("Website chính", "Main website");
    target.type = "url";
    target.required = true;
    target.maxLength = 3000;
    target.placeholder = "https://example.com";
    interval.type = "number";
    interval.required = true;
    interval.min = "1";
    interval.max = "1440";
    interval.value = "5";
    nameGroup.append(node("label", t("Tên monitor", "Monitor name"), "form-label fw-semibold"), name);
    targetGroup.append(node("label", "URL", "form-label fw-semibold"), target);
    intervalGroup.append(node("label", t("Chu kỳ (phút)", "Interval (minutes)"), "form-label fw-semibold"), interval);
    fields.append(nameGroup, targetGroup, intervalGroup);

    const actions = node("div", "", "d-flex justify-content-end gap-2 mt-5");
    const cancel = node("button", t("Hủy sửa", "Cancel edit"), "btn btn-sm btn-light d-none");
    cancel.type = "button";
    const save = node("button", t("Thêm monitor", "Add monitor"), "btn btn-sm btn-primary");
    save.type = "submit";
    actions.append(cancel, save);
    form.append(fields, actions);
    editorBody.append(form);
    editor.append(editorBody);

    const list = node("div", "", "row g-4");
    mount.replaceChildren(header, editor, list);

    let editing = null;

    function reset() {
      App.editors.close(editor);
      editing = null;
      name.value = "";
      target.value = "";
      interval.value = "5";
      save.textContent = t("Thêm monitor", "Add monitor");
      cancel.classList.add("d-none");
      App.clearActionNotice(actions);
    }

    cancel.addEventListener("click", reset);

    function statusBadge(item) {
      const config =
        item.lastStatus === "up"
          ? [t("UP", "UP"), "badge-light-success"]
          : item.lastStatus === "down"
            ? [t("DOWN", "DOWN"), "badge-light-danger"]
            : [t("Chưa kiểm tra", "Not checked"), "badge-light"];
      return node("span", config[0], "badge " + config[1]);
    }

    function edit(item) {
      editing = item.id;
      name.value = item.name;
      target.value = item.target;
      interval.value = String(item.intervalMinutes);
      save.textContent = t("Lưu thay đổi", "Save changes");
      cancel.classList.remove("d-none");
      App.editors.open(editor, { title: App.t("admin.edit"), onClose: reset });
      name.focus({ preventScroll: true });
    }

    async function load() {
      const items = await request();
      list.replaceChildren();
      if (!items.length) {
        list.append(
          node("div", t("Chưa có website nào được theo dõi.", "No websites are being monitored."), "col-12 text-muted")
        );
        return;
      }

      for (const item of items) {
        const col = node("div", "", "col-12 col-xl-6");
        const card = node("article", "", "card border h-100");
        const body = node("div", "", "card-body d-flex flex-column");
        const top = node("div", "", "d-flex justify-content-between align-items-start gap-3 mb-3");
        const title = node("div");
        title.append(node("h3", item.name, "fs-5 mb-1"), node("div", item.target, "text-primary fs-7 text-break"));
        top.append(title, statusBadge(item));

        const meta = node("div", "", "row g-3 mb-4");
        for (const [label, value] of [
          [t("HTTP", "HTTP"), item.lastStatusCode || "—"],
          [t("Thời gian", "Duration"), item.lastDurationMs == null ? "—" : item.lastDurationMs + " ms"],
          [t("Lần kiểm tra", "Last check"), item.lastRunAt ? new Date(item.lastRunAt).toLocaleString() : "—"],
          [t("Lần tiếp theo", "Next check"), item.nextRunAt ? new Date(item.nextRunAt).toLocaleString() : "—"]
        ]) {
          const cell = node("div", "", "col-6");
          cell.append(node("div", label, "text-muted fs-8"), node("div", String(value), "fw-semibold fs-7"));
          meta.append(cell);
        }

        const message = node("div", item.lastMessage || "—", "text-muted fs-8 text-break mb-4");

        let menu;
        const runAction = async (task, success) => {
          App.clearActionNotice(menu);
          try {
            await task();
            await load();
            if (success) App.actionNotice(list, success);
          } catch (error) {
            App.actionNotice(menu?.isConnected ? menu : list, error.message, true);
          }
        };

        menu = App.actionMenu(
          [
            {
              label: t("Kiểm tra ngay", "Check now"),
              action: () =>
                runAction(
                  () => request("/" + encodeURIComponent(item.id) + "/run", { method: "POST", body: {} }),
                  t("Đã kiểm tra monitor.", "Monitor checked.")
                )
            },
            { label: t("Sửa", "Edit"), action: () => edit(item) },
            {
              label: item.enabled ? t("Tạm dừng", "Pause") : t("Bật lại", "Resume"),
              action: () =>
                runAction(
                  () =>
                    request("/" + encodeURIComponent(item.id), {
                      method: "PATCH",
                      body: { enabled: !item.enabled }
                    }),
                  item.enabled ? t("Đã tạm dừng monitor.", "Monitor paused.") : t("Đã bật monitor.", "Monitor resumed.")
                )
            },
            { divider: true },
            {
              label: t("Xóa", "Delete"),
              danger: true,
              action: async () => {
                if (!(await App.confirm(t("Xóa monitor này?", "Delete this monitor?")))) return;
                runAction(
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
          const summary = node("summary", t("Lịch sử gần đây", "Recent history"), "fw-semibold fs-7 cursor-pointer");
          history.append(summary);
          const rows = node("div", "", "mt-3 d-flex flex-column gap-2");
          for (const row of [...item.history].reverse().slice(0, 10)) {
            const entry = node("div", "", "d-flex flex-wrap justify-content-between gap-2 border-bottom pb-2 fs-8");
            entry.append(
              node("span", new Date(row.at).toLocaleString()),
              node(
                "span",
                row.status.toUpperCase() +
                  (row.statusCode ? " · HTTP " + row.statusCode : "") +
                  (row.durationMs == null ? "" : " · " + row.durationMs + " ms"),
                row.status === "up" ? "text-success fw-semibold" : "text-danger fw-semibold"
              )
            );
            rows.append(entry);
          }
          history.append(rows);
          body.append(top, meta, message, menu, history);
        } else body.append(top, meta, message, menu);

        card.append(body);
        col.append(card);
        list.append(col);
      }
    }

    form.addEventListener("submit", async event => {
      event.preventDefault();
      App.clearActionNotice(actions);
      save.disabled = true;
      try {
        const payload = {
          name: name.value.trim(),
          target: target.value.trim(),
          intervalMinutes: Number(interval.value)
        };
        if (editing) await request("/" + encodeURIComponent(editing), { method: "PATCH", body: payload });
        else await request("", { method: "POST", body: payload });
        App.actionNotice(
          actions,
          editing ? t("Đã lưu thay đổi.", "Changes saved.") : t("Đã thêm monitor.", "Monitor added.")
        );
        editing = null;
        name.value = "";
        target.value = "";
        interval.value = "5";
        save.textContent = t("Thêm monitor", "Add monitor");
        cancel.classList.add("d-none");
        await load();
      } catch (error) {
        App.actionNotice(actions, error.message, true);
      } finally {
        save.disabled = false;
      }
    });

    load().catch(error => App.actionNotice(actions, error.message, true));
  }

  window.UptimeMonitor = { init };
})();
