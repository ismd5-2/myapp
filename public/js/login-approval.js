"use strict";
(() => {
  function initialize() {
    const root = document.querySelector("[data-login-approval]");
    if (!root || root.dataset.bound || !window.App) return;
    root.dataset.bound = "1";
    const url = "/api/auth/login-approvals/" + encodeURIComponent(root.dataset.approvalId);
    const state = root.querySelector("[data-approval-state]");
    const place = root.querySelector("[data-approval-location]");
    const buttons = [...root.querySelectorAll("[data-approval-decision]")];
    const expires = Date.parse(root.querySelector('[data-approval-time="expires"]').dateTime);
    const clock = root.querySelector("[data-approval-countdown]");
    const controller = new AbortController();
    const active = () => root.isConnected && !controller.signal.aborted;
    let timer,
      busy = false;

    // Use the reviewing device's time zone. The HTML alone has a labelled Vietnam-time fallback.
    const locale = document.documentElement.lang || "vi";
    const date = new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit" });
    const format = new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "shortOffset"
    });
    for (const element of root.querySelectorAll("[data-approval-time]")) {
      const value = new Date(element.dateTime);
      const parts = format.formatToParts(value);
      const time = parts
        .filter(p => p.type !== "timeZoneName")
        .map(p => p.value)
        .join("")
        .trim();
      element.textContent = time + "\n" + date.format(value);
      root.querySelector("[data-approval-zone]").textContent = parts.find(p => p.type === "timeZoneName")?.value || "";
    }

    function finish(value, label) {
      clearTimeout(timer);
      root.dataset.state = value;
      state.textContent = label;
      root.querySelectorAll("[data-approval-pending]").forEach(el => (el.hidden = true));
    }
    function tick() {
      if (!active() || root.dataset.state !== "pending") return;
      const ms = expires - Date.now();
      if (!(ms > 0)) return finish("expired", App.t("login_security.expired"));
      const seconds = Math.ceil(ms / 1000);
      clock.textContent =
        String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
      clock.parentElement.hidden = false;
      timer = setTimeout(tick, Math.min(ms, 1000));
    }
    if (clock) tick();
    App.onPageCleanup(() => {
      controller.abort();
      clearTimeout(timer);
    });

    place.textContent = App.t("login_security.loading");
    App.request(url + "/location", { signal: controller.signal, cache: "no-store" })
      .then(response => {
        if (active()) place.textContent = response.data.location || App.t("login_security.location_unknown");
      })
      .catch(() => {
        if (active()) place.textContent = App.t("login_security.location_unknown");
      });

    for (const button of buttons) {
      button.addEventListener("click", async () => {
        if (busy || root.dataset.state !== "pending") return;
        busy = true;
        const approve = button.dataset.approvalDecision === "true";
        try {
          const question = approve ? App.t("login_security.confirm_approve") : App.t("login_security.confirm_reject");
          const device = root.querySelector("[data-approval-device]").textContent;
          const ip = root.querySelector("[data-approval-ip]").textContent;
          if (!(await App.confirm(question + " " + device + " · " + ip)) || !active()) return;
          if (Date.now() >= expires) return finish("expired", App.t("login_security.expired"));
          buttons.forEach(el => (el.disabled = true));
          const { data } = await App.request(url + "/decision", { method: "POST", body: { approve } });
          if (active()) {
            finish(
              data.state,
              data.state === "approved" ? App.t("login_security.approved") : App.t("login_security.rejected")
            );
            App.toast(App.t("login_security.decided"));
          }
          window.dispatchEvent(new Event("notifications:refresh"));
        } catch (error) {
          if (!active()) return;
          if (error.status === 409) finish("unavailable", App.t("login_security.unavailable"));
          App.toast(error.message, true);
        } finally {
          busy = false;
          buttons.forEach(el => (el.disabled = false));
        }
      });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
