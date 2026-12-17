"use strict";
(() => {
  const t = key => App.t(["studio_pro", "approval_" + key].join("."));
  async function mount(ctx) {
    const { box, active, request, el, button, allowed, read, clean, reload, publish } = ctx;
    const cmd = (key, fn, style) => {
      const b = button(t(key), fn, style);
      b.dataset.approvalAction = key;
      return b;
    };
    const requireClean = () => {
      if (!clean()) throw new Error(App.t("studio_pro.themes_pending"));
    };
    const inputFor = theme =>
      theme ? { theme: { id: theme.id, version: theme.version }, confirmTheme: theme.id + "." + theme.version } : {};
    const pickers = new Set();
    const destroy = () => {
      for (const picker of pickers) picker.destroy();
      pickers.clear();
    };
    const observer = new MutationObserver(() => {
      if (!active()) {
        observer.disconnect();
        destroy();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const redraw = async () => {
      destroy();
      const [items, library] = await Promise.all([request("/reviews"), request("/themes")]);
      if (!active()) return;
      box.replaceChildren(el("h3", t("title")), el("p", t("help"), "text-muted"));
      const bar = el("div", "", "d-flex flex-wrap gap-3 mb-4");
      const select = el("select", "", "form-select form-select-sm");
      select.setAttribute("aria-label", t("scope"));
      select.add(new Option(t("site"), ""));
      const disabled = new Set(library.items.filter(row => row.archived).map(row => row.id));
      for (const row of library.items)
        if (!disabled.has(row.id)) select.add(new Option(row.name + " · v" + row.version, row.id + "." + row.version));
      const chosen = () => library.items.find(row => row.id + "." + row.version === select.value);
      const scope = () => (chosen() ? "theme:" + chosen().id : "site");
      bar.append(select, cmd("refresh", redraw));
      box.append(bar);
      if (allowed("layout.write")) {
        const reviewer = el("input", "", "form-control form-control-sm");
        reviewer.placeholder = t("reviewer");
        reviewer.setAttribute("aria-label", t("reviewer"));
        reviewer.autocomplete = "off";
        reviewer.dataset.studioReviewer = "1";
        bar.append(
          reviewer,
          cmd("submit", async () => {
            requireClean();
            const name = reviewer.value.trim();
            if (!name) {
              reviewer.focus();
              return;
            }
            const note = await App.prompt(t("note"), "");
            if (note == null || !active()) return;
            await request("/reviews", { reviewer: name, note, revision: read().revision, ...inputFor(chosen()) });
            if (active()) await redraw();
          })
        );
      }
      const can = allowed("layout.publish");
      if (can) {
        const required = () => read().reviewScopes?.includes(scope()) || false;
        const toggle = cmd(
          "require",
          async () => {
            requireClean();
            const enabled = !required();
            if (!(await App.confirm((enabled ? t("require") : t("optional")) + " · " + select.selectedOptions[0].text)))
              return;
            await request("/reviews/policy", { scope: scope(), enabled, revision: read().revision });
            if (active()) await reload();
          },
          "light-warning"
        );
        select.onchange = () => (toggle.textContent = t(required() ? "optional" : "require"));
        select.onchange();
        bar.append(toggle);
      }
      for (const row of items) {
        const panel = el("section", "", "card card-bordered p-4 mb-3"),
          actions = el("div", "", "d-flex flex-wrap gap-2"),
          url = "/reviews/" + row.id;
        panel.dataset.studioReviewId = row.id;
        const label = row.theme
          ? (library.items.find(item => item.id === row.theme.id && item.version === row.theme.version)?.name ||
              row.theme.id) +
            " · v" +
            row.theme.version
          : t("site");
        const stale = row.revision !== read().revision;
        panel.append(
          el("h4", label + " · " + t(row.status) + " · r" + row.revision, "text-break"),
          el(
            "p",
            [row.note, row.reason, row.digest.slice(0, 12), stale ? t("stale") : ""].filter(Boolean).join(" · "),
            "text-muted text-break"
          ),
          actions
        );
        const inspect = async () => {
          const result = await request("/preview", { reviewId: row.id, slot: "all", renderMode: "metronic" });
          if (!active()) return;
          const frame = el("iframe", "", "w-100 border rounded mt-3");
          frame.setAttribute("sandbox", "");
          frame.src = result.url;
          frame.height = "420";
          frame.title = t("preview");
          const info = el("details", "", "mt-3");
          info.append(
            el("summary", t("source")),
            el("pre", JSON.stringify(result.draft, null, 2), "mw-100 overflow-auto")
          );
          panel.querySelector("iframe")?.remove();
          panel.querySelector("details")?.remove();
          panel.append(frame, info);
        };
        actions.append(cmd("preview", inspect));
        const decide = status => async () => {
          const reason = await App.prompt(t("reason") + " · " + t(status) + " · " + row.digest.slice(0, 12), "");
          if (reason == null || !active()) return;
          await request(url + "/decision", { status, reason });
          await redraw();
        };
        if (row.status === "pending" && can && row.assigned && !stale)
          actions.append(cmd("approve", decide("approved")), cmd("changes", decide("changes")));
        if (row.mine && ["pending", "approved"].includes(row.status))
          actions.append(
            cmd("withdraw", async () => {
              if (await App.confirm(t("cancel_ask"))) {
                await request(url + "/withdraw", {});
                await redraw();
              }
            })
          );
        if (row.noticePending && allowed("layout.write"))
          actions.append(
            cmd("retry", async () => {
              await request(url + "/retry", {});
              await redraw();
            })
          );
        const scheduled = row.schedule?.status === "scheduled" && row.status === "approved";
        const notify = el("p", "", "mt-3 text-muted");
        if (row.schedule) {
          const time = new Date(row.schedule.at).toLocaleString(undefined, { timeZone: row.schedule.zone });
          notify.textContent =
            t(row.status === "cancelled" ? "cancelled" : row.schedule.status) +
            " · " +
            time +
            " · " +
            row.schedule.zone;
          panel.append(notify);
        }
        if (scheduled && can)
          actions.append(
            cmd(
              "cancel_schedule",
              async () => {
                if (!(await App.confirm(t("cancel_schedule_ask")))) return;
                await request("/schedules/" + row.id + "/cancel", { version: row.schedule.version });
                await redraw();
              },
              "light-warning"
            )
          );
        if (row.status === "approved" && can && !stale) {
          const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
          const zone = localZone === "Asia/Saigon" ? "Asia/Ho_Chi_Minh" : localZone;
          const slot = el("div", "", "d-flex gap-2 flex-wrap mt-3");
          const input = el("input", "", "form-control form-control-sm");
          input.type = "datetime-local";
          input.setAttribute("aria-label", t("time") + " · " + zone);
          input.dataset.scheduleTime = "1";
          input.setAttribute("data-ui-native", "1");
          slot.append(
            el("label", t("time") + " · " + zone, "text-muted"),
            input,
            cmd(scheduled ? "reschedule" : "schedule", async () => {
              requireClean();
              const date = new Date(input.value);
              if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) throw new Error(t("future"));
              if (
                !(await App.confirm(
                  t("schedule_ask") + " " + date.toLocaleString() + " · " + zone + " · " + row.digest.slice(0, 12)
                )) ||
                !active()
              )
                return;
              await request("/schedules/" + row.id, {
                version: row.schedule?.version || 0,
                at: date.toISOString(),
                zone
              });
              await redraw();
            })
          );
          panel.append(slot);
          if (window.flatpickr) {
            input.type = "text";
            pickers.add(
              window.flatpickr(input, {
                enableTime: true,
                time_24hr: true,
                minDate: "today",
                dateFormat: "Y-m-d\\TH:i",
                disableMobile: true,
                allowInput: true,
                appendTo: slot
              })
            );
          }
        }
        if (row.status === "approved" && can && !stale && !scheduled) {
          actions.append(
            cmd(
              "publish",
              async () => {
                requireClean();
                if (!(await App.confirm(t("publish_ask") + " " + label + " · " + row.digest.slice(0, 12))) || !active())
                  return;
                await publish({ revision: row.revision, reviewId: row.id, note: row.note, ...inputFor(row.theme) });
              },
              "primary"
            )
          );
        }
        box.append(panel);
      }
    };
    await redraw();
  }
  window.StudioReviews = { mount };
})();
