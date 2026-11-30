(() => {
  const root = document.querySelector('[data-addon-page="osint"], [data-addon-page^="osint-"]');
  for (const mount of root?.querySelectorAll("[data-osint]") || []) init(root, mount);
  function init(root, mount) {
    if (!mount || mount.dataset.ready) return;
    mount.dataset.ready = "1";
    const id = root.dataset.addonPage;
    const tool = mount.dataset.osintTool || id.replace(/^osint-/, "");
    const base = "/api/addons/" + id + (id === "osint" ? "/tools/" + tool : "");
    const tr = key => App.t("osint." + key);
    const request = async (path, options = {}) => (await App.request(base + path, options)).data;
    const node = (tag, text = "", cls = "") => {
      const e = document.createElement(tag);
      e.textContent = text;
      e.className = cls;
      return e;
    };
    let disposed = false,
      loading = false,
      again = false,
      refreshForced = false,
      pending = false,
      historyGeneration = 0,
      historySignature = null,
      historyInfinite = null;
    const run = action => async event => {
      event?.preventDefault?.();
      if (pending || disposed) return;
      pending = true;
      try {
        await action();
      } catch (error) {
        if (!disposed) App.toast(error.message, true);
      } finally {
        pending = false;
      }
    };
    const button = (label, action, cls = "btn btn-sm btn-light-primary") => {
      const e = node("button", tr(label), cls);
      e.type = "button";
      e.addEventListener("click", run(action));
      return e;
    };
    const field = (parent, name, label, value = "", type = "text") => {
      const wrap = node("label", "", "d-block mb-4");
      wrap.append(node("span", tr(label), "form-label"));
      const input = node("input", "", "form-control form-control-sm");
      input.name = name;
      input.type = type;
      input.value = value;
      wrap.append(input);
      parent.append(wrap);
      return input;
    };
    const state = node("div", "", "d-flex flex-wrap gap-2 mb-4");
    const help = node(
      "p",
      tr(tool === "epieos" ? "epieosHelp" : tool === "sherlock" ? "usernameHelp" : "passiveHelp"),
      "text-muted"
    );
    const form = node("form", "", "mb-6");
    const kind = node("select", "", "form-select form-select-sm mb-4");
    kind.name = "kind";
    form.append(kind);
    const target = field(form, "target", "target");
    target.required = true;
    target.maxLength = 253;
    const submit = node("button", tr("start"), "btn btn-sm btn-primary");
    submit.type = "submit";
    form.append(submit);
    const history = node("div", "", "table-responsive");
    const results = node("div", "", "mt-5");
    const toolbar = node("div", "", "d-flex gap-2 mb-5");
    toolbar.append(button("refresh", () => refresh()));
    mount.append(state, help, toolbar, form, history, results);
    form.addEventListener(
      "submit",
      run(async () => {
        submit.disabled = true;
        try {
          await request("/scans", { method: "POST", body: { target: target.value, kind: kind.value } });
          App.toast(tr("queuedNotice"));
          await refresh(true);
        } finally {
          if (!disposed) submit.disabled = false;
        }
      })
    );
    async function show(item) {
      const scan = await request("/scans/" + encodeURIComponent(item._id));
      if (disposed) return;
      results.replaceChildren(node("h3", scan.target, "fs-5"));
      const pre = node(
        "pre",
        JSON.stringify(scan.result || { status: scan.status, error: scan.error ? App.t(scan.error) : "" }, null, 2),
        "bg-light rounded p-4 overflow-auto"
      );
      pre.style.maxHeight = "450px";
      results.append(pre);
      if (scan.status === "completed") {
        const a = node("a", tr("download"), "btn btn-sm btn-light-primary");
        a.href = base + "/scans/" + encodeURIComponent(scan._id) + "/download";
        a.download = "";
        results.append(a);
      }
    }
    async function refresh(force = false) {
      if (disposed) return;
      if (loading) {
        again = true;
        refreshForced = refreshForced || force;
        return;
      }
      loading = true;
      try {
        do {
          again = false;
          const data = await request("/?limit=10");
          if (disposed) return;
          state.replaceChildren(
            node("span", tr(data.provider), "badge badge-light-primary"),
            node("span", data.version, "text-muted fs-8")
          );
          submit.disabled = !["ready", "configured"].includes(data.provider) || data.hasActive === true;
          const selected = kind.value;
          kind.replaceChildren(
            ...data.types.map(value => {
              const option = node("option", tr(value));
              option.value = value;
              return option;
            })
          );
          if (data.types.includes(selected)) kind.value = selected;
          const signature = JSON.stringify(data.items);
          if (!force && !refreshForced && historyInfinite && signature === historySignature) continue;
          force = false;
          refreshForced = false;
          historySignature = signature;
          const version = ++historyGeneration;
          historyInfinite?.destroy();
          historyInfinite = null;
          history.replaceChildren();
          if (!data.items.length && !App.ui?.addonTables) {
            history.append(node("p", tr("empty"), "text-muted"));
            continue;
          }
          const table = node("table", "", "table table-row-dashed align-middle gs-0 gy-3");
          const head = node("tr");
          for (const caption of ["target", "status", "createdAt", "actions"])
            head.append(node("th", tr(caption), "text-muted"));
          const thead = node("thead");
          thead.append(head);
          table.append(thead);
          const body = node("tbody");
          const addScan = item => {
            const row = node("tr");
            for (const value of [
              item.target,
              tr(item.status),
              new Date(item.createdAt).toLocaleString(root.dataset.lang || undefined)
            ])
              row.append(node("td", value));
            const cell = node("td");
            const actions = [{ label: tr("view"), action: run(() => show(item)) }];
            if (["queued", "running"].includes(item.status))
              actions.push({
                label: tr("cancel"),
                action: run(async () => {
                  await request("/scans/" + item._id + "/cancel", { method: "POST", body: {} });
                  App.toast(tr("cancelled"));
                  await refresh(true);
                })
              });
            else
              actions.push({
                label: tr("delete"),
                danger: true,
                action: run(async () => {
                  if (!(await App.confirm(tr("deleteConfirm")))) return;
                  await request("/scans/" + item._id, { method: "DELETE" });
                  App.toast(tr("deleted"));
                  results.replaceChildren();
                  await refresh(true);
                })
              });
            cell.append(App.actionMenu(actions));
            row.append(cell);
            return row;
          };
          table.append(body);
          const responsive = node("div", "", "table-responsive");
          responsive.append(table);
          history.append(responsive);
          if (App.ui?.addonTables) {
            historyInfinite = App.ui.dataTable({
              tableId: "account.osint-scan-history",
              target: body,
              mode: "cursor",
              search: true,
              preferencesUrl: "/api/auth/table-presentation?table=account.osint-scan-history",
              translate: (key, params) => App.t(["table_controls", key].join("."), params),
              isActive: () => !disposed && version === historyGeneration && history.isConnected,
              fetchPage: ({ page, cursor, limit, query, signal, numbered }) =>
                request(
                  "/scans?" +
                    new URLSearchParams({
                      limit,
                      q: query.q || "",
                      ...(numbered ? { page } : cursor ? { cursor } : {})
                    }),
                  { signal }
                ),
              append: (items, { target }) => target.append(...items.map(addScan))
            });
            await historyInfinite.ready;
            continue;
          }
          body.append(...data.items.map(addScan));
          let cursor = data.nextCursor;
          historyInfinite = App.infiniteTable({
            target: body,
            threshold: 0.8,
            hasMore: () => !disposed && version === historyGeneration && Boolean(cursor),
            loadMore: async () => {
              if (disposed || version !== historyGeneration || !history.isConnected || !cursor) return;
              const page = await request("/scans?limit=10&cursor=" + encodeURIComponent(cursor));
              if (disposed || version !== historyGeneration || !history.isConnected) return;
              body.append(...page.items.map(addScan));
              cursor = page.nextCursor;
            }
          });
          await historyInfinite.check();
        } while (again && !disposed);
      } finally {
        loading = false;
      }
    }
    async function settings() {
      if (mount.dataset.osintRole !== "admin") return;
      const data = await request("/settings");
      if (disposed) return;
      const details = node("details", "", "border rounded p-4 mb-5");
      details.append(node("summary", tr("settings"), "fw-semibold"));
      const editor = node("form", "", "mt-4");
      const endpoint = field(editor, "endpoint", tool === "epieos" ? "apiEndpoint" : "workerEndpoint", data.endpoint);
      if (tool !== "epieos") endpoint.readOnly = true;
      field(editor, "token", data.hasToken ? "tokenKeep" : "token", "", "password");
      const header = node("select", "", "form-select form-select-sm mb-3");
      header.name = "header";
      for (const value of ["Authorization", "X-API-Key"]) {
        const option = node("option", value);
        option.value = value;
        header.append(option);
      }
      header.value = data.header;
      editor.append(header);
      const bearerLabel = node("label", "", "form-check form-switch mb-4");
      const bearer = node("input", "", "form-check-input");
      bearer.type = "checkbox";
      bearer.name = "bearer";
      bearer.checked = data.bearer;
      bearerLabel.append(bearer, node("span", tr("bearer"), "form-check-label"));
      editor.append(bearerLabel);
      if (tool === "epieos") {
        field(editor, "emailField", "emailField", data.emailField);
        field(editor, "phoneField", "phoneField", data.phoneField);
      }
      const save = node("button", tr("save"), "btn btn-sm btn-primary");
      save.type = "submit";
      editor.append(save);
      editor.append(
        button(
          "clearToken",
          async () => {
            if (!(await App.confirm(tr("clearTokenConfirm")))) return;
            await request("/settings", { method: "PUT", body: { endpoint: endpoint.value, clearToken: true } });
            App.toast(tr("saved"));
            await refresh();
          },
          "btn btn-sm btn-light-danger ms-2"
        )
      );
      editor.addEventListener(
        "submit",
        run(async () => {
          const body = Object.fromEntries(new FormData(editor));
          body.bearer = bearer.checked;
          save.disabled = true;
          try {
            await request("/settings", { method: "PUT", body });
            editor.elements.token.value = "";
            App.toast(tr("saved"));
            await refresh();
          } finally {
            if (!disposed) save.disabled = false;
          }
        })
      );
      details.append(editor);
      mount.prepend(details);
    }
    const invalidate = data => {
      if (data?.addon === id && (!data.tool || data.tool === tool))
        void refresh().catch(error => {
          if (!disposed) App.toast(error.message, true);
        });
    };
    const reconnect = () => {
      void refresh().catch(() => {});
    };
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      historyGeneration++;
      historyInfinite?.destroy();
      observer.disconnect();
      App.socket?.off("osint:changed", invalidate);
      App.socket?.off("connect", reconnect);
      window.removeEventListener("pagehide", cleanup);
    };
    const observer = new MutationObserver(() => {
      if (!root.isConnected) cleanup();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    App.socket?.on("osint:changed", invalidate);
    App.socket?.on("connect", reconnect);
    window.addEventListener("pagehide", cleanup, { once: true });
    void Promise.all([refresh(), ...(id === "osint" ? [] : [settings()])]).catch(error => {
      if (!disposed) App.toast(error.message, true);
    });
  }
})();
