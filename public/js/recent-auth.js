"use strict";
(() => {
  const adminAction = "/api/auth/admin-access/action";
  const accountVerify = "/api/auth/reauthenticate";
  const node = (tag, className = "", text = "") => {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  };

  function passwordFields(twoFactor, sensitive) {
    const fields = node("div");
    const label = node("label", "form-label", App.t("shop.auth_password"));
    const row = node("div", "position-relative");
    const password = node("input", "form-control pe-15");
    password.id = label.htmlFor = "recent-auth-password";
    password.dataset.recentAuthPassword = "1";
    password.type = "password";
    password.autocomplete = "current-password";
    password.maxLength = 128;
    const toggle = node(
      "button",
      "btn btn-icon btn-active-color-primary position-absolute top-50 end-0 translate-middle-y m-0"
    );
    toggle.type = "button";
    toggle.dataset.recentAuthShowPassword = "1";
    toggle.setAttribute("aria-controls", password.id);
    const icon = node("i");
    icon.setAttribute("aria-hidden", "true");
    toggle.append(icon);
    const reveal = visible => {
      password.type = visible ? "text" : "password";
      toggle.setAttribute("aria-label", App.t(visible ? "auth.reauth_hide_password" : "auth.reauth_show_password"));
      toggle.setAttribute("aria-pressed", String(visible));
      icon.className = visible ? "ki-outline ki-eye-slash fs-2" : "ki-outline ki-eye fs-2";
    };
    toggle.addEventListener("click", () => reveal(password.type === "password"));
    row.append(password, toggle);
    fields.append(label, row);
    let code;
    if (twoFactor) {
      const codeLabel = node("label", "form-label mt-4", App.t(sensitive ? "auth.reauth_totp" : "auth.reauth_code"));
      code = node("input", "form-control");
      code.id = codeLabel.htmlFor = "recent-auth-code";
      code.dataset.recentAuthCode = "1";
      code.autocomplete = "one-time-code";
      code.autocapitalize = "none";
      code.spellcheck = false;
      code.inputMode = sensitive ? "numeric" : "text";
      code.maxLength = sensitive ? 6 : 128;
      fields.append(codeLabel, code);
      App.otp?.mount(code, sensitive ? "numeric" : "recovery");
    }
    const clear = () => {
      password.value = "";
      if (code) {
        code.value = "";
        code.dispatchEvent(new Event("change"));
      }
      reveal(false);
    };
    clear();
    return { fields, password, code, clear };
  }

  async function verify(options) {
    const { signal, reason, admin } = options;
    const controller = new AbortController();
    const active = () => !controller.signal.aborted;
    const request = async (path, body) =>
      (await App.request(path, { method: body ? "POST" : "GET", body, signal: controller.signal })).data;
    const form = node("div", "text-start");
    const live = () => active() && Swal.getPopup()?.contains(form);
    let credentials,
      verified = false,
      authenticating = false,
      dismiss;
    // SweetAlert2 can leave its promise pending when dismissed during preConfirm.
    const dismissed = new Promise(resolve => {
      dismiss = () => resolve({ isConfirmed: false });
    });
    const cancel = () => {
      controller.abort();
      if (authenticating) window.SimpleWebAuthnBrowser.WebAuthnAbortService?.cancelCeremony();
      dismiss();
    };
    const close = () => {
      cancel();
      if (Swal.getPopup()?.contains(form)) Swal.close();
    };
    signal?.addEventListener("abort", close, { once: true });
    const unregister = App.onPageCleanup?.(close);
    try {
      const status = await request(admin ? adminAction + "/status" : "/api/auth/reauth-status");
      if (!active()) return false;
      if (admin) {
        // Every Admin action honors the same server-side preference and five-minute approval.
        if (status.reauthRequired === false || status.recent || (!options.sensitive && status.credentialRecent))
          return true;
      } else if (!options.force && status.recent) return true;

      const passkey = status.passkey && App.passkeys?.supported();
      const twoFactor = admin ? status.twoFactor : status.twoFactorRequired;
      // When available, obtain an Admin proof even if the first action is ordinary.
      // A password-only account can still verify for ordinary actions.
      const sensitive = admin && (options.sensitive || passkey || twoFactor);
      const passwordAvailable = status.passwordAvailable !== false && (!sensitive || twoFactor);
      const signIn = !passkey && !passwordAvailable;
      if (admin && signIn) {
        App.toast(App.t("admin_device.action_setup"), true);
        return false;
      }
      let hint = "auth.reauth_hint";
      if (passkey && passwordAvailable)
        hint = sensitive ? "admin_device.action_hint" : "admin_device.action_hint_general";
      form.append(node("p", "text-gray-700 mb-4", reason || App.t(hint)));
      if (signIn) form.append(node("p", "text-gray-700 mb-0", App.t("auth.reauth_sign_in_hint")));

      const methods = node("select", "form-select");
      methods.dataset.recentAuthMethod = "1";
      methods.setAttribute("aria-label", App.t("admin_device.action_method"));
      if (passkey) {
        methods.append(new Option(App.t("admin_device.passkey"), "passkey"));
        form.append(methods);
      }
      if (passwordAvailable) {
        methods.append(new Option(App.t(twoFactor ? "admin_device.action_totp" : "password"), "password"));
        credentials = passwordFields(twoFactor, sensitive);
        if (passkey) credentials.fields.classList.add("mt-4");
        credentials.fields.hidden = Boolean(passkey);
        form.append(credentials.fields);
        methods.addEventListener("change", () => {
          credentials.clear();
          credentials.fields.hidden = methods.value !== "password";
          Swal.resetValidationMessage();
        });
      }

      const preConfirm = async () => {
        if (!live()) return false;
        const usePasskey = methods.value === "passkey";
        methods.disabled = true;
        try {
          if (signIn) {
            await request("/api/auth/logout", {});
            verified = live();
          } else if (usePasskey) {
            const base = admin ? adminAction : accountVerify;
            const { options, challengeId } = await request(base + "/passkey/options", {});
            if (!live()) return false;
            authenticating = true;
            const response = await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options });
            authenticating = false;
            if (!live()) return false;
            const result = await request(admin ? adminAction + "/verify" : accountVerify, {
              method: "passkey",
              challengeId,
              response
            });
            verified = live() && result.recent === true;
          } else {
            const proof = { currentPassword: credentials.password.value, code: credentials.code?.value.trim() || "" };
            const result = sensitive
              ? await request(adminAction + "/verify", { method: "totp", ...proof })
              : await request(accountVerify, proof);
            verified = live() && result.recent === true;
          }
          return verified;
        } catch (error) {
          if (live()) {
            Swal.showValidationMessage(" ");
            Swal.getValidationMessage().textContent =
              usePasskey && !error.status ? App.t("admin_device.passkey_failed") : error.message;
            if (credentials && !usePasskey) {
              const field =
                error.data?.messageKey === "auth.two_factor_invalid" && credentials.code
                  ? credentials.code
                  : credentials.password;
              field.focus();
              field.select();
            }
          }
          return false;
        } finally {
          authenticating = false;
          methods.disabled = false;
        }
      };
      const result = await Promise.race([
        Swal.fire({
          target: document.querySelector(".modal.show") || document.body,
          heightAuto: false,
          buttonsStyling: false,
          customClass: {
            popup: "recent-auth-dialog",
            title: "text-gray-900",
            confirmButton: "btn btn-primary",
            cancelButton: "btn btn-light"
          },
          title: App.t("frontend.admin_operations.confirm_your_identity"),
          html: form,
          showCancelButton: true,
          confirmButtonText: App.t(signIn ? "auth.reauth_sign_in" : "auth.reauth_continue"),
          cancelButtonText: App.t("common.cancel"),
          showLoaderOnConfirm: true,
          allowOutsideClick: false,
          focusConfirm: false,
          didOpen: () => {
            if (!live()) return;
            if (signIn) Swal.getConfirmButton().dataset.recentAuthLogin = "1";
            else (passkey ? methods : credentials.password).focus();
          },
          preConfirm,
          willClose: () => {
            credentials?.clear();
            if (!verified) cancel();
          }
        }),
        dismissed
      ]);
      if (!active() || !result.isConfirmed || result.value !== true) return false;
      if (!signIn) return true;
      location.assign("/auth/login?redirect=" + encodeURIComponent("/profile?tab=security"));
      return false;
    } catch (error) {
      if (!active() || error.name === "AbortError") return false;
      throw error;
    } finally {
      credentials?.clear();
      signal?.removeEventListener("abort", close);
      unregister?.();
      controller.abort();
    }
  }

  let pending = null;
  App.ensureRecentAuth = (options = {}) => {
    if (options.signal?.aborted) return Promise.resolve(false);
    const admin = Boolean(options.sensitive || options.strict || document.querySelector('[data-reauth-scope="admin"]'));
    // Never let a concurrent action reuse an Admin approval or mix the two scopes.
    if (pending && (admin || pending.options.admin)) return Promise.resolve(false);
    if (!pending) {
      const entry = { options: { ...options, admin } };
      pending = entry;
      entry.promise = verify(entry.options).finally(() => {
        if (pending === entry) pending = null;
      });
    } else if (options.force) pending.options.force = true;
    return pending.promise.then(verified => !options.signal?.aborted && verified);
  };
})();
