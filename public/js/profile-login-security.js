(() => {
  const initialize = () => {
    (() => {
      const root = document.querySelector("[data-login-security]");
      if (!root || root.dataset.bound) return;
      root.dataset.bound = "1";
      const labels = {
        password: App.t("login_security.password_confirm"),
        sessionsEmpty: App.t("login_security.sessions_empty"),
        noPending: App.t("login_security.no_pending"),
        current: App.t("login_security.current"),
        lastUsed: App.t("login_security.session_last_used"),
        closed: App.t("login_security.closed"),
        active: App.t("login_security.active"),
        approve: App.t("login_security.approve"),
        reject: App.t("login_security.reject"),
        confirm: App.t("login_security.confirm_decision"),
        saved: App.t("login_security.saved"),
        expires: App.t("login_security.expires"),
        decided: App.t("login_security.decided"),
        signOut: App.t("login_security.sign_out"),
        signOutConfirm: App.t("login_security.sign_out_confirm"),
        signedOut: App.t("login_security.signed_out"),
        singleHint: App.t("login_security.single_hint"),
        multiHint: App.t("login_security.multi_hint")
      };
      const form = root.querySelector("[data-login-settings]");
      const body = root.querySelector("[data-login-history]");
      const pending = root.querySelector("[data-login-pending]");
      const refresh = root.querySelector("[data-login-refresh]");
      const signOutAll = root.querySelector("[data-sessions-revoke-all]");
      signOutAll.addEventListener("click", async () => {
        if (signOutAll.disabled) return;
        signOutAll.disabled = true;
        try {
          if (!(await App.confirm(App.t("login_security.sign_out_all_confirm"))) || !root.isConnected) return;
          await App.request("/api/auth/sessions", { method: "DELETE" });
          location.href = "/auth/login";
        } catch (error) {
          if (root.isConnected) App.toast(error.message, true);
        } finally {
          if (root.isConnected) signOutAll.disabled = false;
        }
      });
      const cell = (row, text, className = "") => {
        const element = document.createElement("td");
        element.textContent = text;
        element.className = className;
        row.append(element);
        return element;
      };
      const device = ua => {
        const os = /Android/i.test(ua)
          ? "Android"
          : /iPhone|iPad/i.test(ua)
            ? "iOS"
            : /Windows/i.test(ua)
              ? "Windows"
              : /Macintosh/i.test(ua)
                ? "macOS"
                : /Linux/i.test(ua)
                  ? "Linux"
                  : "";
        const browser = /Edg/i.test(ua)
          ? "Edge"
          : /Firefox/i.test(ua)
            ? "Firefox"
            : /Chrome|CriOS/i.test(ua)
              ? "Chrome"
              : /Safari/i.test(ua)
                ? "Safari"
                : "";
        return [browser, os].filter(Boolean).join(" · ") || ua || "—";
      };
      const relative = value => {
        const seconds = Math.round((new Date(value) - Date.now()) / 1000);
        const formatter = new Intl.RelativeTimeFormat(document.documentElement.lang || "vi", { numeric: "auto" });
        for (const [size, unit] of [
          [86400, "day"],
          [3600, "hour"],
          [60, "minute"],
          [1, "second"]
        ])
          if (Math.abs(seconds) >= size || size === 1) return formatter.format(Math.round(seconds / size), unit);
      };
      let loading = false,
        reloadSessions = false;
      const controller = new AbortController();
      const socket = App.socket;
      const refreshSessions = () => void load({ sessionsOnly: true });
      const pager = App.ui.snapshotTable({
        tableId: "account.login-history",
        preferencesUrl: "/api/auth/table-presentation?table=account.login-history",
        translate: (key, params) => App.t(["table_controls", key].join("."), params),
        target: body,
        isActive: () => root.isConnected && !controller.signal.aborted,
        searchText: item =>
          [
            device(item.userAgent),
            item.ip,
            new Date(item.createdAt).toLocaleString(),
            item.current ? labels.current : item.active ? labels.active : labels.closed
          ].join(" "),
        append: (items, { target }) => {
          for (const item of items) {
            const row = document.createElement("tr");
            const name = cell(row, device(item.userAgent), "text-gray-800 fw-semibold");
            name.title = item.userAgent;
            cell(row, item.ip || "—", "text-nowrap");
            const time = cell(row, relative(item.createdAt), "text-nowrap");
            time.title = new Date(item.createdAt).toLocaleString();
            const state = cell(row, item.current ? labels.current : item.active ? labels.active : labels.closed);
            state.className = "text-nowrap " + (item.current ? "text-success" : "text-muted");
            target.append(row);
          }
        }
      });
      socket?.on("auth:sessions-changed", refreshSessions);
      socket?.on("connect", refreshSessions);
      App.onPageCleanup?.(() => {
        controller.abort();
        pager.destroy();
        socket?.off("auth:sessions-changed", refreshSessions);
        socket?.off("connect", refreshSessions);
        delete root.dataset.bound;
      });
      async function load({ sessionsOnly = false } = {}) {
        if (!root.isConnected || controller.signal.aborted) return;
        if (loading) {
          if (sessionsOnly) reloadSessions = true;
          return;
        }
        loading = true;
        refresh.disabled = true;
        try {
          const response = await App.request("/api/auth/login-security", { signal: controller.signal });
          if (!root.isConnected || controller.signal.aborted) return;
          const data = response.data;
          if (!sessionsOnly) {
            form.elements.loginAlerts.checked = data.loginAlerts;
            form.elements.loginApproval.checked = data.loginApproval;
            root.querySelector("[data-login-smtp]").classList.toggle("d-none", data.smtpReady);
            form.querySelector('[type="submit"]').disabled = false;
          }
          root.querySelector("[data-session-policy]").textContent = data.singleLoginSession
            ? labels.singleHint
            : labels.multiHint;
          const sessions = root.querySelector("[data-login-sessions]");
          sessions.replaceChildren();
          for (const item of data.sessions) {
            const row = document.createElement("div");
            row.className = "d-flex flex-wrap align-items-center justify-content-between gap-3 border rounded p-4 mb-3";
            const details = document.createElement("div"),
              name = document.createElement("div"),
              meta = document.createElement("div");
            name.className = "fw-bold text-gray-800";
            name.textContent = device(item.userAgent) + (item.current ? " · " + labels.current : "");
            name.title = item.userAgent;
            meta.className = "text-muted fs-7";
            meta.textContent = "IP: " + (item.ip || "—") + " · " + relative(item.createdAt);
            meta.title = new Date(item.createdAt).toLocaleString();
            details.append(name, meta);
            if (item.lastUsedAt && Number.isFinite(Date.parse(item.lastUsedAt))) {
              const lastUsed = document.createElement("time");
              lastUsed.className = "d-block text-muted fs-7";
              lastUsed.dateTime = item.lastUsedAt;
              lastUsed.textContent = labels.lastUsed + " · " + relative(item.lastUsedAt);
              lastUsed.title = new Date(item.lastUsedAt).toLocaleString();
              details.append(lastUsed);
            }
            const button = document.createElement("button");
            button.type = "button";
            button.className = "btn btn-sm btn-light-danger";
            button.textContent = labels.signOut;
            button.dataset.sessionRevoke = item.id;
            button.addEventListener("click", async () => {
              if (!(await App.confirm(labels.signOutConfirm + " " + device(item.userAgent) + " — IP: " + item.ip)))
                return;
              button.disabled = true;
              try {
                const response = await App.request("/api/auth/sessions/" + item.id, { method: "DELETE" });
                if (response.data.current) {
                  location.href = "/auth/login";
                  return;
                }
                App.toast(labels.signedOut);
                await load({ sessionsOnly: true });
              } catch (error) {
                App.toast(error.message, true);
                button.disabled = false;
              }
            });
            row.append(details, button);
            sessions.append(row);
          }
          if (!data.sessions.length) sessions.textContent = labels.sessionsEmpty;
          void pager.setItems(data.items);
          if (sessionsOnly) return;
          pending.replaceChildren();
          if (!data.pending.length) pending.textContent = labels.noPending;
          for (const item of data.pending) {
            const row = document.createElement("div");
            row.className = "d-flex flex-wrap align-items-center justify-content-between gap-3 border rounded p-4 mb-3";
            const details = document.createElement("div");
            const name = document.createElement("div");
            name.className = "fw-bold text-gray-800";
            name.textContent = device(item.userAgent);
            name.title = item.userAgent;
            const meta = document.createElement("div");
            meta.className = "text-muted fs-7";
            meta.textContent =
              "IP: " +
              item.ip +
              " · " +
              relative(item.createdAt) +
              " · " +
              labels.expires +
              " " +
              relative(item.expiresAt);
            details.append(name, meta);
            row.append(details);
            const actions = document.createElement("div");
            actions.className = "d-flex gap-2";
            for (const approve of [true, false]) {
              const button = document.createElement("button");
              button.type = "button";
              button.className = "btn btn-sm " + (approve ? "btn-light-success" : "btn-light-danger");
              button.textContent = approve ? labels.approve : labels.reject;
              button.addEventListener("click", async () => {
                if (!(await App.confirm(labels.confirm + " " + device(item.userAgent) + " — IP: " + item.ip))) return;
                actions.querySelectorAll("button").forEach(b => (b.disabled = true));
                try {
                  await App.request("/api/auth/login-approvals/" + item._id + "/decision", {
                    method: "POST",
                    body: { approve }
                  });
                  App.toast(labels.decided);
                  await load();
                } catch (error) {
                  App.toast(error.message, true);
                  actions.querySelectorAll("button").forEach(b => (b.disabled = false));
                }
              });
              actions.append(button);
            }
            row.append(actions);
            pending.append(row);
          }
        } catch (error) {
          if (error.name !== "AbortError" && root.isConnected) App.toast(error.message, true);
        } finally {
          loading = false;
          refresh.disabled = false;
          if (reloadSessions) {
            reloadSessions = false;
            refreshSessions();
          }
        }
      }
      form.addEventListener("submit", async event => {
        event.preventDefault();
        const button = form.querySelector('[type="submit"]');
        button.disabled = true;
        try {
          const currentPassword = await App.prompt(labels.password, "", { password: true });
          if (currentPassword === null) return;
          await App.request("/api/auth/login-security", {
            method: "PATCH",
            body: {
              loginAlerts: form.elements.loginAlerts.checked,
              loginApproval: form.elements.loginApproval.checked,
              currentPassword
            }
          });
          App.toast(labels.saved);
          await load();
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          button.disabled = false;
        }
      });
      refresh.addEventListener("click", load);
      if (!window.App && document.readyState === "loading")
        document.addEventListener("DOMContentLoaded", load, { once: true });
      else load();
    })();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
