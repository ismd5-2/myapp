(() => {
  const initialize = () => {
    (() => {
      const card = document.querySelector("#two-factor-card");
      if (!card || card.dataset.bound === "1") return;
      card.dataset.bound = "1";
      let disposed = false;
      const errorBox = card.querySelector("[data-2fa-error]");
      let errorTimer = null;
      const hideError = () => {
        if (!errorBox) return;
        errorBox.classList.add("d-none");
        errorBox.textContent = "";
      };
      const showError = error => {
        if (!errorBox || disposed) return;
        clearTimeout(errorTimer);
        App.toast(error?.message || App.t("security.request_failed"), true);
        errorTimer = setTimeout(hideError, 3000);
      };
      const retryAfterError = button => {
        setTimeout(() => {
          if (disposed) return;
          button.disabled = false;
          card.querySelector("[data-2fa-confirm-code]")?.focus();
        }, 3000);
      };
      card.querySelector("[data-2fa-setup]")?.addEventListener("click", async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const response = await App.request("/api/auth/2fa/setup", { method: "POST" });
          const data = response?.data || response;
          card.querySelector("[data-2fa-secret]").value = data.secret || "";
          const qr = card.querySelector("[data-2fa-qr]");
          if (data.qrCode) qr.src = data.qrCode;
          else qr.classList.add("d-none");
          card.querySelector("[data-2fa-setup-panel]").classList.remove("d-none");
        } catch (error) {
          showError(error);
        } finally {
          button.disabled = false;
        }
      });
      card.querySelector("[data-2fa-confirm]")?.addEventListener("click", async event => {
        const button = event.currentTarget;
        button.disabled = true;
        hideError();
        try {
          const codeInput = card.querySelector("[data-2fa-confirm-code]");
          const code = codeInput.value.trim();
          const response = await App.request("/api/auth/2fa/confirm", { method: "POST", body: { code } });
          const data = response?.data || response;
          codeInput.value = "";
          codeInput.dispatchEvent(new Event("change"));
          const recovery = card.querySelector("[data-2fa-recovery]");
          card.querySelector("[data-2fa-recovery-codes]").textContent = (data.recoveryCodes || []).join("\n");
          prepareRecoveryDownload((data.recoveryCodes || []).join("\n"));
          recovery.classList.remove("d-none");
          card.querySelector("[data-2fa-setup-panel]").classList.add("d-none");
          card.querySelector("[data-2fa-setup]").classList.add("d-none");
          button.disabled = false;
        } catch (error) {
          showError(error);
          retryAfterError(button);
        }
      });
      card.querySelector("[data-2fa-copy-recovery]")?.addEventListener("click", async () => {
        const codes = card.querySelector("[data-2fa-recovery-codes]")?.textContent || "";
        try {
          await navigator.clipboard.writeText(codes);
          App.toast(App.t("security.recovery_codes_copied"));
        } catch (error) {
          showError(error);
        }
      });
      let recoveryDownloadUrl = null;
      let recoveryDownloadTimer = null;
      let recoveryDownloadRemaining = 0;
      const downloadButton = card.querySelector("[data-2fa-download-recovery]");
      const downloadLabel = App.t("security.download_recovery_codes");
      const downloadSecondsLabel = App.t("security.download_seconds");
      const downloadExpiredLabel = App.t("security.download_expired");
      const expireRecoveryDownload = () => {
        if (recoveryDownloadTimer) clearInterval(recoveryDownloadTimer);
        recoveryDownloadTimer = null;
        if (recoveryDownloadUrl) URL.revokeObjectURL(recoveryDownloadUrl);
        recoveryDownloadUrl = null;
        recoveryDownloadRemaining = 0;
        if (downloadButton) {
          downloadButton.disabled = true;
          downloadButton.textContent = downloadExpiredLabel;
        }
      };
      App.onPageCleanup?.(() => {
        disposed = true;
        clearTimeout(errorTimer);
        expireRecoveryDownload();
      });
      const prepareRecoveryDownload = codes => {
        if (disposed) return;
        expireRecoveryDownload();
        if (!downloadButton || !codes) return;
        const blob = new Blob([codes + "\n"], { type: "text/plain;charset=utf-8" });
        recoveryDownloadUrl = URL.createObjectURL(blob);
        recoveryDownloadRemaining = 60;
        downloadButton.disabled = false;
        downloadButton.textContent = downloadLabel + ": " + recoveryDownloadRemaining + " " + downloadSecondsLabel;
        recoveryDownloadTimer = setInterval(() => {
          recoveryDownloadRemaining -= 1;
          if (recoveryDownloadRemaining <= 0) return expireRecoveryDownload();
          downloadButton.textContent = downloadLabel + ": " + recoveryDownloadRemaining + " " + downloadSecondsLabel;
        }, 1000);
      };
      downloadButton?.addEventListener("click", () => {
        if (!recoveryDownloadUrl || downloadButton.disabled) return;
        const link = document.createElement("a");
        link.href = recoveryDownloadUrl;
        link.download = "app-2fa-recovery-codes.txt";
        document.body.appendChild(link);
        link.click();
        link.remove();
        downloadButton.disabled = true;
        if (recoveryDownloadTimer) clearInterval(recoveryDownloadTimer);
        recoveryDownloadTimer = null;
        const urlToRevoke = recoveryDownloadUrl;
        recoveryDownloadUrl = null;
        window.setTimeout(() => URL.revokeObjectURL(urlToRevoke), 1000);
      });
      card.querySelector("[data-2fa-recovery-saved]")?.addEventListener("click", () => {
        expireRecoveryDownload();
        const codes = card.querySelector("[data-2fa-recovery-codes]");
        if (codes) codes.textContent = "";
        location.reload();
      });
      card.querySelector("[data-2fa-disable]")?.addEventListener("click", async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const code = card.querySelector("[data-2fa-disable-code]").value.trim();
          await App.request("/api/auth/2fa/disable", { method: "POST", body: { code } });
          location.reload();
        } catch (error) {
          showError(error);
          button.disabled = false;
        }
      });
    })();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
