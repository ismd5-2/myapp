(() => {
  const initialize = () => {
    "use strict";
    /* Xử lý form đổi mật khẩu: kiểm tra trùng khớp phía client rồi gọi API đổi mật khẩu.
   Server sẽ thu hồi tất cả phiên khác nhưng giữ lại phiên hiện tại. */
    (() => {
      const card = document.querySelector("[data-password-card]");
      if (!card || card.dataset.bound === "1") return;
      card.dataset.bound = "1";

      const form = card.querySelector("[data-password-form]");
      const message = card.querySelector("[data-password-message]");

      /** Hiển thị thông báo thành công (xanh) hoặc lỗi (đỏ) trên đầu thẻ. */
      const show = (text, isError = false) => {
        App.toast(text, isError);
      };

      form?.addEventListener("submit", async event => {
        event.preventDefault();
        const button = form.querySelector('[type="submit"]');
        const data = Object.fromEntries(new FormData(form).entries());

        if (data.newPassword !== data.confirmPassword) {
          show(App.t("auth.password_mismatch"), true);
          return;
        }

        button.disabled = true;
        try {
          await App.request("/api/auth/password/change", { method: "POST", body: data });
          form.reset();
          show(App.t("auth.password_changed_current_session"));
          if (card.dataset.forcePasswordChange === "1") {
            window.setTimeout(() => location.replace("/profile?tab=security"), 250);
          }
        } catch (error) {
          show(error.message || App.t("admin.request_failed"), true);
        } finally {
          button.disabled = false;
        }
      });
    })();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
