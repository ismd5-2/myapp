"use strict";
window.renderWebhooks = async (host, vi, has, isActive = () => true) => {
  const t = (vn, en) => (vi ? vn : en);
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (path = "", options) => (await App.request("/api/admin/core/webhooks" + path, options)).data;
  const writable = has("webhooks.write");
  let destroyed = false,
    page = 1,
    loading = false,
    pending = false,
    editing = null;
  let endpointSnapshot = null,
    deliverySnapshot = null;
  const state = await request();
  if (!host.isConnected || !isActive()) return () => {};
  host.append(
    node(
      "p",
      t(
        "Gửi sự kiện của hệ thống đến HTTP/HTTPS endpoint. Mỗi lần gửi được ký HMAC và có lịch sử riêng.",
        "Send system events to HTTP/HTTPS endpoints with HMAC signatures and delivery history."
      ),
      "text-muted"
    )
  );
  const createCard = node("div", "", "card border border-gray-200 mb-6");
  const form = node("form", "", "card-body");
  const grid = node("div", "", "row g-4");
  const controls = {};
  for (const [key, label, type, value] of [
    ["name", t("Tên endpoint", "Endpoint name"), "text", ""],
    ["url", "URL (HTTP/HTTPS)", "url", ""],
    ["events", t("Sự kiện, phân cách bằng dấu phẩy", "Events, comma separated"), "text", ""],
    ["timeoutSeconds", t("Timeout (1–30 giây)", "Timeout (1–30 seconds)"), "number", "10"],
    ["maxAttempts", t("Số lần thử tối đa (1–10)", "Maximum attempts (1–10)"), "number", "5"]
  ]) {
    const col = node("div", "", key === "events" ? "col-12" : "col-md-6");
    const control = node("input", "", "form-control");
    control.type = type;
    control.value = value;
    control.required = true;
    control.id = "webhook-" + key;
    control.maxLength = key === "url" ? 2048 : key === "events" ? 7000 : 100;
    if (type === "number") {
      control.min = 1;
      control.max = key === "timeoutSeconds" ? 30 : 10;
    }
    const labelNode = node("label", label, "form-label");
    labelNode.htmlFor = control.id;
    col.append(labelNode, control);
    grid.append(col);
    controls[key] = control;
  }
  const known = node("datalist");
  known.id = "webhook-known-events";
  state.events.forEach(event => {
    const option = node("option");
    option.value = event;
    known.append(option);
  });
  controls.events.setAttribute("list", known.id);
  const enabledLabel = node("label", "", "form-check form-check-custom form-check-solid mt-4");
  const enabled = node("input", "", "form-check-input me-3");
  enabled.type = "checkbox";
  enabled.checked = true;
  enabledLabel.append(enabled, node("span", t("Bật endpoint", "Enable endpoint"), "form-check-label"));
  const save = node("button", t("Tạo endpoint", "Create endpoint"), "btn btn-sm btn-primary");
  save.type = "submit";
  const cancel = node("button", t("Hủy sửa", "Cancel edit"), "btn btn-sm btn-light");
  cancel.type = "button";
  cancel.hidden = true;
  const actions = node("div", "", "d-flex gap-2 justify-content-end mt-5");
  actions.append(cancel, save);
  form.append(
    grid,
    known,
    node("div", t("Sự kiện hiện có: ", "Available events: ") + state.events.join(", "), "form-text text-break mt-3"),
    enabledLabel,
    actions
  );
  createCard.append(form);
  if (writable) host.append(createCard);
  function reset() {
    editing = null;
    form.reset();
    controls.timeoutSeconds.value = "10";
    controls.maxAttempts.value = "5";
    enabled.checked = true;
    cancel.hidden = true;
    save.textContent = t("Tạo endpoint", "Create endpoint");
  }
  cancel.addEventListener("click", reset);
  async function mutate(path, options, message) {
    try {
      const result = await request(path, options);
      App.toast(message);
      await refresh();
      return result;
    } catch (error) {
      App.toast(error.message, true);
      return null;
    }
  }
  async function secretNotice(secret) {
    await App.alert(
      t(
        "Lưu khóa ký này ngay. Hệ thống chỉ hiển thị một lần: ",
        "Save this signing secret now. It is shown only once: "
      ) + secret
    );
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    save.disabled = true;
    try {
      const body = {
        name: controls.name.value.trim(),
        url: controls.url.value.trim(),
        events: controls.events.value
          .split(",")
          .map(value => value.trim())
          .filter(Boolean),
        timeoutSeconds: Number(controls.timeoutSeconds.value),
        maxAttempts: Number(controls.maxAttempts.value),
        enabled: enabled.checked
      };
      const result = await request(editing ? "/" + editing : "", { method: editing ? "PATCH" : "POST", body });
      App.toast(t("Đã lưu endpoint.", "Endpoint saved."));
      reset();
      if (result.secret) await secretNotice(result.secret);
      await refresh();
    } catch (error) {
      App.toast(error.message, true);
    } finally {
      save.disabled = false;
    }
  });
  function shell(headers) {
    const wrap = node("div", "", "table-responsive mb-6"),
      table = node("table", "", "table table-row-dashed align-middle gy-4");
    const tr = node("tr", "", "fw-bold text-muted fs-7");
    headers.forEach(label => tr.append(node("th", label)));
    const head = node("thead");
    head.append(tr);
    const body = node("tbody");
    table.append(head, body);
    wrap.append(table);
    return { wrap, body };
  }
  const endpointTable = shell([
    t("Endpoint", "Endpoint"),
    t("Sự kiện", "Events"),
    t("Trạng thái", "Status"),
    t("Thao tác", "Actions")
  ]);
  host.append(node("h3", t("Endpoint đã đăng ký", "Registered endpoints"), "fw-bold fs-4"), endpointTable.wrap);
  const toolbar = node("div", "", "d-flex flex-wrap gap-3 align-items-center mb-4");
  const status = node("select", "", "form-select form-select-sm w-auto");
  for (const [value, label] of [
    ["", t("Tất cả trạng thái", "All statuses")],
    ["queued", t("Chờ gửi", "Queued")],
    ["running", t("Đang gửi", "Running")],
    ["retry", t("Chờ thử lại", "Retry")],
    ["delivered", t("Thành công", "Delivered")],
    ["failed", t("Thất bại", "Failed")],
    ["cancelled", t("Đã hủy", "Cancelled")]
  ]) {
    const option = node("option", label);
    option.value = value;
    status.append(option);
  }
  const endpointFilter = node("select", "", "form-select form-select-sm w-auto");
  const refreshButton = node("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light-primary");
  toolbar.append(endpointFilter, status, refreshButton);
  host.append(node("h3", t("Lịch sử gửi", "Delivery history"), "fw-bold fs-4"), toolbar);
  const deliveryTable = shell([
    t("Sự kiện / endpoint", "Event / endpoint"),
    t("Trạng thái", "Status"),
    "HTTP",
    t("Lần thử / thời gian", "Attempts / duration"),
    t("Thời điểm", "Time"),
    t("Thao tác", "Actions")
  ]);
  host.append(deliveryTable.wrap);
  const pagination = node("div", "", "d-flex justify-content-end gap-3 align-items-center");
  const prev = node("button", t("Trước", "Previous"), "btn btn-sm btn-light");
  const next = node("button", t("Sau", "Next"), "btn btn-sm btn-light");
  const pageLabel = node("span", "", "text-muted fs-7");
  pagination.append(prev, pageLabel, next);
  host.append(pagination);
  function endpointRow(item) {
    const row = node("tr"),
      identity = node("td");
    identity.append(node("div", item.name, "fw-bold"), node("div", item.url, "text-muted fs-7 text-break"));
    const badge = node(
      "span",
      item.enabled ? t("Bật", "Enabled") : t("Tắt", "Disabled"),
      "badge badge-light-" + (item.enabled ? "success" : "secondary")
    );
    const statusCell = node("td");
    statusCell.append(badge);
    row.append(identity, node("td", item.events.join(", "), "text-break fs-7"), statusCell);
    const actionCell = node("td");
    if (writable)
      actionCell.append(
        App.actionMenu(
          [
            {
              label: t("Sửa", "Edit"),
              action: () => {
                editing = item._id;
                Object.keys(controls).forEach(key => {
                  controls[key].value = key === "events" ? item.events.join(", ") : item[key];
                });
                enabled.checked = item.enabled;
                cancel.hidden = false;
                save.textContent = t("Lưu thay đổi", "Save changes");
                createCard.scrollIntoView({ behavior: "smooth" });
              }
            },
            {
              label: t("Gửi thử", "Test"),
              disabled: !item.enabled,
              action: () =>
                mutate("/" + item._id + "/test", { method: "POST" }, t("Đã xếp lịch gửi thử.", "Test queued."))
            },
            {
              label: item.enabled ? t("Tắt", "Disable") : t("Bật", "Enable"),
              action: () =>
                mutate(
                  "/" + item._id,
                  { method: "PATCH", body: { enabled: !item.enabled } },
                  t("Đã cập nhật.", "Updated.")
                )
            },
            {
              label: t("Đổi khóa ký", "Rotate signing secret"),
              action: async () => {
                if (
                  !(await App.confirm(
                    t(
                      "Đổi khóa ký? Cập nhật khóa ở bên nhận để tiếp tục xác minh.",
                      "Rotate signing secret? Update the receiver secret to continue verification."
                    )
                  ))
                )
                  return;
                const result = await mutate(
                  "/" + item._id + "/rotate",
                  { method: "POST" },
                  t("Đã đổi khóa ký.", "Signing secret rotated.")
                );
                if (result) await secretNotice(result.secret);
              }
            },
            { divider: true },
            {
              label: t("Xóa", "Delete"),
              danger: true,
              action: async () => {
                if (
                  await App.confirm(
                    t("Xóa endpoint? Lịch sử gửi vẫn được giữ.", "Delete endpoint? Delivery history is retained.")
                  )
                )
                  await mutate("/" + item._id, { method: "DELETE" }, t("Đã xóa endpoint.", "Endpoint deleted."));
              }
            }
          ],
          { label: t("Thao tác", "Actions") }
        )
      );
    row.append(actionCell);
    endpointTable.body.append(row);
  }
  function deliveryRow(item) {
    const row = node("tr"),
      identity = node("td");
    identity.append(node("div", item.event, "fw-bold"), node("small", item.endpointName, "text-muted"));
    const statusCell = node("td");
    statusCell.append(
      node(
        "span",
        item.status,
        "badge badge-light-" +
          ({ delivered: "success", failed: "danger", retry: "warning", running: "primary" }[item.status] || "secondary")
      )
    );
    row.append(
      identity,
      statusCell,
      node("td", String(item.statusCode || "—")),
      node("td", item.attempts + "/" + item.maxAttempts + " · " + item.durationMs + " ms"),
      node("td", new Date(item.createdAt).toLocaleString(vi ? "vi-VN" : "en-US"))
    );
    const actionCell = node("td");
    const detail = node("details"),
      summary = node("summary", t("Chi tiết", "Details"), "text-primary cursor-pointer fs-7");
    detail.append(summary);
    let fetched = false;
    detail.addEventListener("toggle", async () => {
      if (!detail.open || fetched) return;
      fetched = true;
      try {
        const value = await request("/deliveries/" + item._id);
        if (destroyed || !isActive()) return;
        const pre = node(
          "pre",
          JSON.stringify(
            {
              request: JSON.parse(value.body),
              url: value.url,
              deliveryId: value._id,
              lastError: value.lastError,
              history: value.history
            },
            null,
            2
          ),
          "bg-light rounded p-3 mt-2 fs-8"
        );
        pre.style.maxWidth = "500px";
        pre.style.maxHeight = "300px";
        pre.style.whiteSpace = "pre-wrap";
        detail.append(pre);
      } catch (error) {
        fetched = false;
        App.toast(error.message, true);
      }
    });
    actionCell.append(detail);
    if (
      writable &&
      ["failed", "cancelled"].includes(item.status) &&
      item.lastError !== "Webhook payload exceeds 8 KiB"
    ) {
      const retry = node("button", t("Gửi lại", "Replay"), "btn btn-sm btn-light-primary mt-2");
      retry.addEventListener("click", async () => {
        if (
          !(await App.confirm(
            t(
              "Gửi lại sự kiện? Bên nhận cần chống xử lý trùng.",
              "Replay event? The receiver should deduplicate processing."
            )
          ))
        )
          return;
        retry.disabled = true;
        await mutate(
          "/deliveries/" + item._id + "/retry",
          { method: "POST" },
          t("Đã xếp lịch gửi lại.", "Replay queued.")
        );
        retry.disabled = false;
      });
      actionCell.append(retry);
    }
    row.append(actionCell);
    deliveryTable.body.append(row);
  }
  async function refresh() {
    if (destroyed) return;
    if (loading) {
      pending = true;
      return;
    }
    loading = true;
    try {
      const filterValue = endpointFilter.value;
      const [endpoints, deliveries] = await Promise.all([
        request(),
        request(
          "/deliveries?page=" +
            page +
            "&status=" +
            encodeURIComponent(status.value) +
            "&endpoint=" +
            encodeURIComponent(filterValue)
        )
      ]);
      if (destroyed || !isActive()) return;
      const nextEndpoints = JSON.stringify(endpoints.items);
      if (nextEndpoints !== endpointSnapshot) {
        endpointSnapshot = nextEndpoints;
        endpointTable.body.replaceChildren();
        endpoints.items.forEach(endpointRow);
        endpointFilter.replaceChildren();
        const all = node("option", t("Tất cả endpoint", "All endpoints"));
        all.value = "";
        endpointFilter.append(all);
        endpoints.items.forEach(item => {
          const option = node("option", item.name);
          option.value = item._id;
          endpointFilter.append(option);
        });
        endpointFilter.value = filterValue;
      }
      const nextDeliveries = JSON.stringify(deliveries.items);
      if (nextDeliveries !== deliverySnapshot) {
        deliverySnapshot = nextDeliveries;
        deliveryTable.body.replaceChildren();
        deliveries.items.forEach(deliveryRow);
      }
      prev.disabled = page === 1;
      next.disabled = page * deliveries.limit >= deliveries.total;
      pageLabel.textContent = page + " · " + deliveries.total;
    } catch (error) {
      if (!destroyed) App.toast(error.message, true);
    } finally {
      loading = false;
      if (pending && !destroyed) {
        pending = false;
        refresh();
      }
    }
  }
  const change = () => {
    page = 1;
    refresh();
  };
  status.addEventListener("change", change);
  endpointFilter.addEventListener("change", change);
  refreshButton.addEventListener("click", () => refresh());
  prev.addEventListener("click", () => {
    page = Math.max(1, page - 1);
    refresh();
  });
  next.addEventListener("click", () => {
    page++;
    refresh();
  });
  const onChange = () => refresh();
  App.socket?.on("core:webhooks", onChange);
  App.socket?.on("connect", onChange);
  const cleanup = () => {
    destroyed = true;
    App.socket?.off("core:webhooks", onChange);
    App.socket?.off("connect", onChange);
  };
  try {
    await refresh();
  } catch (error) {
    cleanup();
    throw error;
  }
  if (!isActive()) cleanup();
  return cleanup;
};
