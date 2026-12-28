"use strict";
/** UI4: explicit, lifecycle-owned Metronic form adapters. Business/API handlers keep ownership. */
(() => {
  const App = (window.App ||= {});
  if (!App.ui || App.forms) return;
  const validators = new WeakMap();
  const tagFlushers = new WeakMap();
  const maxParents = new WeakMap();
  let sequence = 0;
  const locale = () => document.documentElement.lang?.split("-")[0] || "en";
  const text = key => App.t(key);
  const onReveal = (element, ctx, update) => {
    for (const event of ["shown.bs.modal", "shown.bs.tab", "shown.bs.collapse"])
      ctx.listen(document, event, () => {
        if (element.getClientRects().length) update();
      });
    if (element.form)
      ctx.listen(element.form, "reset", () => {
        const timer = setTimeout(() => {
          release();
          if (ctx.isActive()) update();
        }, 0);
        const release = ctx.onCleanup(() => clearTimeout(timer));
      });
  };
  // Bootstrap Maxlength 1.x has no destroy API and binds window.resize plus
  // textarea mouseup inside focus. Namespace only the synchronous vendor bindings,
  // including bindings made by its callbacks, so teardown never removes app handlers.
  function scopedJQuery($, targets, namespace, run) {
    const original = $.fn.on;
    $.fn.on = function (events, ...args) {
      if (typeof events === "string" && this.length === 1 && targets.includes(this[0])) {
        events = events
          .split(/\s+/)
          .map(event => event + namespace)
          .join(" ");
        const index = args.findLastIndex(value => typeof value === "function");
        if (index >= 0) {
          const handler = args[index];
          args[index] = function (...params) {
            return scopedJQuery($, targets, namespace, () => handler.apply(this, params));
          };
        }
      }
      return original.call(this, events, ...args);
    };
    try {
      return run();
    } finally {
      $.fn.on = original;
    }
  }

  App.ui.register("form-autosize", {
    selector: "textarea[data-ui-autosize]",
    mount(element, ctx) {
      if (typeof window.autosize !== "function" || element.dataset.ktInitialized === "1") return;
      window.autosize(element);
      ctx.onCleanup(() => window.autosize.destroy(element));
      onReveal(element, ctx, () => window.autosize.update(element));
    }
  });
  App.ui.register("form-maxlength", {
    selector: "input[data-ui-maxlength][maxlength], textarea[data-ui-maxlength][maxlength]",
    mount(element, ctx) {
      const $ = window.jQuery;
      if (!$?.fn.maxlength) return;
      const namespace = ".appUiMax" + ++sequence;
      const parent = element.parentElement;
      const parentState = maxParents.get(parent) || { count: 0, position: parent.style.position };
      parentState.count++;
      maxParents.set(parent, parentState);
      scopedJQuery($, [element, window], namespace, () =>
        $(element).maxlength({
          warningClass: "badge badge-light-primary",
          limitReachedClass: "badge badge-light-danger",
          appendToParent: true,
          placement: "bottom-right-inside",
          twoCharLinebreak: false,
          validate: false
        })
      );
      ctx.onCleanup(() => {
        $(element).triggerHandler("destroyed" + namespace);
        $(element).off(namespace).removeData("maxlenghtsizex").removeData("maxlenghtsizey");
        $(window).off(namespace);
        if (--parentState.count === 0) {
          parent.style.position = parentState.position;
          maxParents.delete(parent);
        }
      });
    }
  });
  App.ui.register("form-select", {
    selector: "select[data-ui-select]",
    mount(element, ctx) {
      const $ = window.jQuery;
      if (!$?.fn.select2 || $(element).data("select2")) return;
      const modal = element.closest(".modal");
      $(element).select2({
        width: "100%",
        selectionCssClass: element.className || "form-select",
        dropdownParent: modal ? $(modal) : $(document.body),
        minimumResultsForSearch: element.dataset.uiSelect === "search" ? 0 : Infinity,
        language: {
          noResults: () => text("ui_forms.no_results"),
          searching: () => text("ui_forms.searching")
        }
      });
      let syncing = false;
      const sync = () => {
        if (!ctx.isActive() || syncing) return;
        syncing = true;
        try {
          const instance = $(element).data("select2");
          instance?.dataAdapter.current(data => instance.trigger("selection:update", { data }));
        } finally {
          syncing = false;
        }
      };
      // Admin controllers change values/options after async reads without emitting change.
      // Scope property interception to this owned select; never patch a global DOM prototype.
      const descriptors = [];
      for (const name of ["value", "selectedIndex"]) {
        const own = Object.getOwnPropertyDescriptor(element, name);
        const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, name);
        if (own || !descriptor?.set) continue;
        const setter = function (value) {
          descriptor.set.call(this, value);
          sync();
        };
        Object.defineProperty(element, name, {
          configurable: true,
          get() {
            return descriptor.get.call(this);
          },
          set: setter
        });
        descriptors.push([name, setter]);
      }
      const observer = new MutationObserver(sync);
      observer.observe(element, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["selected", "disabled"]
      });
      ctx.listen(element, "change", sync);
      ctx.onCleanup(() => {
        observer.disconnect();
        for (const [name, setter] of descriptors)
          if (Object.getOwnPropertyDescriptor(element, name)?.set === setter) delete element[name];
      });
      const selection = $(element).data("select2").$selection[0];
      // Select2 handles the gesture itself. A wrapping label would also click the hidden native select.
      ctx.listen(selection, "click", event => {
        if (selection.closest("label")?.control === element) event.preventDefault();
      });
      const label = element.labels?.[0];
      if (label) selection.setAttribute("aria-label", label.textContent.trim());
      const changed = () => element.dispatchEvent(new Event("change", { bubbles: true }));
      $(element).on("select2:select.appUiForm select2:unselect.appUiForm", changed);
      ctx.onCleanup(() => {
        $(element).off(".appUiForm");
        $(element).select2("destroy");
      });
      onReveal(element, ctx, sync);
    }
  });
  App.ui.register("form-date", {
    selector: "input[data-ui-date]",
    mount(element, ctx) {
      if (typeof window.flatpickr !== "function" || element._flatpickr) return;
      const mode = element.dataset.uiDate;
      if (!["date", "datetime", "time"].includes(mode)) return;
      const format = mode === "datetime" ? "Y-m-d\\TH:i" : mode === "time" ? "H:i" : "Y-m-d";
      const dictionary = {
        weekdays: {
          shorthand: text("ui_forms.weekdays_short").split("|"),
          longhand: text("ui_forms.weekdays").split("|")
        },
        months: {
          shorthand: text("ui_forms.months_short").split("|"),
          longhand: text("ui_forms.months").split("|")
        },
        firstDayOfWeek: locale() === "vi" ? 1 : 0,
        rangeSeparator: " – ",
        time_24hr: true,
        scrollTitle: text("ui_forms.scroll_title"),
        toggleTitle: text("ui_forms.toggle_title"),
        monthAriaLabel: text("ui_forms.month_label"),
        yearAriaLabel: text("ui_forms.year_label"),
        hourAriaLabel: text("ui_forms.hour_label"),
        minuteAriaLabel: text("ui_forms.minute_label")
      };
      const instance = window.flatpickr(element, {
        dateFormat: format,
        enableTime: mode !== "date",
        noCalendar: mode === "time",
        time_24hr: true,
        allowInput: true,
        disableMobile: true,
        locale: dictionary,
        // Values stay calendar-local. Never round-trip through UTC/ISO strings.
        minDate: element.min || undefined,
        maxDate: element.max || undefined,
        appendTo: element.closest(".modal") || undefined,
        onOpen: (_dates, _value, picker) => {
          picker.setDate(element.value, false, format);
        },
        onReady: (_dates, _value, picker) => {
          if (picker.prevMonthNav) picker.prevMonthNav.setAttribute("aria-label", text("ui_forms.previous_month"));
          if (picker.nextMonthNav) picker.nextMonthNav.setAttribute("aria-label", text("ui_forms.next_month"));
        }
      });
      ctx.onCleanup(() => instance.destroy());
      if (element.form)
        ctx.listen(element.form, "reset", () => {
          const timer = setTimeout(() => {
            if (ctx.isActive()) instance.setDate(element.value, false, format);
          }, 0);
          ctx.onCleanup(() => clearTimeout(timer));
        });
    }
  });
  App.ui.register("form-mask", {
    selector: "input[data-ui-mask]",
    mount(element, ctx) {
      if (typeof window.Inputmask !== "function" || element.inputmask) return;
      // Explicit contracts only: do not infer masks on arbitrary account/phone/money fields.
      const masks = {
        digits: { regex: "[0-9]*" },
        ipv4: { alias: "ip" }
      };
      const options = masks[element.dataset.uiMask];
      if (!options) return;
      window
        .Inputmask({ ...options, showMaskOnHover: false, showMaskOnFocus: false, clearIncomplete: false })
        .mask(element);
      const instance = element.inputmask;
      // Bundled Inputmask defers reset without checking whether remove() ran.
      // Own only this instance's form reset callbacks so an immediate departure
      // cannot run its old callback against an input that has lost inputmask.
      for (const handler of instance.events.reset || []) element.form?.removeEventListener("reset", handler);
      if (element.form)
        ctx.listen(element.form, "reset", () => {
          const timer = setTimeout(() => {
            release();
            if (ctx.isActive()) instance.setValue(element.defaultValue);
          }, 0);
          const release = ctx.onCleanup(() => clearTimeout(timer));
        });
      ctx.onCleanup(() => element.inputmask?.remove());
    }
  });
  App.ui.register("form-tags", {
    selector: "input[data-ui-tags]",
    mount(element, ctx) {
      if (typeof window.Tagify !== "function" || element.__tagify) return;
      const format = element.dataset.uiTags;
      if (!["csv", "json"].includes(format)) return;
      const serialize = values => (format === "csv" ? values.map(tag => tag.value).join(",") : JSON.stringify(values));
      const instance = new window.Tagify(element, {
        originalInputValueFormat: serialize,
        dropdown: { enabled: 0 },
        editTags: 1,
        userInput: !element.readOnly && !element.disabled
      });
      const sync = () => {
        const current =
          format === "csv"
            ? instance.value.map(tag => tag.value).join(",")
            : JSON.stringify(instance.value.map(tag => ({ value: tag.value })));
        if (current !== element.value) instance.loadOriginalValues(element.value);
      };
      // Tagify's own change event is simulated and its native-value update is deferred.
      // Never reload that stale native value back into the newer tag model.
      ctx.listen(element, "change", event => {
        if (!event.simulated) sync();
      });
      const flush = () => (element.value = serialize(instance.getCleanValue()));
      tagFlushers.set(element, flush);
      if (element.form) ctx.listen(element.form, "submit", flush, true);
      const state = { disabled: element.disabled, readOnly: element.readOnly };
      const observer = new MutationObserver(() => {
        if (state.disabled !== element.disabled) {
          state.disabled = element.disabled;
          instance.setDisabled?.(state.disabled);
        }
        if (state.readOnly !== element.readOnly) {
          state.readOnly = element.readOnly;
          instance.setReadonly?.(state.readOnly);
        }
      });
      observer.observe(element, { attributes: true, attributeFilter: ["disabled", "readonly"] });
      ctx.onCleanup(() => {
        observer.disconnect();
        flush();
        tagFlushers.delete(element);
        instance.destroy();
      });
      onReveal(element, ctx, () => instance.loadOriginalValues(element.value));
    }
  });
  App.ui.register("form-password", {
    selector: "[data-ui-password-meter]",
    mount(element, ctx) {
      if (typeof window.KTPasswordMeter !== "function" || window.KTPasswordMeter.getInstance(element)) return;
      const targets = [
        element.querySelector("input"),
        element.querySelector('[data-kt-password-meter-control="visibility"]')
      ].filter(Boolean);
      const listeners = [];
      const originals = targets.map(target => [
        target,
        target.addEventListener,
        Object.hasOwn(target, "addEventListener")
      ]);
      for (const [target, add] of originals)
        target.addEventListener = function (...args) {
          listeners.push([target, ...args]);
          return add.apply(target, args);
        };
      let instance;
      try {
        instance = new window.KTPasswordMeter(element);
      } finally {
        for (const [target, add, own] of originals) {
          if (own) target.addEventListener = add;
          else delete target.addEventListener;
        }
      }
      const input = targets[0],
        highlight = element.querySelector('[data-kt-password-meter-control="highlight"]');
      highlight?.setAttribute("role", "meter");
      highlight?.setAttribute("aria-label", text("ui_forms.password_strength"));
      highlight?.setAttribute("aria-valuemin", "0");
      highlight?.setAttribute("aria-valuemax", "100");
      const update = () => {
        instance.check();
        highlight?.setAttribute("aria-valuenow", String(instance.getScore()));
      };
      ctx.listen(input, "input", update);
      onReveal(input, ctx, update);
      const visibility = targets[1];
      visibility?.setAttribute("aria-pressed", "false");
      ctx.listen(visibility, "click", () => visibility.setAttribute("aria-pressed", String(input.type !== "password")));
      update();
      ctx.onCleanup(() => {
        for (const [target, event, handler, options] of listeners) target.removeEventListener(event, handler, options);
        instance.destroy();
        element.removeAttribute("data-kt-password-meter");
        input.type = "password";
      });
    }
  });

  function fieldValid(element, form) {
    if (!element.willValidate || element.disabled) return true;
    if (form.hasAttribute("data-auth-validation") && element.closest("[hidden], .d-none")) return true;
    const mode = element.dataset.uiDate;
    if (["date", "datetime", "time"].includes(mode)) {
      // Flatpickr renders a text input. Validate its unchanged calendar-local value
      // against the original native date/time constraints, including unnamed fields.
      const native = document.createElement("input");
      native.type = mode === "datetime" ? "datetime-local" : mode;
      for (const name of ["min", "max", "step"])
        if (element.hasAttribute(name)) native.setAttribute(name, element.getAttribute(name));
      native.required = element.required;
      native.value = element.value;
      if ((element.value && !native.value) || !native.validity.valid) return false;
    }
    const match = element.dataset.uiMatch;
    if (match) {
      const other = Array.from(form.elements).find(field => field.name === match);
      if (!other || element.value !== other.value) return false;
    }
    return element.validity.valid;
  }
  App.ui.register("form-validation", {
    selector: "form[data-ui-validate]",
    mount(form, ctx) {
      let fields = Array.from(form.elements).filter(element => "validity" in element);
      const target = element =>
        window.jQuery?.(element).data("select2")?.$selection?.[0] || element.__tagify?.DOM?.input || element;
      const saved = new Map(
        fields
          .flatMap(element => [element, target(element)])
          .map(element => [
            element,
            {
              invalid: element.getAttribute("aria-invalid"),
              described: element.getAttribute("aria-describedby"),
              invalidClass: element.classList.contains("is-invalid")
            }
          ])
      );
      const messages = new Map();
      const originalNoValidate = form.noValidate;
      form.noValidate = true;
      const clear = element => {
        const message = messages.get(element);
        message?.remove();
        messages.delete(element);
        for (const node of new Set([element, target(element)])) {
          const previous = saved.get(node);
          node.classList.toggle("is-invalid", previous?.invalidClass || false);
          for (const [name, value] of [
            ["aria-invalid", previous?.invalid],
            ["aria-describedby", previous?.described]
          ]) {
            if (value == null) node.removeAttribute(name);
            else node.setAttribute(name, value);
          }
        }
      };
      const show = element => {
        clear(element);
        if (fieldValid(element, form)) return;
        const message = document.createElement("div");
        message.id = "app-ui-field-" + ++sequence;
        message.className = "invalid-feedback d-block";
        message.textContent = text(
          element.validity.valueMissing
            ? "ui_forms.required"
            : element.dataset.uiMatch
              ? "ui_forms.mismatch"
              : "ui_forms.invalid"
        );
        for (const node of new Set([element, target(element)])) {
          node.setAttribute("aria-invalid", "true");
          node.setAttribute(
            "aria-describedby",
            [node.getAttribute("aria-describedby"), message.id].filter(Boolean).join(" ")
          );
          node.classList.add("is-invalid");
        }
        (element.closest(".fv-row") || element.parentElement).append(message);
        messages.set(element, message);
      };
      const configs = Object.create(null);
      for (const name of new Set(fields.map(field => field.name).filter(Boolean)))
        configs[name] = {
          validators: {
            callback: {
              callback: () => fields.filter(field => field.name === name).every(field => fieldValid(field, form))
            }
          }
        };
      const instance = window.FormValidation?.formValidation?.(form, { fields: configs, plugins: {} });
      let pending = false,
        replay = false,
        revision = 0;
      const validate = async () => {
        if (!ctx.isActive()) return false;
        fields = Array.from(form.elements).filter(element => "validity" in element);
        for (const element of fields) tagFlushers.get(element)?.();
        for (const element of fields)
          for (const node of new Set([element, target(element)])) {
            if (!saved.has(node))
              saved.set(node, {
                invalid: node.getAttribute("aria-invalid"),
                described: node.getAttribute("aria-describedby"),
                invalidClass: node.classList.contains("is-invalid")
              });
          }
        const result = instance ? await instance.validate() : "Valid";
        if (!ctx.isActive()) return false;
        for (const element of fields) show(element);
        const invalid = fields.find(field => !fieldValid(field, form));
        if (invalid) {
          target(invalid).focus();
        }
        return result === "Valid" && !invalid;
      };
      validators.set(form, validate);
      ctx.listen(
        form,
        "submit",
        async event => {
          if (form.hasAttribute("data-auth-validation")) return;
          if (replay) {
            replay = false;
            return;
          }
          event.preventDefault();
          event.stopImmediatePropagation();
          if (pending) return;
          pending = true;
          const submitter = event.submitter;
          const epoch = revision;
          try {
            const valid = await validate();
            // A trusted click's submit event is still inside the browser submission
            // algorithm at a microtask checkpoint. requestSubmit is ignored there;
            // wait for the next task, then recheck ownership/draft/submitter.
            await new Promise(resolve => setTimeout(resolve, 0));
            if (valid && ctx.isActive() && epoch === revision && (!submitter || !submitter.disabled)) {
              replay = true;
              form.requestSubmit(submitter || undefined);
              replay = false;
            }
          } finally {
            pending = false;
          }
        },
        true
      );
      for (const event of ["input", "change"])
        ctx.listen(form, event, () => {
          revision++;
          for (const element of [...messages.keys()]) show(element);
        });
      ctx.listen(form, "reset", () => {
        revision++;
        for (const element of [...messages.keys()]) clear(element);
        instance?.resetForm();
      });
      ctx.onCleanup(() => {
        validators.delete(form);
        instance?.destroy();
        for (const element of [...messages.keys()]) clear(element);
        form.noValidate = originalNoValidate;
      });
    }
  });
  App.forms = Object.freeze({
    validate: form => (validators.has(form) ? validators.get(form)() : Promise.resolve(form.checkValidity())),
    mount: root => App.ui.mount(root),
    unmount: root => App.ui.unmount(root)
  });
  // Modal fragments and async module content participate in the same ownership tree.
  document.addEventListener("shown.bs.modal", event => App.ui.mount(event.target));
  document.addEventListener("hidden.bs.modal", event => App.ui.unmount(event.target));
})();
