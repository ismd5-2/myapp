"use strict";
(() => {
  const init = () => {
    const root = document.querySelector("[data-account-login-methods]");
    if (!root || root.dataset.bound) return;
    root.dataset.bound = "1";
    const status = root.querySelector("[data-account-login-status]");
    const links = root.querySelector("[data-telegram-link]");
    const refresh = root.querySelector("[data-account-login-refresh]");
    const controller = new AbortController();
    const socket = App.socket;
    let loading = false,
      performing = false,
      reloadRequested = false;
    const active = () => root.isConnected && !controller.signal.aborted;
    const node = (tag, text, cls = "") => {
      const element = document.createElement(tag);
      element.textContent = text;
      element.className = cls;
      return element;
    };
    const updateButtons = () => {
      if (!active()) return;
      refresh.disabled = loading || performing;
      root.setAttribute("aria-busy", String(loading || performing));
      status.querySelectorAll("[data-account-provider]").forEach(button => {
        button.disabled = loading || performing || button.dataset.unavailable === "1";
      });
    };
    const providerUrl = (value, provider) => {
      const hosts = { google: "accounts.google.com", facebook: "www.facebook.com", telegram: "t.me" };
      try {
        const url = new URL(value);
        if (url.protocol === "https:" && url.host === hosts[provider] && !url.username && !url.password)
          return url.href;
      } catch {}
      throw new Error(App.t("login_methods.provider_unavailable"));
    };

    async function change(provider, linked, title) {
      if (!active() || performing || loading) return;
      performing = true;
      updateButtons();
      try {
        const confirmed = await App.confirm(
          linked
            ? App.t("profile.unlink_provider", { provider: title })
            : App.t("profile.link_provider", { provider: title }),
          { signal: controller.signal }
        );
        if (!confirmed || !active()) return;
        const authOptions = {
          signal: controller.signal,
          reason: linked
            ? App.t("auth.reauth_unlink", { provider: title })
            : App.t("auth.reauth_link", { provider: title })
        };
        if (!(await App.ensureRecentAuth(authOptions)) || !active()) return;
        const url = linked
          ? provider === "telegram"
            ? "/api/auth/telegram"
            : "/api/auth/social/" + provider
          : provider === "telegram"
            ? "/api/auth/telegram/link"
            : "/api/auth/social/" + provider + "/link";
        const request = () => App.request(url, { method: linked ? "DELETE" : "POST" });
        let result;
        try {
          result = await request();
        } catch (error) {
          // Only this guard rejection proves that the mutation has not started.
          if (!active() || error.status !== 403 || error.data?.messageKey !== "auth.reauthentication_required")
            throw error;
          if (!(await App.ensureRecentAuth({ ...authOptions, force: true })) || !active()) return;
          result = await request();
        }
        if (!active()) return;
        if (linked) {
          links.replaceChildren();
          reloadRequested = true;
          App.toast(App.t("profile.unlinked"));
        } else {
          const destination = providerUrl(result.data.url, provider);
          if (provider !== "telegram") {
            location.assign(destination);
            return;
          }
          const anchor = node("a", App.t("profile.telegram_open"), "btn btn-primary");
          anchor.href = destination;
          anchor.target = "_blank";
          anchor.rel = "noopener noreferrer";
          links.replaceChildren(anchor, node("p", App.t("profile.telegram_hint"), "form-text"));
        }
      } catch (error) {
        if (active() && error.name !== "AbortError") App.toast(error.message, true);
      } finally {
        performing = false;
        updateButtons();
        if (active() && reloadRequested) {
          reloadRequested = false;
          void load();
        }
      }
    }

    async function load() {
      if (!active()) return;
      if (loading || performing) {
        reloadRequested = true;
        return;
      }
      loading = true;
      updateButtons();
      try {
        const [available, social, telegram] = await Promise.all([
          App.request("/api/auth/login/methods", { signal: controller.signal }),
          App.request("/api/auth/social", { signal: controller.signal }),
          App.request("/api/auth/telegram", { signal: controller.signal })
        ]);
        if (!active()) return;
        status.replaceChildren();
        for (const provider of ["google", "facebook", "telegram"]) {
          const title = provider === "google" ? "Google" : provider === "facebook" ? "Facebook" : "Telegram";
          const linked =
            provider === "telegram" ? telegram.data.linked : social.data.items.some(item => item.provider === provider);
          const row = node(
            "div",
            "",
            "d-flex flex-wrap justify-content-between align-items-center gap-3 py-4 border-bottom"
          );
          const label = node("div", title, "fw-semibold");
          label.append(
            node(
              "span",
              linked ? App.t("profile.provider_linked") : App.t("profile.provider_not_linked"),
              "d-block text-muted fw-normal"
            )
          );
          const button = node(
            "button",
            linked ? App.t("profile.unlink") : App.t("profile.link"),
            "btn btn-sm " + (linked ? "btn-light-danger" : "btn-light-primary")
          );
          button.type = "button";
          button.dataset.accountProvider = provider;
          button.dataset.unavailable = !linked && !available.data[provider] ? "1" : "0";
          button.addEventListener("click", () => {
            if (!button.disabled) void change(provider, linked, title);
          });
          row.append(label, button);
          status.append(row);
        }
      } catch (error) {
        if (active() && error.name !== "AbortError") App.toast(error.message, true);
      } finally {
        loading = false;
        updateButtons();
        if (active() && reloadRequested && !performing) {
          reloadRequested = false;
          void load();
        }
      }
    }
    const changed = () => {
      if (!active()) return;
      links.replaceChildren();
      void load();
    };
    refresh.addEventListener("click", changed);
    socket?.on("auth:methods", changed);
    socket?.on("connect", changed);
    const cleanup = () => {
      if (controller.signal.aborted) return;
      controller.abort();
      socket?.off("auth:methods", changed);
      socket?.off("connect", changed);
      refresh.removeEventListener("click", changed);
      observer.disconnect();
      unregister?.();
      delete root.dataset.bound;
    };
    const observer = new MutationObserver(() => {
      if (!root.isConnected) cleanup();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const unregister = App.onPageCleanup?.(cleanup);
    void load();
    const params = new URLSearchParams(location.search);
    if (params.has("linked")) App.toast(App.t("profile.linked"));
    if (params.has("socialError")) App.toast(App.t("profile.link_failed"), true);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
