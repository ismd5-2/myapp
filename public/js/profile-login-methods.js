(() => {
  const initialize = () => {
    (() => {
      const init = () => {
        const root = document.querySelector("[data-account-login-methods]");
        if (!root || root.dataset.bound) return;
        root.dataset.bound = "1";
        let busy = false;
        const status = root.querySelector("[data-account-login-status]");
        const links = root.querySelector("[data-telegram-link]");
        const node = (tag, text, cls) => {
          const el = document.createElement(tag);
          el.textContent = text;
          el.className = cls || "";
          return el;
        };
        async function load() {
          if (!root.isConnected || busy) return;
          busy = true;
          try {
            const [available, social, telegram] = await Promise.all([
              App.request("/api/auth/login/methods"),
              App.request("/api/auth/social"),
              App.request("/api/auth/telegram")
            ]);
            if (!root.isConnected) return;
            status.replaceChildren();
            for (const provider of ["google", "facebook", "telegram"]) {
              const title = provider === "google" ? "Google" : provider === "facebook" ? "Facebook" : "Telegram";
              const linked =
                provider === "telegram"
                  ? telegram.data.linked
                  : social.data.items.some(item => item.provider === provider);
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
                  "text-muted"
                )
              );
              row.append(label);
              const button = node(
                "button",
                linked ? App.t("profile.unlink") : App.t("profile.link"),
                "btn btn-sm " + (linked ? "btn-light-danger" : "btn-light-primary")
              );
              button.type = "button";
              button.dataset.accountProvider = provider;
              button.disabled = !linked && !available.data[provider];
              button.addEventListener("click", async () => {
                if (
                  !(await App.confirm(
                    linked
                      ? App.t("profile.unlink_provider", { provider: title })
                      : App.t("profile.link_provider", { provider: title })
                  ))
                )
                  return;
                button.disabled = true;
                try {
                  if (linked) {
                    await App.request(provider === "telegram" ? "/api/auth/telegram" : "/api/auth/social/" + provider, {
                      method: "DELETE"
                    });
                    links.replaceChildren();
                    await load();
                    App.toast(App.t("profile.unlinked"));
                  } else {
                    const result = await App.request(
                      provider === "telegram" ? "/api/auth/telegram/link" : "/api/auth/social/" + provider + "/link",
                      { method: "POST" }
                    );
                    if (provider !== "telegram") return location.assign(result.data.url);
                    const anchor = node("a", App.t("profile.telegram_open"), "btn btn-primary");
                    anchor.href = result.data.url;
                    anchor.target = "_blank";
                    anchor.rel = "noopener noreferrer";
                    links.replaceChildren(anchor);
                    links.append(node("p", App.t("profile.telegram_hint"), "form-text"));
                  }
                } catch (error) {
                  App.toast(error.message, true);
                } finally {
                  button.disabled = false;
                }
              });
              row.append(button);
              status.append(row);
            }
          } catch (error) {
            if (root.isConnected) App.toast(error.message, true);
          } finally {
            busy = false;
          }
        }
        const changed = () => {
          links.replaceChildren();
          load();
        };
        root.querySelector("[data-account-login-refresh]").addEventListener("click", changed);
        App.socket?.on("auth:methods", changed);
        App.socket?.on("connect", changed);
        const observer = new MutationObserver(() => {
          if (root.isConnected) return;
          App.socket?.off("auth:methods", changed);
          App.socket?.off("connect", changed);
          observer.disconnect();
        });
        observer.observe(document.body, { childList: true, subtree: true });
        load();
        const params = new URLSearchParams(location.search);
        if (params.has("linked")) App.toast(App.t("profile.linked"));
        if (params.has("socialError")) App.toast(App.t("profile.link_failed"), true);
      };
      if (document.readyState === "loading") {
        window.addEventListener("DOMContentLoaded", () => setTimeout(init, 0), { once: true });
      } else init();
    })();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
