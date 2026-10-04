/** Administration operations use one initial load and permission-scoped Socket.IO events. */
(() => {
  const node = (tag, text = "", cls = "") => {
    const n = document.createElement(tag);
    n.textContent = text;
    n.className = cls;
    return n;
  };
  window.ensureRecentAdminAuth = async () => {
    const status = (await App.request("/api/auth/reauth-status")).data;
    if (status.recent) return true;
    const vi = document.documentElement.lang !== "en";
    const result = await Swal.fire({
      title: vi ? "Xác thực lại" : "Confirm your identity",
      html: '<input id="admin-reauth-password" type="password" class="form-control mb-3" autocomplete="current-password" placeholder="Password"><input id="admin-reauth-code" class="form-control" autocomplete="one-time-code" placeholder="2FA / recovery code">',
      showCancelButton: true,
      confirmButtonText: vi ? "Xác thực" : "Confirm",
      cancelButtonText: vi ? "Hủy" : "Cancel",
      focusConfirm: false,
      preConfirm: async () => {
        try {
          await App.request("/api/auth/reauthenticate", {
            method: "POST",
            body: {
              currentPassword: document.getElementById("admin-reauth-password").value,
              code: document.getElementById("admin-reauth-code").value.trim()
            }
          });
          return true;
        } catch (error) {
          App.toast(error.message, true);
          return false;
        }
      }
    });
    return result.isConfirmed;
  };
  window.renderOffsiteSettings = async (panel, vi) => {
    const t = (a, b) => (vi ? a : b);
    const state = (await App.request("/api/admin/backups/offsite/settings")).data;
    const details = node("details", "", "border rounded p-4 mb-5");
    details.append(
      node("summary", t("Backup ngoài VPS (S3 / R2 / MinIO)", "Offsite backup (S3 / R2 / MinIO)"), "fw-bold")
    );
    const form = node("form", "", "mt-4"),
      controls = {};
    for (const [key, label, type] of [
      ["enabled", t("Tự gửi backup mới lên kho ngoài VPS", "Upload new backups automatically"), "checkbox"],
      ["endpoint", "Endpoint (HTTPS)", "url"],
      ["region", "Region", "text"],
      ["bucket", "Bucket", "text"],
      ["prefix", "Prefix", "text"],
      ["accessKey", "Access key", "password"],
      ["secretKey", "Secret key", "password"]
    ]) {
      const wrap = node("div", "", "mb-3"),
        input = node("input", "", type === "checkbox" ? "form-check-input" : "form-control");
      input.type = type;
      input.id = "offsite-" + key;
      input.autocomplete = type === "password" ? "new-password" : "off";
      if (type === "checkbox") input.checked = state[key];
      else input.value = state[key] || "";
      if (type === "password" && state.hasCredentials)
        input.placeholder = t("Đã cấu hình; để trống để giữ", "Configured; leave blank to keep");
      const labelNode = node("label", label, "form-label me-3");
      labelNode.htmlFor = input.id;
      wrap.append(labelNode, input);
      controls[key] = input;
      form.append(wrap);
    }
    form.append(
      node(
        "p",
        t(
          "Bản sao được mã hóa trước khi tải lên. Giữ khóa BACKUP_ENCRYPTION_KEY hoặc TOTP_ENCRYPTION_KEY khi chuyển VPS.",
          "Snapshots are encrypted before upload. Preserve BACKUP_ENCRYPTION_KEY or TOTP_ENCRYPTION_KEY when moving VPS."
        ),
        "text-muted fs-7"
      )
    );
    const submit = node("button", t("Lưu cấu hình", "Save settings"), "btn btn-sm btn-primary");
    submit.type = "submit";
    form.onsubmit = async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await App.request("/api/admin/backups/offsite/settings", {
          method: "PUT",
          body: Object.fromEntries(
            Object.entries(controls).map(([key, input]) => [
              key,
              input.type === "checkbox" ? input.checked : input.value
            ])
          )
        });
        App.toast(t("Đã lưu kho backup.", "Backup destination saved."));
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        submit.disabled = false;
      }
    };
    const list = node("div", "", "mt-4"),
      actions = App.actionMenu(
        [
          {
            label: t("Kiểm tra kết nối", "Test connection"),
            action: async () => {
              try {
                await App.request("/api/admin/backups/offsite/test", { method: "POST", body: {} });
                App.toast(t("Kết nối thành công.", "Connection successful."));
              } catch (error) {
                App.toast(error.message, true);
              }
            }
          },
          {
            label: t("Xem backup từ xa", "List remote backups"),
            action: async () => {
              try {
                const result = await App.request("/api/admin/backups/offsite/list");
                list.replaceChildren();
                for (const item of result.data) {
                  const row = node("div", "", "d-flex justify-content-between py-3 border-bottom gap-3");
                  row.append(node("span", item.id + " · " + new Date(item.at).toLocaleString()));
                  row.append(
                    App.actionMenu(
                      [
                        {
                          label: t("Tải về kho backup cục bộ", "Import into local backups"),
                          action: async () => {
                            if (
                              !(await App.confirm(t("Tải bản sao này về VPS?", "Download this snapshot to the VPS?")))
                            )
                              return;
                            try {
                              await App.request(
                                "/api/admin/backups/offsite/" + encodeURIComponent(item.id) + "/import",
                                { method: "POST", body: {} }
                              );
                              App.toast(
                                t(
                                  "Đã tải về. Mở lại Sao lưu để kiểm tra và phục hồi.",
                                  "Imported. Reload Backups to inspect and restore."
                                )
                              );
                            } catch (error) {
                              App.toast(error.message, true);
                            }
                          }
                        }
                      ],
                      { label: t("Thao tác", "Actions") }
                    )
                  );
                  list.append(row);
                }
              } catch (error) {
                App.toast(error.message, true);
              }
            }
          }
        ],
        { label: t("Thao tác kho backup", "Backup destination actions") }
      );
    form.append(submit, actions);
    details.append(form, list);
    panel.append(details);
  };
  window.renderEmailOutbox = async (panel, vi) => {
    const t = (a, b) => (vi ? a : b),
      host = node("div");
    panel.replaceChildren(host);
    host.append(
      node("h2", t("Hàng đợi email", "Email outbox"), "fs-2"),
      node(
        "p",
        t(
          "Theo dõi gửi mail, thử lại hoặc hủy thư đang chờ. Nội dung bảo mật được mã hóa trong hàng đợi.",
          "Track delivery, retry or cancel pending messages. Security content is encrypted in the queue."
        ),
        "text-muted"
      )
    );
    const list = node("div");
    host.append(list);
    let disposed = false,
      loading = false,
      again = false;
    const refresh = async () => {
      if (disposed || !host.isConnected) return;
      if (loading) {
        again = true;
        return;
      }
      loading = true;
      try {
        const result = await App.request("/api/admin/outbox");
        if (disposed) return;
        list.replaceChildren();
        for (const item of result.data) {
          const row = node("div", "", "d-flex justify-content-between gap-4 py-4 border-bottom");
          const text = node("div");
          text.append(
            node("div", item.to + " · " + item.subject, "fw-semibold"),
            node(
              "div",
              item.status + " · " + item.attempts + "/5" + (item.lastError ? " · " + item.lastError : ""),
              "text-muted fs-7"
            )
          );
          row.append(text);
          if (["pending", "failed"].includes(item.status))
            row.append(
              App.actionMenu(
                [
                  {
                    label: t("Gửi lại", "Retry"),
                    action: async () => {
                      try {
                        await App.request("/api/admin/outbox/" + item._id + "/retry", { method: "POST", body: {} });
                        App.toast(t("Đã đưa vào hàng đợi.", "Queued for delivery."));
                        refresh();
                      } catch (error) {
                        App.toast(error.message, true);
                      }
                    }
                  },
                  { divider: true },
                  {
                    label: t("Hủy", "Cancel"),
                    danger: true,
                    action: async () => {
                      if (!(await App.confirm(t("Hủy gửi thư này?", "Cancel this message?")))) return;
                      try {
                        await App.request("/api/admin/outbox/" + item._id + "/cancel", { method: "POST", body: {} });
                        App.toast(t("Đã hủy.", "Cancelled."));
                        refresh();
                      } catch (error) {
                        App.toast(error.message, true);
                      }
                    }
                  }
                ],
                { label: t("Thao tác", "Actions") }
              )
            );
          list.append(row);
        }
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        loading = false;
        if (again) {
          again = false;
          refresh();
        }
      }
    };
    App.socket?.on("email:outbox", refresh);
    App.socket?.on("connect", refresh);
    await refresh();
    return () => {
      disposed = true;
      App.socket?.off("email:outbox", refresh);
      App.socket?.off("connect", refresh);
    };
  };
  window.renderOperations = async (panel, vi) => {
    const t = (a, b) => (vi ? a : b),
      host = node("div");
    panel.replaceChildren(host);
    host.append(node("h2", t("Chẩn đoán và cảnh báo vận hành", "Diagnostics and operations alerts"), "fs-2"));
    const form = node("form", "", "border rounded p-5 mb-5"),
      state = (await App.request("/api/admin/system/monitor")).data,
      controls = {};
    for (const [key, label] of [
      ["enabled", t("Bật giám sát định kỳ", "Enable scheduled monitoring")],
      ["backupHours", t("Cảnh báo khi backup quá (giờ)", "Backup age threshold (hours)")],
      ["certificateDays", t("Cảnh báo HTTPS trước (ngày)", "Certificate threshold (days)")],
      ["diskPercent", t("Ngưỡng dung lượng ổ đĩa (%)", "Disk usage threshold (%)")],
      ["memoryPercent", t("Ngưỡng RAM (%)", "Memory usage threshold (%)")]
    ]) {
      const labelNode = node("label", label, "form-label d-block"),
        input = node("input", "", key === "enabled" ? "form-check-input mb-4" : "form-control mb-4");
      input.id = "operations-" + key;
      labelNode.htmlFor = input.id;
      input.type = key === "enabled" ? "checkbox" : "number";
      if (key === "enabled") input.checked = state.settings[key];
      else {
        input.value = state.settings[key];
        input.min = "1";
      }
      controls[key] = input;
      form.append(labelNode, input);
    }
    const submit = node("button", t("Lưu ngưỡng", "Save thresholds"), "btn btn-sm btn-primary");
    submit.type = "submit";
    form.append(submit);
    host.append(form);
    form.onsubmit = async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await App.request("/api/admin/system/monitor", {
          method: "PUT",
          body: Object.fromEntries(
            Object.entries(controls).map(([key, input]) => [
              key,
              key === "enabled" ? input.checked : Number(input.value)
            ])
          )
        });
        App.toast(t("Đã lưu giám sát.", "Monitoring saved."));
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        submit.disabled = false;
      }
    };
    host.append(
      node(
        "p",
        t(
          "Đặt email nhận cảnh báo trong Nhật ký hệ thống. Giám sát chạy mỗi 5 phút khi được bật.",
          "Set the alert recipient in System logs. Monitoring runs every 5 minutes when enabled."
        ),
        "text-muted"
      )
    );
    const result = node("div"),
      checks = node("div");
    const show = data => {
      result.replaceChildren();
      if (data)
        result.append(
          node(
            "p",
            new Date(data.checkedAt).toLocaleString() +
              " · " +
              (data.issues.join(", ") || t("Không có cảnh báo", "No alerts")),
            "fw-semibold"
          )
        );
    };
    show(state.latest);
    host.append(
      App.actionMenu(
        [
          {
            label: t("Kiểm tra vận hành ngay", "Check operations now"),
            action: async () => {
              try {
                show((await App.request("/api/admin/system/monitor/check", { method: "POST", body: {} })).data);
                App.toast(t("Đã kiểm tra.", "Check completed."));
              } catch (error) {
                App.toast(error.message, true);
              }
            }
          },
          {
            label: t("Kiểm tra cài đặt", "Run installation preflight"),
            action: async () => {
              try {
                const report = (await App.request("/api/admin/system/preflight")).data;
                checks.replaceChildren();
                for (const item of report.checks)
                  checks.append(node("p", item.status.toUpperCase() + " · " + item.name + " · " + item.detail));
                App.toast(t("Đã kiểm tra cấu hình.", "Configuration checked."));
              } catch (error) {
                App.toast(error.message, true);
              }
            }
          },
          {
            label: t("Tải báo cáo chẩn đoán", "Download diagnostics"),
            href: "/api/admin/system/diagnostics",
            download: true
          }
        ],
        { label: t("Công cụ vận hành", "Operations tools") }
      ),
      result,
      checks
    );
    App.socket?.on("operations:changed", show);
    return () => App.socket?.off("operations:changed", show);
  };
})();
