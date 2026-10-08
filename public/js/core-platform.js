"use strict";

window.renderCorePlatform = async (panel, vi) => {
  const t = (vn, en) => (vi ? vn : en);
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (url, options) => (await App.request(url, options)).data;
  const root = document.querySelector("[data-admin-root]");
  const allowed = JSON.parse(root?.dataset.adminGrants || "[]");
  const has = grant =>
    allowed.includes("*") ||
    allowed.includes(grant) ||
    (grant.endsWith(".read") && allowed.includes(grant.replace(/\.read$/, ".write")));
  const fmt = value => (value ? App.formatDateTime(value, vi ? "vi-VN" : "en-US") : "—");
  const bytes = value => {
    const size = Number(value) || 0;
    if (size < 1024) return size + " B";
    if (size < 1024 ** 2) return (size / 1024).toFixed(1) + " KB";
    if (size < 1024 ** 3) return (size / 1024 ** 2).toFixed(1) + " MB";
    return (size / 1024 ** 3).toFixed(2) + " GB";
  };
  const badge = (text, kind = "secondary") => node("span", text, "badge badge-light-" + kind);
  const input = (type = "text") => {
    const el = document.createElement("input");
    el.type = type;
    el.className = "form-control";
    return el;
  };
  const field = (label, control, cls = "col-md-6") => {
    const col = node("div", "", cls);
    col.append(node("label", label, "form-label fw-semibold"), control);
    return col;
  };
  const tableShell = headers => {
    const wrap = node("div", "", "table-responsive");
    const table = node("table", "", "table table-row-dashed align-middle gy-4 mb-0");
    const thead = node("thead");
    const tr = node("tr", "", "fw-semibold text-muted text-uppercase fs-7");
    headers.forEach(label => tr.append(node("th", label)));
    thead.append(tr);
    const body = node("tbody");
    table.append(thead, body);
    wrap.append(table);
    return { wrap, table, body };
  };
  const summary = values => {
    const row = node("div", "", "row g-4 mb-6");
    for (const [label, value, color = "primary"] of values) {
      const col = node("div", "", "col-6 col-xl-3");
      const card = node("div", "", "card card-flush border border-gray-200 h-100");
      const body = node("div", "", "card-body p-5");
      body.append(
        node("div", label, "text-muted fs-7 fw-semibold mb-2"),
        node("div", String(value), "fs-2 fw-bold text-" + color)
      );
      card.append(body);
      col.append(card);
      row.append(col);
    }
    return row;
  };

  let destroyed = false;
  let activeCleanup = null;
  let storageGeneration = 0;
  let current = "";

  const host = node("div");
  panel.replaceChildren();

  const head = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-5");
  const title = node("div");
  title.append(
    node("h2", t("Hệ thống nâng cao", "Advanced System"), "fs-2 fw-bold mb-1"),
    node(
      "div",
      t(
        "Quản lý bí mật, nhập/xuất dữ liệu, thùng rác, API, phân quyền, hàng đợi, sức khỏe module, bộ nhớ đệm, sửa chữa, lưu trữ, migration, feature flags và sự cố.",
        "Secrets/credentials, import/export, trash, API, permissions, background queue, module health, cache, repair tools, storage, data retention, migrations, feature flags and incident center."
      ),
      "text-muted fs-7"
    )
  );
  head.append(title);
  panel.append(head);

  const tabs = [
    ["permissions", t("Phân quyền", "Permissions"), "permissions.read"],
    ["credentials", t("Bí mật / Thông tin xác thực", "Secrets / Credentials"), "secrets.read"],
    ["transfer", t("Nhập / Xuất dữ liệu", "Import / Export"), "transfer.read"],
    ["trash", t("Thùng rác", "Trash"), "trash.read"],
    ["api", t("Quản lý API", "API Management"), "api.read"],
    ["webhooks", t("Webhook", "Webhooks"), "webhooks.read"],
    ["jobs", t("Tác vụ & Sự kiện", "Jobs & Events"), "jobs.read"],
    ["modules", t("Module", "Modules"), "modules.read"],
    ["cache", t("Bộ nhớ đệm", "Cache"), "cache.read"],
    ["database", t("Cơ sở dữ liệu & Index", "Database & Index Health"), "database.read"],
    ["repair", t("Sửa chữa", "Repair"), "repair.read"],
    ["storage", t("Lưu trữ", "Storage"), "storage.read"],
    ["retention", t("Lưu giữ dữ liệu", "Data Retention"), "retention.read"],
    ["migrations", t("Di chuyển dữ liệu", "Migrations"), "migrations.read"],
    ["features", t("Cờ tính năng", "Feature Flags"), "features.read"],
    ["incidents", t("Sự cố", "Incidents"), "incidents.read"]
  ].filter(([, , grant]) => has(grant));

  const nav = node("div", "", "nav nav-tabs nav-line-tabs nav-line-tabs-2x fs-6 fw-semibold mb-6");
  for (const [id, label] of tabs) {
    const button = node("button", label, "nav-link");
    button.type = "button";
    button.dataset.coreTab = id;
    button.addEventListener("click", () => show(id));
    nav.append(button);
  }
  panel.append(nav, host);

  function setActive(id) {
    current = id;
    nav
      .querySelectorAll("[data-core-tab]")
      .forEach(item => item.classList.toggle("active", item.dataset.coreTab === id));
  }

  function cleanup() {
    storageGeneration++;
    activeCleanup?.();
    activeCleanup = null;
  }

  async function renderDatabase() {
    const toolbar = node("div", "", "d-flex flex-wrap gap-3 mb-5");
    const refresh = node("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light-primary");
    refresh.dataset.databaseRefresh = "1";
    toolbar.append(refresh);
    if (has("repair.write")) {
      const repairButton = node("button", t("Sửa index an toàn", "Repair indexes"), "btn btn-sm btn-primary");
      repairButton.dataset.databaseRepair = "1";
      repairButton.addEventListener("click", async () => {
        if (
          !(await App.confirm(
            t(
              "Tạo index thiếu và sửa TTL? Index dư hoặc xung đột sẽ được giữ nguyên.",
              "Create missing indexes and repair TTL? Extra or conflicting indexes will be preserved."
            )
          ))
        )
          return;
        repairButton.disabled = true;
        try {
          await request("/api/admin/core/repair/missing_indexes/run", { method: "POST" });
          App.toast(t("Đã chạy sửa index.", "Index repair completed."));
          await reload(true);
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          repairButton.disabled = false;
        }
      });
      toolbar.append(repairButton);
    }
    const resultHost = node("div");
    resultHost.dataset.databaseHealth = "1";
    host.append(toolbar, resultHost);
    let disposed = false;
    let searchValue = "";
    const expanded = new Set();
    let loading = false;
    let tableCleanup = [];
    const valid = () => !disposed && !destroyed && current === "database";
    const clearTables = () => {
      tableCleanup.forEach(fn => fn());
      tableCleanup = [];
    };
    const smallTable = (headers, items, cells) => {
      const shell = tableShell(headers);
      let shown = 0;
      const append = () => {
        items.slice(shown, shown + 10).forEach(item => {
          const tr = node("tr");
          cells(item).forEach(value => {
            const td = node("td", "", "fs-7 text-break");
            td.append(value instanceof Node ? value : String(value ?? "—"));
            tr.append(td);
          });
          shell.body.append(tr);
        });
        shown = Math.min(shown + 10, items.length);
      };
      append();
      const infinite = App.infiniteTable({ target: shell.body, hasMore: () => shown < items.length, loadMore: append });
      const disposeTable = () => {
        infinite.destroy();
        tableCleanup = tableCleanup.filter(fn => fn !== disposeTable);
      };
      shell.wrap._disposeTable = disposeTable;
      tableCleanup.push(disposeTable);
      return shell.wrap;
    };
    const card = (title, content) => {
      const box = node("div", "", "card border border-gray-200 mb-5");
      const body = node("div", "", "card-body p-5");
      body.append(node("h3", title, "fs-4 fw-bold mb-4"), content);
      box.append(body);
      return box;
    };
    function draw(state) {
      if (!valid()) return;
      clearTables();
      resultHost.replaceChildren();
      const stamp = node("div", "", "d-flex flex-wrap gap-3 align-items-center mb-4");
      stamp.append(
        badge(state.status, state.status === "healthy" ? "success" : "warning"),
        node("span", t("Đo lúc: ", "Measured: ") + fmt(state.checkedAt), "text-muted fs-7")
      );
      resultHost.append(stamp);
      const total = state.totals;
      resultHost.append(
        summary([
          [
            t("Kết nối MongoDB", "MongoDB connection"),
            state.connection.connected
              ? String(state.connection.pingMs ?? "—") + " ms"
              : t("Mất kết nối", "Disconnected"),
            state.connection.connected ? "success" : "danger"
          ],
          [t("Documents", "Documents"), total?.documents ?? "—"],
          [t("Dung lượng lưu trữ", "Storage size"), total ? bytes(total.storageBytes) : "—", "info"],
          [t("Dung lượng index", "Index size"), total ? bytes(total.indexBytes) : "—", "warning"]
        ])
      );
      resultHost.append(
        node(
          "p",
          t(
            "Lấy mẫu mỗi 5 phút; lịch sử theo giờ trong 30 ngày. Số document từ thống kê MongoDB, không quét nội dung. Số liệu operation/kết nối áp dụng toàn MongoDB instance.",
            "Samples every 5 minutes; hourly history for 30 days. Document counts come from MongoDB statistics, without scanning records. Operations and connections cover the MongoDB instance."
          ),
          "text-muted fs-7"
        )
      );
      const ops = state.operations;
      const operationBox = node("div");
      if (ops.available) {
        operationBox.append(
          node(
            "p",
            t("Kết nối hiện tại / còn khả dụng: ", "Current / available connections: ") +
              (ops.connections.current ?? "—") +
              " / " +
              (ops.connections.available ?? "—"),
            "fw-semibold"
          )
        );
        if (ops.perSecond) {
          operationBox.append(
            node(
              "p",
              t("Operation/giây (trung bình giữa hai mẫu): ", "Operations/second (average between samples): ") +
                Object.entries(ops.perSecond)
                  .map(([k, v]) => k + ": " + Number(v).toFixed(2))
                  .join(" · "),
              "fs-7"
            )
          );
        } else
          operationBox.append(
            node(
              "p",
              t(
                "Chờ mẫu thứ hai để tính operation/giây.",
                "Waiting for a second sample to calculate operations/second."
              ),
              "text-muted"
            )
          );
      } else
        operationBox.append(
          node(
            "p",
            t("Chưa có số liệu serverStatus: ", "serverStatus unavailable: ") +
              ops.reason +
              t(
                ". Dashboard vẫn hoạt động với quyền đọc database hiện có.",
                ". The dashboard still works with existing database read privileges."
              ),
            "text-muted"
          )
        );
      operationBox.append(
        node(
          "p",
          t(
            "Chưa thu thập slow-query/profiler; dashboard không bật profiling tự động.",
            "Slow-query/profiler data is not collected; the dashboard does not enable profiling automatically."
          ),
          "text-muted fs-7 mb-0"
        )
      );
      resultHost.append(card(t("Sức khỏe operation & kết nối", "Operation & connection health"), operationBox));
      const indexes = state.indexes;
      const indexBox = node("div");
      if (indexes) {
        indexBox.append(
          summary([
            [t("Index thiếu / cần sửa", "Missing / repairable"), indexes.candidateCount],
            [t("TTL lệch", "TTL drift"), indexes.ttlDriftCount, "warning"],
            [t("Xung đột", "Conflicts"), indexes.conflictCount, "danger"],
            [t("Index dư (giữ nguyên)", "Extra indexes (preserved)"), indexes.extraCount, "info"]
          ])
        );
        indexBox.append(
          smallTable(
            [
              t("Model / collection", "Model / collection"),
              t("Thiếu", "Missing"),
              "TTL",
              t("Xung đột", "Conflict"),
              t("Dư", "Extra"),
              t("Trạng thái", "Status")
            ],
            indexes.models,
            item => [
              item.name + (item.collection ? " / " + item.collection : ""),
              item.missing,
              item.ttlDrift,
              item.conflicts,
              item.extra,
              item.error ? t("Không kiểm tra được", "Check unavailable") : "—"
            ]
          )
        );
      } else indexBox.append(node("p", t("Chưa có kết quả kiểm tra index.", "Index inspection unavailable.")));
      resultHost.append(card(t("Index health", "Index health"), indexBox));
      const filter = input("search");
      filter.className = "form-control form-control-sm mb-4";
      filter.placeholder = t("Tìm collection", "Search collections");
      filter.setAttribute("aria-label", filter.placeholder);
      filter.value = searchValue;
      const collectionsBox = node("div");
      const collectionsTable = node("div");
      const showCollections = () => {
        searchValue = filter.value;
        collectionsTable.firstElementChild?._disposeTable?.();
        collectionsTable.replaceChildren(
          smallTable(
            ["Collection", "Documents", t("Dữ liệu", "Data"), "Storage", "Index", t("Chi tiết index", "Index details")],
            state.collections.filter(item => item.name.toLowerCase().includes(filter.value.toLowerCase())),
            item => {
              const details = node("details");
              details.open = expanded.has(item.name);
              details.addEventListener("toggle", () => {
                if (details.isConnected) {
                  if (details.open) expanded.add(item.name);
                  else expanded.delete(item.name);
                }
              });
              const title = node("summary", item.available === false ? item.reason : t("Xem", "View"), "text-primary");
              details.append(title);
              (item.indexes || []).forEach(index =>
                details.append(node("div", index.name + ": " + bytes(index.bytes), "font-monospace fs-8 my-2"))
              );
              return [
                item.name,
                item.documents ?? "—",
                item.dataBytes === undefined ? "—" : bytes(item.dataBytes),
                item.storageBytes === undefined ? "—" : bytes(item.storageBytes),
                item.indexBytes === undefined ? "—" : bytes(item.indexBytes),
                details
              ];
            }
          )
        );
      };
      filter.addEventListener("input", showCollections);
      collectionsBox.append(filter, collectionsTable);
      showCollections();
      resultHost.append(card(t("Dung lượng collection & index", "Collection & index size"), collectionsBox));
      const trend = node("div");
      trend.append(
        node(
          "p",
          state.growth
            ? t("So với mẫu khoảng 24 giờ trước: ", "Compared with the sample around 24 hours ago: ") +
                state.growth.documents +
                " documents · " +
                (state.growth.storageBytes < 0 ? "−" : "+") +
                bytes(Math.abs(state.growth.storageBytes)) +
                " storage · " +
                (state.growth.indexBytes < 0 ? "−" : "+") +
                bytes(Math.abs(state.growth.indexBytes)) +
                " index (" +
                fmt(state.growth.baselineAt) +
                ")"
            : t(
                "Cần lịch sử tối thiểu 24 giờ để tính mức tăng trưởng.",
                "At least 24 hours of history is needed to calculate growth."
              ),
          "text-muted fs-7"
        )
      );
      const daily = new Map();
      (state.history || []).forEach(item =>
        daily.set(new Date(item.measuredAt).toLocaleDateString(vi ? "vi-VN" : "en-US"), item)
      );
      trend.append(
        smallTable(
          [t("Mẫu theo ngày", "Daily sample"), "Documents", "Storage", "Index"],
          [...daily.values()].reverse(),
          item => [
            fmt(item.measuredAt),
            item.totals.documents,
            bytes(item.totals.storageBytes),
            bytes(item.totals.indexBytes)
          ]
        )
      );
      resultHost.append(card(t("Xu hướng tăng trưởng (30 ngày)", "Growth trend (30 days)"), trend));
      if (state.warnings.length)
        resultHost.append(
          card(
            t("Số liệu chưa đầy đủ", "Incomplete metrics"),
            node("div", state.warnings.map(item => item.metric + ": " + item.reason).join(" · "), "text-warning fs-7")
          )
        );
    }
    async function reload(force = false) {
      if (loading || !valid()) return;
      loading = true;
      refresh.disabled = true;
      try {
        draw(await request("/api/admin/core/database-health" + (force ? "?force=1" : "")));
      } finally {
        loading = false;
        refresh.disabled = false;
      }
    }
    const onSnapshot = state => draw(state);
    const onReconnect = () => reload().catch(error => App.toast(error.message, true));
    App.socket?.on("core:database-health", onSnapshot);
    App.socket?.on("connect", onReconnect);
    activeCleanup = () => {
      disposed = true;
      clearTables();
      App.socket?.off("core:database-health", onSnapshot);
      App.socket?.off("connect", onReconnect);
    };
    refresh.addEventListener("click", () => reload(true).catch(error => App.toast(error.message, true)));
    await reload();
  }

  async function renderPermissions() {
    const state = await request("/api/admin/core/permissions");
    if (destroyed || current !== "permissions") return;

    host.append(
      summary([
        [t("Quyền hệ thống", "System grants"), state.grants.length],
        [t("Role tùy chỉnh", "Custom roles"), state.roles.length, "info"],
        [t("Role đang gán", "Assigned roles"), state.effective.roles.length, "success"],
        [
          t("Quyền hiệu lực", "Effective grants"),
          state.effective.grants.includes("*") ? "ALL" : state.effective.grants.length,
          "warning"
        ]
      ])
    );

    let editing = null;
    let form = null;
    let keyInput = null;
    let nameInput = null;
    let descInput = null;
    const grantBoxes = new Map();

    if (has("permissions.write")) {
      const card = node("div", "", "card border border-gray-200 mb-6");
      const body = node("div", "", "card-body p-5");
      form = document.createElement("form");
      const grid = node("div", "", "row g-4");
      keyInput = input();
      keyInput.required = true;
      keyInput.placeholder = "support-manager";
      nameInput = input();
      nameInput.required = true;
      descInput = document.createElement("textarea");
      descInput.className = "form-control";
      descInput.rows = 2;
      grid.append(
        field(t("Mã role", "Role key"), keyInput),
        field(t("Tên role", "Role name"), nameInput),
        field(t("Mô tả", "Description"), descInput, "col-12")
      );
      form.append(grid, node("div", t("Quyền của role", "Role grants"), "fw-bold mt-5 mb-3"));

      const grantsGrid = node("div", "", "row g-2");
      for (const grant of state.grants) {
        const col = node("div", "", "col-md-6 col-xl-4");
        const wrap = node("label", "", "form-check form-check-custom form-check-solid p-2 rounded bg-light");
        const check = input("checkbox");
        check.className = "form-check-input me-2";
        grantBoxes.set(grant, check);
        wrap.append(check, node("span", grant, "form-check-label font-monospace fs-7"));
        col.append(wrap);
        grantsGrid.append(col);
      }
      form.append(grantsGrid);

      const actions = node("div", "", "d-flex justify-content-end gap-2 mt-5");
      const reset = node("button", t("Hủy chỉnh sửa", "Cancel edit"), "btn btn-sm btn-light");
      reset.type = "button";
      reset.classList.add("d-none");
      const save = node("button", t("Lưu role", "Save role"), "btn btn-sm btn-primary");
      save.type = "submit";
      actions.append(reset, save);
      form.append(actions);
      body.append(form);
      card.append(body);
      host.append(card);

      const clear = () => {
        editing = null;
        keyInput.disabled = false;
        keyInput.value = "";
        nameInput.value = "";
        descInput.value = "";
        for (const check of grantBoxes.values()) check.checked = false;
        reset.classList.add("d-none");
        save.textContent = t("Lưu role", "Save role");
      };
      const edit = role => {
        editing = role.key;
        keyInput.value = role.key;
        keyInput.disabled = true;
        nameInput.value = role.name || "";
        descInput.value = role.description || "";
        for (const [grant, check] of grantBoxes) check.checked = (role.grants || []).includes(grant);
        reset.classList.remove("d-none");
        save.textContent = t("Cập nhật role", "Update role");
        form.scrollIntoView({ behavior: "smooth", block: "start" });
      };
      reset.addEventListener("click", clear);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          const payload = {
            key: keyInput.value.trim(),
            name: nameInput.value.trim(),
            description: descInput.value.trim(),
            grants: [...grantBoxes].filter(([, check]) => check.checked).map(([grant]) => grant)
          };
          await request(
            editing
              ? "/api/admin/core/permissions/roles/" + encodeURIComponent(editing)
              : "/api/admin/core/permissions/roles",
            { method: editing ? "PATCH" : "POST", body: payload }
          );
          App.toast(t("Đã lưu role.", "Role saved."));
          await show("permissions");
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          save.disabled = false;
        }
      });

      host._editRole = edit;
    }

    const rolesCard = node("div", "", "card border border-gray-200 mb-6");
    const rolesHead = node("div", "", "card-header border-0 pt-5");
    rolesHead.append(node("h3", t("Danh sách role", "Role list"), "card-title fw-bold"));
    const rolesBody = node("div", "", "card-body pt-0");
    const roleTable = tableShell([
      t("Role", "Role"),
      t("Mô tả", "Description"),
      t("Quyền", "Grants"),
      t("Thao tác", "Actions")
    ]);
    for (const role of state.roles) {
      const tr = node("tr");
      const identity = node("td");
      identity.append(node("div", role.name, "fw-bold text-gray-900"), node("code", role.key, "fs-8"));
      tr.append(identity, node("td", role.description || "—", "text-muted"));
      const grantsCell = node("td");
      grantsCell.append(badge(String(role.grants?.length || 0), "info"));
      tr.append(grantsCell);
      const actions = node("td");
      if (has("permissions.write")) {
        actions.append(
          App.actionMenu(
            [
              {
                label: t("Sửa", "Edit"),
                action: () => host._editRole?.(role)
              },
              { divider: true },
              {
                label: t("Xóa", "Delete"),
                danger: true,
                action: async () => {
                  if (!(await App.confirm(t("Xóa role này?", "Delete this role?")))) return;
                  try {
                    await request("/api/admin/core/permissions/roles/" + encodeURIComponent(role.key), {
                      method: "DELETE"
                    });
                    App.toast(t("Đã xóa role.", "Role deleted."));
                    await show("permissions");
                  } catch (error) {
                    App.toast(error.message, true);
                  }
                }
              }
            ],
            { label: t("Thao tác", "Actions") }
          )
        );
      } else actions.append("—");
      tr.append(actions);
      roleTable.body.append(tr);
    }
    rolesBody.append(roleTable.wrap);
    rolesCard.append(rolesHead, rolesBody);
    host.append(rolesCard);

    if (has("permissions.write") && has("users.read")) {
      const usersResult = await request("/api/admin/users?limit=100");
      if (destroyed || current !== "permissions") return;
      const card = node("div", "", "card border border-gray-200");
      const cardHead = node("div", "", "card-header border-0 pt-5");
      cardHead.append(node("h3", t("Gán role cho người dùng", "Assign roles to user"), "card-title fw-bold"));
      const cardBody = node("div", "", "card-body pt-2");
      const formAssign = document.createElement("form");
      const grid = node("div", "", "row g-4 align-items-end");
      const select = document.createElement("select");
      select.className = "form-select";
      select.required = true;
      select.append(node("option", t("Chọn người dùng", "Choose user")));
      select.firstElementChild.value = "";
      for (const user of usersResult.items) {
        const option = node("option", (user.name || user.username || user.email) + " · " + user.email);
        option.value = user._id;
        option.dataset.roles = JSON.stringify(user.permissions?.roles || []);
        select.append(option);
      }
      grid.append(field(t("Người dùng", "User"), select, "col-lg-6"));
      const rolesWrap = node("div", "", "col-lg-6");
      rolesWrap.append(node("label", t("Role tùy chỉnh", "Custom roles"), "form-label fw-semibold"));
      const roleSelect = document.createElement("select");
      roleSelect.className = "form-select";
      roleSelect.multiple = true;
      roleSelect.size = Math.min(6, Math.max(3, state.roles.length || 3));
      for (const role of state.roles) {
        const option = node("option", role.name + " · " + role.key);
        option.value = role.key;
        roleSelect.append(option);
      }
      rolesWrap.append(
        roleSelect,
        node("div", t("Giữ Ctrl/⌘ để chọn nhiều role.", "Hold Ctrl/⌘ to select multiple roles."), "form-text")
      );
      grid.append(rolesWrap);
      formAssign.append(grid);
      const actions = node("div", "", "d-flex justify-content-end mt-4");
      const save = node("button", t("Lưu phân quyền", "Save assignment"), "btn btn-sm btn-primary");
      save.type = "submit";
      actions.append(save);
      formAssign.append(actions);
      select.addEventListener("change", () => {
        const selected = JSON.parse(select.selectedOptions[0]?.dataset.roles || "[]");
        for (const option of roleSelect.options) option.selected = selected.includes(option.value);
      });
      formAssign.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          await request("/api/admin/core/permissions/users/" + encodeURIComponent(select.value), {
            method: "PATCH",
            body: { roles: [...roleSelect.selectedOptions].map(option => option.value) }
          });
          App.toast(t("Đã cập nhật role người dùng.", "User roles updated."));
          await show("permissions");
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          save.disabled = false;
        }
      });
      cardBody.append(formAssign);
      card.append(cardHead, cardBody);
      host.append(card);
    }
  }

  async function renderJobs() {
    const card = node("div", "", "card border border-gray-200 mb-6");
    const cardHead = node("div", "", "card-header border-0 pt-5");
    const title = node("div", "", "card-title");
    title.append(node("h3", t("Hàng đợi nền", "Background queue"), "fw-bold mb-0"));
    const tools = node("div", "", "card-toolbar gap-2");
    const refresh = node("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light-primary");
    const testJob = node("button", t("Test queue", "Test queue"), "btn btn-sm btn-primary");
    testJob.hidden = !has("jobs.write");
    tools.append(refresh, testJob);
    cardHead.append(title, tools);
    const cardBody = node("div", "", "card-body pt-0");
    const jobTable = tableShell([
      t("Tác vụ", "Job"),
      t("Trạng thái", "Status"),
      t("Lần chạy", "Attempts"),
      t("Lịch chạy", "Run at"),
      t("Lỗi gần nhất", "Last error"),
      t("Thao tác", "Actions")
    ]);
    cardBody.append(jobTable.wrap);
    card.append(cardHead, cardBody);
    host.append(card);

    let jobPage = 1;
    let jobTotal = 0;
    let jobRows = 0;
    let jobInfinite;

    const statusColor = status =>
      ({
        completed: "success",
        failed: "danger",
        running: "primary",
        retry: "warning",
        queued: "info",
        cancelled: "secondary"
      })[status] || "secondary";

    const addJob = job => {
      const tr = node("tr");
      const name = node("td");
      name.append(node("div", job.name, "fw-bold"), node("small", String(job._id), "text-muted"));
      tr.append(name);
      const statusCell = node("td");
      statusCell.append(badge(job.status, statusColor(job.status)));
      tr.append(statusCell, node("td", job.attempts + " / " + job.maxAttempts), node("td", fmt(job.runAt)));
      tr.append(node("td", job.lastError || "—", job.lastError ? "text-danger fs-7" : "text-muted"));
      const actions = node("td");
      const items = [];
      if (has("jobs.write") && ["failed", "cancelled"].includes(job.status)) {
        items.push({
          label: t("Chạy lại", "Retry"),
          action: async () => {
            try {
              await request("/api/admin/core/jobs/" + job._id + "/retry", { method: "POST" });
              App.toast(t("Đã đưa job vào hàng đợi.", "Job queued."));
              await loadJobs(true);
            } catch (error) {
              App.toast(error.message, true);
            }
          }
        });
      }
      if (has("jobs.write") && ["queued", "retry"].includes(job.status)) {
        items.push({
          label: t("Hủy", "Cancel"),
          danger: true,
          action: async () => {
            try {
              await request("/api/admin/core/jobs/" + job._id + "/cancel", { method: "POST" });
              App.toast(t("Đã hủy job.", "Job cancelled."));
              await loadJobs(true);
            } catch (error) {
              App.toast(error.message, true);
            }
          }
        });
      }
      actions.append(items.length ? App.actionMenu(items, { label: t("Thao tác", "Actions") }) : "—");
      tr.append(actions);
      jobTable.body.append(tr);
      jobRows += 1;
    };

    const loadJobs = async reset => {
      if (reset) {
        jobPage = 1;
        jobRows = 0;
        jobTable.body.replaceChildren();
      }
      const result = await request("/api/admin/core/jobs?page=" + jobPage + "&limit=10");
      if (destroyed || current !== "jobs") return;
      jobTotal = result.total;
      result.items.forEach(addJob);
    };
    await loadJobs(true);
    jobInfinite = App.infiniteTable({
      target: jobTable.body,
      threshold: 0.7,
      hasMore: () => jobRows < jobTotal,
      loadMore: async () => {
        jobPage += 1;
        await loadJobs(false);
      }
    });

    refresh.addEventListener("click", () => loadJobs(true).catch(error => App.toast(error.message, true)));
    testJob.addEventListener("click", async () => {
      try {
        await request("/api/admin/core/jobs/test", {
          method: "POST",
          body: { message: "Queue test " + new Date().toISOString() }
        });
        App.toast(t("Đã tạo test job.", "Test job created."));
        await loadJobs(true);
      } catch (error) {
        App.toast(error.message, true);
      }
    });

    const eventCard = node("div", "", "card card-flush border border-gray-200");
    const eventHead = node("div", "", "card-header border-0 pt-5");
    const eventTitle = node("div", "", "card-title flex-column align-items-start");
    eventTitle.append(
      node("h3", t("Event Timeline", "Event Timeline"), "fw-bold mb-1"),
      node(
        "div",
        t(
          "Tìm theo event, request/correlation ID, actor và resource; mở nhanh bản ghi liên quan.",
          "Search by event, request/correlation ID, actor and resource; jump to linked records."
        ),
        "text-gray-600 fs-7"
      )
    );
    const eventRefresh = node("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light-primary");
    eventHead.append(eventTitle, eventRefresh);
    const eventBody = node("div", "", "card-body pt-0");

    const eventForm = document.createElement("form");
    eventForm.className = "row g-3 mb-5";
    const eventFilters = {
      q: input("search"),
      name: input(),
      source: input(),
      requestId: input(),
      correlationId: input(),
      actor: input(),
      resourceType: input(),
      resourceId: input(),
      from: input("datetime-local"),
      to: input("datetime-local")
    };
    eventFilters.q.placeholder = t("Tìm event / ID / resource", "Search event / ID / resource");
    eventFilters.name.placeholder = "incident.status.updated";
    eventFilters.source.placeholder = "incidents";
    eventFilters.requestId.placeholder = "Request ID";
    eventFilters.correlationId.placeholder = "Correlation ID";
    eventFilters.actor.placeholder = t("ObjectId người dùng", "User ObjectId");
    eventFilters.resourceType.placeholder = "incident, system-task";
    eventFilters.resourceId.placeholder = t("ID tài nguyên", "Resource ID");
    eventForm.append(
      field(t("Tìm nhanh", "Quick search"), eventFilters.q, "col-12 col-xl-4"),
      field(t("Tên event", "Event name"), eventFilters.name, "col-md-6 col-xl-4"),
      field(t("Nguồn", "Source"), eventFilters.source, "col-md-6 col-xl-4"),
      field("Request ID", eventFilters.requestId, "col-md-6 col-xl-4"),
      field("Correlation ID", eventFilters.correlationId, "col-md-6 col-xl-4"),
      field(t("Actor", "Actor"), eventFilters.actor, "col-md-6 col-xl-4"),
      field(t("Loại resource", "Resource type"), eventFilters.resourceType, "col-md-6 col-xl-3"),
      field(t("Resource ID", "Resource ID"), eventFilters.resourceId, "col-md-6 col-xl-3"),
      field(t("Từ", "From"), eventFilters.from, "col-md-6 col-xl-3"),
      field(t("Đến", "To"), eventFilters.to, "col-md-6 col-xl-3")
    );
    const eventFilterActions = node("div", "", "col-12 d-flex flex-wrap gap-2");
    const eventApply = node("button", t("Áp dụng bộ lọc", "Apply filters"), "btn btn-sm btn-primary");
    eventApply.type = "submit";
    const eventReset = node("button", t("Xóa bộ lọc", "Clear filters"), "btn btn-sm btn-light");
    eventReset.type = "button";
    eventFilterActions.append(eventApply, eventReset);
    eventForm.append(eventFilterActions);

    const eventRetention = node("div");
    const eventTable = tableShell([
      t("Sự kiện", "Event"),
      t("Actor / Resource", "Actor / Resource"),
      t("Correlation", "Correlation"),
      t("Payload", "Payload"),
      t("Thời gian", "Time"),
      t("Liên kết", "Links")
    ]);
    eventBody.append(eventForm, eventRetention, eventTable.wrap);
    eventCard.append(eventHead, eventBody);
    host.append(eventCard);

    let eventPage = 1;
    let eventRows = 0;
    let eventTotal = 0;
    const eventQuery = () => {
      const query = new URLSearchParams({ page: String(eventPage), limit: "10" });
      for (const [key, control] of Object.entries(eventFilters)) {
        if (!control.value.trim()) continue;
        const value = control.type === "datetime-local" ? new Date(control.value).toISOString() : control.value.trim();
        query.set(key, value);
      }
      return query;
    };
    const eventLink = (label, url) => ({
      label,
      action: () => location.assign(url)
    });
    const loadEvents = async reset => {
      if (reset) {
        eventPage = 1;
        eventRows = 0;
        eventTable.body.replaceChildren();
      }
      const result = await request("/api/admin/core/events?" + eventQuery());
      if (destroyed || current !== "jobs") return;
      eventTotal = result.total;
      const retention = result.retention || {};
      eventRetention.replaceChildren(
        summary([
          [t("Đang hiển thị", "Filtered events"), result.total, "primary"],
          [t("Lưu giữ", "Retention"), String(retention.days || 0) + "d", "info"],
          [
            t("Chờ retention dọn", "Pending retention"),
            retention.expiring || 0,
            retention.expiring ? "warning" : "success"
          ],
          [t("Event cũ nhất", "Oldest event"), retention.oldestAt ? fmt(retention.oldestAt) : "—", "secondary"]
        ])
      );
      for (const item of result.items) {
        const tr = node("tr");
        const identity = node("td");
        identity.append(
          node("div", item.name, "fw-bold text-gray-900"),
          node("div", item.source || "core", "text-gray-600 fs-8")
        );

        const relation = node("td");
        const actorName = item.actor?.name || item.actor?.email || "";
        if (actorName) relation.append(node("div", actorName, "fw-semibold"));
        else relation.append(node("div", t("Hệ thống", "System"), "text-gray-600"));
        if (item.resource?.type || item.resource?.id)
          relation.append(
            node(
              "code",
              (item.resource?.type || "resource") + (item.resource?.id ? ":" + item.resource.id : ""),
              "fs-8"
            )
          );

        const correlation = node("td");
        correlation.append(
          node("div", item.requestId ? "REQ " + item.requestId : "REQ —", "font-monospace fs-8 text-break"),
          node(
            "div",
            item.correlationId ? "COR " + item.correlationId : "COR —",
            "font-monospace fs-8 text-gray-600 text-break"
          )
        );

        const payload = node("td");
        const details = document.createElement("details");
        const payloadSummary = node("summary", t("Xem payload", "View payload"), "text-primary cursor-pointer fs-7");
        const pre = node("pre", JSON.stringify(item.payload || {}, null, 2), "bg-light rounded p-3 mt-2 mb-0 fs-8");
        pre.style.whiteSpace = "pre-wrap";
        pre.style.maxWidth = "420px";
        pre.style.maxHeight = "260px";
        pre.style.overflow = "auto";
        details.append(payloadSummary, pre);
        payload.append(details);

        const links = [];
        if (item.requestId)
          links.push(
            eventLink(
              t("Mở Audit cùng Request ID", "Open Audit for Request ID"),
              "/admin?tab=audit&requestId=" + encodeURIComponent(item.requestId)
            )
          );
        if (item.resource?.type === "incident" && item.resource.id)
          links.push(
            eventLink(
              t("Mở Incident", "Open Incident"),
              "/admin?tab=core&coreTab=incidents&focus=" + encodeURIComponent(item.resource.id)
            )
          );
        if (item.resource?.type === "system-task" && item.resource.id)
          links.push(
            eventLink(
              t("Mở System Task", "Open System Task"),
              "/admin?tab=tasks&task=" + encodeURIComponent(item.resource.id)
            )
          );
        const actions = node("td");
        actions.append(links.length ? App.actionMenu(links, { label: t("Mở", "Open") }) : "—");
        tr.append(identity, relation, correlation, payload, node("td", fmt(item.createdAt), "text-nowrap"), actions);
        eventTable.body.append(tr);
        eventRows += 1;
      }
    };
    eventForm.addEventListener("submit", event => {
      event.preventDefault();
      loadEvents(true).catch(error => App.toast(error.message, true));
    });
    eventReset.addEventListener("click", () => {
      eventForm.reset();
      loadEvents(true).catch(error => App.toast(error.message, true));
    });
    eventRefresh.addEventListener("click", () => loadEvents(true).catch(error => App.toast(error.message, true)));
    await loadEvents(true);
    const eventInfinite = App.infiniteTable({
      target: eventTable.body,
      threshold: 0.7,
      hasMore: () => eventRows < eventTotal,
      loadMore: async () => {
        eventPage += 1;
        await loadEvents(false);
      }
    });
    activeCleanup = () => {
      jobInfinite.destroy();
      eventInfinite.destroy();
    };
  }

  async function renderModules(force = false) {
    const state = await request("/api/admin/core/modules" + (force ? "?force=1" : ""));
    if (destroyed || current !== "modules") return;

    const statusColor = status =>
      ({
        healthy: "success",
        degraded: "danger",
        disabled: "secondary"
      })[status] || "secondary";
    const statusLabel = status =>
      ({
        healthy: t("Healthy", "Healthy"),
        degraded: t("Degraded", "Degraded"),
        disabled: t("Disabled", "Disabled")
      })[status] || status;
    const byId = new Map(state.items.map(item => [item.id, item]));
    const recoveryState = new Map((state.autoRecovery?.items || []).map(item => [item.moduleId, item]));
    const recoveryPolicy = new Map((state.autoRecovery?.safePolicies || []).map(item => [item.moduleId, item]));
    const recoveryLabel = value =>
      ({
        healthy: t("Sẵn sàng", "Ready"),
        observing: t("Đang quan sát", "Observing"),
        blocked: t("Bị chặn bởi dependency", "Blocked by dependency"),
        cooldown: "Cooldown",
        recovering: t("Đang phục hồi", "Recovering"),
        circuit_open: t("Circuit mở", "Circuit open")
      })[value] || value;
    const recoveryColor = value =>
      ({
        healthy: "success",
        observing: "warning",
        blocked: "secondary",
        cooldown: "info",
        recovering: "primary",
        circuit_open: "danger"
      })[value] || "secondary";
    const reasonLabel = reason => {
      if (!reason) return "";
      if (reason.startsWith("dependency:")) {
        const [, id, status] = reason.split(":");
        return t("Phụ thuộc lỗi: ", "Dependency issue: ") + id + " (" + status + ")";
      }
      return (
        {
          database_disconnected: t("MongoDB chưa kết nối", "MongoDB disconnected"),
          config_not_loaded: t("Config chưa được nạp", "Config not loaded"),
          permissions_empty: t("Không có permission grant", "No permission grants"),
          no_job_handlers: t("Không có job handler", "No job handlers"),
          migration_failed: t("Có migration thất bại", "Migration failed"),
          migration_drift: t("Checksum migration bị lệch", "Migration checksum drift"),
          storage_driver_unsupported: t("Storage driver chưa được hỗ trợ", "Storage driver is not supported"),
          storage_unavailable: t("Storage không khả dụng", "Storage unavailable"),
          retention_invalid: t("Retention config không hợp lệ", "Invalid retention config"),
          realtime_not_initialized: t("Realtime chưa khởi tạo", "Realtime not initialized"),
          disabled_by_config: t("Đã tắt trong cấu hình", "Disabled by configuration"),
          smtp_not_configured: t("SMTP chưa cấu hình", "SMTP is not configured"),
          addon_errors_present: t("Có addon đang báo lỗi", "One or more addons report errors"),
          addon_disabled: t("Addon đang tắt", "Addon is disabled"),
          core_incompatible: t("Không tương thích core hiện tại", "Incompatible with current core"),
          addon_last_error: t("Addon có lỗi gần nhất", "Addon has a recorded error"),
          health_check_failed: t("Health check thất bại", "Health check failed"),
          circuit_open: t("Circuit breaker đang mở", "Circuit breaker is open")
        }[reason] || reason
      );
    };
    const detailText = details => {
      if (!details || typeof details !== "object") return "—";
      const preferred = [
        "enabled",
        "total",
        "failed",
        "drift",
        "pending",
        "handlers",
        "connections",
        "groups",
        "keys",
        "driver",
        "host",
        "port",
        "permissions",
        "native",
        "homepage",
        "lastError",
        "entries",
        "namespaces",
        "hitRate",
        "policies",
        "circuits"
      ];
      const entries = [];
      for (const key of preferred) {
        if (!Object.hasOwn(details, key) || details[key] === "" || details[key] == null) continue;
        entries.push(key + ": " + String(details[key]));
      }
      return entries.length ? entries.join(" · ") : "—";
    };

    const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
    const meta = node("div");
    meta.append(
      node("div", "Core v" + state.coreVersion, "fw-bold text-gray-900"),
      node("div", t("Kiểm tra lúc ", "Checked at ") + fmt(state.checkedAt), "text-muted fs-8")
    );
    const refresh = node("button", t("Kiểm tra lại", "Recheck"), "btn btn-sm btn-light-primary");
    refresh.type = "button";
    refresh.addEventListener("click", async () => {
      refresh.disabled = true;
      try {
        host.replaceChildren();
        await renderModules(true);
      } catch (error) {
        App.toast(error.message, true);
      } finally {
        refresh.disabled = false;
      }
    });
    toolbar.append(meta, refresh);
    host.append(toolbar);

    host.append(
      summary([
        [t("Tổng module", "Total modules"), state.summary.total, "primary"],
        [t("Healthy", "Healthy"), state.summary.healthy, "success"],
        [t("Degraded", "Degraded"), state.summary.degraded, state.summary.degraded ? "danger" : "success"],
        [t("Disabled", "Disabled"), state.summary.disabled, "secondary"]
      ])
    );

    const recovery = state.autoRecovery || {};
    const circuits = (recovery.items || []).filter(item => item.state === "circuit_open").length;
    const recovering = (recovery.items || []).filter(item => item.state === "recovering").length;
    host.append(
      node(
        "div",
        recovery.enabled
          ? t(
              `Auto-Recovery đang bật: chỉ ${recovery.safePolicies?.length || 0} policy low-risk được phép tự chạy; cần ${recovery.failuresRequired || 0} lần health check lỗi liên tiếp. Cooldown ${Math.round((recovery.cooldownSeconds || 0) / 60)} phút, circuit breaker mở ${recovery.circuitOpenMinutes || 0} phút sau ${recovery.maxFailuresInWindow || 0} lần recovery thất bại. Hiện có ${recovering} recovery đang chạy và ${circuits} circuit đang mở.`,
              `Auto-Recovery is enabled: only ${recovery.safePolicies?.length || 0} low-risk policies may run automatically after ${recovery.failuresRequired || 0} consecutive failed health checks. Cooldown is ${Math.round((recovery.cooldownSeconds || 0) / 60)} minutes; the circuit opens for ${recovery.circuitOpenMinutes || 0} minutes after ${recovery.maxFailuresInWindow || 0} failed recoveries. Currently ${recovering} recovery is running and ${circuits} circuit(s) are open.`
            )
          : t(
              "Auto-Recovery đang tắt. Module Registry vẫn tiếp tục giám sát nhưng không tự chạy Repair Tool.",
              "Auto-Recovery is disabled. Module Registry still monitors health but will not run Repair Tools automatically."
            ),
        circuits ? "alert alert-light-danger mb-6" : "alert alert-light-info mb-6"
      )
    );

    if (state.summary.criticalDegraded) {
      host.append(
        node(
          "div",
          t(
            "Có " +
              state.summary.criticalDegraded +
              " module lõi quan trọng đang Degraded. Kiểm tra dependency/reason trước khi tiếp tục deploy hoặc repair.",
            state.summary.criticalDegraded +
              " critical core module(s) are Degraded. Inspect dependency/reason before deploy or repair."
          ),
          "alert alert-light-danger mb-6"
        )
      );
    } else {
      host.append(
        node(
          "div",
          t(
            "Registry không tự restart/disable module. Auto-Recovery chỉ được gọi các Repair Tool đã đánh dấu low-risk + autoSafe; module Disabled không được xem là sự cố.",
            "The registry never restarts/disables modules. Auto-Recovery may call only Repair Tools explicitly marked low-risk + autoSafe; Disabled modules are not incidents."
          ),
          "alert alert-light-primary mb-6"
        )
      );
    }

    const shell = tableShell([
      t("Module", "Module"),
      t("Loại", "Type"),
      t("Trạng thái", "Status"),
      t("Phiên bản", "Version"),
      t("Phụ thuộc", "Dependencies"),
      t("Được dùng bởi", "Dependents"),
      "Auto-Recovery",
      t("Chi tiết", "Details")
    ]);

    for (const item of state.items) {
      const tr = node("tr");
      const identity = node("td");
      const nameLine = node("div", "", "d-flex align-items-center flex-wrap gap-2");
      nameLine.append(node("span", item.name, "fw-bold text-gray-900"));
      if (item.critical) nameLine.append(badge(t("Critical", "Critical"), "danger"));
      identity.append(nameLine, node("code", item.id, "fs-8 text-muted"));
      tr.append(identity);

      const typeCell = node("td");
      typeCell.append(badge(item.type === "addon" ? "Addon" : "Core", item.type === "addon" ? "info" : "primary"));
      tr.append(typeCell);

      const stateCell = node("td");
      stateCell.append(badge(statusLabel(item.status), statusColor(item.status)));
      if (item.reason) stateCell.append(node("div", reasonLabel(item.reason), "fs-8 text-muted mt-1"));
      tr.append(stateCell);

      const versionCell = node("td");
      versionCell.append(node("div", item.version || "—", "fw-semibold font-monospace fs-7"));
      if (item.coreRange) {
        versionCell.append(
          node(
            "div",
            "core " + item.coreRange + (item.compatible === false ? " · incompatible" : ""),
            item.compatible === false ? "text-danger fs-8" : "text-muted fs-8"
          )
        );
      }
      tr.append(versionCell);

      const dependencies = node("td");
      if (item.dependencies?.length) {
        const wrap = node("div", "", "d-flex flex-wrap gap-1");
        for (const id of item.dependencies) {
          const dependency = byId.get(id);
          wrap.append(badge(id, dependency ? statusColor(dependency.status) : "warning"));
        }
        dependencies.append(wrap);
      } else dependencies.append("—");
      tr.append(dependencies);

      const dependents = node("td");
      if (item.dependents?.length) {
        dependents.append(
          badge(String(item.dependents.length), "info"),
          node(
            "div",
            item.dependents.slice(0, 4).join(", ") + (item.dependents.length > 4 ? "…" : ""),
            "text-muted fs-8 mt-1 text-break"
          )
        );
      } else dependents.append("—");
      tr.append(dependents);

      const recoveryCell = node("td");
      const policy = recoveryPolicy.get(item.id);
      const recoveryItem = recoveryState.get(item.id);
      if (!policy) {
        recoveryCell.append(node("span", t("Không tự sửa", "Manual only"), "text-muted fs-8"));
      } else {
        recoveryCell.append(
          badge(
            recoveryItem ? recoveryLabel(recoveryItem.state) : t("Sẵn sàng", "Ready"),
            recoveryItem ? recoveryColor(recoveryItem.state) : "success"
          )
        );
        recoveryCell.append(node("div", policy.tool, "font-monospace text-muted fs-8 mt-1"));
        if (recoveryItem?.circuitOpenUntil)
          recoveryCell.append(
            node("div", t("Mở đến ", "Open until ") + fmt(recoveryItem.circuitOpenUntil), "text-danger fs-8 mt-1")
          );
      }
      tr.append(recoveryCell);

      const details = node("td", detailText(item.details), "text-muted fs-8");
      tr.append(details);
      shell.body.append(tr);
    }

    host.append(shell.wrap);
  }

  async function renderCache() {
    const state = await request("/api/admin/core/cache");
    if (destroyed || current !== "cache") return;

    const ttl = value => {
      const ms = Number(value) || 0;
      if (!ms) return t("Không hết hạn", "No expiry");
      if (ms < 60000) return Math.round(ms / 1000) + "s";
      if (ms < 3600000) return Math.round(ms / 60000) + "m";
      return Math.round((ms / 3600000) * 10) / 10 + "h";
    };

    const redis = state.distributed || {};
    const driverLabel =
      state.driver === "redis"
        ? state.fallback
          ? t("Redis · đang fallback memory", "Redis · memory fallback")
          : "Redis + L1 memory"
        : t("Memory cục bộ", "Local memory");
    const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
    const info = node("div");
    info.append(
      node("div", "Core Cache · " + driverLabel, "fw-bold text-gray-900"),
      node(
        "div",
        t(
          "L1 memory giữ API đồng bộ; Redis L2 chia sẻ cache và invalidation giữa nhiều Node instance.",
          "L1 memory preserves the synchronous API; Redis L2 shares cache and invalidation across Node instances."
        ),
        "text-muted fs-8"
      )
    );
    toolbar.append(info);

    if (has("cache.write")) {
      const rebuildAll = node("button", t("Rebuild tất cả", "Rebuild all"), "btn btn-sm btn-primary");
      rebuildAll.type = "button";
      rebuildAll.addEventListener("click", async () => {
        if (!(await App.confirm(t("Xóa và nạp lại toàn bộ cache lõi?", "Clear and rebuild all core caches?")))) return;
        rebuildAll.disabled = true;
        try {
          const result = await request("/api/admin/core/cache/rebuild", { method: "POST", body: {} });
          App.toast(
            t("Đã rebuild cache: ", "Cache rebuilt: ") +
              (result.result?.reloaded?.length || 0) +
              t(" namespace được nạp lại.", " namespace(s) reloaded.")
          );
          await show("cache");
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          rebuildAll.disabled = false;
        }
      });
      toolbar.append(rebuildAll);
    }
    host.append(toolbar);

    host.append(
      summary([
        [t("Driver", "Driver"), driverLabel, "primary"],
        [
          "Redis",
          redis.configured
            ? redis.connected
              ? t("Đã kết nối", "Connected")
              : t("Fallback memory", "Memory fallback")
            : t("Tắt", "Disabled"),
          redis.connected ? "success" : redis.configured ? "warning" : "secondary"
        ],
        [t("L1 entries", "L1 entries"), state.totalEntries, "info"],
        [
          t("L1 hit rate", "L1 hit rate"),
          state.hitRate == null ? "—" : state.hitRate + "%",
          state.hitRate == null || state.hitRate >= 50 ? "success" : "warning"
        ]
      ])
    );

    const cacheNote = redis.configured
      ? t(
          `Redis L2: ${redis.hits || 0} hit / ${redis.misses || 0} miss · ${redis.writes || 0} write · ${redis.invalidations || 0} invalidation · latency ${redis.latencyMs ?? "—"} ms. Có ${state.namespaces} namespace L1.`,
          `Redis L2: ${redis.hits || 0} hit / ${redis.misses || 0} miss · ${redis.writes || 0} writes · ${redis.invalidations || 0} invalidations · latency ${redis.latencyMs ?? "—"} ms. There are ${state.namespaces} L1 namespaces.`
        )
      : t(
          `Đang dùng memory-only với ${state.namespaces} namespace. Bật CACHE_DRIVER=redis để chia sẻ cache giữa nhiều Node instance.`,
          `Using memory-only with ${state.namespaces} namespaces. Enable CACHE_DRIVER=redis to share cache across Node instances.`
        );
    host.append(node("div", cacheNote, "alert alert-light-primary mb-6"));

    const shell = tableShell([
      "Namespace",
      t("Entries", "Entries"),
      "TTL",
      t("Giới hạn", "Limit"),
      t("Hits / Misses", "Hits / Misses"),
      t("Hit rate", "Hit rate"),
      t("Evict / Expire", "Evict / Expire"),
      t("Thao tác", "Actions")
    ]);

    for (const item of state.items || []) {
      const tr = node("tr");
      tr.append(
        node("td", item.namespace, "fw-bold font-monospace"),
        node("td", String(item.entries)),
        node("td", ttl(item.ttlMs), "text-nowrap"),
        node("td", String(item.maxEntries)),
        node("td", item.hits + " / " + item.misses, "text-nowrap"),
        node("td", item.hitRate == null ? "—" : item.hitRate + "%"),
        node("td", item.evictions + " / " + item.expirations, "text-nowrap")
      );
      const actions = node("td");
      if (has("cache.write")) {
        actions.append(
          App.actionMenu(
            [
              {
                label: t("Rebuild namespace", "Rebuild namespace"),
                action: async () => {
                  try {
                    const result = await request("/api/admin/core/cache/rebuild", {
                      method: "POST",
                      body: { namespace: item.namespace }
                    });
                    App.toast(
                      result.result?.reloaded
                        ? t("Đã clear và nạp lại cache.", "Cache cleared and reloaded.")
                        : t("Đã clear cache; sẽ tự nạp khi dùng.", "Cache cleared; it will refill on demand.")
                    );
                    await show("cache");
                  } catch (error) {
                    App.toast(error.message, true);
                  }
                }
              }
            ],
            { label: t("Thao tác", "Actions") }
          )
        );
      } else actions.append("—");
      tr.append(actions);
      shell.body.append(tr);
    }

    host.append(shell.wrap);
  }

  async function renderRepair(force = false) {
    const state = await request("/api/admin/core/repair" + (force ? "?force=1" : ""));
    if (destroyed || current !== "repair") return;

    const toolbar = node("div", "", "d-flex flex-wrap align-items-center justify-content-between gap-3 mb-6");
    const meta = node("div");
    meta.append(
      node("div", t("Công cụ sửa chữa có kiểm soát", "Controlled repair tools"), "fw-bold text-gray-900"),
      node("div", t("Preview lúc ", "Preview at ") + fmt(state.checkedAt), "text-muted fs-8")
    );
    const refresh = node("button", t("Quét lại", "Rescan"), "btn btn-sm btn-light-primary");
    refresh.type = "button";
    refresh.addEventListener("click", async () => {
      try {
        host.replaceChildren();
        await renderRepair(true);
      } catch (error) {
        App.toast(error.message, true);
      }
    });
    toolbar.append(meta, refresh);
    host.append(toolbar);

    host.append(
      summary([
        [t("Tổng công cụ", "Tools"), state.summary.total, "primary"],
        [t("Sẵn sàng", "Ready"), state.summary.ready, "success"],
        [t("Có lỗi preview", "Preview errors"), state.summary.degraded, state.summary.degraded ? "danger" : "success"],
        [t("Candidate", "Candidates"), state.summary.candidates, state.summary.candidates ? "warning" : "success"]
      ])
    );

    host.append(
      node(
        "div",
        t(
          "Mở tab chỉ quét preview. Chỉ khi chọn Chạy công cụ và xác nhận thì hệ thống mới sửa/xóa dữ liệu. Tạo index chỉ tạo index thiếu, không drop index dư.",
          "Opening this tab only scans previews. Data changes happen only after Run + confirmation. Index repair creates missing indexes only and never drops extras."
        ),
        "alert alert-light-primary mb-6"
      )
    );

    const shell = tableShell([
      t("Công cụ", "Tool"),
      t("Risk", "Risk"),
      t("Trạng thái", "Status"),
      t("Candidate", "Candidates"),
      t("Preview", "Preview"),
      t("Thao tác", "Actions")
    ]);

    const previewText = item => {
      const p = item.preview || {};
      if (item.id === "cache_rebuild") return (p.caches || []).join(", ");
      if (item.id === "expired_auth_cleanup")
        return (
          Object.entries(p.details || {})
            .filter(([, value]) => Number(value) > 0)
            .map(([key, value]) => key + ": " + value)
            .join(" · ") || t("Không có bản ghi hết hạn", "No expired records")
        );
      if (item.id === "missing_indexes")
        return (
          t("Thiếu: ", "Missing: ") +
          Math.max(0, Number(p.candidateCount || 0) - Number(p.ttlDriftCount || 0)) +
          " · " +
          t("TTL drift: ", "TTL drift: ") +
          (p.ttlDriftCount || 0) +
          " · " +
          t("Conflict chỉ báo cáo: ", "Conflicts reported only: ") +
          (p.conflictCount || 0) +
          " · " +
          t("Index dư chỉ báo cáo: ", "Extra reported only: ") +
          (p.extraCount || 0)
        );
      if (item.id === "config_repair")
        return (
          t("Sensitive public: ", "Sensitive public: ") +
          (p.unsafePublic?.length || 0) +
          " · " +
          t("Sai type: ", "Invalid types: ") +
          (p.invalid?.length || 0)
        );
      if (item.id === "orphan_media_cleanup")
        return bytes(p.bytes || 0) + " · " + t("grace ", "grace ") + (p.graceMinutes || 60) + t(" phút", " min");
      return "—";
    };

    for (const item of state.items) {
      const tr = node("tr");
      const name = node("td");
      name.append(
        node("div", item.name, "fw-bold text-gray-900"),
        node("code", item.id, "fs-8 text-muted"),
        node("div", item.description || "", "text-muted fs-8 mt-1")
      );
      tr.append(name);

      const risk = node("td");
      risk.append(badge(item.risk, item.risk === "medium" ? "warning" : "secondary"));
      if (item.destructive) risk.append(node("div", t("Có xóa dữ liệu", "Deletes data"), "text-danger fs-8 mt-1"));
      tr.append(risk);

      const status = node("td");
      status.append(badge(item.status, item.status === "ready" ? "success" : "danger"));
      if (item.error) status.append(node("div", item.error, "text-danger fs-8 mt-1"));
      tr.append(status, node("td", item.preview?.candidateCount == null ? "—" : String(item.preview.candidateCount)));

      tr.append(node("td", previewText(item), "text-muted fs-8"));

      const actions = node("td");
      if (has("repair.write") && item.status === "ready") {
        actions.append(
          App.actionMenu(
            [
              {
                label: t("Chạy công cụ", "Run tool"),
                danger: item.destructive === true,
                action: async () => {
                  const warning = item.destructive
                    ? t(
                        "Công cụ này có thể xóa vĩnh viễn dữ liệu/file đã được xác định là hết hạn hoặc mồ côi. Tiếp tục?",
                        "This tool may permanently delete expired or orphaned data/files. Continue?"
                      )
                    : t("Chạy công cụ sửa chữa này ngay?", "Run this repair tool now?");
                  if (!(await App.confirm(warning))) return;
                  try {
                    const result = await request("/api/admin/core/repair/" + encodeURIComponent(item.id) + "/run", {
                      method: "POST",
                      body: {}
                    });
                    const changed =
                      item.id === "missing_indexes"
                        ? Number(result.created || 0) + Number(result.ttlUpdated || 0)
                        : (result.deleted ?? result.created ?? result.repaired ?? "OK");
                    App.toast(t("Repair hoàn tất: ", "Repair completed: ") + changed);
                    await show("repair");
                  } catch (error) {
                    App.toast(error.message, true);
                  }
                }
              }
            ],
            { label: t("Thao tác", "Actions") }
          )
        );
      } else actions.append("—");
      tr.append(actions);
      shell.body.append(tr);
    }

    host.append(shell.wrap);
  }

  async function renderStorage() {
    const generation = storageGeneration;
    const settings = await request("/api/admin/core/storage/settings");
    const state = await request("/api/admin/core/storage").catch(e => {
      App.toast(e.message, true);
      return { driver: settings.driver, files: "—", bytes: null, namespaces: [] };
    });
    if (destroyed || current !== "storage" || generation !== storageGeneration) return;

    host.append(
      summary([
        [t("Storage driver", "Storage driver"), state.driver, "primary"],
        [t("Tổng file", "Total files"), state.files, "info"],
        [t("Dung lượng uploads", "Upload size"), bytes(state.bytes), "success"],
        [
          t("Dung lượng đĩa đã dùng", "Disk used"),
          state.disk?.usedPercent == null ? "—" : state.disk.usedPercent + "%",
          state.disk?.usedPercent >= 90 ? "danger" : state.disk?.usedPercent >= 80 ? "warning" : "success"
        ]
      ])
    );

    const form = node("form", "", "card mb-6");
    const body = node("div", "", "card-body");
    body.append(node("h3", t("Object Storage: S3 / R2 / MinIO", "Object Storage: S3 / R2 / MinIO"), "fs-4 mb-5"));
    body.append(
      node(
        "p",
        t(
          "Sao chép giữ file local và kiểm tra checksum. Chuyển sang S3 sẽ giữ URL /uploads; object chưa có sẽ đọc local. Bucket nên dành riêng cho media công khai.",
          "Copy retains local files and verifies checksums. S3 keeps /uploads URLs and falls back to local for missing objects. Use a bucket dedicated to public media."
        ),
        "text-muted text-break"
      )
    );
    const grid = node("div", "", "row g-5");
    const inputs = {};
    for (const [field, label] of [
      ["driver", "Driver"],
      ["endpoint", "Endpoint"],
      ["region", "Region"],
      ["bucket", "Bucket"],
      ["prefix", "Prefix"],
      ["accessKey", "Access key"],
      ["secretKey", "Secret key"]
    ]) {
      const wrap = node("div", "", "col-12 col-lg-6"),
        labelEl = node("label", label, "form-label fw-semibold");
      const input = node(field === "driver" ? "select" : "input", "", "form-control");
      input.id = "storage-setting-" + field;
      labelEl.htmlFor = input.id;
      input.dataset.storageSetting = field;
      if (field === "driver")
        for (const name of ["local", "s3"]) {
          const option = node("option", name);
          option.value = name;
          input.append(option);
        }
      else {
        input.type = ["accessKey", "secretKey"].includes(field) ? "password" : "text";
        if (input.type === "password") {
          input.autocomplete = "new-password";
          input.placeholder = settings[field + "Configured"]
            ? t("Đã cấu hình; để trống để giữ", "Configured; blank keeps existing")
            : "";
        }
      }
      input.value = settings[field] || "";
      input.disabled = !has("storage.write");
      inputs[field] = input;
      wrap.append(labelEl, input);
      grid.append(wrap);
    }
    body.append(grid);
    const actions = node("div", "", "d-flex flex-wrap gap-3 mt-6");
    const save = node("button", t("Lưu cấu hình", "Save settings"), "btn btn-sm btn-primary");
    save.type = "submit";
    save.dataset.storageSave = "1";
    save.disabled = !has("storage.write");
    actions.append(save);
    if (has("storage.write"))
      actions.append(
        App.actionMenu(
          [
            {
              label: t("Kiểm tra đọc/ghi/xóa", "Test read/write/delete"),
              action: async () => {
                try {
                  await request("/api/admin/core/storage/test", { method: "POST", body: {} });
                  App.toast(t("Kết nối và đọc/ghi/xóa thành công.", "Connection and read/write/delete passed."));
                } catch (e) {
                  App.toast(e.message, true);
                }
              }
            },
            {
              label: t("Xem trước và sao chép local", "Preview and copy local"),
              action: async () => {
                try {
                  const preview = await request("/api/admin/core/storage/copy-preview");
                  if (
                    !(await App.confirm(
                      t("Sao chép ", "Copy ") +
                        preview.files +
                        t(
                          " file (giữ local, không ghi đè xung đột)?",
                          " files (retain local; do not overwrite conflicts)?"
                        )
                    ))
                  )
                    return;
                  const job = await request("/api/admin/core/storage/copy", {
                    method: "POST",
                    body: { version: preview.version }
                  });
                  App.toast(
                    t(
                      "Đã tạo tác vụ sao chép. Theo dõi tại Hàng đợi nền / System Tasks. ID: ",
                      "Copy queued. Track it in Background Queue / System Tasks. ID: "
                    ) + job._id
                  );
                } catch (e) {
                  App.toast(e.message, true);
                }
              }
            }
          ],
          { label: t("Thao tác", "Actions") }
        )
      );
    body.append(actions);
    form.append(body);
    host.append(form);
    let dirty = false;
    form.addEventListener("input", () => {
      dirty = true;
    });
    form.addEventListener("change", () => {
      dirty = true;
    });
    const refreshStorage = () => {
      if (!destroyed && current === "storage" && !dirty && !save.disabled) show("storage");
    };
    App.socket?.on("core:storage", refreshStorage);
    App.socket?.on("connect", refreshStorage);
    activeCleanup = () => {
      App.socket?.off("core:storage", refreshStorage);
      App.socket?.off("connect", refreshStorage);
    };
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!has("storage.write")) return;
      if (
        inputs.driver.value !== settings.driver &&
        !(await App.confirm(
          t(
            "Đổi driver lưu trữ? Kiểm tra kết nối sẽ chạy trước khi lưu.",
            "Change storage driver? Connection checks run before saving."
          )
        ))
      )
        return;
      save.disabled = true;
      try {
        await request("/api/admin/core/storage/settings", {
          method: "PUT",
          body: {
            version: settings.version,
            ...Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]))
          }
        });
        App.toast(t("Đã lưu Storage.", "Storage saved."));
        await show("storage");
      } catch (e) {
        App.toast(e.message, true);
        save.disabled = false;
      } finally {
        inputs.accessKey.value = "";
        inputs.secretKey.value = "";
      }
    });

    const namespaceShell = tableShell([
      t("Namespace", "Namespace"),
      t("Số file", "Files"),
      t("Dung lượng", "Size"),
      t("Tỷ lệ", "Share"),
      t("Thao tác", "Actions")
    ]);
    host.append(namespaceShell.wrap);

    const detailsHost = node("div", "", "mt-6");
    host.append(detailsHost);

    async function showFiles(namespace) {
      detailsHost.replaceChildren();
      const result = await request(
        "/api/admin/core/storage/files?namespace=" + encodeURIComponent(namespace) + "&limit=100"
      );
      if (destroyed || current !== "storage" || generation !== storageGeneration) return;

      const card = node("div", "", "card border border-gray-200");
      const body = node("div", "", "card-body p-5");
      body.append(
        node("h3", t("File trong ", "Files in ") + result.namespace, "fs-4 fw-bold mb-4"),
        node(
          "div",
          t(
            "Danh sách tối đa 100 file mới nhất. Xóa file vẫn thực hiện tại module sở hữu để tránh tạo tham chiếu mồ côi.",
            "Up to 100 files are shown. Deletion remains in the owning module to avoid orphaned references."
          ),
          "text-muted fs-7 mb-4"
        )
      );
      const shell = tableShell([t("Tên file", "File"), t("Dung lượng", "Size"), t("Cập nhật", "Modified"), "URL"]);
      for (const item of result.items) {
        const tr = node("tr");
        tr.append(
          node("td", item.name, "fw-semibold text-break"),
          node("td", bytes(item.bytes)),
          node("td", fmt(item.modifiedAt), "text-nowrap")
        );
        const urlCell = node("td");
        const link = node("a", item.url, "link-primary text-break fs-7");
        link.href = item.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        urlCell.append(link);
        tr.append(urlCell);
        shell.body.append(tr);
      }
      if (!result.items.length) {
        const tr = node("tr");
        const td = node(
          "td",
          t("Namespace này chưa có file.", "This namespace has no files."),
          "text-center text-muted py-6"
        );
        td.colSpan = 4;
        tr.append(td);
        shell.body.append(tr);
      }
      body.append(shell.wrap);
      card.append(body);
      detailsHost.append(card);
    }

    for (const item of state.namespaces || []) {
      const tr = node("tr");
      const share = state.bytes ? Math.round((item.bytes / state.bytes) * 1000) / 10 : 0;
      tr.append(
        node("td", item.namespace, "fw-bold font-monospace"),
        node("td", String(item.files)),
        node("td", bytes(item.bytes)),
        node("td", share + "%")
      );
      const actions = node("td");
      const open = node("button", t("Xem file", "View files"), "btn btn-sm btn-light-primary");
      open.type = "button";
      open.addEventListener("click", () => showFiles(item.namespace).catch(error => App.toast(error.message, true)));
      actions.append(open);
      tr.append(actions);
      namespaceShell.body.append(tr);
    }

    if (!(state.namespaces || []).length) {
      const tr = node("tr");
      const td = node("td", t("Chưa có dữ liệu upload.", "No uploaded data yet."), "text-center text-muted py-8");
      td.colSpan = 5;
      tr.append(td);
      namespaceShell.body.append(tr);
    }
  }

  async function renderRetention() {
    const items = await request("/api/admin/core/retention");
    if (destroyed || current !== "retention") return;

    const totalCandidates = items.reduce((sum, item) => sum + Number(item.candidateCount || 0), 0);
    const totalBytes = items.reduce((sum, item) => sum + Number(item.estimatedBytes || 0), 0);
    const shortest = items.reduce((min, item) => Math.min(min, Number(item.days) || 3650), 3650);
    const longest = items.reduce((max, item) => Math.max(max, Number(item.days) || 0), 0);

    host.append(
      summary([
        [t("Nhóm dữ liệu", "Data groups"), items.length, "primary"],
        [t("Bản ghi/file chờ dọn", "Cleanup candidates"), totalCandidates, totalCandidates ? "warning" : "success"],
        [t("Ước tính có thể giải phóng", "Estimated reclaimable"), bytes(totalBytes), totalBytes ? "info" : "success"],
        [t("Khoảng lưu giữ", "Retention range"), shortest + "–" + longest + "d", "primary"]
      ])
    );

    host.append(
      node(
        "div",
        t(
          "Retention Manager là nguồn cấu hình số ngày lưu giữ duy nhất. Các Cron cleanup cũ vẫn giữ lịch chạy nhưng lấy số ngày từ đây. Dung lượng có thể giải phóng là ước tính theo dữ liệu hiện tại.",
          "Retention Manager is the single source of truth for retention days. Existing cleanup Cron jobs keep their schedules but read retention days from here. Reclaimable storage is an estimate based on current data."
        ),
        "alert alert-light-primary mb-6"
      )
    );

    const shell = tableShell([
      t("Dữ liệu", "Data"),
      t("Lưu giữ", "Retention"),
      t("Ngưỡng xóa", "Cutoff"),
      t("Chờ dọn", "Candidates"),
      t("Ước tính", "Estimate"),
      t("Scheduler", "Scheduler"),
      t("Thao tác", "Actions")
    ]);

    const labels = {
      backups: t("Bản sao lưu", "Backups"),
      audit: t("Nhật ký quản trị", "Audit logs"),
      analytics: t("Thống kê truy cập", "Analytics"),
      emails: t("Lịch sử email", "Email history"),
      systemLogs: t("Log hệ thống", "System logs"),
      coreEvents: t("Core Events", "Core Events"),
      systemTasks: t("System Tasks", "System Tasks"),
      securityDefense: t("Sự kiện phòng thủ", "Security defense events"),
      userActivity: t("Hoạt động bảo mật user", "User security activity")
    };

    for (const item of items) {
      const tr = node("tr");
      const identity = node("td");
      identity.append(
        node("div", labels[item.key] || item.label || item.key, "fw-bold"),
        node("code", item.key, "fs-8 text-muted")
      );
      tr.append(identity);

      const retentionCell = node("td");
      const daysInput = input("number");
      daysInput.value = String(item.days);
      daysInput.min = "1";
      daysInput.max = "3650";
      daysInput.className = "form-control form-control-sm";
      daysInput.style.width = "105px";
      daysInput.disabled = !has("retention.write");
      const daysWrap = node("div", "", "d-flex align-items-center gap-2");
      daysWrap.append(daysInput, node("span", t("ngày", "days"), "text-muted fs-7"));
      retentionCell.append(daysWrap);
      tr.append(
        retentionCell,
        node("td", fmt(item.cutoff), "text-nowrap"),
        node("td", String(item.candidateCount || 0)),
        node("td", bytes(item.estimatedBytes || 0))
      );

      const scheduler = node("td");
      if (item.scheduler) {
        const time = item.scheduler.schedule?.time || "—";
        const timezone = item.scheduler.schedule?.timezone || "UTC";
        scheduler.append(
          badge(
            (item.scheduler.enabled ? t("Bật", "Enabled") : t("Tắt", "Disabled")) + " · " + time,
            item.scheduler.enabled ? "success" : "secondary"
          ),
          node("div", timezone, "text-muted fs-8 mt-1")
        );
      } else {
        scheduler.append(badge(t("Chưa có job", "No job"), "warning"));
      }
      tr.append(scheduler);

      const actions = node("td");
      if (has("retention.write")) {
        actions.append(
          App.actionMenu(
            [
              {
                label: t("Lưu số ngày", "Save retention"),
                action: async () => {
                  const value = Number(daysInput.value);
                  if (!Number.isInteger(value) || value < 1 || value > 3650) {
                    App.toast(t("Số ngày phải từ 1 đến 3650.", "Retention must be between 1 and 3650 days."), true);
                    return;
                  }
                  try {
                    await request("/api/admin/core/retention/" + encodeURIComponent(item.key), {
                      method: "PUT",
                      body: { days: value }
                    });
                    App.toast(t("Đã cập nhật thời gian lưu giữ.", "Retention updated."));
                    await show("retention");
                  } catch (error) {
                    App.toast(error.message, true);
                  }
                }
              },
              { divider: true },
              {
                label: t("Dọn ngay dữ liệu cũ", "Clean old data now"),
                danger: true,
                action: async () => {
                  const ok = await App.confirm(
                    t(
                      "Xóa vĩnh viễn dữ liệu của nhóm này cũ hơn thời hạn lưu giữ hiện tại?",
                      "Permanently delete data in this group older than the current retention period?"
                    )
                  );
                  if (!ok) return;
                  try {
                    const result = await request("/api/admin/core/retention/" + encodeURIComponent(item.key) + "/run", {
                      method: "POST",
                      body: {}
                    });
                    const deleted =
                      typeof result?.deleted === "number"
                        ? result.deleted
                        : result?.deleted && typeof result.deleted === "object"
                          ? Object.values(result.deleted).reduce((sum, value) => sum + Number(value || 0), 0)
                          : 0;
                    App.toast(t("Đã dọn dữ liệu cũ: ", "Old data cleaned: ") + deleted);
                    await show("retention");
                  } catch (error) {
                    App.toast(error.message, true);
                  }
                }
              }
            ],
            { label: t("Thao tác", "Actions") }
          )
        );
      } else actions.append("—");
      tr.append(actions);
      shell.body.append(tr);
    }

    host.append(shell.wrap);
  }

  async function renderMigrations() {
    const items = await request("/api/admin/core/migrations");
    if (destroyed || current !== "migrations") return;
    const pending = items.filter(item => item.status !== "applied").length;
    const failed = items.filter(item => ["failed", "interrupted"].includes(item.status)).length;
    const drift = items.filter(item => item.drift).length;
    host.append(
      summary([
        [t("Tổng migration", "Total migrations"), items.length],
        [t("Chờ áp dụng", "Pending"), pending, "warning"],
        [t("Thất bại", "Failed"), failed, "danger"],
        [t("Checksum lệch", "Checksum drift"), drift, drift ? "danger" : "success"]
      ])
    );

    if (has("migrations.write")) {
      const toolbar = node("div", "", "d-flex flex-wrap gap-2 justify-content-end mb-5");
      const apply = node(
        "button",
        t("Áp dụng migration đang chờ", "Apply pending migrations"),
        "btn btn-sm btn-primary"
      );
      const rollback = node(
        "button",
        t("Rollback migration cuối", "Rollback last migration"),
        "btn btn-sm btn-light-danger"
      );
      toolbar.append(apply, rollback);
      host.append(toolbar);
      apply.addEventListener("click", async () => {
        try {
          await request("/api/admin/core/migrations/apply", { method: "POST", body: {} });
          App.toast(t("Migration đã được áp dụng.", "Migrations applied."));
          await show("migrations");
        } catch (error) {
          App.toast(error.message, true);
        }
      });
      rollback.addEventListener("click", async () => {
        if (
          !(await App.confirm(t("Rollback migration đã áp dụng gần nhất?", "Rollback the latest applied migration?")))
        )
          return;
        try {
          const last = [...items]
            .filter(
              item =>
                item.status === "applied" ||
                (["failed", "interrupted"].includes(item.status) && item.direction === "down")
            )
            .sort((a, b) => b.id.localeCompare(a.id))[0];
          let confirmation = "";
          if (last && (!last.rollbackSafe || last.status !== "applied")) {
            const expected = (last.status === "applied" ? "ROLLBACK " : "RECOVER ") + last.id;
            confirmation = await App.prompt(
              t(
                "Dừng các worker và đối soát dữ liệu trước. Nhập: ",
                "Stop workers and review partial effects first. Enter: "
              ) + expected
            );
            if (confirmation !== expected) return;
          }
          await request("/api/admin/core/migrations/rollback-last", { method: "POST", body: { confirmation } });
          App.toast(t("Đã rollback migration.", "Migration rolled back."));
          await show("migrations");
        } catch (error) {
          App.toast(error.message, true);
        }
      });
    }

    const shell = tableShell([
      "Migration",
      t("Mô tả", "Description"),
      t("Trạng thái", "Status"),
      t("Thời gian chạy", "Execution"),
      t("Checksum", "Checksum"),
      t("Thao tác", "Actions")
    ]);
    for (const item of items) {
      const tr = node("tr");
      tr.append(node("td", item.id, "fw-bold font-monospace fs-7"), node("td", item.description || "—"));
      const state = node("td");
      state.append(
        badge(
          item.drift ? "drift" : item.status,
          item.drift
            ? "danger"
            : item.status === "applied"
              ? "success"
              : item.status === "failed"
                ? "danger"
                : "warning"
        )
      );
      if (item.error) state.append(node("div", item.error, "text-danger fs-8 mt-1"));
      state.append(node("div", item.compatibility || "unknown", "text-muted fs-8 mt-1"));
      if (item.workerId)
        state.append(node("div", item.workerId + " · " + (item.leaseUntil || ""), "text-muted fs-8 mt-1"));
      tr.append(
        state,
        node("td", item.executionMs ? item.executionMs + " ms" : "—"),
        node("td", item.checksum.slice(0, 12) + "…", "font-monospace fs-8")
      );
      const actions = node("td");
      if (
        has("migrations.write") &&
        !item.drift &&
        ["pending", "failed", "interrupted"].includes(item.status) &&
        item.direction !== "down"
      ) {
        const button = node("button", t("Áp dụng", "Apply"), "btn btn-sm btn-light-primary");
        button.addEventListener("click", async () => {
          try {
            let confirmation = "";
            if (item.status !== "pending" || item.compatibility !== "backward-compatible") {
              const expected = (item.status === "pending" ? "MIGRATE " : "RECOVER ") + item.id;
              confirmation = await App.prompt(
                t(
                  "Dừng các worker và đối soát dữ liệu trước. Nhập: ",
                  "Stop workers and review partial effects first. Enter: "
                ) + expected
              );
              if (confirmation !== expected) return;
            }
            await request("/api/admin/core/migrations/apply", { method: "POST", body: { id: item.id, confirmation } });
            App.toast(t("Migration đã được áp dụng.", "Migration applied."));
            await show("migrations");
          } catch (error) {
            App.toast(error.message, true);
          }
        });
        actions.append(button);
      } else actions.append("—");
      tr.append(actions);
      shell.body.append(tr);
    }
    host.append(shell.wrap);
  }

  async function renderFeatures() {
    const items = await request("/api/admin/core/features");
    if (destroyed || current !== "features") return;
    host.append(
      summary([
        [t("Tổng flags", "Total flags"), items.length],
        [t("Đang bật", "Enabled"), items.filter(item => item.enabled).length, "success"],
        [t("Đang tắt", "Disabled"), items.filter(item => !item.enabled).length, "secondary"],
        [
          t("Rollout một phần", "Partial rollout"),
          items.filter(item => item.enabled && item.rollout < 100).length,
          "warning"
        ]
      ])
    );

    let editing = null;
    let editFn = null;
    if (has("features.write")) {
      const card = node("div", "", "card border border-gray-200 mb-6");
      const body = node("div", "", "card-body p-5");
      const form = document.createElement("form");
      const grid = node("div", "", "row g-4");
      const key = input();
      key.required = true;
      key.placeholder = "new-profile-ui";
      const name = input();
      name.required = true;
      const description = document.createElement("textarea");
      description.className = "form-control";
      description.rows = 2;
      const rollout = input("number");
      rollout.min = "0";
      rollout.max = "100";
      rollout.value = "100";
      const enabled = input("checkbox");
      enabled.className = "form-check-input";
      const enabledWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid mt-8");
      enabledWrap.append(enabled, node("span", t("Bật feature", "Feature enabled"), "form-check-label fw-semibold"));
      const roles = input();
      roles.placeholder = "admin, moderator, beta-tester";
      const users = document.createElement("textarea");
      users.className = "form-control";
      users.rows = 2;
      users.placeholder = t(
        "Mỗi User ID một dòng hoặc cách nhau bằng dấu phẩy",
        "User IDs separated by newline or comma"
      );
      grid.append(
        field("Key", key),
        field(t("Tên", "Name"), name),
        field(t("Mô tả", "Description"), description, "col-12"),
        field(t("Rollout (%)", "Rollout (%)"), rollout, "col-md-4"),
        field(t("Role được phép", "Allowed roles"), roles, "col-md-8"),
        field(t("User được ưu tiên bật", "Explicit users"), users, "col-12"),
        (() => {
          const col = node("div", "", "col-12");
          col.append(enabledWrap);
          return col;
        })()
      );
      form.append(grid);
      const actions = node("div", "", "d-flex justify-content-end gap-2 mt-5");
      const cancel = node("button", t("Hủy chỉnh sửa", "Cancel edit"), "btn btn-sm btn-light d-none");
      cancel.type = "button";
      const save = node("button", t("Lưu flag", "Save flag"), "btn btn-sm btn-primary");
      save.type = "submit";
      actions.append(cancel, save);
      form.append(actions);
      body.append(form);
      card.append(body);
      host.append(card);

      const clear = () => {
        editing = null;
        key.disabled = false;
        key.value = "";
        name.value = "";
        description.value = "";
        rollout.value = "100";
        roles.value = "";
        users.value = "";
        enabled.checked = false;
        cancel.classList.add("d-none");
        save.textContent = t("Lưu flag", "Save flag");
      };
      editFn = item => {
        editing = item.key;
        key.value = item.key;
        key.disabled = true;
        name.value = item.name || "";
        description.value = item.description || "";
        rollout.value = String(item.rollout ?? 100);
        roles.value = (item.roles || []).join(", ");
        users.value = (item.users || []).join("\n");
        enabled.checked = item.enabled === true;
        cancel.classList.remove("d-none");
        save.textContent = t("Cập nhật flag", "Update flag");
        form.scrollIntoView({ behavior: "smooth", block: "start" });
      };
      cancel.addEventListener("click", clear);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          const flagKey = editing || key.value.trim();
          await request("/api/admin/core/features/" + encodeURIComponent(flagKey), {
            method: "PUT",
            body: {
              name: name.value.trim(),
              description: description.value.trim(),
              enabled: enabled.checked,
              rollout: Number(rollout.value),
              roles: roles.value
                .split(",")
                .map(value => value.trim())
                .filter(Boolean),
              users: users.value
                .split(/[\n,]+/)
                .map(value => value.trim())
                .filter(Boolean)
            }
          });
          App.toast(t("Đã lưu feature flag.", "Feature flag saved."));
          await show("features");
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          save.disabled = false;
        }
      });
    }

    const shell = tableShell([
      t("Feature", "Feature"),
      t("Trạng thái", "Status"),
      "Rollout",
      t("Role", "Roles"),
      t("Cập nhật", "Updated"),
      t("Thao tác", "Actions")
    ]);
    for (const item of items) {
      const tr = node("tr");
      const identity = node("td");
      identity.append(
        node("div", item.name, "fw-bold"),
        node("code", item.key, "fs-8"),
        node("div", item.description || "", "text-muted fs-8 mt-1")
      );
      tr.append(identity);
      const status = node("td");
      status.append(
        badge(item.enabled ? t("Bật", "Enabled") : t("Tắt", "Disabled"), item.enabled ? "success" : "secondary")
      );
      tr.append(
        status,
        node("td", item.rollout + "%"),
        node("td", (item.roles || []).join(", ") || t("Tất cả", "All")),
        node("td", fmt(item.updatedAt))
      );
      const actions = node("td");
      if (has("features.write")) {
        actions.append(
          App.actionMenu(
            [
              { label: t("Sửa", "Edit"), action: () => editFn?.(item) },
              { divider: true },
              {
                label: t("Xóa", "Delete"),
                danger: true,
                action: async () => {
                  if (
                    !(await App.confirm(t("Đưa feature flag này vào thùng rác?", "Move this feature flag to trash?")))
                  )
                    return;
                  try {
                    await request("/api/admin/core/features/" + encodeURIComponent(item.key), { method: "DELETE" });
                    App.toast(t("Đã đưa feature flag vào thùng rác.", "Feature flag moved to trash."));
                    await show("features");
                  } catch (error) {
                    App.toast(error.message, true);
                  }
                }
              }
            ],
            { label: t("Thao tác", "Actions") }
          )
        );
      } else actions.append("—");
      tr.append(actions);
      shell.body.append(tr);
    }
    host.append(shell.wrap);
  }

  async function renderIncidents() {
    const toolbar = node("div", "", "d-flex flex-wrap align-items-end gap-3 mb-5");
    const status = document.createElement("select");
    status.className = "form-select form-select-sm w-auto";
    for (const [value, label] of [
      ["", t("Tất cả trạng thái", "All statuses")],
      ["open", t("Đang mở", "Open")],
      ["resolved", t("Đã xử lý", "Resolved")],
      ["ignored", t("Bỏ qua", "Ignored")]
    ]) {
      const option = node("option", label);
      option.value = value;
      status.append(option);
    }
    const severity = document.createElement("select");
    severity.className = "form-select form-select-sm w-auto";
    for (const [value, label] of [
      ["", t("Mọi mức độ", "All severities")],
      ["critical", "Critical"],
      ["error", "Error"],
      ["warning", "Warning"]
    ]) {
      const option = node("option", label);
      option.value = value;
      severity.append(option);
    }
    const refresh = node("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light-primary");
    toolbar.append(status, severity, refresh);
    host.append(toolbar);

    const summaryHost = node("div");
    host.append(summaryHost);

    const shell = tableShell([
      t("Sự cố", "Incident"),
      t("Mức độ", "Severity"),
      t("Trạng thái", "Status"),
      t("Số lần", "Count"),
      t("Lần cuối", "Last seen"),
      t("Chi tiết", "Details"),
      t("Thao tác", "Actions")
    ]);
    host.append(shell.wrap);

    let page = 1;
    let rows = 0;
    let total = 0;

    const color = value => ({ critical: "danger", error: "warning", warning: "info" })[value] || "secondary";

    const add = item => {
      const tr = node("tr");
      tr.dataset.incidentId = item._id;
      const focusIncident = new URLSearchParams(location.search).get("focus");
      if (focusIncident && item._id === focusIncident) tr.classList.add("table-active");
      const title = node("td");
      title.append(
        node("div", item.title, "fw-bold text-break"),
        node("small", item.fingerprint.slice(0, 12) + "…", "text-muted font-monospace")
      );
      tr.append(title);
      const severityCell = node("td");
      severityCell.append(badge(item.severity, color(item.severity)));
      const statusCell = node("td");
      statusCell.append(
        badge(item.status, item.status === "open" ? "danger" : item.status === "resolved" ? "success" : "secondary")
      );
      tr.append(
        severityCell,
        statusCell,
        node("td", String(item.count)),
        node("td", fmt(item.lastSeenAt), "text-nowrap")
      );

      const detailsCell = node("td");
      const details = document.createElement("details");
      const detailsSummary = node("summary", t("Xem mẫu lỗi", "View sample"), "text-primary cursor-pointer fs-7");
      const pre = node("pre", JSON.stringify(item.sample || {}, null, 2), "bg-light rounded p-3 mt-2 mb-0 fs-8");
      pre.style.whiteSpace = "pre-wrap";
      pre.style.maxWidth = "520px";
      pre.style.maxHeight = "260px";
      pre.style.overflow = "auto";
      details.append(detailsSummary, pre);
      detailsCell.append(details);
      tr.append(detailsCell);

      const actions = node("td");
      if (has("incidents.write")) {
        const menu = [];
        if (item.status !== "resolved")
          menu.push({ label: t("Đánh dấu đã xử lý", "Resolve"), action: () => changeIncident(item._id, "resolved") });
        if (item.status !== "ignored")
          menu.push({ label: t("Bỏ qua", "Ignore"), action: () => changeIncident(item._id, "ignored") });
        if (item.status !== "open")
          menu.push({ label: t("Mở lại", "Reopen"), action: () => changeIncident(item._id, "open") });
        actions.append(App.actionMenu(menu, { label: t("Thao tác", "Actions") }));
      } else actions.append("—");
      tr.append(actions);
      shell.body.append(tr);
      rows += 1;
    };

    async function load(reset) {
      if (reset) {
        page = 1;
        rows = 0;
        shell.body.replaceChildren();
      }
      const result = await request(
        "/api/admin/core/incidents?page=" +
          page +
          "&limit=10&status=" +
          encodeURIComponent(status.value) +
          "&severity=" +
          encodeURIComponent(severity.value)
      );
      if (destroyed || current !== "incidents") return;
      total = result.total;
      summaryHost.replaceChildren(
        summary([
          [t("Đang mở", "Open"), result.summary.open, result.summary.open ? "danger" : "success"],
          ["Critical", result.summary.critical, result.summary.critical ? "danger" : "success"],
          [t("Theo bộ lọc", "Filtered"), result.total, "primary"],
          [t("Đã tải", "Loaded"), Math.min(rows + result.items.length, result.total), "info"]
        ])
      );
      result.items.forEach(add);
    }

    async function changeIncident(id, next) {
      try {
        await request("/api/admin/core/incidents/" + id, { method: "PATCH", body: { status: next } });
        App.toast(t("Đã cập nhật sự cố.", "Incident updated."));
        await load(true);
      } catch (error) {
        App.toast(error.message, true);
      }
    }

    await load(true);
    const infinite = App.infiniteTable({
      target: shell.body,
      threshold: 0.7,
      hasMore: () => rows < total,
      loadMore: async () => {
        page += 1;
        await load(false);
      }
    });
    const reload = () => load(true).catch(error => App.toast(error.message, true));
    status.addEventListener("change", reload);
    severity.addEventListener("change", reload);
    refresh.addEventListener("click", reload);
    activeCleanup = () => infinite.destroy();
  }

  async function show(id) {
    if (destroyed) return;
    cleanup();
    setActive(id);
    host.replaceChildren();
    try {
      if (id === "permissions") await renderPermissions();
      else if (id === "credentials") {
        const dispose = await window.renderCredentials(host, vi, has, () => !destroyed && current === "credentials");
        if (destroyed || current !== id || !host.isConnected) dispose?.();
        else activeCleanup = dispose;
      } else if (id === "transfer")
        activeCleanup = await window.renderDataTransfer(host, vi, has, () => !destroyed && current === "transfer");
      else if (id === "trash")
        activeCleanup = await window.renderTrash(host, vi, has, () => !destroyed && current === "trash");
      else if (id === "api")
        activeCleanup = await window.renderApiManagement(host, vi, has, () => !destroyed && current === "api");
      else if (id === "webhooks")
        activeCleanup = await window.renderWebhooks(host, vi, has, () => !destroyed && current === "webhooks");
      else if (id === "jobs") await renderJobs();
      else if (id === "modules") await renderModules();
      else if (id === "cache") await renderCache();
      else if (id === "database") await renderDatabase();
      else if (id === "repair") await renderRepair();
      else if (id === "storage") await renderStorage();
      else if (id === "retention") await renderRetention();
      else if (id === "migrations") await renderMigrations();
      else if (id === "features") await renderFeatures();
      else if (id === "incidents") await renderIncidents();
    } catch (error) {
      if (!destroyed) {
        App.toast(error.message, true);
        host.append(
          node(
            "div",
            t("Không thể tải dữ liệu nền tảng lõi.", "Unable to load core platform data."),
            "alert alert-light-danger"
          )
        );
      }
    }
  }

  if (!tabs.length) {
    host.append(
      node(
        "div",
        t("Bạn chưa được cấp quyền xem nền tảng lõi.", "You do not have access to the core platform."),
        "alert alert-light-warning"
      )
    );
  } else {
    const requestedCoreTab = new URLSearchParams(location.search).get("coreTab");
    await show(tabs.some(([id]) => id === requestedCoreTab) ? requestedCoreTab : tabs[0][0]);
  }

  return () => {
    destroyed = true;
    cleanup();
  };
};
