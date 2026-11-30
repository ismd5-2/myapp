"use strict";
(() => {
  window.AdminModuleRegistry.define("android", ctx => {
    const t = key => App.t(`android_agent.${key}`);
    const base = "/api/admin/android-devices";
    let disposed = false,
      generation = 0,
      selected = null,
      snapshot = null,
      frame = null;
    let infinite = null,
      historyInfinite = null,
      heartbeat = null,
      image = null,
      elements = null,
      progress = null;
    let diagnosticsOutput = null,
      diagnosticsStatus = null,
      ocrOutput = null,
      ocrStatus = null;
    let listHost = null,
      details = null,
      pointer = null,
      sending = false,
      uncertain = null;
    let overlay = null,
      refreshTimer = null,
      refreshDue = false,
      inFlight = null;
    const issued = new Map();
    let networkInfinite = null,
      networkBody = null,
      networkStatus = null,
      networkQuery = "",
      networkTransport = "";
    let networkUpdates = null;
    let notificationUpdates = null;
    let notificationInfinite = null,
      notificationBody = null,
      notificationQuery = "";
    let notificationReload = null,
      networkReload = null,
      historyHost = null,
      leaseUntil = 0,
      leasePromise = null,
      lastRelease = null,
      managing = false;
    async function ensureLease(id) {
      if (lastRelease?.id === id) await lastRelease.promise;
      if (Date.now() < leaseUntil && selected === id) return;
      if (!leasePromise)
        leasePromise = post("/" + id + "/claim")
          .then(() => {
            if (selected === id) leaseUntil = Date.now() + 45000;
          })
          .finally(() => {
            leasePromise = null;
          });
      await leasePromise;
    }
    function updateBusy() {
      ctx.panel
        .querySelectorAll("[data-agent-command]")
        .forEach(b => (b.disabled = !!(sending || inFlight || uncertain)));
    }
    async function removeDevice(id) {
      if (!(await App.confirm(t("confirm_delete"))) || !(await App.ensureRecentAuth())) return;
      managing = true;
      try {
        await request("/" + id + "/permanent", { method: "DELETE" });
        ctx.note(t("delete_done"));
        await android();
      } finally {
        managing = false;
      }
    }
    function clearView(kind) {
      if ((kind === "commands" || kind === "all") && historyHost) loadHistory(historyHost, selected, generation);
      if (kind === "network" || kind === "all") networkReload?.();
      if (kind === "notifications" || kind === "all") notificationReload?.();
    }
    async function clearLogs(id, kind) {
      if (!(await App.confirm(t("confirm_clear_" + kind))) || !(await App.ensureRecentAuth())) return;
      managing = true;
      try {
        await request("/" + id + "/logs/" + kind, { method: "DELETE" });
        if (selected === id) clearView(kind);
        ctx.note(t("clear_done"));
      } finally {
        managing = false;
      }
    }
    const request = (path, options) => ctx.request(base + path, options);
    const post = (path, body = {}) => request(path, { method: "POST", body });
    const fail = error => ctx.note(error.message || t("unavailable"), true);
    const button = (label, fn, cls) => ctx.button(label, () => Promise.resolve().then(fn).catch(fail), cls);
    const active = () => !disposed && ctx.isActive("android");
    function cancelRefresh() {
      clearTimeout(refreshTimer);
      refreshTimer = null;
      refreshDue = false;
    }
    function flushRefresh() {
      if (!refreshDue || sending || inFlight || uncertain || !active() || !selected) return;
      refreshDue = false;
      command("inspect");
    }
    function receiveResult(data) {
      const entry = issued.get(data.requestId);
      if (!entry || entry.state === data.state || ["succeeded", "failed"].includes(entry.state)) return;
      if (entry.state === "unknown" && !["succeeded", "failed"].includes(data.state)) return;
      entry.state = data.state;
      progress.textContent = t(data.state);
      if (["succeeded", "failed", "unknown"].includes(data.state)) {
        if (inFlight === data.requestId) inFlight = null;
        ctx.note(
          t(entry.name) + ": " + t(data.state) + (data.errorCode ? " — " + t("reason_" + data.errorCode) : ""),
          data.state !== "succeeded"
        );
        updateBusy();
        flushRefresh();
      }
    }
    function stopView() {
      leaseUntil = 0;
      leasePromise = null;
      historyHost = null;
      diagnosticsOutput = null;
      diagnosticsStatus = null;
      networkReload = null;
      notificationInfinite?.destroy();
      notificationInfinite = null;
      notificationBody = null;
      notificationReload = null;
      notificationUpdates?.destroy();
      notificationUpdates = null;
      networkInfinite?.destroy();
      networkInfinite = null;
      networkBody = null;
      networkStatus = null;
      networkUpdates?.destroy();
      networkUpdates = null;
      cancelRefresh();
      issued.clear();
      inFlight = null;
      overlay = null;
      pointer = null;
      clearInterval(heartbeat);
      heartbeat = null;
      App.socket?.emit("android:watch", null);
      if (selected && ctx.hasGrant("android.write"))
        lastRelease = { id: selected, promise: post("/" + selected + "/release").catch(() => {}) };
      selected = null;
      image = null;
      elements = null;
      ocrOutput = null;
      ocrStatus = null;
      snapshot = null;
      frame = null;
      historyInfinite?.destroy();
      historyInfinite = null;
    }
    async function command(name, args = {}) {
      if (!selected) return;
      if (sending || uncertain || inFlight) {
        ctx.note(t("locked"), true);
        return;
      }
      const id = selected,
        version = generation;
      sending = true;
      updateBusy();
      try {
        if (!(await App.ensureRecentAuth())) return;
        if (!active() || selected !== id || generation !== version) return;
        await ensureLease(id);
        if (!active() || selected !== id || generation !== version) return;
        const body = { requestId: crypto.randomUUID(), name, args };
        if (name === "inspect") cancelRefresh();
        issued.set(body.requestId, { name, state: "prepared" });
        if (issued.size > 256) issued.delete(issued.keys().next().value);
        inFlight = body.requestId;
        if (["tap", "tap_element"].includes(name)) {
          cancelRefresh();
          refreshTimer = setTimeout(() => {
            refreshTimer = null;
            if (!active() || selected !== id || generation !== version) return;
            refreshDue = true;
            flushRefresh();
          }, 5000);
        }
        // Preserve the exact request for an explicit retry if HTTP response is lost.
        uncertain = { id, body };
        const result = await post("/" + id + "/commands", body);
        uncertain = null;
        if (active() && selected === id && generation === version) receiveResult(result);
      } catch (error) {
        if (Number(error.status || error.statusCode) >= 400 && Number(error.status || error.statusCode) < 500) {
          uncertain = null;
          inFlight = null;
          leaseUntil = 0;
          cancelRefresh();
        }
        fail(error);
        if (uncertain) {
          const retry = await App.confirm(t("retry_same"));
          if (retry && active() && selected === uncertain.id) {
            try {
              const result = await post("/" + uncertain.id + "/commands", uncertain.body);
              uncertain = null;
              if (active() && selected === id && generation === version) receiveResult(result);
            } catch (e) {
              fail(e);
            }
          }
        }
      } finally {
        sending = false;
        updateBusy();
        flushRefresh();
      }
    }
    const visibleElements = () =>
      (snapshot?.elements || []).filter(e => e.bounds[2] > e.bounds[0] && e.bounds[3] > e.bounds[1]);
    function highlight(id) {
      overlay?.querySelectorAll("rect").forEach(rect => {
        const selected = rect.dataset.elementId === id;
        rect.setAttribute("stroke", selected ? "#f1416c" : "#009ef7");
        rect.setAttribute("stroke-width", selected ? "3" : "1");
        rect.setAttribute("fill-opacity", selected ? "0.2" : "0.03");
      });
    }
    function renderOverlay() {
      if (!overlay) return;
      overlay.replaceChildren();
      if (!frame || !snapshot?.snapshotId) return;
      overlay.setAttribute("viewBox", `0 0 ${frame.screenWidth} ${frame.screenHeight}`);
      const svgNode = (tag, attrs) => {
        const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
        for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
        return node;
      };
      const fontSize =
        (13 * frame.screenWidth) / Math.max(1, image.clientWidth || image.naturalWidth || frame.width || 180);
      visibleElements().forEach((e, index) => {
        const [x, y, right, bottom] = e.bounds;
        const rect = svgNode("rect", {
          x,
          y,
          width: right - x,
          height: bottom - y,
          stroke: "#009ef7",
          "stroke-width": 1,
          "vector-effect": "non-scaling-stroke",
          fill: "#009ef7",
          "fill-opacity": 0.03
        });
        rect.dataset.elementId = e.id;
        const label = svgNode("text", {
          x: x + 3,
          y: Math.min(frame.screenHeight, y + fontSize),
          fill: "#ffffff",
          stroke: "#181c32",
          "stroke-width": 3,
          "paint-order": "stroke",
          "font-size": fontSize,
          "font-weight": 700
        });
        label.textContent = String(index + 1);
        overlay.append(rect, label);
      });
    }
    function renderElements() {
      if (!elements) return;
      elements.replaceChildren();
      // Bounded UI snapshot rendered in pages; no fetch-all device or history table.
      const rows = visibleElements();
      const snapshotId = snapshot?.snapshotId;
      renderOverlay();
      let shown = 0;
      const more = button(t("more_elements"), () => append());
      const append = () => {
        const fragment = document.createDocumentFragment();
        for (const [offset, e] of rows.slice(shown, shown + 50).entries()) {
          const row = ctx.node("div", "", "d-flex align-items-center gap-2 border-bottom py-2");
          row.append(ctx.node("span", String(shown + offset + 1), "badge badge-light-primary"));
          row.addEventListener("pointerenter", () => highlight(e.id));
          row.addEventListener("pointerleave", () => highlight(null));
          row.addEventListener("focusin", () => highlight(e.id));
          row.addEventListener("focusout", () => highlight(null));
          row.append(
            ctx.node("span", e.text || e.contentDescription || e.resourceId || e.class, "text-break flex-grow-1")
          );
          if (ctx.hasGrant("android.write") && e.enabled)
            row.append(button(t("click"), () => command("tap_element", { snapshotId, elementId: e.id })));
          fragment.append(row);
        }
        shown += 50;
        elements.insertBefore(fragment, more);
        more.classList.toggle("d-none", shown >= rows.length);
      };
      elements.append(more);
      append();
    }
    function tableHead(...labels) {
      const head = ctx.node("thead");
      const row = ctx.node("tr");
      for (const label of labels) {
        const cell = ctx.node("th", label);
        cell.scope = "col";
        row.append(cell);
      }
      head.append(row);
      return head;
    }
    async function deviceTablePage(path, { page, cursor, limit, query, signal, numbered }) {
      const params = new URLSearchParams({
        limit,
        ...query,
        ...(numbered ? { page } : cursor ? { cursor } : {})
      });
      const result = await request(path + "?" + params, { signal });
      return numbered ? result : { items: result.items || [], nextCursor: result.cursor };
    }
    function loadHistory(host, id, version) {
      historyInfinite?.destroy();
      const body = ctx.node("tbody"),
        table = ctx.node("table", "", "table table-row-dashed fs-7");
      body.dataset.ui3AndroidHistory = "1";
      table.append(tableHead(t("network_time"), App.t("login_security.actions"), App.t("login_security.state")), body);
      const wrap = ctx.node("div", "", "table-responsive");
      wrap.append(table);
      host.replaceChildren(wrap);
      historyInfinite = App.ui.dataTable({
        tableId: "admin.android-command-history",
        target: body,
        mode: "cursor",
        search: true,
        searchLabel: t("history_search"),
        isActive: () => active() && selected === id && generation === version,
        fetchPage: context => deviceTablePage("/" + id + "/history", context),
        append: (items, { target }) => {
          for (const item of items) {
            const tr = ctx.node("tr");
            ctx.cell(tr, new Date(item.createdAt).toLocaleString());
            ctx.cell(tr, t(item.action));
            ctx.cell(tr, t(item.state));
            target.append(tr);
          }
        },
        onError: fail
      });
      historyInfinite.ready.catch(fail);
    }
    function networkMatches(flow) {
      return (
        (!networkTransport || flow.transport === networkTransport) &&
        (!networkQuery ||
          [flow.hostname, flow.ip, flow.packageName, ...(flow.packageNames || [])].some(s =>
            String(s).toLowerCase().includes(networkQuery.toLowerCase())
          ))
      );
    }
    function watchHistory(pager, viewport, isActive) {
      let timer;
      const update = async () => {
        clearTimeout(timer);
        timer = null;
        if (!isActive()) return;
        refresh.hidden = true;
        await pager.refresh();
      };
      const refresh = button(t("history_refresh_new"), update);
      refresh.hidden = true;
      viewport.before(refresh);
      return {
        changed() {
          if (timer || !isActive()) return;
          timer = setTimeout(() => {
            timer = null;
            if (!isActive()) return;
            if (viewport.scrollTop > 32) refresh.hidden = false;
            else void update().catch(fail);
          }, 350);
        },
        destroy() {
          clearTimeout(timer);
          refresh.remove();
        }
      };
    }
    function renderNetworkRow(target, flow) {
      const tr = ctx.node("tr");
      ctx.cell(tr, new Date(flow.startedAt).toLocaleString());
      ctx.cell(tr, flow.packageName || t("network_group") + " (" + (flow.packageNames || []).length + ")");
      ctx.cell(tr, flow.transport + " " + flow.ip + ":" + flow.port);
      ctx.cell(
        tr,
        (flow.hostname || t("network_not_observed")) +
          (flow.hostnameSource ? " (" + flow.hostnameSource.toUpperCase() + ")" : "")
      );
      ctx.cell(
        tr,
        (flow.tlsSelected || flow.tlsOffered || t("network_not_observed")) + " • " + t("network_" + flow.handshake)
      );
      ctx.cell(tr, Number(flow.sentBytes).toLocaleString() + " / " + Number(flow.receivedBytes).toLocaleString());
      ctx.cell(tr, t("network_" + flow.state));
      ctx.cell(tr, flow.requestId || "—");
      target.append(tr);
    }
    function renderNetwork(host, id, version) {
      networkQuery = "";
      networkTransport = "";
      host.append(ctx.node("h4", t("network_title"), "mt-5"), ctx.node("p", t("network_guide"), "text-muted fs-7"));
      networkStatus = ctx.node("p", t("network_not_observed"), "text-muted");
      host.append(networkStatus);
      const form = ctx.node("form", "", "d-flex gap-2 flex-wrap mb-3");
      form.dataset.ui3AndroidNetworkFilter = "1";
      const query = ctx.node("input", "", "form-control form-control-sm w-auto");
      query.placeholder = t("network_search");
      query.maxLength = 253;
      query.setAttribute("aria-label", t("network_search"));
      const transport = ctx.node("select", "", "form-select form-select-sm w-auto");
      transport.setAttribute("aria-label", t("network_transport"));
      for (const value of ["", "TCP", "UDP"]) {
        const option = ctx.node("option", value || t("network_all"));
        option.value = value;
        transport.append(option);
      }
      const wrap = ctx.node("div", "", "table-responsive");
      const table = ctx.node("table", "", "table table-row-dashed fs-7");
      const head = ctx.node("thead"),
        row = ctx.node("tr");
      for (const key of [
        "network_time",
        "network_package",
        "network_endpoint",
        "network_hostname",
        "network_tls",
        "network_bytes",
        "network_state",
        "network_action"
      ])
        row.append(ctx.node("th", t(key)));
      head.append(row);
      networkBody = ctx.node("tbody");
      table.append(head, networkBody);
      wrap.append(table);
      networkBody.dataset.ui3AndroidNetwork = "1";
      const currentDevice = () => active() && selected === id && generation === version;
      const reload = () => {
        networkQuery = query.value.trim();
        networkTransport = transport.value;
        return networkInfinite?.reload({ q: networkQuery, transport: networkTransport });
      };
      networkReload = reload;
      const apply = button(t("network_filter"), reload);
      form.addEventListener("submit", event => {
        event.preventDefault();
        reload();
      });
      form.append(
        query,
        transport,
        apply,
        button(t("network_export"), async () => {
          const params = new URLSearchParams({ q: networkQuery, transport: networkTransport });
          const data = await request("/" + id + "/network/export?" + params);
          if (!active() || selected !== id || generation !== version) return;
          const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
          const link = ctx.node("a");
          link.href = url;
          link.download = "android-network-metadata.json";
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          ctx.note(t(data.truncated ? "network_export_limit" : "network_export_done"));
        })
      );
      if (ctx.hasGrant("android.write")) form.append(button(t("network_stop"), () => command("network_stop")));
      host.append(form, wrap);
      networkInfinite = App.ui.dataTable({
        tableId: "admin.android-network-history",
        target: networkBody,
        mode: "cursor",
        query: { q: networkQuery, transport: networkTransport },
        isActive: currentDevice,
        fetchPage: context => deviceTablePage("/" + id + "/network", context),
        append: (items, { target }) => items.forEach(flow => renderNetworkRow(target, flow)),
        onError: fail
      });
      networkUpdates = watchHistory(networkInfinite, wrap, currentDevice);
    }

    function renderNotificationRow(target, item) {
      const row = ctx.node("tr");
      ctx.cell(row, new Date(item.postedAt).toLocaleString());
      ctx.cell(row, item.appName + "\n" + item.packageName);
      ctx.cell(row, item.title);
      ctx.cell(row, String(item.text).slice(0, 160));
      ctx.cell(
        row,
        button(t("notification_details"), () => App.alert(item.appName + "\n" + item.title + "\n\n" + item.text))
      );
      target.append(row);
    }
    function renderNotifications(host, id, version) {
      host.append(
        ctx.node("h4", t("notification_title"), "mt-5"),
        ctx.node("p", t("notification_guide"), "text-muted fs-7")
      );
      const filters = ctx.node("form", "", "d-flex gap-2 flex-wrap mb-3");
      filters.dataset.ui3AndroidNotificationFilter = "1";
      const input = ctx.node("input", "", "form-control form-control-sm w-auto");
      input.placeholder = t("notification_filter");
      input.maxLength = 255;
      input.setAttribute("aria-label", t("notification_filter"));
      const table = ctx.node("table", "", "table table-row-dashed fs-7"),
        wrap = ctx.node("div", "", "table-responsive");
      const head = ctx.node("thead"),
        header = ctx.node("tr");
      for (const key of [
        "network_time",
        "network_package",
        "notification_subject",
        "notification_text",
        "notification_details"
      ])
        header.append(ctx.node("th", t(key)));
      head.append(header);
      notificationBody = ctx.node("tbody");
      table.append(head, notificationBody);
      wrap.append(table);
      notificationBody.dataset.ui3AndroidNotifications = "1";
      const currentDevice = () => active() && selected === id && generation === version;
      const reload = () => {
        notificationQuery = input.value.trim();
        return notificationInfinite?.reload({ q: notificationQuery });
      };
      notificationReload = reload;
      filters.addEventListener("submit", event => {
        event.preventDefault();
        reload();
      });
      filters.append(input, button(t("network_filter"), reload));
      host.append(filters, wrap);
      notificationInfinite = App.ui.dataTable({
        tableId: "admin.android-notification-history",
        target: notificationBody,
        mode: "cursor",
        query: { q: notificationQuery },
        isActive: currentDevice,
        fetchPage: context => deviceTablePage("/" + id + "/notifications", context),
        append: (items, { target }) => items.forEach(item => renderNotificationRow(target, item)),
        onError: fail
      });
      notificationUpdates = watchHistory(notificationInfinite, wrap, currentDevice);
    }
    async function open(item) {
      stopView();
      uncertain = null;
      selected = item.id;
      const version = ++generation;
      details.replaceChildren();
      details.append(ctx.node("h3", item.name, "mt-5"));
      progress = ctx.node("p", t(item.online ? "online" : "offline"), "text-muted");
      details.append(progress);
      const controls = ctx.node("div", "", "d-flex flex-wrap gap-2 mb-4");
      for (const name of ["inspect", "capture", "ocr", "back", "home", "recent"])
        if (ctx.hasGrant("android.write")) {
          const b = button(t(name), () => command(name));
          b.dataset.agentCommand = "";
          controls.append(b);
        }
      if (ctx.hasGrant("android.write")) {
        controls.append(
          button(t("text"), async () => {
            const text = await App.prompt(t("input_hint"), "");
            if (text) await command("text", { text });
          })
        );
        controls.append(
          App.actionMenu(
            [
              ...["commands", "network", "notifications", "all"].map(kind => ({
                label: t("clear_" + kind),
                action: () => clearLogs(item.id, kind).catch(fail)
              })),
              { divider: true },
              {
                label: t("revoke"),
                action: async () => {
                  try {
                    if (!(await App.confirm(t("confirm_revoke"))) || !(await App.ensureRecentAuth())) return;
                    managing = true;
                    await request("/" + item.id, { method: "DELETE" });
                    ctx.note(t("revoke_done"));
                    await android();
                  } catch (error) {
                    fail(error);
                  } finally {
                    managing = false;
                  }
                }
              },
              { label: t("delete_device"), danger: true, action: () => removeDevice(item.id).catch(fail) }
            ],
            { label: t("manage") }
          )
        );
      }
      details.append(controls);
      let ocrCard = null;
      if (ctx.hasGrant("android.write")) {
        const card = ctx.node("div", "", "card card-flush border mb-5");
        const area = ctx.node("div", "", "card-body py-5");
        area.append(ctx.node("h4", t("ocr_title"), "mb-2"), ctx.node("p", t("ocr_hint"), "text-muted fs-7"));
        const copy = button(t("ocr_copy"), async () => {
          await App.copyText(() => ocrOutput.textContent, { isActive: () => active() && ocrOutput.isConnected });
        });
        copy.dataset.ocrCopy = "";
        ocrStatus = ctx.node("p", "", "text-muted fs-7 mt-2");
        ocrOutput = ctx.node("pre", "", "bg-light rounded p-4 fs-7 mt-2 overflow-auto");
        ocrOutput.style.whiteSpace = "pre-wrap";
        ocrOutput.style.wordBreak = "break-word";
        ocrOutput.style.maxHeight = "320px";
        area.append(copy, ocrStatus, ocrOutput);
        card.append(area);
        ocrCard = card;
      } else {
        ocrOutput = null;
        ocrStatus = null;
      }
      if (ctx.hasGrant("android.write")) {
        const diagCard = ctx.node("div", "", "card card-flush border mb-5");
        const diagBody = ctx.node("div", "", "card-body py-5");
        diagBody.append(ctx.node("h4", t("diagnostics_title"), "mb-2"));
        diagBody.append(ctx.node("p", t("diagnostics_hint"), "text-muted fs-7"));
        const packageInput = ctx.node("input", "", "form-control form-control-solid");
        packageInput.type = "text";
        packageInput.value = "com.ismd5.notifyvn";
        packageInput.maxLength = 180;
        packageInput.autocomplete = "off";
        packageInput.setAttribute("aria-label", t("diagnostics_package"));
        diagBody.append(ctx.node("label", t("diagnostics_package"), "form-label"), packageInput);
        const actions = ctx.node("div", "", "d-flex flex-wrap gap-2 mt-3");
        const launch = button(t("app_launch"), () => command("app_launch", { packageName: packageInput.value.trim() }));
        const diagnose = button(t("app_diagnose"), async () => {
          const allowed = await App.confirm(t("diagnostics_consent"));
          if (!allowed) return;
          diagnosticsOutput.textContent = "";
          diagnosticsStatus.textContent = t("running");
          await command("app_diagnose", { packageName: packageInput.value.trim() });
        });
        launch.dataset.agentCommand = "";
        diagnose.dataset.agentCommand = "";
        const copy = button(t("diagnostics_copy"), async () => {
          await App.copyText(() => diagnosticsOutput.textContent, {
            isActive: () => active() && diagnosticsOutput.isConnected
          });
        });
        actions.append(launch, diagnose, copy);
        diagnosticsStatus = ctx.node("p", "", "text-muted fs-7 mt-3");
        diagnosticsOutput = ctx.node("pre", "", "bg-light rounded p-4 fs-7 mt-2 overflow-auto");
        diagnosticsOutput.style.whiteSpace = "pre-wrap";
        diagnosticsOutput.style.wordBreak = "break-word";
        diagnosticsOutput.style.maxHeight = "320px";
        diagBody.append(actions, diagnosticsStatus, diagnosticsOutput);
        diagCard.append(diagBody);
        details.append(diagCard);
      }
      const columns = ctx.node("div", "", "row g-5"),
        left = ctx.node("div", "", "col-12 col-lg-5"),
        right = ctx.node("div", "", "col-12 col-lg-7");
      const screen = ctx.node("div", "", "position-relative d-inline-block rounded overflow-hidden");
      screen.style.maxWidth = "100%";
      image = ctx.node("img", "", "img-fluid d-block");
      overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      overlay.setAttribute("aria-hidden", "true");
      overlay.setAttribute("preserveAspectRatio", "none");
      Object.assign(overlay.style, {
        position: "absolute",
        inset: "0",
        width: "100%",
        height: "100%",
        pointerEvents: "none"
      });
      image.alt = t("screen");
      image.draggable = false;
      image.addEventListener("load", renderOverlay);
      image.style.maxHeight = "70vh";
      image.style.touchAction = "none";
      image.addEventListener("pointermove", event => {
        if (!frame) return;
        const r = image.getBoundingClientRect();
        const x = ((event.clientX - r.left) / r.width) * frame.screenWidth;
        const y = ((event.clientY - r.top) / r.height) * frame.screenHeight;
        const hits = visibleElements().filter(
          e => x >= e.bounds[0] && x <= e.bounds[2] && y >= e.bounds[1] && y <= e.bounds[3]
        );
        hits.sort(
          (a, b) =>
            (a.bounds[2] - a.bounds[0]) * (a.bounds[3] - a.bounds[1]) -
            (b.bounds[2] - b.bounds[0]) * (b.bounds[3] - b.bounds[1])
        );
        highlight(hits[0]?.id);
      });
      image.addEventListener("pointerleave", () => highlight(null));
      image.addEventListener("pointerdown", event => {
        if (!frame || !ctx.hasGrant("android.write")) return;
        const r = image.getBoundingClientRect();
        pointer = {
          x: Math.round(((event.clientX - r.left) / r.width) * frame.screenWidth),
          y: Math.round(((event.clientY - r.top) / r.height) * frame.screenHeight),
          at: Date.now()
        };
        image.setPointerCapture(event.pointerId);
      });
      image.addEventListener("pointerup", event => {
        if (!pointer || !frame) return;
        const start = pointer;
        pointer = null;
        const r = image.getBoundingClientRect();
        const end = {
          x: Math.round(((event.clientX - r.left) / r.width) * frame.screenWidth),
          y: Math.round(((event.clientY - r.top) / r.height) * frame.screenHeight)
        };
        if (Math.hypot(start.x - end.x, start.y - end.y) < 15) command("tap", end);
        else
          command("swipe", {
            x1: start.x,
            y1: start.y,
            x2: end.x,
            y2: end.y,
            durationMs: Math.min(3000, Math.max(100, Date.now() - start.at))
          });
      });
      image.addEventListener("pointercancel", () => {
        pointer = null;
      });
      screen.append(image, overlay);
      left.append(screen, ctx.node("p", t("overlay_hint"), "text-muted fs-7 mt-2"));
      elements = ctx.node("div", "", "overflow-auto");
      elements.style.maxHeight = "70vh";
      if (ocrCard) right.append(ocrCard);
      right.append(ctx.node("h4", t("elements")), elements);
      columns.append(left, right);
      details.append(columns);
      const history = ctx.node("div");
      details.append(ctx.node("h4", t("history"), "mt-5"), history);
      historyHost = history;
      loadHistory(history, item.id, version);
      renderNetwork(details, item.id, version);
      renderNotifications(details, item.id, version);
      App.socket?.emit("android:watch", item.id, result => {
        if (result?.error && active()) ctx.note(t("unavailable"), true);
      });
      if (ctx.hasGrant("android.write")) {
        heartbeat = setInterval(() => {
          if (active() && selected === item.id && !document.hidden)
            post("/" + item.id + "/claim")
              .then(() => {
                if (selected === item.id) leaseUntil = Date.now() + 45000;
              })
              .catch(() => {
                leaseUntil = 0;
              });
        }, 20000);
      }
    }
    async function android() {
      stopView();
      ++generation;

      infinite?.destroy();
      ctx.panel.replaceChildren();
      ctx.heading(t("title"));
      const guide = ctx.node("details", "", "mb-4");
      guide.append(
        ctx.node("summary", t("guide_title"), "text-primary cursor-pointer"),
        ctx.node("p", t("guide"), "text-muted mt-3")
      );
      ctx.panel.append(guide);
      if (ctx.hasGrant("android.write"))
        ctx.panel.append(
          button(
            t("enroll"),
            async () => {
              const name = await App.prompt(t("device_name"), "");
              if (!name) return;
              if (!(await App.ensureRecentAuth())) return;
              const result = await post("", { name });
              await App.alert(t("pair_instructions") + "\n" + location.origin + "\n" + result.token);
              await android();
            },
            "btn btn-sm btn-primary mb-4"
          )
        );
      listHost = ctx.node("div");
      details = ctx.node("div");
      ctx.panel.append(listHost, details);
      const table = ctx.node("table", "", "table table-row-dashed align-middle"),
        body = ctx.node("tbody"),
        wrap = ctx.node("div", "", "table-responsive");
      table.append(
        tableHead(App.t("admin.name"), App.t("login_security.state"), App.t("login_security.actions")),
        body
      );
      wrap.append(table);
      listHost.append(wrap);
      body.dataset.ui3AndroidDevices = "1";
      infinite = App.ui.dataTable({
        tableId: "admin.android-devices",
        target: body,
        mode: "cursor",
        search: true,
        isActive: active,
        fetchPage: context => deviceTablePage("", context),
        append: (items, { target }) => {
          for (const item of items) {
            const row = ctx.node("tr");
            ctx.cell(row, item.name);
            const status = ctx.node(
              "span",
              t(item.revoked ? "revoked" : item.online ? "online" : "offline"),
              "badge badge-light"
            );
            status.dataset.deviceState = item.id;
            ctx.cell(row, status);
            const actions = ctx.node("div", "", "d-flex gap-2");
            if (!item.revoked) actions.append(button(t("open"), () => open(item)));
            if (ctx.hasGrant("android.write"))
              actions.append(button(t("delete_device"), () => removeDevice(item.id), "btn btn-sm btn-light-danger"));
            ctx.cell(row, actions);
            target.append(row);
          }
        },
        onError: fail
      });
      await infinite.ready;
    }
    const onFrame = data => {
      if (active() && data.id === selected && image) {
        if (frame && (frame.screenWidth !== data.screenWidth || frame.screenHeight !== data.screenHeight)) {
          snapshot = null;
          pointer = null;
          renderElements();
        }
        frame = data;
        image.src = "data:image/jpeg;base64," + data.jpeg;
        renderOverlay();
      }
    };
    const onSnapshot = data => {
      if (active() && data.id === selected) {
        snapshot = data;
        renderElements();
      }
    };
    const onProgress = data => {
      if (active() && data.id === selected && progress) {
        if (uncertain?.body.requestId === data.requestId) uncertain = null;
        if (!issued.has(data.requestId)) progress.textContent = t(data.state);
        receiveResult(data);
        if (data.state === "offline") {
          if (networkStatus) networkStatus.textContent = t("offline");
          cancelRefresh();
          inFlight = null;
          progress.textContent = t("offline");
          frame = null;
          snapshot = null;
          image?.removeAttribute("src");
          renderElements();
        }
      }
    };
    const onConnect = () => {
      if (active() && selected) {
        App.socket?.emit("android:watch", selected);
        networkUpdates?.changed();
        notificationUpdates?.changed();
      }
    };
    const onChanged = data => {
      if (!active()) return;
      if ((data.deleted || data.revoked) && !managing) {
        android().catch(fail);
        return;
      }
      const badge = ctx.panel.querySelector('[data-device-state="' + data.id + '"]');
      if (badge) badge.textContent = t(data.online ? "online" : "offline");
    };
    const onNetwork = data => {
      if (!active() || data.id !== selected || !networkStatus) return;
      networkStatus.textContent =
        t("network_" + data.state) +
        " • " +
        (data.packageName || t("network_group") + " (" + (data.packageNames || []).length + ")") +
        (data.pcapFull ? " • " + t("network_pcap_full") : "") +
        (data.flowLimit ? " • " + t("network_flow_limit") : "");
      if (data.flows?.some(networkMatches)) networkUpdates?.changed();
    };
    const onOcr = data => {
      if (!active() || !ocrOutput || !ocrStatus || data.id !== selected) return;
      if (!issued.has(data.requestId) || issued.get(data.requestId)?.name !== "ocr") return;
      ocrOutput.textContent = data.text || t("ocr_empty");
      ocrStatus.textContent =
        t("ocr_result") + " · " + (data.lines || []).length + (data.truncated ? " · " + t("ocr_truncated") : "");
    };
    const onDiagnostics = data => {
      if (!active() || !diagnosticsOutput || data.id !== selected) return;
      if (!issued.has(data.requestId) || issued.get(data.requestId)?.name !== "app_diagnose") return;
      diagnosticsStatus.textContent =
        data.packageName + " • " + t(data.running ? "diagnostics_running" : "diagnostics_stopped");
      diagnosticsOutput.textContent = data.log || t("diagnostics_empty");
    };
    const onRevoked = data => {
      if (active() && data.id === selected && !managing) android().catch(fail);
    };
    const onLogsCleared = data => {
      if (active() && data.id === selected && !managing) clearView(data.kind);
    };
    App.socket?.on("android:revoked", onRevoked);
    App.socket?.on("android:logs-cleared", onLogsCleared);
    App.socket?.on("android:diagnostics", onDiagnostics);
    App.socket?.on("android:ocr", onOcr);
    App.socket?.on("android:network", onNetwork);
    const onNotifications = data => {
      if (
        active() &&
        data.id === selected &&
        data.items?.some(
          item =>
            !notificationQuery ||
            [item.appName, item.packageName].some(value =>
              String(value).toLowerCase().includes(notificationQuery.toLowerCase())
            )
        )
      )
        notificationUpdates?.changed();
    };
    App.socket?.on("android:notifications", onNotifications);
    App.socket?.on("android:frame", onFrame);
    App.socket?.on("android:snapshot", onSnapshot);
    App.socket?.on("android:progress", onProgress);
    App.socket?.on("android:changed", onChanged);
    App.socket?.on("connect", onConnect);
    return {
      views: { android },
      cleanup() {
        disposed = true;
        ++generation;
        infinite?.destroy();
        stopView();
        App.socket?.off("android:revoked", onRevoked);
        App.socket?.off("android:logs-cleared", onLogsCleared);
        App.socket?.off("android:diagnostics", onDiagnostics);
        App.socket?.off("android:ocr", onOcr);
        App.socket?.off("android:network", onNetwork);
        App.socket?.off("android:notifications", onNotifications);
        App.socket?.off("android:frame", onFrame);
        App.socket?.off("android:snapshot", onSnapshot);
        App.socket?.off("android:progress", onProgress);
        App.socket?.off("android:changed", onChanged);
        App.socket?.off("connect", onConnect);
      }
    };
  });
})();
