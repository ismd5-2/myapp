"use strict";
// The native input owns editing, autofill, validation and the submitted value.
(() => {
  const App = (window.App ||= {});
  if (App.otp) return;

  function mount(input, mode = "numeric") {
    if (input.closest(".app-otp")) return;
    const controller = new AbortController();
    const { signal } = controller;
    const originalMode = input.getAttribute("inputmode");
    const root = document.createElement("span");
    root.className = "app-otp";
    const track = document.createElement("span");
    track.className = "app-otp-track";
    const cells = document.createElement("span");
    cells.className = "app-otp-cells";
    cells.setAttribute("aria-hidden", "true");
    const slots = Array.from({ length: 6 }, () => document.createElement("span"));
    cells.append(...slots);
    input.before(root);
    root.append(track);
    track.append(input, cells);
    const toggle = document.createElement("button");
    if (mode === "recovery") {
      toggle.type = "button";
      toggle.className = "btn btn-link btn-sm app-otp-switch";
      root.append(toggle);
    }
    let recovery = false;

    function render() {
      const value = input.value;
      // Providers may issue longer codes. Never discard a pasted recovery code.
      const plain = recovery || !/^[0-9]{0,6}$/.test(value);
      root.classList.toggle("app-otp-plain", plain);
      const keyboard = plain ? "text" : "numeric";
      if (input.inputMode !== keyboard) input.inputMode = keyboard;
      if (mode === "recovery") {
        const caption = App.t(plain ? "auth.use_authenticator_code" : "auth.use_recovery_code");
        if (toggle.textContent !== caption) toggle.textContent = caption;
      }
      const start = input.selectionStart ?? value.length;
      const end = input.selectionEnd ?? start;
      slots.forEach((slot, i) => {
        const digit = plain || !value[i] ? "" : input.type === "password" ? "•" : value[i];
        if (slot.textContent !== digit) slot.textContent = digit;
        slot.classList.toggle("active", start === end ? i === Math.min(start, 5) : i >= start && i < end);
      });
    }

    function reset() {
      if (!input.value) recovery = false;
      render();
    }
    toggle.addEventListener(
      "click",
      () => {
        recovery = !root.classList.contains("app-otp-plain");
        input.value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus();
      },
      { signal }
    );
    input.addEventListener(
      "input",
      event => {
        if (event.isComposing) return;
        if (mode === "recovery" && !recovery && /^[0-9\s-]+$/.test(input.value)) {
          const digits = input.value.replace(/[\s-]/g, "");
          if (digits.length === 6 && digits !== input.value) input.value = digits;
        }
        if (mode === "numeric" && /[^0-9]/.test(input.value)) {
          const pos = input.value.slice(0, input.selectionStart).replace(/[^0-9]/g, "").length;
          input.value = input.value.replace(/[^0-9]/g, "");
          input.setSelectionRange(pos, pos);
        }
        render();
      },
      { signal }
    );
    input.addEventListener(
      "paste",
      event => {
        if (recovery || input.readOnly || !event.clipboardData) return;
        const value = event.clipboardData.getData("text").trim();
        const digits = value.replace(/[\s-]/g, "");
        const complete = /^[0-9]{6}$/.test(digits);
        if (complete || (mode !== "numeric" && value.length > 6)) {
          event.preventDefault();
          input.value = complete ? digits : value.slice(0, input.maxLength);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        } else if (mode === "numeric" && !/^[0-9]{1,5}$/.test(value)) event.preventDefault();
      },
      { signal }
    );
    input.addEventListener(
      "click",
      event => {
        if (root.classList.contains("app-otp-plain") || !event.detail || event.detail > 1) return;
        const rect = cells.getBoundingClientRect();
        const index = Math.max(
          0,
          Math.min(input.value.length, 5, Math.floor((6 * (event.clientX - rect.left)) / rect.width))
        );
        input.setSelectionRange(index, Math.min(index + 1, input.value.length));
        render();
      },
      { signal }
    );
    for (const event of ["focus", "keyup", "select", "selectionchange", "compositionend"])
      input.addEventListener(event, render, { signal });
    input.addEventListener("change", reset, { signal });
    input.form?.addEventListener("reset", () => queueMicrotask(reset), { signal });
    render();
    return () => {
      controller.abort();
      if (originalMode === null) input.removeAttribute("inputmode");
      else input.setAttribute("inputmode", originalMode);
      root.replaceWith(input);
    };
  }

  App.otp = { mount };
  App.ui?.register("form-otp", {
    selector: "input[data-ui-otp]",
    mount: input => mount(input, input.dataset.uiOtp)
  });
})();
