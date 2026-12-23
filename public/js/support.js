"use strict";
(() => {
  const t = key => App.t(`support.${key}`);
  const idPattern = /^[a-f0-9]{24}$/i;
  const statuses = ["new", "working", "waiting", "resolved", "closed"];
  const priorities = ["low", "normal", "high", "urgent"];
  const nextStatuses = {
    new: ["working", "waiting", "resolved"],
    working: ["waiting", "resolved"],
    waiting: ["working", "resolved"],
    resolved: ["working", "closed"]
  };
  const buttonClass = "btn btn-sm btn-light-primary";
  const textClass = "form-control form-control-sm";
  const selectClass = "form-select form-select-sm";
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  const maxBytes = 10 * 1024 * 1024;
  const chunkSize = 768 * 1024;
  const help = key => App.t(`help_center.${key}`);
  const asset = "/js/vendor/support-ckeditor";
  let editorModule;
  let editorId = 0;

  function loadEditor(release) {
    const version = "?v=" + encodeURIComponent(release);
    if (!document.querySelector("link[data-support-editor-css]")) {
      const style = node("link");
      style.rel = "stylesheet";
      style.href = asset + ".css" + version;
      style.dataset.supportEditorCss = "";
      document.head.append(style);
    }
    editorModule ||= import(asset + ".js" + version).catch(error => {
      editorModule = undefined;
      throw error;
    });
    return editorModule;
  }

  function textToHtml(value) {
    return value
      .split(/\r?\n/)
      .map(line => {
        const paragraph = node("p", line);
        if (!line) paragraph.append(node("br"));
        return paragraph.outerHTML;
      })
      .join("");
  }

  function htmlToText(html) {
    const template = node("template");
    template.innerHTML = html.replace(/<br\s*\/?>|<\/(?:p|h[2-6]|li|tr|blockquote|pre|figcaption)>/gi, "$&\n");
    return template.content.textContent.trim();
  }

  async function normalizeFile(file) {
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    let type;
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) type = "image/jpeg";
    if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value))
      type = "image/png";
    if (bytes.length === 12 && String.fromCharCode(...bytes).match(/^RIFF[\s\S]{4}WEBP$/)) type = "image/webp";
    if (!type) throw new Error(t("image_limit"));
    return type === file.type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
  }

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function icon(name) {
    const mark = node("i", undefined, "ki-outline ki-" + name);
    mark.setAttribute("aria-hidden", "true");
    return mark;
  }
  function button(label, action, className = buttonClass) {
    const element = node("button", label, className);
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  }
  function input(type = "text", value = "", maximum) {
    const element = node("input", undefined, textClass);
    element.type = type;
    element.value = value;
    if (maximum) element.maxLength = maximum;
    return element;
  }
  function select(items, value = "") {
    const element = node("select", undefined, selectClass);
    for (const [id, name] of items) element.append(new Option(name, id));
    if (value) element.value = value;
    return element;
  }
  function field(label, control) {
    const element = node("label", label, "d-block form-label mb-3");
    control.classList.add("mt-1");
    element.append(control);
    return element;
  }
  function paragraph(text, classes = "text-muted") {
    return node("p", text, classes);
  }
  function fmt(value) {
    return value ? new Date(value).toLocaleString(document.documentElement.lang) : "—";
  }
  function localized(item) {
    return document.documentElement.lang === "en" ? item.en : item.vi;
  }
  function submit(form, label, work, showError) {
    const save = node("button", label, "btn btn-sm btn-primary align-self-start");
    save.type = "submit";
    form.append(save);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      save.setAttribute("aria-busy", "true");
      try {
        await work();
      } catch (error) {
        if (error.name !== "AbortError") showError(error);
      } finally {
        save.disabled = false;
        save.removeAttribute("aria-busy");
      }
    });
    return save;
  }

  function keepComposerActionVisible(form, submitButton, signal) {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const keyboard = Math.round(document.documentElement.clientHeight - viewport.height - viewport.offsetTop);
      const editing =
        form.contains(document.activeElement) &&
        document.activeElement.matches('textarea, input[type="text"], [contenteditable="true"]');
      const anchored = submitButton.hasAttribute("data-ticket-keyboard-action");
      const visible =
        matchMedia("(max-width: 991.98px)").matches && viewport.scale === 1 && keyboard >= 120 && (editing || anchored);
      submitButton.toggleAttribute("data-ticket-keyboard-action", visible);
      if (visible) submitButton.style.setProperty("--ticket-keyboard-inset", keyboard + "px");
      else submitButton.style.removeProperty("--ticket-keyboard-inset");
    };
    viewport.addEventListener("resize", update, { signal });
    viewport.addEventListener("scroll", update, { signal });
    form.addEventListener("focusin", update, { signal });
  }

  function mount(host, { mode, admin = false, requester, release = "dev", ticket, start, captchaSettings }) {
    if (!document.querySelector("link[data-support-styles]")) {
      const style = node("link");
      style.rel = "stylesheet";
      style.href = "/css/support.css?v=" + encodeURIComponent(release);
      style.dataset.supportStyles = "";
      document.head.append(style);
    }
    const staff = mode === "staff";
    const guest = mode === "guest";
    const endpoint = staff ? "/api/admin/support" : guest ? "/api/support/guest" : "/api/support";
    const view = node("div", undefined, "ticket-workspace");
    view.dataset.ticketMode = mode;
    const alert = node("p", "", "alert alert-danger d-none");
    alert.setAttribute("role", "alert");
    host.replaceChildren(alert, view);

    let meta;
    let activeView = new AbortController();
    let table;
    let afterReplace;
    let filters = {};
    let recent = [];
    let editorRuntime;
    const staged = new WeakMap();

    function failed(error) {
      const message = error.message || t("failed");
      if (App.toast) {
        App.toast(message, true);
        return;
      }
      alert.textContent = message;
      alert.classList.remove("d-none");
    }
    function releaseView() {
      table?.destroy();
      table = null;
      activeView.abort();
      afterReplace?.();
      afterReplace = null;
    }
    function show(render) {
      releaseView();
      activeView = new AbortController();
      alert.classList.add("d-none");
      const loading = node("div", undefined, "ticket-surface ticket-placeholder");
      loading.setAttribute("role", "status");
      loading.append(
        node("span", undefined, "spinner-border spinner-border-sm"),
        document.createTextNode(t("loading"))
      );
      view.replaceChildren(loading);
      const signal = activeView.signal;
      Promise.resolve()
        .then(() => render(signal))
        .catch(error => {
          if (!signal.aborted) {
            const actions = node("div", undefined, "ticket-action-row");
            actions.append(button(t("retry"), () => show(render)));
            if (!guest) actions.append(button(t("back"), () => show(list)));
            const retry = node("div", undefined, "ticket-surface ticket-failure");
            retry.append(icon("information-2"), paragraph(t("failed")), actions);
            view.replaceChildren(retry);
            failed(error);
          }
        });
    }
    function locationTicket(id) {
      if (guest) return;
      const url = new URL(location.href);
      if (staff && id) url.searchParams.set("ticket", id);
      else url.searchParams.delete("ticket");
      if (!staff) url.pathname = id ? "/support/tickets/" + id : "/support/tickets";
      history.replaceState(history.state, "", url);
    }
    async function api(path, { method = "GET", data, file, chunk, offset, signal = activeView.signal } = {}) {
      const headers = new Headers({ Accept: "application/json" });
      if (method !== "GET") {
        headers.set(
          "X-CSRF-Token",
          App.csrfToken?.() || document.querySelector("meta[name=csrf-token]")?.content || ""
        );
        if (file) {
          headers.set("Content-Type", file.type);
          headers.set("X-Support-Filename", encodeURIComponent(Array.from(file.name).slice(0, 80).join("")));
        } else if (chunk) {
          headers.set("Content-Type", "application/octet-stream");
          headers.set("X-Support-Upload-Offset", String(offset));
        } else {
          headers.set("Content-Type", "application/json");
        }
      }
      const response = await fetch(endpoint + path, {
        method,
        headers,
        credentials: "same-origin",
        signal,
        body: file || chunk || (method === "GET" ? undefined : JSON.stringify(data ?? {}))
      });
      const value = await response.json().catch(() => null);
      if (!response.ok || value?.status === false) {
        const error = new Error(value?.message || (response.status === 413 ? t("image_limit") : t("failed")));
        error.status = response.status;
        error.data = value;
        throw error;
      }
      if (!value) throw new Error(t("failed"));
      return value.data;
    }
    async function upload(images, signal) {
      if (images.length > 5 || images.some(file => file.size > maxBytes || !allowedTypes.includes(file.type)))
        throw new Error(t("image_limit"));
      const ids = [];
      for (const image of images) {
        const previous = staged.get(image);
        if (previous && previous.expires > Date.now()) {
          ids.push(previous.id);
          continue;
        }
        let id;
        if (image.size <= chunkSize) {
          ({ id } = await api("/attachments", { method: "POST", file: image, signal }));
        } else {
          ({ id } = await api("/attachments/chunks", {
            method: "POST",
            signal,
            data: { mime: image.type, size: image.size, name: Array.from(image.name).slice(0, 80).join("") }
          }));
          for (let offset = 0; offset < image.size; offset += chunkSize) {
            await api("/attachments/chunks/" + id, {
              method: "PATCH",
              signal,
              chunk: image.slice(offset, offset + chunkSize),
              offset
            });
          }
        }
        staged.set(image, { id, expires: Date.now() + 50 * 60000 });
        ids.push(id);
      }
      return ids;
    }
    function attachmentInput(form) {
      const block = node("div", undefined, "ticket-attachments");
      const count = node("span", "0 / 5", "ticket-count");
      const title = node("h3", t("images"), "ticket-field-heading");
      title.append(count);
      block.append(title);
      const drop = node("label", undefined, "ticket-dropzone");
      const images = node("input");
      images.type = "file";
      images.accept = [...allowedTypes, ".jpg", ".jpeg", ".png", ".webp"].join(",");
      images.multiple = true;
      images.setAttribute("aria-label", t("choose_images"));
      const icon = node("i", undefined, "ki-outline ki-paper-clip fs-3");
      icon.setAttribute("aria-hidden", "true");
      const label = node("span", undefined, "ticket-drop-label");
      label.append(node("strong", t("choose_images")), node("span", t("drop_images")));
      drop.append(images, icon, label);
      const preview = node("ul", undefined, "ticket-file-list");
      preview.setAttribute("aria-live", "polite");
      const selected = new Map();
      const signal = activeView.signal;
      let pending = Promise.resolve();
      const onlyFiles = async () => {
        await pending;
        return Array.from(selected.values(), item => item.file);
      };
      const cleanup = () => {
        for (const item of selected.values()) URL.revokeObjectURL(item.url);
        selected.clear();
      };
      afterReplace = cleanup;

      async function add(files) {
        const incoming = new Map(
          Array.from(files, file => [[file.name, file.size, file.lastModified].join(":"), file])
        );
        for (const key of selected.keys()) incoming.delete(key);
        if (
          selected.size + incoming.size > 5 ||
          Array.from(incoming.values()).some(file => !file.size || file.size > maxBytes)
        ) {
          throw new Error(t("image_limit"));
        }
        const normalized = await Promise.all(
          [...incoming].map(async ([key, file]) => [key, await normalizeFile(file)])
        );
        if (signal.aborted) return;
        for (const [key, file] of normalized) {
          const url = URL.createObjectURL(file);
          const row = node("li", undefined, "ticket-file");
          const image = node("img");
          image.alt = "";
          image.src = url;
          const name = node("span", file.name, "ticket-file-name");
          name.title = file.name;
          const remove = button(
            t("remove"),
            () => {
              URL.revokeObjectURL(url);
              selected.delete(key);
              count.textContent = selected.size + " / 5";
              row.remove();
              images.focus();
            },
            "btn btn-sm btn-light ticket-file-remove"
          );
          remove.setAttribute("aria-label", t("remove") + " " + file.name);
          row.append(image, name, remove);
          preview.append(row);
          selected.set(key, { file, url });
          count.textContent = selected.size + " / 5";
        }
      }

      function queue(files) {
        const copy = Array.from(files);
        pending = pending
          .then(() => add(copy))
          .catch(error => {
            if (!signal.aborted) failed(error);
          });
      }
      images.addEventListener("change", () => {
        queue(images.files);
        images.value = "";
      });
      drop.addEventListener("dragover", event => {
        event.preventDefault();
        drop.classList.add("is-dragging");
      });
      drop.addEventListener("dragleave", () => drop.classList.remove("is-dragging"));
      drop.addEventListener("drop", event => {
        event.preventDefault();
        drop.classList.remove("is-dragging");
        queue(event.dataTransfer.files);
      });
      form.addEventListener(
        "paste",
        event => {
          if (!event.target.closest(".ticket-editor") || !event.clipboardData?.files.length) return;
          event.preventDefault();
          event.stopPropagation();
          queue(event.clipboardData.files);
        },
        true
      );
      block.append(drop, paragraph(t("image_limit"), "ticket-attachment-hint"), preview);
      form.append(block);
      return { files: onlyFiles, open: () => images.click() };
    }

    function editor(form, { labelText = t("message"), initial = "", knowledge = false, openImages } = {}) {
      const signal = activeView.signal;
      const label = node("label", labelText, "ticket-field-heading");
      const fieldId = "support-editor-" + ++editorId;
      label.id = fieldId + "-label";
      label.htmlFor = fieldId;
      const wrap = node("div", undefined, "ticket-editor");
      const input = node("textarea", undefined, "form-control ticket-message");
      input.id = fieldId;
      input.rows = 6;
      const initialText = htmlToText(initial);
      input.value = initialText;
      const bar = node("div", undefined, "ticket-editor-toolbar");
      const editing = node("div", undefined, "ticket-editor-area");
      const preview = node("div", undefined, "ticket-message-preview ticket-rich-content");
      preview.hidden = true;
      preview.tabIndex = 0;
      preview.setAttribute("aria-label", t("preview"));
      const counter = node("span", undefined, "ticket-character-count");
      counter.id = fieldId + "-count";
      if (!knowledge) input.setAttribute("aria-describedby", counter.id);
      let current;
      let cleanPreview;
      const getHtml = () =>
        current ? current.getData() : input.value === initialText ? initial : textToHtml(input.value);
      const numbers = new Intl.NumberFormat(document.documentElement.lang);
      const update = () => {
        if (knowledge) return;
        const length = htmlToText(getHtml()).length;
        counter.textContent = numbers.format(length) + " / " + numbers.format(10000);
        counter.classList.toggle("text-danger", length > 10000);
      };
      const focus = () => (current ? current.editing.view.focus() : input.focus());
      const toggle = button(t("preview"), () => {
        const entering = preview.hidden;
        if (entering) {
          const html = getHtml();
          if (cleanPreview && htmlToText(html)) preview.innerHTML = cleanPreview(html);
          else preview.textContent = htmlToText(html) || t("preview_empty");
        }
        preview.hidden = !entering;
        editing.hidden = entering;
        toggle.textContent = t(entering ? "edit_message" : "preview");
        toggle.setAttribute("aria-pressed", String(entering));
        if (entering) preview.focus();
        else focus();
      });
      toggle.setAttribute("aria-pressed", "false");
      if (!knowledge) bar.append(counter);
      bar.append(toggle);
      editing.append(input);
      wrap.append(bar, editing, preview);
      form.append(label, wrap);
      input.addEventListener("input", update);
      signal.addEventListener("abort", () => current?.destroy().catch(() => {}), { once: true });
      update();

      const ready = (async () => {
        editorRuntime ||= api("/editor", { signal: null }).catch(error => {
          editorRuntime = undefined;
          throw error;
        });
        const [{ createRichEditor, cleanContent }, runtime] = await Promise.all([loadEditor(release), editorRuntime]);
        if (signal.aborted) return;
        const mount = node("div");
        const parent = node("div");
        parent.hidden = true;
        parent.append(mount);
        editing.append(parent);
        try {
          const instance = await createRichEditor(mount, {
            language: document.documentElement.lang === "en" ? "en" : "vi",
            licenseKey: runtime.licenseKey,
            profile: knowledge ? "knowledge" : admin ? "ticket" : "simple",
            attachments: openImages && { label: t("choose_images"), open: openImages },
            onChange: update
          });
          if (signal.aborted) {
            await instance.destroy();
            return;
          }
          const editable = instance.ui.getEditableElement();
          editable.setAttribute("aria-labelledby", label.id);
          if (!knowledge) editable.setAttribute("aria-describedby", counter.id);
          const wasFocused = document.activeElement === input;
          const draft = getHtml();
          current = instance;
          cleanPreview = cleanContent;
          current.setData(draft);
          input.hidden = true;
          parent.hidden = false;
          update();
          wrap.dataset.editorReady = "";
          if (wasFocused) focus();
        } catch (error) {
          parent.remove();
          throw error;
        }
      })().catch(() => {
        if (!signal.aborted) wrap.dataset.editorFallback = "";
      });
      return {
        async data() {
          await ready;
          signal.throwIfAborted();
          const html = getHtml();
          const text = htmlToText(html);
          if (!text || text.length > 10000 || new TextEncoder().encode(html).length > 32768) {
            if (!preview.hidden) toggle.click();
            else focus();
            throw new Error(t(text ? "message_too_long" : "message_required"));
          }
          return current ? { html } : { text };
        },
        async html() {
          await ready;
          signal.throwIfAborted();
          return getHtml();
        },
        setText(value) {
          if (!preview.hidden) toggle.click();
          if (current) current.setData(textToHtml(value));
          else input.value = value;
          update();
        }
      };
    }

    function heading(title, description, items = [], symbol) {
      const header = node("header", undefined, "ticket-heading");
      const text = node("div", undefined, "ticket-heading-copy");
      text.append(node("h2", title));
      if (description) text.append(paragraph(description));
      if (symbol) {
        const mark = node("span", undefined, "help-icon");
        mark.append(icon(symbol));
        header.append(mark);
      }
      header.append(text);
      if (items.length) {
        const actions = node("div", undefined, "ticket-action-row");
        actions.append(...items);
        header.append(actions);
      }
      view.append(header);
      return header;
    }

    function statusBadge(status) {
      const badge = node("span", statusText(status), "ticket-status");
      badge.dataset.status = status;
      return badge;
    }

    function staffNav(active) {
      const nav = node("nav", undefined, "help-nav nav nav-pills ticket-nav");
      nav.setAttribute("aria-label", help("navigation"));
      const sections = [
        ["queue", "messages", t("queue"), () => show(list)],
        ["reports", "chart-simple", t("reports"), () => show(reports)]
      ];
      if (admin)
        sections.push(
          ["faq", "question-2", help("faq"), () => showKnowledge("faq")],
          ["guide", "book-open", help("guides"), () => showKnowledge("guide")],
          ["settings", "setting-2", t("settings"), () => show(configuration)]
        );
      for (const [id, symbol, label, navigate] of sections) {
        const item = button(
          label,
          () => {
            if (id !== active) navigate();
          },
          "nav-link"
        );
        item.prepend(icon(symbol));
        if (id === active) {
          item.classList.add("active");
          item.setAttribute("aria-current", "page");
        }
        nav.append(item);
      }
      view.append(nav);
    }

    function priorityBadge(priority) {
      const badge = node("span", priorityText(priority), "ticket-priority");
      badge.dataset.priority = priority;
      return badge;
    }
    function signOutButton() {
      return button(t("guest_sign_out"), async () => {
        try {
          await api("/signout", { method: "POST" });
          show(guestEntry);
        } catch (error) {
          failed(error);
        }
      });
    }

    async function loadMeta() {
      if (!meta) {
        meta = staff ? await api("/metadata") : { categories: await api("/categories"), staff: [], templates: [] };
      }
      return meta;
    }
    const categoryOptions = () => meta.categories.map(item => [item.id, localized(item)]);
    const teamOptions = () => meta.staff.map(user => [user.id, user.name]);
    const statusText = status => t(`status_${status}`);
    const priorityText = priority => t(`priority_${priority}`);
    function listFilters(apply) {
      const form = node("form", undefined, "ticket-filters");
      const search = input("search", filters.search, 160);
      search.placeholder = t("search_hint");
      const fields = {
        search,
        category: select([["", t("all")], ...categoryOptions()], filters.category)
      };
      if (staff) {
        fields.priority = select(
          [["", t("all")], ...priorities.map(value => [value, priorityText(value)])],
          filters.priority
        );
        fields.assignee = select(
          [["", t("all")], ["unassigned", t("unassigned")], ["me", t("assigned_to_me")], ...teamOptions()],
          filters.assignee
        );
      }
      for (const [key, control] of Object.entries(fields)) {
        form.append(field(t(key === "search" ? "search_tickets" : key), control));
      }
      const actions = node("div", undefined, "ticket-action-row");
      const submitSearch = node("button", t("filter"), "btn btn-sm btn-primary");
      submitSearch.type = "submit";
      actions.append(
        submitSearch,
        button(t("clear_filters"), () => {
          for (const control of Object.values(fields)) control.value = "";
          apply({});
        })
      );
      form.append(actions);
      form.addEventListener("submit", event => {
        event.preventDefault();
        apply(
          Object.fromEntries(
            Object.entries(fields)
              .map(([key, control]) => [key, control.value.trim()])
              .filter(([, value]) => value)
              .concat(filters.status ? [["status", filters.status]] : [])
          )
        );
      });
      return form;
    }

    async function list(signal) {
      await loadMeta();
      if (signal.aborted) return;
      locationTicket(null);
      view.replaceChildren();
      const actions = [];
      if (staff) staffNav("queue");
      else {
        const create = button(t("new_ticket"), () => show(newTicket), "btn btn-sm btn-primary");
        create.prepend(icon("plus"));
        actions.push(create);
      }
      heading(
        t(staff ? "staff_queue" : "my_tickets"),
        t(staff ? "staff_queue_help" : "my_tickets_help"),
        actions,
        "messages"
      );

      const split = node("div", undefined, "ticket-list-layout");
      const sidebar = node("aside", undefined, "ticket-sidebar ticket-surface");
      sidebar.append(node("h3", t("status")));
      const statusesList = node("div", undefined, "ticket-status-list");
      statusesList.setAttribute("role", "group");
      statusesList.setAttribute("aria-label", t("status"));
      const pills = new Map();
      for (const status of ["", ...statuses]) {
        const item = button(
          "",
          () => {
            const next = { ...filters };
            if (status) next.status = status;
            else delete next.status;
            apply(next);
          },
          "ticket-filter-state"
        );
        const label = status ? statusBadge(status) : node("span", t("all"));
        const quantity = node("span", undefined, "ticket-count");
        item.append(label, quantity);
        statusesList.append(item);
        pills.set(status, { item, quantity });
      }
      sidebar.append(statusesList);
      const content = node("div", undefined, "ticket-list-main ticket-surface");
      const empty = node("div", undefined, "ticket-placeholder ticket-empty");
      empty.setAttribute("role", "status");
      empty.hidden = true;
      const updateStatus = () => {
        for (const [status, entry] of pills)
          entry.item.setAttribute("aria-pressed", String(status === (filters.status || "")));
      };
      function apply(next) {
        filters = next;
        updateStatus();
        if (table) table.reload(next);
        else show(list);
      }
      updateStatus();
      content.append(listFilters(apply));
      const wrap = node("div", undefined, "table-responsive ticket-grid-wrap");
      const listing = node("table", undefined, "table align-middle ticket-grid");
      const head = node("thead");
      const headings = node("tr");
      const columns = staff
        ? ["subject", "category", "status", "priority", "updated_at"]
        : ["subject", "category", "status", "updated_at"];
      for (const key of columns) {
        const th = node("th", t(key));
        th.scope = "col";
        headings.append(th);
      }
      const rows = node("tbody");
      head.append(headings);
      listing.append(head, rows);
      wrap.append(listing);
      content.append(wrap, empty);
      split.append(sidebar, content);
      view.append(split);
      api("/counts", { signal })
        .then(counts => {
          if (signal.aborted) return;
          const format = new Intl.NumberFormat(document.documentElement.lang);
          for (const [status, entry] of pills) entry.quantity.textContent = format.format(counts[status || "all"] ?? 0);
        })
        .catch(() => {});
      function cell(value) {
        const col = node("td");
        col.append(value);
        return col;
      }
      function append(items, { page, query, target = rows }) {
        if (!staff && page === 1 && !Object.keys(query).length) recent = items.slice(0, 3);
        const categories = new Map(categoryOptions());
        for (const item of items) {
          const row = node("tr", undefined, "ticket-row");
          const link = button(item.subject, () => open(item.id), "ticket-subject");
          const info = node("span", "#" + item.code, "ticket-code");
          const subject = node("div", undefined, "ticket-subject-cell");
          subject.append(link, info);
          const state = node("span");
          state.append(statusBadge(item.status));
          if (item.escalatedAt && !item.firstReplyAt && ["new", "working", "waiting"].includes(item.status))
            state.append(node("span", t("overdue"), "ticket-overdue"));
          const updated = node("time", fmt(item.updatedAt));
          if (item.updatedAt) updated.dateTime = item.updatedAt;
          row.append(cell(subject), cell(categories.get(item.category) || item.category), cell(state));
          if (staff) row.append(cell(priorityBadge(item.priority)));
          row.append(cell(updated));
          for (const [index, col] of Array.from(row.cells).entries()) {
            if (index) col.dataset.label = t(columns[index]);
          }
          target.append(row);
        }
      }
      const fetchPage = ({ page, cursor, limit, query, signal, numbered }) => {
        const params = new URLSearchParams(query);
        if (limit !== undefined) {
          params.set("limit", limit);
          params.set("table", "1");
        }
        if (numbered) params.set("page", page);
        else if (cursor) params.set("cursor", cursor);
        return api("/tickets?" + params, { signal });
      };
      const onEmpty = () => {
        empty.textContent = t(Object.keys(filters).length ? "empty" : staff ? "empty_queue" : "empty_mine");
        empty.hidden = false;
      };
      if (!guest && App.ui?.dataTable) {
        table = App.ui.dataTable({
          tableId: staff ? "admin.support-tickets" : "account.support-tickets",
          preferencesUrl: endpoint + "/table-presentation",
          emptyLabel: t("empty"),
          translate: (key, params) => App.t(["table_controls", key].join("."), params),
          target: rows,
          mode: "cursor",
          query: filters,
          fetchPage,
          append,
          onError: failed,
          isActive: () => !signal.aborted && rows.isConnected
        });
      } else if (App.ui?.remoteTable) {
        table = App.ui.remoteTable({
          target: rows,
          scrollRoot: wrap,
          mode: "cursor",
          limit: 20,
          query: filters,
          fetchPage,
          append,
          onEmpty,
          reset() {
            rows.replaceChildren();
            empty.hidden = true;
            wrap.scrollTop = 0;
          },
          isActive: () => !signal.aborted && rows.isConnected
        });
      } else {
        const more = button(t("more"), () => next());
        let cursor,
          page = 0;
        async function next() {
          try {
            more.disabled = true;
            const result = await fetchPage({ cursor, query: filters, signal });
            if (signal.aborted) return;
            append(result.items, { page: ++page, query: filters });
            cursor = result.nextCursor;
            more.hidden = !cursor;
            if (!rows.childElementCount) onEmpty();
          } catch (error) {
            if (!signal.aborted) failed(error);
          } finally {
            more.disabled = false;
          }
        }
        content.append(more);
        await next();
      }
    }

    async function newTicket(signal) {
      await loadMeta();
      if (signal.aborted) return;
      view.replaceChildren();
      if (!guest) {
        const url = new URL(location.href);
        url.pathname = "/support/tickets/new";
        url.searchParams.delete("ticket");
        history.replaceState(history.state, "", url);
      }
      heading(
        t("new_ticket"),
        t(guest ? "guest_create_hint" : "create_hint"),
        [guest ? signOutButton() : button(t("back"), () => show(list))],
        "message-add"
      );
      const split = node("div", undefined, "ticket-form-layout");
      const form = node("form", undefined, "ticket-compose ticket-surface");
      const subject = input("text", "", 160);
      const category = select(categoryOptions());
      subject.required = category.required = true;
      subject.placeholder = t("subject_hint");
      form.append(field(t("category"), category), field(t("subject"), subject));
      const message = editor(form, { openImages: () => images.open() });
      const images = attachmentInput(form);
      const requestKey = crypto.randomUUID?.();
      const send = submit(
        form,
        t("create"),
        async () => {
          const content = await message.data();
          const attachments = await upload(await images.files(), signal);
          const item = await api("/tickets", {
            method: "POST",
            signal,
            data: { subject: subject.value, category: category.value, ...content, attachments, requestKey }
          });
          open(item.id);
        },
        failed
      );
      if (!staff) keepComposerActionVisible(form, send, signal);
      split.append(form);
      const context = node("aside", undefined, "ticket-sidebar ticket-form-sidebar");
      const tip = node("section", undefined, "ticket-surface ticket-contact ticket-tip");
      tip.append(icon("shield-tick"), node("h3", t("before_sending")), paragraph(t("ticket_tip")));
      context.append(tip);
      if (requester?.name || requester?.email) {
        const contact = node("section", undefined, "ticket-surface ticket-contact");
        contact.append(node("h3", t("requester")));
        if (requester.name) contact.append(node("strong", requester.name));
        if (requester.email) contact.append(paragraph(requester.email));
        context.append(contact);
      }
      if (recent.length) {
        const last = node("section", undefined, "ticket-surface ticket-recent");
        last.append(node("h3", t("recent_tickets")));
        for (const item of recent) {
          const entry = node("div", undefined, "ticket-recent-entry");
          entry.append(
            button(item.subject, () => open(item.id), "ticket-subject"),
            statusBadge(item.status)
          );
          last.append(entry);
        }
        context.append(last);
      }
      split.append(context);
      view.append(split);
    }

    function open(id) {
      locationTicket(id);
      show(signal => detail(id, signal));
    }
    function manage(ticket, container) {
      const form = node("form", undefined, "ticket-management");
      const status = select(
        [ticket.status, ...(nextStatuses[ticket.status] || [])].map(value => [value, statusText(value)]),
        ticket.status
      );
      const priority = select(
        priorities.map(value => [value, priorityText(value)]),
        ticket.priority
      );
      const assignees = [["", t("unassigned")], ...teamOptions()];
      if (ticket.assignee && !assignees.some(([id]) => id === ticket.assignee))
        assignees.push([ticket.assignee, t("unavailable_staff")]);
      const assignee = select(assignees, ticket.assignee);
      form.append(field(t("status"), status), field(t("priority"), priority), field(t("assignee"), assignee));
      submit(
        form,
        t("save"),
        async () => {
          const data = { status: status.value, priority: priority.value };
          if (assignee.value !== (ticket.assignee || "")) data.assignee = assignee.value || null;
          await api("/tickets/" + ticket.id, { method: "PATCH", data });
          open(ticket.id);
        },
        failed
      );
      container.append(form);
    }
    function merge(ticket, container) {
      const disclosure = document.createElement("details");
      disclosure.className = "ticket-disclosure";
      disclosure.append(node("summary", t("merge"), "fw-semibold"));
      const form = node("form", undefined, "d-flex flex-column pt-3");
      const into = input("text", "", 24);
      into.required = true;
      into.pattern = "[a-fA-F0-9]{24}";
      form.append(paragraph(t("merge_help")), field(t("merge_target"), into));
      submit(
        form,
        t("merge"),
        async () => {
          await api("/tickets/" + ticket.id + "/merge", { method: "POST", data: { into: into.value } });
          open(ticket.id);
        },
        failed
      );
      disclosure.append(form);
      container.append(disclosure);
    }
    function conversation(ticket, container) {
      const items = node("ol", undefined, "ticket-timeline");
      for (const message of ticket.messages) {
        const article = node("li", undefined, "ticket-message-item");
        article.dataset.kind = message.kind;
        const date = node("time", fmt(message.at), "text-muted small");
        date.dateTime = message.at;
        const header = node("div", undefined, "ticket-message-header");
        const author = node("strong", t(`kind_${message.kind}`));
        author.prepend(
          icon(message.kind === "note" ? "lock-2" : message.kind === "staff" ? "messages" : "profile-circle")
        );
        header.append(author, date);
        const text = message.html
          ? node("div", undefined, "ticket-rich-content")
          : paragraph(message.text, "ticket-message-text");
        if (message.html) text.innerHTML = message.html;
        article.append(header, text);
        const images = node("div", undefined, "d-flex flex-wrap gap-3");
        for (const image of message.attachments) {
          const anchor = document.createElement("a");
          anchor.href = endpoint + "/tickets/" + ticket.id + "/attachments/" + image.id;
          anchor.target = "_blank";
          anchor.rel = "noopener noreferrer";
          anchor.title = image.name;
          const preview = node("img", undefined, "ticket-linked-image");
          preview.src = anchor.href;
          preview.alt = image.name;
          preview.loading = "lazy";
          anchor.append(preview);
          images.append(anchor);
        }
        if (message.attachments.length) article.append(images);
        items.append(article);
      }
      container.append(items);
    }
    function reply(ticket, container) {
      const signal = activeView.signal;
      const form = node("form", undefined, "ticket-compose ticket-reply");
      form.tabIndex = -1;
      form.append(node("h3", t("reply_heading")));
      if (staff && meta.templates.length) {
        const options = select([
          ["", t("select_template")],
          ...meta.templates.map((item, i) => [i, item.label + " · " + item.language])
        ]);
        options.addEventListener("change", () => {
          if (options.value === "") return;
          message.setText(meta.templates[Number(options.value)].text);
        });
        form.append(field(t("templates"), options));
      }
      const type = select([
        ["public", t("public_reply")],
        ["note", t("kind_note")]
      ]);
      const mentionPeople = staff ? choosePeople(meta.staff) : null;
      if (staff) {
        const mentionBox = node("fieldset", undefined, "d-none mb-3");
        mentionBox.append(node("legend", t("mention_staff"), "fs-6"), mentionPeople.wrap);
        const hint = paragraph(t("internal_hint"), "ticket-private-hint");
        hint.prepend(icon("lock-2"));
        hint.setAttribute("role", "status");
        hint.hidden = true;
        form.append(field(t("reply_type"), type), hint, mentionBox);
        type.addEventListener("change", () => {
          const note = type.value === "note";
          form.classList.toggle("ticket-internal", note);
          mentionBox.classList.toggle("d-none", !note);
          hint.hidden = !note;
          send.textContent = t(note ? "add_note" : "send");
        });
      }
      const message = editor(form, { openImages: () => images.open() });
      const images = attachmentInput(form);
      const requestKey = crypto.randomUUID?.();
      const send = submit(
        form,
        t("send"),
        async () => {
          const note = staff && type.value === "note";
          const mentions = note ? mentionPeople.selected() : [];
          if (mentions.length > 5) throw new Error(t("mention_limit"));
          const content = await message.data();
          const attachments = await upload(await images.files(), signal);
          const data = { ...content, attachments, note, requestKey, mentions };
          await api("/tickets/" + ticket.id + "/replies", { method: "POST", data, signal });
          open(ticket.id);
        },
        failed
      );
      if (!staff) keepComposerActionVisible(form, send, signal);
      container.append(form);
      return form;
    }
    function rate(ticket, container) {
      const form = node("form", undefined, "ticket-survey");
      const scores = node("fieldset");
      scores.append(node("legend", t("survey"), "fs-6 fw-semibold"));
      for (let value = 1; value <= 5; value++) {
        const option = node("label");
        const radio = input("radio", String(value));
        radio.className = "visually-hidden";
        radio.name = "rating";
        radio.required = true;
        radio.setAttribute("aria-label", value + " / 5");
        option.append(radio, icon("star"), document.createTextNode(value));
        scores.append(option);
      }
      form.append(scores);
      submit(
        form,
        t("rate"),
        async () => {
          await api("/tickets/" + ticket.id + "/rate", {
            method: "POST",
            data: { rating: Number(form.elements.rating.value) }
          });
          open(ticket.id);
        },
        failed
      );
      container.append(form);
    }
    async function detail(id, signal) {
      const [ticket] = await Promise.all([api("/tickets/" + id), loadMeta()]);
      if (signal.aborted) return;
      view.replaceChildren();
      const header = heading(ticket.subject, "#" + ticket.code, [
        guest ? signOutButton() : button(t("back"), () => show(list))
      ]);
      header.querySelector("p").append(statusBadge(ticket.status));
      header.classList.add("ticket-detail-heading");
      const split = node("div", undefined, "ticket-detail-layout");
      const thread = node("section", undefined, "ticket-thread ticket-surface");
      thread.append(node("h3", t("conversation")));
      const sidebar = node("aside", undefined, "ticket-sidebar ticket-surface ticket-detail-sidebar");
      sidebar.append(node("h3", t("ticket_details")));
      const metaList = node("dl", undefined, "ticket-detail-meta");
      const details = [
        ["status", statusBadge(ticket.status)],
        ["category", new Map(categoryOptions()).get(ticket.category) || ticket.category],
        ["created_at", fmt(ticket.createdAt)],
        ["updated_at", fmt(ticket.updatedAt)]
      ];
      if (staff) details.push(["priority", priorityBadge(ticket.priority)]);
      if (staff && ticket.requester)
        details.push(["requester", [ticket.requester.name, ticket.requester.email].filter(Boolean).join(" · ")]);
      if (ticket.rating) details.push(["satisfaction", ticket.rating + " / 5"]);
      for (const [key, value] of details) {
        const desc = node("dd");
        desc.append(value);
        metaList.append(node("dt", t(key)), desc);
      }
      sidebar.append(metaList);
      split.append(sidebar, thread);
      view.append(split);
      if (ticket.mergedInto) {
        const related = String(ticket.mergedInto).toUpperCase();
        sidebar.append(paragraph(t("merged_ticket") + " " + related));
        if (!guest) sidebar.append(button(t("open_related"), () => open(ticket.mergedInto)));
      }
      if (staff && ticket.status !== "closed") {
        manage(ticket, sidebar);
        if (ticket.status !== "resolved") merge(ticket, sidebar);
      }
      conversation(ticket, thread);
      if (staff && ticket.history?.length > 1) {
        const historyBox = node("details", undefined, "ticket-disclosure ticket-history");
        historyBox.append(node("summary", t("history"), "fw-semibold"));
        for (const entry of ticket.history) {
          const row = paragraph(fmt(entry.at) + " · " + t(`history_${entry.action}`));
          if (entry.related) {
            row.append(
              button(
                String(entry.related).toUpperCase(),
                () => open(String(entry.related)),
                "btn btn-link ms-2 p-0 font-monospace"
              )
            );
          }
          historyBox.append(row);
        }
        sidebar.append(historyBox);
      }
      if (!staff && ticket.status === "resolved" && !ticket.mergedInto) {
        sidebar.append(
          button(t("reopen"), async () => {
            try {
              await api("/tickets/" + id + "/reopen", { method: "POST" });
              open(id);
            } catch (error) {
              failed(error);
            }
          })
        );
      }
      if (!staff && ["resolved", "closed"].includes(ticket.status) && !ticket.mergedInto && !ticket.rating)
        rate(ticket, thread);
      if (ticket.status !== "closed" && !ticket.mergedInto) {
        const composer = reply(ticket, thread);
        const jump = button(
          t("jump_reply"),
          () => {
            composer.focus({ preventScroll: true });
            composer.scrollIntoView({ block: "start" });
          },
          "btn btn-sm btn-primary"
        );
        jump.prepend(icon("message-edit"));
        header.querySelector(".ticket-action-row").prepend(jump);
      }
    }

    const guestToken = () => new URLSearchParams(location.hash.slice(1)).get("token");

    async function guestEntry(signal) {
      const requestedMode = new URLSearchParams(location.search).get("mode");
      const token = guestToken();
      if (token) history.replaceState(history.state, "", location.pathname + location.search);
      if (token) {
        view.replaceChildren();
        heading(t("guest_title"), t("verify_intro"), [], "shield-tick");
        const form = node("form", undefined, "ticket-compose ticket-guest-form ticket-surface");
        submit(
          form,
          t("verify_link"),
          async () => {
            const result = await api("/exchange", { method: "POST", data: { token } });
            if (result.ticket) open(result.ticket);
            else show(newTicket);
          },
          failed
        );
        view.append(
          form,
          button(t("send_link"), () => show(guestEntry), "btn btn-sm btn-link mt-2")
        );
        return;
      }
      try {
        const result = await api("/session");
        if (signal.aborted) return;
        if (result.ticket && requestedMode !== "new") return open(result.ticket);
        if (!result.ticket && requestedMode !== "existing") return show(newTicket);
      } catch (error) {
        if (signal.aborted) return;
        if (error.status !== 401) failed(error);
      }
      view.replaceChildren();
      heading(t("guest_title"), t("guest_description"), [], "sms");
      const form = node("form", undefined, "ticket-compose ticket-guest-form ticket-surface");
      const purpose = node("fieldset", undefined, "ticket-purpose");
      purpose.append(node("legend", t("guest_purpose"), "fs-6 mb-2"));
      const choice = (value, key) => {
        const label = node("label", undefined, "d-inline-flex gap-2 align-items-center");
        const radio = input("radio", value);
        radio.className = "form-check-input";
        radio.name = "supportPurpose";
        label.append(radio, node("span", t(key)));
        purpose.append(label);
        return radio;
      };
      const newRequest = choice("new", "guest_new_request");
      const reopen = choice("existing", "guest_open_existing");
      const address = input("email", "", 200);
      address.required = true;
      address.autocomplete = "email";
      const existing = input("text", "", 24);
      existing.pattern = "[a-fA-F0-9]{24}";
      const existingField = field(t("existing_code"), existing);
      form.append(purpose, field(t("email"), address), existingField);
      const captchaBox = node("div", undefined, "mb-4 d-none border rounded p-3");
      captchaBox.setAttribute("data-auth-captcha", "");
      form.append(captchaBox);
      const captcha = window.AuthCaptcha.mount(captchaBox, "support_access");
      signal.addEventListener("abort", captcha.dispose, { once: true });
      const send = submit(
        form,
        t("send_link"),
        async () => {
          await api("/links", {
            method: "POST",
            data: {
              email: address.value,
              ...(reopen.checked ? { ticket: existing.value } : {}),
              captchaToken: await captcha.token()
            },
            signal
          });
          alert.classList.add("d-none");
          captcha.dispose();
          const receipt = node("div", undefined, "ticket-receipt");
          receipt.setAttribute("role", "status");
          receipt.tabIndex = -1;
          receipt.append(
            icon("check-circle"),
            node("h3", t("mail_heading")),
            paragraph(t("guest_sent")),
            paragraph(t("receipt_hint"))
          );
          form.replaceChildren(receipt);
          receipt.focus();
        },
        error => {
          captcha.reset(error);
          failed(error);
        }
      );
      const updatePurpose = () => {
        existingField.classList.toggle("d-none", !reopen.checked);
        existing.required = reopen.checked;
        existing.disabled = !reopen.checked;
        send.textContent = reopen.checked ? t("guest_send_existing") : t("guest_send_new");
      };
      (requestedMode === "existing" ? reopen : newRequest).checked = true;
      purpose.addEventListener("change", updatePurpose);
      updatePurpose();
      view.append(form);
      captcha.configure(captchaSettings || {});
    }

    const knowledgePath = kind => "/knowledge/" + kind;
    const knowledgeTitle = kind => help(kind === "guide" ? "guides" : "faq");
    const showKnowledge = kind => show(signal => knowledgeList(kind, signal));

    async function knowledgeList(kind, signal) {
      const path = knowledgePath(kind);
      const { items, topics } = await api(path);
      if (signal.aborted) return;
      view.replaceChildren();
      staffNav(kind);
      heading(knowledgeTitle(kind), help("manage_intro"), [
        button(help("add_entry"), () => show(() => knowledgeForm(kind, topics)), "btn btn-sm btn-primary")
      ]);
      if (!items.length) {
        view.append(paragraph(help("no_entries"), "ticket-surface ticket-placeholder"));
        return;
      }
      const rows = node("ul", undefined, "ticket-surface list-unstyled ticket-knowledge-list");
      for (const item of items) {
        const row = node("li");
        row.dataset.knowledgeSlug = item.slug;
        const title = node("div", undefined, "ticket-knowledge-title");
        const link = node("a", item.title, "fw-bold");
        link.href = kind === "guide" ? "/support/guides/" + item.slug : "/support/faq#" + item.slug;
        title.append(
          icon(kind === "guide" ? "book-open" : "question-2"),
          link,
          node("span", help("topic_" + item.topic), "help-tag")
        );
        const actions = node("div", undefined, "ticket-action-row");
        actions.append(
          button(help("edit_entry"), () => show(signal => knowledgeForm(kind, topics, item.slug, signal))),
          button(
            help("delete_entry"),
            async () => {
              if (!(await App.confirm(help("confirm_delete")))) return;
              try {
                await api(path + "/" + item.slug, { method: "DELETE", data: { revision: item.revision } });
                showKnowledge(kind);
              } catch (error) {
                failed(error);
              }
            },
            "btn btn-sm btn-light-danger"
          )
        );
        row.append(title, actions);
        rows.append(row);
      }
      view.append(rows);
    }

    async function knowledgeForm(kind, topics, slug, signal = activeView.signal) {
      const path = knowledgePath(kind);
      const isGuide = kind === "guide";
      const [item, guides] = await Promise.all([
        slug ? api(path + "/" + slug) : null,
        isGuide ? null : api(knowledgePath("guide"))
      ]);
      if (signal.aborted) return;
      view.replaceChildren();
      heading(help(slug ? "edit_entry" : "add_entry"), knowledgeTitle(kind), [
        button(t("back"), () => showKnowledge(kind))
      ]);
      const form = node("form", undefined, "ticket-compose ticket-surface ticket-knowledge-form");
      const slugField = input("text", slug || "", 64);
      slugField.required = true;
      slugField.readOnly = Boolean(slug);
      slugField.pattern = "[a-z0-9]+(?:-[a-z0-9]+)*";
      const topic = select(
        topics.map(key => [key, help("topic_" + key)]),
        item?.topic
      );
      const linked =
        guides &&
        select([["", help("no_related_guide")], ...guides.items.map(row => [row.slug, row.title])], item?.guide);
      form.append(field(help("slug"), slugField), field(help("topic"), topic));
      if (linked) form.append(field(help("related_guide"), linked));
      form.append(paragraph(help("translation_hint")));
      const translations = {};
      for (const locale of ["vi", "en"]) {
        const part = node("fieldset", undefined, "ticket-compose ticket-knowledge-translation");
        part.append(node("legend", help("language_" + locale), "h5"));
        const title = input("text", item?.[locale]?.title || "", 160);
        const summary = isGuide ? input("text", item?.[locale]?.summary || "", 320) : null;
        part.append(field(help("entry_title"), title));
        if (summary) part.append(field(help("summary"), summary));
        const content = editor(part, { knowledge: true, labelText: help("body"), initial: item?.[locale]?.html });
        if (!slug)
          title.addEventListener("blur", () => {
            if (slugField.value) return;
            slugField.value = title.value
              .normalize("NFD")
              .replace(/\p{M}/gu, "")
              .toLowerCase()
              .replace(/đ/g, "d")
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-+|-+$/g, "")
              .slice(0, 64)
              .replace(/-$/g, "");
          });
        translations[locale] = { title, summary, content };
        form.append(part);
      }
      submit(
        form,
        help("publish_entry"),
        async () => {
          const data = {
            slug: slugField.value.trim(),
            topic: topic.value,
            guide: linked?.value,
            revision: item?.revision
          };
          for (const [locale, { title, summary, content }] of Object.entries(translations)) {
            const html = await content.html();
            if (title.value.trim() || summary?.value.trim() || htmlToText(html))
              data[locale] = { title: title.value.trim(), summary: summary?.value.trim(), html };
          }
          await api(slug ? path + "/" + slug : path, { method: slug ? "PUT" : "POST", data, signal });
          App.toast?.(t("saved"));
          showKnowledge(kind);
        },
        failed
      );
      view.append(form);
    }

    async function reports(signal) {
      await loadMeta();
      if (signal.aborted) return;
      view.replaceChildren();
      staffNav("reports");
      heading(t("reports"), null, [], "chart-simple");
      const now = new Date();
      const day = 86400000;
      const datePart = value => {
        const date = new Date(value);
        return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
          .map(part => String(part).padStart(2, "0"))
          .join("-");
      };
      const since = input("date", datePart(now - 30 * day));
      const until = input("date", datePart(now));
      const categories = select([["", t("all")], ...categoryOptions()]);
      const people = select([["", t("all")], ...teamOptions()]);
      since.required = until.required = true;
      const form = node("form", undefined, "ticket-filters ticket-report-filters ticket-surface");
      form.append(
        field(t("from"), since),
        field(t("to"), until),
        field(t("category"), categories),
        field(t("assignee"), people)
      );
      const report = node("dl", undefined, "ticket-metrics");
      report.setAttribute("aria-live", "polite");
      const number = new Intl.NumberFormat(document.documentElement.lang, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1
      });
      const hours = value => (value === null ? "—" : number.format(value / 3600000) + " h");
      const load = async () => {
        const start = new Date(since.value + "T00:00:00");
        const end = new Date(until.value + "T00:00:00");
        end.setDate(end.getDate() + 1);
        const query = new URLSearchParams({ from: start.toISOString(), to: end.toISOString() });
        if (categories.value) query.set("category", categories.value);
        if (people.value) query.set("assignee", people.value);
        report.setAttribute("aria-busy", "true");
        let data;
        try {
          data = await api("/reports?" + query, { signal });
        } finally {
          report.removeAttribute("aria-busy");
        }
        if (signal.aborted) return;
        const values = {
          tickets: data.tickets,
          answered: data.answered,
          resolved: data.resolved,
          first_reply: hours(data.firstReplyMs),
          resolution: hours(data.resolutionMs),
          satisfaction: data.satisfaction === null ? "—" : number.format(data.satisfaction) + " / 5",
          rated: data.rated
        };
        const symbols = {
          tickets: "messages",
          answered: "send",
          resolved: "check-circle",
          first_reply: "timer",
          resolution: "time",
          satisfaction: "star",
          rated: "people"
        };
        report.replaceChildren(
          ...Object.entries(values).map(([key, value]) => {
            const card = node("div", undefined, "ticket-surface ticket-metric");
            const title = node("dt", t(key));
            title.prepend(icon(symbols[key]));
            card.append(title, node("dd", value));
            return card;
          })
        );
      };
      const run = submit(form, t("filter"), load, failed);
      view.append(form, report);
      run.disabled = true;
      try {
        await load();
      } finally {
        run.disabled = false;
      }
    }

    function choosePeople(people, initial = []) {
      const wrap = node("div", undefined, "ticket-people");
      for (const user of people) {
        const label = node("label", undefined, "form-check form-check-sm");
        const box = node("input", undefined, "form-check-input");
        box.type = "checkbox";
        box.value = user.id;
        box.checked = initial.includes(user.id);
        label.append(box, node("span", user.name, "form-check-label"));
        wrap.append(label);
      }
      return { wrap, selected: () => Array.from(wrap.querySelectorAll("input:checked"), control => control.value) };
    }
    function routingRule(form, key, initial, people) {
      const block = node("fieldset", undefined, "ticket-rule");
      const mode = select(
        [
          ["all", t("all_staff")],
          ["selected", t("selected_staff")]
        ],
        initial.mode
      );
      mode.setAttribute("aria-label", t(key));
      const chooser = choosePeople(people, initial.users);
      const summary = paragraph("");
      const update = () => {
        chooser.wrap.hidden = mode.value !== "selected";
        chooser.wrap.classList.toggle("d-none", mode.value !== "selected");
        const selected = new Set(chooser.selected());
        const names = people.filter(user => mode.value === "all" || selected.has(user.id)).map(user => user.name);
        summary.textContent = names.length ? t("recipients") + " · " + names.join(", ") : t("no_recipients");
        summary.classList.toggle("text-danger", !names.length);
      };
      block.append(node("legend", t(key), "float-none w-auto fs-6"), mode, chooser.wrap, summary);
      block.addEventListener("change", update);
      form.append(block);
      update();
      return () => ({ mode: mode.value, users: chooser.selected() });
    }
    function categoriesEditor(form, config, people) {
      const box = node("fieldset", undefined, "ticket-surface ticket-config-group");
      box.append(node("legend", t("category")));
      const items = [];
      function add(item = { id: "", vi: "", en: "", assignees: [] }) {
        const row = node("div", undefined, "ticket-config-item ticket-category");
        const key = input("text", item.id, 30);
        const vi = input("text", item.vi, 70);
        const en = input("text", item.en, 70);
        key.pattern = "[a-z][a-z0-9-]{0,29}";
        key.required = vi.required = en.required = true;
        key.readOnly = Boolean(item.id);
        const peopleInput = choosePeople(people, item.assignees);
        row.append(
          field(t("slug"), key),
          field(t("vietnamese"), vi),
          field(t("english"), en),
          paragraph(t("auto_assign")),
          peopleInput.wrap,
          button(t("remove"), () => row.remove(), "btn btn-sm btn-light-danger mt-2")
        );
        items.push({
          row,
          get: () => ({ id: key.value, vi: vi.value, en: en.value, assignees: peopleInput.selected() })
        });
        box.insertBefore(row, addButton);
      }
      const addButton = button(t("add_category"), () => add());
      box.append(addButton);
      for (const category of config.categories) add(category);
      form.append(box);
      return () => items.filter(item => item.row.isConnected).map(item => item.get());
    }
    function templateEditor(form, config) {
      const box = node("fieldset", undefined, "ticket-surface ticket-config-group");
      box.append(node("legend", t("templates")));
      const items = [];
      function add(item = { label: "", text: "", language: "vi" }) {
        const row = node("div", undefined, "ticket-config-item ticket-template");
        const label = input("text", item.label, 100);
        const text = node("textarea", undefined, textClass);
        text.rows = 3;
        text.maxLength = 10000;
        text.value = item.text;
        label.required = text.required = true;
        const lang = select(
          [
            ["vi", t("vietnamese")],
            ["en", t("english")]
          ],
          item.language
        );
        row.append(
          field(t("subject"), label),
          field(t("message"), text),
          field(t("language"), lang),
          button(t("remove"), () => row.remove(), "btn btn-sm btn-light-danger")
        );
        items.push({ row, get: () => ({ label: label.value, text: text.value, language: lang.value }) });
        box.insertBefore(row, addButton);
      }
      const addButton = button(t("add_template"), () => add());
      box.append(addButton);
      for (const item of config.templates) add(item);
      form.append(box);
      return () => items.filter(item => item.row.isConnected).map(item => item.get());
    }
    async function configuration(signal) {
      const { settings, staff: people } = await api("/settings");
      if (signal.aborted) return;
      view.replaceChildren();
      staffNav("settings");
      const emailActivity = node("a", t("email_activity"), "btn btn-sm btn-light-primary");
      emailActivity.href = "/admin?tab=outbox";
      const emailTemplates = node("a", t("email_templates"), "btn btn-sm btn-light-primary");
      emailTemplates.href = "/admin?tab=emails";
      heading(t("settings"), null, [emailActivity, emailTemplates], "setting-2");
      const form = node("form", undefined, "ticket-settings");
      const notifications = node("fieldset", undefined, "ticket-surface ticket-config-group ticket-channels");
      notifications.append(node("legend", t("notify_team")));
      const inApp = routingRule(notifications, "in_app", settings.inApp, people);
      const email = routingRule(notifications, "email_channel", settings.email, people);
      const escalation = routingRule(notifications, "escalation", settings.escalation, people);
      const deadlines = node("fieldset", undefined, "ticket-surface ticket-config-group ticket-deadlines");
      const hours = input("number", settings.replyHours);
      const days = input("number", settings.autoCloseDays);
      hours.min = days.min = "1";
      hours.max = "720";
      days.max = "90";
      hours.required = days.required = true;
      deadlines.append(
        node("legend", t("deadlines")),
        field(t("reply_hours"), hours),
        field(t("auto_close_days"), days)
      );
      form.append(notifications, deadlines);
      const categories = categoriesEditor(form, settings, people);
      const templates = templateEditor(form, settings);
      submit(
        form,
        t("save"),
        async () => {
          await api("/settings", {
            method: "PUT",
            data: {
              inApp: inApp(),
              email: email(),
              escalation: escalation(),
              replyHours: Number(hours.value),
              autoCloseDays: Number(days.value),
              categories: categories(),
              templates: templates()
            }
          });
          meta = null;
          alert.classList.add("d-none");
          App.toast(t("saved"));
        },
        failed
      );
      view.append(form);
    }

    const initialTicket = ticket || new URLSearchParams(location.search).get("ticket");
    const guestNavigation = new AbortController();
    if (guest) {
      window.addEventListener(
        "hashchange",
        () => {
          if (guestToken()) show(guestEntry);
        },
        { signal: guestNavigation.signal }
      );
      show(guestEntry);
    } else if (idPattern.test(initialTicket || "")) open(initialTicket);
    else if (start === "new") show(newTicket);
    else show(list);
    return () => {
      guestNavigation.abort();
      releaseView();
    };
  }

  window.SupportPage = { mount };
  function initialize() {
    const root = document.querySelector("[data-support-root]");
    if (!root || root.dataset.supportMounted) return;
    root.dataset.supportMounted = "1";
    const cleanup = mount(root.querySelector("[data-support-content]"), {
      mode: root.dataset.supportMode,
      admin: root.dataset.supportRole === "admin",
      requester: { name: root.dataset.requesterName, email: root.dataset.requesterEmail },
      release: root.dataset.release,
      ticket: root.dataset.supportTicket,
      start: root.dataset.supportStart,
      captchaSettings: root.dataset.supportMode === "guest" ? window.AuthCaptcha.settingsFrom(root) : undefined
    });
    App.onPageCleanup?.(cleanup);
  }
  if (window.App) initialize();
  else document.addEventListener("DOMContentLoaded", initialize, { once: true });
})();
