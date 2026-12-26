"use strict";
// Deliberately discard private results and unsaved edits when leaving this panel.
window.renderMcpDesk = async (ctx, host, current) => {
  const { act, t, el, box, button, line, metrics, request, date, note, row, wrap } = ctx;
  const stack = "d-flex flex-column gap-4 min-w-0";
  const muted = "text-gray-600 fs-7 " + wrap;
  const text = key => el("p", t(key), muted + " mb-0");
  const role = r => t("deskRole_" + r);
  const source = s => t("deskSource_" + s);
  const yes = v => t(v ? "metricYes" : "metricNo");
  function field(key, type, options, initial) {
    const label = el("label", t(key), "form-label w-100 mb-0 " + wrap);
    const tag = ["textarea", "select"].includes(type) ? type : "input";
    const input = el(tag, "", "mt-2 form-" + (tag === "select" ? "select" : "control"));
    input.name = key;
    if (tag === "input") input.type = type;
    if (tag === "textarea") input.rows = 3;
    if (options) for (const [v, name] of options) input.append(new Option(name, String(v)));
    input.autocomplete = "off";
    if (initial != null) input.value = String(initial);
    label.append(input);
    return { label, input };
  }
  function group(key) {
    const block = el("details", "", "rounded border px-4 py-4");
    const inside = box(stack + " mt-4");
    block.append(el("summary", t(key), "fw-bold text-primary cursor-pointer " + wrap), inside);
    return { block, inside };
  }
  function showResult(output, result) {
    output.replaceChildren();
    const heading = box(row);
    heading.append(
      el("h4", t("focus_" + result.focus), "fs-4 mb-0 " + wrap),
      el("span", date(result.at) + " · " + t("analysis_" + result.mode), muted)
    );
    output.append(heading);
    for (const step of result.steps) {
      const group = box(stack + " border rounded p-4");
      const title = box(row);
      title.append(
        el("h5", role(step.role), "mb-0"),
        el(
          "span",
          t(step.skipped ? "deskSkipped" : step.complete ? "deskMeasured" : "deskPartial"),
          "badge badge-light-" + (step.skipped ? "secondary" : step.complete ? "primary" : "warning")
        )
      );
      group.append(title);
      for (const c of step.cards || []) {
        const item = box("min-w-0");
        item.append(
          el("strong", c.manual ? source(c.tool) : t(c.tool), "text-gray-900 " + wrap),
          el(
            "div",
            (c.manual ? t("deskManual") : t("deskLive")) +
              " · " +
              (c.at ? date(c.at) : c.manual ? t("unmeasured") : date(result.at)),
            muted
          )
        );
        const entries = Object.entries(c.metrics).map(([key, v]) => [
          "metric_" + key,
          v == null ? t("unmeasured") : typeof v === "boolean" ? yes(v) : v.toLocaleString(),
          v == null ? "warning" : "primary"
        ]);
        if (entries.length) item.append(metrics(entries));
        if (c.tool === "deposit_reconciliation") item.append(text("deskBank"));
        if (c.tool === "ci_efficiency") item.append(text("deskCI"));
        if (c.tool === "menu_trends") item.append(text("deskMenu"));
        if (c.tool === "release_incidents") item.append(text("deskIncident"));
        for (const detail of c.detail || []) {
          if (c.tool === "packages") {
            const d = el("details", "", "py-2");
            d.append(
              el(
                "summary",
                [
                  detail.product,
                  detail.version,
                  "#" + detail.code,
                  detail.latest ? t("deskLatest") : t("deskEarlier"),
                  detail.match === null ? t("unmeasured") : t(detail.match ? "deskMatch" : "deskDifferent")
                ].join(" · "),
                "cursor-pointer fw-semibold " + wrap
              ),
              el("div", date(detail.at) + " · " + detail.bytes + " B", muted),
              el("code", "SHA-256 " + detail.digest, wrap)
            );
            item.append(d);
          } else item.append(el("div", detail.productRef + " × " + detail.quantity, "mt-2 font-monospace " + wrap));
        }
        group.append(item);
      }
      for (const issue of step.issues || []) group.append(line("focus_" + issue, t("next_" + issue)));
      output.append(group);
    }
  }
  async function load() {
    const state = await request("/desk/view", "POST", {});
    if (!current()) return;
    const send = (method, params) => request("/desk/" + method, "POST", { context: state.context, ...params });
    const { choices, profiles, memory, schedule } = state;
    const root = box(stack);
    const quota = box("min-w-0");
    const meter = q =>
      quota.replaceChildren(line("deskQuota", q.used + " / " + q.limit + " · " + t("deskReset") + " " + date(q.reset)));
    meter(state.quota);
    root.append(note("deskIntro", "info"), quota);
    const output = box(stack);
    output.setAttribute("aria-live", "polite");
    output.tabIndex = -1;
    output.dataset.deskResult = "";
    const prompt = field("deskPrompt", "text");
    prompt.input.maxLength = 360;
    prompt.input.placeholder = t("deskExample");
    const tools = box(row),
      info = box("min-w-0");
    info.setAttribute("role", "status");
    const editor = box(stack);
    const budget = field("deskBudget", "number", null, 16);
    budget.input.min = 1;
    budget.input.max = 16;
    const ai = field("agentMode", "select", [
      ["", t("agentLocal")],
      ...profiles.map(p => [p.id, p.name + " · " + p.model])
    ]);
    const hour = field(
      "agentHour",
      "select",
      Array.from({ length: 24 }, (_, i) => [i, String(i).padStart(2, "0") + ":00"]),
      7
    );
    const frequency = field("agentInterval", "select", [
      ["daily", t("deskDaily")],
      [1, t("agentHourly")],
      [6, t("agentSix")]
    ]);
    frequency.input.onchange = () => (hour.label.hidden = frequency.input.value !== "daily");
    const notify = field(
      "agentNotify",
      "select",
      [
        [0, yes(false)],
        [1, yes(true)]
      ],
      0
    );
    const steps = [];
    const model = () => {
      const choice = profiles.find(p => p.id === ai.input.value);
      return choice ? { ai: { id: choice.id, revision: choice.revision, shareAggregates: true } } : {};
    };
    function plan() {
      const rows = steps.map(s => ({ ...s }));
      const units =
        new Set(rows.flatMap(s => choices.find(c => c.role === s.role).tools)).size +
        rows.filter(s => choices.find(c => c.role === s.role).source).length;
      if (
        !rows.length ||
        !budget.input.checkValidity() ||
        units > budget.input.valueAsNumber ||
        !Number.isInteger(budget.input.valueAsNumber)
      ) {
        info.replaceChildren(note("deskLimit"));
        info.scrollIntoView({ block: "nearest" });
        return null;
      }
      return { steps: rows, budget: budget.input.valueAsNumber };
    }
    const clear = () => {
      output.replaceChildren();
      info.replaceChildren();
    };
    function render() {
      clear();
      editor.replaceChildren();
      const move = (i, j) => {
        [steps[i], steps[j]] = [steps[j], steps[i]];
        render();
        editor.querySelectorAll("select[name=deskRole]")[j]?.focus();
      };
      if (steps.length) steps[0].when = "always";
      steps.forEach((s, i) => {
        const card = box("border rounded p-4 min-w-0");
        const top = box(row + " mb-3");
        const actions = box("d-flex flex-wrap gap-2");
        if (i) actions.append(button("deskUp", "light", () => move(i, i - 1)));
        if (i + 1 < steps.length) actions.append(button("deskDown", "light", () => move(i, i + 1)));
        actions.append(
          button("deskRemove", "light-danger", () => {
            steps.splice(i, 1);
            render();
          })
        );
        top.append(el("strong", String(i + 1) + " · " + role(s.role), "fs-5 " + wrap), actions);
        const selector = field(
          "deskRole",
          "select",
          choices
            .filter(c => c.role === s.role || !steps.some(x => x.role === c.role))
            .map(c => [c.role, role(c.role)]),
          s.role
        );
        selector.input.onchange = () => {
          s.role = selector.input.value;
          render();
        };
        card.append(top, selector.label);
        if (i) {
          const when = field(
            "deskWhen",
            "select",
            ["always", "issue", "clear"].map(v => [v, t("deskWhen_" + v)]),
            s.when
          );
          when.input.onchange = () => {
            s.when = when.input.value;
            clear();
          };
          card.append(when.label);
        }
        editor.append(card);
      });
      const next = choices.find(c => !steps.some(s => s.role === c.role));
      if (next && steps.length < 5)
        editor.append(
          button(
            "deskAdd",
            "light-primary",
            () => {
              steps.push({ role: next.role, when: "always" });
              render();
              editor.querySelectorAll("select[name=deskRole]")[steps.length - 1]?.focus();
            },
            "plus"
          )
        );
    }
    function restore(saved) {
      steps.splice(0, steps.length, ...saved.steps.map(s => ({ ...s })));
      budget.input.value = String(saved.budget);
      render();
    }
    function suggest() {
      if (!prompt.input.value.trim()) {
        prompt.input.focus();
        return;
      }
      act({
        perform: async () => {
          const suggestion = await send("plan", { prompt: prompt.input.value });
          if (!current()) return;
          if (suggestion.steps.length) restore({ steps: suggestion.steps, budget: 16 });
          else info.replaceChildren(note("deskUnknown"));
          if (suggestion.unsupported || suggestion.omitted) info.append(note("deskOmitted"));
          if (suggestion.hour !== null) {
            hour.input.value = String(suggestion.hour);
            frequency.input.value = "daily";
            hour.label.hidden = false;
            info.append(line("agentHour", hour.input.selectedOptions[0].text + " · " + t("deskDaily")));
          }
        }
      });
    }
    tools.append(
      button("deskSuggest", "primary", suggest, "abstract-26"),
      button("deskExample", "light-primary", () => {
        prompt.input.value = t("deskExample");
        suggest();
      })
    );
    prompt.input.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        suggest();
      }
    });
    budget.input.oninput = clear;
    ai.input.onchange = clear;
    const actions = box(row);
    function run(preview) {
      const selected = plan();
      if (!selected) return;
      const choice = preview ? {} : model();
      act({
        confirm: choice.ai ? "deskShare" : null,
        perform: async () => {
          if (!current()) return;
          output.replaceChildren(text("loading"));
          const result = await send(preview ? "preview" : "execute", { plan: selected, ...choice });
          if (!current()) return;
          if (preview) {
            output.replaceChildren(line("deskUnits", String(result.units)));
            for (const s of result.steps)
              output.append(
                el("strong", role(s.role) + " · " + t("deskWhen_" + s.when), wrap),
                el(
                  "div",
                  [...s.tools.map(t), ...(s.source ? [source(s.source) + " · " + t("deskManual")] : [])].join(" · "),
                  muted
                )
              );
          } else {
            showResult(output, result);
            meter(result.quota);
          }
          output.focus();
        }
      });
    }
    actions.append(
      button("deskPreview", "light-primary", () => run(true), "eye"),
      button("agentRun", "primary", () => run(false), "play")
    );
    render();
    if (choices.length)
      root.append(prompt.label, tools, info, editor, budget.label, ai.label, text("deskPrivacy"), actions, output);
    else root.append(note("agentDenied"));
    const change = (confirmation, perform) =>
      act({
        confirm: confirmation,
        perform: async () => {
          if (!current()) return;
          await perform();
          if (current()) {
            App.toast(t("deskSaved"));
            await load();
          }
        }
      });
    const sched = group("deskSchedule");
    const sc = sched.inside;
    sc.append(line("deskState", t("agentState_" + (schedule.state || (schedule.enabled ? "scheduled" : "off")))));
    if (schedule.plan) {
      sc.append(
        line("deskRole", schedule.plan.steps.map(s => role(s.role) + " · " + t("deskWhen_" + s.when)).join(" → ")),
        button("deskReuse", "light-primary", () => {
          restore(schedule.plan);
          editor.scrollIntoView({ block: "center" });
        })
      );
    }
    if (schedule.enabled) {
      if (schedule.plan)
        sc.append(
          line("agentNext", date(schedule.nextAt)),
          line(
            "agentInterval",
            schedule.interval
              ? t(schedule.interval === 1 ? "agentHourly" : "agentSix")
              : schedule.hour + ":00 · " + t("deskDaily")
          ),
          line("agentNotify", yes(schedule.notify)),
          line(
            "agentMode",
            schedule.profile
              ? profiles.find(p => p.id === schedule.profile)?.name || t("agentMissing")
              : t("agentLocal")
          )
        );
      else sc.append(note("agentRevoked"));
      sc.append(
        button("agentPause", "light-danger", () =>
          change("agentStopConfirm", () => request("/agents/team/" + encodeURIComponent(schedule.revision), "DELETE"))
        )
      );
    } else if (choices.length) {
      sc.append(frequency.label, hour.label);
      if (state.canNotify) sc.append(notify.label);
      sc.append(
        text("deskBackground"),
        button("agentSave", "primary", () => {
          const selected = plan();
          if (!selected) return;
          const choice = model();
          const params = {
            plan: selected,
            revision: schedule.revision,
            background: true,
            notify: notify.input.value === "1",
            ...(frequency.input.value === "daily"
              ? { hour: Number(hour.input.value) }
              : { interval: Number(frequency.input.value) }),
            ...choice
          };
          change(choice.ai ? "agentConfirmAI" : "agentConfirm", () => send("schedule", params));
        })
      );
    }
    for (const item of schedule.history || [])
      sc.append(
        line(
          "focus_" + item.focus,
          [
            date(item.at),
            t("analysis_" + item.mode),
            t("delivery_" + item.delivery),
            ...item.issues.map(k => t("focus_" + k))
          ].join(" · ")
        )
      );
    root.append(sched.block);
    const mem = group("deskMemory");
    const memo = field("deskNote", "textarea", null, memory?.data?.note);
    memo.input.maxLength = 600;
    const days = field("deskDays", "number", null, memory?.data?.days || 7);
    days.input.min = 1;
    days.input.max = 90;
    const store = value =>
      change(value ? "deskRemember" : "deskForgetConfirm", () =>
        send("memory", { data: value, revision: memory?.revision ?? null })
      );
    mem.inside.append(text("deskMemoryHint"), memo.label, days.label);
    if (memory) {
      mem.inside.append(line("deskExpires", date(memory.expiresAt)));
      if (memory.data)
        mem.inside.append(
          button("deskReuse", "light-primary", () => {
            restore(memory.data.plan);
            editor.scrollIntoView({ block: "center" });
          })
        );
      mem.inside.append(button("deskForget", "light-danger", () => store(null)));
    }
    if (choices.length)
      mem.inside.append(
        button("deskStore", "primary", () => {
          if (!memo.input.value.trim()) {
            memo.input.focus();
            return;
          }
          const selected = plan();
          if (selected && days.input.reportValidity())
            store({ note: memo.input.value, days: days.input.valueAsNumber, plan: selected });
        })
      );
    root.append(mem.block);
    if (state.admin) root.append(imports(state, change, send));
    if (state.canDraft) root.append(drafts(send));
    if (current()) host.replaceChildren(root);
  }
  function imports(state, change, send) {
    const area = group("deskImports");
    const examples = {
      costs: { aws: null, vps: null, r2: null, ai: null, budget: null },
      analytics: { sessions: 0, previous: 0, conversions: 0 },
      sentry: { issues: 0, errors: 0, slowRequests: 0 },
      telemetry: { batteryPct: 100, availableMb: 0, background: true },
      migration: {
        requiredMb: 0,
        availableMb: 0,
        missingSettings: 0,
        changedSettings: 0,
        duplicateBytes: 0,
        latencyMs: null,
        previousMs: null
      },
      packages: { builds: [] },
      architecture: {
        commit: "",
        modules: 0,
        duplicates: 0,
        unreferenced: 0,
        dependencies: 0,
        drift: 0,
        majorUpdates: null
      }
    };
    const pick = field(
      "deskSource",
      "select",
      Object.keys(examples).map(k => [k, source(k)])
    );
    const data = field("deskJson", "textarea");
    data.input.rows = 10;
    data.input.maxLength = 12000;
    data.input.classList.add("font-monospace");
    const actions = box(stack);
    function update() {
      const slot = pick.input.value;
      const saved = state.inputs.find(i => i.slot === slot);
      data.input.value = "";
      data.input.placeholder = JSON.stringify({ at: new Date().toISOString(), ...examples[slot] }, null, 2);
      const save = value =>
        change(value ? "deskImportConfirm" : "deskForgetConfirm", () =>
          send("import", { data: value, slot, revision: saved?.revision ?? null })
        );
      actions.replaceChildren(text("deskHint_" + slot));
      if (saved)
        actions.append(
          line("deskUpdated", date(saved.updatedAt)),
          line("deskExpires", date(saved.expiresAt)),
          button("deskForget", "light-danger", () => save(null))
        );
      actions.append(
        button("deskImport", "primary", () => {
          let value;
          try {
            value = JSON.parse(data.input.value);
          } catch {}
          if (!value || typeof value !== "object" || Array.isArray(value)) {
            App.toast(t("invalid"), true);
            return;
          }
          save(value);
        })
      );
    }
    update();
    pick.input.onchange = update;
    area.inside.append(text("deskImportHint"), pick.label, data.label, actions);
    return area.block;
  }
  function drafts(send) {
    const area = group("deskDrafts");
    const subject = field("deskSubject", "text");
    subject.input.maxLength = 90;
    const lang = field(
      "deskLanguage",
      "select",
      [
        ["vi", App.t("legal.language_vi")],
        ["en", App.t("legal.language_en")]
      ],
      document.documentElement.lang?.startsWith("en") ? "en" : "vi"
    );
    const kind = field(
      "deskKind",
      "select",
      ["news", "guide", "product"].map(k => [k, t("deskKind_" + k)])
    );
    const result = box(stack);
    result.setAttribute("role", "status");
    area.inside.append(
      subject.label,
      lang.label,
      kind.label,
      button("deskDraft", "primary", () =>
        act({
          perform: async () => {
            const draft = await send("draft", {
              subject: subject.input.value,
              lang: lang.input.value,
              kind: kind.input.value
            });
            if (!current()) return;
            const value = [draft.title, draft.description, draft.body].join("\n\n");
            result.replaceChildren(
              text("deskReview"),
              el("pre", value, "bg-light p-4 text-wrap text-break"),
              button("deskCopy", "light-primary", () => App.copyText(value, { isActive: current }))
            );
          }
        })
      ),
      result
    );
    return area.block;
  }
  host.append(
    note("deskLocked", "info"),
    button("deskOpen", "primary", () => act({ perform: load }))
  );
};
