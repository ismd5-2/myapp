"use strict";
(() => {
  window.AdminModuleRegistry.define("android", ctx => {
    const t = key => App.t(`android_agent.${key}`);
    const base = "/api/admin/android-devices";
    let disposed = false,
      generation = 0,
      selected = null,
      snapshot = null,
      frame = null;
    let infinite = null,
      historyInfinite = null,
      heartbeat = null,
      image = null,
      elements = null,
      progress = null;
    let diagnosticsOutput = null,
      diagnosticsStatus = null,
      ocrOutput = null,
      ocrStatus = null;
    let listHost = null,
      details = null,
      pointer = null,
      sending = false,
      uncertain = null;
    let overlay = null,
      refreshTimer = null,
      refreshDue = false,
      inFlight = null;
    const issued = new Map();
    let recorder = null;
    let connectionEpoch = 0;
    let waitingForFrame = false;
    let quality = null;
    const recordOperations = {
      tap: "ui.tap",
      swipe: "ui.swipe",
      back: "navigation.back",
      home: "navigation.home",
      recent: "navigation.recent"
    };
    function makeRecorder(host, device, version) {
      const card = ctx.node("section", "", "card card-body mb-5");
      const toolbar = ctx.node("div", "", "d-flex flex-wrap gap-2 mb-3");
      const rows = ctx.node("ol", "", "ps-5 mb-3");
      rows.style.maxHeight = "250px";
      rows.style.overflowY = "auto";
      const status = ctx.node("h4", "", "mb-2");
      card.append(status, ctx.node("p", t("record_note"), "text-muted fs-7"), toolbar, rows);
      host.append(card);
      const live = () => active() && selected === device && version === generation;
      let token = null,
        paused = false,
        last = 0,
        saving = false,
        needsPause = false,
        draft = [],
        totalWait = 0;
      const title = step =>
        step.type === "sleep"
          ? t("record_delay") + " · " + step.ms
          : t(Object.keys(recordOperations).find(key => recordOperations[key] === step.operation)) +
            " " +
            Object.values(step.args).join(", ");
      function finish() {
        token = null;
        needsPause = false;
        last = 0;
        paused = false;
        draw();
      }
      function clear() {
        draft = [];
        totalWait = 0;
        finish();
      }
      async function save() {
        if (saving || token || !draft.length || !live()) return;
        saving = true;
        draw();
        try {
          const name = (await App.prompt(t("record_title"), t("record_draft")))?.trim();
          if (!name || !live() || !(await App.ensureRecentAuth()) || !live()) return;
          const workflow = {
            formatVersion: 1,
            id: "rec_" + crypto.randomUUID(),
            title: name,
            scopes: ["ui.control"],
            steps: draft
          };
          await ctx.request("/api/admin/android-automation/import", { method: "POST", body: { workflow } });
          if (live()) {
            clear();
            App.toast(t("record_saved"));
          }
        } finally {
          saving = false;
          if (live()) draw();
        }
      }
      function draw() {
        if (!live()) return;
        status.textContent =
          t(token ? (paused ? "record_paused" : "record_running") : draft.length ? "record_review" : "record_begin") +
          " · " +
          draft.length +
          "/60 " +
          t("record_count");
        toolbar.replaceChildren();
        rows.replaceChildren();
        const add = (key, handler, primary = false) => {
          const control = button(t(key), handler, primary ? "btn btn-sm btn-primary" : "btn btn-sm btn-light");
          control.dataset.agentCommand = key;
          if (saving || (key === "record_resume" && draft.length >= 60)) control.dataset.recordLocked = "";
          control.disabled = !!(control.hasAttribute("data-record-locked") || inFlight || sending || uncertain);
          toolbar.append(control);
        };
        if (token) {
          const key = paused ? "record_resume" : "record_pause";
          add(key, () => command(key));
          add("record_stop", () => command("record_stop"), true);
        } else if (draft.length) add("record_save", save, true);
        else add("record_begin", () => command("record_begin"), true);
        if (token || draft.length)
          add("record_cancel", async () => {
            if (!(await App.confirm(t("record_discard"))) || !live() || saving) return;
            if (token) await command("record_cancel");
            else clear();
          });
        draft.forEach((step, i) => {
          const row = ctx.node("li", title(step), "mb-2");
          if (!token && !saving)
            row.append(
              button(
                t("record_remove"),
                () => {
                  if (saving) return;
                  if (step.type === "sleep") totalWait -= step.ms;
                  draft.splice(i, 1);
                  draw();
                },
                "btn btn-sm btn-light-danger ms-3"
              )
            );
          rows.append(row);
        });
      }
      draw();
      return {
        get id() {
          return token;
        },
        finish,
        syncPause() {
          if (!needsPause || !token || !live() || sending || inFlight || uncertain) return;
          needsPause = false;
          command("record_pause");
        },
        prepare(body) {
          if (body.name === "record_begin") {
            body.recordId = crypto.randomUUID();
            body.viewerId = App.socket?.id;
          } else if (token) body.recordId = token;
          const info = { name: body.name, token: body.recordId };
          if (!token || paused || body.name.startsWith("record_")) return info;
          const op = recordOperations[body.name];
          if (op) {
            info.step = { type: "command", operation: op, args: { ...body.args } };
            info.at = performance.now();
          } else if (["tap_element", "text", "app_launch"].includes(body.name)) info.excluded = true;
          return info;
        },
        result(entry, state) {
          if (!live() || !entry.token || entry.handled) return;
          entry.handled = true;
          if (state !== "succeeded") {
            if (state === "unknown" && token) {
              paused = true;
              last = 0;
              draw();
            }
            return;
          }
          if (entry.name === "record_begin") {
            token = entry.token;
            paused = false;
            last = 0;
            draw();
            return;
          }
          if (token !== entry.token) return;
          if (entry.name === "record_stop") return finish();
          if (entry.name === "record_cancel") return clear();
          if (entry.name === "record_pause" || entry.name === "record_resume") {
            paused = entry.name === "record_pause";
            last = 0;
          } else if (entry.excluded) ctx.note(t("record_excluded"), true);
          else if (entry.step && !paused) {
            const delay = last ? Math.round(entry.at - last) : 0;
            const wait = delay >= 900 ? delay : 0;
            if (draft.length + (wait ? 2 : 1) > 60 || wait > 10000 || totalWait + wait > 30000) {
              paused = true;
              last = 0;
              needsPause = true;
              ctx.note(t("record_limit"), true);
            } else {
              if (wait) {
                draft.push({ type: "sleep", ms: wait });
                totalWait += wait;
              }
              draft.push(entry.step);
              last = performance.now();
              if (draft.length === 60) {
                paused = true;
                needsPause = true;
                ctx.note(t("record_limit"), true);
              }
            }
          }
          draw();
        }
      };
    }
    let networkInfinite = null,
      networkBody = null,
      networkStatus = null,
      networkQuery = "",
      networkTransport = "";
    let networkUpdates = null;
    let notificationUpdates = null;
    let notificationInfinite = null,
      notificationBody = null,
      notificationQuery = "";
    let notificationReload = null,
      networkReload = null,
      historyHost = null,
      leaseUntil = 0,
      leasePromise = null,
      lastRelease = null,
      managing = false;
    async function ensureLease(id) {
      if (lastRelease?.id === id) await lastRelease.promise;
      if (Date.now() < leaseUntil && selected === id) return;
      if (!leasePromise)
        leasePromise = post("/" + id + "/claim")
          .then(() => {
            if (selected === id) leaseUntil = Date.now() + 45000;
          })
          .finally(() => {
            leasePromise = null;
          });
      await leasePromise;
    }
    function updateBusy() {
      ctx.panel
        .querySelectorAll("[data-agent-command]")
        .forEach(
          b =>
            (b.disabled = !!(
              b.hasAttribute("data-record-locked") ||
              sending ||
              inFlight ||
              uncertain ||
              (waitingForFrame &&
                !["inspect", "capture", "record_save", "record_cancel"].includes(b.dataset.agentCommand))
            ))
        );
    }
    async function removeDevice(id) {
      if (!(await App.confirm(t("confirm_delete"))) || !(await App.ensureRecentAuth())) return;
      managing = true;
      try {
        await request("/" + id + "/permanent", { method: "DELETE" });
        ctx.note(t("delete_done"));
        await android();
      } finally {
        managing = false;
      }
    }
    function clearView(kind) {
      if ((kind === "commands" || kind === "all") && historyHost) loadHistory(historyHost, selected, generation);
      if (kind === "network" || kind === "all") networkReload?.();
      if (kind === "notifications" || kind === "all") notificationReload?.();
    }
    async function clearLogs(id, kind) {
      if (!(await App.confirm(t("confirm_clear_" + kind))) || !(await App.ensureRecentAuth())) return;
      managing = true;
      try {
        await request("/" + id + "/logs/" + kind, { method: "DELETE" });
        if (selected === id) clearView(kind);
        ctx.note(t("clear_done"));
      } finally {
        managing = false;
      }
    }
    const request = (path, options) => ctx.request(base + path, options);
    const post = (path, body = {}) => request(path, { method: "POST", body });
    const fail = error => ctx.note(error.message || t("unavailable"), true);
    const button = (label, fn, cls) => ctx.button(label, () => Promise.resolve().then(fn).catch(fail), cls);
    const active = () => !disposed && ctx.isActive("android");
    function cancelRefresh() {
      clearTimeout(refreshTimer);
      refreshTimer = null;
      refreshDue = false;
    }
    function flushRefresh() {
      if (!refreshDue || sending || inFlight || uncertain || !active() || !selected) return;
      refreshDue = false;
      command("inspect");
    }
    function receiveResult(data) {
      const entry = issued.get(data.requestId);
      if (!entry || entry.state === data.state || ["succeeded", "failed"].includes(entry.state)) return;
      if (entry.state === "unknown" && !["succeeded", "failed"].includes(data.state)) return;
      entry.state = data.state;
      progress.textContent = t(data.state);
      if (["succeeded", "failed", "unknown"].includes(data.state)) {
        if (inFlight === data.requestId) inFlight = null;
        if (uncertain?.body.requestId === data.requestId) uncertain = null;
        recorder?.result(entry, data.state);
        ctx.note(
          t(entry.name) + ": " + t(data.state) + (data.errorCode ? " — " + t("reason_" + data.errorCode) : ""),
          data.state !== "succeeded"
        );
        updateBusy();
        recorder?.syncPause();
        flushRefresh();
      }
    }
    let mikaCleanup = null,
      mikaEnabled = false,
      mikaLinks = [];
    async function showMika(item) {
      stopView();
      if (lastRelease?.id === item.id) await lastRelease.promise;
      const generationId = ++generation,
        path = "/mika/" + item.id,
        abort = new AbortController();
      let refresh,
        table,
        working = false,
        revision,
        watching,
        latest = 0;
      const live = () => active() && generationId === generation && !abort.signal.aborted;
      const node = ctx.node;
      const row = () => node("div", "", "d-flex flex-wrap gap-3 align-items-center");
      const text = (s, cls = "") => node("div", s, cls + " text-break");
      const status = r => t("mika_" + (r.phase === "done" ? r.status : r.phase || r.status));
      const when = x => (x ? App.formatDateTime(x) : t("mikaNone"));
      const call = (suffix, options = {}) => request(path + suffix, { signal: abort.signal, ...options });
      const heading = row(),
        meta = node("div", "", "d-flex flex-column gap-3"),
        out = node("div", "", "d-flex flex-column gap-3"),
        history = node("div", "", "mt-4");
      const section = node("section", "", "border rounded p-5 d-flex flex-column gap-4 my-5");
      section.dataset.mikaDevice = item.id;
      heading.append(
        node("h3", "Mika · " + item.name, "mb-0"),
        text(item.id, "font-monospace text-muted"),
        button(
          t("mikaBack"),
          () => {
            stopView();
            details.replaceChildren();
          },
          "btn btn-sm btn-light ms-auto"
        )
      );
      section.append(heading, text(t("mikaGuide"), "text-muted"), meta, out, history);
      details.replaceChildren(section);
      mikaCleanup = () => {
        abort.abort();
        clearInterval(refresh);
        table?.destroy();
        mikaCleanup = null;
      };
      const act = (label, fn, cls = "btn btn-sm btn-light-primary") =>
        button(
          label,
          async () => {
            if (!live() || working) return;
            working = true;
            section.setAttribute("aria-busy", "true");
            try {
              await fn();
            } finally {
              working = false;
              section.removeAttribute("aria-busy");
            }
          },
          cls
        );
      const write = async (suffix, body) => {
        if (!(await App.ensureRecentAuth({ sensitive: true, signal: abort.signal })) || !live()) return null;
        return call(suffix, { method: "POST", body });
      };
      const field = (type, placeholder) => {
        const n = node("input", "", "form-control form-control-sm");
        n.type = type;
        n.autocomplete = "off";
        n.placeholder = placeholder;
        n.setAttribute("aria-label", placeholder);
        return n;
      };
      const historyList = () => {
        table?.destroy();
        const host = node("table", "", "table table-row-dashed align-middle"),
          body = node("tbody"),
          wrap = node("div", "", "table-responsive");
        host.append(tableHead(t("network_time"), t("mikaState"), t("mikaAction")), body);
        wrap.append(host);
        history.replaceChildren(node("h4", t("mikaHistory")), wrap);
        table = App.ui.dataTable({
          tableId: "admin.mika-runs",
          target: body,
          mode: "cursor",
          search: true,
          isActive: live,
          fetchPage: c => deviceTablePage(path + "/runs", c),
          append: (items, { target }) => {
            for (const r of items) {
              const tr = node("tr");
              ctx.cell(tr, when(r.created));
              ctx.cell(tr, status(r) + " · " + r.source);
              ctx.cell(
                tr,
                act(t("mikaView"), () => inspect(r.id))
              );
              target.append(tr);
            }
          },
          onError: e => {
            if (live()) fail(e);
          }
        });
      };
      const run = async (input = {}, images = []) => {
        if (!(await App.confirm(t("mikaConsent")))) return;
        const requestId = crypto.randomUUID();
        const data = { requestId, revision, ...input };
        if (images.length) {
          if (images.length > 3 || images.reduce((a, f) => a + f.size, 0) > 10485760) return App.alert(t("mikaFiles"));
          data.images = await Promise.all(
            images.map(
              f =>
                new Promise((resolve, reject) => {
                  const fr = new FileReader();
                  fr.onerror = reject;
                  fr.onload = () => resolve(String(fr.result).split(",")[1]);
                  fr.readAsDataURL(f);
                })
            )
          );
        }
        try {
          const result = await write("/run", data);
          if (!result || !live()) return;
          await load();
          await inspect(result.id);
        } catch (e) {
          if (live()) {
            historyList();
            out.replaceChildren(text(t("mikaCheckAgain"), "text-warning"));
          }
          throw e;
        }
      };
      function batchSummary(data, target) {
        if (!live()) return;
        target.replaceChildren(
          text(t("mikaBatch") + " · " + data.done + "/" + data.total + " · " + status(data), "fw-bold"),
          ...data.items.map(x =>
            text(x.device + " · " + status(x) + (x.stop && !x.closed ? " · " + t("mikaStop") : ""))
          )
        );
        if (data.unconfirmed) target.append(text(t("mikaCheckAgain"), "text-warning"));
        const suffix = "/batch/" + data.batch;
        if (data.done < data.total) {
          target.append(act(t("mikaRefresh"), async () => batchSummary(await call(suffix), target)));
          if (ctx.hasGrant("mika.cancel"))
            target.append(
              act(t("mikaStopBatch"), async () => {
                if (await App.confirm(t("mikaStopBatch"))) {
                  const result = await write(suffix + "/cancel", {});
                  if (result) batchSummary(result, target);
                }
              })
            );
        }
      }
      async function inspect(id) {
        const seq = ++latest,
          r = await call("/runs/" + id);
        if (!live() || seq !== latest) return;
        const actions = row();
        watching = r.closed ? null : id;
        out.replaceChildren(
          text(status(r) + (r.step != null ? " · " + t("mikaStep") + " " + r.step : ""), "fw-bold"),
          text(r.source + " · " + r.id + " · " + when(r.observed), "text-muted")
        );
        if (r.stop && !r.closed) out.append(text(t("mikaStop"), "text-warning"));
        if (r.reason) out.append(text(t("mika_" + r.reason), "text-warning"));
        if (r.question || r.answer) out.append(text(r.question || r.answer, "bg-light p-3 rounded"));
        const op = async (name, body = {}) => {
          const result = await write("/runs/" + id + "/" + name, { version: r.version, ...body });
          if (!live() || !result) return;
          await load();
          if (name !== "archive") await inspect(id);
          else out.replaceChildren();
        };
        if (!r.closed) {
          actions.append(act(t("mikaRead"), () => op("read")));
          if (r.channel === "task" && !r.stop && ctx.hasGrant("mika.cancel"))
            actions.append(
              act(
                t("mikaCancel"),
                async () => {
                  if (await App.confirm(t("mikaCancel"))) await op("cancel");
                },
                "btn btn-sm btn-light-danger"
              )
            );
          if (
            r.source === "admin" &&
            meta.dataset.free === "1" &&
            r.channel === "task" &&
            !r.stop &&
            ctx.hasGrant("mika.run") &&
            ["running", "waiting_for_answer"].includes(r.phase)
          ) {
            const answer = r.phase === "waiting_for_answer";
            actions.append(
              act(t(answer ? "mikaAnswer" : "mikaSteer"), async () => {
                const v = await App.prompt(t("mikaText"), "");
                if (v) await op(answer ? "answer" : "steer", { text: v });
              })
            );
          }
          if ((item.revoked || ["unknown", "waiting"].includes(r.status)) && meta.dataset.admin === "1")
            actions.append(
              act(t("mikaRelease"), async () => {
                if (await App.confirm(t("mikaWarn"))) await op("release", { confirmed: true });
              })
            );
        } else {
          if (r.source === "admin" && r.channel === "task" && ctx.hasGrant("mika.run"))
            actions.append(act(t("mikaRetry"), () => run({ parent: id })));
          if (ctx.hasGrant("mika.run")) actions.append(act(t("mikaArchive"), () => op("archive")));
          for (let index = 0; index < r.files; index++)
            actions.append(
              act(t("mikaAttachment") + " " + (index + 1), async () => {
                const result = await write("/runs/" + id + "/file", { index });
                if (!result || !live()) return;
                const link = node("a");
                link.href = "data:image/jpeg;base64," + result.image;
                link.download = "mika-" + index + ".jpg";
                link.click();
              })
            );
        }
        out.append(actions);
        if (r.batch) {
          const dest = row();
          out.append(dest);
          batchSummary(await call("/batch/" + r.batch), dest);
        }
      }
      async function load() {
        const d = await call("");
        if (!live()) return;
        const c = d.connection,
          can = k => d.grants.includes(k);
        meta.dataset.free = d.admin && d.flags.enabled && d.flags.conversation ? "1" : "0";
        meta.dataset.admin = d.admin ? "1" : "0";
        revision = c?.revision;
        const line = row();
        meta.replaceChildren(line);
        line.append(
          text("Agent · " + t(d.agent ? "online" : "offline"), "badge badge-light"),
          act(t("mikaRefresh"), load)
        );
        if (c) {
          line.append(
            text("Mika " + c.version + " · " + t("mikaLast") + " " + when(c.checked)),
            text("MCP · " + (c.mcp ? "✓" : "—")),
            text(t("mikaTrial") + " " + when(c.verifiedAt))
          );
          if (c.busy) line.append(text(t("mikaRunning"), "badge badge-light-warning"));
        }
        if (!d.flags.enabled || item.revoked) {
          line.append(text(t("mikaEmergency"), "text-warning"));
          if (can("pair") && c && !c.busy)
            line.append(
              act(t("mikaForget"), async () => {
                if ((await App.confirm(t("mikaRevoke"))) && (await write("/unlink", { revision }))) await load();
              })
            );
        } else if (can("pair") && !c?.busy) {
          const form = node("details", "", "border rounded p-4");
          form.open = !c;
          form.append(node("summary", t(c ? "mikaReplace" : "mikaConnect"), "cursor-pointer fw-semibold"));
          const token = field("password", t("mikaToken")),
            expected = field("text", t("mikaVersion"));
          expected.value = c?.expected || "";
          form.append(
            token,
            expected,
            act(t("mikaConnect"), async () => {
              const key = token.value.trim();
              token.value = "";
              if (await write("/pair", { token: key, expected: expected.value.trim(), previous: revision || null }))
                await load();
            })
          );
          meta.append(form);
          if (c) {
            const controls = row();
            controls.append(
              act(t(c.confirmed ? "mikaCheck" : "mikaVerify"), async () => {
                if (!c.confirmed && !(await App.confirm(t("mikaConfirm")))) return;
                if (await write(c.confirmed ? "/probe" : "/confirm", { revision })) await load();
              }),
              act(
                t("mikaForget"),
                async () => {
                  if ((await App.confirm(t("mikaRevoke"))) && (await write("/unlink", { revision }))) await load();
                },
                "btn btn-sm btn-light-danger"
              )
            );
            meta.append(controls);
          }
        }
        if (!item.revoked && c?.confirmed && can("run") && d.flags.enabled && !c.busy) {
          const actions = row(),
            images = field("file", t("mikaFiles"));
          images.accept = "image/png,image/jpeg";
          images.multiple = true;
          if (can("files") && d.flags.files && c.actions.includes("task_files"))
            meta.append(text(t("mikaFiles")), images);
          actions.append(act(t("mikaRun"), () => run({}, Array.from(images.files || [])), "btn btn-sm btn-primary"));
          if (d.flags.conversation && d.admin && c.mcp)
            actions.append(
              act(t("mikaChat"), async () => {
                const s = await App.prompt(t("mikaText"), "");
                if (s) await run({ text: s });
              })
            );
          meta.append(actions);
          if (d.flags.multiDevice && c.verifiedAt) {
            const peers = (await request("/mika/", { signal: abort.signal })).items.filter(
              x => x.id !== item.id && x.verified
            );
            if (!live()) return;
            if (peers.length) {
              const peer = node("select", "", "form-select form-select-sm");
              peer.setAttribute("aria-label", t("mikaPeer"));
              for (const x of peers) peer.add(new Option(x.id, x.id));
              actions.append(
                peer,
                act(t("mikaBatch"), async () => {
                  if (!(await App.confirm(t("mikaConsent") + " " + peer.value))) return;
                  const result = await write("/batch", {
                    requestId: crypto.randomUUID(),
                    targets: [
                      { device: item.id, revision },
                      { device: peer.value, revision: peers.find(x => x.id === peer.value).revision }
                    ]
                  });
                  if (result && live()) {
                    watching = null;
                    batchSummary(result, out);
                    await load();
                  }
                })
              );
            }
          }
        }
        if (
          can("schedule") &&
          c?.confirmed &&
          ((d.flags.enabled && d.flags.schedules && c.verifiedAt) || d.schedule?.enabled)
        ) {
          const controls = row(),
            hour = field("number", t("mikaSchedule"));
          hour.min = "0";
          hour.max = "23";
          hour.value = String(d.schedule?.hour ?? 8);
          const on = !!d.schedule?.enabled;
          hour.disabled = on;
          controls.append(
            text(t("mikaSchedule")),
            hour,
            act(t(on ? "mikaPause" : "mikaSave"), async () => {
              if (!on && !(await App.confirm(t("mikaConsent")))) return;
              if (await write("/schedule", { revision, hour: Number(hour.value), enabled: !on })) await load();
            })
          );
          if (on) controls.append(text(t("mikaNext") + " " + when(d.schedule.next)));
          meta.append(controls);
        }
        for (const x of d.proposals) {
          const controls = row();
          controls.append(
            text(t("mikaClient") + " " + x.client + " · " + t("mikaRun") + " · " + t("mikaUntil") + " " + when(x.until))
          );
          for (const approve of [true, false])
            controls.append(
              act(t(approve ? "mikaApprove" : "mikaReject"), async () => {
                if (approve && !(await App.confirm(t("mikaConsent")))) return;
                const result = await write("/proposals/" + x.id, { approve });
                if (!result) return;
                await load();
                if (result.run) await inspect(result.run.id);
              })
            );
          meta.append(controls);
        }
        if (d.counts.length) {
          meta.append(
            text(
              t("mikaDaily") +
                " · " +
                d.counts
                  .map(
                    x =>
                      t("mika_" + x._id) +
                      " " +
                      x.count +
                      (x.avgMs != null ? " (" + t("mikaAvg") + " " + Math.round(x.avgMs / 1000) + " s)" : "")
                  )
                  .join(" · "),
              "text-muted"
            )
          );
          meta.append(
            text(
              t("mikaWait") +
                " " +
                Math.round(d.counts.reduce((n, x) => n + x.waitingMs, 0) / 1000) +
                " s · " +
                t("mikaPrompted") +
                " " +
                d.counts.reduce((n, x) => n + x.interventions, 0) +
                " · " +
                t("mikaNoCost"),
              "text-muted"
            )
          );
        }
        historyList();
      }
      await load();
      if (live())
        refresh = setInterval(async () => {
          if (!working && live() && watching && !document.hidden) {
            const id = watching;
            try {
              await inspect(id);
              if (live() && !watching) await load();
            } catch (e) {
              if (live()) {
                watching = null;
                fail(e);
              }
            }
          }
        }, 6500);
    }
    function stopView() {
      mikaCleanup?.();
      leaseUntil = 0;
      leasePromise = null;
      historyHost = null;
      diagnosticsOutput = null;
      diagnosticsStatus = null;
      networkReload = null;
      notificationInfinite?.destroy();
      notificationInfinite = null;
      notificationBody = null;
      notificationReload = null;
      notificationUpdates?.destroy();
      notificationUpdates = null;
      networkInfinite?.destroy();
      networkInfinite = null;
      networkBody = null;
      networkStatus = null;
      networkUpdates?.destroy();
      networkUpdates = null;
      cancelRefresh();
      connectionEpoch++;
      sending = false;
      uncertain = null;
      recorder = null;
      quality = null;
      waitingForFrame = false;
      issued.clear();
      inFlight = null;
      overlay = null;
      pointer = null;
      clearInterval(heartbeat);
      heartbeat = null;
      App.socket?.emit("android:watch", null);
      if (selected && ctx.hasGrant("android.write"))
        lastRelease = { id: selected, promise: post("/" + selected + "/release").catch(() => {}) };
      selected = null;
      image = null;
      elements = null;
      ocrOutput = null;
      ocrStatus = null;
      snapshot = null;
      frame = null;
      historyInfinite?.destroy();
      historyInfinite = null;
    }
    async function command(name, args = {}) {
      if (!selected) return;
      if (waitingForFrame && !["capture", "inspect", "record_stop", "record_cancel"].includes(name)) {
        ctx.note(t("record_reconnect"), true);
        return;
      }
      if (sending || uncertain || inFlight) {
        ctx.note(t("locked"), true);
        return;
      }
      const id = selected,
        version = generation,
        epoch = connectionEpoch;
      const live = () => active() && selected === id && generation === version && connectionEpoch === epoch;
      sending = true;
      updateBusy();
      try {
        if (!(await App.ensureRecentAuth())) return;
        if (!live()) return;
        await ensureLease(id);
        if (!live()) return;
        const body = { requestId: crypto.randomUUID(), name, args };
        if (name === "inspect") cancelRefresh();
        issued.set(body.requestId, { ...(recorder?.prepare(body) || { name }), state: "prepared" });
        if (issued.size > 256) issued.delete(issued.keys().next().value);
        inFlight = body.requestId;
        if (["tap", "tap_element"].includes(name)) {
          cancelRefresh();
          refreshTimer = setTimeout(() => {
            refreshTimer = null;
            if (!active() || selected !== id || generation !== version) return;
            refreshDue = true;
            flushRefresh();
          }, 5000);
        }
        // Preserve the exact request for an explicit retry if HTTP response is lost.
        uncertain = { id, body };
        const result = await post("/" + id + "/commands", body);
        if (!live()) return;
        uncertain = null;
        receiveResult(result);
      } catch (error) {
        if (!live()) return;
        if (Number(error.status || error.statusCode) >= 400 && Number(error.status || error.statusCode) < 500) {
          uncertain = null;
          inFlight = null;
          leaseUntil = 0;
          cancelRefresh();
        }
        fail(error);
        if (uncertain) {
          const retry = await App.confirm(t("retry_same"));
          if (retry && live() && uncertain?.id === id) {
            try {
              const result = await post("/" + uncertain.id + "/commands", uncertain.body);
              if (!live()) return;
              uncertain = null;
              receiveResult(result);
            } catch (e) {
              fail(e);
            }
          }
        }
      } finally {
        if (live()) {
          sending = false;
          updateBusy();
          recorder?.syncPause();
          flushRefresh();
        }
      }
    }
    const visibleElements = () =>
      (snapshot?.elements || []).filter(e => e.bounds[2] > e.bounds[0] && e.bounds[3] > e.bounds[1]);
    function highlight(id) {
      overlay?.querySelectorAll("rect").forEach(rect => {
        const selected = rect.dataset.elementId === id;
        rect.setAttribute("stroke", selected ? "#f1416c" : "#009ef7");
        rect.setAttribute("stroke-width", selected ? "3" : "1");
        rect.setAttribute("fill-opacity", selected ? "0.2" : "0.03");
      });
    }
    function renderOverlay() {
      if (!overlay) return;
      overlay.replaceChildren();
      if (!frame || !snapshot?.snapshotId) return;
      overlay.setAttribute("viewBox", `0 0 ${frame.screenWidth} ${frame.screenHeight}`);
      const svgNode = (tag, attrs) => {
        const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
        for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
        return node;
      };
      const fontSize =
        (13 * frame.screenWidth) / Math.max(1, image.clientWidth || image.naturalWidth || frame.width || 180);
      visibleElements().forEach((e, index) => {
        const [x, y, right, bottom] = e.bounds;
        const rect = svgNode("rect", {
          x,
          y,
          width: right - x,
          height: bottom - y,
          stroke: "#009ef7",
          "stroke-width": 1,
          "vector-effect": "non-scaling-stroke",
          fill: "#009ef7",
          "fill-opacity": 0.03
        });
        rect.dataset.elementId = e.id;
        const label = svgNode("text", {
          x: x + 3,
          y: Math.min(frame.screenHeight, y + fontSize),
          fill: "#ffffff",
          stroke: "#181c32",
          "stroke-width": 3,
          "paint-order": "stroke",
          "font-size": fontSize,
          "font-weight": 700
        });
        label.textContent = String(index + 1);
        overlay.append(rect, label);
      });
    }
    function renderElements() {
      if (!elements) return;
      elements.replaceChildren();
      // Bounded UI snapshot rendered in pages; no fetch-all device or history table.
      const rows = visibleElements();
      const snapshotId = snapshot?.snapshotId;
      renderOverlay();
      let shown = 0;
      const more = button(t("more_elements"), () => append());
      const append = () => {
        const fragment = document.createDocumentFragment();
        for (const [offset, e] of rows.slice(shown, shown + 50).entries()) {
          const row = ctx.node("div", "", "d-flex align-items-center gap-2 border-bottom py-2");
          row.append(ctx.node("span", String(shown + offset + 1), "badge badge-light-primary"));
          row.addEventListener("pointerenter", () => highlight(e.id));
          row.addEventListener("pointerleave", () => highlight(null));
          row.addEventListener("focusin", () => highlight(e.id));
          row.addEventListener("focusout", () => highlight(null));
          row.append(
            ctx.node("span", e.text || e.contentDescription || e.resourceId || e.class, "text-break flex-grow-1")
          );
          if (ctx.hasGrant("android.write") && e.enabled)
            row.append(button(t("click"), () => command("tap_element", { snapshotId, elementId: e.id })));
          fragment.append(row);
        }
        shown += 50;
        elements.insertBefore(fragment, more);
        more.classList.toggle("d-none", shown >= rows.length);
      };
      elements.append(more);
      append();
    }
    function tableHead(...labels) {
      const head = ctx.node("thead");
      const row = ctx.node("tr");
      for (const label of labels) {
        const cell = ctx.node("th", label);
        cell.scope = "col";
        row.append(cell);
      }
      head.append(row);
      return head;
    }
    async function deviceTablePage(path, { page, cursor, limit, query, signal, numbered }) {
      const params = new URLSearchParams({
        limit,
        ...query,
        ...(numbered ? { page } : cursor ? { cursor } : {})
      });
      const result = await request(path + "?" + params, { signal });
      return numbered ? result : { items: result.items || [], nextCursor: result.cursor };
    }
    function loadHistory(host, id, version) {
      historyInfinite?.destroy();
      const body = ctx.node("tbody"),
        table = ctx.node("table", "", "table table-row-dashed fs-7");
      body.dataset.ui3AndroidHistory = "1";
      table.append(tableHead(t("network_time"), App.t("login_security.actions"), App.t("login_security.state")), body);
      const wrap = ctx.node("div", "", "table-responsive");
      wrap.append(table);
      host.replaceChildren(wrap);
      historyInfinite = App.ui.dataTable({
        tableId: "admin.android-command-history",
        target: body,
        mode: "cursor",
        search: true,
        searchLabel: t("history_search"),
        isActive: () => active() && selected === id && generation === version,
        fetchPage: context => deviceTablePage("/" + id + "/history", context),
        append: (items, { target }) => {
          for (const item of items) {
            const tr = ctx.node("tr");
            ctx.cell(tr, App.formatDateTime(item.createdAt));
            ctx.cell(tr, t(item.action));
            ctx.cell(tr, t(item.state));
            target.append(tr);
          }
        },
        onError: fail
      });
      historyInfinite.ready.catch(fail);
    }
    function networkMatches(flow) {
      return (
        (!networkTransport || flow.transport === networkTransport) &&
        (!networkQuery ||
          [flow.hostname, flow.ip, flow.packageName, ...(flow.packageNames || [])].some(s =>
            String(s).toLowerCase().includes(networkQuery.toLowerCase())
          ))
      );
    }
    function watchHistory(pager, viewport, isActive) {
      let timer;
      const update = async () => {
        clearTimeout(timer);
        timer = null;
        if (!isActive()) return;
        refresh.hidden = true;
        await pager.refresh();
      };
      const refresh = button(t("history_refresh_new"), update);
      refresh.hidden = true;
      viewport.before(refresh);
      return {
        changed() {
          if (timer || !isActive()) return;
          timer = setTimeout(() => {
            timer = null;
            if (!isActive()) return;
            if (viewport.scrollTop > 32) refresh.hidden = false;
            else void update().catch(fail);
          }, 350);
        },
        destroy() {
          clearTimeout(timer);
          refresh.remove();
        }
      };
    }
    function renderNetworkRow(target, flow) {
      const tr = ctx.node("tr");
      ctx.cell(tr, App.formatDateTime(flow.startedAt));
      ctx.cell(tr, flow.packageName || t("network_group") + " (" + (flow.packageNames || []).length + ")");
      ctx.cell(tr, flow.transport + " " + flow.ip + ":" + flow.port);
      ctx.cell(
        tr,
        (flow.hostname || t("network_not_observed")) +
          (flow.hostnameSource ? " (" + flow.hostnameSource.toUpperCase() + ")" : "")
      );
      ctx.cell(
        tr,
        (flow.tlsSelected || flow.tlsOffered || t("network_not_observed")) + " • " + t("network_" + flow.handshake)
      );
      ctx.cell(tr, Number(flow.sentBytes).toLocaleString() + " / " + Number(flow.receivedBytes).toLocaleString());
      ctx.cell(tr, t("network_" + flow.state));
      ctx.cell(tr, flow.requestId || "—");
      target.append(tr);
    }
    function renderNetwork(host, id, version) {
      networkQuery = "";
      networkTransport = "";
      host.append(ctx.node("h4", t("network_title"), "mt-5"), ctx.node("p", t("network_guide"), "text-muted fs-7"));
      networkStatus = ctx.node("p", t("network_not_observed"), "text-muted");
      host.append(networkStatus);
      const form = ctx.node("form", "", "d-flex gap-2 flex-wrap mb-3");
      form.dataset.ui3AndroidNetworkFilter = "1";
      const query = ctx.node("input", "", "form-control form-control-sm w-auto");
      query.placeholder = t("network_search");
      query.maxLength = 253;
      query.setAttribute("aria-label", t("network_search"));
      const transport = ctx.node("select", "", "form-select form-select-sm w-auto");
      transport.setAttribute("aria-label", t("network_transport"));
      for (const value of ["", "TCP", "UDP"]) {
        const option = ctx.node("option", value || t("network_all"));
        option.value = value;
        transport.append(option);
      }
      const wrap = ctx.node("div", "", "table-responsive");
      const table = ctx.node("table", "", "table table-row-dashed fs-7");
      const head = ctx.node("thead"),
        row = ctx.node("tr");
      for (const key of [
        "network_time",
        "network_package",
        "network_endpoint",
        "network_hostname",
        "network_tls",
        "network_bytes",
        "network_state",
        "network_action"
      ])
        row.append(ctx.node("th", t(key)));
      head.append(row);
      networkBody = ctx.node("tbody");
      table.append(head, networkBody);
      wrap.append(table);
      networkBody.dataset.ui3AndroidNetwork = "1";
      const currentDevice = () => active() && selected === id && generation === version;
      const reload = () => {
        networkQuery = query.value.trim();
        networkTransport = transport.value;
        return networkInfinite?.reload({ q: networkQuery, transport: networkTransport });
      };
      networkReload = reload;
      const apply = button(t("network_filter"), reload);
      form.addEventListener("submit", event => {
        event.preventDefault();
        reload();
      });
      form.append(
        query,
        transport,
        apply,
        button(t("network_export"), async () => {
          const params = new URLSearchParams({ q: networkQuery, transport: networkTransport });
          const data = await request("/" + id + "/network/export?" + params);
          if (!active() || selected !== id || generation !== version) return;
          const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
          const link = ctx.node("a");
          link.href = url;
          link.download = "android-network-metadata.json";
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          ctx.note(t(data.truncated ? "network_export_limit" : "network_export_done"));
        })
      );
      if (ctx.hasGrant("android.write")) form.append(button(t("network_stop"), () => command("network_stop")));
      host.append(form, wrap);
      networkInfinite = App.ui.dataTable({
        tableId: "admin.android-network-history",
        target: networkBody,
        mode: "cursor",
        query: { q: networkQuery, transport: networkTransport },
        isActive: currentDevice,
        fetchPage: context => deviceTablePage("/" + id + "/network", context),
        append: (items, { target }) => items.forEach(flow => renderNetworkRow(target, flow)),
        onError: fail
      });
      networkUpdates = watchHistory(networkInfinite, wrap, currentDevice);
    }

    function renderNotificationRow(target, item) {
      const row = ctx.node("tr");
      ctx.cell(row, App.formatDateTime(item.postedAt));
      ctx.cell(row, item.appName + "\n" + item.packageName);
      ctx.cell(row, item.title);
      ctx.cell(row, String(item.text).slice(0, 160));
      ctx.cell(
        row,
        button(t("notification_details"), () => App.alert(item.appName + "\n" + item.title + "\n\n" + item.text))
      );
      target.append(row);
    }
    function renderNotifications(host, id, version) {
      host.append(
        ctx.node("h4", t("notification_title"), "mt-5"),
        ctx.node("p", t("notification_guide"), "text-muted fs-7")
      );
      const filters = ctx.node("form", "", "d-flex gap-2 flex-wrap mb-3");
      filters.dataset.ui3AndroidNotificationFilter = "1";
      const input = ctx.node("input", "", "form-control form-control-sm w-auto");
      input.placeholder = t("notification_filter");
      input.maxLength = 255;
      input.setAttribute("aria-label", t("notification_filter"));
      const table = ctx.node("table", "", "table table-row-dashed fs-7"),
        wrap = ctx.node("div", "", "table-responsive");
      const head = ctx.node("thead"),
        header = ctx.node("tr");
      for (const key of [
        "network_time",
        "network_package",
        "notification_subject",
        "notification_text",
        "notification_details"
      ])
        header.append(ctx.node("th", t(key)));
      head.append(header);
      notificationBody = ctx.node("tbody");
      table.append(head, notificationBody);
      wrap.append(table);
      notificationBody.dataset.ui3AndroidNotifications = "1";
      const currentDevice = () => active() && selected === id && generation === version;
      const reload = () => {
        notificationQuery = input.value.trim();
        return notificationInfinite?.reload({ q: notificationQuery });
      };
      notificationReload = reload;
      filters.addEventListener("submit", event => {
        event.preventDefault();
        reload();
      });
      filters.append(input, button(t("network_filter"), reload));
      host.append(filters, wrap);
      notificationInfinite = App.ui.dataTable({
        tableId: "admin.android-notification-history",
        target: notificationBody,
        mode: "cursor",
        query: { q: notificationQuery },
        isActive: currentDevice,
        fetchPage: context => deviceTablePage("/" + id + "/notifications", context),
        append: (items, { target }) => items.forEach(item => renderNotificationRow(target, item)),
        onError: fail
      });
      notificationUpdates = watchHistory(notificationInfinite, wrap, currentDevice);
    }
    async function open(item) {
      stopView();
      uncertain = null;
      selected = item.id;
      const version = ++generation;
      details.replaceChildren();
      details.append(ctx.node("h3", item.name, "mt-5"));
      progress = ctx.node("p", t(item.online ? "online" : "offline"), "text-muted");
      details.append(progress);
      const controls = ctx.node("div", "", "d-flex flex-wrap gap-2 mb-4");
      for (const name of ["inspect", "capture", "ocr", "back", "home", "recent"])
        if (ctx.hasGrant("android.write")) {
          const b = button(t(name), () => command(name));
          b.dataset.agentCommand = name;
          controls.append(b);
        }
      if (ctx.hasGrant("android.write")) {
        controls.append(
          button(t("text"), async () => {
            const text = await App.prompt(t("input_hint"), "");
            if (text) await command("text", { text });
          })
        );
        controls.append(
          App.actionMenu(
            [
              ...["commands", "network", "notifications", "all"].map(kind => ({
                label: t("clear_" + kind),
                action: () => clearLogs(item.id, kind).catch(fail)
              })),
              { divider: true },
              {
                label: t("revoke"),
                action: async () => {
                  try {
                    if (!(await App.confirm(t("confirm_revoke"))) || !(await App.ensureRecentAuth())) return;
                    managing = true;
                    await request("/" + item.id, { method: "DELETE" });
                    ctx.note(t("revoke_done"));
                    await android();
                  } catch (error) {
                    fail(error);
                  } finally {
                    managing = false;
                  }
                }
              },
              { label: t("delete_device"), danger: true, action: () => removeDevice(item.id).catch(fail) }
            ],
            { label: t("manage") }
          )
        );
      }
      details.append(controls);
      let ocrCard = null;
      if (ctx.hasGrant("android.write")) {
        const card = ctx.node("div", "", "card card-flush border mb-5");
        const area = ctx.node("div", "", "card-body py-5");
        area.append(ctx.node("h4", t("ocr_title"), "mb-2"), ctx.node("p", t("ocr_hint"), "text-muted fs-7"));
        const copy = button(t("ocr_copy"), async () => {
          await App.copyText(() => ocrOutput.textContent, { isActive: () => active() && ocrOutput.isConnected });
        });
        copy.dataset.ocrCopy = "";
        ocrStatus = ctx.node("p", "", "text-muted fs-7 mt-2");
        ocrOutput = ctx.node("pre", "", "bg-light rounded p-4 fs-7 mt-2 overflow-auto");
        ocrOutput.style.whiteSpace = "pre-wrap";
        ocrOutput.style.wordBreak = "break-word";
        ocrOutput.style.maxHeight = "320px";
        area.append(copy, ocrStatus, ocrOutput);
        card.append(area);
        ocrCard = card;
      } else {
        ocrOutput = null;
        ocrStatus = null;
      }
      if (ctx.hasGrant("android.write")) {
        const diagCard = ctx.node("div", "", "card card-flush border mb-5");
        const diagBody = ctx.node("div", "", "card-body py-5");
        diagBody.append(ctx.node("h4", t("diagnostics_title"), "mb-2"));
        diagBody.append(ctx.node("p", t("diagnostics_hint"), "text-muted fs-7"));
        const packageInput = ctx.node("input", "", "form-control form-control-solid");
        packageInput.type = "text";
        packageInput.value = "com.ismd5.notifyvn";
        packageInput.maxLength = 180;
        packageInput.autocomplete = "off";
        packageInput.setAttribute("aria-label", t("diagnostics_package"));
        diagBody.append(ctx.node("label", t("diagnostics_package"), "form-label"), packageInput);
        const actions = ctx.node("div", "", "d-flex flex-wrap gap-2 mt-3");
        const launch = button(t("app_launch"), () => command("app_launch", { packageName: packageInput.value.trim() }));
        const diagnose = button(t("app_diagnose"), async () => {
          const allowed = await App.confirm(t("diagnostics_consent"));
          if (!allowed) return;
          diagnosticsOutput.textContent = "";
          diagnosticsStatus.textContent = t("running");
          await command("app_diagnose", { packageName: packageInput.value.trim() });
        });
        launch.dataset.agentCommand = "";
        diagnose.dataset.agentCommand = "";
        const copy = button(t("diagnostics_copy"), async () => {
          await App.copyText(() => diagnosticsOutput.textContent, {
            isActive: () => active() && diagnosticsOutput.isConnected
          });
        });
        actions.append(launch, diagnose, copy);
        diagnosticsStatus = ctx.node("p", "", "text-muted fs-7 mt-3");
        diagnosticsOutput = ctx.node("pre", "", "bg-light rounded p-4 fs-7 mt-2 overflow-auto");
        diagnosticsOutput.style.whiteSpace = "pre-wrap";
        diagnosticsOutput.style.wordBreak = "break-word";
        diagnosticsOutput.style.maxHeight = "320px";
        diagBody.append(actions, diagnosticsStatus, diagnosticsOutput);
        diagCard.append(diagBody);
        details.append(diagCard);
      }
      const columns = ctx.node("div", "", "row g-5"),
        left = ctx.node("div", "", "col-12 col-lg-5"),
        right = ctx.node("div", "", "col-12 col-lg-7");
      const screen = ctx.node("div", "", "position-relative d-inline-block rounded overflow-hidden");
      screen.style.maxWidth = "100%";
      image = ctx.node("img", "", "img-fluid d-block");
      overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      overlay.setAttribute("aria-hidden", "true");
      overlay.setAttribute("preserveAspectRatio", "none");
      Object.assign(overlay.style, {
        position: "absolute",
        inset: "0",
        width: "100%",
        height: "100%",
        pointerEvents: "none"
      });
      image.alt = t("screen");
      image.draggable = false;
      image.addEventListener("load", renderOverlay);
      image.style.maxHeight = "70vh";
      image.style.touchAction = "none";
      image.addEventListener("pointermove", event => {
        if (!frame) return;
        const r = image.getBoundingClientRect();
        const x = ((event.clientX - r.left) / r.width) * frame.screenWidth;
        const y = ((event.clientY - r.top) / r.height) * frame.screenHeight;
        const hits = visibleElements().filter(
          e => x >= e.bounds[0] && x <= e.bounds[2] && y >= e.bounds[1] && y <= e.bounds[3]
        );
        hits.sort(
          (a, b) =>
            (a.bounds[2] - a.bounds[0]) * (a.bounds[3] - a.bounds[1]) -
            (b.bounds[2] - b.bounds[0]) * (b.bounds[3] - b.bounds[1])
        );
        highlight(hits[0]?.id);
      });
      image.addEventListener("pointerleave", () => highlight(null));
      image.addEventListener("pointerdown", event => {
        if (!frame || !ctx.hasGrant("android.write")) return;
        const r = image.getBoundingClientRect();
        pointer = {
          x: Math.min(
            frame.screenWidth - 1,
            Math.max(0, Math.round(((event.clientX - r.left) / r.width) * frame.screenWidth))
          ),
          y: Math.min(
            frame.screenHeight - 1,
            Math.max(0, Math.round(((event.clientY - r.top) / r.height) * frame.screenHeight))
          ),
          at: Date.now()
        };
        image.setPointerCapture(event.pointerId);
      });
      image.addEventListener("pointerup", event => {
        if (!pointer || !frame) return;
        const start = pointer;
        pointer = null;
        const r = image.getBoundingClientRect();
        const end = {
          x: Math.min(
            frame.screenWidth - 1,
            Math.max(0, Math.round(((event.clientX - r.left) / r.width) * frame.screenWidth))
          ),
          y: Math.min(
            frame.screenHeight - 1,
            Math.max(0, Math.round(((event.clientY - r.top) / r.height) * frame.screenHeight))
          )
        };
        if (Math.hypot(start.x - end.x, start.y - end.y) < 15) command("tap", end);
        else
          command("swipe", {
            x1: start.x,
            y1: start.y,
            x2: end.x,
            y2: end.y,
            durationMs: Math.min(3000, Math.max(100, Date.now() - start.at))
          });
      });
      image.addEventListener("pointercancel", () => {
        pointer = null;
      });
      screen.append(image, overlay);
      quality = ctx.node("span", "", "badge badge-light-primary mb-2");
      left.append(quality);
      if (ctx.hasGrant("android.write")) recorder = makeRecorder(right, item.id, version);
      left.append(screen, ctx.node("p", t("overlay_hint"), "text-muted fs-7 mt-2"));
      elements = ctx.node("div", "", "overflow-auto");
      elements.style.maxHeight = "70vh";
      if (ocrCard) right.append(ocrCard);
      right.append(ctx.node("h4", t("elements")), elements);
      columns.append(left, right);
      details.append(columns);
      const history = ctx.node("div");
      details.append(ctx.node("h4", t("history"), "mt-5"), history);
      historyHost = history;
      loadHistory(history, item.id, version);
      renderNetwork(details, item.id, version);
      renderNotifications(details, item.id, version);
      App.socket?.emit("android:watch", item.id, result => {
        if (result?.error && active()) ctx.note(t("unavailable"), true);
      });
      if (ctx.hasGrant("android.write")) {
        heartbeat = setInterval(() => {
          if (active() && selected === item.id && !document.hidden)
            post("/" + item.id + "/claim", recorder?.id ? { recordId: recorder.id } : {})
              .then(() => {
                if (selected === item.id) leaseUntil = Date.now() + 45000;
              })
              .catch(() => {
                leaseUntil = 0;
              });
        }, 20000);
      }
    }
    async function android() {
      stopView();
      ++generation;

      infinite?.destroy();
      ctx.panel.replaceChildren();
      ctx.heading(t("title"));
      const guide = ctx.node("details", "", "mb-4");
      guide.append(
        ctx.node("summary", t("guide_title"), "text-primary cursor-pointer"),
        ctx.node("p", t("guide"), "text-muted mt-3")
      );
      ctx.panel.append(guide);
      if (ctx.hasGrant("android.write"))
        ctx.panel.append(
          button(
            t("enroll"),
            async () => {
              const name = await App.prompt(t("device_name"), "");
              if (!name) return;
              if (!(await App.ensureRecentAuth())) return;
              const result = await post("", { name });
              await App.alert(t("pair_instructions") + "\n" + location.origin + "\n" + result.token);
              await android();
            },
            "btn btn-sm btn-primary mb-4"
          )
        );
      if (ctx.hasGrant("mika.read")) {
        const features = await request("/mika/").catch(() => ({}));
        mikaEnabled = !!features.enabled;
        mikaLinks = features.items || [];
      }
      if (!active()) return;
      listHost = ctx.node("div");
      details = ctx.node("div");
      ctx.panel.append(listHost, details);
      const table = ctx.node("table", "", "table table-row-dashed align-middle"),
        body = ctx.node("tbody"),
        wrap = ctx.node("div", "", "table-responsive");
      table.append(
        tableHead(App.t("admin.name"), App.t("login_security.state"), App.t("login_security.actions")),
        body
      );
      wrap.append(table);
      listHost.append(wrap);
      body.dataset.ui3AndroidDevices = "1";
      infinite = App.ui.dataTable({
        tableId: "admin.android-devices",
        target: body,
        mode: "cursor",
        search: true,
        isActive: active,
        fetchPage: context => deviceTablePage("", context),
        append: (items, { target }) => {
          for (const item of items) {
            const row = ctx.node("tr");
            ctx.cell(row, item.name);
            const status = ctx.node(
              "span",
              t(item.revoked ? "revoked" : item.online ? "online" : "offline"),
              "badge badge-light"
            );
            status.dataset.deviceState = item.id;
            ctx.cell(row, status);
            const actions = ctx.node("div", "", "d-flex gap-2");
            if (!item.revoked) actions.append(button(t("open"), () => open(item)));
            if ((mikaEnabled && !item.revoked) || mikaLinks.some(x => x.id === item.id))
              actions.append(button("Mika AI Agent", () => showMika(item)));
            if (ctx.hasGrant("android.write"))
              actions.append(button(t("delete_device"), () => removeDevice(item.id), "btn btn-sm btn-light-danger"));
            ctx.cell(row, actions);
            target.append(row);
          }
        },
        onError: fail
      });
      await infinite.ready;
    }
    const onFrame = (data, ack) => {
      if (active() && data.id === selected && image) {
        if (frame && (frame.screenWidth !== data.screenWidth || frame.screenHeight !== data.screenHeight)) {
          snapshot = null;
          pointer = null;
          renderElements();
        }
        frame = data;
        const target = image;
        target.src = "data:image/jpeg;base64," + data.jpeg;
        if (quality)
          quality.textContent = data.width
            ? (data.adaptive ? t("stream_auto") + " · " : "") + data.width + " × " + data.height
            : "";
        target
          .decode()
          .then(() => {
            if (target !== image || data !== frame) return;
            if (!data.cached && waitingForFrame) {
              waitingForFrame = false;
              progress.textContent = t("online");
              updateBusy();
            }
            if (typeof ack === "function") ack(true);
          })
          .catch(() => {
            if (typeof ack === "function") ack(false);
          });
        renderOverlay();
      }
    };
    const onSnapshot = data => {
      if (active() && data.id === selected) {
        snapshot = data;
        renderElements();
      }
    };
    const onProgress = data => {
      if (active() && data.id === selected && progress) {
        if (uncertain?.body.requestId === data.requestId) uncertain = null;
        if (!issued.has(data.requestId)) progress.textContent = t(data.state);
        receiveResult(data);
        if (data.state === "offline") {
          onDisconnect();
          if (networkStatus) networkStatus.textContent = t("offline");
          cancelRefresh();
          inFlight = null;
          progress.textContent = t("offline");
          frame = null;
          snapshot = null;
          image?.removeAttribute("src");
          renderElements();
        }
      }
    };
    const onRecordingEnd = data => {
      if (active() && data.id === selected) {
        recorder?.finish();
        updateBusy();
      }
    };
    const onDisconnect = () => {
      if (!active() || !selected) return;
      waitingForFrame = true;
      connectionEpoch++;
      sending = false;
      leasePromise = null;
      pointer = null;
      frame = null;
      snapshot = null;
      leaseUntil = 0;
      image?.removeAttribute("src");
      if (progress) progress.textContent = t("record_reconnect");
      if (quality) quality.textContent = "";
      recorder?.finish();
      if (inFlight) {
        const entry = issued.get(inFlight);
        if (entry) entry.handled = true;
      }
      inFlight = null;
      uncertain = null;
      cancelRefresh();
      renderElements();
      updateBusy();
    };
    const onConnect = () => {
      if (active() && selected) {
        App.socket?.emit("android:watch", selected);
        networkUpdates?.changed();
        notificationUpdates?.changed();
      }
    };
    const onChanged = data => {
      if (!active()) return;
      if ((data.deleted || data.revoked) && !managing) {
        android().catch(fail);
        return;
      }
      const badge = ctx.panel.querySelector('[data-device-state="' + data.id + '"]');
      if (badge) badge.textContent = t(data.online ? "online" : "offline");
    };
    const onNetwork = data => {
      if (!active() || data.id !== selected || !networkStatus) return;
      networkStatus.textContent =
        t("network_" + data.state) +
        " • " +
        (data.packageName || t("network_group") + " (" + (data.packageNames || []).length + ")") +
        (data.pcapFull ? " • " + t("network_pcap_full") : "") +
        (data.flowLimit ? " • " + t("network_flow_limit") : "");
      if (data.flows?.some(networkMatches)) networkUpdates?.changed();
    };
    const onOcr = data => {
      if (!active() || !ocrOutput || !ocrStatus || data.id !== selected) return;
      if (!issued.has(data.requestId) || issued.get(data.requestId)?.name !== "ocr") return;
      ocrOutput.textContent = data.text || t("ocr_empty");
      ocrStatus.textContent =
        t("ocr_result") + " · " + (data.lines || []).length + (data.truncated ? " · " + t("ocr_truncated") : "");
    };
    const onDiagnostics = data => {
      if (!active() || !diagnosticsOutput || data.id !== selected) return;
      if (!issued.has(data.requestId) || issued.get(data.requestId)?.name !== "app_diagnose") return;
      diagnosticsStatus.textContent =
        data.packageName + " • " + t(data.running ? "diagnostics_running" : "diagnostics_stopped");
      diagnosticsOutput.textContent = data.log || t("diagnostics_empty");
    };
    const onRevoked = data => {
      if (active() && data.id === selected && !managing) android().catch(fail);
    };
    const onLogsCleared = data => {
      if (active() && data.id === selected && !managing) clearView(data.kind);
    };
    App.socket?.on("android:revoked", onRevoked);
    App.socket?.on("android:logs-cleared", onLogsCleared);
    App.socket?.on("android:diagnostics", onDiagnostics);
    App.socket?.on("android:ocr", onOcr);
    App.socket?.on("android:network", onNetwork);
    const onNotifications = data => {
      if (
        active() &&
        data.id === selected &&
        data.items?.some(
          item =>
            !notificationQuery ||
            [item.appName, item.packageName].some(value =>
              String(value).toLowerCase().includes(notificationQuery.toLowerCase())
            )
        )
      )
        notificationUpdates?.changed();
    };
    App.socket?.on("android:notifications", onNotifications);
    App.socket?.on("android:frame", onFrame);
    App.socket?.on("android:snapshot", onSnapshot);
    App.socket?.on("android:progress", onProgress);
    App.socket?.on("android:changed", onChanged);
    App.socket?.on("connect", onConnect);
    App.socket?.on("disconnect", onDisconnect);
    App.socket?.on("android:recording-ended", onRecordingEnd);
    return {
      views: { android },
      cleanup() {
        disposed = true;
        ++generation;
        infinite?.destroy();
        stopView();
        App.socket?.off("android:revoked", onRevoked);
        App.socket?.off("android:logs-cleared", onLogsCleared);
        App.socket?.off("android:diagnostics", onDiagnostics);
        App.socket?.off("android:ocr", onOcr);
        App.socket?.off("android:network", onNetwork);
        App.socket?.off("android:notifications", onNotifications);
        App.socket?.off("android:frame", onFrame);
        App.socket?.off("android:snapshot", onSnapshot);
        App.socket?.off("android:progress", onProgress);
        App.socket?.off("android:changed", onChanged);
        App.socket?.off("connect", onConnect);
        App.socket?.off("disconnect", onDisconnect);
        App.socket?.off("android:recording-ended", onRecordingEnd);
      }
    };
  });
})();
