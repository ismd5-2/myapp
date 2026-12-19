(() => {
  const initialize = () => {
    "use strict";
    (() => {
      window.__accountActivityCleanup?.();
      const root = document.querySelector("[data-account-activity]");
      if (!root) return;

      const socket = window.App?.socket;
      let unregisterCleanup = () => {};
      const list = root.querySelector("[data-activity-list]");
      const empty = root.querySelector("[data-activity-empty]");
      const connection = root.querySelector("[data-activity-connection]");
      const status = root.querySelector("[data-activity-status]");
      let pager = null;
      let disposed = false;
      let loaded = false;
      let reconnects = 0;
      const seen = new Set();

      const labels = {
        login: App.t("activity.login"),
        logout: App.t("activity.logout"),
        profile_updated: App.t("activity.profile_updated"),
        avatar_updated: App.t("activity.avatar_updated"),
        email_changed: App.t("activity.email_changed"),
        sessions_revoked: App.t("activity.sessions_revoked"),
        api_key_created: App.t("activity.api_key_created"),
        api_key_updated: App.t("activity.api_key_updated"),
        api_key_rotated: App.t("activity.api_key_rotated"),
        api_key_revoked: App.t("activity.api_key_revoked"),
        password_changed: App.t("activity.password_changed"),
        security_settings_changed: App.t("activity.security_settings_changed"),
        two_factor_enabled: App.t("activity.two_factor_enabled"),
        two_factor_disabled: App.t("activity.two_factor_disabled"),
        passkey_added: App.t("activity.passkey_added"),
        passkey_renamed: App.t("activity.passkey_renamed"),
        passkey_removed: App.t("activity.passkey_removed"),
        login_approved: App.t("activity.login_approved"),
        login_rejected: App.t("activity.login_rejected"),
        session_revoked: App.t("activity.session_revoked")
      };
      const detailLabels = {
        ip: App.t("activity.ip"),
        device: App.t("activity.device"),
        target: App.t("activity.target"),
        loginAlerts: App.t("activity.login_alerts"),
        loginApproval: App.t("activity.login_approval"),
        currentSession: App.t("activity.current_session")
      };
      const words = {
        enabled: App.t("activity.enabled"),
        disabled: App.t("activity.disabled"),
        realtime: App.t("activity.realtime"),
        connecting: App.t("activity.connecting"),
        offline: App.t("activity.offline"),
        requestFailed: App.t("admin.request_failed")
      };

      const node = (tag, text = "", cls = "") => {
        const el = document.createElement(tag);
        el.textContent = text;
        if (cls) el.className = cls;
        return el;
      };
      const color = type => {
        if (type === "login_rejected" || type === "two_factor_disabled") return "danger";
        if (type === "login_approved" || type === "two_factor_enabled") return "success";
        if (type === "password_changed") return "warning";
        if (type === "session_revoked") return "info";
        return "primary";
      };
      const relative = value => {
        const time = new Date(value).getTime();
        if (!Number.isFinite(time)) return "";
        const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
        if (seconds < 60) return App.t("activity.just_now");
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return minutes + " " + App.t("activity.minutes_ago");
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return hours + " " + App.t("activity.hours_ago");
        const days = Math.floor(hours / 24);
        return days + " " + App.t("activity.days_ago");
      };
      const detailRow = (label, value) => {
        if (value === undefined || value === null || value === "") return null;
        const row = node("div", "", "text-muted fs-7 text-break mt-1");
        row.append(node("span", label + ": ", "fw-semibold text-gray-700"), document.createTextNode(String(value)));
        return row;
      };
      const createItem = item => {
        const row = node("div", "", "account-event");
        row.dataset.activityId = item.id || "";

        const label = node("div", relative(item.createdAt), "account-event-time fw-semibold text-muted fs-7");
        const badge = node("div", "", "account-event-marker");
        badge.append(node("span", "", "bullet bullet-dot bg-" + color(item.type)));

        const content = node("div", "", "account-event-body d-flex flex-column");
        const top = node("div", "", "d-flex flex-wrap align-items-center gap-2");
        top.append(
          node("span", labels[item.type] || item.type || "—", "fw-bold text-gray-900"),
          node(
            "span",
            new Date(item.createdAt).toLocaleString(document.documentElement.lang || undefined),
            "text-muted fs-7"
          )
        );
        content.append(top);

        const metadata = item.metadata || {};
        if (metadata.keyName) content.append(node("div", metadata.keyName, "text-gray-700 fs-7 text-break"));
        if (item.source === "admin")
          content.append(node("span", App.t("activity.by_admin"), "badge badge-light-info align-self-start"));
        const origin = detailRow(detailLabels.ip, item.ip);
        if (origin) content.append(origin);
        const ua = detailRow(detailLabels.device, item.userAgent);
        if (ua) content.append(ua);

        const targetBits = [];
        if (metadata.targetIp) targetBits.push(metadata.targetIp);
        if (metadata.targetUserAgent) targetBits.push(metadata.targetUserAgent);
        const target = detailRow(detailLabels.target, targetBits.join(" · "));
        if (target) content.append(target);

        if (item.type === "security_settings_changed") {
          const security = node("div", "", "d-flex flex-wrap gap-2 mt-2");
          security.append(
            node(
              "span",
              detailLabels.loginAlerts + ": " + (metadata.loginAlerts ? words.enabled : words.disabled),
              "badge badge-light-primary"
            ),
            node(
              "span",
              detailLabels.loginApproval + ": " + (metadata.loginApproval ? words.enabled : words.disabled),
              "badge badge-light-primary"
            )
          );
          content.append(security);
        }
        if (item.type === "session_revoked" && metadata.currentSession) {
          content.append(node("span", detailLabels.currentSession, "badge badge-light-warning mt-2 align-self-start"));
        }

        row.append(label, badge, content);
        return row;
      };
      const syncEmpty = () => {
        const hasItems = list.querySelector("[data-activity-id]");
        empty.classList.toggle("d-none", Boolean(hasItems));
      };
      const prepend = item => {
        if (disposed || !item?.id || seen.has(item.id)) return;
        seen.add(item.id);
        list.prepend(createItem(item));
        syncEmpty();
      };
      pager = App.ui.remoteTable({
        target: list,
        mode: "cursor",
        limit: 25,
        isActive: () => !disposed && root.isConnected,
        fetchPage: ({ cursor, limit, signal }) => {
          const url = "/api/auth/activity?limit=" + limit + (cursor ? "&before=" + encodeURIComponent(cursor) : "");
          return App.request(url, { signal }).then(res => res.data);
        },
        reset: () => {
          list.replaceChildren();
          seen.clear();
          empty.classList.add("d-none");
        },
        append: items => {
          for (const item of items) {
            if (!item?.id || seen.has(item.id)) continue;
            seen.add(item.id);
            list.append(createItem(item));
          }
          loaded = true;
          root.dataset.activityLoaded = "1";
          syncEmpty();
        },
        onEmpty: syncEmpty,
        onError: error => App.toast(error.message || words.requestFailed, true)
      });
      const onConnect = async () => {
        if (disposed) return;
        reconnects += 1;
        connection.className = "bullet bullet-dot bg-success h-10px w-10px";
        connection.setAttribute("aria-label", words.realtime);
        connection.title = words.realtime;
        if (status) status.textContent = words.realtime;
        if (loaded && reconnects > 1) {
          try {
            await pager.reload();
          } catch (_) {}
        }
      };
      const onDisconnect = () => {
        if (disposed) return;
        connection.className = "bullet bullet-dot bg-danger h-10px w-10px";
        connection.setAttribute("aria-label", words.offline);
        connection.title = words.offline;
        if (status) status.textContent = words.offline;
      };
      const onActivity = item => prepend(item);
      const onPageLoaded = () => {
        if (!root.isConnected) window.__accountActivityCleanup?.();
      };

      socket?.on("connect", onConnect);
      socket?.on("disconnect", onDisconnect);
      socket?.on("account:activity", onActivity);
      window.addEventListener("app:page-loaded", onPageLoaded);
      if (socket?.connected) onConnect();
      else onDisconnect();

      void pager.ready.catch(() => {});

      const cleanup = () => {
        unregisterCleanup();
        if (disposed) return;
        disposed = true;
        pager?.destroy();
        socket?.off("connect", onConnect);
        socket?.off("disconnect", onDisconnect);
        socket?.off("account:activity", onActivity);
        window.removeEventListener("app:page-loaded", onPageLoaded);
        if (window.__accountActivityCleanup === cleanup) window.__accountActivityCleanup = null;
      };
      window.__accountActivityCleanup = cleanup;
      unregisterCleanup = App.onPageCleanup?.(cleanup) || (() => {});
    })();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
