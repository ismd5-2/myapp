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
      ["retentionCount", t("Số bản offsite giữ lại", "Offsite retention count"), "number"],
      ["accessKey", "Access key", "password"],
      ["secretKey", "Secret key", "password"]
    ]) {
      const wrap = node("div", "", "mb-3"),
        input = node("input", "", type === "checkbox" ? "form-check-input" : "form-control");
      input.type = type;
      input.id = "offsite-" + key;
      input.autocomplete = type === "password" ? "new-password" : "off";
      if (type === "number") {
        input.min = "1";
        input.max = "365";
      }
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
                        },
                        {
                          label: t("Kiểm tra phục hồi trực tiếp", "Verify remote restore"),
                          action: async () => {
                            try {
                              await App.request(
                                "/api/admin/backups/offsite/" + encodeURIComponent(item.id) + "/verify",
                                { method: "POST", body: {} }
                              );
                              App.toast(
                                t(
                                  "Bản offsite giải mã và phục hồi cách ly thành công.",
                                  "The offsite backup decrypted and restored successfully in isolation."
                                )
                              );
                            } catch (error) {
                              App.toast(error.message, true);
                            }
                          }
                        },
                        { divider: true },
                        {
                          label: t("Xóa bản offsite", "Delete remote backup"),
                          danger: true,
                          action: async () => {
                            if (
                              !(await App.confirm(
                                t("Xóa vĩnh viễn bản offsite này?", "Delete this remote backup permanently?")
                              ))
                            )
                              return;
                            try {
                              await App.request("/api/admin/backups/offsite/" + encodeURIComponent(item.id), {
                                method: "DELETE"
                              });
                              row.remove();
                              App.toast(t("Đã xóa bản offsite.", "Remote backup deleted."));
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
          },
          {
            label: t("Dọn kho theo retention", "Prune remote retention"),
            action: async () => {
              try {
                const keep = Math.max(1, Math.min(365, Number(controls.retentionCount.value) || 30));
                const result = await App.request("/api/admin/backups/offsite/prune", {
                  method: "POST",
                  body: { keep }
                });
                App.toast(
                  t("Đã dọn kho ngoài VPS: ", "Remote retention pruned: ") + String(result.data?.removed?.length || 0)
                );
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
          "Theo dõi gửi mail, xem nội dung, gửi ngay, thử lại hoặc xóa thư khỏi hàng đợi. Nội dung đang chờ được mã hóa.",
          "Track delivery, inspect content, send now, retry or delete messages from the outbox. Pending content is encrypted."
        ),
        "text-muted"
      )
    );
    const feedback = node("div", "", "alert d-none mb-4"),
      list = node("div");
    host.append(feedback, list);
    const notify = (message, danger = false) => {
      feedback.textContent = message;
      feedback.className = "alert alert-" + (danger ? "danger" : "success") + " mb-4";
    };
    const statusText = status =>
      ({
        pending: t("Đang chờ", "Pending"),
        running: t("Đang gửi", "Sending"),
        sent: t("Đã gửi", "Sent"),
        failed: t("Lỗi", "Failed"),
        cancelled: t("Đã hủy", "Cancelled"),
        expired: t("Hết hạn", "Expired")
      })[status] || status;
    const showDetail = async id => {
      const detail = (await App.request("/api/admin/outbox/" + encodeURIComponent(id))).data;
      let modal = document.getElementById("email-outbox-detail-modal");
      if (!modal) {
        modal = node("div", "", "modal fade");
        modal.id = "email-outbox-detail-modal";
        modal.tabIndex = -1;
        modal.innerHTML =
          '<div class="modal-dialog modal-dialog-scrollable modal-xl"><div class="modal-content">' +
          '<div class="modal-header"><h2 class="modal-title"></h2><button type="button" class="btn btn-sm btn-icon btn-active-color-primary" data-bs-dismiss="modal" aria-label="Close"><i class="ki-duotone ki-cross fs-1"><span class="path1"></span><span class="path2"></span></i></button></div>' +
          '<div class="modal-body"></div></div></div>';
        document.body.append(modal);
      }
      const title = modal.querySelector(".modal-title"),
        body = modal.querySelector(".modal-body");
      title.textContent = detail.subject || t("Chi tiết email", "Email details");
      body.replaceChildren();
      const grid = node("div", "", "row g-4 mb-6");
      for (const [label, value] of [
        [t("Người nhận", "Recipient"), detail.to],
        [t("Trạng thái", "Status"), statusText(detail.status)],
        [t("Số lần thử", "Attempts"), String(detail.attempts || 0)],
        [t("Tạo lúc", "Created"), detail.createdAt ? new Date(detail.createdAt).toLocaleString() : ""],
        [t("Gửi lúc", "Sent"), detail.sentAt ? new Date(detail.sentAt).toLocaleString() : ""]
      ]) {
        const col = node("div", "", "col-md-6"),
          card = node("div", "", "border rounded p-3 h-100");
        card.append(node("div", label, "text-muted fs-7"), node("div", value || "—", "fw-semibold text-break"));
        col.append(card);
        grid.append(col);
      }
      body.append(grid);
      if (detail.lastError || detail.payloadError) {
        const alert = node(
          "div",
          detail.lastError || detail.payloadError,
          "alert alert-danger d-flex align-items-start text-break"
        );
        body.append(alert);
      }
      const message = detail.message || detail.delivery || {};
      if (message.text) {
        body.append(node("h4", t("Nội dung văn bản", "Text body"), "mt-4 mb-3"));
        body.append(node("pre", message.text, "bg-light rounded p-4 overflow-auto text-wrap"));
      }
      if (message.html) {
        body.append(node("h4", "HTML", "mt-5 mb-3"));
        body.append(node("pre", message.html, "bg-light rounded p-4 overflow-auto text-wrap"));
      }
      if (!message.text && !message.html)
        body.append(
          node(
            "div",
            t(
              "Nội dung email không còn trong hàng đợi. Email cũ đã gửi trước bản cập nhật có thể đã bị ẩn nội dung.",
              "The message body is no longer in the queue. Older emails sent before this update may have redacted content."
            ),
            "alert alert-light"
          )
        );
      if (detail.delivery) {
        const delivery = detail.delivery;
        body.append(node("h4", t("Kết quả SMTP", "SMTP result"), "mt-5 mb-3"));
        for (const [label, value] of [
          ["Message-ID", delivery.messageId],
          [t("Đã nhận", "Accepted"), (delivery.accepted || []).join(", ")],
          [t("Từ chối", "Rejected"), (delivery.rejected || []).join(", ")],
          [t("Phản hồi", "Response"), delivery.response]
        ])
          body.append(node("div", label + ": " + (value || "—"), "text-break mb-2"));
        if (delivery.error)
          body.append(
            node("pre", JSON.stringify(delivery.error, null, 2), "bg-light-danger rounded p-4 overflow-auto")
          );
      }
      bootstrap.Modal.getOrCreateInstance(modal).show();
    };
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
          const row = node(
              "div",
              "",
              "d-flex flex-column flex-md-row justify-content-between gap-4 py-4 border-bottom"
            ),
            text = node("div", "", "min-w-0 flex-grow-1"),
            meta = node("div", "", "d-flex flex-wrap align-items-center gap-2 mt-1");
          text.append(node("div", item.to + " · " + item.subject, "fw-semibold text-break"));
          meta.append(
            node(
              "span",
              statusText(item.status),
              "badge badge-light-" +
                (item.status === "sent"
                  ? "success"
                  : item.status === "failed"
                    ? "danger"
                    : item.status === "running"
                      ? "info"
                      : item.status === "pending"
                        ? "warning"
                        : "secondary")
            ),
            node("span", t("Lần thử", "Attempts") + ": " + item.attempts + "/5", "text-muted fs-7")
          );
          text.append(meta);
          if (item.lastError) text.append(node("div", item.lastError, "text-danger fs-7 mt-2 text-break"));
          row.append(text);
          const actions = [
            {
              label: t("Xem chi tiết email", "View email details"),
              action: async () => {
                try {
                  await showDetail(item._id);
                } catch (error) {
                  notify(error.message, true);
                }
              }
            }
          ];
          if (["pending", "failed"].includes(item.status)) {
            actions.push(
              {
                label: t("Gửi ngay", "Send now"),
                action: async () => {
                  try {
                    const result = (
                      await App.request("/api/admin/outbox/" + item._id + "/send-now", {
                        method: "POST",
                        body: {}
                      })
                    ).data;
                    const smtp = result.delivery?.response ? " · " + result.delivery.response : "";
                    notify(t("Đã gửi email thành công.", "Email sent successfully.") + smtp);
                    await refresh();
                    await showDetail(item._id);
                  } catch (error) {
                    notify(error.message, true);
                    await refresh();
                    try {
                      await showDetail(item._id);
                    } catch (_) {}
                  }
                }
              },
              {
                label: t("Đưa lại vào hàng đợi", "Queue for retry"),
                action: async () => {
                  try {
                    await App.request("/api/admin/outbox/" + item._id + "/retry", { method: "POST", body: {} });
                    notify(t("Đã đưa lại vào hàng đợi.", "Queued for delivery."));
                    refresh();
                  } catch (error) {
                    notify(error.message, true);
                  }
                }
              },
              {
                label: t("Hủy gửi", "Cancel delivery"),
                danger: true,
                action: async () => {
                  if (!(await App.confirm(t("Hủy gửi thư này?", "Cancel this message?")))) return;
                  try {
                    await App.request("/api/admin/outbox/" + item._id + "/cancel", { method: "POST", body: {} });
                    notify(t("Đã hủy gửi email.", "Email delivery cancelled."));
                    refresh();
                  } catch (error) {
                    notify(error.message, true);
                  }
                }
              }
            );
          }
          actions.push(
            { divider: true },
            {
              label: t("Xóa khỏi hàng đợi", "Delete from outbox"),
              danger: true,
              action: async () => {
                if (!(await App.confirm(t("Xóa email này khỏi hàng đợi?", "Delete this email from the outbox?"))))
                  return;
                try {
                  await App.request("/api/admin/outbox/" + item._id, { method: "DELETE" });
                  notify(t("Đã xóa khỏi hàng đợi.", "Removed from the outbox."));
                  refresh();
                } catch (error) {
                  notify(error.message, true);
                }
              }
            }
          );
          row.append(App.actionMenu(actions, { label: t("Thao tác", "Actions") }));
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
