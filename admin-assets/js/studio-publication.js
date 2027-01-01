"use strict";

window.reviewStudioPublication = ({
  allowed,
  content,
  contextText,
  active,
  getDraft,
  getEditVersion,
  getPreview,
  getState,
  isDirty,
  el,
  field,
  host,
  navigation,
  pro,
  request,
  revisionLabel,
  save,
  tReview,
  tracker,
  onCancel
}) => {
  const { reviewScope, sameReview } = window.LayoutStudioProfessional;
  let scope = reviewScope(getState().published, getState().draft, getDraft());
  const shell = el("section", "", "card card-bordered p-5 mb-5 min-w-0");
  shell.dataset.studioReview = "1";
  shell.tabIndex = -1;
  shell.setAttribute("aria-label", tReview("review_stepper"));
  const trackerNav = el("div", "", "stepper-nav d-flex flex-wrap gap-3 mb-5");
  const names = ["review_scope", "review_checks", "review_note"];
  for (const [i, key] of names.entries()) {
    const item = el("span", i + 1 + " · " + tReview(key), "stepper-item rounded px-3 py-2");
    item.dataset.ktStepperElement = "nav";
    trackerNav.append(item);
  }
  const body = el("div", "", "mb-5"),
    controls = el("div", "", "d-flex flex-wrap align-items-center gap-3");
  const action = (key, caption, tone = "light-primary") => {
    const node = el("button", tReview(caption), "btn btn-sm btn-" + tone);
    node.dataset.reviewAction = key;
    node.type = "button";
    return node;
  };
  const cancel = action("cancel", "review_cancel", "light"),
    previous = action("back", "review_back"),
    next = action("next", "review_next"),
    saveDraft = action("save", "review_save"),
    confirm = action("publish", "review_confirm", "primary");
  next.dataset.ktStepperAction = "next";
  previous.dataset.ktStepperAction = "previous";
  confirm.dataset.ktStepperAction = "submit";
  const note = el("input", "", "form-control");
  note.type = "text";
  note.dataset.reviewNote = "1";
  const heading = el("h3", "", "fs-4 mb-4");
  heading.setAttribute("aria-live", "polite");
  controls.append(cancel, previous, saveDraft, next, confirm);
  shell.append(el("h2", tReview("review_stepper"), "fs-3"), trackerNav, heading, body, controls);
  host.before(shell);
  let stepper;
  try {
    if (window.KTStepper) stepper = new window.KTStepper(shell);
  } catch {
    shell.remove();
    throw new Error(App.t("frontend.admin.unable_to_load_admin_module"));
  }
  let step = 1,
    reviewed = null,
    working = false,
    closed = false;
  const stamp = () => ({ revision: getState().revision, edit: getEditVersion() });
  let snapshot = stamp();
  const current = () =>
    !closed &&
    active() &&
    shell.isConnected &&
    snapshot.revision === getState().revision &&
    snapshot.edit === getEditVersion() &&
    !pro.isDirty();
  const addScope = (name, areas) => {
    const label = el("h4", tReview(name) + " · " + areas.length, "fs-6 fw-bold");
    const list = el("ul", "", "mb-4 ps-5 text-break");
    for (const key of areas) {
      const line = el("li", pro.compareLabel?.(key) || key);
      const [area, slug] = key.split(".");
      const id = area === "pages" && slug ? "page:" + slug : area === "pages[]" ? "pages" : area;
      const target =
        document.getElementById("studio-tab-" + encodeURIComponent(id)) || document.getElementById("studio-tab-pages");
      if (target && navigation.contains(target)) {
        const jump = el("button", contextText("go_edit"), "btn btn-sm btn-link ms-3");
        jump.type = "button";
        jump.onclick = () => {
          if (working || closed || !current()) return;
          cancel.click();
          target.click();
          content.scrollIntoView({ block: "nearest" });
        };
        line.append(jump);
      }
      list.append(line);
    }
    body.append(label, list);
  };
  const draw = () => {
    shell.dataset.reviewStep = String(step);
    stepper?.goTo(step);
    [...trackerNav.children].forEach((item, i) => {
      item.classList.toggle("bg-light-primary", i === step - 1);
      item.classList.toggle("fw-bold", i === step - 1);
      if (i === step - 1) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    heading.textContent = tReview(names[step - 1]) + " · " + revisionLabel(snapshot.revision);
    body.replaceChildren();
    previous.hidden = step === 1;
    confirm.hidden = step !== 3;
    next.hidden = step === 3;
    saveDraft.hidden = step !== 2 || !isDirty() || !allowed("layout.write");
    next.textContent = tReview(step === 1 ? "review_next" : "review_check");
    next.disabled = step === 2 && isDirty();
    if (step === 1) {
      addScope("review_total", scope.total);
      addScope("review_unsaved", scope.unsaved);
      addScope("review_saved", scope.saved);
    } else if (step === 2) {
      const { lastPreview, visual } = getPreview();
      const ready = tracker.ready() && !lastPreview?.edit;
      if (visual && visual.dataset.studioVisualReport === String(snapshot.revision))
        body.append(el("p", visual.dataset.summary, "text-break"));
      body.append(
        el(
          "p",
          ready ? tReview("review_preview") + " · " + lastPreview.slot : tReview("review_preview_missing"),
          ready ? "text-success" : "text-muted"
        )
      );
      if (isDirty()) body.append(el("p", tReview("review_pending"), "text-warning"));
      else addScope("review_saved", scope.saved);
    } else {
      addScope("review_total", scope.total);
      body.append(el("p", tReview("review_approved"), "text-success"));
      field(App.t("frontend.layout_editor.version_note_optional"), note, body);
      body.append(el("p", tReview("history_snapshot"), "text-muted fs-7"));
    }
    shell.focus({ preventScroll: true });
    shell.scrollIntoView({ block: "center" });
  };
  return new Promise((resolve, reject) => {
    const finish = (result, error) => {
      if (closed) return;
      closed = true;
      onCancel(null);
      stepper?.destroy();
      shell.remove();
      if (error) reject(error);
      else resolve(result);
    };
    onCancel(() => finish(null));
    const act = async fn => {
      if (working || closed) return;
      working = true;
      controls.inert = true;
      try {
        if (!current())
          throw new Error(App.t("frontend.layout_editor.another_session_changed_this_draft_reload_before_saving"));
        await fn();
      } catch (error) {
        finish(null, error);
      } finally {
        working = false;
        controls.inert = false;
      }
    };
    cancel.onclick = () => {
      if (!working) finish(null);
    };
    shell.onkeydown = event => {
      if (!working && event.key === "Escape") finish(null);
    };
    const back = () =>
      act(async () => {
        if (step > 1) {
          reviewed = null;
          step--;
          draw();
        }
      });
    const advance = () =>
      act(async () => {
        if (step === 2) {
          if (isDirty()) return;
          const check = await request("/review?revision=" + snapshot.revision);
          if (!current() || snapshot.revision !== check.revision || check.normalized)
            throw new Error(tReview("review_normalized"));
          reviewed = check.revision;
        }
        if (step < 3) {
          step++;
          draw();
        }
      });
    if (stepper) {
      stepper.on("kt.stepper.next", advance);
      stepper.on("kt.stepper.previous", back);
    } else {
      next.onclick = advance;
      previous.onclick = back;
    }
    saveDraft.onclick = () =>
      act(async () => {
        if (!allowed("layout.write") || step !== 2 || !isDirty()) return;
        const before = structuredClone(getDraft());
        if (!(await save()) || closed) {
          finish(null);
          return;
        }
        if (!sameReview(before, getState().draft, snapshot.revision, getState().revision)) {
          finish(null);
          pro
            .showComparison(before, tReview("review_prior"), tReview("review_compare"))
            .scrollIntoView({ block: "center" });
          App.toast(tReview("review_normalized"), true);
          return;
        }
        snapshot = stamp();
        scope = reviewScope(getState().published, getState().draft, getDraft());
        draw();
      });
    confirm.onclick = () =>
      act(async () => {
        if (step === 3 && !isDirty() && reviewed === snapshot.revision)
          finish({ revision: reviewed, note: note.value });
      });
    try {
      draw();
    } catch (error) {
      finish(null, error);
    }
  });
};
