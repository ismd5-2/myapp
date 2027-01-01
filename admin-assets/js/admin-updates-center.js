"use strict";

window.createUpdatesCenter = ({
  active,
  canWrite,
  date,
  node,
  currentRun,
  progressText,
  rc,
  request,
  short,
  socket,
  toast,
  enhance,
  plugins
}) => {
  const center = node("details", "", "card border mb-5");
  center.dataset.releaseCenter = "1";
  const centerBody = node("div", "", "card-body pt-0 text-break");
  center.append(node("summary", rc("title"), "fw-bold fs-4 p-5 cursor-pointer text-primary"), centerBody);
  const toolbar = node("div", "", "d-flex flex-wrap align-items-end gap-3 mb-4");
  const insights = node("div"),
    comparison = node("div"),
    advice = node("p", "", "text-break mt-3");
  const settings = node("form", "", "mt-4");
  const analysisButton = node("button", rc("ai"), "btn btn-sm btn-light-primary");
  const refresh = node("button", rc("refresh"), "btn btn-sm btn-primary");
  const centerStatus = node("div", "", "fs-7 text-muted mb-4");
  let chart,
    reading = false,
    submitted = false,
    formRevision = null,
    formGeneration = null,
    centerData;
  const controls = {};
  const field = (parent, key, el, cls = "col-12 col-md-6 col-xl-4") => {
    const wrap = node("div", "", cls);
    el.id = "release-" + key;
    const label = node("label", rc(key), "form-label fw-semibold text-wrap");
    label.htmlFor = el.id;
    wrap.append(label, el);
    parent.append(wrap);
    return el;
  };
  const dropdown = (options, selected) => {
    const item = node("select", "", "form-select form-select-sm");
    for (const [key, name] of options) {
      const option = node("option", name);
      option.value = key;
      item.append(option);
    }
    item.value = String(selected);
    return item;
  };
  const days = field(
    toolbar,
    "period",
    dropdown(
      [7, 30, 90, 0].map(n => [n, n ? rc("numDays", { n }) : rc("custom")]),
      30
    ),
    "mw-100"
  );
  const dates = ["from", "to"].map(key => {
    const input = field(toolbar, key, node("input", "", "form-control form-control-sm"), "d-none mw-100");
    input.type = "date";
    return input;
  });
  toolbar.append(refresh, analysisButton);
  analysisButton.hidden = true;
  centerBody.append(toolbar, centerStatus, insights, comparison, advice, settings);
  const number = (n, suffix = "") => (Number.isFinite(n) ? n + suffix : "—");
  const seconds = n => (Number.isFinite(n) ? number(Math.round(n / 100) / 10, " s") : "—");
  const mib = n => (Number.isFinite(n) ? number(Math.round(n / 1048576), " MiB") : "—");
  const metric = (parent, label, value) => {
    const col = node("div", "", "col-12 col-sm-6 col-xl-3");
    const block = node("div", "", "rounded border border-dashed p-4 h-100");
    block.append(node("div", label, "text-gray-600 fs-7"), node("div", String(value), "fw-bold fs-5 text-gray-900"));
    col.append(block);
    parent.append(col);
  };
  const pickers = node("div", "", "row g-3 mb-3"),
    compareBody = node("div", "", "row g-3");
  const selects = ["left", "right"].map(k => field(pickers, k, dropdown([], ""), "col-12 col-lg-6"));
  comparison.append(pickers, compareBody);
  const showComparison = () => {
    compareBody.replaceChildren();
    for (const select of selects) {
      const row = centerData.history.find(r => r.key === select.value);
      if (!row) continue;
      const m = row.metrics,
        perf = row.performance;
      const card = node("div", "", "col-12 col-lg-6");
      const block = node("div", "", "bg-light rounded p-4 h-100");
      const line = (key, value) => {
        const entry = node("div", "", "d-flex flex-wrap justify-content-between gap-2 py-1 fs-7");
        entry.append(node("span", key, "text-gray-700"), node("span", String(value), "fw-semibold"));
        block.append(entry);
      };
      line(short(row.sha), date(row.started));
      line(rc("duration"), seconds(row.duration));
      line(rc("boot"), seconds(row.stages.start_app));
      line(rc("cacheSteps"), row.steps ? row.hit + " / " + (row.steps - row.hit) : "—");
      line(rc("downtime"), seconds(m.downtimeMs));
      line(rc("peak"), number(m.peakCpu, "%") + " · " + number(m.peakRam, "%"));
      line(rc("io"), mib(m.ioBytes));
      line(rc("api"), number(perf?.p95, " ms") + " · " + number(perf?.errors) + " / " + number(perf?.requests));
      line(rc("backup"), [m.mongoMs, m.sourceMs, m.filesAndHashMs, m.verifyMs].map(seconds).join(" · "));
      line(rc("sizes"), [m.mongoBytes, m.sourceBytes, m.filesBytes].map(mib).join(" · "));
      line(rc("storage"), [m.freeBytes, m.reservedBytes, m.previewBytes].map(mib).join(" · "));
      line(rc("savedBytes"), mib(m.savedBytes));
      line(rc("images"), number(m.protectedImages) + " / " + number(m.unusedImages));
      line(rc("switch"), seconds(m.switchMs));
      line(rc("cohorts"), number(m.blueRequests) + " / " + number(m.greenRequests));
      const detail = node("details", "", "mt-3");
      detail.append(node("summary", rc("steps"), "cursor-pointer fw-semibold"));
      for (const [phase, duration] of Object.entries(row.stages))
        if (phase !== "other")
          detail.append(node("div", progressText("host." + phase) + " · " + seconds(duration), "fs-7 py-1"));
      block.append(detail);
      card.append(block);
      compareBody.append(card);
    }
  };
  function renderSettings(data) {
    if (formRevision !== null) return;
    formRevision = data.revision;
    formGeneration = data.generation;
    const group = (name, keys) => {
      const section = node("details", "", "border-top py-4");
      const row = node("div", "", "row g-4 mt-1");
      section.append(
        node("summary", rc(name), "fw-bold cursor-pointer"),
        node("p", rc(name + "Help"), "fs-7 text-muted mt-3 mb-0"),
        row
      );
      settings.append(section);
      for (const k of keys) {
        const val = data.policy[k];
        const options = {
          mode: ["workflow", "manual", "patch", "scheduled"],
          traffic: ["standard", "green", "canary"],
          watch: [5, 10, 15, 30],
          cohort: ["admin", "pilot"]
        }[k];
        const input = options
          ? dropdown(
              options.map(v => [v, typeof v === "number" ? String(v) : rc(v)]),
              val
            )
          : node("input", "", "form-control form-control-sm");
        input.disabled = !canWrite;
        if (!options) {
          input.type =
            typeof val === "boolean"
              ? "checkbox"
              : typeof val === "number"
                ? "number"
                : ["start", "end"].includes(k)
                  ? "time"
                  : "text";
          if (input.type === "checkbox") {
            input.className = "form-check-input d-block";
            input.checked = val;
          } else {
            input.value = val;
            input.required = !["skip", "blackouts"].includes(k);
          }
        }
        controls[k] = field(row, k, input);
      }
      section.ontoggle = () => {
        if (!section.open || section.dataset.enhanced) return;
        section.dataset.enhanced = "1";
        row.querySelectorAll("select").forEach(enhance);
        for (const time of row.querySelectorAll('input[type="time"]'))
          if (window.flatpickr) {
            const picker = window.flatpickr(time, {
              enableTime: true,
              noCalendar: true,
              dateFormat: "H:i",
              time_24hr: true
            });
            plugins.push(() => picker.destroy());
          }
      };
    };
    group("schedule", ["mode", "zone", "days", "start", "end", "maxUsers", "blackouts", "skip"]);
    group("delivery", ["traffic", "cohort", "seconds", "samples"]);
    group("watching", ["watch", "errorPercent", "resourcePercent", "slowPercent", "autoRollback"]);
    group("channels", ["notify", "telegram", "banner"]);
    if (canWrite) settings.append(node("button", rc("save"), "btn btn-primary btn-sm mt-2"));
  }
  function draw(data) {
    centerData = data;
    chart?.destroy();
    chart = null;
    insights.replaceChildren();
    const s = data.summary,
      monitor = data.monitor;
    const row = node("div", "", "row g-3 mb-4");
    const current = currentRun();
    const elapsed = current ? Date.now() - Date.parse(current.startedAt) : 0;
    metric(row, rc("count"), s.count);
    metric(row, rc("success"), number(s.success, "%"));
    metric(row, rc("mean"), seconds(s.mean) + " · " + seconds(s.p95));
    metric(
      row,
      rc("eta", { n: s.samples }),
      current && s.eta ? (elapsed >= s.eta ? rc("overdue") : seconds(s.eta - elapsed)) : seconds(s.eta)
    );
    metric(row, rc("downtime"), seconds(s.downtime));
    metric(row, rc("recovery"), number(s.rollback, "%") + " · " + seconds(s.mttr));
    metric(row, rc("cache"), number(s.cache, "%"));
    metric(row, rc("online"), number(data.state.online));
    insights.append(row);
    const statusLine = (key, value) => insights.append(node("div", rc(key) + " · " + value, "mb-2 text-gray-800 fs-7"));
    if (data.state.decision)
      statusLine("decision", rc(data.state.decision) + (data.state.due ? " · " + date(data.state.due) : ""));
    if (data.capture)
      statusLine("backup", data.capture.stage + " · " + mib(data.capture.bytes) + " · " + data.capture.completed);
    if (data.state.locked) statusLine("locked", short(data.state.locked));
    if (monitor)
      statusLine(
        "watching",
        rc(monitor.status) + (monitor.reason ? " · " + rc(monitor.reason) : "") + " · " + date(monitor.until)
      );
    if (data.risk)
      statusLine(
        "risk",
        number(data.risk.score, "/100") +
          " · " +
          (data.risk.manual ? rc("review") : rc("normal")) +
          " · " +
          Object.entries(data.risk.groups)
            .filter(([, n]) => n)
            .map(([k, n]) => rc(k) + " " + n)
            .join(" · ")
      );
    if (s.common.length) statusLine("common", s.common.map(([k, n]) => k + " × " + n).join(" · "));
    if (!s.count) insights.append(node("p", rc("empty"), "mt-4 text-muted"));
    comparison.hidden = !s.count;
    if (s.count && window.ApexCharts) {
      const plot = node("div", "", "mw-100 mt-3");
      insights.append(plot);
      const items = data.history.slice(0, 30).reverse();
      chart = new window.ApexCharts(plot, {
        chart: {
          type: "bar",
          height: 200,
          toolbar: { show: false },
          animations: { enabled: false },
          foreColor: "var(--bs-gray-600)"
        },
        series: [
          {
            name: rc("duration"),
            data: items.map(i => ({
              x: short(i.sha),
              y: i.duration ? Math.round(i.duration / 1000) : null,
              fillColor: i.success ? "#17C653" : "#F8285A"
            }))
          }
        ],
        tooltip: { theme: document.documentElement.dataset.bsTheme === "dark" ? "dark" : "light" },
        dataLabels: { enabled: false },
        xaxis: { labels: { show: items.length < 9 } },
        plotOptions: { bar: { borderRadius: 3, columnWidth: "48%" } }
      });
      void chart.render();
    }
    selects.forEach((item, index) => {
      const before = item.value;
      item.replaceChildren(
        ...data.history.map(r => {
          const opt = node("option", short(r.sha) + " · " + date(r.started));
          opt.value = r.key;
          return opt;
        })
      );
      item.value = data.history.some(r => r.key === before)
        ? before
        : data.history[index]?.key || data.history[0]?.key || "";
      window.jQuery?.(item).trigger("change.select2");
    });
    showComparison();
    renderSettings(data);
    analysisButton.hidden = !canWrite || !data.canAnalyze;
    centerStatus.textContent =
      formGeneration !== data.generation || formRevision !== data.revision ? rc("conflict") : rc("hint");
  }
  async function reloadCenter() {
    if (!active() || !center.open || reading || submitted) return;
    const custom = days.value === "0";
    for (const dateInput of dates) dateInput.parentNode.classList.toggle("d-none", !custom);
    const from = custom ? App.siteTime.dayStart(dates[0].value) : Date.now() - Number(days.value) * 86400000;
    const to = custom ? App.siteTime.dayStart(App.siteTime.addDays(dates[1].value, 1)) - 1 : Date.now();
    if (!Number.isFinite(from + to) || from > to) {
      centerStatus.textContent = rc("choose");
      return;
    }
    reading = refresh.disabled = true;
    try {
      centerStatus.textContent = rc("loading");
      const response = await request("/center?from=" + from + "&to=" + to);
      if (active() && center.open) draw(response.data || response);
    } catch (e) {
      if (active()) centerStatus.textContent = e.message;
    } finally {
      reading = refresh.disabled = false;
    }
  }
  settings.onsubmit = async e => {
    e.preventDefault();
    if (!canWrite || submitted || reading || !centerData) return;
    if (formGeneration !== centerData.generation || formRevision !== centerData.revision) {
      toast(rc("conflict"), true);
      return;
    }
    submitted = true;
    const values = Object.fromEntries(
      Object.entries(controls).map(([k, el]) => [
        k,
        el.type === "checkbox"
          ? el.checked
          : typeof centerData.policy[k] === "number"
            ? Number(el.value)
            : el.value.trim()
      ])
    );
    try {
      if (!(await App.confirm(rc("confirm"))) || !(await App.ensureRecentAuth()) || !active()) return;
      const result = await request("/center/policy", {
        method: "POST",
        body: { generation: centerData.generation, revision: formRevision, settings: values, confirm: "RELEASE" }
      });
      formRevision = (result.data || result).revision;
      toast(rc("saved"));
    } catch (err) {
      toast(err.message, true);
    } finally {
      submitted = false;
      void reloadCenter();
    }
  };
  analysisButton.onclick = async () => {
    if (!canWrite || !centerData?.canAnalyze) return;
    analysisButton.disabled = true;
    try {
      if (!(await App.confirm(rc("share"))) || !(await App.ensureRecentAuth()) || !active()) return;
      advice.textContent = rc("loading");
      const result = await request("/center/advice", { method: "POST", body: {} });
      if (active()) advice.textContent = (result.data || result).advice;
    } catch (error) {
      advice.textContent = error.message;
    } finally {
      analysisButton.disabled = false;
    }
  };
  let initialized = false;
  center.ontoggle = () => {
    if (center.open) {
      if (!initialized) {
        initialized = true;
        for (const input of [days, ...selects]) {
          if (window.jQuery?.fn?.select2) {
            enhance(input);
            const obj = window.jQuery(input);
            obj.on("change.release", input === days ? reloadCenter : showComparison);
            plugins.push(() => obj.off(".release"));
          } else input.onchange = input === days ? reloadCenter : showComparison;
        }
        for (const input of dates)
          if (window.flatpickr) {
            const picker = window.flatpickr(input, { dateFormat: "Y-m-d" });
            plugins.push(() => picker.destroy());
          }
      }
      void reloadCenter();
    } else {
      chart?.destroy();
      chart = null;
    }
  };
  refresh.onclick = reloadCenter;
  socket?.on("system:updates:center", reloadCenter);
  socket?.on("connect", reloadCenter);

  return {
    center,
    cleanup() {
      chart?.destroy();
      socket?.off("system:updates:center", reloadCenter);
      socket?.off("connect", reloadCenter);
    }
  };
};
