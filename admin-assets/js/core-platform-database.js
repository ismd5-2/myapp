"use strict";

window.renderCoreDatabase = async ({
  badge,
  bytes,
  fmt,
  has,
  host,
  input,
  node,
  request,
  summary,
  tableShell,
  isActive,
  onCleanup
}) => {
  const toolbar = node("div", "", "d-flex flex-wrap gap-3 mb-5");
  const refresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
  refresh.dataset.databaseRefresh = "1";
  toolbar.append(refresh);
  if (has("repair.write")) {
    const repairButton = node("button", App.t("frontend.core_platform.repair_indexes"), "btn btn-sm btn-primary");
    repairButton.dataset.databaseRepair = "1";
    repairButton.addEventListener("click", () =>
      App.navigate("/admin?tab=core&coreTab=repair&repairTool=missing_indexes")
    );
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
  const valid = () => !disposed && isActive();
  const clearTables = () => {
    tableCleanup.forEach(fn => fn());
    tableCleanup = [];
  };
  const smallTable = (tableId, headers, items, cells, options = {}) => {
    const shell = tableShell(headers);
    const container = node("div");
    container.append(shell.wrap);
    const pager = App.ui.snapshotTable({
      tableId,
      target: shell.body,
      items,
      isActive: valid,
      ...options,
      append: (rows, { target }) => {
        rows.forEach(item => {
          const tr = node("tr");
          cells(item).forEach(value => {
            const td = node("td", "", "fs-7 text-break");
            td.append(value instanceof Node ? value : String(value ?? "—"));
            tr.append(td);
          });
          target.append(tr);
        });
      }
    });
    tableCleanup.push(() => pager.destroy());
    return { wrap: container, pager };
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
      node("span", App.t("frontend.core_platform.measured") + fmt(state.checkedAt), "text-muted fs-7")
    );
    resultHost.append(stamp);
    const total = state.totals;
    resultHost.append(
      summary([
        [
          App.t("frontend.core_platform.mongodb_connection"),
          state.connection.connected ? String(state.connection.pingMs ?? "—") + " ms" : App.t("activity.offline"),
          state.connection.connected ? "success" : "danger"
        ],
        [App.t("frontend.core_platform.documents"), total?.documents ?? "—"],
        [App.t("frontend.core_platform.storage_size"), total ? bytes(total.storageBytes) : "—", "info"],
        [App.t("frontend.core_platform.index_size"), total ? bytes(total.indexBytes) : "—", "warning"]
      ])
    );
    resultHost.append(
      node(
        "p",
        App.t("frontend.core_platform.samples_every_5_minutes_hourly_history_for_30_days_document_count"),
        "text-muted fs-7"
      )
    );
    const ops = state.operations;
    const operationBox = node("div");
    if (ops.available) {
      operationBox.append(
        node(
          "p",
          App.t("frontend.core_platform.current_available_connections") +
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
            App.t("frontend.core_platform.operations_second_average_between_samples") +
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
            App.t("frontend.core_platform.waiting_for_a_second_sample_to_calculate_operations_second"),
            "text-muted"
          )
        );
    } else
      operationBox.append(
        node(
          "p",
          App.t("frontend.core_platform.serverstatus_unavailable") +
            ops.reason +
            App.t("frontend.core_platform.the_dashboard_still_works_with_existing_database_read_privileges"),
          "text-muted"
        )
      );
    operationBox.append(
      node(
        "p",
        App.t("frontend.core_platform.slow_query_profiler_data_is_not_collected_the_dashboard_does_not_"),
        "text-muted fs-7 mb-0"
      )
    );
    resultHost.append(card(App.t("frontend.core_platform.operation_connection_health"), operationBox));
    const indexes = state.indexes;
    const indexBox = node("div");
    if (indexes) {
      indexBox.append(
        summary([
          [App.t("frontend.core_platform.missing_repairable"), indexes.candidateCount],
          [App.t("frontend.core_platform.ttl_drift"), indexes.ttlDriftCount, "warning"],
          [App.t("frontend.core_platform.conflicts"), indexes.conflictCount, "danger"],
          [App.t("frontend.core_platform.extra_indexes_preserved"), indexes.extraCount, "info"]
        ])
      );
      indexBox.append(
        smallTable(
          "admin.database-health-indexes",
          [
            App.t("frontend.core_platform.model_collection"),
            App.t("frontend.core_platform.missing"),
            "TTL",
            App.t("frontend.core_platform.conflict"),
            App.t("frontend.core_platform.extra"),
            App.t("login_security.state")
          ],
          indexes.models,
          item => [
            item.name + (item.collection ? " / " + item.collection : ""),
            item.missing,
            item.ttlDrift,
            item.conflicts,
            item.extra,
            item.error ? App.t("frontend.core_platform.check_unavailable") : "—"
          ],
          { searchText: item => [item.name, item.collection].join(" ") }
        ).wrap
      );
    } else indexBox.append(node("p", App.t("frontend.core_platform.index_inspection_unavailable")));
    resultHost.append(card(App.t("frontend.core_platform.index_health"), indexBox));
    const filter = input("search");
    filter.className = "form-control form-control-sm mb-4";
    filter.placeholder = App.t("frontend.core_platform.search_collections");
    filter.dataset.databaseHealthSearch = "1";
    filter.setAttribute("aria-label", filter.placeholder);
    filter.value = searchValue;
    const collectionsBox = node("div");
    const collections = smallTable(
      "admin.database-health-collections",
      [
        "Collection",
        "Documents",
        App.t("frontend.core_platform.data"),
        "Storage",
        "Index",
        App.t("frontend.core_platform.index_details")
      ],
      state.collections,
      item => {
        const details = node("details");
        details.open = expanded.has(item.name);
        details.addEventListener("toggle", () => {
          if (details.isConnected) {
            if (details.open) expanded.add(item.name);
            else expanded.delete(item.name);
          }
        });
        const title = node(
          "summary",
          item.available === false ? item.reason : App.t("frontend.core_platform.view"),
          "text-primary"
        );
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
      },
      { search: false, searchText: item => item.name, query: { q: searchValue } }
    );
    filter.addEventListener("input", () => {
      searchValue = filter.value;
      void collections.pager.reload({ q: searchValue.trim() });
    });
    collectionsBox.append(filter, collections.wrap);
    resultHost.append(card(App.t("frontend.core_platform.collection_index_size"), collectionsBox));
    const trend = node("div");
    trend.append(
      node(
        "p",
        state.growth
          ? App.t("frontend.core_platform.compared_with_the_sample_around_24_hours_ago") +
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
          : App.t("frontend.core_platform.at_least_24_hours_of_history_is_needed_to_calculate_growth"),
        "text-muted fs-7"
      )
    );
    const daily = new Map();
    (state.history || []).forEach(item => daily.set(App.siteTime.formatDate(item.measuredAt), item));
    trend.append(
      smallTable(
        "admin.database-health-trend",
        [App.t("frontend.core_platform.daily_sample"), "Documents", "Storage", "Index"],
        [...daily.values()].reverse(),
        item => [
          fmt(item.measuredAt),
          item.totals.documents,
          bytes(item.totals.storageBytes),
          bytes(item.totals.indexBytes)
        ],
        { searchText: item => [fmt(item.measuredAt), item.measuredAt].join(" ") }
      ).wrap
    );
    resultHost.append(card(App.t("frontend.core_platform.growth_trend_30_days"), trend));
    if (state.warnings.length)
      resultHost.append(
        card(
          App.t("frontend.core_platform.incomplete_metrics"),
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
  const stopFeed = App.watchAdminFeed?.("database", onReconnect);
  App.socket?.on("connect", onReconnect);
  onCleanup(() => {
    disposed = true;
    clearTables();
    stopFeed?.();
    App.socket?.off("core:database-health", onSnapshot);
    App.socket?.off("connect", onReconnect);
  });
  refresh.addEventListener("click", () => reload(true).catch(error => App.toast(error.message, true)));
  await reload();
};
