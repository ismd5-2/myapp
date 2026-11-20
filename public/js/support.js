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

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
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
      try {
        await work();
      } catch (error) {
        if (error.name !== "AbortError") showError(error);
      } finally {
        save.disabled = false;
      }
    });
  }

  function mount(host, { mode, admin = false, requester, release = "dev", ticket, start }) {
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
    const alert = node("p", "", "alert alert-danger d-none");
    alert.setAttribute("role", "alert");
    host.replaceChildren(alert, view);

    let meta;
    let activeView = new AbortController();
    let table;
    let afterReplace;
    let filters = {};
    let recent = [];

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
      const loading = node("div", undefined, "ticket-placeholder");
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
            view.replaceChildren(paragraph(t("failed"), "ticket-placeholder"), actions);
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
        headers.set("X-CSRF-Token", document.querySelector("meta[name='csrf-token']")?.content || "");
        if (file) {
          headers.set("Content-Type", file.type);
          headers.set("X-Support-Filename", encodeURIComponent(file.name.slice(0, 160)));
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
        throw error;
      }
      if (!value) throw new Error(t("failed"));
      return value.data;
    }
    async function upload(images) {
      if (images.length > 5 || images.some(file => file.size > maxBytes || !allowedTypes.includes(file.type)))
        throw new Error(t("image_limit"));
      const ids = [];
      for (const image of images) {
        if (image.size <= chunkSize) {
          ids.push((await api("/attachments", { method: "POST", file: image })).id);
          continue;
        }
        const { id } = await api("/attachments/chunks", {
          method: "POST",
          data: { mime: image.type, size: image.size, name: image.name.slice(0, 160) }
        });
        for (let offset = 0; offset < image.size; offset += chunkSize) {
          await api("/attachments/chunks/" + id, {
            method: "PATCH",
            chunk: image.slice(offset, offset + chunkSize),
            offset
          });
        }
        ids.push(id);
      }
      return ids;
    }
    function attachmentInput(form) {
      const block = node("div", undefined, "ticket-attachments");
      block.append(node("h3", t("images"), "ticket-field-heading"));
      const drop = node("label", undefined, "ticket-dropzone");
      const images = node("input");
      images.type = "file";
      images.accept = allowedTypes.join(",");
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
      const onlyFiles = () => Array.from(selected.values(), item => item.file);
      const cleanup = () => {
        for (const item of selected.values()) URL.revokeObjectURL(item.url);
        selected.clear();
      };
      afterReplace = cleanup;

      function add(files) {
        const incoming = new Map(
          Array.from(files, file => [[file.name, file.size, file.lastModified].join(":"), file])
        );
        for (const key of selected.keys()) incoming.delete(key);
        if (
          selected.size + incoming.size > 5 ||
          Array.from(incoming.values()).some(
            file => !file.size || file.size > maxBytes || !allowedTypes.includes(file.type)
          )
        ) {
          failed(new Error(t("image_limit")));
          return;
        }
        for (const [key, file] of incoming) {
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
              row.remove();
              images.focus();
            },
            "btn btn-sm btn-light ticket-file-remove"
          );
          remove.setAttribute("aria-label", t("remove") + " " + file.name);
          row.append(image, name, remove);
          preview.append(row);
          selected.set(key, { file, url });
        }
      }

      images.addEventListener("change", () => {
        add(images.files);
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
        add(event.dataTransfer.files);
      });
      block.append(drop, paragraph(t("image_limit"), "ticket-attachment-hint"), preview);
      form.append(block);
      return onlyFiles;
    }

    function editor(form) {
      const wrap = node("div", undefined, "ticket-editor");
      const message = node("textarea", undefined, "form-control ticket-message");
      message.id = "support-message";
      message.rows = 6;
      message.maxLength = 10000;
      message.required = true;
      message.dataset.uiAutosize = "";
      const label = node("label", t("message"), "ticket-field-heading");
      label.htmlFor = message.id;
      const bar = node("div", undefined, "ticket-editor-toolbar");
      const tools = node("div", undefined, "ticket-editor-tools");
      const preview = node("div", undefined, "ticket-message-preview");
      preview.hidden = true;
      preview.tabIndex = 0;
      preview.setAttribute("aria-label", t("preview"));
      const format = (label, prefix) =>
        button(
          label,
          () => {
            message.focus();
            const { selectionStart, selectionEnd, value } = message;
            const start = selectionStart ? value.lastIndexOf("\n", selectionStart - 1) + 1 : 0;
            const end = value.indexOf("\n", Math.max(selectionStart, selectionEnd - 1));
            const stop = end === -1 ? value.length : end;
            const lines = value.slice(start, stop).split("\n");
            const formatted = lines.map((line, index) => prefix(index) + line).join("\n");
            if (value.length + formatted.length - (stop - start) > message.maxLength) return;
            message.setRangeText(formatted, start, stop, "end");
            message.dispatchEvent(new Event("input", { bubbles: true }));
          },
          "btn btn-sm btn-light"
        );
      tools.append(
        format(t("bullet_list"), () => "• "),
        format(t("numbered_list"), index => String(index + 1) + ". "),
        format(t("quote_text"), () => "> ")
      );
      const toggle = button(
        t("preview"),
        () => {
          const entering = preview.hidden;
          if (entering) preview.textContent = message.value.trim() ? message.value : t("preview_empty");
          preview.hidden = !entering;
          message.hidden = entering;
          tools.hidden = entering;
          toggle.textContent = t(entering ? "edit_message" : "preview");
          toggle.setAttribute("aria-pressed", String(entering));
          (entering ? preview : message).focus();
        },
        "btn btn-sm btn-light-primary"
      );
      toggle.setAttribute("aria-pressed", "false");
      message.addEventListener("invalid", () => {
        if (!preview.hidden) toggle.click();
      });
      const counter = node("span", undefined, "ticket-character-count");
      counter.id = "support-message-count";
      message.setAttribute("aria-describedby", counter.id);
      const update = () => {
        counter.textContent =
          new Intl.NumberFormat(document.documentElement.lang).format(message.value.length) + " / 10,000";
      };
      message.addEventListener("input", update);
      update();
      bar.append(tools, toggle);
      wrap.append(bar, message, preview, counter);
      form.append(label, wrap);
      return message;
    }

    function heading(title, description, items = []) {
      const header = node("header", undefined, "ticket-heading");
      const text = node("div", undefined, "ticket-heading-copy");
      text.append(node("h2", title));
      if (description) text.append(paragraph(description));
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

    function top(items) {
      const bar = node("div", undefined, "d-flex flex-wrap gap-2 mb-5");
      bar.append(...items);
      view.append(bar);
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
      const actions = staff
        ? [
            button(t("reports"), () => show(reports)),
            ...(admin ? [button(t("settings"), () => show(configuration))] : [])
          ]
        : [button(t("new_ticket"), () => show(newTicket), "btn btn-sm btn-primary")];
      heading(t(staff ? "staff_queue" : "my_tickets"), t(staff ? "staff_queue_help" : "my_tickets_help"), actions);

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
      function cell(key, value) {
        const col = node("td");
        col.dataset.label = t(key);
        col.append(value);
        return col;
      }
      function append(items, { page, query }) {
        if (!staff && page === 1 && !Object.keys(query).length) recent = items.slice(0, 3);
        const categories = new Map(categoryOptions());
        for (const item of items) {
          const row = node("tr");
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
          row.append(
            cell("subject", subject),
            cell("category", categories.get(item.category) || item.category),
            cell("status", state)
          );
          if (staff) row.append(cell("priority", priorityText(item.priority)));
          row.append(cell("updated_at", updated));
          rows.append(row);
        }
      }
      const fetchPage = ({ cursor, query, signal }) => {
        const params = new URLSearchParams(query);
        if (cursor) params.set("cursor", cursor);
        return api("/tickets?" + params, { signal });
      };
      const onEmpty = () => {
        empty.textContent = t(Object.keys(filters).length ? "empty" : staff ? "empty_queue" : "empty_mine");
        empty.hidden = false;
      };
      if (App.ui?.remoteTable) {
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
      heading(t("new_ticket"), t("create_hint"), [guest ? signOutButton() : button(t("back"), () => show(list))]);
      const split = node("div", undefined, "ticket-form-layout");
      const form = node("form", undefined, "ticket-compose ticket-surface");
      const subject = input("text", "", 160);
      const category = select(categoryOptions());
      subject.required = category.required = true;
      subject.placeholder = t("subject_hint");
      form.append(field(t("category"), category), field(t("subject"), subject));
      const message = editor(form);
      const images = attachmentInput(form);
      const requestKey = crypto.randomUUID?.();
      submit(
        form,
        t("create"),
        async () => {
          const attachments = await upload(images());
          const item = await api("/tickets", {
            method: "POST",
            data: { subject: subject.value, category: category.value, text: message.value, attachments, requestKey }
          });
          open(item.id);
        },
        failed
      );
      split.append(form);
      if (requester?.name || requester?.email || recent.length) {
        const context = node("aside", undefined, "ticket-sidebar ticket-form-sidebar");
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
      }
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
        header.append(node("strong", t(`kind_${message.kind}`)), date);
        const text = paragraph(message.text, "ticket-message-text");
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
      const form = node("form", undefined, "ticket-compose ticket-reply");
      form.append(node("h3", t("reply_heading")));
      if (staff && meta.templates.length) {
        const options = select([
          ["", t("select_template")],
          ...meta.templates.map((item, i) => [i, item.label + " · " + item.language])
        ]);
        options.addEventListener("change", () => {
          if (options.value === "") return;
          if (message.hidden) form.querySelector(".ticket-editor-toolbar [aria-pressed='true']").click();
          message.value = meta.templates[Number(options.value)].text;
          message.dispatchEvent(new Event("input", { bubbles: true }));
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
        form.append(field(t("reply_type"), type), mentionBox);
        type.addEventListener("change", () => mentionBox.classList.toggle("d-none", type.value !== "note"));
      }
      const message = editor(form);
      const images = attachmentInput(form);
      const requestKey = crypto.randomUUID?.();
      submit(
        form,
        t("send"),
        async () => {
          const note = staff && type.value === "note";
          const mentions = note ? mentionPeople.selected() : [];
          if (mentions.length > 5) throw new Error(t("mention_limit"));
          const data = { text: message.value, attachments: await upload(images()), note, requestKey, mentions };
          await api("/tickets/" + ticket.id + "/replies", { method: "POST", data });
          open(ticket.id);
        },
        failed
      );
      container.append(form);
    }
    function rate(ticket, container) {
      const form = node("form", undefined, "border-top my-4 pt-4");
      const score = select([
        ["", t("select_rating")],
        ...[1, 2, 3, 4, 5].map(value => [value, String(value) + " / 5"])
      ]);
      score.required = true;
      form.append(field(t("survey"), score));
      submit(
        form,
        t("rate"),
        async () => {
          await api("/tickets/" + ticket.id + "/rate", { method: "POST", data: { rating: Number(score.value) } });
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
      heading(ticket.subject, "#" + ticket.code, [guest ? signOutButton() : button(t("back"), () => show(list))]);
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
      if (staff) details.push(["priority", priorityText(ticket.priority)]);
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
        const historyBox = node("details", undefined, "my-5");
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
      if (ticket.status !== "closed" && !ticket.mergedInto) reply(ticket, thread);
    }

    async function guestEntry(signal) {
      const token = new URLSearchParams(location.hash.slice(1)).get("token");
      if (token) history.replaceState(history.state, "", location.pathname + location.search);
      if (token) {
        view.replaceChildren();
        heading(t("guest_title"), t("verify_intro"));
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
        if (result.ticket) open(result.ticket);
        else show(newTicket);
        return;
      } catch (error) {
        if (signal.aborted) return;
        if (error.status !== 401) failed(error);
      }
      view.replaceChildren();
      heading(t("guest_title"), t("guest_description"));
      const form = node("form", undefined, "ticket-compose ticket-guest-form ticket-surface");
      const address = input("email", "", 200);
      address.required = true;
      address.autocomplete = "email";
      const existing = input("text", "", 24);
      existing.pattern = "[a-fA-F0-9]{24}";
      form.append(field(t("email"), address), field(t("existing_code"), existing));
      submit(
        form,
        t("send_link"),
        async () => {
          await api("/links", {
            method: "POST",
            data: { email: address.value, ...(existing.value ? { ticket: existing.value } : {}) }
          });
          alert.classList.add("d-none");
          form.replaceChildren(node("p", t("guest_sent"), "alert alert-success mb-0"));
        },
        failed
      );
      view.append(form);
    }

    async function reports(signal) {
      await loadMeta();
      if (signal.aborted) return;
      view.replaceChildren();
      top([button(t("back"), () => show(list))]);
      view.append(node("h2", t("reports"), "h4 mb-4"));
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
      const form = node("form", undefined, "d-flex flex-wrap gap-3 align-items-end");
      form.append(
        field(t("from"), since),
        field(t("to"), until),
        field(t("category"), categories),
        field(t("assignee"), people)
      );
      const report = node("dl", undefined, "row row-cols-2 my-5");
      const hours = value => (value === null ? "—" : (value / 3600000).toFixed(1) + " h");
      const load = async () => {
        const start = new Date(since.value + "T00:00:00");
        const end = new Date(until.value + "T00:00:00");
        end.setDate(end.getDate() + 1);
        const query = new URLSearchParams({ from: start.toISOString(), to: end.toISOString() });
        if (categories.value) query.set("category", categories.value);
        if (people.value) query.set("assignee", people.value);
        const data = await api("/reports?" + query);
        if (signal.aborted) return;
        const values = {
          tickets: data.tickets,
          answered: data.answered,
          resolved: data.resolved,
          first_reply: hours(data.firstReplyMs),
          resolution: hours(data.resolutionMs),
          satisfaction: data.satisfaction === null ? "—" : data.satisfaction.toFixed(1) + " / 5",
          rated: data.rated
        };
        report.replaceChildren(
          ...Object.entries(values).flatMap(([key, value]) => [node("dt", t(key)), node("dd", value)])
        );
      };
      submit(form, t("filter"), load, failed);
      view.append(form, report);
      await load();
    }

    function choosePeople(people, initial = []) {
      const wrap = node("div", undefined, "d-flex flex-wrap gap-3");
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
      const block = node("fieldset", undefined, "border rounded p-4 my-3");
      const mode = select(
        [
          ["all", t("all_staff")],
          ["selected", t("selected_staff")]
        ],
        initial.mode
      );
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
      const box = node("fieldset", undefined, "border rounded p-4 my-3");
      box.append(node("legend", t("category"), "float-none w-auto fs-6"));
      const items = [];
      function add(item = { id: "", vi: "", en: "", assignees: [] }) {
        const row = node("div", undefined, "border-bottom mb-3 pb-3");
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
      const box = node("fieldset", undefined, "border rounded p-4 my-3");
      box.append(node("legend", t("templates"), "float-none w-auto fs-6"));
      const items = [];
      function add(item = { label: "", text: "", language: "vi" }) {
        const row = node("div", undefined, "border-bottom mb-3 pb-3");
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
      top([button(t("back"), () => show(list))]);
      view.append(node("h2", t("settings"), "h4 mb-4"));
      const form = node("form");
      const inApp = routingRule(form, "in_app", settings.inApp, people);
      const email = routingRule(form, "email_channel", settings.email, people);
      const escalation = routingRule(form, "escalation", settings.escalation, people);
      const hours = input("number", settings.replyHours);
      const days = input("number", settings.autoCloseDays);
      hours.min = days.min = "1";
      hours.max = "720";
      days.max = "90";
      hours.required = days.required = true;
      form.append(field(t("reply_hours"), hours), field(t("auto_close_days"), days));
      const categories = categoriesEditor(form, settings, people);
      const templates = templateEditor(form, settings);
      const status = node("p", "", "text-success mt-3");
      status.setAttribute("role", "status");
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
          status.textContent = t("saved");
        },
        failed
      );
      const emailActivity = node("a", t("email_activity"), "btn btn-sm btn-light-primary ms-2");
      emailActivity.href = "/admin?tab=outbox";
      const emailTemplates = node("a", t("email_templates"), "btn btn-sm btn-light-primary ms-2");
      emailTemplates.href = "/admin?tab=emails";
      view.append(form, status, emailActivity, emailTemplates);
    }

    const initialTicket = ticket || new URLSearchParams(location.search).get("ticket");
    if (guest) show(guestEntry);
    else if (idPattern.test(initialTicket || "")) open(initialTicket);
    else if (start === "new") show(newTicket);
    else show(list);
    return releaseView;
  }

  window.SupportPage = { mount };
  function initialize() {
    const root = document.querySelector("[data-support-root]");
    if (!root || root.dataset.supportMounted) return;
    root.dataset.supportMounted = "1";
    const cleanup = mount(root.querySelector("[data-support-content]"), {
      mode: root.dataset.supportMode,
      requester: { name: root.dataset.requesterName, email: root.dataset.requesterEmail },
      release: root.dataset.release,
      ticket: root.dataset.supportTicket,
      start: root.dataset.supportStart
    });
    App.onPageCleanup?.(cleanup);
  }
  if (window.App) initialize();
  else document.addEventListener("DOMContentLoaded", initialize, { once: true });
})();
