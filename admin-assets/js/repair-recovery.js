"use strict";

// The incident policy applies to every node. The recovery observations belong to this process.
window.mountRepairRecovery = (root, { el, t, icon, button, has, fmt, valid, signal, refresh }) => {
  const writable = has("incidents.write") && has("repair.write");
  const card = el("section", "", "repair-automatic");
  const header = el("div", "", "repair-line");
  const status = el("span");
  const scope = el("div", "", "repair-muted");
  const modules = el("div", "", "repair-policies");
  const settings = el("div", "", "repair-line repair-save");
  const limits = el("details");
  const stats = el("details");
  const footer = el("div", "", "repair-more");
  const title = el("h3", t("automatic"));
  const caption = el("div", "", "repair-line");
  caption.append(title, status);
  const copy = el("div", "", "me-auto");
  copy.append(caption, scope);
  header.append(icon("shield-tick", "repair-symbol"), copy);
  limits.append(el("summary", t("guardrails")), el("p", "", "mt-3 mb-0"));
  stats.append(el("summary", t("auto_stats")), el("div", "", "repair-line mt-3"));
  footer.append(limits, stats);
  card.append(header, modules, settings, footer);
  root.append(card);
  card.hidden = settings.hidden = true;

  let policy,
    runtime,
    draft,
    saving = false,
    conflict = false;
  const definitions = () => policy.definitions.filter(item => item.auto);
  const edited = () =>
    draft &&
    (draft.paused !== policy.paused || definitions().some(d => draft.rules[d.id] !== (policy.rules[d.id] !== false)));

  const discard = button(
    t("discard"),
    async () => {
      if (conflict && draft?.revision === policy.revision) {
        await refresh();
        if (!valid() || draft?.revision === policy.revision) return;
      }
      draft = null;
      conflict = false;
      paint();
    },
    "btn-light"
  );
  const save = button(
    t("save_policy"),
    async () => {
      if (!draft || saving || conflict) return;
      saving = true;
      paint();
      try {
        if (!(await App.ensureRecentAuth({ signal })) || !valid() || conflict) return;
        const names = definitions()
          .filter(d => draft.rules[d.id])
          .map(d => t("module_" + d.module));
        const action = draft.paused
          ? t("confirm_pause")
          : names.length
            ? t("confirm_enable", { names: names.join(", ") })
            : t("confirm_disable");
        if (!(await App.confirm(action)) || !valid() || conflict) return;
        const result = await App.request("/api/admin/core/incidents/policies", { method: "PATCH", body: draft });
        if (!valid()) return;
        if (result.data.revision >= policy.revision) policy = result.data;
        draft = null;
        conflict = false;
        App.toast(t("saved"));
      } catch (error) {
        if (error.status === 409) {
          conflict = true;
          await refresh();
        }
        throw error;
      } finally {
        saving = false;
        if (valid()) paint();
      }
    },
    "btn-primary"
  );
  save.dataset.repairSave = "1";
  const notice = el("span", "", "me-auto");
  notice.setAttribute("role", "status");
  settings.append(notice, discard, save);

  function toggle(label, id, checked) {
    const control = el("label", "", "form-check form-switch form-check-custom gap-2");
    const input = el("input", "", "form-check-input");
    input.type = "checkbox";
    input.setAttribute("role", "switch");
    input.setAttribute("aria-label", label);
    input.dataset.repairRule = id;
    input.checked = checked;
    input.disabled = saving || conflict;
    input.onchange = () => {
      draft ||= {
        revision: policy.revision,
        paused: policy.paused,
        rules: Object.fromEntries(definitions().map(d => [d.id, policy.rules[d.id] !== false]))
      };
      if (id === "global") draft.paused = !input.checked;
      else draft.rules[id] = input.checked;
      if (!edited()) draft = null;
      showActions();
    };
    control.append(input);
    if (id === "global") control.append(el("span", label, "fw-semibold"));
    return control;
  }
  function showActions() {
    settings.hidden = !draft;
    notice.textContent = t(conflict ? "policy_conflict" : "unsaved");
    discard.textContent = t(conflict ? "reload_policy" : "discard");
    discard.disabled = saving;
    save.hidden = conflict;
  }
  function observation(box, row) {
    if (!row) {
      if (runtime) box.append(el("div", t("no_observation"), "repair-muted"));
      return;
    }
    const state = el("details", "", "repair-observation");
    const timing =
      Date.parse(row.circuitOpenUntil) > Date.now()
        ? row.circuitOpenUntil
        : Date.parse(row.cooldownUntil) > Date.now()
          ? row.cooldownUntil
          : null;
    const label =
      !timing && ["cooldown", "circuit_open"].includes(row.state)
        ? t("await_check")
        : row.state === "observing"
          ? t("observed", { seen: row.consecutiveFailures, required: runtime.failuresRequired })
          : t("state_" + row.state);
    state.append(el("summary", label));
    if (timing) state.append(el("div", t("wait_until", { time: fmt(timing) })));
    for (const key of ["lastObservedAt", "lastAttemptAt", "lastSuccessAt", "lastFailureAt"]) {
      if (row[key]) state.append(el("div", t(key) + " · " + fmt(row[key])));
    }
    if (row.lastError) state.append(el("div", row.lastError, "text-danger"));
    if (row.incidentId && has("incidents.read")) {
      const a = el("a", t("incidents"));
      a.href = "/admin?tab=core&coreTab=incidents&focus=" + encodeURIComponent(row.incidentId);
      state.append(a);
    }
    if (state.childElementCount > 1) box.append(state);
    else box.append(el("div", label, "repair-muted"));
  }
  function paint() {
    card.hidden = !runtime && !policy;
    if (card.hidden) {
      modules.replaceChildren();
      stats.lastChild.replaceChildren();
      return;
    }
    const focus = document.activeElement?.dataset.repairRule;
    const expanded = new Set(
      [...modules.querySelectorAll("details[open]")].map(item => item.parentElement.dataset.module)
    );
    const rules = policy ? definitions() : runtime.safePolicies.map(item => ({ module: item.moduleId }));
    const current = draft || policy;
    let mode = "policy_hidden";
    if (runtime?.enabled === false) mode = "auto_disabled";
    else if (policy?.paused) mode = "auto_paused";
    else if (policy) mode = rules.some(d => policy.rules[d.id] !== false) ? "auto_enabled" : "auto_none";
    status.textContent = t(mode);
    status.className = "repair-mode " + (mode === "auto_enabled" ? "is-on" : "");
    scope.textContent = t(policy ? (runtime ? "scope_both" : "scope_policy") : "scope_runtime");
    header.querySelector("label")?.remove();
    if (writable && policy) header.append(toggle(t("allow_auto"), "global", !current.paused));
    modules.replaceChildren();
    for (const rule of rules) {
      const name = t("module_" + rule.module);
      const box = el("div", "", "repair-policy");
      box.dataset.module = rule.module;
      const line = el("div", "", "repair-line");
      line.append(
        icon({ cache: "data", config: "setting-2", permissions: "security-user" }[rule.module]),
        el("strong", name, "me-auto")
      );
      if (policy && writable) line.append(toggle(name, rule.id, current.rules[rule.id] !== false));
      else if (policy)
        line.append(el("span", t(policy.rules[rule.id] !== false ? "rule_on" : "rule_off"), "repair-muted"));
      box.append(line, el("div", t("when_" + rule.module), "repair-muted"));
      observation(
        box,
        runtime?.items.find(item => item.moduleId === rule.module)
      );
      if (expanded.has(rule.module) && box.querySelector("details")) box.querySelector("details").open = true;
      modules.append(box);
    }
    limits.hidden = !runtime;
    if (runtime)
      limits.lastChild.textContent = t("limits", {
        seconds: runtime.checkIntervalSeconds,
        observations: runtime.failuresRequired,
        cooldown: runtime.cooldownSeconds / 60,
        failures: runtime.maxFailuresInWindow,
        window: runtime.failureWindowMinutes,
        pause: runtime.circuitOpenMinutes
      });
    stats.hidden = !policy;
    if (!policy) stats.lastChild.replaceChildren();
    showActions();
    if (focus)
      card.querySelectorAll("[data-repair-rule]").forEach(input => {
        if (input.dataset.repairRule === focus) input.focus({ preventScroll: true });
      });
  }
  let reading = false,
    dirty = false;
  async function loadStats() {
    if (!stats.open || !valid() || !policy) return;
    if (reading) {
      dirty = true;
      return;
    }
    reading = true;
    const output = stats.lastChild;
    output.textContent = t("loading");
    try {
      const { data } = await App.request("/api/admin/core/incidents/statistics", { signal });
      if (!valid() || !policy) return;
      const counts = {};
      for (const row of data.outcomes) {
        if (row._id.automatic === true) counts[row._id.status] = (counts[row._id.status] || 0) + row.count;
      }
      output.replaceChildren();
      for (const key of ["succeeded", "failed", "unknown", "running", "observing", "blocked"]) {
        if (!counts[key] && !["succeeded", "failed", "unknown"].includes(key)) continue;
        output.append(el("span", App.t(`incidents_v2.attempt_${key}`) + " · " + (counts[key] || 0), "fw-semibold"));
      }
    } catch (error) {
      if (valid() && error.name !== "AbortError") {
        output.replaceChildren(button(t("retry"), loadStats));
        App.toast(error.message, true);
      }
    } finally {
      reading = false;
      if (dirty) {
        dirty = false;
        void loadStats();
      }
    }
  }
  stats.ontoggle = loadStats;
  return state => {
    runtime = state.automatic;
    if (!state.policy || !policy || state.policy.revision >= policy.revision) policy = state.policy;
    if (!policy) draft = null;
    conflict = !!draft && (conflict || draft.revision !== policy.revision);
    paint();
    if (stats.open) void loadStats();
  };
};
