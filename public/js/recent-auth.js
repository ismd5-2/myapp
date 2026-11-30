"use strict";
(() => {
  let pending = null;
  async function verify(options = {}) {
    const { signal, reason } = options;
    const controller = new AbortController();
    const active = () => !controller.signal.aborted;
    let form,
      password,
      code,
      verified = false,
      resolveDismissed;
    const dismissed = new Promise(resolve => {
      resolveDismissed = () => resolve({ isConfirmed: false });
    });
    const cancel = () => {
      controller.abort();
      resolveDismissed();
    };
    const close = () => {
      cancel();
      if (form && Swal.getPopup()?.contains(form)) Swal.close();
    };
    signal?.addEventListener("abort", close, { once: true });
    const unregister = App.onPageCleanup?.(close);
    const clear = () => {
      if (password) password.value = "";
      if (code) code.value = "";
    };
    try {
      if (signal?.aborted) return false;
      const status = (await App.request("/api/auth/reauth-status", { signal: controller.signal })).data;
      if (!active()) return false;
      if (status.recent && !options.force) return true;
      form = document.createElement("div");
      form.className = "text-start";
      const description = document.createElement("p");
      description.className = "text-gray-700 mb-5";
      description.textContent = reason || App.t("auth.reauth_hint");
      form.append(description);
      const reportError = error => {
        if (!active() || !Swal.getPopup()?.contains(form)) return;
        Swal.showValidationMessage(" ");
        Swal.getValidationMessage().textContent = error.message;
      };
      const dialogOptions = {
        target: document.querySelector(".modal.show") || document.body,
        heightAuto: false,
        buttonsStyling: false,
        customClass: {
          title: "text-gray-900",
          confirmButton: "btn btn-primary",
          cancelButton: "btn btn-light"
        },
        title: App.t("frontend.admin_operations.confirm_your_identity"),
        html: form,
        showCancelButton: true,
        confirmButtonText: App.t("auth.reauth_continue"),
        cancelButtonText: App.t("common.cancel"),
        showLoaderOnConfirm: true,
        allowOutsideClick: false,
        focusConfirm: false,
        willClose: () => {
          clear();
          // SweetAlert2 can leave its promise pending when dismissed during preConfirm.
          if (!verified) cancel();
        }
      };
      if (status.passwordAvailable === false) {
        const hint = document.createElement("p");
        hint.className = "text-gray-700 mb-0";
        hint.textContent = App.t("auth.reauth_sign_in_hint");
        form.append(hint);
        const result = await Promise.race([
          Swal.fire({
            ...dialogOptions,
            confirmButtonText: App.t("auth.reauth_sign_in"),
            didOpen: () => {
              Swal.getConfirmButton().dataset.recentAuthLogin = "1";
            },
            preConfirm: async () => {
              if (!active()) return false;
              try {
                await App.request("/api/auth/logout", { method: "POST" });
                verified = active();
                return verified;
              } catch (error) {
                reportError(error);
                return false;
              }
            }
          }),
          dismissed
        ]);
        if (active() && result.isConfirmed && result.value === true)
          location.assign("/auth/login?redirect=" + encodeURIComponent("/profile?tab=security"));
        return false;
      }
      const label = document.createElement("label");
      label.className = "form-label fw-semibold";
      label.htmlFor = "recent-auth-password";
      label.textContent = App.t("shop.auth_password");
      password = document.createElement("input");
      password.id = label.htmlFor;
      password.type = "password";
      password.className = "form-control";
      password.autocomplete = "current-password";
      password.maxLength = 128;
      password.dataset.recentAuthPassword = "1";
      const passwordRow = document.createElement("div");
      passwordRow.className = "input-group mb-5";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "btn btn-light";
      toggle.dataset.recentAuthShowPassword = "1";
      toggle.textContent = App.t("auth.reauth_show_password");
      toggle.setAttribute("aria-pressed", "false");
      toggle.setAttribute("aria-controls", password.id);
      toggle.addEventListener("click", () => {
        const show = password.type === "password";
        password.type = show ? "text" : "password";
        toggle.textContent = show ? App.t("auth.reauth_hide_password") : App.t("auth.reauth_show_password");
        toggle.setAttribute("aria-pressed", String(show));
      });
      passwordRow.append(password, toggle);
      form.append(label, passwordRow);
      if (status.twoFactorRequired !== false) {
        const codeLabel = document.createElement("label");
        codeLabel.className = "form-label fw-semibold";
        codeLabel.htmlFor = "recent-auth-code";
        codeLabel.textContent = App.t("auth.reauth_code");
        code = document.createElement("input");
        code.id = codeLabel.htmlFor;
        code.className = "form-control";
        code.autocomplete = "one-time-code";
        code.autocapitalize = "none";
        code.spellcheck = false;
        code.maxLength = 128;
        code.dataset.recentAuthCode = "1";
        const hint = document.createElement("div");
        hint.id = "recent-auth-code-hint";
        hint.className = "form-text";
        hint.textContent = App.t("auth.two_factor_or_recovery");
        code.setAttribute("aria-describedby", hint.id);
        form.append(codeLabel, code, hint);
      }
      const result = await Promise.race([
        Swal.fire({
          ...dialogOptions,
          didOpen: () => password.focus(),
          preConfirm: async () => {
            if (!active()) return false;
            try {
              await App.request("/api/auth/reauthenticate", {
                method: "POST",
                signal: controller.signal,
                body: { currentPassword: password.value, code: code?.value.trim() || "" }
              });
              verified = active();
              return verified;
            } catch (error) {
              reportError(error);
              if (active()) {
                const field = error.data?.messageKey === "auth.two_factor_invalid" && code ? code : password;
                field.focus();
                field.select();
              }
              return false;
            }
          }
        }),
        dismissed
      ]);
      return active() && result.isConfirmed && result.value === true;
    } catch (error) {
      if (!active() || error.name === "AbortError") return false;
      throw error;
    } finally {
      clear();
      signal?.removeEventListener("abort", close);
      unregister?.();
      controller.abort();
    }
  }
  App.ensureRecentAuth = (options = {}) => {
    if (options.signal?.aborted) return Promise.resolve(false);
    if (!pending) {
      const entry = { options: { ...options } };
      pending = entry;
      entry.promise = verify(entry.options).finally(() => {
        if (pending === entry) pending = null;
      });
    } else if (options.force) pending.options.force = true;
    return pending.promise.then(verified => !options.signal?.aborted && verified);
  };
})();
