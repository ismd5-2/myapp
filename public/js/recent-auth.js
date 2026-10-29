"use strict";
(() => {
  let pending = null;
  async function verify() {
    const status = (await App.request("/api/auth/reauth-status")).data;
    if (status.recent) return true;
    const form = document.createElement("div");
    const password = document.createElement("input");
    password.type = "password";
    password.className = "form-control mb-3";
    password.autocomplete = "current-password";
    password.placeholder = App.t("shop.auth_password");
    password.setAttribute("aria-label", password.placeholder);
    password.dataset.recentAuthPassword = "1";
    const code = document.createElement("input");
    code.className = "form-control";
    code.autocomplete = "one-time-code";
    code.placeholder = App.t("shop.auth_code");
    code.setAttribute("aria-label", code.placeholder);
    form.append(password, code);
    const result = await Swal.fire({
      target: document.querySelector(".modal.show") || document.body,
      title: App.t("frontend.admin_operations.confirm_your_identity"),
      html: form,
      showCancelButton: true,
      confirmButtonText: App.t("frontend.admin_operations.confirm"),
      cancelButtonText: App.t("common.cancel"),
      focusConfirm: false,
      didOpen: () => password.focus(),
      preConfirm: async () => {
        try {
          await App.request("/api/auth/reauthenticate", {
            method: "POST",
            body: { currentPassword: password.value, code: code.value.trim() }
          });
          return true;
        } catch (error) {
          App.toast(error.message, true);
          return false;
        }
      }
    });
    return result.isConfirmed;
  }
  App.ensureRecentAuth = () => {
    if (!pending)
      pending = verify().finally(() => {
        pending = null;
      });
    return pending;
  };
})();
