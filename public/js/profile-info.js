(() => {
  const initialize = () => {
    (() => {
      const root = document.querySelector("[data-profile-editor]");
      if (!root || root.dataset.bound === "1") return;
      root.dataset.bound = "1";

      const show = (anchor, message, error = false) => App.actionNotice(anchor, message, error);
      const profileForm = root.querySelector("[data-profile-form]");
      profileForm?.addEventListener("submit", async event => {
        event.preventDefault();
        const button = profileForm.querySelector('[type="submit"]');
        button.disabled = true;
        try {
          const data = Object.fromEntries(new FormData(profileForm).entries());
          await App.request("/api/auth/profile", { method: "PATCH", body: { name: data.name } });
          profileForm.dataset.originalName = data.name;
          show(button, App.t("profile.updated"));
          window.setTimeout(() => location.reload(), 500);
        } catch (error) {
          show(button, error.message || App.t("admin.request_failed"), true);
        } finally {
          button.disabled = false;
        }
      });

      const avatarInput = root.querySelector("[data-profile-avatar-input]");
      const avatarButton = root.querySelector("[data-profile-avatar-button]");
      const avatarPreview = root.querySelector("[data-profile-avatar-preview]");
      const avatarFallback = root.querySelector("[data-profile-avatar-fallback]");
      avatarButton?.addEventListener("click", () => avatarInput?.click());
      avatarInput?.addEventListener("change", () => {
        const file = avatarInput.files?.[0];
        if (!file) return;
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
          show(avatarButton, App.t("profile.avatar_invalid"), true);
          avatarInput.value = "";
          return;
        }
        const reader = new FileReader();
        reader.addEventListener("load", async () => {
          avatarButton.disabled = true;
          try {
            if (avatarPreview) {
              avatarPreview.src = reader.result;
              avatarPreview.classList.remove("d-none");
              avatarFallback?.classList.add("d-none");
            }
            await App.request("/api/auth/avatar", { method: "POST", body: { data: reader.result } });
            show(avatarButton, App.t("profile.avatar_updated"));
            window.setTimeout(() => location.reload(), 500);
          } catch (error) {
            show(avatarButton, error.message || App.t("admin.request_failed"), true);
          } finally {
            avatarButton.disabled = false;
            avatarInput.value = "";
          }
        });
        reader.readAsDataURL(file);
      });
    })();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
