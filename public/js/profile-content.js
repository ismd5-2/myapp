(() => {
  const initialize = () => {
    "use strict";
    (() => {
      const root = document.querySelector("[data-account-tabs]");
      if (!root || root.dataset.bound === "1") return;
      root.dataset.bound = "1";
      const host = root.querySelector(".content-account");
      const tabs = Array.from(root.querySelectorAll("[data-account-tab]"));
      let requestId = 0;
      const forcePasswordChange = root.dataset.forcePasswordChange === "1";
      let currentTab = ["security", "notifications", "activity"].includes(root.dataset.initialAccountTab)
        ? root.dataset.initialAccountTab
        : "profile";
      const section = action => "/api/fragments/section/settings/" + action;

      async function showTab(action, updateHistory = false) {
        if (forcePasswordChange) action = "security";
        if (!["profile", "security", "notifications", "activity"].includes(action)) action = "profile";
        if (action === currentTab) return;
        if (!(await App.confirmProfileDraft(root))) return;
        const id = ++requestId;
        host.setAttribute("aria-busy", "true");
        for (const tab of tabs) tab.classList.add("pe-none");
        try {
          const result = await App.request(section(action));
          const payload = result?.data || result;
          if (typeof payload?.html !== "string" || !payload.html.trim())
            throw new Error("Invalid account section response");
          if (id !== requestId || !root.isConnected) return;
          window.__accountActivityCleanup?.();
          host.innerHTML = payload.html;
          await App.hydrateFragment(host);
          if (id !== requestId || !root.isConnected) return;
          currentTab = action;
          for (const tab of tabs) {
            const selected = tab.dataset.accountTab === action;
            tab.classList.toggle("active", selected);
            tab.setAttribute("aria-selected", String(selected));
          }
          if (updateHistory) {
            const url = action === "profile" ? "/profile" : "/profile?tab=" + encodeURIComponent(action);
            history.pushState({ url }, "", url);
          }
          window.dispatchEvent(
            new CustomEvent("app:section-loaded", {
              detail: { type: "settings", action, container: host }
            })
          );
        } catch (error) {
          if (id !== requestId || !root.isConnected) return;
          App.toast(error.message || App.t("admin.request_failed"), true);
        } finally {
          if (id === requestId && root.isConnected) {
            host.removeAttribute("aria-busy");
            for (const tab of tabs) tab.classList.remove("pe-none");
          }
        }
      }

      for (const tab of tabs) {
        tab.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          showTab(tab.dataset.accountTab, true);
        });
      }
    })();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
