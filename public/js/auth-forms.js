"use strict";

// Shared by the sign-in, registration and password recovery forms.
function safeAuthRedirect(value, fallback = "/") {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\x00-\x1f\x7f]/.test(value))
    return fallback;
  try {
    const url = new URL(value, location.origin);
    if (
      url.origin !== location.origin ||
      url.pathname.startsWith("//") ||
      /^\/(?:auth\/)?login\/?$/i.test(url.pathname)
    )
      return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

function requestedLoginRedirect() {
  return safeAuthRedirect(new URLSearchParams(location.search).get("redirect"), null);
}

function postLoginRedirect(result, fallback) {
  if (result?.data?.user && result.data.user.emailVerification?.verified !== true) return "/auth/verify-email";
  return result?.data?.user?.accountControl?.forcePasswordChange === true
    ? "/profile?tab=security&forcePassword=1"
    : safeAuthRedirect(fallback);
}

function continueLogin(result) {
  const redirect = safeAuthRedirect(result?.data?.redirect || new URLSearchParams(location.search).get("redirect"));
  if (result?.data?.requiresLoginApproval) {
    sessionStorage.setItem("auth_approval_challenge", result.data.challenge);
    sessionStorage.setItem("auth_approval_redirect", redirect);
    location.href = "/auth/login?approval=1";
  } else if (result?.data?.requiresTwoFactor) {
    sessionStorage.setItem("auth_2fa_challenge", result.data.challenge);
    sessionStorage.setItem("auth_2fa_redirect", redirect);
    location.href = "/auth/login?2fa=1";
  } else {
    sessionStorage.removeItem("auth_login_remember");
    location.href = postLoginRedirect(result, redirect);
  }
}

// Manual email-code entry and automatic approval checks share one in-flight request.
let loginApprovalInFlight = null;
let loginApprovalComplete = false;
const rememberedLogin = () => sessionStorage.getItem("auth_login_remember") === "1";

async function completeLoginApproval(code) {
  if (loginApprovalComplete) return null;
  if (loginApprovalInFlight) {
    await loginApprovalInFlight;
    return code ? completeLoginApproval(code) : null;
  }
  const challenge = sessionStorage.getItem("auth_approval_challenge");
  if (!challenge) {
    location.href = "/auth/login";
    return null;
  }
  loginApprovalInFlight = (async () => {
    try {
      const redirect = sessionStorage.getItem("auth_approval_redirect");
      const result = await App.request("/api/auth/login/approval", {
        method: "POST",
        body: {
          challenge,
          code: code || undefined,
          remember: rememberedLogin(),
          redirect
        }
      });
      if (!result?.data?.requiresLoginApproval) {
        loginApprovalComplete = true;
        sessionStorage.removeItem("auth_approval_challenge");
        sessionStorage.removeItem("auth_approval_redirect");
        sessionStorage.removeItem("auth_login_remember");
        location.replace(postLoginRedirect(result, redirect));
      }
      return result;
    } finally {
      loginApprovalInFlight = null;
    }
  })();
  return loginApprovalInFlight;
}

document.addEventListener("submit", async event => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const path = location.pathname;
  const isLogin = form.id === "kt_sign_in_form" && path === "/auth/login";
  const isRegister = form.id === "kt_sign_up_form" && path === "/auth/register";
  const isPassword =
    form.id === "kt_sign_in_form" && (path === "/auth/forgot-password" || path === "/auth/reset-password");
  if (!isLogin && !isRegister && !isPassword) return;
  event.preventDefault();
  if (form.dataset.authBusy === "1") return;
  form.dataset.authBusy = "1";
  const data = Object.fromEntries(new FormData(form).entries());
  const twoFactorMode = isLogin && new URLSearchParams(location.search).get("2fa") === "1";
  if (twoFactorMode) {
    form.querySelector("[data-2fa-login]")?.classList.remove("d-none");
    for (const input of form.querySelectorAll('input[name="username"], input[name="password"]')) {
      input.closest(".fv-row")?.classList.add("d-none");
    }
  }
  const button = form.querySelector('[type="submit"]');
  if (button) button.disabled = true;
  const passkeyButton = form.querySelector("[data-passkey-login]");
  if (passkeyButton) passkeyButton.disabled = true;
  try {
    if (form.hasAttribute("data-auth-validation") && App.forms && !(await App.forms.validate(form))) return;
    if (isLogin) {
      if (new URLSearchParams(location.search).get("approval") === "1") {
        const result = await completeLoginApproval(data.approvalCode);
        if (result?.data?.requiresLoginApproval)
          App.toast(form.querySelector("[data-login-approval]")?.dataset.waiting);
        return;
      }
      if (twoFactorMode) {
        const challenge = sessionStorage.getItem("auth_2fa_challenge");
        if (!challenge) {
          location.href = "/auth/login";
          return;
        }
        const redirect = sessionStorage.getItem("auth_2fa_redirect");
        const result = await App.request("/api/auth/login/2fa", {
          method: "POST",
          body: {
            challenge,
            code: data.twoFactorCode,
            remember: rememberedLogin(),
            redirect
          }
        });
        if (result?.data?.requiresLoginApproval) {
          sessionStorage.setItem("auth_approval_challenge", result.data.challenge);
          sessionStorage.setItem("auth_approval_redirect", safeAuthRedirect(redirect));
          sessionStorage.removeItem("auth_2fa_challenge");
          sessionStorage.removeItem("auth_2fa_redirect");
          location.href = "/auth/login?approval=1";
          return;
        }
        sessionStorage.removeItem("auth_2fa_challenge");
        sessionStorage.removeItem("auth_2fa_redirect");
        sessionStorage.removeItem("auth_login_remember");
        location.href = postLoginRedirect(result, redirect);
        return;
      }
      if (await window.AuthMethods?.submitTelegram(data)) return;
      const captchaToken = (await window.AuthMethods?.captchaToken()) || "";
      const remember = data.remember === "on";
      sessionStorage.setItem("auth_login_remember", remember ? "1" : "0");
      const result = await App.request("/api/auth/login", {
        method: "POST",
        body: {
          identifier: data.username,
          password: data.password,
          captchaToken,
          remember,
          redirect: requestedLoginRedirect()
        }
      });
      continueLogin(result);
    } else if (isRegister) {
      const consent = form.querySelector('[name="privacyConsent"]');
      if (consent?.checked !== true) {
        consent?.focus();
        throw new Error(App.t("auth.registration_consent_required"));
      }
      const captchaToken = (await window.AuthMethods?.captchaToken()) || "";
      const result = await App.request("/api/auth/register", {
        method: "POST",
        body: {
          name: data.username,
          username: data.username,
          email: data.email,
          password: data.password,
          confirmPassword: data["confirm-password"],
          privacyConsent: consent.checked === true,
          captchaToken
        }
      });
      location.href = result?.data?.requiresEmailVerification ? "/auth/verify-email?sent=1" : "/auth/login";
    } else if (path === "/auth/forgot-password") {
      const captchaToken = await window.AuthMethods.captchaToken();
      await App.request("/api/auth/password/forgot", {
        method: "POST",
        body: { identifier: data.username, captchaToken }
      });
      window.AuthMethods.resetCaptcha();
      App.toast(form.dataset.successMessage);
    } else {
      await App.request("/api/auth/password/reset", {
        method: "POST",
        body: {
          token: new URLSearchParams(location.search).get("token"),
          password: data.password,
          confirmPassword: data.confirmPassword
        }
      });
      location.href = "/auth/login";
    }
  } catch (error) {
    App.toast(error.message, true);
    window.AuthMethods?.resetCaptcha(error);
    if ((isLogin && !twoFactorMode && !new URLSearchParams(location.search).has("approval")) || isRegister)
      await window.AuthMethods?.refresh(data.username).catch(() => {});
  } finally {
    delete form.dataset.authBusy;
    if (button) button.disabled = isRegister && form.dataset.registrationClosed === "1";
    if (passkeyButton) passkeyButton.disabled = !window.App?.passkeys?.supported();
  }
});

// Show why a previously signed-in browser was returned to login.
if (location.pathname === "/auth/login" && sessionStorage.getItem("auth_session_replaced") === "1") {
  sessionStorage.removeItem("auth_session_replaced");
  const form = document.querySelector("#kt_sign_in_form");
  if (form) {
    App.toast(App.t("frontend.scripts.your_login_session_has_ended_please_sign_in_again"), true);
  }
}

// Reveal the 2FA challenge UI before submit when returning from the password step.
if (location.pathname === "/auth/login" && new URLSearchParams(location.search).get("2fa") === "1") {
  const form = document.querySelector("#kt_sign_in_form");
  form?.querySelector("[data-2fa-login]")?.classList.remove("d-none");
  for (const input of form?.querySelectorAll('input[name="username"], input[name="password"]') || []) {
    input.closest(".fv-row")?.classList.add("d-none");
  }
  for (const element of document.querySelectorAll("[data-hide-in-2fa]")) {
    element.classList.add("d-none");
  }
  const title = form?.querySelector("[data-login-title]");
  if (title) title.textContent = title.getAttribute("data-login-title-2fa") || title.textContent;
}

// Show the approval step on initial load without submitting password/2FA again.
(() => {
  if (location.pathname !== "/auth/login" || new URLSearchParams(location.search).get("approval") !== "1") return;
  const form = document.querySelector("#kt_sign_in_form");
  const panel = form?.querySelector("[data-login-approval]");
  if (!panel) return;
  if (!sessionStorage.getItem("auth_approval_challenge")) {
    location.href = "/auth/login";
    return;
  }
  panel.classList.remove("d-none");
  form.querySelectorAll('input[name="username"], input[name="password"]').forEach(input => {
    input.required = false;
    input.closest(".fv-row")?.classList.add("d-none");
  });
  form.querySelectorAll("[data-hide-in-2fa], [data-2fa-login]").forEach(element => element.classList.add("d-none"));
  const title = form.querySelector("[data-login-title]");
  if (title) title.textContent = panel.dataset.waitTitle;
  const socket = App.socket;
  let timer;
  let ended = false;
  const fail = () => {
    if (ended || loginApprovalComplete) return;
    ended = true;
    clearTimeout(timer);
    sessionStorage.removeItem("auth_approval_challenge");
    sessionStorage.removeItem("auth_approval_redirect");
    App.toast(panel.dataset.invalid, true);
    form.querySelector('[type="submit"]').disabled = true;
  };
  const receive = async result => {
    if (ended || loginApprovalComplete || !result) return;
    if (result.expiresAt) {
      clearTimeout(timer);
      timer = setTimeout(fail, Math.max(0, new Date(result.expiresAt).getTime() - Date.now()));
    }
    if (result.state === "approved") {
      try {
        await completeLoginApproval();
      } catch (error) {
        if ([401, 403].includes(error.status)) fail();
        else App.toast(error.message, true);
      }
    } else if (["rejected", "expired", "invalid"].includes(result.state)) fail();
  };
  const watch = () => {
    const challenge = sessionStorage.getItem("auth_approval_challenge");
    if (!ended && !loginApprovalComplete && challenge && socket?.connected)
      socket.emit("auth:approval-watch", { challenge }, receive);
  };
  socket?.on("connect", watch);
  socket?.on("auth:approval-state", receive);
  if (socket?.connected) watch();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) watch();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) watch();
  });
  panel.querySelector("[data-login-restart]")?.addEventListener("click", () => {
    ended = true;
    clearTimeout(timer);
    sessionStorage.removeItem("auth_approval_challenge");
    sessionStorage.removeItem("auth_approval_redirect");
  });
})();
