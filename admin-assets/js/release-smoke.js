/** P7 provider/release smoke evidence dashboard. */
window.renderReleaseSmoke = (panel, vi, options = {}) => {
  let disposed = false,
    generation = 0,
    writeBusy = false,
    controller = null;
  const active = () => !disposed && panel.isConnected;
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
      pass: [App.t("frontend.release_smoke.pass"), "success"],
      fail: [App.t("frontend.release_smoke.fail"), "danger"],
      stale: [App.t("frontend.release_smoke.stale"), "warning"],
      inactive: [App.t("frontend.release_smoke.inactive"), "secondary"],
      not_configured: [App.t("frontend.release_smoke.not_configured"), "secondary"]
    })[status] || [String(status || "—").toUpperCase(), "secondary"];

  const header = node("div", "", "d-flex flex-column flex-lg-row justify-content-between gap-4 mb-6");
  const heading = node("div");
  heading.append(
    node("h2", App.t("frontend.release_smoke.provider_release_smoke"), "fs-2 fw-bold mb-1"),
    node(
      "div",
      App.t("frontend.release_smoke.live_provider_evidence_and_browser_matrix_for_the_exact_running_r"),
      "text-muted fs-7"
    )
  );
  const actions = node("div", "", "d-flex flex-wrap gap-2 align-self-start");
  const runAll = node("button", App.t("frontend.release_smoke.run_active_smoke"), "btn btn-sm btn-primary");
  runAll.type = "button";
  runAll.disabled = !canWrite;
  const refresh = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
  refresh.type = "button";
  actions.append(runAll, refresh);
  header.append(heading, actions);

  const notice = node("div", "", "mb-5");
  const releaseCard = node("div", "", "card border mb-6");
  const providerHost = node("div", "", "row g-4");
  panel.replaceChildren(header, notice, releaseCard, providerHost);

  function showNotice(message, error = false) {
    if (active()) App.toast(message, error);
  }

  function renderRelease(data) {
    const body = node("div", "", "card-body p-5");
    const top = node("div", "", "d-flex flex-column flex-md-row justify-content-between gap-4");
    const left = node("div");
    left.append(
      node("div", App.t("frontend.release_smoke.running_release"), "text-muted fs-7 fw-semibold"),
      node("div", "Core " + data.release.coreVersion, "fs-3 fw-bold"),
      node("div", "SHA " + shortSha(data.release.releaseSha), "font-monospace text-muted fs-7")
    );
    const meta = statusMeta(data.ready ? "pass" : "stale");
    const badge = node(
      "span",
      data.ready
        ? App.t("frontend.release_smoke.release_ready")
        : data.state === "unknown"
          ? App.t("frontend.release_smoke.unknown_sha")
          : data.state === "failed"
            ? App.t("frontend.release_smoke.release_failed")
            : App.t("frontend.release_smoke.awaiting_evidence"),
      "badge badge-light-" + meta[1] + " fs-7"
    );
    top.append(left, badge);
    body.append(
      top,
      node(
        "div",
        App.t("frontend.release_smoke.evidence_must_match_the_current_core_version_commit_and_be_no_old", {
          freshnessHours: data.freshnessHours
        }),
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
        node("h3", item.label, "fs-5 fw-bold mb-1 text-break"),
        node("div", item.group.toUpperCase(), "text-muted fs-8")
      );
      const meta = statusMeta(item.status);
      top.append(info, node("span", meta[0], "badge badge-light-" + meta[1] + " align-self-start"));
      body.append(top);

      const details = node("div", "", "row g-2 mb-3");
      for (const [label, value] of [
        [App.t("frontend.release_smoke.configured"), item.configured ? App.t("common.yes") : App.t("common.no")],
        [App.t("frontend.release_smoke.active"), item.enabled ? App.t("common.yes") : App.t("common.no")],
        [App.t("frontend.release_smoke.last_smoke"), item.evidence ? fmt(item.evidence.completedAt) : "—"],
        [App.t("frontend.release_smoke.duration"), item.evidence ? Math.round(item.evidence.durationMs) + " ms" : "—"]
      ]) {
        const metric = node("div", "", "col-6");
        metric.append(node("div", label, "text-muted fs-8"), node("div", value, "fw-semibold fs-7"));
        details.append(metric);
      }
      body.append(details);

      if (item.evidence?.error) {
        const { code, message } = item.evidence.error;
        const googleFailure =
          item.id === "google_oauth"
            ? code === "invalid_client"
              ? App.t("request_failure.google_client")
              : code === "redirect_uri_mismatch"
                ? App.t("request_failure.google_redirect")
                : message === "request_failure.google_check"
                  ? App.t("request_failure.google_check")
                  : ""
            : "";
        body.append(
          node(
            "div",
            googleFailure || (code ? code + " · " : "") + message,
            "alert alert-danger py-2 px-3 fs-8 text-break mb-3"
          )
        );
      } else if (item.evidence) {
        body.append(
          node(
            "div",
            App.t("frontend.release_smoke.evidence") +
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
        const run = node("button", App.t("frontend.release_smoke.run_smoke"), "btn btn-sm btn-light-primary");
        run.type = "button";
        run.addEventListener("click", async () => {
          if (!active() || writeBusy) return;
          writeBusy = true;
          run.disabled = true;
          runAll.disabled = true;
          try {
            await request("/api/admin/system/release-smoke/" + encodeURIComponent(item.id) + "/run", {
              method: "POST",
              body: { allowInactive: !item.enabled }
            });
            showNotice(App.t("frontend.release_smoke.smoke_completed") + item.label);
            await load();
          } catch (error) {
            showNotice(error.message, true);
            await load();
          } finally {
            writeBusy = false;
            if (active()) {
              run.disabled = false;
              runAll.disabled = !canWrite;
            }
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
    if (!active()) return;
    controller?.abort();
    controller = new AbortController();
    const current = ++generation;
    try {
      const data = await request("/api/admin/system/release-smoke", { signal: controller.signal });
      if (!active() || current !== generation) return;
      notice.replaceChildren();
      renderRelease(data);
      renderProviders(data);
    } catch (error) {
      if (!active() || current !== generation || error.name === "AbortError") return;
      const retry = node("button", App.t("login_security.refresh"), "btn btn-sm btn-light-primary");
      retry.type = "button";
      retry.onclick = load;
      notice.replaceChildren(node("span", error.message, "text-break me-3"), retry);
    }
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
    if (!active() || !canWrite || writeBusy) return;
    writeBusy = true;
    runAll.disabled = true;
    try {
      const result = await request("/api/admin/system/release-smoke/run", {
        method: "POST",
        body: {}
      });
      showNotice(
        result.status === "pass"
          ? App.t("frontend.release_smoke.all_active_providers_passed")
          : App.t("frontend.release_smoke.one_or_more_providers_failed"),
        result.status !== "pass"
      );
      await load();
    } catch (error) {
      showNotice(error.message, true);
      await load().catch(() => {});
    } finally {
      writeBusy = false;
      if (active()) runAll.disabled = !canWrite;
    }
  });

  void load();
  return () => {
    disposed = true;
    generation++;
    controller?.abort();
  };
};
