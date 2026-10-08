/** P7 provider/release smoke evidence dashboard. */
window.renderReleaseSmoke = async (panel, vi, options = {}) => {
  const t = (vn, en) => (vi ? vn : en);
  const canWrite = options.canWrite === true;
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const request = async (path, options) => (await App.request(path, options)).data;
  const fmt = value => (value ? new Date(value).toLocaleString(vi ? "vi-VN" : "en-US") : "—");
  const shortSha = value => (value ? String(value).slice(0, 9) : "UNKNOWN");
  const statusMeta = status =>
    ({
      pass: [t("PASS", "PASS"), "success"],
      fail: [t("FAIL", "FAIL"), "danger"],
      stale: [t("STALE", "STALE"), "warning"],
      inactive: [t("Không hoạt động", "INACTIVE"), "secondary"],
      not_configured: [t("Chưa cấu hình", "NOT CONFIGURED"), "secondary"]
    })[status] || [String(status || "—").toUpperCase(), "secondary"];

  const header = node("div", "", "d-flex flex-column flex-lg-row justify-content-between gap-4 mb-6");
  const heading = node("div");
  heading.append(
    node("h2", "Provider & Release Smoke", "fs-2 fw-bold mb-1"),
    node(
      "div",
      t(
        "Bằng chứng kiểm tra provider thật và browser matrix theo đúng release đang chạy.",
        "Live provider evidence and browser matrix for the exact running release."
      ),
      "text-muted fs-7"
    )
  );
  const actions = node("div", "", "d-flex flex-wrap gap-2 align-self-start");
  const runAll = node("button", t("Chạy smoke đang dùng", "Run active smoke"), "btn btn-sm btn-primary");
  runAll.type = "button";
  runAll.disabled = !canWrite;
  const refresh = node("button", t("Làm mới", "Refresh"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  actions.append(runAll, refresh);
  header.append(heading, actions);

  const notice = node("div", "", "mb-5");
  const releaseCard = node("div", "", "card border mb-6");
  const providerHost = node("div", "", "row g-4");
  panel.replaceChildren(header, notice, releaseCard, providerHost);

  function showNotice(message, error = false) {
    App.toast(message, error);
  }

  function renderRelease(data) {
    const body = node("div", "", "card-body p-5");
    const top = node("div", "", "d-flex flex-column flex-md-row justify-content-between gap-4");
    const left = node("div");
    left.append(
      node("div", t("Release đang chạy", "Running release"), "text-muted fs-7 fw-semibold"),
      node("div", "Core " + data.release.coreVersion, "fs-3 fw-bold"),
      node("div", "SHA " + shortSha(data.release.releaseSha), "font-monospace text-muted fs-7")
    );
    const meta = statusMeta(data.ready ? "pass" : "stale");
    const badge = node(
      "span",
      data.ready
        ? t("Sẵn sàng release", "Release ready")
        : data.state === "unknown"
          ? t("Không xác định SHA", "UNKNOWN SHA")
          : data.state === "failed"
            ? t("Release thất bại", "Release failed")
            : t("Đang chờ bằng chứng", "Awaiting evidence"),
      "badge badge-light-" + meta[1] + " fs-7"
    );
    top.append(left, badge);
    body.append(
      top,
      node(
        "div",
        t(
          "Evidence chỉ hợp lệ cho đúng core/version + commit hiện tại và tối đa " + data.freshnessHours + " giờ.",
          "Evidence must match the current core/version + commit and be no older than " +
            data.freshnessHours +
            " hours."
        ),
        "text-muted fs-8 mt-3"
      )
    );
    releaseCard.replaceChildren(body);
  }

  function renderProviders(data) {
    providerHost.replaceChildren();
    for (const item of data.providers) {
      const col = node("div", "", "col-12 col-xl-6");
      const card = node("div", "", "card border h-100");
      const body = node("div", "", "card-body p-5");
      const top = node("div", "", "d-flex justify-content-between gap-3 mb-3");
      const info = node("div");
      info.append(
        node("h3", item.label, "fs-5 fw-bold mb-1"),
        node("div", item.group.toUpperCase(), "text-muted fs-8")
      );
      const meta = statusMeta(item.status);
      top.append(info, node("span", meta[0], "badge badge-light-" + meta[1] + " align-self-start"));
      body.append(top);

      const details = node("div", "", "row g-2 mb-3");
      for (const [label, value] of [
        [t("Cấu hình", "Configured"), item.configured ? t("Có", "Yes") : t("Không", "No")],
        [t("Đang dùng", "Active"), item.enabled ? t("Có", "Yes") : t("Không", "No")],
        [t("Lần smoke", "Last smoke"), item.evidence ? fmt(item.evidence.completedAt) : "—"],
        [t("Thời gian", "Duration"), item.evidence ? Math.round(item.evidence.durationMs) + " ms" : "—"]
      ]) {
        const metric = node("div", "", "col-6");
        metric.append(node("div", label, "text-muted fs-8"), node("div", value, "fw-semibold fs-7"));
        details.append(metric);
      }
      body.append(details);

      if (item.evidence?.error) {
        body.append(
          node(
            "div",
            (item.evidence.error.code ? item.evidence.error.code + " · " : "") + item.evidence.error.message,
            "alert alert-danger py-2 px-3 fs-8 text-break mb-3"
          )
        );
      } else if (item.evidence) {
        body.append(
          node(
            "div",
            t("Evidence: ", "Evidence: ") +
              item.evidence.source +
              " · core " +
              item.evidence.coreVersion +
              " · " +
              shortSha(item.evidence.releaseSha),
            "text-muted fs-8 mb-3"
          )
        );
      }

      if (canWrite && !item.external && item.configured) {
        const run = node("button", t("Chạy kiểm tra", "Run smoke"), "btn btn-sm btn-light-primary");
        run.type = "button";
        run.addEventListener("click", async () => {
          run.disabled = true;
          try {
            await request("/api/admin/system/release-smoke/" + encodeURIComponent(item.id) + "/run", {
              method: "POST",
              body: { allowInactive: !item.enabled }
            });
            showNotice(t("Smoke hoàn tất: ", "Smoke completed: ") + item.label);
            await load();
          } catch (error) {
            showNotice(error.message, true);
            await load();
          } finally {
            run.disabled = false;
          }
        });
        body.append(run);
      }
      card.append(body);
      col.append(card);
      providerHost.append(col);
    }
  }

  async function load() {
    const data = await request("/api/admin/system/release-smoke");
    renderRelease(data);
    renderProviders(data);
  }

  refresh.addEventListener("click", async () => {
    refresh.disabled = true;
    try {
      await load();
    } catch (error) {
      showNotice(error.message, true);
    } finally {
      refresh.disabled = false;
    }
  });

  runAll.addEventListener("click", async () => {
    if (!canWrite) return;
    runAll.disabled = true;
    try {
      const result = await request("/api/admin/system/release-smoke/run", {
        method: "POST",
        body: {}
      });
      showNotice(
        result.status === "pass"
          ? t("Tất cả provider đang dùng đã PASS.", "All active providers passed.")
          : t("Có provider FAIL. Xem chi tiết bên dưới.", "One or more providers failed."),
        result.status !== "pass"
      );
      await load();
    } catch (error) {
      showNotice(error.message, true);
      await load().catch(() => {});
    } finally {
      runAll.disabled = !canWrite;
    }
  });

  try {
    await load();
  } catch (error) {
    showNotice(error.message, true);
  }
};
