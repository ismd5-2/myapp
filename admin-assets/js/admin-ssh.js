/** Admin SSH terminal. */
window.renderSshTerminal = panel => {
  const node = (tag, text = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const field = (label, control) => {
    const wrap = node("label", "", "ssh-field");
    wrap.append(node("span", label, "form-label fw-semibold"), control);
    return wrap;
  };
  const input = (type, value = "") => {
    const el = document.createElement("input");
    el.type = type;
    el.spellcheck = false;
    el.autocapitalize = "off";
    el.setAttribute("autocorrect", "off");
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
  let connecting = false;
  let probing = false;
  let trusting = false;
  let connectedAt, clock, searchTimer;
  let search = null;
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
      return window.localStorage.getItem("admin-ssh:" + name) || fallback;
    } catch {
      return fallback;
    }
  };
  const savePref = (name, value) => {
    try {
      window.localStorage.setItem("admin-ssh:" + name, String(value));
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
  if (!Object.hasOwn(palettes, terminalTheme)) terminalTheme = "midnight";
  let terminalFontSize = Math.min(20, Math.max(12, Number(loadPref("font-size", "15")) || 15));
  const targetId = () => host.value.trim().toLowerCase() + ":" + Number(port.value);
  const active = () => !ended && workspace.isConnected;

  const workspace = node("section", "", "ssh-workspace");
  const icon = name => {
    const item = node("i", "", "ki-outline ki-" + name);
    item.setAttribute("aria-hidden", "true");
    return item;
  };
  const button = (label, cls, glyph) => {
    const el = node("button", label, "btn btn-sm " + cls);
    el.type = "button";
    if (glyph) el.prepend(icon(glyph));
    return el;
  };
  const describe = (el, label) => {
    el.title = label;
    el.setAttribute("aria-label", label);
  };
  const toolButton = (label, glyph) => {
    const el = button("", "btn-icon btn-light ssh-tool", glyph);
    describe(el, label);
    return el;
  };
  const header = node("div", "", "ssh-heading");
  const heading = node("h2", App.t("admin.ssh"), "fs-2 fw-bold mb-0");
  const brand = node("span", "", "ssh-mark");
  brand.append(icon("code"));
  const status = node("span", "", "badge");
  status.setAttribute("role", "status");
  header.append(brand, heading, status);

  const layout = node("div", "", "ssh-layout");
  const card = node("section", "", "card ssh-connect-card");
  const form = node("form", "", "ssh-connection-form");
  form.autocomplete = "off";
  const serverTitle = node("h3", App.t("frontend.admin_ssh.connection"), "fs-5 mb-0");
  serverTitle.prepend(icon("screen"));
  const host = input("text", "host.docker.internal");
  host.placeholder = "server.example.com / 192.0.2.10";
  const port = input("number", "22");
  port.min = "1";
  port.max = "65535";
  const username = input("text", "root");
  for (const el of [host, username, port]) el.required = true;
  const target = node("div", "", "ssh-target");
  target.append(field(App.t("frontend.admin_ssh.host"), host), field(App.t("frontend.admin_ssh.port"), port));

  const authType = node("select", "", "form-select");
  for (const [value, label] of [
    ["password", App.t("setup.password")],
    ["key", App.t("frontend.admin_ssh.private_key")]
  ]) {
    const opt = node("option", label);
    opt.value = value;
    authType.append(opt);
  }
  const identity = node("div", "", "ssh-identity");
  identity.append(
    field(App.t("setup.username"), username),
    field(App.t("frontend.admin_ssh.authentication"), authType)
  );
  const password = input("password");
  const privateKey = textarea(4);
  privateKey.placeholder = "-----BEGIN OPENSSH PRIVATE KEY-----";
  privateKey.spellcheck = false;
  privateKey.autocapitalize = "off";
  const passphrase = input("password");
  const passwordWrap = field(App.t("frontend.admin_ssh.ssh_password"), password);
  const keyWrap = field(App.t("frontend.admin_ssh.private_key"), privateKey);
  const passphraseWrap = field(App.t("frontend.admin_ssh.private_key_passphrase"), passphrase);
  const clearCredentials = () => {
    password.value = privateKey.value = passphrase.value = "";
  };
  const selectAuth = () => {
    const keyMode = authType.value === "key";
    passwordWrap.hidden = keyMode;
    keyWrap.hidden = passphraseWrap.hidden = !keyMode;
    password.required = !keyMode;
    privateKey.required = keyMode;
    clearCredentials();
  };
  authType.addEventListener("change", selectAuth);
  selectAuth();

  const proof = node("section", "", "ssh-proof");
  const proofHead = node("div", "", "ssh-proof-head");
  const proofStatus = node("strong");
  proofStatus.setAttribute("role", "status");
  const probeButton = button(App.t("frontend.admin_ssh.probe"), "btn-light-primary ssh-probe");
  proofHead.append(proofStatus, probeButton);
  const proofHint = node("div", "", "ssh-hint");
  const fingerprintWrap = node("div", "", "ssh-fingerprint");
  const fingerprint = node("code");
  fingerprint.setAttribute("aria-label", App.t("frontend.admin_ssh.host_key_fingerprint_recommended"));
  const copyKey = toolButton(App.t("frontend.admin_ssh.copy_key"), "copy");
  fingerprintWrap.append(fingerprint, copyKey);
  const trustPanel = node("div", "", "ssh-trust");
  const trustHint = node("div", "", "mb-3");
  const trustLabel = node("label", "", "form-check form-check-custom mb-3");
  const trustCheckbox = input("checkbox");
  trustCheckbox.className = "form-check-input me-2";
  const trustText = node("span", App.t("frontend.admin_ssh.verify_externally"), "form-check-label");
  trustLabel.append(trustCheckbox, trustText);
  const trustButton = button(App.t("frontend.admin_ssh.trust_key"), "btn-warning w-100");
  trustPanel.append(trustHint, trustLabel, trustButton);
  proof.append(proofHead, proofHint, fingerprintWrap, trustPanel);
  const showProof = (label, hint = "", tone = "default") => {
    proof.dataset.tone = tone;
    proofStatus.replaceChildren(icon(tone === "verified" ? "shield-tick" : "shield"), label);
    proofHint.textContent = hint;
    proofHint.hidden = !hint;
    fingerprint.textContent = observedFingerprint;
    fingerprintWrap.hidden = !observedFingerprint;
  };
  const connectButton = button(App.t("frontend.admin_ssh.connect_ssh"), "btn-primary w-100 ssh-submit", "exit-right");
  connectButton.type = "submit";
  form.append(serverTitle, target, identity, passwordWrap, keyWrap, passphraseWrap, proof, connectButton);
  card.append(form);

  const terminalCard = node("section", "", "card ssh-terminal-card");
  terminalCard.dataset.sshTheme = terminalTheme;
  terminalCard.style.setProperty("--ssh-font-size", terminalFontSize + "px");
  const terminalBody = node("div", "", "ssh-terminal-body");
  const terminalHead = node("div", "", "ssh-terminal-head");
  const transportStatus = node("span", "", "bullet bullet-dot h-10px w-10px");
  const setTransport = () => {
    transportStatus.classList.toggle("bg-success", !!socket?.connected);
    transportStatus.classList.toggle("bg-danger", !socket?.connected);
    describe(transportStatus, socket?.connected ? App.t("activity.realtime") : App.t("activity.offline"));
  };
  setTransport();
  const titleLine = node("div", "", "ssh-terminal-title");
  const sessionName = node("strong", App.t("frontend.admin_ssh.terminal"));
  const duration = node("span", "", "ssh-duration");
  duration.setAttribute("aria-label", App.t("frontend.admin_ssh.session_time"));
  const dimensions = node("span", "", "ssh-dimensions");
  const disconnectButton = button(
    App.t("frontend.admin_ssh.disconnect"),
    "btn-light-danger ssh-disconnect",
    "disconnect"
  );
  describe(disconnectButton, App.t("frontend.admin_ssh.disconnect"));
  titleLine.append(transportStatus, sessionName, duration, dimensions, disconnectButton);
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
  const fontDown = toolButton(App.t("frontend.admin_ssh.font_smaller"), "minus");
  const fontUp = toolButton(App.t("frontend.admin_ssh.font_larger"), "plus");
  const fontSize = node("span", String(terminalFontSize));
  const fontControls = node("div", "", "ssh-font");
  fontControls.append(fontDown, fontSize, fontUp);
  const findButton = toolButton(App.t("frontend.admin_ssh.find"), "magnifier");
  findButton.disabled = true;
  findButton.setAttribute("aria-expanded", "false");
  const copyButton = toolButton(App.t("frontend.admin_ssh.copy_output"), "copy");
  const clearButton = toolButton(App.t("frontend.admin_ssh.clear_output"), "trash");
  const expandButton = toolButton(App.t("frontend.admin_ssh.expand_terminal"), "arrow-two-diagonals");
  expandButton.setAttribute("aria-pressed", "false");
  const tools = node("div", "", "ssh-tools");
  tools.append(findButton, copyButton, clearButton, expandButton);
  toolbar.append(themeSelect, fontControls, tools);
  terminalHead.append(titleLine, toolbar);

  const findBar = node("div", "", "ssh-find");
  findBar.hidden = true;
  const query = input("search");
  query.placeholder = App.t("frontend.admin_ssh.find");
  query.setAttribute("aria-label", query.placeholder);
  query.maxLength = 160;
  const matches = node("small");
  matches.setAttribute("role", "status");
  const previous = toolButton(App.t("frontend.admin_ssh.previous"), "arrow-up");
  const next = toolButton(App.t("frontend.admin_ssh.next"), "arrow-down");
  const closeFind = toolButton(App.t("frontend.admin_ssh.close_find"), "cross");
  findBar.append(query, matches, previous, next, closeFind);

  const screen = node("div", "", "ssh-screen");
  const terminal = node("pre", "", "ssh-terminal-output m-0");
  terminal.setAttribute("aria-label", App.t("frontend.admin_ssh.terminal"));
  terminal.setAttribute("role", "log");
  const empty = node("div", "", "ssh-empty");
  empty.append(
    icon("message-programming"),
    node("strong", App.t("frontend.admin_ssh.waiting")),
    node("span", App.t("frontend.admin_ssh.start_hint"))
  );
  const bottom = toolButton(App.t("frontend.admin_ssh.scroll_bottom"), "arrow-down");
  bottom.classList.add("ssh-bottom");
  bottom.hidden = true;
  screen.append(terminal, empty, bottom);

  const keyBar = node("div", "", "ssh-keys");
  keyBar.setAttribute("role", "group");
  keyBar.setAttribute("aria-label", App.t("frontend.admin_ssh.keys"));
  const keys = [
    ["Ctrl+C", "\x03"],
    ["Esc", "\x1b"],
    ["Tab", "\t"],
    ["←", "\x1b[D"],
    ["↑", "\x1b[A"],
    ["↓", "\x1b[B"],
    ["→", "\x1b[C"],
    ["Enter", "\r"]
  ];
  for (const [label, data] of keys) {
    const key = button(label, "btn-light");
    key.addEventListener("mousedown", event => event.preventDefault());
    key.addEventListener("click", () => sendInput(data));
    keyBar.append(key);
  }
  const commandForm = node("form", "", "ssh-command-form");
  const command = input("text");
  command.placeholder = App.t("frontend.admin_ssh.enter_a_command_and_press_enter");
  command.setAttribute("aria-label", command.placeholder);
  command.classList.add("ssh-terminal-command");
  command.enterKeyHint = "send";
  const send = button(App.t("frontend.admin_ssh.send"), "btn-primary");
  send.type = "submit";
  const snippets = App.actionMenu(
    ["hostname", "whoami", "pwd", "uptime", "df -h", "free -h"].map(label => ({
      label,
      action: () => {
        if (!connected || !active() || !socket?.connected || command.value) return;
        window.bootstrap?.Dropdown?.getInstance(snippetsToggle)?.hide();
        command.value = label;
        command.focus();
        refreshCommand();
      }
    })),
    { label: App.t("frontend.admin_ssh.snippets"), fixed: true }
  );
  const snippetsToggle = snippets.querySelector("button");
  snippetsToggle.classList.add("ssh-snippets");
  describe(snippetsToggle, App.t("frontend.admin_ssh.snippet_hint"));
  snippetsToggle.prepend(icon("code"));
  commandForm.append(snippets, command, send);
  terminalBody.append(terminalHead, findBar, screen, keyBar, commandForm);
  terminalCard.append(terminalBody);
  layout.append(card, terminalCard);
  workspace.append(header, layout);
  panel.replaceChildren(workspace);

  const showNotice = (message, error = false) => {
    if (active()) App.toast(message, error);
  };
  const refreshCommand = () => {
    if (!connected) window.bootstrap?.Dropdown?.getInstance(snippetsToggle)?.hide();
    snippetsToggle.disabled = !connected || !!command.value;
    send.disabled = !connected || !command.value;
  };
  command.addEventListener("input", refreshCommand);
  const updateDuration = () => {
    const seconds = Math.floor((performance.now() - connectedAt) / 1000);
    duration.textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map(n => String(n).padStart(2, "0"))
      .join(":");
  };
  const updateControls = () => {
    const locked = connected || connecting;
    const waiting = App.t("frontend.admin_ssh.connecting");
    status.textContent = connected
      ? App.t("frontend.admin_ssh.online")
      : connecting
        ? waiting
        : App.t("frontend.admin_ssh.disconnected");
    status.className = "badge badge-light-" + (connected ? "success" : connecting ? "primary" : "secondary");
    card.hidden = connected;
    workspace.classList.toggle("ssh-online", connected);
    for (const el of [host, port, username, authType, password, privateKey, passphrase]) el.disabled = locked;
    connectButton.disabled = locked || !verified || !socket?.connected;
    connectButton.lastChild.textContent = connecting ? waiting : App.t("frontend.admin_ssh.connect_ssh");
    probeButton.disabled = locked || probing || trusting || !socket?.connected;
    probeButton.textContent = probing ? App.t("frontend.admin_ssh.probing") : App.t("frontend.admin_ssh.probe");
    trustCheckbox.disabled = locked || trusting;
    trustButton.disabled = locked || trusting || !trustCheckbox.checked || managedKey;
    disconnectButton.hidden = duration.hidden = keyBar.hidden = !connected;
    command.disabled = !connected;
    if (terminalInstance) terminalInstance.options.disableStdin = !connected;
    refreshCommand();
  };
  const setConnected = value => {
    connecting = false;
    connected = value;
    command.value = "";
    clearCredentials();
    clearInterval(clock);
    updateControls();
    if (connected) {
      connectedAt = performance.now();
      updateDuration();
      clock = setInterval(updateDuration, 1000);
      lastDimensions = "";
      fitTerminal();
      if (window.matchMedia("(pointer: fine)").matches) terminalInstance?.focus();
    } else {
      closeSearch();
      setExpanded(false);
    }
  };
  const stripAnsi = value =>
    value
      .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, "")
      .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
      .replace(/\r/g, "");

  const fitTerminal = () => {
    if (!terminalInstance || !terminalFit || !active() || !screen.clientWidth) return;
    terminalFit.fit();
    const { cols, rows } = terminalInstance;
    const size = cols + " × " + rows;
    dimensions.textContent = size;
    if (connected && socket?.connected && cols && rows && lastDimensions !== size) {
      lastDimensions = size;
      socket.emit("ssh:resize", { cols, rows });
    }
  };
  const append = value => {
    if (!active()) return;
    const chunk = String(value ?? "");
    if (!chunk) return;
    empty.hidden = true;
    if (terminalInstance) {
      terminalInstance.write(chunk);
    } else {
      rawOutput = (rawOutput + chunk).slice(-200000);
      terminal.textContent = stripAnsi(rawOutput);
      terminal.scrollTop = terminal.scrollHeight;
    }
  };
  const sendInput = data => {
    if (!active() || !connected || !socket?.connected) return;
    // Each socket frame must fit the server's 8192-byte cap, even for UTF-8 pastes.
    for (let i = 0; i < data.length;) {
      let end = Math.min(data.length, i + 2048);
      if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1])) end--;
      socket.emit("ssh:input", data.slice(i, end));
      i = end;
    }
  };
  const clearOutput = () => {
    closeSearch();
    rawOutput = terminal.textContent = "";
    terminalInstance?.clear();
    bottom.hidden = true;
  };

  const closeSearch = () => {
    if (findBar.hidden) return;
    clearTimeout(searchTimer);
    search?.clearDecorations();
    terminalInstance?.clearSelection();
    findBar.hidden = true;
    query.value = matches.textContent = "";
    findButton.setAttribute("aria-expanded", "false");
    fitTerminal();
  };
  const toggleSearch = () => {
    if (!search) return;
    if (!findBar.hidden) {
      closeSearch();
      findButton.focus();
      return;
    }
    findBar.hidden = false;
    findButton.setAttribute("aria-expanded", "true");
    fitTerminal();
    query.focus();
  };
  const find = (backwards, incremental = false) => {
    clearTimeout(searchTimer);
    if (!query.value) {
      search.clearDecorations();
      terminalInstance.clearSelection();
      matches.textContent = "";
      return;
    }
    const options = {
      incremental,
      decorations: {
        matchBorder: "#f59e0b",
        matchOverviewRuler: "#f59e0b",
        activeMatchBorder: "#3b82f6",
        activeMatchColorOverviewRuler: "#3b82f6"
      }
    };
    if (backwards) search.findPrevious(query.value, options);
    else search.findNext(query.value, options);
  };
  query.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => find(false, true), 120);
  });
  query.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    find(event.shiftKey);
  });
  findButton.addEventListener("click", toggleSearch);
  closeFind.addEventListener("click", toggleSearch);
  previous.addEventListener("click", () => find(true));
  next.addEventListener("click", () => find(false));
  bottom.addEventListener("click", () => terminalInstance.scrollToBottom());

  const viewport = window.visualViewport;
  const resizeExpanded = () => {
    if (!terminalCard.classList.contains("ssh-terminal-expanded")) return;
    terminalCard.style.setProperty("--ssh-top", (viewport?.offsetTop || 0) + "px");
    const height = viewport?.height || window.innerHeight;
    terminalCard.style.setProperty("--ssh-height", height + "px");
    terminalCard.classList.toggle("ssh-compact", height < 500);
  };
  const setExpanded = value => {
    if (terminalCard.classList.contains("ssh-terminal-expanded") === value) return;
    terminalCard.classList.toggle("ssh-terminal-expanded", value);
    expandButton.setAttribute("aria-pressed", String(value));
    document.body.classList.toggle("ssh-expanded-open", value);
    if (value) {
      resizeExpanded();
      viewport?.addEventListener("resize", resizeExpanded);
      viewport?.addEventListener("scroll", resizeExpanded);
    } else {
      terminalCard.classList.remove("ssh-compact");
      viewport?.removeEventListener("resize", resizeExpanded);
      viewport?.removeEventListener("scroll", resizeExpanded);
    }
    fitTerminal();
  };
  expandButton.addEventListener("click", () => setExpanded(!terminalCard.classList.contains("ssh-terminal-expanded")));
  terminalCard.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "f" && search) {
      event.preventDefault();
      if (findBar.hidden) toggleSearch();
      else query.select();
    }
    if (event.key !== "Escape" || event.target.closest(".xterm, .app-action-menu")) return;
    if (!findBar.hidden) toggleSearch();
    else setExpanded(false);
  });
  const loadVendor = () => {
    if (window.ISMD5TerminalVendor) return Promise.resolve(window.ISMD5TerminalVendor);
    if (window.__adminSshVendorPromise) return window.__adminSshVendorPromise;
    window.__adminSshVendorPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/plugins/ssh-terminal/ssh-terminal.min.js?v=2";
      script.async = true;
      script.onload = () =>
        window.ISMD5TerminalVendor ? resolve(window.ISMD5TerminalVendor) : reject(new Error("xterm_missing"));
      script.onerror = () => reject(new Error("xterm_load_failed"));
      document.head.append(script);
    }).catch(error => {
      window.__adminSshVendorPromise = null;
      throw error;
    });
    return window.__adminSshVendorPromise;
  };
  const loadStyles = () => {
    for (const [id, href] of [
      ["admin-ssh-xterm-css", "/plugins/ssh-terminal/xterm.css"],
      ["admin-ssh-terminal-css", "/api/admin/assets/css/admin-ssh-terminal.css?v=2"]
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
          allowProposedApi: true, // Required by the pinned xterm search decorations API.
          disableStdin: !connected,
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
        terminal.replaceWith(container);
        terminalInstance = instance;
        instance.open(container);
        terminalFit = fit;
        instance.onData(sendInput);
        instance.onScroll(() => {
          const buffer = instance.buffer.active;
          bottom.hidden = buffer.viewportY >= buffer.baseY;
        });
        instance.onSelectionChange(() => {
          describe(
            copyButton,
            instance.hasSelection()
              ? App.t("frontend.admin_ssh.copy_selection")
              : App.t("frontend.admin_ssh.copy_output")
          );
        });
        instance.attachCustomKeyEventHandler(
          event => !(event.shiftKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f")
        );
        if (vendor.SearchAddon) {
          search = new vendor.SearchAddon({ highlightLimit: 500 });
          instance.loadAddon(search);
          search.onDidChangeResults(({ resultIndex, resultCount }) => {
            if (findBar.hidden || !query.value) return;
            matches.textContent = resultCount >= 500 ? "500+" : resultIndex + 1 + "/" + resultCount;
          });
          findButton.disabled = false;
        }
        fitTerminal();
        if (rawOutput) instance.write(rawOutput);
        rawOutput = terminal.textContent = "";
        terminalResizeObserver = new ResizeObserver(fitTerminal);
        terminalResizeObserver.observe(container);
      })
      .catch(() => {
        // Plain text and the command form stay usable if the vendor fails to load.
        if (!active()) return;
        terminalInstance?.element?.parentElement?.replaceWith(terminal);
        terminalInstance?.dispose();
        terminalInstance = terminalFit = search = null;
        findButton.disabled = true;
        showNotice(App.t("frontend.admin_ssh.plain_text"), true);
      });
  };
  const setTheme = name => {
    if (!Object.hasOwn(palettes, name)) return;
    terminalTheme = name;
    terminalCard.dataset.sshTheme = name;
    savePref("theme", name);
    if (terminalInstance) terminalInstance.options.theme = palettes[name];
  };
  const updateFontSize = delta => {
    terminalFontSize = Math.min(20, Math.max(12, terminalFontSize + delta));
    fontSize.textContent = String(terminalFontSize);
    fontDown.disabled = terminalFontSize <= 12;
    fontUp.disabled = terminalFontSize >= 20;
    terminalCard.style.setProperty("--ssh-font-size", terminalFontSize + "px");
    if (terminalInstance) terminalInstance.options.fontSize = terminalFontSize;
    if (delta) savePref("font-size", terminalFontSize);
    fitTerminal();
  };
  themeSelect.addEventListener("change", () => setTheme(themeSelect.value));
  fontDown.addEventListener("click", () => updateFontSize(-1));
  fontUp.addEventListener("click", () => updateFontSize(1));
  const copy = async (text, success) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showNotice(success);
    } catch {
      showNotice(App.t("frontend.admin_ssh.copy_unavailable"), true);
    }
  };
  copyKey.addEventListener("click", () => copy(observedFingerprint, App.t("frontend.admin_ssh.key_copied")));
  copyButton.addEventListener("click", () => {
    const selection = terminalInstance?.getSelection();
    if (selection) return copy(selection, App.t("frontend.admin_ssh.selection_copied"));
    const buffer = terminalInstance?.buffer.active;
    if (!buffer) return copy(terminal.textContent, App.t("frontend.admin_ssh.output_copied"));
    const lines = [];
    for (let i = 0; i < buffer.length; i++) {
      const line = buffer.getLine(i);
      if (i && !line.isWrapped) lines.push("\n");
      lines.push(line.translateToString(!buffer.getLine(i + 1)?.isWrapped));
    }
    copy(lines.join("").trimEnd(), App.t("frontend.admin_ssh.output_copied"));
  });
  clearButton.addEventListener("click", clearOutput);
  updateFontSize(0);
  initializeTerminal();

  const request = (name, payload, done) => {
    socket.timeout(20000).emit(name, payload, (error, result) => {
      if (active() && socket.connected) done(error ? { error: "timeout" } : result);
    });
  };
  const resetProof = () => {
    clearTimeout(probeTimer);
    probeGeneration++;
    probing = trusting = verified = changedKey = managedKey = false;
    selectedTarget = observedFingerprint = "";
    trustCheckbox.checked = false;
    trustPanel.hidden = true;
    showProof(
      App.t("frontend.admin_ssh.key_pending"),
      App.t("frontend.admin_ssh.leave_blank_on_first_connection_to_observe_the_fingerprint_then_p")
    );
    updateControls();
  };
  const probeMessage = error => {
    const messages = {
      busy: App.t("frontend.admin_ssh.please_wait_before_reconnecting"),
      forbidden: App.t("frontend.admin_ssh.you_are_not_allowed_to_use_ssh"),
      timeout: App.t("frontend.admin_ssh.ssh_connection_timed_out")
    };
    return messages[error] || App.t("frontend.admin_ssh.probe_failed");
  };
  const validTarget = () => /^[a-zA-Z0-9._:\-\[\]]{1,253}$/.test(host.value.trim()) && port.validity.valid;
  const probeHost = (retry = true) => {
    if (!active() || connected || connecting || probing || trusting || !socket?.connected) return;
    if (!validTarget()) return showNotice(App.t("frontend.admin_ssh.invalid_host"), true);
    resetProof();
    const requested = targetId();
    const generation = probeGeneration;
    probing = true;
    showProof(App.t("frontend.admin_ssh.probing"));
    updateControls();
    request("ssh:probe", { host: host.value.trim(), port: Number(port.value) }, result => {
      if (generation !== probeGeneration || requested !== targetId()) return;
      probing = false;
      if (!result?.fingerprint) {
        if (result?.error === "busy" && retry) {
          probeTimer = setTimeout(() => probeHost(false), 1600);
          return;
        }
        showProof(App.t("frontend.admin_ssh.key_pending"), probeMessage(result?.error), "danger");
        updateControls();
        return;
      }
      observedFingerprint = result.fingerprint;
      selectedTarget = requested;
      changedKey = Boolean(result.changed);
      managedKey = result.source === "managed";
      verified = Boolean(result.verified && !changedKey);
      trustPanel.hidden = verified || managedKey;
      if (verified) {
        showProof(
          managedKey ? App.t("frontend.admin_ssh.managed_key") : App.t("frontend.admin_ssh.key_verified"),
          "",
          "verified"
        );
      } else if (managedKey) {
        showProof(App.t("frontend.admin_ssh.key_mismatch"), App.t("frontend.admin_ssh.managed_mismatch"), "danger");
      } else {
        showProof(
          changedKey ? App.t("frontend.admin_ssh.key_mismatch") : App.t("frontend.admin_ssh.key_review"),
          "",
          changedKey ? "danger" : "warning"
        );
        trustHint.textContent = changedKey
          ? App.t("frontend.admin_ssh.changed_warning") + " " + result.trustedFingerprint
          : App.t("frontend.admin_ssh.first_use_warning");
      }
      updateControls();
    });
  };
  const scheduleProbe = () => {
    clearCredentials();
    resetProof();
    if (validTarget()) probeTimer = setTimeout(probeHost, 800);
  };
  host.addEventListener("input", scheduleProbe);
  port.addEventListener("input", scheduleProbe);
  probeButton.addEventListener("click", () => probeHost());
  trustCheckbox.addEventListener("change", updateControls);
  trustButton.addEventListener("click", () => {
    if (
      !active() ||
      !socket?.connected ||
      trusting ||
      !trustCheckbox.checked ||
      !observedFingerprint ||
      verified ||
      selectedTarget !== targetId() ||
      managedKey
    )
      return;
    const generation = probeGeneration;
    trusting = true;
    updateControls();
    request(
      "ssh:trust",
      {
        host: host.value.trim(),
        port: Number(port.value),
        fingerprint: observedFingerprint,
        confirmed: true,
        replace: changedKey
      },
      result => {
        if (generation !== probeGeneration || selectedTarget !== targetId()) return;
        trusting = false;
        if (!result?.verified || result.fingerprint !== observedFingerprint) {
          resetProof();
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
        trustPanel.hidden = true;
        showProof(App.t("frontend.admin_ssh.key_verified"), "", "verified");
        updateControls();
        showNotice(App.t("frontend.admin_ssh.trusted_saved"));
      }
    );
  });

  const onOutput = value => {
    if (connected || connecting) append(value);
  };
  const onState = state => {
    if (!active() || !connected || state?.connected !== false) return;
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
    setTransport();
    resetProof();
  };
  const onSocketDisconnect = () => {
    if (!active()) return;
    setTransport();
    const wasOpen = connected || connecting;
    setConnected(false);
    resetProof();
    if (wasOpen) showNotice(App.t("frontend.admin_ssh.connection_lost_the_ssh_session_was_closed"), true);
  };
  socket?.on("connect", onSocketConnect);
  socket?.on("ssh:output", onOutput);
  socket?.on("ssh:state", onState);
  socket?.on("disconnect", onSocketDisconnect);
  resetProof();

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!active() || connecting || connected) return;
    if (!socket?.connected) return showNotice(App.t("frontend.admin_ssh.connection_is_not_ready"), true);
    if (!verified || selectedTarget !== targetId() || !observedFingerprint)
      return showNotice(App.t("frontend.admin_ssh.unverified_key"), true);
    const generation = probeGeneration;
    connecting = true;
    updateControls();
    clearOutput();
    terminalInstance?.reset();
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
    clearCredentials();
    request("ssh:connect", payload, result => {
      if (!connecting || generation !== probeGeneration) return;
      if (!result?.connected) {
        if (result?.error === "timeout") socket.emit("ssh:disconnect");
        setConnected(false);
        if (result?.error === "host_key_mismatch") resetProof();
        const messages = {
          authentication_failed: App.t("frontend.admin_ssh.ssh_authentication_failed"),
          timeout: App.t("frontend.admin_ssh.ssh_connection_timed_out"),
          host_key_mismatch: App.t("frontend.admin_ssh.host_key_fingerprint_mismatch"),
          busy: App.t("frontend.admin_ssh.please_wait_before_reconnecting"),
          forbidden: App.t("frontend.admin_ssh.you_are_not_allowed_to_use_ssh")
        };
        const message = messages[result?.error] || App.t("frontend.admin_ssh.unable_to_connect_ssh");
        append(message + "\r\n");
        return showNotice(message, true);
      }
      sessionName.textContent = result.username + "@" + result.host + ":" + result.port;
      sessionName.title = sessionName.textContent;
      setConnected(true);
      append(
        App.t("frontend.admin_ssh.connected_to", { username: result.username, host: result.host, port: result.port })
      );
      showNotice(App.t("frontend.admin_ssh.ssh_connected"));
    });
  });

  disconnectButton.addEventListener("click", () => {
    if (!connected) return;
    if (socket?.connected) socket.emit("ssh:disconnect");
    setConnected(false);
    append(App.t("frontend.admin_ssh.disconnected_2"));
    showNotice(App.t("frontend.admin_ssh.ssh_disconnected"));
  });

  commandForm.addEventListener("submit", event => {
    event.preventDefault();
    if (!connected || !socket?.connected || !command.value) return;
    const value = command.value;
    command.value = "";
    refreshCommand();
    if (value.trim() === "clear") clearOutput();
    sendInput(value + "\n");
  });

  return () => {
    ended = true;
    clearTimeout(probeTimer);
    clearTimeout(searchTimer);
    clearInterval(clock);
    setExpanded(false);
    clearCredentials();
    command.value = query.value = rawOutput = "";
    const dropdown = window.bootstrap?.Dropdown?.getInstance(snippetsToggle);
    dropdown?.hide();
    dropdown?.dispose();
    terminalResizeObserver?.disconnect();
    // xterm 5.5 schedules a viewport sync on the frame after reset. Drain any
    // queued output before releasing that renderer, even on an immediate tab change.
    const renderer = terminalInstance;
    terminalInstance = null;
    renderer?.write("", () => requestAnimationFrame(() => renderer.dispose()));
    if ((connected || connecting) && socket?.connected) socket.emit("ssh:disconnect");
    socket?.off("connect", onSocketConnect);
    socket?.off("ssh:output", onOutput);
    socket?.off("ssh:state", onState);
    socket?.off("disconnect", onSocketDisconnect);
  };
};
