/** Shared Metronic UI for Webhook Tester, Request Builder and Email Tools. */
(() => {
  function init(root, tool) {
    if (!root || root.dataset.networkDeveloperReady) return;
    root.dataset.networkDeveloperReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const node = (tag, text = "", classes = "") => {
      const item = document.createElement(tag);
      item.className = classes;
      item.textContent = text;
      return item;
    };
    const input = (type = "text", placeholder = "") => {
      const item = document.createElement("input");
      item.type = type;
      item.className = "form-control form-control-sm";
      item.placeholder = placeholder;
      return item;
    };
    const textarea = (placeholder = "", rows = 6) => {
      const item = document.createElement("textarea");
      item.className = "form-control form-control-sm font-monospace";
      item.placeholder = placeholder;
      item.rows = rows;
      return item;
    };
    const api = async (path = "", options = {}) =>
      (await App.request((root.dataset.apiBase || "/api/addons/" + encodeURIComponent(tool)) + path, options)).data;

    function notice(anchor, message, error = false) {
      return App.actionNotice(anchor, message, error);
    }

    function copy(value, anchor) {
      const fallback = () => {
        const area = document.createElement("textarea");
        area.value = value;
        document.body.append(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      };
      Promise.resolve(navigator.clipboard?.writeText ? navigator.clipboard.writeText(value) : fallback())
        .then(() => notice(anchor, t("Đã sao chép.", "Copied.")))
        .catch(() => notice(anchor, t("Không thể sao chép.", "Unable to copy."), true));
    }

    function valueRow(label, value) {
      const row = node("div", "", "d-flex flex-wrap justify-content-between gap-2 py-2 border-bottom");
      row.append(
        node("span", label, "text-muted"),
        node(
          "span",
          value === undefined || value === null || value === "" ? "—" : String(value),
          "fw-semibold text-break"
        )
      );
      return row;
    }

    function card(title, description = "") {
      const wrapper = node("section", "", "card border");
      const header = node("div", "", "card-header");
      const titleWrap = node("div", "", "card-title flex-column align-items-start gap-1");
      titleWrap.append(node("h2", title, "fw-bold mb-0"));
      if (description) titleWrap.append(node("span", description, "text-muted fs-7"));
      header.append(titleWrap);
      const body = node("div", "", "card-body");
      wrapper.append(header, body);
      return { wrapper, body };
    }

    function setupRequestBuilder() {
      const view = card(
        t("Request Builder / Mini Postman", "Request Builder / Mini Postman"),
        t(
          "Gửi HTTP request tới URL công khai; localhost và mạng riêng bị chặn để chống SSRF.",
          "Send HTTP requests to public URLs; localhost and private networks are blocked against SSRF."
        )
      );
      const form = document.createElement("form");
      const grid = node("div", "", "row g-4");
      const methodGroup = node("div", "", "col-12 col-md-3");
      const urlGroup = node("div", "", "col-12 col-md-9");
      const method = document.createElement("select");
      method.className = "form-select form-select-sm";
      for (const value of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value;
        method.append(option);
      }
      const url = input("url", "https://example.com/api");
      url.required = true;
      methodGroup.append(node("label", "Method", "form-label fw-semibold"), method);
      urlGroup.append(node("label", "URL", "form-label fw-semibold"), url);
      grid.append(methodGroup, urlGroup);

      const headers = textarea('{"accept":"application/json"}', 6);
      const body = textarea('{"hello":"world"}', 8);
      const headersGroup = node("div", "", "col-12 col-lg-6");
      const bodyGroup = node("div", "", "col-12 col-lg-6");
      headersGroup.append(node("label", t("Headers dạng JSON", "Headers as JSON"), "form-label fw-semibold"), headers);
      bodyGroup.append(node("label", t("Request body", "Request body"), "form-label fw-semibold"), body);
      grid.append(headersGroup, bodyGroup);

      const actions = node("div", "", "d-flex justify-content-end mt-5");
      const send = node("button", t("Gửi request", "Send request"), "btn btn-sm btn-primary");
      send.type = "submit";
      actions.append(send);
      form.append(grid, actions);

      const response = node("div", "", "mt-6 d-none");
      view.body.append(form, response);
      mount.replaceChildren(view.wrapper);

      function render(result) {
        response.replaceChildren();
        response.classList.remove("d-none");

        const summary = node("div", "", "row g-4 mb-5");
        const left = node("div", "", "col-12 col-lg-5");
        const leftCard = node("div", "", "border rounded p-4 h-100");
        leftCard.append(
          valueRow("HTTP", result.statusCode + " " + (result.statusMessage || "")),
          valueRow(t("URL cuối", "Final URL"), result.finalUrl),
          valueRow(t("IP đích", "Destination IP"), result.resolvedAddress),
          valueRow(t("Thời gian", "Time"), result.totalDurationMs + " ms"),
          valueRow(t("Body bị cắt", "Body truncated"), result.truncated ? t("Có", "Yes") : t("Không", "No"))
        );
        left.append(leftCard);

        const right = node("div", "", "col-12 col-lg-7");
        const headerCard = node("div", "", "border rounded p-4 h-100");
        headerCard.append(node("h3", "Response headers", "fs-6 mb-3"));
        for (const [key, value] of Object.entries(result.headers || {})) headerCard.append(valueRow(key, value));
        right.append(headerCard);
        summary.append(left, right);
        response.append(summary);

        if (result.redirects?.length) {
          const redirectCard = node("div", "", "border rounded p-4 mb-5");
          redirectCard.append(node("h3", t("Chuỗi chuyển hướng", "Redirect chain"), "fs-6 mb-3"));
          for (const item of result.redirects)
            redirectCard.append(valueRow("HTTP " + item.statusCode, item.from + " → " + item.to));
          response.append(redirectCard);
        }

        const bodyCard = node("div", "", "border rounded p-4");
        bodyCard.append(node("h3", "Response body", "fs-6 mb-3"));
        const output = document.createElement("pre");
        output.className = "bg-light rounded p-4 fs-7 mb-0 text-break";
        output.style.whiteSpace = "pre-wrap";
        output.textContent = result.body || "";
        bodyCard.append(output);
        response.append(bodyCard);
      }

      form.addEventListener("submit", async event => {
        event.preventDefault();
        App.clearActionNotice(actions);
        send.disabled = true;
        try {
          let parsedHeaders = {};
          if (headers.value.trim()) parsedHeaders = JSON.parse(headers.value);
          render(
            await api("/request", {
              method: "POST",
              body: {
                method: method.value,
                url: url.value.trim(),
                headers: parsedHeaders,
                body: body.value
              }
            })
          );
          notice(actions, t("Request hoàn tất.", "Request completed."));
        } catch (error) {
          notice(actions, error.message || t("Không thể gửi request.", "Unable to send request."), true);
        } finally {
          send.disabled = false;
        }
      });
    }

    function setupEmailTools() {
      const view = card(
        t("Email Tools", "Email Tools"),
        t(
          "Kiểm tra cú pháp email, MX, SPF, DMARC và MTA-STS của domain mà không gửi email.",
          "Check email syntax, MX, SPF, DMARC and MTA-STS without sending email."
        )
      );
      const form = document.createElement("form");
      const email = input("email", "user@example.com");
      email.required = true;
      email.maxLength = 320;
      const group = node("div", "", "row g-4 align-items-end");
      const field = node("div", "", "col-12 col-lg-9");
      field.append(node("label", "Email", "form-label fw-semibold"), email);
      const actionCol = node("div", "", "col-12 col-lg-3");
      const actions = node("div");
      const check = node("button", t("Kiểm tra", "Check"), "btn btn-sm btn-primary w-100");
      check.type = "submit";
      actions.append(check);
      actionCol.append(actions);
      group.append(field, actionCol);
      form.append(group);

      const resultHost = node("div", "", "mt-6 d-none");
      view.body.append(form, resultHost);
      mount.replaceChildren(view.wrapper);

      form.addEventListener("submit", async event => {
        event.preventDefault();
        App.clearActionNotice(actions);
        check.disabled = true;
        try {
          const result = await api("/check", { method: "POST", body: { email: email.value.trim() } });
          resultHost.replaceChildren();
          resultHost.classList.remove("d-none");

          const summary = node("div", "", "row g-4");
          const basic = node("div", "", "col-12 col-lg-4");
          const basicCard = node("div", "", "border rounded p-4 h-100");
          basicCard.append(
            valueRow("Email", result.email),
            valueRow("Domain", result.domain),
            valueRow(t("Cú pháp", "Syntax"), result.syntaxValid ? t("Hợp lệ", "Valid") : t("Không hợp lệ", "Invalid")),
            valueRow("MX", result.hasMailExchange ? t("Có", "Present") : t("Không có", "Missing"))
          );
          basic.append(basicCard);

          const dnsCol = node("div", "", "col-12 col-lg-8");
          const dnsCard = node("div", "", "border rounded p-4 h-100");
          const sections = [
            ["MX", (result.mx || []).map(item => item.priority + " " + item.exchange)],
            ["SPF", result.spf || []],
            ["DMARC", result.dmarc || []],
            ["MTA-STS", result.mtaSts || []]
          ];
          for (const [label, values] of sections) {
            dnsCard.append(node("div", label, "fw-semibold mt-2"));
            dnsCard.append(node("div", values.length ? values.join("\n") : "—", "font-monospace fs-7 text-break mb-3"));
          }
          dnsCol.append(dnsCard);
          summary.append(basic, dnsCol);
          resultHost.append(summary);
          notice(actions, t("Đã kiểm tra email/domain.", "Email/domain check completed."));
        } catch (error) {
          notice(actions, error.message || t("Không thể kiểm tra email.", "Unable to check email."), true);
        } finally {
          check.disabled = false;
        }
      });
    }

    function setupWebhookTester() {
      const heading = node("div", "", "mb-5");
      heading.append(
        node("h2", t("Webhook Tester", "Webhook Tester"), "fw-bold mb-1"),
        node(
          "div",
          t(
            "Tạo endpoint tạm, nhận webhook và xem method, headers, body, IP theo thời gian gần thực.",
            "Create temporary endpoints and inspect webhook method, headers, body and IP in near real time."
          ),
          "text-muted fs-7"
        )
      );

      const creator = node("section", "", "card border mb-5");
      const creatorBody = node("div", "", "card-body");
      const form = document.createElement("form");
      const grid = node("div", "", "row g-4 align-items-end");
      const nameGroup = node("div", "", "col-12 col-md-4");
      const slugGroup = node("div", "", "col-12 col-md-5");
      const daysGroup = node("div", "", "col-12 col-md-3");
      const name = input("text", t("Webhook thanh toán", "Payment webhook"));
      name.required = true;
      name.maxLength = 120;
      const slug = input("text", t("de-trong-de-tu-sinh", "leave-blank-for-random"));
      const days = document.createElement("select");
      days.className = "form-select form-select-sm";
      for (const value of [1, 7, 30]) {
        const option = document.createElement("option");
        option.value = String(value);
        option.textContent = value + " " + t("ngày", "days");
        if (value === 7) option.selected = true;
        days.append(option);
      }
      nameGroup.append(node("label", t("Tên endpoint", "Endpoint name"), "form-label fw-semibold"), name);
      slugGroup.append(node("label", "Custom URL", "form-label fw-semibold"), slug);
      daysGroup.append(node("label", t("Tự hết hạn", "Expires after"), "form-label fw-semibold"), days);
      grid.append(nameGroup, slugGroup, daysGroup);

      const creatorActions = node("div", "", "d-flex justify-content-end mt-5");
      const create = node("button", t("Tạo endpoint", "Create endpoint"), "btn btn-sm btn-primary");
      create.type = "submit";
      creatorActions.append(create);
      form.append(grid, creatorActions);
      creatorBody.append(form);
      creator.append(creatorBody);

      const boxesHost = node("div", "", "row g-4 mb-5");
      const eventsCard = node("section", "", "card border d-none");
      const eventsHeader = node("div", "", "card-header");
      const eventsTitle = node("div", t("Sự kiện webhook", "Webhook events"), "card-title fw-bold");
      const eventsHeaderActions = node("div", "", "card-toolbar");
      eventsHeader.append(eventsTitle, eventsHeaderActions);
      const eventsBody = node("div", "", "card-body");
      eventsCard.append(eventsHeader, eventsBody);
      mount.replaceChildren(heading, creator, boxesHost, eventsCard);

      let selected = null;
      let liveBusy = false;
      let livePending = false;

      async function loadEvents(box) {
        selected = box;
        eventsCard.classList.remove("d-none");
        eventsTitle.textContent = t("Sự kiện: ", "Events: ") + box.name;
        eventsHeaderActions.replaceChildren();
        const refresh = node("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light-primary");
        refresh.type = "button";
        refresh.addEventListener("click", () => loadEvents(box));
        eventsHeaderActions.append(refresh);

        try {
          const events = await api("/boxes/" + encodeURIComponent(box.id) + "/events");
          eventsBody.replaceChildren();
          if (!events.length) {
            eventsBody.append(node("div", t("Chưa nhận webhook nào.", "No webhooks received yet."), "text-muted"));
            return;
          }
          for (const event of events) {
            const details = document.createElement("details");
            details.className = "border rounded p-4 mb-3";
            const summary = node(
              "summary",
              event.method + " · " + new Date(event.createdAt).toLocaleString() + " · " + (event.ip || "—"),
              "fw-semibold cursor-pointer"
            );
            const meta = node("div", "", "mt-4");
            meta.append(
              valueRow(t("Đường dẫn", "Path"), event.path || "/"),
              valueRow(t("Query", "Query"), JSON.stringify(event.query || {}))
            );
            const headers = document.createElement("pre");
            headers.className = "bg-light rounded p-3 fs-8 mt-3";
            headers.style.whiteSpace = "pre-wrap";
            headers.textContent = JSON.stringify(event.headers || {}, null, 2);
            const body = document.createElement("pre");
            body.className = "bg-light rounded p-3 fs-8 mt-3 mb-0";
            body.style.whiteSpace = "pre-wrap";
            body.textContent = event.body || "";
            meta.append(
              node("div", "Headers", "fw-semibold mt-3"),
              headers,
              node("div", "Body", "fw-semibold mt-3"),
              body
            );
            details.append(summary, meta);
            eventsBody.append(details);
          }
        } catch (error) {
          notice(eventsHeaderActions, error.message, true);
        }
      }

      async function loadBoxes() {
        const boxes = await api("/boxes");
        if (!root.isConnected) return;
        if (selected && !boxes.some(box => box.id === selected.id)) {
          selected = null;
          eventsCard.classList.add("d-none");
        }
        boxesHost.replaceChildren();
        if (!boxes.length) {
          boxesHost.append(
            node("div", t("Chưa có endpoint webhook nào.", "No webhook endpoints yet."), "col-12 text-muted")
          );
          return;
        }

        for (const box of boxes) {
          const col = node("div", "", "col-12 col-xl-6");
          const item = node("article", "", "card border h-100");
          const body = node("div", "", "card-body d-flex flex-column");
          const top = node("div", "", "d-flex justify-content-between gap-3 mb-3");
          const title = node("div");
          title.append(
            node("h3", box.name, "fs-5 mb-1"),
            node(
              "div",
              box.active ? t("Đang nhận webhook", "Receiving webhooks") : t("Đã tạm dừng", "Paused"),
              box.active ? "text-success fs-8" : "text-muted fs-8"
            )
          );
          const badge = node("span", String(box.eventCount), "badge badge-light-primary");
          top.append(title, badge);

          const endpoint = location.origin + (root.dataset.sharePrefix || "/share/webhook/") + box.slug;
          const urlBox = node("div", endpoint, "border rounded bg-light p-3 font-monospace fs-7 text-break mb-3");
          const meta = node("div", "", "text-muted fs-8 mb-4");
          meta.textContent =
            t("Hết hạn: ", "Expires: ") +
            new Date(box.expiresAt).toLocaleString() +
            (box.lastEventAt ? " · " + t("Lần cuối: ", "Last: ") + new Date(box.lastEventAt).toLocaleString() : "");

          let actions;
          const run = async (task, success) => {
            App.clearActionNotice(actions);
            try {
              await task();
              await loadBoxes();
              notice(boxesHost, success);
            } catch (error) {
              notice(actions?.isConnected ? actions : boxesHost, error.message, true);
            }
          };
          actions = App.actionMenu(
            [
              { label: t("Xem sự kiện", "View events"), action: () => loadEvents(box) },
              { label: t("Sao chép URL", "Copy URL"), action: () => copy(endpoint, actions) },
              {
                label: box.active ? t("Tạm dừng", "Pause") : t("Bật lại", "Resume"),
                action: () =>
                  run(
                    () =>
                      api("/boxes/" + encodeURIComponent(box.id), {
                        method: "PATCH",
                        body: { active: !box.active }
                      }),
                    box.active
                      ? t("Đã tạm dừng endpoint.", "Endpoint paused.")
                      : t("Đã bật endpoint.", "Endpoint resumed.")
                  )
              },
              {
                label: t("Xóa lịch sử", "Clear events"),
                action: async () => {
                  if (!(await App.confirm(t("Xóa toàn bộ sự kiện đã nhận?", "Clear all received events?")))) return;
                  run(
                    () => api("/boxes/" + encodeURIComponent(box.id) + "/clear", { method: "POST", body: {} }),
                    t("Đã xóa lịch sử.", "Events cleared.")
                  );
                }
              },
              { divider: true },
              {
                label: t("Xóa endpoint", "Delete endpoint"),
                danger: true,
                action: async () => {
                  if (!(await App.confirm(t("Xóa endpoint webhook này?", "Delete this webhook endpoint?")))) return;
                  run(
                    () => api("/boxes/" + encodeURIComponent(box.id), { method: "DELETE" }),
                    t("Đã xóa endpoint.", "Endpoint deleted.")
                  );
                }
              }
            ],
            { label: t("Thao tác", "Actions") }
          );

          body.append(top, urlBox, meta, actions);
          item.append(body);
          col.append(item);
          boxesHost.append(col);
        }
      }

      form.addEventListener("submit", async event => {
        event.preventDefault();
        App.clearActionNotice(creatorActions);
        create.disabled = true;
        try {
          await api("/boxes", {
            method: "POST",
            body: {
              name: name.value.trim(),
              slug: slug.value.trim(),
              days: Number(days.value)
            }
          });
          name.value = "";
          slug.value = "";
          notice(creatorActions, t("Đã tạo endpoint webhook.", "Webhook endpoint created."));
          await loadBoxes();
        } catch (error) {
          notice(creatorActions, error.message || t("Không thể tạo endpoint.", "Unable to create endpoint."), true);
        } finally {
          create.disabled = false;
        }
      });

      const socket = window.App?.socket;
      const refreshLive = async () => {
        if (!root.isConnected || document.hidden) return;
        if (liveBusy) {
          livePending = true;
          return;
        }
        liveBusy = true;
        livePending = false;
        try {
          await loadBoxes();
          if (selected && root.isConnected) await loadEvents(selected);
        } catch (error) {
          if (root.isConnected) notice(creatorActions, error.message, true);
        } finally {
          liveBusy = false;
          if (livePending) {
            livePending = false;
            void refreshLive();
          }
        }
      };
      const visible = () => {
        if (!document.hidden) void refreshLive();
      };
      socket?.on("webhook:changed", refreshLive);
      socket?.on("connect", refreshLive);
      document.addEventListener("visibilitychange", visible);
      const observer = new MutationObserver(() => {
        if (root.isConnected) return;
        socket?.off("webhook:changed", refreshLive);
        socket?.off("connect", refreshLive);
        document.removeEventListener("visibilitychange", visible);
        observer.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      void refreshLive();
    }

    if (tool === "request-builder") setupRequestBuilder();
    else if (tool === "email-tools") setupEmailTools();
    else if (tool === "webhook-tester") setupWebhookTester();
  }

  window.NetworkDeveloperTools = { init };
})();
