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

  function init() {
    const dialog = document.getElementById("app-cookie-consent");
    if (!dialog || dialog.dataset.initialized === "true") return;
    dialog.dataset.initialized = "true";
    const preferences = dialog.querySelector("[data-cookie-preferences]");
    const analyticsCheckbox = dialog.querySelector("[data-cookie-analytics]");
    const customize = dialog.querySelector('[data-cookie-action="customize"]');
    const save = dialog.querySelector('[data-cookie-action="save"]');

    function show(preferCustomize = false) {
      const existing = readPreference();
      analyticsCheckbox.checked = existing === ANALYTICS;
      preferences.hidden = !preferCustomize;
      customize.hidden = preferCustomize;
      save.hidden = !preferCustomize;
      dialog.hidden = false;
      if (preferCustomize) analyticsCheckbox.focus();
    }

    function choose(value) {
      const previous = readPreference();
      storePreference(value);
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
