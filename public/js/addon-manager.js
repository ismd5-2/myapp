/** Admin addon manager. Each mount owns its DOM; no polling or global listeners survive tab changes. */
(() => {
  window.renderAddonManager = async (panel, vi) => {
    const host = document.createElement("div");
    panel.replaceChildren(host);
    const text = (vn, en) => (vi ? vn : en);
    const node = (tag, content = "", classes = "") => {
      const element = document.createElement(tag);
      element.textContent = content;
      element.className = classes;
      return element;
    };
    const request = async (url, body) =>
      (await App.request("/api/admin/addons" + url, body === undefined ? {} : { method: "POST", body })).data;
    const notice = node("div", "", "alert d-none");
    notice.setAttribute("role", "status");
    const show = (message, error = false, anchor = null) => {
      if (anchor) return App.actionNotice(anchor, message, error);
      notice.textContent = message;
      notice.className = "alert " + (error ? "alert-danger" : "alert-success");
      return notice;
    };
    const button = (label, action, style = "light-primary") => {
      const btn = node("button", label, "btn btn-sm btn-" + style);
      btn.type = "button";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await action();
        } catch (error) {
          show(error.message, true, btn);
        } finally {
          btn.disabled = false;
        }
      });
      return btn;
    };
    host.append(node("h2", text("Quản lý addon", "Addon manager"), "mb-4"), notice);
    host.append(
      node(
        "p",
        text(
          "Chỉ cài mã từ nguồn bạn tin cậy. Addon có mã server và JavaScript giao diện; quyền khai báo không phải sandbox.",
          "Install trusted code only. Addons include server and browser JavaScript; declared permissions are not a sandbox."
        ),
        "text-gray-700"
      )
    );
    const links = node("div", "", "d-flex flex-wrap gap-2 mb-5");
    const examplesHost = node("div");
    const utilities = node("a", text("Mở danh sách tiện ích", "Open utilities"), "btn btn-sm btn-light-primary");
    utilities.href = "/addons";
    links.append(examplesHost, utilities);
    host.append(links);

    request("/examples")
      .then(items => {
        if (!host.isConnected) return;
        examplesHost.replaceChildren(
          App.actionMenu(
            (items || []).map(item => ({
              label: item.name + " · " + item.version,
              href: "/api/admin/addons/examples/" + encodeURIComponent(item.id) + ".zip",
              download: item.filename || true
            })),
            { label: text("Tải tiện ích mẫu", "Download examples") }
          )
        );
      })
      .catch(error => show(error.message, true, links));
    const installer = node("div", "", "border rounded p-5 mb-6");
    installer.append(node("h3", text("Cài mới / cập nhật từ ZIP", "Install / update ZIP"), "fs-5"));
    const file = node("input", "", "form-control form-control-sm mb-3");
    file.type = "file";
    file.accept = ".zip,application/zip";
    file.setAttribute("aria-label", text("Gói addon ZIP, tối đa 2 MiB", "Addon ZIP, up to 2 MiB"));
    const preview = node("div");
    installer.append(
      file,
      node(
        "p",
        text(
          "Tối đa 2 MiB. Gói mới được cài ở trạng thái tắt; cập nhật sẽ sao lưu trước.",
          "Up to 2 MiB. New addons start disabled; updates create a backup first."
        ),
        "text-muted fs-7"
      ),
      preview
    );
    host.append(installer);
    let generation = 0;
    let pendingNotice = null;
    file.addEventListener("change", async () => {
      const current = ++generation;
      preview.replaceChildren();
      const selected = file.files[0];
      if (!selected) return;
      try {
        if (selected.size > 2 * 1024 * 1024) throw new Error(text("Gói vượt quá 2 MiB.", "Package exceeds 2 MiB."));
        const archive = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.onerror = reject;
          reader.readAsDataURL(selected);
        });
        const info = await request("/inspect", { archive });
        if (current !== generation || !host.isConnected) return;
        preview.append(
          node("h4", `${info.manifest.name} · ${info.manifest.version}`, "fs-5"),
          node("p", info.manifest.description),
          node("p", text("Quyền yêu cầu: ", "Requested permissions: ") + (info.manifest.permissions.join(", ") || "—")),
          node("p", text("Phiên bản đang cài: ", "Installed version: ") + (info.installedVersion || "—")),
          node("div", "SHA-256: " + info.digest, "font-monospace fs-8 text-break mb-3")
        );
        const label = node("label", "", "form-check mb-4");
        const trust = node("input", "", "form-check-input");
        trust.type = "checkbox";
        label.append(
          trust,
          node(
            "span",
            text(
              "Tôi tin cậy tác giả và cho phép chạy mã trong gói này.",
              "I trust the author and approve running this package."
            ),
            "form-check-label"
          )
        );
        preview.append(label);
        const install = button(
          text("Cài đặt / cập nhật", "Install / update"),
          async () => {
            if (!trust.checked) return;
            await request("/install", { archive, digest: info.digest, trusted: true });
            generation++;
            file.value = "";
            preview.replaceChildren();
            show(
              text("Đã cài đặt. Bạn có thể bật addon bên dưới.", "Installed. You can enable the addon below."),
              false,
              install
            );
            await refresh();
          },
          "primary"
        );
        install.disabled = true;
        trust.addEventListener("change", () => {
          install.disabled = !trust.checked;
        });
        preview.append(install);
      } catch (error) {
        show(error.message || text("Không đọc được gói ZIP.", "Cannot read ZIP package."), true, installer);
      }
    });
    const list = node("div", "", "d-flex flex-column gap-5");
    host.append(list);
    async function refresh() {
      const items = await request("");
      if (!host.isConnected) return;
      list.replaceChildren();
      if (!items.length)
        list.append(
          node(
            "p",
            text(
              "Chưa có addon. Tải gói mẫu phía trên để bắt đầu.",
              "No addons installed. Download the example above to begin."
            ),
            "text-muted"
          )
        );
      for (const item of items) {
        const card = node("article", "", "border rounded p-5");
        const heading = node("div", "", "d-flex align-items-center flex-wrap gap-3 mb-3");
        heading.append(
          node("h3", `${item.manifest.name} · ${item.manifest.version}`, "fs-5 mb-0"),
          node(
            "span",
            item.enabled ? text("Đang bật", "Enabled") : text("Đang tắt", "Disabled"),
            "badge badge-light text-gray-800"
          )
        );
        card.append(
          heading,
          node("p", item.manifest.description),
          node("div", item._id + " · " + item.manifest.permissions.join(", "), "text-muted fs-7 mb-3")
        );
        if (item.lastError)
          card.append(
            node(
              "p",
              text(
                "Lần chạy gần nhất có lỗi. Xem Nhật ký hệ thống, lọc theo mã addon: ",
                "An execution failed. Check System logs for addon: "
              ) + item._id,
              "text-danger"
            )
          );
        const accessRow = node("div", "", "d-flex flex-wrap align-items-center gap-3 mb-4");
        const accessLabel = node("label", text("Quyền sử dụng", "Access"), "form-label mb-0");
        const accessSelect = node("select", "", "form-select form-select-sm w-auto");
        accessSelect.id = "addon-access-" + item._id;
        accessLabel.htmlFor = accessSelect.id;
        const rank = { user: 1, moderator: 2, admin: 3 };
        for (const [value, label] of [
          ["user", text("User và Moderator", "User and Moderator")],
          ["moderator", text("Chỉ Moderator", "Moderator only")],
          ["admin", text("Chỉ Admin", "Admin only")]
        ]) {
          const option = node("option", label);
          option.value = value;
          option.disabled = rank[value] < rank[item.manifest.access];
          accessSelect.append(option);
        }
        accessSelect.value = rank[item.access] > rank[item.manifest.access] ? item.access : item.manifest.access;
        const saveAccess = button(text("Lưu quyền", "Save access"), async () => {
          await request(`/${item._id}/access`, { access: accessSelect.value });
          pendingNotice = {
            id: item._id,
            text: text("Đã cập nhật quyền. Admin luôn được sử dụng.", "Access updated. Admin always retains access.")
          };
          await refresh();
        });
        accessRow.append(accessLabel, accessSelect, saveAccess);
        card.append(accessRow);
        if (item.manifest.native?.homepage) {
          const row = node("div", "", "border rounded p-3 mb-4");
          row.append(
            node(
              "p",
              text(
                "Trang chủ chung cho mọi người, kể cả khách chưa đăng nhập. Khi tắt addon, trang chủ gốc được khôi phục.",
                "Shared homepage for everyone, including guests. Disabling the addon restores the original home."
              )
            )
          );
          const toggle = button(
            item.homepage
              ? text("Bỏ làm trang chủ", "Restore original home")
              : text("Cho phép làm trang chủ", "Use as shared homepage"),
            async () => {
              await request(`/${item._id}/homepage`, { homepage: !item.homepage });
              await refresh();
            }
          );
          toggle.disabled = !item.enabled && !item.homepage;
          row.append(toggle);
          card.append(row);
        }
        const actionItems = [
          {
            label: item.enabled ? text("Tắt tiện ích", "Disable utility") : text("Bật tiện ích", "Enable utility"),
            action: async () => {
              await request(`/${item._id}/enabled`, { enabled: !item.enabled });
              pendingNotice = {
                id: item._id,
                text: item.enabled
                  ? text("Đã tắt tiện ích.", "Utility disabled.")
                  : text("Đã bật tiện ích.", "Utility enabled.")
              };
              await refresh();
            }
          }
        ];
        if (item.enabled)
          actionItems.push({
            label: text("Mở tiện ích", "Open utility"),
            href: "/addons/" + item._id
          });
        if (item.history.length)
          actionItems.push({
            label: text("Quay lại bản trước", "Roll back"),
            action: async () => {
              if (
                !confirm(
                  text(
                    "Quay lại mã và cấu hình phiên bản trước? Dữ liệu hiện tại được giữ nguyên.",
                    "Restore the previous code and settings? Current data will be kept."
                  )
                )
              )
                return;
              await request(`/${item._id}/rollback`, {});
              pendingNotice = { id: item._id, text: text("Đã quay lại bản trước.", "Rolled back.") };
              await refresh();
            }
          });
        if (item.lastBackup)
          actionItems.push({
            label: text("Tải bản sao lưu", "Download backup"),
            href: "/api/admin/addons/backups/" + encodeURIComponent(item.lastBackup),
            download: true
          });
        if (item.lastBackupArchive)
          actionItems.push({
            label: text("Tải gói code đã sao lưu", "Download recovery ZIP"),
            href: "/api/admin/addons/backups/" + encodeURIComponent(item.lastBackupArchive),
            download: true
          });
        const actions = App.actionMenu(actionItems, { label: text("Thao tác", "Actions") });
        card.append(actions);
        const appearance = node("details", "", "my-4");
        appearance.append(node("summary", text("Chỉnh giao diện hiển thị", "Edit presentation"), "cursor-pointer"));
        const appearanceForm = node("form", "", "mt-4");
        const appearanceInputs = {};
        for (const [key, label, max] of [
          ["name", text("Tên hiển thị (để trống dùng tên gốc)", "Display name (empty uses package name)"), 100],
          ["description", text("Mô tả hiển thị", "Display description"), 1000],
          ["html", text("Nội dung đầu trang (HTML)", "Page introduction (HTML)"), 65536]
        ]) {
          const control = node(key === "name" ? "input" : "textarea", "", "form-control form-control-sm mb-3");
          control.id = `addon-presentation-${item._id}-${key}`;
          control.maxLength = max;
          control.value = item.presentation?.[key] || "";
          if (key !== "name") control.rows = key === "html" ? 6 : 3;
          const caption = node("label", label, "form-label");
          caption.htmlFor = control.id;
          appearanceForm.append(caption, control);
          appearanceInputs[key] = control;
        }
        const saveAppearance = node("button", text("Lưu giao diện", "Save presentation"), "btn btn-sm btn-primary");
        saveAppearance.type = "submit";
        appearanceForm.append(saveAppearance);
        appearanceForm.append(
          button(text("Dùng giao diện gốc", "Use package defaults"), async () => {
            await request(`/${item._id}/presentation`, { presentation: { name: "", description: "", html: "" } });
            for (const control of Object.values(appearanceInputs)) control.value = "";
            show(text("Đã khôi phục giao diện gốc.", "Package presentation restored."), false, saveAppearance);
          })
        );
        appearanceForm.addEventListener("submit", async event => {
          event.preventDefault();
          saveAppearance.disabled = true;
          try {
            const presentation = Object.fromEntries(
              Object.entries(appearanceInputs).map(([key, control]) => [key, control.value])
            );
            await request(`/${item._id}/presentation`, { presentation });
            show(text("Đã lưu giao diện.", "Presentation saved."), false, saveAppearance);
          } catch (error) {
            show(error.message, true, saveAppearance);
          } finally {
            saveAppearance.disabled = false;
          }
        });
        appearance.append(appearanceForm);
        card.append(appearance);
        if (pendingNotice?.id === item._id) {
          show(pendingNotice.text, pendingNotice.error === true, actions);
          pendingNotice = null;
        }
        const form = node("form", "", "mb-4");
        const controls = new Map();
        for (const field of item.manifest.settings) {
          const wrapper = node("div", "", "mb-3"),
            label = node("label", field.label, "form-label");
          const control = node(
            "input",
            "",
            field.type === "boolean" ? "form-check-input ms-3" : "form-control form-control-sm"
          );
          control.type = field.type === "boolean" ? "checkbox" : field.type === "number" ? "number" : "text";
          control.id = `addon-${item._id}-${field.key}`;
          label.htmlFor = control.id;
          if (field.type === "boolean") control.checked = item.settings[field.key];
          else control.value = item.settings[field.key] ?? field.default;
          if (field.type === "string") control.maxLength = 2000;
          if (field.type === "number") {
            control.step = "any";
            control.required = true;
          }
          controls.set(field.key, control);
          wrapper.append(label, control);
          form.append(wrapper);
        }
        if (controls.size) {
          const save = node("button", text("Lưu cấu hình", "Save settings"), "btn btn-sm btn-primary");
          save.type = "submit";
          form.append(save);
          form.addEventListener("submit", async event => {
            event.preventDefault();
            save.disabled = true;
            try {
              const settings = Object.fromEntries(
                item.manifest.settings.map(field => {
                  const input = controls.get(field.key);
                  return [
                    field.key,
                    field.type === "boolean"
                      ? input.checked
                      : field.type === "number"
                        ? Number(input.value)
                        : input.value
                  ];
                })
              );
              await request(`/${item._id}/settings`, { settings });
              show(text("Đã lưu cấu hình.", "Settings saved."), false, save);
            } catch (error) {
              show(error.message, true, save);
            } finally {
              save.disabled = false;
            }
          });
          card.append(form);
        }
        const remove = node("details");
        remove.append(node("summary", text("Gỡ addon", "Uninstall addon"), "text-danger cursor-pointer"));
        const choice = node("label", "", "form-check my-4"),
          deleteData = node("input", "", "form-check-input");
        deleteData.type = "checkbox";
        choice.append(
          deleteData,
          node(
            "span",
            text("Xóa cả dữ liệu (mặc định giữ lại)", "Also delete data (kept by default)"),
            "form-check-label"
          )
        );
        remove.append(choice);
        if (item._id === "file-manager")
          remove.append(
            node(
              "p",
              text(
                "File nhị phân không nằm trong bản sao lưu addon. Hãy tạo bản sao lưu MongoDB ở mục Sao lưu trước khi xóa dữ liệu.",
                "Binary files are not included in addon snapshots. Create a MongoDB backup from Backups before deleting data."
              ),
              "text-gray-700"
            )
          );
        remove.append(
          button(
            text("Gỡ cài đặt", "Uninstall"),
            async () => {
              const confirmation = prompt(
                text(
                  "Tắt addon trước, sau đó nhập mã để gỡ: ",
                  "Disable first, then enter the addon ID to uninstall: "
                ) + item._id
              );
              if (confirmation !== item._id) return;
              const result = await request(`/${item._id}/uninstall`, { confirmation, deleteData: deleteData.checked });
              pendingNotice = {
                id: null,
                text: text("Đã gỡ addon. Bản sao lưu: ", "Uninstalled. Backup: ") + result.backup
              };
              await refresh();
              show(pendingNotice.text, false, list);
              pendingNotice = null;
            },
            "light-danger"
          )
        );
        card.append(remove);
        list.append(card);
      }
    }
    await refresh();
  };
})();
