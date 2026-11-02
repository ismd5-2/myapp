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
  let terminalInstance = null;
  let terminalFit = null;
  let terminalResizeObserver = null;
  let rawOutput = "";
  let lastDimensions = "";
  const loadPref = (name, fallback) => {
    try {
      return window.localStorage.getItem("quangit:ssh:" + name) || fallback;
    } catch {
      return fallback;
    }
  };
  const savePref = (name, value) => {
    try {
      window.localStorage.setItem("quangit:ssh:" + name, String(value));
    } catch {}
  };
  const palettes = {
    midnight: {
      background: "#0b1220",
      foreground: "#edf2ff",
      cursor: "#6ee7ff",
      selectionBackground: "#395d83",
      black: "#273245",
      red: "#ff808b",
      green: "#80e7a0",
      yellow: "#ffe08a",
      blue: "#88b8ff",
      magenta: "#d2a2ff",
      cyan: "#79e8ef",
      white: "#edf2ff",
      brightBlack: "#75859a",
      brightRed: "#ffafb5",
      brightGreen: "#aff5c5",
      brightYellow: "#fff0ad",
      brightBlue: "#b5d2ff",
      brightMagenta: "#e4c8ff",
      brightCyan: "#bcf8fc",
      brightWhite: "#ffffff"
    },
    daylight: {
      background: "#fffdf8",
      foreground: "#172335",
      cursor: "#263d67",
      selectionBackground: "#abc7e2",
      black: "#172335",
      red: "#a11c29",
      green: "#16612f",
      yellow: "#825200",
      blue: "#164da5",
      magenta: "#7d2f89",
      cyan: "#11626e",
      white: "#e5e7eb",
      brightBlack: "#49586c",
      brightRed: "#b52f39",
      brightGreen: "#1c7136",
      brightYellow: "#966600",
      brightBlue: "#2858ae",
      brightMagenta: "#8d349a",
      brightCyan: "#167480",
      brightWhite: "#ffffff"
    },
    contrast: {
      background: "#000000",
      foreground: "#ffffff",
      cursor: "#ffffff",
      selectionBackground: "#555555",
      black: "#000000",
      red: "#ff7676",
      green: "#86ff9d",
      yellow: "#ffff85",
      blue: "#94b9ff",
      magenta: "#e6a2ff",
      cyan: "#8dffff",
      white: "#ffffff",
      brightBlack: "#aaaaaa",
      brightRed: "#ff9999",
      brightGreen: "#aaffb6",
      brightYellow: "#ffffae",
      brightBlue: "#b3cfff",
      brightMagenta: "#efc4ff",
      brightCyan: "#b2ffff",
      brightWhite: "#ffffff"
    }
  };
  let terminalTheme = loadPref("theme", "midnight");
  if (!palettes[terminalTheme]) terminalTheme = "midnight";
  let terminalFontSize = Math.min(20, Math.max(12, Number(loadPref("font-size", "15")) || 15));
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
  form.className = "ssh-connection-form";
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

  const terminalCard = node("div", "", "card border ssh-terminal-card");
  terminalCard.dataset.sshTheme = terminalTheme;
  terminalCard.style.setProperty("--ssh-font-size", terminalFontSize + "px");
  const terminalBody = node("div", "", "card-body p-0 ssh-terminal-body");
  const terminalHead = node(
    "div",
    "",
    "ssh-terminal-head d-flex flex-wrap justify-content-between align-items-center gap-2 px-4 py-3 border-bottom"
  );
  const transportStatus = node(
    "span",
    "",
    "bullet bullet-dot h-10px w-10px " + (socket?.connected ? "bg-success" : "bg-danger")
  );
  transportStatus.setAttribute(
    "aria-label",
    socket?.connected ? App.t("activity.realtime") : App.t("activity.offline")
  );
  const titleLine = node("div", "", "d-flex align-items-center gap-3");
  titleLine.append(node("div", App.t("frontend.admin_ssh.terminal"), "fw-bold"), transportStatus);
  const toolbar = node("div", "", "ssh-terminal-toolbar");
  const themeSelect = document.createElement("select");
  themeSelect.className = "form-select form-select-sm";
  themeSelect.setAttribute("aria-label", App.t("frontend.admin_ssh.terminal_theme"));
  for (const [name, label] of [
    ["midnight", App.t("frontend.admin_ssh.theme_midnight")],
    ["daylight", App.t("frontend.admin_ssh.theme_daylight")],
    ["contrast", App.t("frontend.admin_ssh.theme_contrast")]
  ]) {
    const option = node("option", label);
    option.value = name;
    themeSelect.append(option);
  }
  themeSelect.value = terminalTheme;
  const toolButton = (label, icon) => {
    const el = node("button", "", "btn btn-sm btn-light");
    el.type = "button";
    el.title = label;
    el.setAttribute("aria-label", el.title);
    const item = node("i", "", "ki-duotone ki-" + icon + " fs-5");
    el.append(item);
    return el;
  };
  const fontDown = toolButton(App.t("frontend.admin_ssh.font_smaller"), "minus");
  const fontUp = toolButton(App.t("frontend.admin_ssh.font_larger"), "plus");
  const copyButton = toolButton(App.t("frontend.admin_ssh.copy_output"), "copy");
  const clearButton = toolButton(App.t("frontend.admin_ssh.clear_output"), "trash");
  const expandButton = toolButton(App.t("frontend.admin_ssh.expand_terminal"), "arrows-circle");
  toolbar.append(themeSelect, fontDown, fontUp, copyButton, clearButton, expandButton);
  terminalHead.append(titleLine, toolbar);
  const terminal = node("pre", "", "ssh-terminal-output m-0");
  terminal.setAttribute("aria-label", App.t("frontend.admin_ssh.terminal"));
  terminal.setAttribute("role", "log");
  terminal.setAttribute("aria-live", "polite");
  terminal.style.fontSize = terminalFontSize + "px";
  terminal.style.backgroundColor = palettes[terminalTheme].background;
  terminal.style.color = palettes[terminalTheme].foreground;

  const commandForm = document.createElement("form");
  commandForm.className = "d-flex gap-2 p-4 border-top";
  const command = input("text", "");
  command.placeholder = App.t("frontend.admin_ssh.enter_a_command_and_press_enter");
  command.classList.add("ssh-terminal-command");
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
    if (value) {
      lastDimensions = "";
      fitTerminal();
      command.focus();
    }
  };
  const stripAnsi = value =>
    String(value || "")
      .replace(/\\u001b\\][^\\u0007]*(?:\\u0007|\\u001b\\\\)/g, "")
      .replace(/\\u001b\\[[0-?]*[ -/]*[@-~]/g, "")
      .replace(/\\r/g, "");

  const fitTerminal = () => {
    if (!terminalInstance || !terminalFit || !active()) return;
    try {
      terminalFit.fit();
      const cols = terminalInstance.cols;
      const rows = terminalInstance.rows;
      const dimensions = cols + ":" + rows;
      if (connected && cols && rows && lastDimensions !== dimensions) {
        lastDimensions = dimensions;
        socket?.emit("ssh:resize", { cols, rows });
      }
    } catch {
      // Collapsed tabs have no measurable size; ResizeObserver retries when shown.
    }
  };
  const append = value => {
    if (!active()) return;
    const chunk = String(value ?? "");
    if (!chunk) return;
    rawOutput = (rawOutput + chunk).slice(-200000);
    if (terminalInstance) {
      terminalInstance.write(chunk);
    } else {
      terminal.textContent = (terminal.textContent + stripAnsi(chunk)).slice(-200000);
      terminal.scrollTop = terminal.scrollHeight;
    }
  };
  const clearOutput = () => {
    rawOutput = "";
    if (terminalInstance) terminalInstance.clear();
    else terminal.textContent = "";
  };
  const loadVendor = () => {
    if (window.QuangitTerminalVendor) return Promise.resolve(window.QuangitTerminalVendor);
    if (window.__quangitSshVendorPromise) return window.__quangitSshVendorPromise;
    window.__quangitSshVendorPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/plugins/ssh-terminal/ssh-terminal.min.js";
      script.async = true;
      script.onload = () =>
        window.QuangitTerminalVendor ? resolve(window.QuangitTerminalVendor) : reject(new Error("xterm_missing"));
      script.onerror = () => reject(new Error("xterm_load_failed"));
      document.head.append(script);
    }).catch(error => {
      window.__quangitSshVendorPromise = null;
      throw error;
    });
    return window.__quangitSshVendorPromise;
  };
  const loadStyles = () => {
    for (const [id, href] of [
      ["quangit-ssh-xterm-css", "/plugins/ssh-terminal/xterm.css"],
      ["quangit-ssh-terminal-css", "/css/admin-ssh-terminal.css"]
    ]) {
      if (document.getElementById(id)) continue;
      const style = document.createElement("link");
      style.rel = "stylesheet";
      style.id = id;
      style.href = href;
      style.addEventListener("load", () => fitTerminal(), { once: true });
      document.head.append(style);
    }
  };
  const initializeTerminal = () => {
    loadStyles();
    loadVendor()
      .then(vendor => {
        if (!active()) return;
        const container = node("div", "", "ssh-terminal-output");
        container.setAttribute("aria-label", App.t("frontend.admin_ssh.terminal"));
        const instance = new vendor.Terminal({
          allowTransparency: false,
          cursorBlink: true,
          fontSize: terminalFontSize,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
          lineHeight: 1.25,
          minimumContrastRatio: 7,
          scrollback: 2500,
          theme: palettes[terminalTheme],
          convertEol: true
        });
        const fit = new vendor.FitAddon();
        instance.loadAddon(fit);
        instance.open(container);
        instance.onData(data => {
          if (!connected || !socket?.connected) return;
          for (let offset = 0; offset < data.length; offset += 4096)
            socket.emit("ssh:input", data.slice(offset, offset + 4096));
        });
        terminal.replaceWith(container);
        terminalInstance = instance;
        terminalFit = fit;
        if (rawOutput) instance.write(rawOutput);
        fitTerminal();
        terminalResizeObserver = new ResizeObserver(() => fitTerminal());
        terminalResizeObserver.observe(container);
      })
      .catch(() => {
        // An accessible, high-contrast plain text fallback remains usable offline.
      });
  };
  const setTheme = name => {
    if (!palettes[name]) return;
    terminalTheme = name;
    terminalCard.dataset.sshTheme = name;
    themeSelect.value = name;
    if (!terminalInstance) {
      terminal.style.backgroundColor = palettes[name].background;
      terminal.style.color = palettes[name].foreground;
    }
    savePref("theme", name);
    if (terminalInstance) terminalInstance.options.theme = palettes[name];
  };
  const updateFontSize = delta => {
    terminalFontSize = Math.min(20, Math.max(12, terminalFontSize + delta));
    terminalCard.style.setProperty("--ssh-font-size", terminalFontSize + "px");
    if (terminalInstance) terminalInstance.options.fontSize = terminalFontSize;
    savePref("font-size", terminalFontSize);
    fitTerminal();
  };
  themeSelect.addEventListener("change", () => setTheme(themeSelect.value));
  fontDown.addEventListener("click", () => updateFontSize(-1));
  fontUp.addEventListener("click", () => updateFontSize(1));
  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(stripAnsi(rawOutput));
      showNotice(App.t("frontend.admin_ssh.output_copied"));
    } catch {
      showNotice(App.t("frontend.admin_ssh.copy_unavailable"), true);
    }
  });
  clearButton.addEventListener("click", clearOutput);
  expandButton.addEventListener("click", () => {
    terminalCard.classList.toggle("ssh-terminal-expanded");
    expandButton.setAttribute("aria-pressed", String(terminalCard.classList.contains("ssh-terminal-expanded")));
    fitTerminal();
  });
  initializeTerminal();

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
    if (value.trim() === "clear") clearOutput();
    socket?.emit("ssh:input", value + "\n");
  });

  return () => {
    ended = true;
    clearTimeout(probeTimer);
    terminalResizeObserver?.disconnect();
    terminalInstance?.dispose();
    terminalInstance = null;
    socket?.emit("ssh:disconnect");
    socket?.off("connect", onSocketConnect);
    socket?.off("ssh:output", onOutput);
    socket?.off("ssh:state", onState);
    socket?.off("disconnect", onSocketDisconnect);
  };
};
