"use strict";

window.renderUrlBlocklist = panel => {
  const endpoint = "/api/admin/security-defense/url-blocklist";
  const t = (key, values) => App.t(`url_blocklist.${key}`, values);
  const life = new AbortController();
  const layers = ["system", "nginx", "cloudflare"];
  const methods = ["*", "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "CONNECT", "TRACE"];
  const grants = JSON.parse(document.querySelector("[data-admin-root]")?.dataset.adminGrants || "[]");
  const hasGrant = grant => grants.includes("*") || grants.includes(grant);
  const writable = hasGrant("security.write");
  const nginxRead = hasGrant("nginx.read") && hasGrant("nginx.config.read");
  const nginxWrite = nginxRead && hasGrant("nginx.config.write");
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
  const automation = button(t("automation"), automationForm);
  if (writable) controls.prepend(add, retry, automation);
  automation.disabled = true;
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
          rule.source === "automatic" ? rule.path + " · " + t("automatic") : rule.path,
          rule.method === "*" ? t("any_method") : rule.method,
          rule.layers.map(getLayer).join(", "),
          t(displayRuleState(rule))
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
                  const next = { ...rule, enabled: !rule.enabled };
                  const onlyEdge = next.enabled && !next.layers.includes("system");
                  const message = onlyEdge
                    ? t("confirm_edge_only")
                    : t(rule.enabled ? "disable" : "enable") + " · " + rule.path;
                  if (await App.confirm(message))
                    await mutate("/rules/" + rule.id, "PUT", { rule: next, confirmedEdgeOnly: onlyEdge }, revision);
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

  function displayRuleState(rule) {
    if (data.holds?.some(hold => hold.host === rule.host && hold.path === rule.path && hold.method === rule.method))
      return "transition_pending";
    if (!rule.enabled) return "disabled";
    const providers = data.providers[rule.host];
    const nginxComplete =
      providers?.nginx.nodes?.length &&
      providers.nginx.nodes.every(node => node.state === "configured" && node.verified === node.desired);
    // The Cloudflare readback establishes configuration, while edge traffic
    // evidence is still needed for full enforcement.
    if (!rule.layers.includes("system") && !(rule.layers.includes("nginx") && nginxComplete))
      return "edge_pending_only";
    return rule.layers.includes("cloudflare") || (rule.layers.includes("nginx") && !nginxComplete)
      ? "partial"
      : "enabled";
  }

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
      const entries = [
        ...((providers.nginx.nodes || []).length ? providers.nginx.nodes : [providers.nginx]).map(item => [
          "nginx",
          item
        ]),
        ["cloudflare", providers.cloudflare]
      ];
      for (const [layer, item] of entries) addRow(deliveryText(layer, item, host));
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
      for (const control of [openPreview, openHistory, openEdge, add, retry, automation]) control.disabled = false;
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
      const result = await request(path, method, { ...body, revision });
      App.toast(t(result?.revision ? "saved_autosync" : "saved"));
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
    const autoNginx = node("input", "", "form-check-input");
    autoNginx.type = "checkbox";
    autoNginx.disabled = true;
    function updateNginxSwitch() {
      autoNginx.checked = layerBoxes[layers.indexOf("nginx")].checked;
    }
    layerBoxes[layers.indexOf("nginx")].addEventListener("change", updateNginxSwitch);
    updateNginxSwitch();
    const switchLabel = node("label", "", "form-check form-switch my-2");
    switchLabel.append(autoNginx, node("span", t("auto_nginx"), "form-check-label"));
    body.append(levels, switchLabel);
    const active = node("label", "", "d-block mb-3");
    active.append(enabled, t("enabled"));
    body.append(
      active,
      node("p", t("rule_help"), "text-muted"),
      button(
        t("save"),
        async () => {
          const path = rule ? "/rules/" + rule.id : "/rules";
          const next = input();
          const onlyEdge = next.enabled && !next.layers.includes("system");
          if (onlyEdge && !(await App.confirm(t("confirm_edge_only")))) return;
          if (await mutate(path, rule ? "PUT" : "POST", { rule: next, confirmedEdgeOnly: onlyEdge }, revision))
            closeDialog();
        },
        "btn-primary"
      )
    );
    const sample = node("section", "", "border-top mt-4 pt-4");
    body.append(sample);
    showPreview(sample, input);
  }

  async function automationForm() {
    if (!data) return;
    const revision = data.revision;
    const hosts = data.hosts;
    const settings = data.automation || [];
    const exclusions = data.exclusions || [];
    const body = modal(t("automation"));
    const host = select(hosts, hostFilter.value || hosts[0]);
    const content = node("div");
    body.append(field(t("host"), host), content);
    const targets = nginxRead ? await request("/edge/nginx-targets") : [];
    const checkbox = (label, checked, disabled = false) => {
      const input = node("input", "", "form-check-input");
      input.type = "checkbox";
      input.checked = checked;
      input.disabled = disabled;
      const row = node("label", "", "form-check my-2");
      row.append(input, node("span", label, "form-check-label"));
      content.append(row);
      return input;
    };
    const draw = () => {
      content.replaceChildren();
      const site = host.value;
      const current = settings.find(item => item.host === site);
      if (!site) return;
      const pending = data.providers[site]?.nginx?.nodes || [];
      const options = new Map([
        ...(current?.nginx || []).map(id => [id, id]),
        ...targets.map(target => [target.id, target.name])
      ]);
      content.append(node("p", t("automation_help"), "text-muted"), node("h4", t("nginx_target"), "fs-6"));
      const nginx = [];
      for (const [id, name] of options) nginx.push([id, checkbox(name, current?.nginx.includes(id), !nginxWrite)]);
      if (!nginx.length) content.append(node("p", t("nginx_owner_unverified"), "text-muted"));
      if (pending.length) content.append(node("p", t("automation_existing_targets"), "text-muted"));
      const cloudflare = checkbox(t("auto_cloudflare"), Boolean(current?.zone));
      const paused = checkbox(t("auto_pause"), current?.paused || false);
      content.append(node("h4", t("sensitive_section"), "fs-6 mt-4"));
      const enabled = checkbox(t("sensitive_enabled"), current?.sensitiveEnabled || false);
      const selected = layers.map(layer => checkbox(getLayer(layer), (current?.layers || ["system"]).includes(layer)));
      const catalog = node("textarea", "", "form-control");
      catalog.rows = 4;
      catalog.maxLength = 26000;
      catalog.value = (current?.catalog || []).join("\n");
      content.append(field(t("sensitive_catalog"), catalog), node("p", t("sensitive_help"), "text-muted"));
      const payload = () => ({
        host: site,
        nginx: nginx.filter(([, input]) => input.checked).map(([id]) => id),
        cloudflare: cloudflare.checked,
        paused: paused.checked,
        sensitiveEnabled: enabled.checked,
        layers: layers.filter((_layer, index) => selected[index].checked),
        catalog: catalog.value
          .split(/\r?\n/)
          .map(value => value.trim())
          .filter(Boolean)
      });
      const save = async clearExclusion => {
        const requestBody = payload();
        const confirmedEdgeOnly = requestBody.sensitiveEnabled && !requestBody.layers.includes("system");
        if (confirmedEdgeOnly && !(await App.confirm(t("confirm_edge_only")))) return;
        if (await mutate("/automation", "PUT", { ...requestBody, clearExclusion, confirmedEdgeOnly }, revision))
          closeDialog();
      };
      const excluded = exclusions.filter(item => item.host === site);
      if (excluded.length) {
        const selectExclusion = select(
          excluded.map(item => item.path),
          excluded[0].path
        );
        content.append(
          field(t("sensitive_exclusions"), selectExclusion),
          button(t("clear_exclusion"), async () => {
            if (await App.confirm(t("clear_exclusion"))) await save(selectExclusion.value);
          })
        );
      }
      content.append(button(t("save_automation"), () => save(), "btn-primary ms-2"));
    };
    host.addEventListener("change", draw);
    draw();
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
            .map(layer => {
              const provider = preview.providers[layer];
              const nodes = layer === "nginx" && provider.nodes?.length ? provider.nodes : [provider];
              return nodes.map(item => deliveryText(layer, item, preview.host)).join(" · ");
            })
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

  function deliveryText(layer, item, host) {
    const configured = layer === "cloudflare" ? "ruleset_configured" : "nginx_configured";
    return [
      host,
      getLayer(layer),
      item.target || item.zone,
      t(item.state === "configured" ? configured : item.state),
      item.verified == null ? "" : t("verified_revision", { revision: item.verified }),
      item.checkedAt ? time(item.checkedAt) : "",
      item.error ? t(item.error) : "",
      item.retryAt && Date.parse(item.retryAt) > Date.now() ? t("retry_after", { time: time(item.retryAt) }) : "",
      item.state === "unknown" && item.pending
        ? t("may_still_block")
        : item.previousActive
          ? t("previous_still_active")
          : ""
    ]
      .filter(Boolean)
      .join(" · ");
  }

  async function edgeConfig() {
    if (!data) return;
    const body = modal(t("edge_config"));
    const host = select(data.edgeHosts || data.hosts, hostFilter.value || data.hosts[0] || data.edgeHosts?.[0]);
    const result = node("div", "", "mt-3");
    const inspection = node("p", "", "mt-3 text-break");
    inspection.setAttribute("role", "status");
    const includeDrafts = node("input", "", "form-check-input me-2");
    includeDrafts.type = "checkbox";
    const drafts = node("label", "", "d-block mb-3");
    drafts.append(includeDrafts, t("include_drafts"));
    const toolbar = node("div", "", "d-flex gap-2 flex-wrap");
    const applyControls = node("div", "", "mt-3 d-flex gap-2 flex-wrap");
    const nodes = nginxRead ? select([], "") : null;
    let viewed;
    const invalidate = () => {
      viewed = null;
      result.replaceChildren();
      applyControls.replaceChildren();
      inspection.textContent = "";
    };
    host.addEventListener("change", invalidate);
    includeDrafts.addEventListener("change", invalidate);
    nodes?.addEventListener("change", () => renderActions());
    body.append(field(t("host"), host), drafts, node("p", t("edge_help"), "text-muted"), toolbar);
    if (nodes) body.append(field(t("nginx_target"), nodes));
    body.append(applyControls, inspection, result);
    toolbar.append(
      button(t("preview"), async () => {
        const draft = await request(
          "/edge?" + new URLSearchParams({ host: host.value, drafts: includeDrafts.checked ? "1" : "0" })
        );
        viewed = { site: host.value, revision: draft.revision, drafts: includeDrafts.checked };
        result.replaceChildren(
          node("h4", "Nginx"),
          node(
            "pre",
            draft.nginx.http +
              "\n" +
              [
                draft.nginx.binding,
                draft.nginx.server,
                draft.nginx.accessLogCondition,
                draft.nginx.publicProxy,
                ...draft.nginx.probes
              ].join("\n")
          ),
          node("h4", "Cloudflare"),
          node("pre", JSON.stringify(draft.cloudflare, null, 2))
        );
        const setup = node("details", "", "mb-3");
        setup.append(node("summary", t("nginx_bootstrap")), node("pre", draft.nginx.bootstrapHttp));
        result.firstChild.after(setup);
        renderActions();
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
      })
    );
    function renderActions() {
      applyControls.replaceChildren();
      if (!writable || !viewed || viewed.drafts) return;
      for (const layer of ["nginx", "cloudflare"]) {
        if (layer === "nginx" && !nodes?.value) continue;
        const configured = data.automation?.find(item => item.host === host.value);
        const automatic =
          configured &&
          !configured.paused &&
          (layer === "cloudflare" ? configured.zone : configured.nginx.includes(nodes?.value));
        if (!automatic && (layer !== "nginx" || nginxWrite))
          applyControls.append(
            button(t("apply_layer", { layer: getLayer(layer) }), () => sync(layer, true), "btn-primary")
          );
        applyControls.append(button(t("check_layer", { layer: getLayer(layer) }), () => sync(layer, false)));
      }
    }
    async function sync(layer, apply) {
      if (!viewed || viewed.site !== host.value || viewed.revision !== data.revision) {
        invalidate();
        throw new Error(t("refresh_edge_preview"));
      }
      const { site, revision } = viewed;
      const target = layer === "nginx" ? nodes.value : undefined;
      if (
        apply &&
        (!(await App.confirm(t("confirm_edge", { layer: getLayer(layer), host: site, revision }))) ||
          !(await App.ensureRecentAuth()))
      )
        return;
      try {
        const item = await request("/edge/" + (apply ? "apply" : "check"), "POST", {
          site,
          target,
          layer,
          revision,
          confirmed: apply
        });
        inspection.textContent = item ? deliveryText(layer, item, site) : t("edge_no_delivery");
      } finally {
        await load();
      }
    }
    if (nodes) {
      const choices = await request("/edge/nginx-targets");
      for (const choice of choices) nodes.add(new Option(choice.name, choice.id));
      renderActions();
    }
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
