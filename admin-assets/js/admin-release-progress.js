"use strict";
(() => {
  const t = (key, vars) => App.t(["release_progress", key].join("."), vars);
  const states = {
    waiting: ["secondary", "time"],
    running: ["primary", "arrows-circle"],
    done: ["success", "check-circle"],
    failed: ["danger", "cross-circle"],
    skipped: ["secondary", "minus-circle"],
    unknown: ["warning", "information-2"]
  };
  function node(tag, className = "", text = "") {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  }
  function orderedSteps(ids, label, { step, status, skip = [] }) {
    const current = ids.indexOf(step);
    return ids.map((id, index) => ({
      id,
      label: label(id),
      status: skip.includes(id)
        ? "skipped"
        : status === "done" || index < current
          ? "done"
          : index === current
            ? status
            : "waiting"
    }));
  }
  function addToggleLabel(details, parent) {
    const label = node("span", "text-primary fs-7 fw-semibold");
    const update = () => (label.textContent = t(details.open ? "collapse" : "view"));
    update();
    details.addEventListener("toggle", update);
    parent.append(label);
  }
  function createTimeline(name, { compact = false } = {}) {
    const element = node(compact ? "details" : "section", "border rounded bg-body" + (compact ? "" : " p-4"));
    const header = node(
      compact ? "summary" : "div",
      "d-flex flex-wrap justify-content-between align-items-center gap-2" + (compact ? " cursor-pointer p-3" : "")
    );
    const title = node("span", "fw-bold fs-5");
    const statusBadge = node("span", "badge");
    statusBadge.setAttribute("role", "status");
    const percentLabel = node("span", "fs-3 fw-bolder");
    const status = node("span", "d-flex flex-wrap align-items-center gap-2");
    status.append(statusBadge, percentLabel);
    header.append(title, status);
    const notice = compact ? node("span", "w-100 fs-7 text-danger-emphasis text-break") : null;
    if (compact) {
      notice.hidden = true;
      addToggleLabel(element, status);
      header.append(notice);
    }
    const bar = node("div", "progress h-8px mt-3 mb-4");
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    const fill = node("div", "progress-bar");
    bar.append(fill);
    const list = node("ol", "list-unstyled row row-cols-1 row-cols-lg-2 g-2 mb-0");
    const body = node("div", compact ? "px-3 pb-3" : "");
    body.append(bar, list);
    element.append(header, body);
    let last;
    let wasActive;
    function render({ label = name, status, summary, steps, percent, active = false, message = "" }) {
      if (compact && active !== wasActive) {
        wasActive = active;
        element.open = active;
      }
      percent ??= Math.round(
        (100 * steps.filter(step => step.status === "done").length) /
          Math.max(1, steps.filter(step => step.status !== "skipped").length)
      );
      percent = status === "done" ? 100 : Math.max(0, Math.min(99, percent));
      const signature = JSON.stringify([label, status, summary, percent, steps, message]);
      if (signature === last) return percent;
      last = signature;
      const [tone] = states[status] || states.unknown;
      title.textContent = label;
      statusBadge.className = "badge badge-light-" + tone;
      statusBadge.textContent = summary || t("states." + status);
      percentLabel.textContent = percent + "%";
      if (notice) {
        notice.textContent = message;
        notice.hidden = !message;
      }
      bar.setAttribute("aria-label", label);
      bar.setAttribute("aria-valuenow", percent);
      fill.className = "progress-bar bg-" + tone + (status === "running" ? " progress-bar-striped" : "");
      fill.style.width = percent + "%";
      list.replaceChildren(
        ...steps.map(step => {
          const [color, icon] = states[step.status] || states.unknown;
          const cell = node("li", "col");
          cell.dataset.releaseStep = step.id;
          cell.dataset.state = step.status;
          if (step.status === "running") cell.setAttribute("aria-current", "step");
          const line = node(
            "div",
            "d-flex align-items-center gap-2 rounded h-100 p-2 " +
              (step.status === "running" || step.status === "failed" ? "bg-light-" + color : "bg-light")
          );
          const mark = node("i", "ki-outline ki-" + icon + " fs-4 text-" + color);
          mark.setAttribute("aria-hidden", "true");
          const name = node("span", "flex-grow-1 text-break fw-semibold", step.label);
          const state = node("span", "badge badge-light-" + color, t("states." + step.status));
          line.append(mark, name, state);
          cell.append(line);
          return cell;
        })
      );
      return percent;
    }
    return { element, body, render };
  }
  function createLog(label) {
    const element = node("div", "rounded border bg-body");
    const toolbar = node("div", "d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2");
    toolbar.append(node("span", "fw-semibold", label));
    const latest = node("button", "btn btn-sm btn-light py-1 px-2", t("latest"));
    latest.type = "button";
    latest.disabled = true;
    toolbar.append(latest);
    const output = node("pre", "bg-light text-body fs-8 text-break overflow-auto rounded p-3 mx-2 mb-2");
    output.style.whiteSpace = "pre-wrap";
    output.style.maxHeight = "min(36vh, 20rem)";
    output.tabIndex = 0;
    output.setAttribute("aria-label", label);
    output.textContent = t("empty");
    element.append(toolbar, output);
    let text = "";
    const follow = () => (output.scrollTop = output.scrollHeight);
    latest.addEventListener("click", follow);
    const update = (value, append = false) => {
      const next = (append ? text + value : value).slice(-64000);
      if (next === text) return;
      const bottom = output.scrollHeight - output.scrollTop - output.clientHeight < 24;
      const top = output.scrollTop;
      text = next;
      output.textContent = text || t("empty");
      latest.disabled = !text;
      output.scrollTop = bottom ? output.scrollHeight : top;
    };
    return { element, output, follow, update };
  }
  window.AdminReleaseProgress = { createTimeline, createLog, orderedSteps, addToggleLabel };
})();
