/** Website-only, optional v1 design overrides. Never write the viewer's theme preference. */
(() => {
  const modes = ["light", "dark", "system"];
  const colors = ["primary", "background", "color", "border"];
  const sizes = ["spacing", "radius", "width"];
  const shades = ["none", "soft", "raised"];
  const lengths = /^\d{1,5}(?:\.\d{1,4})?(px|rem|em|%|vw)$/;
  const hex = /^#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i;
  const full = value => (!hex.test(value) ? "" : value.length < 6 ? "#" + value.slice(1).replace(/./g, "$&$&") : value);
  const t = key => App.t(["studio_pro", key].join("."));
  const valid = (key, value) =>
    !value ||
    (colors.includes(key) ? hex.test(value) : sizes.includes(key) ? lengths.test(value) : shades.includes(value));
  const labels = () => ({
    primary: App.t("frontend.layout_editor.primary_color"),
    background: App.t("frontend.layout_editor.background"),
    color: App.t("frontend.layout_editor.text_color"),
    border: t("theme_border"),
    spacing: t("theme_spacing"),
    radius: App.t("frontend.layout_editor.radius_px_rem"),
    width: App.t("frontend.layout_editor.content_width_px"),
    shadow: t("theme_shadow")
  });
  const invalid = tokens => {
    for (const mode of modes) {
      for (const [key, value] of Object.entries(tokens?.[mode] || {})) {
        if (!valid(key, value)) return t(mode) + " · " + labels()[key];
      }
    }
    return "";
  };
  const preset = {
    light: { background: "#ffffff", color: "#17283e", border: "#c9d5e5", primary: "#0656c3" },
    dark: { background: "#15171c", color: "#edf3fc", border: "#485469", primary: "#195cbd" }
  };
  function blend(input, base) {
    const value = full(input);
    if (!value) return base;
    const alpha = value.length === 9 ? parseInt(value.slice(7), 16) / 255 : 1;
    return base.map((v, i) => parseInt(value.slice(1 + 2 * i, 3 + 2 * i), 16) * alpha + v * (1 - alpha));
  }
  function luminance(rgb) {
    return rgb.reduce((sum, item, i) => {
      const c = item / 255;
      return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    }, 0);
  }
  function mount({ form, el, read, changed, writable, mode, select }) {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const fields = labels();
    const host = el("section", "", "card card-bordered p-4 mb-5");
    host.dataset.themeDesigner = "1";
    form.prepend(host);
    const tabs = el("div", "", "nav nav-tabs flex-wrap gap-2 mb-4");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", t("theme_title"));
    const actions = el("div", "", "d-flex flex-wrap gap-2 mb-4");
    const controls = el("div", "", "row g-3 mb-4");
    const sample = el("div", "", "card card-bordered p-4 overflow-auto");
    sample.dataset.themeSample = "1";
    const warning = el("p", "", "text-danger mt-3 mb-0");
    warning.dataset.themeContrast = "1";
    warning.setAttribute("role", "status");
    const sampleButton = el("button", t("theme_btn"), "btn btn-sm btn-primary mb-3");
    sampleButton.type = "button";
    const field = el("input", "", "form-control form-control-sm mb-3");
    field.readOnly = true;
    field.value = t("theme_form");
    field.setAttribute("aria-label", field.value);
    const table = el("table", "", "table table-row-bordered mb-0");
    const row = table.createTBody().insertRow();
    row.insertCell().textContent = t("theme_table");
    const metric = row.insertCell();
    const viewport = el("div", "", "table-responsive");
    viewport.append(table);
    sample.append(el("h4", t("theme_sample"), "mb-3 text-reset"), sampleButton, field, viewport);
    host.append(
      el("h3", t("theme_title"), "fs-4"),
      el("p", t("theme_intro"), "text-muted"),
      tabs,
      actions,
      controls,
      sample,
      warning
    );
    const control = (label, action, cls = "btn btn-sm btn-light", edit = true) => {
      const b = el("button", label, cls);
      b.type = "button";
      b.disabled = edit && !writable;
      b.onclick = () => {
        if (!b.disabled) action();
      };
      return b;
    };
    const resolved = () => (mode === "system" ? (media.matches ? "dark" : "light") : mode);
    const current = () => {
      const d = read(),
        base = resolved();
      const defaults = { ...preset[base], spacing: "1rem", width: "100%", radius: ".5rem", shadow: "none" };
      for (const values of [d, d.tokens?.[base], mode === "system" && d.tokens?.system]) {
        if (!values) continue;
        for (const k of Object.keys(fields)) if (values[k] && valid(k, values[k])) defaults[k] = values[k];
      }
      return defaults;
    };
    const refresh = () => {
      const v = current();
      const base = resolved();
      const bg = blend(v.background, base === "dark" ? [21, 23, 28] : [255, 255, 255]);
      const fg = blend(v.color, bg);
      const a = luminance(fg),
        b = luminance(bg),
        ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      warning.hidden = ratio >= 4.5;
      warning.textContent = warning.hidden ? "" : t("theme_contrast");
      metric.textContent = ratio.toFixed(2) + ":1";
      sample.dataset.bsTheme = base;
      Object.assign(sample.style, {
        color: v.color,
        backgroundColor: v.background,
        borderColor: v.border,
        borderRadius: v.radius,
        padding: v.spacing,
        maxWidth: v.width,
        boxShadow: { none: "none", soft: "0 2px 10px rgba(0,0,0,.1)", raised: "0 8px 28px rgba(0,0,0,.2)" }[v.shadow]
      });
      for (const item of [field, table]) {
        item.style.color = v.color;
        item.style.borderColor = v.border;
        item.style.setProperty("--bs-table-color", v.color);
        item.style.backgroundColor = v.background;
      }
      sampleButton.style.backgroundColor = v.primary;
      sampleButton.style.color = luminance(blend(v.primary, bg)) > 0.179 ? "#000" : "#fff";
      sampleButton.style.borderColor = v.primary;
      for (const picker of controls.querySelectorAll("[data-theme-picker]"))
        picker.value = full(v[picker.dataset.themePicker]).slice(0, 7);
    };
    function setValues(values) {
      if (!writable) return;
      const design = read();
      const tokens = { ...design.tokens };
      if (Object.keys(values).length) tokens[mode] = values;
      else delete tokens[mode];
      if (Object.keys(tokens).length) design.tokens = tokens;
      else delete design.tokens;
      changed();
      refresh();
    }
    const apply = control(
      t("theme_preset"),
      () => {
        setValues({
          ...(mode === "system" ? {} : preset[mode]),
          spacing: "1.5rem",
          radius: "0.75rem",
          width: "80rem",
          shadow: "soft"
        });
        draw();
      },
      "btn btn-sm btn-light-primary"
    );
    apply.dataset.themePreset = "1";
    const clear = control(t("theme_clear"), () => {
      setValues({});
      draw();
    });
    clear.dataset.themeClear = "1";
    actions.append(apply, clear, el("span", t("theme_undo_hint"), "form-text"));
    for (const id of modes) {
      const tab = control(
        t(id),
        () => {
          mode = id;
          select(id);
          draw();
        },
        "nav-link",
        false
      );
      tab.dataset.themeMode = id;
      tabs.append(tab);
    }
    function draw() {
      for (const tab of tabs.children) {
        const active = tab.dataset.themeMode === mode;
        tab.classList.toggle("active", active);
        tab.setAttribute("aria-pressed", String(active));
      }
      controls.replaceChildren();
      for (const [key, label] of Object.entries(fields)) {
        const column = el("div", "", "col-12 col-xxl-6 fv-row");
        const caption = el("label", label, "form-label");
        const group = el("div", "", "d-flex flex-wrap align-items-center gap-2");
        const choice = key === "shadow";
        const input = el(
          choice ? "select" : "input",
          "",
          choice ? "form-select form-select-sm" : "form-control form-control-sm"
        );
        input.style.flex = "1 1 7rem";
        input.style.minWidth = "0";
        input.dataset.themeField = key;
        input.name = input.id = "studio-theme-" + mode + "-" + key;
        input.disabled = !writable;
        caption.htmlFor = input.id;
        if (choice) {
          input.add(new Option(t("theme_inherit"), ""));
          for (const shade of shades) input.add(new Option(t("theme_" + shade), shade));
        } else {
          input.pattern = (colors.includes(key) ? hex : lengths).source;
          input.placeholder = t("theme_inherit");
          input.autocomplete = "off";
        }
        input.value = read().tokens?.[mode]?.[key] || "";
        const error = el(
          "div",
          colors.includes(key) ? App.t("frontend.layout_editor.hex_hint") : t("theme_bad_size"),
          "text-danger form-text"
        );
        error.id = input.id + "-hint";
        input.setAttribute("aria-describedby", error.id);
        const check = () => {
          error.hidden = valid(key, input.value);
          input.setAttribute("aria-invalid", String(!error.hidden));
          input.classList.toggle("is-invalid", !error.hidden);
        };
        const update = () => {
          if (!writable) return;
          const next = { ...read().tokens?.[mode] };
          if (input.value) next[key] = input.value;
          else delete next[key];
          check();
          setValues(next);
        };
        input.addEventListener(choice ? "change" : "input", update);
        if (colors.includes(key)) {
          const picker = el("input", "", "form-control form-control-color form-control-sm");
          picker.type = "color";
          picker.disabled = !writable;
          picker.setAttribute("aria-label", label);
          picker.dataset.themePicker = key;
          picker.oninput = () => {
            input.value = picker.value + full(input.value).slice(7);
            update();
          };
          group.append(picker);
        }
        const reset = control(t("theme_reset"), () => {
          input.value = "";
          update();
          input.focus();
        });
        reset.dataset.themeReset = key;
        reset.setAttribute("aria-label", t("theme_reset") + " · " + label);
        group.append(input, reset);
        column.append(caption, group, error);
        controls.append(column);
        check();
      }
      refresh();
    }
    draw();
    media.addEventListener("change", refresh);
    const onInput = event => {
      if (!host.contains(event.target)) refresh();
    };
    form.addEventListener("input", onInput);
    return () => {
      media.removeEventListener("change", refresh);
      form.removeEventListener("input", onInput);
    };
  }
  window.StudioTheme = { mount, invalid };
})();
