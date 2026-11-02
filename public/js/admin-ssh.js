/** Admin SSH terminal. */
window.renderSshTerminal = (panel, vi) => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const field = (label, control, hint = "") => {
    const wrap = node("div", "", "mb-4");
    wrap.append(node("label", label, "form-label fw-semibold"));
    wrap.append(control);
    if (hint) wrap.append(node("div", hint, "form-text"));
    return wrap;
  };
  const input = (type, value = "") => {
    const el = document.createElement("input");
    el.type = type;
    el.value = value;
    el.className = "form-control";
    el.autocomplete = "off";
    return el;
  };
  const textarea = rows => {
    const el = document.createElement("textarea");
    el.rows = rows;
    el.className = "form-control font-monospace";
    el.autocomplete = "off";
    return el;
  };
  const socket = window.App?.socket;
  let ended = false;
  let connected = false;
  let observedFingerprint = "";
  let verified = false;
  let selectedTarget = "";
  let changedKey = false;
  let managedKey = false;
  let probeGeneration = 0;
  let probeTimer;
  const targetId = () => host.value.trim().toLowerCase() + ":" + Number(port.value);
  const active = () => !ended && panel.isConnected;

  const header = node("div", "", "d-flex flex-wrap justify-content-between align-items-start gap-3 mb-5");
  const heading = node("div");
  heading.append(node("h2", App.t("admin.ssh"), "fs-2 fw-bold mb-0"));
  const status = node("span", App.t("frontend.admin_ssh.disconnected"), "badge badge-light-secondary");
  header.append(heading, status);

  const notice = node("div", "", "alert d-none mb-5");
  const card = node("div", "", "card border mb-5");
  const body = node("div", "", "card-body p-5");
  const form = document.createElement("form");
  const grid = node("div", "", "row g-4");
  const left = node("div", "", "col-12 col-lg-6");
  const right = node("div", "", "col-12 col-lg-6");

  const host = input("text", "host.docker.internal");
  host.placeholder = "server.example.com / 192.0.2.10";
  const port = input("number", "22");
  port.min = "1";
  port.max = "65535";
  const username = input("text", "root");
  const fingerprint = input("text", "");
  fingerprint.placeholder = "SHA256:...";
  fingerprint.readOnly = true;
  const fingerprintWrap = field(
    App.t("frontend.admin_ssh.host_key_fingerprint_recommended"),
    fingerprint,
    App.t("frontend.admin_ssh.leave_blank_on_first_connection_to_observe_the_fingerprint_then_p")
  );
  const probeButton = node("button", App.t("frontend.admin_ssh.probe"), "btn btn-light-primary");
  probeButton.type = "button";
  const trustPanel = node("div", "", "border border-warning rounded p-4 mt-3 d-none");
  const trustHint = node("div", "", "text-gray-700 mb-3");
  const trustLabel = node("label", "", "form-check form-check-custom form-check-solid mb-3");
  const trustCheckbox = input("checkbox");
  trustCheckbox.className = "form-check-input me-2";
  const trustText = node("span", App.t("frontend.admin_ssh.verify_externally"), "form-check-label");
  trustLabel.append(trustCheckbox, trustText);
  const trustButton = node("button", App.t("frontend.admin_ssh.trust_key"), "btn btn-warning");
  trustButton.type = "button";
  trustButton.disabled = true;
  trustPanel.append(trustHint, trustLabel, trustButton);
  left.append(
    field(App.t("frontend.admin_ssh.host"), host),
    field(App.t("frontend.admin_ssh.port"), port),
    field(App.t("setup.username"), username),
    fingerprintWrap,
    probeButton,
    trustPanel
  );

  const authType = document.createElement("select");
  authType.className = "form-select";
  for (const [value, label] of [
    ["password", App.t("setup.password")],
    ["key", App.t("frontend.admin_ssh.private_key")]
  ]) {
    const opt = node("option", label);
    opt.value = value;
    authType.append(opt);
  }
  const password = input("password", "");
  const privateKey = textarea(7);
  privateKey.placeholder = "-----BEGIN OPENSSH PRIVATE KEY-----";
  const passphrase = input("password", "");
  const passwordWrap = field(App.t("frontend.admin_ssh.ssh_password"), password);
  const keyWrap = field(App.t("frontend.admin_ssh.private_key"), privateKey);
  const passphraseWrap = field(App.t("frontend.admin_ssh.private_key_passphrase"), passphrase);
  keyWrap.classList.add("d-none");
  passphraseWrap.classList.add("d-none");
  authType.addEventListener("change", () => {
    const keyMode = authType.value === "key";
    passwordWrap.classList.toggle("d-none", keyMode);
    keyWrap.classList.toggle("d-none", !keyMode);
    passphraseWrap.classList.toggle("d-none", !keyMode);
  });
  right.append(field(App.t("frontend.admin_ssh.authentication"), authType), passwordWrap, keyWrap, passphraseWrap);
  grid.append(left, right);
  form.append(grid);

  const actionRow = node("div", "", "d-flex flex-wrap gap-2 mt-5");
  const connectButton = node("button", App.t("frontend.admin_ssh.connect_ssh"), "btn btn-primary");
  connectButton.type = "submit";
  connectButton.disabled = true;
  const disconnectButton = node("button", App.t("frontend.admin_ssh.disconnect"), "btn btn-light-danger");
  disconnectButton.type = "button";
  disconnectButton.disabled = true;
  actionRow.append(connectButton, disconnectButton);
  form.append(actionRow);
  body.append(form);
  card.append(body);

  const terminalCard = node("div", "", "card border");
  const terminalBody = node("div", "", "card-body p-0");
  const terminalHead = node("div", "", "d-flex justify-content-between align-items-center px-5 py-4 border-bottom");
  const transportStatus = node(
    "span",
    "",
    "bullet bullet-dot h-10px w-10px " + (socket?.connected ? "bg-success" : "bg-danger")
  );
  transportStatus.setAttribute(
    "aria-label",
    socket?.connected ? App.t("activity.realtime") : App.t("activity.offline")
  );
  terminalHead.append(node("div", App.t("frontend.admin_ssh.terminal"), "fw-bold"), transportStatus);
  const terminal = node("pre", "", "m-0 p-5 bg-dark text-light font-monospace overflow-auto");
  terminal.style.minHeight = "360px";
  terminal.style.maxHeight = "55vh";
  terminal.style.whiteSpace = "pre-wrap";
  terminal.style.wordBreak = "break-word";
  terminal.setAttribute("aria-live", "polite");

  const commandForm = document.createElement("form");
  commandForm.className = "d-flex gap-2 p-4 border-top";
  const command = input("text", "");
  command.placeholder = App.t("frontend.admin_ssh.enter_a_command_and_press_enter");
  command.disabled = true;
  const send = node("button", App.t("frontend.admin_ssh.send"), "btn btn-primary");
  send.type = "submit";
  send.disabled = true;
  commandForm.append(command, send);
  terminalBody.append(terminalHead, terminal, commandForm);
  terminalCard.append(terminalBody);

  panel.replaceChildren(header, notice, card, terminalCard);

  const showNotice = (message, error = false) => {
    notice.textContent = message;
    notice.className = "alert " + (error ? "alert-danger" : "alert-success") + " mb-5";
  };
  const clearNotice = () => {
    notice.textContent = "";
    notice.className = "alert d-none mb-5";
  };
  const setConnected = value => {
    connected = value;
    status.textContent = value ? App.t("activity.realtime") : App.t("frontend.admin_ssh.disconnected");
    status.className = "badge " + (value ? "badge-light-success" : "badge-light-secondary");
    connectButton.disabled = value || !verified;
    probeButton.disabled = value;
    trustCheckbox.disabled = value;
    trustButton.disabled = value || !trustCheckbox.checked || managedKey;
    disconnectButton.disabled = !value;
    command.disabled = !value;
    send.disabled = !value;
    for (const control of [host, port, username, fingerprint, authType, password, privateKey, passphrase])
      control.disabled = value;
    if (value) command.focus();
  };
  const stripAnsi = value =>
    String(value || "")
      .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, "")
      .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
      .replace(/\r/g, "");

  const append = value => {
    if (!active()) return;
    terminal.textContent += stripAnsi(value);
    if (terminal.textContent.length > 250000) terminal.textContent = terminal.textContent.slice(-200000);
    terminal.scrollTop = terminal.scrollHeight;
  };

  const onOutput = value => append(value);
  const onState = state => {
    if (!active() || state?.connected !== false) return;
    setConnected(false);
    const reason =
      state.reason === "idle_timeout"
        ? App.t("frontend.admin_ssh.ssh_session_closed_after_30_minutes_of_inactivity")
        : state.reason === "remote_closed"
          ? App.t("frontend.admin_ssh.the_ssh_server_closed_the_connection")
          : App.t("frontend.admin_ssh.ssh_disconnected");
    showNotice(reason, state.reason !== "disconnected");
  };
  const onSocketConnect = () => {
    if (!active()) return;
    transportStatus.className = "bullet bullet-dot bg-success h-10px w-10px";
    transportStatus.setAttribute("aria-label", App.t("activity.realtime"));
    resetProof();
  };
  const onSocketDisconnect = () => {
    if (!active()) return;
    transportStatus.className = "bullet bullet-dot bg-danger h-10px w-10px";
    transportStatus.setAttribute("aria-label", App.t("activity.offline"));
    setConnected(false);
    resetProof();
    showNotice(App.t("frontend.admin_ssh.connection_lost_the_ssh_session_was_closed"), true);
  };

  const probeMessage = error => {
    const messages = {
      busy: App.t("frontend.admin_ssh.please_wait_before_reconnecting"),
      forbidden: App.t("frontend.admin_ssh.you_are_not_allowed_to_use_ssh"),
      timeout: App.t("frontend.admin_ssh.ssh_connection_timed_out")
    };
    return messages[error] || App.t("frontend.admin_ssh.probe_failed");
  };
  const resetProof = () => {
    if (connected) return;
    probeGeneration++;
    verified = false;
    changedKey = false;
    managedKey = false;
    selectedTarget = "";
    observedFingerprint = "";
    fingerprint.value = "";
    probeButton.disabled = connected;
    probeButton.textContent = App.t("frontend.admin_ssh.probe");
    trustCheckbox.checked = false;
    trustPanel.classList.add("d-none");
    connectButton.disabled = true;
  };
  const probeHost = () => {
    if (!active() || connected) return;
    if (!socket?.connected) return showNotice(App.t("frontend.admin_ssh.connection_is_not_ready"), true);
    const requested = targetId();
    if (!host.value.trim() || !Number(port.value)) return;
    resetProof();
    // resetProof increments the generation; use a new one for this request.
    const currentGeneration = ++probeGeneration;
    probeButton.disabled = true;
    probeButton.textContent = App.t("frontend.admin_ssh.probing");
    socket.emit("ssh:probe", { host: host.value.trim(), port: Number(port.value) }, result => {
      if (!active() || currentGeneration !== probeGeneration || requested !== targetId()) return;
      probeButton.disabled = false;
      probeButton.textContent = App.t("frontend.admin_ssh.probe");
      if (!result?.fingerprint) {
        if (result?.error === "busy") {
          probeTimer = setTimeout(probeHost, 1600);
          return;
        }
        return showNotice(probeMessage(result?.error), true);
      }
      observedFingerprint = result.fingerprint;
      selectedTarget = requested;
      fingerprint.value = observedFingerprint;
      changedKey = Boolean(result.changed);
      managedKey = result.source === "managed";
      verified = Boolean(result.verified);
      connectButton.disabled = !verified;
      trustCheckbox.checked = false;
      trustButton.disabled = true;
      trustPanel.classList.toggle("d-none", verified || (managedKey && changedKey));
      if (managedKey && changedKey) {
        return showNotice(App.t("frontend.admin_ssh.managed_mismatch"), true);
      }
      if (verified) {
        return showNotice(App.t("frontend.admin_ssh.verified_saved") + " " + observedFingerprint);
      }
      trustHint.textContent = changedKey
        ? App.t("frontend.admin_ssh.changed_warning") + " " + result.trustedFingerprint
        : App.t("frontend.admin_ssh.first_use_warning");
      showNotice(App.t("frontend.admin_ssh.unverified_key"), true);
    });
  };
  const scheduleProbe = () => {
    clearTimeout(probeTimer);
    resetProof();
    probeTimer = setTimeout(probeHost, 800);
  };
  host.addEventListener("input", scheduleProbe);
  port.addEventListener("input", scheduleProbe);
  probeButton.addEventListener("click", () => {
    clearTimeout(probeTimer);
    probeHost();
  });
  trustCheckbox.addEventListener("change", () => {
    trustButton.disabled = !trustCheckbox.checked || managedKey;
  });
  trustButton.addEventListener("click", () => {
    if (
      !active() ||
      !socket?.connected ||
      !trustCheckbox.checked ||
      !observedFingerprint ||
      verified ||
      selectedTarget !== targetId() ||
      managedKey
    )
      return;
    const requested = selectedTarget;
    const generation = probeGeneration;
    trustButton.disabled = true;
    socket.emit(
      "ssh:trust",
      {
        host: host.value.trim(),
        port: Number(port.value),
        fingerprint: observedFingerprint,
        confirmed: true,
        replace: changedKey
      },
      result => {
        if (!active() || generation !== probeGeneration || requested !== targetId()) return;
        if (!result?.verified || result.fingerprint !== observedFingerprint) {
          trustButton.disabled = false;
          return showNotice(
            result?.error === "managed_host_key_changed"
              ? App.t("frontend.admin_ssh.managed_mismatch")
              : result?.error === "host_key_mismatch"
                ? App.t("frontend.admin_ssh.host_key_fingerprint_mismatch")
                : probeMessage(result?.error),
            true
          );
        }
        verified = true;
        changedKey = false;
        trustPanel.classList.add("d-none");
        connectButton.disabled = false;
        showNotice(App.t("frontend.admin_ssh.trusted_saved"));
      }
    );
  });

  socket?.on("connect", onSocketConnect);
  socket?.on("ssh:output", onOutput);
  socket?.on("ssh:state", onState);
  socket?.on("disconnect", onSocketDisconnect);

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!socket?.connected) return showNotice(App.t("frontend.admin_ssh.connection_is_not_ready"), true);
    if (!verified || selectedTarget !== targetId() || observedFingerprint !== fingerprint.value)
      return showNotice(App.t("frontend.admin_ssh.unverified_key"), true);
    clearNotice();
    connectButton.disabled = true;
    append(App.t("frontend.admin_ssh.connecting_ssh"));
    const payload = {
      host: host.value.trim(),
      port: Number(port.value),
      username: username.value.trim(),
      fingerprint: observedFingerprint,
      password: authType.value === "password" ? password.value : "",
      privateKey: authType.value === "key" ? privateKey.value : "",
      passphrase: authType.value === "key" ? passphrase.value : ""
    };
    socket.emit("ssh:connect", payload, result => {
      if (!active()) return;
      if (!result?.connected) {
        setConnected(false);
        if (result?.error === "host_key_mismatch") resetProof();
        connectButton.disabled = !verified;
        const messages = {
          authentication_failed: App.t("frontend.admin_ssh.ssh_authentication_failed"),
          timeout: App.t("frontend.admin_ssh.ssh_connection_timed_out"),
          host_key_mismatch: App.t("frontend.admin_ssh.host_key_fingerprint_mismatch"),
          busy: App.t("frontend.admin_ssh.please_wait_before_reconnecting"),
          forbidden: App.t("frontend.admin_ssh.you_are_not_allowed_to_use_ssh")
        };
        return showNotice(messages[result?.error] || App.t("frontend.admin_ssh.unable_to_connect_ssh"), true);
      }
      observedFingerprint = result.fingerprint || "";
      setConnected(true);
      password.value = "";
      privateKey.value = "";
      passphrase.value = "";
      if (!fingerprint.value && observedFingerprint) fingerprint.value = observedFingerprint;
      append(
        App.t("frontend.admin_ssh.connected_to", { username: result.username, host: result.host, port: result.port })
      );
      showNotice(
        observedFingerprint
          ? App.t("frontend.admin_ssh.connected_host_fingerprint") + observedFingerprint
          : App.t("frontend.admin_ssh.ssh_connected")
      );
    });
  });

  disconnectButton.addEventListener("click", () => {
    socket?.emit("ssh:disconnect");
    setConnected(false);
    append(App.t("frontend.admin_ssh.disconnected_2"));
    showNotice(App.t("frontend.admin_ssh.ssh_disconnected"));
  });

  commandForm.addEventListener("submit", event => {
    event.preventDefault();
    if (!connected || !command.value) return;
    const value = command.value;
    command.value = "";
    if (value.trim() === "clear") terminal.textContent = "";
    socket?.emit("ssh:input", value + "\n");
  });

  return () => {
    ended = true;
    clearTimeout(probeTimer);
    socket?.emit("ssh:disconnect");
    socket?.off("connect", onSocketConnect);
    socket?.off("ssh:output", onOutput);
    socket?.off("ssh:state", onState);
    socket?.off("disconnect", onSocketDisconnect);
  };
};
