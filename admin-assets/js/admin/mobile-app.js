"use strict";
(() => {
  window.AdminModuleRegistry.define("mobileApp", ctx => {
    const { App, panel, node, button, request, hasGrant, show } = ctx;
    const t = key => App.t(["mobile_app", key].join("."));
    const writer = hasGrant("settings.write");
    let disposed = false;
    let formDraft = null;
    const fingerprintPattern = /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;

    async function mobileApp() {
      const data = await request("/api/admin/mobile-app");
      if (disposed || !ctx.isActive("mobileApp")) return;
      panel.replaceChildren();

      const title = node("h2", t("title"), "fs-2 fw-bold mb-2");
      const description = node("p", t("intro"), "text-muted mb-6");
      panel.append(title, description);

      const summary = node("div", "", "row g-4 mb-6");
      for (const [label, value] of [
        [t("network"), "PWA / TWA"],
        [t("version"), data.currentRelease.releaseSha?.slice(0, 12) || data.currentRelease.coreVersion || t("unknown")]
      ]) {
        const wrap = node("div", "", "col-12 col-md-6");
        const box = node("div", "", "card border border-gray-200 h-100");
        const body = node("div", "", "card-body p-4");
        body.append(node("div", label, "text-muted fs-7 mb-2"), node("div", value, "fw-bold fs-5"));
        box.append(body);
        wrap.append(box);
        summary.append(wrap);
      }
      panel.append(summary);

      const card = node("div", "", "card border border-gray-200 mb-6");
      const content = node("div", "", "card-body p-5");
      card.append(content);
      panel.append(card);
      const stateBadge = node(
        "span",
        data.verificationReady ? t("verify_ready") : t("verify_missing"),
        "badge mobile-app-verification-badge " +
          (data.verificationReady ? "badge-light-success" : "badge-light-warning") +
          " mb-4"
      );
      content.append(stateBadge);

      function setting(label, value) {
        const row = node("div", "", "mb-5");
        row.append(
          node("div", label, "form-label fw-semibold"),
          node("div", value, "form-control form-control-sm bg-light text-muted")
        );
        content.append(row);
      }
      setting(t("package"), data.packageName);
      setting(t("check"), "");
      setting(t("reopen"), "");
      content.append(node("p", t("sw"), "text-muted fs-7"));

      const form = document.createElement("form");
      const name = document.createElement("label");
      name.className = "form-label fw-semibold";
      name.textContent = t("fingerprints");
      const fingerprints = document.createElement("textarea");
      fingerprints.className = "form-control form-control-sm font-monospace";
      fingerprints.rows = 5;
      fingerprints.autocomplete = "off";
      fingerprints.spellcheck = false;
      fingerprints.value = data.fingerprints.join("\n");
      fingerprints.disabled = !writer;
      name.append(fingerprints);
      const hint = node("p", t("fingerprint_help"), "form-text mb-4");
      const save = button(t("save"), () => {}, "btn btn-sm btn-primary");
      save.type = "submit";
      save.disabled = !writer;
      form.append(name, hint, save);
      content.append(form);

      formDraft = App.watchFormDraft?.(form);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!writer || disposed) return;
        const values = fingerprints.value
          .split(/[\r\n,]+/)
          .map(value => value.trim().toUpperCase())
          .filter(Boolean);
        if (values.length > 5 || values.some(value => !fingerprintPattern.test(value))) {
          App.toast(t("invalid"), true);
          return;
        }
        if (!(await App.ensureRecentAuth())) return;
        if (!(await App.confirm(t("confirm")))) return;
        if (disposed) return;
        save.disabled = true;
        const checkpoint = formDraft?.checkpoint();
        try {
          const result = await request("/api/admin/mobile-app", {
            method: "PUT",
            body: {
              packageName: data.packageName,
              fingerprints: values,
              checkMode: "on-launch",
              applyMode: "on-launch"
            }
          });
          data.fingerprints = result.fingerprints;
          if (!formDraft || formDraft.checkpoint() === checkpoint) {
            fingerprints.value = result.fingerprints.join("\n");
            formDraft?.markClean();
          } else formDraft.markClean(checkpoint);
          stateBadge.className =
            "badge mobile-app-verification-badge " +
            (result.verificationReady ? "badge-light-success" : "badge-light-warning") +
            " mb-4";
          stateBadge.textContent = result.verificationReady ? t("verify_ready") : t("verify_missing");
          App.toast(t("saved"));
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          if (!disposed) save.disabled = !writer;
        }
      });

      const tools = node("div", "", "d-flex flex-wrap gap-2 mb-6");
      for (const [label, path] of [
        [t("assetlinks"), data.assetLinksUrl],
        [t("manifest"), data.manifestUrl],
        [t("version_api"), "/api/mobile/version"]
      ]) {
        const a = node("a", label, "btn btn-sm btn-light-primary");
        a.href = path;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        tools.append(a);
      }
      panel.append(tools);

      const recovery = node("div", "", "card border border-warning");
      const recoveryBody = node("div", "", "card-body p-5");
      recoveryBody.append(
        node("h3", t("rollback_title"), "fs-4 fw-bold mb-3"),
        node("p", t("rollback_text"), "text-muted mb-4")
      );
      if (hasGrant("updates.read")) {
        recoveryBody.append(button(t("rollback_button"), () => show("updates"), "btn btn-sm btn-light-warning"));
      }
      recoveryBody.append(node("p", t("native"), "text-muted fs-7 mt-4 mb-1"));
      recoveryBody.append(node("p", t("source"), "text-muted fs-7 mb-0"));
      recovery.append(recoveryBody);
      panel.append(recovery);
    }

    return {
      views: { mobileApp },
      cleanup() {
        disposed = true;
        formDraft?.destroy();
      }
    };
  });
})();
