/** Admin SSH terminal. */
window.renderSshTerminal = (panel, vi) => {
  const t = (vn, en) => (vi ? vn : en);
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
  const active = () => !ended && panel.isConnected;

  const header = node("div", "", "d-flex flex-wrap justify-content-between align-items-start gap-3 mb-5");
  const heading = node("div");
  heading.append(node("h2", t("SSH Terminal", "SSH Terminal"), "fs-2 fw-bold mb-0"));
  const status = node("span", t("Chưa kết nối", "Disconnected"), "badge badge-light-secondary");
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
  left.append(
    field(t("Host", "Host"), host),
    field(t("Cổng", "Port"), port),
    field(t("Tên đăng nhập", "Username"), username),
    field(
      t("Host key fingerprint (khuyến nghị)", "Host key fingerprint (recommended)"),
      fingerprint,
      t(
        "Để trống ở lần đầu để xem fingerprint, sau đó dán lại giá trị này khi kết nối các lần sau.",
        "Leave blank on first connection to observe the fingerprint, then pin it for later connections."
      )
    )
  );

  const authType = document.createElement("select");
  authType.className = "form-select";
  for (const [value, label] of [
    ["password", t("Mật khẩu", "Password")],
    ["key", t("Private key", "Private key")]
  ]) {
    const opt = node("option", label);
    opt.value = value;
    authType.append(opt);
  }
  const password = input("password", "");
  const privateKey = textarea(7);
  privateKey.placeholder = "-----BEGIN OPENSSH PRIVATE KEY-----";
  const passphrase = input("password", "");
  const passwordWrap = field(t("Mật khẩu SSH", "SSH password"), password);
  const keyWrap = field(t("Private key", "Private key"), privateKey);
  const passphraseWrap = field(t("Passphrase của private key", "Private key passphrase"), passphrase);
  keyWrap.classList.add("d-none");
  passphraseWrap.classList.add("d-none");
  authType.addEventListener("change", () => {
    const keyMode = authType.value === "key";
    passwordWrap.classList.toggle("d-none", keyMode);
    keyWrap.classList.toggle("d-none", !keyMode);
    passphraseWrap.classList.toggle("d-none", !keyMode);
  });
  right.append(field(t("Xác thực", "Authentication"), authType), passwordWrap, keyWrap, passphraseWrap);
  grid.append(left, right);
  form.append(grid);

  const actionRow = node("div", "", "d-flex flex-wrap gap-2 mt-5");
  const connectButton = node("button", t("Kết nối SSH", "Connect SSH"), "btn btn-primary");
  connectButton.type = "submit";
  const disconnectButton = node("button", t("Ngắt kết nối", "Disconnect"), "btn btn-light-danger");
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
    socket?.connected ? t("Đã kết nối", "Connected") : t("Mất kết nối", "Disconnected")
  );
  terminalHead.append(node("div", t("Terminal", "Terminal"), "fw-bold"), transportStatus);
  const terminal = node("pre", "", "m-0 p-5 bg-dark text-light font-monospace overflow-auto");
  terminal.style.minHeight = "360px";
  terminal.style.maxHeight = "55vh";
  terminal.style.whiteSpace = "pre-wrap";
  terminal.style.wordBreak = "break-word";
  terminal.setAttribute("aria-live", "polite");

  const commandForm = document.createElement("form");
  commandForm.className = "d-flex gap-2 p-4 border-top";
  const command = input("text", "");
  command.placeholder = t("Nhập lệnh rồi nhấn Enter…", "Enter a command and press Enter…");
  command.disabled = true;
  const send = node("button", t("Gửi", "Send"), "btn btn-primary");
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
    status.textContent = value ? t("Đã kết nối", "Connected") : t("Chưa kết nối", "Disconnected");
    status.className = "badge " + (value ? "badge-light-success" : "badge-light-secondary");
    connectButton.disabled = value;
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
        ? t("Phiên SSH đã đóng do không hoạt động 30 phút.", "SSH session closed after 30 minutes of inactivity.")
        : state.reason === "remote_closed"
          ? t("Máy chủ SSH đã đóng kết nối.", "The SSH server closed the connection.")
          : t("Đã ngắt kết nối SSH.", "SSH disconnected.");
    showNotice(reason, state.reason !== "disconnected");
  };
  const onSocketConnect = () => {
    if (!active()) return;
    transportStatus.className = "bullet bullet-dot bg-success h-10px w-10px";
    transportStatus.setAttribute("aria-label", t("Đã kết nối", "Connected"));
  };
  const onSocketDisconnect = () => {
    if (!active()) return;
    transportStatus.className = "bullet bullet-dot bg-danger h-10px w-10px";
    transportStatus.setAttribute("aria-label", t("Mất kết nối", "Disconnected"));
    setConnected(false);
    showNotice(t("Kết nối đã ngắt; phiên SSH cũng được đóng.", "Connection lost; the SSH session was closed."), true);
  };

  socket?.on("connect", onSocketConnect);
  socket?.on("ssh:output", onOutput);
  socket?.on("ssh:state", onState);
  socket?.on("disconnect", onSocketDisconnect);

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!socket?.connected) return showNotice(t("Kết nối chưa sẵn sàng.", "Connection is not ready."), true);
    clearNotice();
    connectButton.disabled = true;
    append(t("\n[Đang kết nối SSH…]\n", "\n[Connecting SSH…]\n"));
    const payload = {
      host: host.value.trim(),
      port: Number(port.value),
      username: username.value.trim(),
      fingerprint: fingerprint.value.trim(),
      password: authType.value === "password" ? password.value : "",
      privateKey: authType.value === "key" ? privateKey.value : "",
      passphrase: authType.value === "key" ? passphrase.value : ""
    };
    socket.emit("ssh:connect", payload, result => {
      if (!active()) return;
      if (!result?.connected) {
        setConnected(false);
        connectButton.disabled = false;
        const messages = {
          authentication_failed: t("SSH từ chối xác thực.", "SSH authentication failed."),
          timeout: t("Kết nối SSH quá thời gian chờ.", "SSH connection timed out."),
          host_key_mismatch: t("Host key fingerprint không khớp.", "Host key fingerprint mismatch."),
          busy: t("Hãy chờ trước khi kết nối lại.", "Please wait before reconnecting."),
          forbidden: t("Bạn không có quyền sử dụng SSH.", "You are not allowed to use SSH.")
        };
        return showNotice(messages[result?.error] || t("Không thể kết nối SSH.", "Unable to connect SSH."), true);
      }
      observedFingerprint = result.fingerprint || "";
      setConnected(true);
      password.value = "";
      privateKey.value = "";
      passphrase.value = "";
      if (!fingerprint.value && observedFingerprint) fingerprint.value = observedFingerprint;
      append(
        t(
          "\n[Đã kết nối " + result.username + "@" + result.host + ":" + result.port + "]\n",
          "\n[Connected to " + result.username + "@" + result.host + ":" + result.port + "]\n"
        )
      );
      showNotice(
        observedFingerprint
          ? t("Đã kết nối. Host fingerprint: ", "Connected. Host fingerprint: ") + observedFingerprint
          : t("Đã kết nối SSH.", "SSH connected.")
      );
    });
  });

  disconnectButton.addEventListener("click", () => {
    socket?.emit("ssh:disconnect");
    setConnected(false);
    append(t("\n[Đã ngắt kết nối]\n", "\n[Disconnected]\n"));
    showNotice(t("Đã ngắt kết nối SSH.", "SSH disconnected."));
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
    socket?.emit("ssh:disconnect");
    socket?.off("connect", onSocketConnect);
    socket?.off("ssh:output", onOutput);
    socket?.off("ssh:state", onState);
    socket?.off("disconnect", onSocketDisconnect);
  };
};
