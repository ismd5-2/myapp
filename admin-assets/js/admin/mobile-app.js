"use strict";
(() => {
  window.AdminModuleRegistry.define("mobileApp", ctx => {
    const { App, panel, node, button, request, hasGrant, show } = ctx;
    const t = key => App.t(["mobile_app", key].join("."));
    const w = (key, vars) => App.t(["website_admin", key].join("."), vars);
    let checks;
    const writer = hasGrant("settings.write");
    let disposed = false;
    let formDraft = null;
    const fingerprintPattern = /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;

    async function mobileApp() {
      const data = await request("/api/admin/mobile-app");
      if (disposed || !ctx.isActive("mobileApp")) return;
      panel.replaceChildren();

      const wn = (key, vars) => App.t(["website_next", key].join("."), vars);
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
      content.append(node("h3", w("binding"), "fs-4 mb-3"), stateBadge);

      function setting(label, value) {
        const row = node("div", "", "mb-5");
        row.append(
          node("div", label, "form-label fw-semibold"),
          ...(value ? [node("div", value, "form-control form-control-sm bg-light text-muted text-break")] : [])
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
      name.classList.add("d-block");
      const certificateSummary = node("div", "", "form-text mb-4");
      certificateSummary.setAttribute("role", "status");
      const changes = () => {
        const values = [];
        const warnings = [];
        fingerprints.value.split(/\r?\n/).forEach((row, index) => {
          for (const part of row.split(",")) {
            const cert = part.trim().toUpperCase();
            if (!cert) continue;
            if (!fingerprintPattern.test(cert)) warnings.push(w("bad_line", { line: index + 1 }));
            else if (values.includes(cert)) warnings.push(w("duplicate", { line: index + 1 }));
            values.push(cert);
          }
        });
        if (values.length > 5) warnings.push(w("limit"));
        const diff = w("counts", {
          add: values.filter(v => !data.fingerprints.includes(v)).length,
          remove: data.fingerprints.filter(v => !values.includes(v)).length
        });
        certificateSummary.textContent = warnings.join(" · ") || diff;
        certificateSummary.classList.toggle("text-danger", warnings.length > 0);
        fingerprints.setCustomValidity(warnings.join(" · "));
        return { values, diff };
      };
      fingerprints.addEventListener("input", changes);
      changes();
      form.append(name, hint, certificateSummary);
      if (writer) form.append(save);
      content.append(form);

      formDraft = App.watchFormDraft?.(form);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!writer || disposed || save.disabled) return;
        const { values, diff } = changes();
        if (!form.reportValidity()) return;
        save.disabled = true;
        form.inert = true;
        const checkpoint = formDraft?.checkpoint();
        try {
          if (
            !(await App.ensureRecentAuth()) ||
            disposed ||
            !(await App.confirm(diff + " · " + t("confirm"))) ||
            disposed
          )
            return;
          const result = await request("/api/admin/mobile-app", {
            method: "PUT",
            body: {
              packageName: data.packageName,
              fingerprints: values,
              checkMode: "on-launch",
              applyMode: "on-launch"
            }
          });
          if (disposed) return;
          data.fingerprints = result.fingerprints;
          clearChecks();
          if (!formDraft || formDraft.checkpoint() === checkpoint) {
            fingerprints.value = result.fingerprints.join("\n");
            formDraft?.markClean();
          } else formDraft.markClean(checkpoint);
          stateBadge.className =
            "badge mobile-app-verification-badge " +
            (result.verificationReady ? "badge-light-success" : "badge-light-warning") +
            " mb-4";
          stateBadge.textContent = result.verificationReady ? t("verify_ready") : t("verify_missing");
          changes();
          App.toast(t("saved"));
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          form.inert = false;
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
      const diagnostics = node("section", "", "website-review mb-6");
      const results = node("div", "", "d-grid gap-2");
      results.setAttribute("role", "status");
      const run = button(
        w("run"),
        async () => {
          if (disposed || run.disabled) return;
          const controller = new AbortController();
          checks = controller;
          run.disabled = true;
          results.replaceChildren(node("p", App.t("frontend.admin.loading_admin_module")));
          const endpoints = [
            [
              t("manifest"),
              "/manifest.webmanifest",
              doc =>
                doc.id === "/" &&
                doc.start_url === "/app" &&
                doc.scope === "/" &&
                doc.display === "standalone" &&
                [192, 512].every(size => doc.icons?.some(icon => icon.sizes === size + "x" + size))
            ],
            [
              t("assetlinks"),
              "/.well-known/assetlinks.json",
              links => {
                if (!Array.isArray(links)) return false;
                const bound = links.filter(
                  link =>
                    link.relation?.includes("delegate_permission/common.handle_all_urls") &&
                    link.target?.namespace === "android_app" &&
                    link.target.package_name === data.packageName
                );
                const certs = new Set(
                  bound
                    .flatMap(link => link.target.sha256_cert_fingerprints || [])
                    .map(value => String(value).toUpperCase())
                );
                if (!data.fingerprints.length && !certs.size) return "missing";
                return certs.size === data.fingerprints.length && data.fingerprints.every(v => certs.has(v));
              }
            ],
            [
              t("version_api"),
              "/api/mobile/version",
              response => {
                const release = response.data?.currentRelease;
                if (!release?.releaseSha || !data.currentRelease.releaseSha) return "unavailable";
                return (
                  release.releaseSha === data.currentRelease.releaseSha &&
                  release.coreVersion === data.currentRelease.coreVersion
                );
              }
            ]
          ];
          const rows = await Promise.all(
            endpoints.map(async ([label, path, matches]) => {
              let state = "unavailable";
              try {
                const response = await fetch(path, {
                  credentials: "omit",
                  cache: "no-store",
                  redirect: "error",
                  signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
                });
                if (response.ok) {
                  const match = matches(await response.json());
                  state = typeof match === "string" ? match : match ? "ok" : "mismatch";
                }
              } catch {
                /* Keep each failed check independent. */
              }
              const row = node("div", "", "d-flex flex-wrap justify-content-between gap-2");
              row.append(node("span", label), node("b", w(state), state === "ok" ? "text-success" : "text-warning"));
              return row;
            })
          );
          if (disposed || controller !== checks) return;
          results.replaceChildren(...rows);
          run.disabled = false;
        },
        "btn btn-sm btn-primary"
      );
      function clearChecks() {
        checks?.abort();
        checks = null;
        results.replaceChildren();
        run.disabled = false;
      }
      const top = node("div", "", "d-flex flex-wrap gap-2 align-items-center justify-content-between");
      top.append(node("h3", w("verify"), "fs-4 mb-0"), run);
      diagnostics.append(top, results, node("span", w("device"), "text-muted"), tools);
      panel.append(diagnostics);

      const device = node("section", "", "website-review");
      const output = node("p", "", "mb-0 text-break");
      output.setAttribute("role", "status");
      const inspect = button(wn("installCheck"), async () => {
        inspect.disabled = true;
        try {
          const read = async path => {
            const r = await fetch(path, {
              credentials: "omit",
              cache: "no-store",
              redirect: "error",
              signal: AbortSignal.timeout(10000)
            });
            if (!r.ok) throw new Error(wn("installMissing"));
            return r;
          };
          const doc = await (await read("/manifest.webmanifest")).json();
          const reg = await navigator.serviceWorker?.getRegistration("/");
          const valid =
            window.isSecureContext &&
            reg?.active &&
            reg.scope === location.origin + "/" &&
            doc.name &&
            doc.short_name &&
            doc.start_url === "/app" &&
            doc.display === "standalone";
          if (!valid) throw new Error(wn("installMissing"));
          for (const size of [192, 512]) {
            const path = doc.icons.find(icon => icon.sizes === size + "x" + size)?.src;
            if (!path || !path.startsWith("/pwa/icon-" + size + ".png")) throw new Error(wn("installMissing"));
            const image = await createImageBitmap(await (await read(path)).blob());
            const correct = image.width === size && image.height === size;
            image.close();
            if (!correct) throw new Error(wn("installMissing"));
          }
          const offline = await caches.match("/pwa/offline.html", { cacheName: "app-offline-v1" });
          output.textContent =
            (matchMedia("(display-mode: standalone)").matches ? wn("installed") : wn("installReady")) +
            " · " +
            wn("offline") +
            " · " +
            w(offline?.ok ? "ok" : "unavailable");
        } catch {
          output.textContent = wn("installMissing");
        } finally {
          inspect.disabled = false;
        }
      });
      const renew = button(wn("refreshShell"), async () => {
        if (!(await App.confirm(wn("refreshShell") + "?")) || disposed) return;
        renew.disabled = true;
        try {
          const shell = "/pwa/offline.html";
          const response = await fetch(shell, {
            redirect: "error",
            cache: "reload",
            credentials: "omit",
            signal: AbortSignal.timeout(10000)
          });
          if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) throw new Error();
          if (disposed) return;
          const cache = await caches.open("app-offline-v1");
          await cache.put(shell, response);
          output.textContent = wn("shellDone");
        } catch {
          output.textContent = w("unavailable");
        } finally {
          renew.disabled = false;
        }
      });
      device.append(inspect, output);
      if ("caches" in window && writer) device.append(renew);
      if (hasGrant("analytics.read")) {
        const count = node("strong", "…");
        device.append(node("span", wn("installCount")), count, node("small", wn("consent"), "text-muted"));
        request("/api/admin/mobile-app/installs")
          .then(data => {
            count.textContent = data.enabled ? String(data.total) : wn("disabled");
          })
          .catch(() => {
            count.textContent = w("unavailable");
          });
      }
      panel.append(device);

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
        checks?.abort();
        formDraft?.destroy();
      }
    };
  });
})();
