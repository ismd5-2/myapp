/** Profile controllers retain API ownership; the UI5 image adapter only owns preview/cancel. */
(() => {
  const initialize = () => {
    if (!window.App?.ui || App.profileInfoRegistered) return;
    App.profileInfoRegistered = true;
    App.ui.register("profile-info", {
      selector: "[data-profile-editor]",
      mount(root, ctx) {
        const profileForm = root.querySelector("[data-profile-form]");
        let timer = null,
          pending = null,
          saving = false;
        const reload = () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            // The old profile stays mounted until the next fragment is ready.
            if (ctx.isActive() && !App.isNavigating?.()) location.reload();
          }, 500);
        };
        ctx.onCleanup(() => {
          clearTimeout(timer);
          pending = null;
        });
        ctx.listen(profileForm, "submit", async event => {
          event.preventDefault();
          const button = profileForm.querySelector('[type="submit"]');
          if (button.disabled) return;
          button.disabled = true;
          try {
            const data = Object.fromEntries(new FormData(profileForm).entries());
            await App.request("/api/auth/profile", { method: "PATCH", body: { name: data.name } });
            if (!ctx.isActive()) return;
            profileForm.dataset.originalName = data.name;
            App.toast(App.t("profile.updated"));
            reload();
          } catch (error) {
            if (ctx.isActive()) App.toast(error.message || App.t("admin.request_failed"), true);
          } finally {
            if (ctx.isActive()) button.disabled = false;
          }
        });
        const emailForm = root.querySelector("[data-profile-email-form]");
        if (emailForm)
          ctx.listen(emailForm, "submit", async event => {
            event.preventDefault();
            const button = emailForm.querySelector('[type="submit"]');
            if (button.disabled) return;
            button.disabled = true;
            try {
              if (!(await App.confirm(App.t("profile.admin_email_confirm")))) return;
              if (!(await App.ensureRecentAuth()) || !ctx.isActive()) return;
              await App.request("/api/auth/email", {
                method: "PATCH",
                body: { email: emailForm.elements.email.value }
              });
              if (!ctx.isActive()) return;
              App.toast(App.t("profile.email_updated"));
              reload();
            } catch (error) {
              if (ctx.isActive()) App.toast(error.message, true);
            } finally {
              if (ctx.isActive()) button.disabled = false;
            }
          });
        const image = root.querySelector("[data-ui-image]");
        const choose = root.querySelector("[data-profile-avatar-button]");
        const input = root.querySelector("[data-profile-avatar-input]");
        const save = root.querySelector("[data-profile-avatar-save]");
        const cancel = root.querySelector('[data-kt-image-input-action="cancel"]');
        ctx.listen(choose, "click", () => {
          if (!saving) input.click();
        });
        ctx.listen(image, "ui:image-ready", event => {
          pending = event.detail;
          save.disabled = saving || !pending;
          cancel.disabled = saving || !pending;
        });
        ctx.listen(save, "click", async () => {
          if (saving || !pending) return;
          const current = pending;
          saving = true;
          [save, choose, cancel, input].forEach(control => (control.disabled = true));
          try {
            await App.request("/api/auth/avatar", { method: "POST", body: { data: current.data } });
            if (!ctx.isActive()) return;
            App.toast(App.t("profile.avatar_updated"));
            pending = null;
            reload();
          } catch (error) {
            if (ctx.isActive()) App.toast(error.message || App.t("admin.request_failed"), true);
          } finally {
            saving = false;
            if (ctx.isActive()) {
              [choose, input].forEach(control => (control.disabled = false));
              cancel.disabled = !pending;
              save.disabled = !pending;
            }
          }
        });
      }
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
