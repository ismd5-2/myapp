"use strict";

window.renderUrlBlocklist = panel => {
  const endpoint = "/api/admin/security-defense/url-blocklist";
  const t = (key, values) => App.t(`url_blocklist.${key}`, values);
  const life = new AbortController();
  const layers = ["system", "nginx", "cloudflare"];
  const methods = ["*", "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "CONNECT", "TRACE"];
  const grants = JSON.parse(document.querySelector("[data-admin-root]")?.dataset.adminGrants || "[]");
  const writable = grants.includes("*") || grants.includes("security.write");
  let data;
  let read;
  let dialog;
  let scheduled;
  let source = [];
  const node = (tag, text = "", className = "") => {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = className;
    return element;
  };
  const request = async (path = "", method = "GET", body, signal = life.signal) =>
    (await App.request(endpoint + path, { method, body, signal })).data;
  const report = error => {
    if (!life.signal.aborted && error?.name !== "AbortError") App.toast(error.message, true);
  };
  const button = (label, action, style = "btn-light-primary") => {
    const element = node("button", label, "btn btn-sm " + style);
    element.type = "button";
    element.addEventListener("click", async () => {
      element.disabled = true;
      try {
        await action();
      } catch (error) {
        report(error);
      } finally {
        element.disabled = false;
      }
    });
    return element;
  };
  const select = (values, selected = "", translate = String) => {
    const element = node("select", "", "form-select");
    for (const value of values) element.add(new Option(translate(value), value));
    element.value = selected;
    return element;
  };
  const field = (label, input) => {
    const group = node("label", "", "d-block mb-3");
    group.append(node("span", label, "form-label"), input);
    return group;
  };
  const time = value => (value ? App.formatDateTime(value) : "—");
  const getLayer = key => (key === "system" ? t(key) : key === "nginx" ? "Nginx" : "Cloudflare");
  const textInput = (value = "", max = 2048) => {
    const input = node("input", "", "form-control");
    input.value = value;
    input.maxLength = max;
    return input;
  };

  function closeDialog() {
    if (!dialog) return;
    const active = dialog;
    dialog = null;
    active.instance.hide();
  }

  function modal(title) {
    closeDialog();
    const root = node("div", "", "modal");
    root.tabIndex = -1;
    const wrapper = node("div", "", "modal-dialog modal-dialog-centered modal-dialog-scrollable");
    const content = node("div", "", "modal-content");
    const header = node("div", "", "modal-header");
    const heading = node("h3", title, "modal-title");
    heading.id = "url-blocklist-dialog-title";
    root.setAttribute("aria-labelledby", heading.id);
    const close = node("button", "", "btn-close");
    close.type = "button";
    close.dataset.bsDismiss = "modal";
    close.setAttribute("aria-label", t("close"));
    header.append(heading, close);
    const body = node("div", "", "modal-body");
    content.append(header, body);
    wrapper.append(content);
    root.append(wrapper);
    document.body.append(root);
    const instance = new bootstrap.Modal(root);
    dialog = { instance };
    const current = dialog;
    root.addEventListener(
      "hidden.bs.modal",
      () => {
        if (dialog === current) dialog = null;
        instance.dispose();
        root.remove();
      },
      { once: true }
    );
    instance.show();
    return body;
  }

  const controls = node("div", "", "d-flex flex-wrap gap-2 mb-4");
  const hostFilter = select([""], "", value => value || t("all_hosts"));
  const layerFilter = select(["", ...layers], "", value => (value ? getLayer(value) : t("all_layers")));
  const stateFilter = select(["", "enabled", "disabled"], "", value => (value ? t(value) : t("all_states")));
  const filters = node("div", "", "d-flex flex-wrap gap-3 mb-4");
  for (const [control, key] of [
    [hostFilter, "host"],
    [layerFilter, "layer"],
    [stateFilter, "state"]
  ]) {
    const group = field(t(key), control);
    filters.append(group);
    control.addEventListener("change", () => void filter().catch(report));
  }
  const status = node("div", "", "text-muted mb-4");
  status.setAttribute("role", "status");
  const details = node("div", "", "mb-5");
  const tableWrap = node("div", "", "table-responsive");
  const table = node("table", "", "table table-row-dashed align-middle");
  const head = table.createTHead().insertRow();
  for (const key of ["host", "path", "method", "layer", "state", "actions"])
    head.append(node("th", t(key), "fw-semibold"));
  const body = table.createTBody();
  tableWrap.append(table);
  panel.replaceChildren(controls, status, node("p", t("scope"), "text-muted"), details, filters, tableWrap);
  const openPreview = button(t("preview"), () => showPreview(modal(t("preview"))));
  const openHistory = button(t("history"), history);
  const openEdge = button(t("edge_config"), edgeConfig);
  controls.append(openPreview, openHistory, openEdge, button(t("refresh"), load));
  for (const control of [openPreview, openHistory, openEdge]) control.disabled = true;
  const add = button(t("add"), () => edit(), "btn-primary");
  const retry = button(t("retry"), () => mutate("/retry", "POST", {}));
  if (writable) controls.prepend(add, retry);
  add.disabled = true;
  retry.disabled = true;
  const pager = App.ui.snapshotTable({
    items: [],
    tableId: "admin.url-blocklist",
    target: body,
    emptyLabel: t("empty"),
    searchText: rule => [rule.host, rule.path, rule.method, rule.note, ...rule.layers].join(" "),
    append(items, { target }) {
      for (const rule of items) {
        const row = target.insertRow();
        for (const value of [
          rule.host,
          rule.path,
          rule.method === "*" ? t("any_method") : rule.method,
          rule.layers.map(getLayer).join(", "),
          t(rule.enabled ? (rule.layers.length > 1 ? "partial" : "enabled") : "disabled")
        ]) {
          row.insertCell().append(node("span", value, "text-break"));
        }
        const actions = row.insertCell();
        if (!writable) continue;
        actions.append(
          App.actionMenu(
            [
              { label: t("edit"), action: () => edit(rule) },
              {
                label: t(rule.enabled ? "disable" : "enable"),
                action: async () => {
                  const revision = data.revision;
                  if (await App.confirm(t(rule.enabled ? "disable" : "enable") + " · " + rule.path))
                    await mutate("/rules/" + rule.id, "PUT", { rule: { ...rule, enabled: !rule.enabled } }, revision);
                }
              },
              {
                label: t("remove"),
                action: async () => {
                  const revision = data.revision;
                  if (await App.confirm(t("remove") + " · " + rule.path))
                    await mutate("/rules/" + rule.id, "DELETE", {}, revision);
                }
              }
            ],
            { label: t("actions") }
          )
        );
      }
    }
  });

  function filter() {
    const items = source.filter(
      rule =>
        (!hostFilter.value || rule.host === hostFilter.value) &&
        (!layerFilter.value || rule.layers.includes(layerFilter.value)) &&
        (!stateFilter.value || String(rule.enabled) === String(stateFilter.value === "enabled"))
    );
    return pager.setItems(items);
  }

  function renderStatus() {
    status.textContent = t("desired", { revision: data.revision });
    const list = node("ul", "", "mb-0 ps-4");
    const addRow = text => list.append(node("li", text, "text-break"));
    for (const row of data.nodes.length ? data.nodes : [{ urlBlocklist: data.local }]) {
      const state = row.urlBlocklist;
      const online = !row.host || (!row.draining && Date.now() - Date.parse(row.lastSeenAt) < 20000);
      const verified = online && state?.verified === data.revision && !state.lastError;
      addRow(
        [
          [t("system"), row.host || t("local")].join(" · "),
          t(verified ? "synced" : "pending"),
          state?.verified ?? "—",
          time(state?.checkedAt),
          state?.lastError ? t(state.lastError) : ""
        ]
          .filter(Boolean)
          .join(" · ")
      );
    }
    for (const [host, providers] of Object.entries(data.providers)) {
      for (const key of ["nginx", "cloudflare"]) {
        const item = providers[key];
        addRow(
          [host, getLayer(key), item.zone, item.verified ?? "—", time(item.checkedAt), t(item.state), t(item.error)]
            .filter(Boolean)
            .join(" · ")
        );
      }
    }
    details.replaceChildren(list);
  }

  async function load() {
    read?.abort();
    read = new AbortController();
    const signal = AbortSignal.any([life.signal, read.signal]);
    if (!data) status.textContent = t("loading");
    try {
      const snapshot = await request("", "GET", undefined, signal);
      if (signal.aborted) return;
      const chosen = hostFilter.value;
      data = snapshot;
      for (const control of [openPreview, openHistory, openEdge, add, retry]) control.disabled = false;
      hostFilter.replaceChildren(new Option(t("all_hosts"), ""), ...data.hosts.map(value => new Option(value, value)));
      hostFilter.value = data.hosts.includes(chosen) ? chosen : "";
      source = data.items;
      renderStatus();
      await filter();
    } catch (error) {
      if (signal.aborted) return;
      if (!data) status.textContent = t("pending");
      report(error);
    }
  }

  async function mutate(path, method, body, revision = data?.revision) {
    try {
      if (!data || !(await App.ensureRecentAuth()) || life.signal.aborted) return;
      await request(path, method, { ...body, revision });
      App.toast(t("saved"));
      await load();
      return true;
    } catch (error) {
      report(error);
      await load();
    }
  }

  function edit(rule) {
    if (!data) return;
    const revision = data.revision;
    const body = modal(t(rule ? "edit" : "add"));
    const path = textInput(rule?.path);
    const host = select(
      ["", ...data.hosts],
      rule?.host || (data.hosts.length === 1 ? data.hosts[0] : ""),
      value => value || t("choose_host")
    );
    const method = select(methods, rule?.method || "*", value => (value === "*" ? t("any_method") : value));
    const note = node("textarea", "", "form-control");
    note.value = rule?.note || "";
    note.maxLength = 500;
    const enabled = node("input", "", "form-check-input me-2");
    enabled.type = "checkbox";
    enabled.checked = rule?.enabled || false;
    const layerBoxes = layers.map(layer => {
      const checkbox = node("input", "", "form-check-input me-2");
      checkbox.type = "checkbox";
      checkbox.checked = (rule?.layers || ["system"]).includes(layer);
      return checkbox;
    });
    const input = () => ({
      id: rule?.id,
      path: path.value.trim(),
      host: host.value,
      method: method.value,
      note: note.value,
      enabled: enabled.checked,
      layers: layers.filter((_layer, index) => layerBoxes[index].checked)
    });
    body.append(
      field(t("path_or_url"), path),
      field(t("host"), host),
      field(t("method"), method),
      field(t("note"), note)
    );
    const levels = node("fieldset", "", "mb-3");
    levels.append(node("legend", t("layer"), "fs-6"));
    for (const [index, layer] of layers.entries()) {
      const label = node("label", "", "me-3");
      label.append(layerBoxes[index], getLayer(layer));
      levels.append(label);
    }
    body.append(levels);
    const active = node("label", "", "d-block mb-3");
    active.append(enabled, t("enabled"));
    body.append(
      active,
      node("p", t("rule_help"), "text-muted"),
      button(
        t("save"),
        async () => {
          const path = rule ? "/rules/" + rule.id : "/rules";
          if (await mutate(path, rule ? "PUT" : "POST", { rule: input() }, revision)) closeDialog();
        },
        "btn-primary"
      )
    );
    const sample = node("section", "", "border-top mt-4 pt-4");
    body.append(sample);
    showPreview(sample, input);
  }

  function showPreview(body, candidate) {
    const host = select(
      ["", ...data.hosts],
      data.hosts.length === 1 ? data.hosts[0] : "",
      value => value || t("choose_host")
    );
    const url = textInput();
    const method = select(methods.slice(1), "GET");
    const result = node("p", "", "mt-3");
    result.setAttribute("role", "status");
    body.append(
      field(t("host"), host),
      field(t("sample"), url),
      field(t("method"), method),
      button(t("preview"), async () => {
        const preview = await request("/preview", "POST", {
          host: host.value,
          path: url.value.trim(),
          method: method.value,
          rule: candidate?.()
        });
        const labels = [
          t(preview.matches.includes("system") ? "would_block" : "would_pass"),
          candidate ? "" : t(preview.localBlocks ? "local_block" : "local_pass"),
          preview.protected ? t("protected") : "",
          ...preview.effects.map(effect => t("impact_" + effect)),
          ...preview.matches
            .filter(layer => layer !== "system")
            .map(layer => getLayer(layer) + " · " + t("unavailable"))
        ];
        result.textContent = labels.filter(Boolean).join(" · ");
      }),
      result
    );
  }

  function history() {
    if (!data) return;
    const content = modal(t("history"));
    const revision = data.revision;
    const rows = [...data.history, { _id: 0, action: "initial" }];
    for (const item of rows) {
      const row = node(
        "div",
        "",
        "d-flex flex-wrap justify-content-between align-items-center gap-2 border-bottom py-2"
      );
      const description = [
        t("desired", { revision: item._id }),
        t("history_" + item.action),
        item.actor,
        time(item.createdAt)
      ];
      row.append(node("span", description.filter(Boolean).join(" · "), "text-break"));
      if (writable && item._id < revision) {
        row.append(
          button(t("restore"), async () => {
            if (
              (await App.confirm(t("restore") + " · " + item._id)) &&
              (await mutate("/restore", "POST", { restore: item._id }, revision))
            )
              closeDialog();
          })
        );
      }
      content.append(row);
    }
  }

  function edgeConfig() {
    if (!data) return;
    const body = modal(t("edge_config"));
    const host = select(data.hosts, hostFilter.value || data.hosts[0]);
    const result = node("div", "", "mt-3");
    const inspection = node("p", "", "mt-3 text-break");
    const includeDrafts = node("input", "", "form-check-input me-2");
    includeDrafts.type = "checkbox";
    const drafts = node("label", "", "d-block mb-3");
    drafts.append(includeDrafts, t("include_drafts"));
    body.append(field(t("host"), host), drafts, node("p", t("edge_help"), "text-muted"));
    body.append(
      button(t("preview"), async () => {
        const draft = await request(
          "/edge?" + new URLSearchParams({ host: host.value, drafts: includeDrafts.checked ? "1" : "0" })
        );
        result.replaceChildren(
          node("h4", "Nginx"),
          node(
            "pre",
            draft.nginx.http +
              "\n\n" +
              draft.nginx.server +
              "\n\n" +
              draft.nginx.accessLogCondition +
              "\n" +
              draft.nginx.publicProxy
          ),
          node("h4", "Cloudflare"),
          node("pre", JSON.stringify(draft.cloudflare, null, 2))
        );
      }),
      button(t("inspect_zone"), async () => {
        const state = await request("/edge/inspect", "POST", { host: host.value });
        inspection.textContent = [
          state.zone,
          t(state.error),
          time(state.checkedAt),
          state.quota == null ? "" : t("quota", { used: state.used, limit: state.quota }),
          state.skipRules === undefined ? "" : t("skip_rules", { count: state.skipRules })
        ]
          .filter(Boolean)
          .join(" · ");
      }),
      inspection,
      result
    );
  }

  const changed = () => {
    clearTimeout(scheduled);
    scheduled = setTimeout(() => void load(), 300);
  };
  App.socket?.on("security:url-blocklist", changed);
  App.socket?.on("connect", changed);
  void load();
  return () => {
    life.abort();
    clearTimeout(scheduled);
    App.socket?.off("security:url-blocklist", changed);
    App.socket?.off("connect", changed);
    pager.destroy();
    closeDialog();
  };
};
