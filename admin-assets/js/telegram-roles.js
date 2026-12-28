"use strict";
(() => {
  const path = "/api/admin/core/telegram/roles";
  const text = key => App.t(["telegram", key].join("."));
  const role = key => text("role_" + (key || "none"));
  const list = keys => keys.map(role).join(" · ");
  function el(tag, content, cls = "") {
    const n = document.createElement(tag);
    n.className = cls;
    n.textContent = content;
    return n;
  }
  const bindings = new WeakSet();
  window.watchTelegramRole = (input, expected) => {
    if (!input || bindings.has(input)) return;
    bindings.add(input);
    const alert = el("div", "", "text-danger fw-semibold mt-2 text-break");
    alert.setAttribute("role", "status");
    input.after(alert);
    let ticket = 0,
      timer;
    const check = () => {
      clearTimeout(timer);
      const value = ++ticket;
      alert.textContent = "";
      const id = /^([1-9]\d{0,15}):/.exec(input.value.trim())?.[1];
      if (!id || !Number.isSafeInteger(Number(id))) return;
      timer = setTimeout(async () => {
        try {
          // Compare a digest of the public bot ID locally. Never send the token as the user types.
          const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([Number(id)])));
          const key = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
          const { data } = await App.request(path);
          if (ticket !== value || !input.isConnected) return;
          const row = data.rows.find(x => x.key === key);
          if (row && (row.conflict || !row.configured.includes(expected)))
            alert.textContent = text("roleDuplicate") + " " + list(row.configured);
        } catch {
          // The server still enforces ownership for operators without a role inventory grant.
        }
      }, 240);
    };
    input.addEventListener("input", check);
    check();
  };
  window.renderTelegramRoles = async (slot, signal, refresh) => {
    const alive = () => slot.isConnected && !signal.aborted;
    const request = async (action, body) =>
      (await App.request(path + (action ? "/" + action : ""), { method: action ? "POST" : "GET", body, signal })).data;
    const { rows, loginEnabled, addon } = await request();
    if (!alive()) return;
    let busy = false;
    const note = (key, tone = "info") => el("div", text(key), "alert alert-light-" + tone + " m-0");
    const action = (key, fn, tone = "light-primary") => {
      const b = el("button", text(key), "btn btn-sm text-wrap btn-" + tone);
      b.type = "button";
      b.dataset.roleAction = key;
      b.onclick = async () => {
        if (busy || !alive()) return;
        busy = true;
        b.disabled = true;
        slot.setAttribute("aria-busy", "true");
        try {
          if ((await App.ensureRecentAuth({ sensitive: true, strict: true, signal })) && alive()) await fn();
        } catch (e) {
          if (alive()) {
            App.toast(e.message || text("unavailable"), true);
            await refresh();
          }
        } finally {
          b.disabled = false;
          busy = false;
          slot.removeAttribute("aria-busy");
        }
      };
      return b;
    };
    const line = () => el("div", "", "d-flex flex-wrap align-items-center gap-2");
    slot.append(note("roleHelp"));
    const status = line();
    status.append(
      el("span", text(loginEnabled ? "roleEnabled" : "roleDisabled"), "badge badge-light-primary text-wrap")
    );
    if (!addon) status.append(el("span", text("roleAddon"), "text-warning"));
    slot.append(status);
    if (!rows.length) slot.append(note("empty"));
    for (const row of rows) {
      const card = el("section", "", "border rounded p-4 d-flex flex-column gap-3 min-w-0 text-break");
      const title = line();
      title.append(el("h3", (row.username ? "@" + row.username + "  " : "") + row.mask, "fs-5 mb-0"));
      if (row.conflict) title.append(el("span", text("roleConflict"), "badge badge-light-danger"));
      if (row.active) title.append(el("span", text("roleActive"), "badge badge-light-success"));
      const info = el("div", text("roleConfigured") + " " + list(row.configured), "fw-semibold");
      card.append(title, info);
      if (row.assigned) card.append(el("small", text("roleAssigned") + " " + role(row.assigned)));
      const buttons = line(),
        result = el("div", "", "d-flex flex-column gap-2");
      result.setAttribute("aria-live", "polite");
      const run = async to => {
        result.replaceChildren(note("loading"));
        const p = await request("preview", { key: row.key, to, backup: to === "restore" ? row.restore : undefined });
        if (!alive()) return;
        result.replaceChildren(
          el(
            "div",
            "@" +
              p.username +
              " · " +
              text("roleWebhook") +
              " " +
              role(p.route) +
              " · " +
              text("roleQueue") +
              " " +
              p.pending,
            "fw-bold"
          )
        );
        if (p.custom || p.route === "foreign") result.append(note("roleForeign", "warning"));
        if (!to) return;
        result.append(el("div", list(p.configured) + " → " + list(p.after), "fs-5 fw-bold"));
        result.append(el("div", text("roleWebhook") + " " + role(p.route) + " → " + role(p.routeAfter)));
        if (p.messageChange) result.append(note("roleLoginChange", "warning"));
        if (p.standaloneChange) result.append(note("roleAddonChange", "warning"));
        if (to === "core" && !p.configured.includes("core")) result.append(note("roleNewCore"));
        if (p.configured.includes("core") && !p.after.includes("core"))
          result.append(note("roleRemoveCore", "warning"));
        if (p.after.length > 1) result.append(note("roleConflict", "warning"));
        result.append(note("roleBackup"));
        result.append(
          action(
            "roleConfirm",
            async () => {
              if (!(await App.confirm(text("roleAsk") + " @" + p.username + " · " + list(p.after))) || !alive()) return;
              const done = await request("apply", { ticket: p.ticket, confirm: true });
              if (!alive()) return;
              result.replaceChildren(note("roleVerified", "success"));
              if (done.command) {
                buttons.replaceChildren();
                info.textContent = text("roleConfigured") + " " + list(p.after);
                title.replaceChildren(el("h3", "@" + p.username, "fs-5 mb-0"));
                const code = el("code", done.command, "user-select-all text-break fs-5");
                result.append(note("verifyHelp"), code);
                const timer = setTimeout(
                  () => {
                    code.remove();
                    if (alive()) refresh();
                  },
                  Math.max(0, Date.parse(done.expires) - Date.now())
                );
                signal.addEventListener(
                  "abort",
                  () => {
                    clearTimeout(timer);
                    code.remove();
                  },
                  { once: true }
                );
              } else {
                App.toast(text("roleVerified"));
                await refresh();
              }
            },
            "danger"
          )
        );
      };
      buttons.append(action("roleInspect", () => run()));
      if (row.recover) {
        card.append(note("roleReview", "warning"));
        buttons.append(
          action(
            "roleRecover",
            async () => {
              if ((await App.confirm(text("roleRecoverAsk"))) && alive()) {
                await request("recover", { ticket: row.recover, confirm: true });
                if (alive()) {
                  App.toast(text("roleVerified"));
                  await refresh();
                }
              }
            },
            "warning"
          )
        );
      } else {
        for (const to of ["login", "core", "addon"]) {
          if (row.configured.length === 1 && row.configured.includes(to)) continue;
          if (to === "addon" && !addon) continue;
          buttons.append(action("roleTo_" + to, () => run(to)));
        }
        if (row.restore) buttons.append(action("roleRestore", () => run("restore"), "light-warning"));
      }
      card.append(buttons, result);
      slot.append(card);
    }
  };
})();
