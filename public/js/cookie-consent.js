(() => {
  "use strict";
  const COOKIE_NAME = "qit_cookie_consent";
  const ANALYTICS = "v1_analytics";
  const NECESSARY = "v1_necessary";
  const MAX_AGE_SECONDS = 180 * 24 * 60 * 60;

  function readPreference() {
    const found = document.cookie
      .split(";")
      .map(part => part.trim())
      .find(part => part.startsWith(COOKIE_NAME + "="));
    if (!found) return null;
    const value = found.slice(COOKIE_NAME.length + 1);
    return value === ANALYTICS || value === NECESSARY ? value : null;
  }

  function storePreference(value) {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = COOKIE_NAME + "=" + value + "; Path=/; Max-Age=" + MAX_AGE_SECONDS + "; SameSite=Lax" + secure;
  }

  function renderDialog() {
    const text = key => App.escapeHtml(App.t(key));
    const template = document.createElement("template");
    template.innerHTML = `
      <section id="app-cookie-consent" class="app-cookie-consent" role="dialog" aria-modal="false"
        aria-labelledby="app-cookie-consent-title" aria-describedby="app-cookie-consent-description" data-nosnippet hidden>
        <div class="app-cookie-consent__body">
          <div class="app-cookie-consent__heading">
            <span class="app-cookie-consent__icon" aria-hidden="true">🍪</span>
            <div>
              <h2 id="app-cookie-consent-title">${text("frontend.cookie_consent.title")}</h2>
              <p id="app-cookie-consent-description">${text("frontend.cookie_consent.description")}
                <a href="/privacy" class="disable-smooth">${text("legal.privacy")}</a>.
              </p>
            </div>
          </div>
          <div class="app-cookie-consent__preferences" data-cookie-preferences hidden>
            <div class="app-cookie-consent__category">
              <div>
                <strong>${text("frontend.cookie_consent.necessary")}</strong>
                <p>${text("frontend.cookie_consent.necessary_help")}</p>
              </div>
              <span class="app-cookie-consent__required">${text("frontend.cookie_consent.required")}</span>
            </div>
            <label class="app-cookie-consent__category app-cookie-consent__category--choice">
              <span>
                <strong>${text("frontend.cookie_consent.analytics")}</strong>
                <span class="app-cookie-consent__help">${text("frontend.cookie_consent.analytics_help")}</span>
              </span>
              <input type="checkbox" data-cookie-analytics aria-label="${text("frontend.cookie_consent.allow_analytics")}" />
            </label>
          </div>
        </div>
        <div class="app-cookie-consent__actions">
          <button type="button" class="btn btn-sm btn-light-primary" data-cookie-action="customize">${text("frontend.cookie_consent.customize")}</button>
          <button type="button" class="btn btn-sm btn-light" data-cookie-action="necessary">${text("frontend.cookie_consent.reject")}</button>
          <button type="button" class="btn btn-sm btn-primary" data-cookie-action="accept">${text("frontend.cookie_consent.accept")}</button>
          <button type="button" class="btn btn-sm btn-primary" data-cookie-action="save" hidden>${text("frontend.cookie_consent.save")}</button>
        </div>
      </section>`;
    return template.content.firstElementChild;
  }

  function standalonePresence() {
    const source = document.querySelector("script[data-qit-standalone-update]");
    if (!source || window.App?.socket) return;
    if (typeof window.io !== "function") return App.productionUpdate?.attach(null);
    const visitId = source.dataset.qitStandaloneVisit;
    let heartbeat,
      revoked = !/^[a-f0-9]{24}$/i.test(visitId || "") || readPreference() !== ANALYTICS;
    // One connection for status. Without consent it has no visitor identity,
    // presence listeners or analytics timer.
    const socket = window.io({ autoConnect: false, auth: { updateOnly: revoked } });
    App.productionUpdate?.attach(socket);
    const revoke = () => {
      if (readPreference() === ANALYTICS || revoked) return;
      revoked = true;
      clearInterval(heartbeat);
      if (socket.connected) socket.emit("analytics:revoke");
      socket.auth.updateOnly = true;
      socket.disconnect().connect();
    };
    const send = event => {
      revoke();
      if (revoked || !socket.connected) return;
      socket.emit(event, {
        visitId,
        path: location.pathname,
        pageTitle: document.title.slice(0, 250),
        visible: document.visibilityState === "visible"
      });
    };
    socket.on("connect", () => {
      clearInterval(heartbeat);
      send("analytics:hello");
      if (!revoked) heartbeat = setInterval(() => send("analytics:heartbeat"), 15000);
    });
    socket.on("disconnect", () => clearInterval(heartbeat));
    window.addEventListener("app:cookie-preference", revoke);
    window.addEventListener("storage", event => {
      if (event.key === "qit-consent-revision") revoke();
    });
    document.addEventListener("visibilitychange", () => send("analytics:heartbeat"));
    window.addEventListener("pagehide", () => {
      send("analytics:leave");
      socket.disconnect();
    });
    window.addEventListener("pageshow", event => {
      revoke();
      if (event.persisted) socket.connect();
    });
    socket.connect();
  }

  function init() {
    standalonePresence();
    const dialog = renderDialog();
    const preferences = dialog.querySelector("[data-cookie-preferences]");
    const analyticsCheckbox = dialog.querySelector("[data-cookie-analytics]");
    const customize = dialog.querySelector('[data-cookie-action="customize"]');
    const save = dialog.querySelector('[data-cookie-action="save"]');
    const resizeObserver =
      document.body.matches('[data-app-authenticated="false"], .auth-system-page') &&
      typeof ResizeObserver === "function"
        ? new ResizeObserver(() => {
            document.documentElement.style.setProperty("--app-cookie-consent-height", dialog.offsetHeight + "px");
          })
        : null;

    function show(preferCustomize = false) {
      const existing = readPreference();
      analyticsCheckbox.checked = existing === ANALYTICS;
      preferences.hidden = !preferCustomize;
      customize.hidden = preferCustomize;
      save.hidden = !preferCustomize;
      if (!dialog.isConnected) {
        document.body.append(dialog);
        resizeObserver?.observe(dialog);
      }
      dialog.hidden = false;
      if (preferCustomize) analyticsCheckbox.focus();
    }

    function choose(value) {
      const previous = readPreference();
      storePreference(value);
      // Pages without the application shell must also notify open dashboard tabs.
      if (!window.App?.socket && previous !== value) {
        try {
          localStorage.setItem("qit-consent-revision", String(Date.now()));
        } catch {}
      }
      dialog.hidden = true;
      preferences.hidden = true;
      window.dispatchEvent(
        new CustomEvent("app:cookie-preference", {
          detail: { analytics: value === ANALYTICS, changed: previous !== value }
        })
      );
    }

    dialog.addEventListener("click", event => {
      const action = event.target.closest("[data-cookie-action]")?.dataset.cookieAction;
      if (action === "accept") choose(ANALYTICS);
      if (action === "necessary") choose(NECESSARY);
      if (action === "customize") show(true);
      if (action === "save") choose(analyticsCheckbox.checked ? ANALYTICS : NECESSARY);
    });

    document.addEventListener("click", event => {
      const trigger = event.target.closest("[data-cookie-settings]");
      if (!trigger) return;
      event.preventDefault();
      show(true);
    });

    if (!readPreference()) show();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
