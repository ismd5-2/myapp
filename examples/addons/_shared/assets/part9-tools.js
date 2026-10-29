/** Shared client UI for Subnet Calculator, Website Screenshot and Source Viewer. */
(() => {
  function init(root, tool) {
    if (!root || root.dataset.part9Ready) return;
    root.dataset.part9Ready = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const node = (tag, value = "", classes = "") => {
      const el = document.createElement(tag);
      el.className = classes;
      el.textContent = value;
      return el;
    };
    const keyValue = (label, value) => {
      const row = node("div", "", "d-flex flex-wrap justify-content-between gap-2 py-2 border-bottom");
      row.append(node("span", label, "text-muted"), node("span", String(value ?? "—"), "fw-semibold text-break"));
      return row;
    };

    if (tool === "subnet-calculator") return subnet();
    if (tool === "website-screenshot") return screenshot();
    if (tool === "source-viewer") return sourceViewer();

    function shell(title, description) {
      const card = node("section", "", "card border");
      const header = node("div", "", "card-header");
      const heading = node("div", "", "card-title flex-column align-items-start gap-1");
      heading.append(node("h2", title, "fw-bold mb-0"), node("span", description, "text-muted fs-7"));
      header.append(heading);
      const body = node("div", "", "card-body");
      card.append(header, body);
      mount.replaceChildren(card);
      return body;
    }

    function ipv4Number(value) {
      const parts = String(value || "")
        .trim()
        .split(".");
      if (parts.length !== 4) throw new Error(t("IPv4 không hợp lệ.", "Invalid IPv4 address."));
      let result = 0;
      for (const part of parts) {
        if (!/^\d{1,3}$/.test(part)) throw new Error(t("IPv4 không hợp lệ.", "Invalid IPv4 address."));
        const number = Number(part);
        if (number < 0 || number > 255) throw new Error(t("IPv4 không hợp lệ.", "Invalid IPv4 address."));
        result = (result * 256 + number) >>> 0;
      }
      return result >>> 0;
    }

    function ipv4Text(value) {
      const number = value >>> 0;
      return [24, 16, 8, 0].map(shift => (number >>> shift) & 255).join(".");
    }

    function prefixMask(prefix) {
      if (prefix === 0) return 0;
      return (0xffffffff << (32 - prefix)) >>> 0;
    }

    function subnet() {
      const body = shell(
        t("IP / Subnet Calculator", "IP / Subnet Calculator"),
        t(
          "Tính CIDR IPv4, subnet mask, network, broadcast, host range và số host ngay trong trình duyệt.",
          "Calculate IPv4 CIDR, subnet mask, network, broadcast, host range and host count entirely in-browser."
        )
      );
      const form = document.createElement("form");
      const grid = node("div", "", "row g-4");
      const ipGroup = node("div", "", "col-12 col-md-8");
      const prefixGroup = node("div", "", "col-12 col-md-4");
      const ip = document.createElement("input");
      const prefix = document.createElement("input");
      ip.className = prefix.className = "form-control form-control-sm";
      ip.required = true;
      ip.value = "192.168.1.10";
      prefix.type = "number";
      prefix.min = "0";
      prefix.max = "32";
      prefix.required = true;
      prefix.value = "24";
      ipGroup.append(node("label", "IPv4", "form-label fw-semibold"), ip);
      prefixGroup.append(node("label", "CIDR", "form-label fw-semibold"), prefix);
      grid.append(ipGroup, prefixGroup);
      const actions = node("div", "", "d-flex justify-content-end mt-5");
      const submit = node("button", t("Tính subnet", "Calculate subnet"), "btn btn-sm btn-primary");
      submit.type = "submit";
      actions.append(submit);
      const result = node("div", "", "mt-6 d-none");
      form.append(grid, actions);
      body.append(form, result);

      form.addEventListener("submit", event => {
        event.preventDefault();
        try {
          const address = ipv4Number(ip.value);
          const cidr = Number(prefix.value);
          if (!Number.isInteger(cidr) || cidr < 0 || cidr > 32)
            throw new Error(t("CIDR phải từ 0 đến 32.", "CIDR must be between 0 and 32."));
          const mask = prefixMask(cidr);
          const network = (address & mask) >>> 0;
          const broadcast = (network | (~mask >>> 0)) >>> 0;
          const total = 2 ** (32 - cidr);
          const usable = cidr >= 31 ? total : Math.max(0, total - 2);
          const first = cidr >= 31 ? network : (network + 1) >>> 0;
          const last = cidr >= 31 ? broadcast : (broadcast - 1) >>> 0;
          result.replaceChildren(
            keyValue("CIDR", ipv4Text(address) + "/" + cidr),
            keyValue(t("Subnet mask", "Subnet mask"), ipv4Text(mask)),
            keyValue(t("Network", "Network"), ipv4Text(network)),
            keyValue(t("Broadcast", "Broadcast"), ipv4Text(broadcast)),
            keyValue(t("Host đầu", "First host"), ipv4Text(first)),
            keyValue(t("Host cuối", "Last host"), ipv4Text(last)),
            keyValue(t("Tổng địa chỉ", "Total addresses"), total.toLocaleString()),
            keyValue(t("Host sử dụng", "Usable hosts"), usable.toLocaleString())
          );
          result.classList.remove("d-none");
          App.toast(t("Đã tính subnet.", "Subnet calculated."));
        } catch (error) {
          App.toast(error.message, true);
        }
      });
    }

    function screenshot() {
      const body = shell(
        t("Website Screenshot", "Website Screenshot"),
        t(
          "Xác thực website công khai rồi tạo ảnh xem trước desktop qua dịch vụ screenshot bên thứ ba.",
          "Validate a public website, then create a desktop preview through a third-party screenshot service."
        )
      );
      const form = document.createElement("form");
      const input = document.createElement("input");
      input.type = "url";
      input.required = true;
      input.maxLength = 3000;
      input.placeholder = "https://example.com";
      input.className = "form-control form-control-sm";
      const actions = node("div", "", "d-flex justify-content-end mt-4");
      const submit = node("button", t("Tạo ảnh", "Create screenshot"), "btn btn-sm btn-primary");
      submit.type = "submit";
      actions.append(submit);
      const result = node("div", "", "mt-6 d-none");
      form.append(node("label", "URL", "form-label fw-semibold"), input, actions);
      body.append(
        form,
        node(
          "div",
          t(
            "Lưu ý: URL công khai sẽ được gửi tới image.thum.io để dựng ảnh; không dùng cho URL riêng tư hoặc dữ liệu nhạy cảm.",
            "Note: the public URL is sent to image.thum.io to render the image; do not use private URLs or sensitive data."
          ),
          "alert alert-info mt-4 mb-0"
        ),
        result
      );

      form.addEventListener("submit", async event => {
        event.preventDefault();
        submit.disabled = true;
        try {
          const response = await App.request(
            (root.dataset.apiBase || "/api/addons/internet-tools/website-screenshot") + "/prepare",
            {
              method: "POST",
              body: { url: input.value.trim() }
            }
          );
          const data = response.data;
          const image = document.createElement("img");
          image.src = data.provider;
          image.alt = t("Ảnh chụp website", "Website screenshot");
          image.loading = "lazy";
          image.referrerPolicy = "no-referrer";
          image.className = "img-fluid rounded border";
          const info = node("div", "", "mb-4");
          info.append(
            keyValue("HTTP", data.statusCode),
            keyValue(t("URL cuối", "Final URL"), data.finalUrl),
            keyValue(t("IP đích", "Destination IP"), data.resolvedAddress)
          );
          const tools = node("div", "", "d-flex justify-content-end mt-3");
          tools.append(
            App.actionMenu(
              [
                { label: t("Mở ảnh ở tab mới", "Open image in new tab"), href: data.provider, target: "_blank" },
                { label: t("Mở website", "Open website"), href: data.finalUrl, target: "_blank" }
              ],
              { label: t("Thao tác", "Actions") }
            )
          );
          result.replaceChildren(info, image, tools);
          result.classList.remove("d-none");
          App.toast(t("Đã tạo yêu cầu ảnh.", "Screenshot request created."));
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          submit.disabled = false;
        }
      });
    }

    function sourceViewer() {
      const body = shell(
        t("Website Source Viewer", "Website Source Viewer"),
        t(
          "Tải tối đa 512 KiB HTML/text từ website công khai và hiển thị như text, không thực thi script.",
          "Fetch up to 512 KiB of HTML/text from a public website and display it as text without executing scripts."
        )
      );
      const form = document.createElement("form");
      const input = document.createElement("input");
      input.type = "url";
      input.required = true;
      input.maxLength = 3000;
      input.placeholder = "https://example.com";
      input.className = "form-control form-control-sm";
      const actions = node("div", "", "d-flex justify-content-end mt-4");
      const submit = node("button", t("Xem source", "View source"), "btn btn-sm btn-primary");
      submit.type = "submit";
      actions.append(submit);
      const result = node("div", "", "mt-6 d-none");
      form.append(node("label", "URL", "form-label fw-semibold"), input, actions);
      body.append(form, result);

      form.addEventListener("submit", async event => {
        event.preventDefault();
        submit.disabled = true;
        try {
          const response = await App.request(
            (root.dataset.apiBase || "/api/addons/internet-tools/source-viewer") + "/source",
            {
              method: "POST",
              body: { url: input.value.trim() }
            }
          );
          const data = response.data;
          const info = node("div", "", "mb-4");
          info.append(
            keyValue("HTTP", data.statusCode + " " + (data.statusMessage || "")),
            keyValue(t("URL cuối", "Final URL"), data.finalUrl),
            keyValue(t("Loại nội dung", "Content type"), data.contentType),
            keyValue(t("IP đích", "Destination IP"), data.resolvedAddress),
            keyValue(t("Thời gian", "Duration"), data.durationMs + " ms"),
            keyValue(t("Bị cắt", "Truncated"), data.truncated ? t("Có", "Yes") : t("Không", "No"))
          );
          const source = document.createElement("textarea");
          source.className = "form-control font-monospace fs-8";
          source.rows = 24;
          source.readOnly = true;
          source.value = String(data.source || "").slice(
            0,
            App.addonLimit?.(root, "sourcePreviewChars", 524288) ?? 524288
          );
          const toolbar = node("div", "", "d-flex justify-content-end mt-3");
          toolbar.append(
            App.actionMenu(
              [
                {
                  label: t("Sao chép source", "Copy source"),
                  action: async () => {
                    await navigator.clipboard.writeText(source.value);
                    App.toast(t("Đã sao chép source.", "Source copied."));
                  }
                },
                {
                  label: t("Tải source", "Download source"),
                  action: () => {
                    const blob = new Blob([source.value], { type: "text/plain;charset=utf-8" });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = "source.html.txt";
                    document.body.append(link);
                    link.click();
                    link.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 1200);
                  }
                }
              ],
              { label: t("Thao tác", "Actions") }
            )
          );
          result.replaceChildren(info, source, toolbar);
          result.classList.remove("d-none");
          App.toast(t("Đã tải source.", "Source loaded."));
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          submit.disabled = false;
        }
      });
    }
  }

  window.Part9Tools = { init };
})();
