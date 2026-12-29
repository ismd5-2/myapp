"use strict";

// The inline installer and the record editor share SSH fields. Only a new
// registration needs the guided flow and a mandatory bootstrap credential.
window.createVpsConnectionForm = (
  parent,
  { t, el, button, input, field, has, write, active, snapshot, enroll },
  node
) => {
  const creating = !node;
  const form = el("form", "", "min-w-0"),
    target = el("div", "", "row g-4"),
    access = el("div", "", "row g-4"),
    buttons = el("div", "", "d-flex align-items-center flex-wrap gap-3 mt-5"),
    controls = {};
  form.noValidate = true;
  parent.append(form);
  const add = (group, key, control, width = "col-md-6") => {
    const col = el("div", "", "col-12 min-w-0 " + width);
    group.append(col);
    controls[key] = field(col, key, control);
    control.dataset.vpsField = key;
    return control;
  };
  const choose = (keys, prefix = "") => {
    const select = el("select", "", "form-select");
    select.dataset.uiSelect = "";
    for (const key of keys) select.append(new Option(t(prefix + key), key));
    return select;
  };
  const address = add(target, "address", input(node?.address), "col-md-8"),
    port = add(target, "port", input(node?.port || 22, "number"), "col-md-4");
  address.placeholder = "203.0.113.10";
  address.required = port.required = true;
  address.maxLength = 253;
  port.min = "1";
  port.max = "65535";
  const label = add(target, "label", input(node?.label));
  label.placeholder = t("label_hint");
  label.maxLength = 120;
  const role = add(target, "role", choose(["app", "worker"], "roles."));
  role.value = node?.role || "app";
  const environment =
    creating && add(target, "environment", choose(["production", "staging", "test"], "environments."));
  const fingerprint = add(target, "fingerprint", input(node?.fingerprint), creating ? "col-md-6" : "");
  fingerprint.placeholder = creating ? t("auto_pin") : "SHA256:…";
  fingerprint.classList.add("font-monospace", "fs-7");
  fingerprint.autocomplete = "off";
  const username = add(access, "username", input(node?.username || "root")),
    auth = add(access, "authentication", choose(["password", "private_key"]));
  username.required = true;
  username.autocomplete = "off";
  const password = add(access, "password", input("", "password")),
    key = add(access, "private_key", el("textarea", "", "form-control font-monospace fs-8"), ""),
    passphrase = add(access, "passphrase", input("", "password")),
    sudo = add(access, "sudo_password", input("", "password"));
  key.rows = 5;
  key.spellcheck = false;
  key.dataset.uiAutosize = "";
  const secrets = [password, key, passphrase, sudo];
  for (const control of secrets) control.autocomplete = control === key ? "off" : "new-password";
  function syncAccess() {
    const useKey = auth.value === "private_key";
    for (const control of secrets) {
      const hide = control === sudo ? username.value.trim() === "root" : control === password ? useKey : !useKey;
      control.closest(".col-12").hidden = control.disabled = hide;
      if (hide) control.value = "";
    }
    key.required = creating && useKey;
    password.required = creating && !useKey;
  }
  auth.onchange = username.oninput = syncAccess;
  syncAccess();
  const endpoint = () => ({ address: address.value.trim(), port: Number(port.value) });
  const read = () => ({
    ...endpoint(),
    label: label.value.trim(),
    username: username.value.trim(),
    role: role.value,
    ...(creating ? { environment: environment.value } : {}),
    fingerprint: fingerprint.value.trim(),
    ...(auth.value === "password"
      ? { password: password.value }
      : { privateKey: key.value, passphrase: passphrase.value }),
    sudoPassword: sudo.disabled ? "" : sudo.value
  });
  const clearSecrets = () =>
    secrets.forEach(control => {
      control.value = "";
    });
  let baseline = JSON.stringify(read());
  const ui = {
    form,
    buttons,
    read,
    clearSecrets,
    isDirty: () => JSON.stringify(read()) !== baseline,
    markClean: () => {
      baseline = JSON.stringify(read());
    }
  };
  let identityVersion = 0,
    observed = "";
  function invalidateIdentity() {
    identityVersion++;
    observed = "";
    fingerprint.setCustomValidity("");
  }
  fingerprint.oninput = () => {
    invalidateIdentity();
    clearSecrets();
  };
  address.oninput = port.oninput = () => {
    invalidateIdentity();
    fingerprint.value = "";
    clearSecrets();
  };
  function validEndpoint() {
    address.value = address.value.trim();
    address.setCustomValidity(
      /^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,252}$/.test(address.value) ? "" : t("errors.invalid_connection")
    );
    return address.reportValidity() && port.reportValidity();
  }
  function validPin() {
    const pin = fingerprint.value.trim();
    fingerprint.setCustomValidity(
      !/^SHA256:[a-zA-Z0-9+/]{43}$/.test(pin)
        ? t("errors.invalid_fingerprint")
        : observed && pin !== observed
          ? t("errors.host_identity_changed")
          : ""
    );
    return fingerprint.reportValidity();
  }
  async function observe() {
    const version = ++identityVersion;
    const result = await write("/fingerprint", endpoint());
    if (!active() || !form.isConnected || version !== identityVersion) return false;
    observed = result.fingerprint;
    // An operator-supplied pin always takes precedence over a first observation.
    if (!fingerprint.value.trim()) fingerprint.value = observed;
    return validPin();
  }
  function validAccess() {
    username.value = username.value.trim();
    username.setCustomValidity(/^[a-z_][a-z0-9_-]{0,31}$/.test(username.value) ? "" : t("errors.invalid_connection"));
    return username.reportValidity() && password.reportValidity() && key.reportValidity() && label.reportValidity();
  }
  const help = el("p", t("bootstrap_help"), "text-muted fs-7 mt-4 mb-0");
  if (!creating) {
    form.append(target, access, help, buttons);
    if (has("vps.provision")) {
      buttons.append(
        button(t("observe_fingerprint"), async () => {
          if (validEndpoint() && (await observe())) App.toast(t("fingerprint_observed"));
        })
      );
    } else {
      for (const control of Object.values(controls)) control.disabled = control !== label;
      access.hidden = help.hidden = true;
    }
    ui.validate = () => {
      const changed = ["address", "port", "username", "fingerprint"].some(
        name => controls[name].value.trim() !== String(node[name])
      );
      password.required = changed && auth.value === "password";
      key.required = changed && auth.value === "private_key";
      return validEndpoint() && validPin() && validAccess();
    };
    return ui;
  }

  const tracker = el("ol", "", "stepper-nav list-unstyled d-flex gap-2 mb-5"),
    pages = [el("div"), el("div"), el("div")],
    pinBox = el("div", "", "bg-light p-4 rounded mb-4 text-break"),
    review = pages[2];
  review.dataset.vpsReview = "1";
  tracker.setAttribute("aria-label", t("add"));
  for (const [index, name] of ["target_step", "access_step", "review_step"].entries()) {
    const item = el("li", "", "stepper-item flex-equal text-center py-3 rounded fs-7");
    item.dataset.ktStepperElement = "nav";
    item.append(el("span", String(index + 1), "fw-bold me-1"), document.createTextNode(t(name)));
    tracker.append(item);
  }
  const requirements = el("details", "", "mt-4 fs-7");
  requirements.append(
    el("summary", t("requirements"), "text-primary fw-semibold cursor-pointer"),
    el("p", t("host_profile"), "text-gray-700 mt-2 mb-0")
  );
  pages[0].append(target, el("div", t("pin_hint"), "fs-7 text-muted mt-3"), requirements);
  pages[1].append(pinBox, access, help);
  const back = button(t("back"), () => show(step - 1), "btn btn-sm btn-light"),
    next = button(t("continue_ssh"), advance, "btn btn-sm btn-primary"),
    install = button(t("install_join"), submit, "btn btn-sm btn-primary");
  back.dataset.vpsBack = next.dataset.vpsNext = install.dataset.vpsInstall = "1";
  back.dataset.ktStepperAction = "previous";
  next.dataset.ktStepperAction = "next";
  install.dataset.ktStepperAction = "submit";
  buttons.append(back, next, install);
  form.append(tracker, ...pages, buttons);
  const stepper = window.KTStepper && new window.KTStepper(form);
  let step = 1,
    requestKey,
    environmentChanged = false;
  form.oninput = form.onchange = () => {
    requestKey = null;
  };
  environment.onchange = () => {
    environmentChanged = true;
  };
  ui.destroy = () => stepper?.destroy();
  ui.update = () => {
    const data = snapshot();
    if (!data) return;
    const fixed = data.cluster.profile?.environment;
    const selected = fixed || (!environmentChanged && data.enrollment?.environment);
    if (selected && environment.value !== selected) {
      if (step > 1) show(1);
      const dirty = ui.isDirty();
      environment.value = selected;
      if (!dirty) ui.markClean();
      requestKey = null;
    }
    environment.disabled = Boolean(fixed);
    if (step === 3) renderReview();
  };
  function show(index, focus = true) {
    step = index;
    form.dataset.vpsStep = String(step);
    stepper?.goTo(step);
    pages.forEach((page, i) => {
      page.hidden = i !== step - 1;
      const item = tracker.children[i];
      item.classList.toggle("bg-light-primary", !page.hidden);
      item.classList.toggle("text-primary", !page.hidden);
      item.classList.toggle("fw-bold", !page.hidden);
      item.classList.toggle("text-muted", i >= step);
      item.classList.toggle("text-success", i < step - 1);
      if (page.hidden) item.removeAttribute("aria-current");
      else item.setAttribute("aria-current", "step");
    });
    back.hidden = step === 1;
    next.hidden = step === 3;
    next.textContent = t(step === 1 ? "continue_ssh" : "review_step");
    install.hidden = step !== 3;
    if (step === 2) {
      pinBox.replaceChildren(
        el("strong", endpoint().address + ":" + port.value),
        el("code", fingerprint.value, "d-block text-break my-2"),
        el("span", t(observed ? "check_pin" : "manual_pin"), "fs-7 text-gray-700")
      );
    }
    if (step === 3) renderReview();
    if (focus) {
      const page = pages[step - 1];
      page.tabIndex = -1;
      page.focus({ preventScroll: true });
      tracker.style.scrollMarginTop = "6rem";
      tracker.scrollIntoView({ block: "nearest" });
    }
  }
  function renderReview() {
    const data = snapshot(),
      list = el("dl", "", "row g-3 bg-light p-4 rounded mx-0 mb-4");
    for (const [name, value] of [
      ["name", label.value.trim() || endpoint().address],
      ["connection", username.value + "@" + endpoint().address + ":" + port.value],
      ["authentication", t(auth.value)],
      ["fingerprint", fingerprint.value],
      ["role", t("roles." + role.value)],
      ["environment", t("environments." + environment.value)],
      ["github_version", data.cluster.desiredRelease?.sha?.slice(0, 12) || t("release_pending")]
    ]) {
      list.append(
        el("dt", t(name), "col-sm-4 text-gray-600 fw-normal"),
        el("dd", value, "col-sm-8 mb-0 fw-semibold text-break")
      );
    }
    review.replaceChildren(list, el("p", t(role.value === "app" ? "join_plan" : "worker_plan"), "fs-7 mb-2"));
    if (data.worker.state !== "available") review.append(el("p", t("worker_wait"), "text-warning fw-semibold mb-0"));
    install.textContent = t(role.value === "app" ? "install_join" : "install_worker");
  }
  function eligible() {
    const data = snapshot();
    const { address: host, port: sshPort } = endpoint();
    const problem = !data
      ? "state_missing"
      : data.nodes.some(n => n.address.toLowerCase() === host.toLowerCase() && n.port === sshPort)
        ? "errors.host_already_enrolled"
        : data.nodes.length >= data.enrollment?.capacity
          ? "errors.fleet_capacity_limit"
          : role.value === "worker" && !data.nodes.some(n => n.role === "app" && n.state === "active")
            ? "errors.worker_requires_app_peer"
            : "";
    if (!problem) return true;
    App.toast(t(problem), true);
    if (step !== 1) show(1);
    return false;
  }
  async function advance() {
    if (step === 1) {
      if (!validEndpoint() || !eligible()) return;
      next.textContent = t("checking");
      try {
        if (fingerprint.value.trim() ? validPin() : await observe()) show(2);
      } finally {
        if (step === 1) next.textContent = t("continue_ssh");
      }
    } else if (step === 2 && validAccess()) show(3);
  }
  async function submit() {
    if (step !== 3 || !eligible()) return;
    const data = read();
    const confirmation = [
      t("confirm_enroll"),
      data.address + ":" + data.port,
      t("roles." + data.role),
      t("environments." + data.environment),
      data.fingerprint
    ].join("\n");
    if (!(await App.confirm(confirmation)) || !active() || step !== 3 || !eligible()) return;
    form.inert = true;
    try {
      requestKey ||= crypto.randomUUID();
      const operation = await write("/nodes", data, requestKey);
      clearSecrets();
      form.reset();
      for (const select of [role, auth, environment]) select.selectedIndex = 0;
      port.value = 22;
      username.value = "root";
      environmentChanged = false;
      requestKey = null;
      invalidateIdentity();
      syncAccess();
      show(1, false);
      ui.update();
      ui.markClean();
      review.replaceChildren();
      pinBox.replaceChildren();
      enroll(operation);
    } finally {
      form.inert = false;
    }
  }
  form.onsubmit = event => {
    event.preventDefault();
    (step === 3 ? install : next).click();
  };
  show(1, false);
  return ui;
};
