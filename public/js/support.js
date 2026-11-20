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

  function mount(host, { mode, admin = false }) {
    const staff = mode === "staff";
    const guest = mode === "guest";
    const endpoint = staff ? "/api/admin/support" : guest ? "/api/support/guest" : "/api/support";
    const view = node("div");
    const alert = node("p", "", "alert alert-danger d-none");
    alert.setAttribute("role", "alert");
    host.replaceChildren(alert, view);

    let meta;
    let activeView = new AbortController();
    let table;
    let afterReplace;
    let filters = {};

    function failed(error) {
      alert.textContent = error.message || t("failed");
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
      view.replaceChildren(paragraph(t("loading")));
      const signal = activeView.signal;
      Promise.resolve()
        .then(() => render(signal))
        .catch(error => {
          if (!signal.aborted) {
            view.replaceChildren();
            if (!guest) view.append(button(t("back"), () => show(list)));
            failed(error);
          }
        });
    }
    function locationTicket(id) {
      if (guest) return;
      const url = new URL(location.href);
      if (id) url.searchParams.set("ticket", id);
      else url.searchParams.delete("ticket");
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
    async function upload(input) {
      const images = Array.from(input.files || []);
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
      const images = input("file");
      images.accept = allowedTypes.join(",");
      images.multiple = true;
      const preview = node("div", "", "d-flex flex-wrap gap-3 mb-3");
      let urls = [];
      const reset = () => {
        for (const url of urls) URL.revokeObjectURL(url);
        urls = [];
        preview.replaceChildren();
      };
      afterReplace = reset;
      images.addEventListener("change", () => {
        reset();
        const files = Array.from(images.files || []);
        if (files.length > 5 || files.some(file => file.size > maxBytes || !allowedTypes.includes(file.type))) {
          images.value = "";
          failed(new Error(t("image_limit")));
          return;
        }
        alert.classList.add("d-none");
        for (const file of files) {
          const image = node("img", undefined, "rounded w-75px h-75px object-fit-cover");
          image.alt = file.name;
          image.src = URL.createObjectURL(file);
          urls.push(image.src);
          preview.append(image);
        }
      });
      form.append(field(t("images"), images), paragraph(t("image_limit"), "text-muted small"), preview);
      return images;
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
    function listFilters() {
      const form = node("form", undefined, "d-flex flex-wrap align-items-end gap-3 mb-5");
      const status = select([["", t("all")], ...statuses.map(value => [value, statusText(value)])], filters.status);
      form.append(field(t("status"), status));
      const fields = { status };
      if (staff) {
        fields.category = select([["", t("all")], ...categoryOptions()], filters.category);
        fields.priority = select(
          [["", t("all")], ...priorities.map(value => [value, priorityText(value)])],
          filters.priority
        );
        fields.assignee = select(
          [["", t("all")], ["unassigned", t("unassigned")], ["me", t("assigned_to_me")], ...teamOptions()],
          filters.assignee
        );
        fields.code = input("search", filters.code, 24);
        for (const key of ["category", "priority", "assignee", "code"]) form.append(field(t(key), fields[key]));
      }
      submit(
        form,
        t("filter"),
        () => {
          filters = Object.fromEntries(
            Object.entries(fields)
              .map(([key, control]) => [key, control.value.trim()])
              .filter(([, value]) => value)
          );
          show(list);
        },
        failed
      );
      return form;
    }

    async function list(signal) {
      await loadMeta();
      if (signal.aborted) return;
      locationTicket(null);
      view.replaceChildren();
      if (staff) {
        const initial = [
          button(t("reports"), () => show(reports)),
          ...(admin ? [button(t("settings"), () => show(configuration))] : [])
        ];
        top(initial);
      } else {
        top([button(t("new_ticket"), () => show(newTicket), "btn btn-sm btn-primary")]);
      }
      view.append(listFilters());
      const wrap = node("div", undefined, "table-responsive");
      const listing = node("table", undefined, "table table-row-dashed align-middle");
      const head = document.createElement("thead");
      const headings = document.createElement("tr");
      for (const key of ["subject", "status", "updated_at"]) {
        const th = node("th", t(key));
        th.scope = "col";
        headings.append(th);
      }
      const rows = document.createElement("tbody");
      head.append(headings);
      listing.append(head, rows);
      wrap.append(listing);
      view.append(wrap);
      function append(items) {
        for (const item of items) {
          const row = document.createElement("tr");
          const subject = document.createElement("td");
          subject.append(
            button(item.subject, () => open(item.id), "btn btn-link p-0 text-start text-break"),
            node("div", item.code, "text-muted small font-monospace")
          );
          const state = node("td", statusText(item.status));
          if (item.escalatedAt && !item.firstReplyAt && ["new", "working", "waiting"].includes(item.status))
            state.append(node("div", t("overdue"), "text-danger small"));
          row.append(subject, state, node("td", fmt(item.updatedAt)));
          rows.append(row);
        }
      }
      const fetchPage = ({ cursor, signal }) => {
        const query = new URLSearchParams(filters);
        if (cursor) query.set("cursor", cursor);
        return api("/tickets?" + query, { signal });
      };
      if (App.ui?.remoteTable) {
        table = App.ui.remoteTable({
          target: rows,
          mode: "cursor",
          limit: 20,
          fetchPage,
          append,
          isActive: () => !signal.aborted && rows.isConnected
        });
      } else {
        const more = button(t("more"), () => next());
        let cursor;
        async function next() {
          try {
            more.disabled = true;
            const result = await fetchPage({ cursor, signal });
            if (signal.aborted) return;
            append(result.items);
            cursor = result.nextCursor;
            more.hidden = !cursor;
            if (!rows.childElementCount) wrap.before(paragraph(t("empty")));
          } catch (error) {
            if (!signal.aborted) failed(error);
          } finally {
            more.disabled = false;
          }
        }
        view.append(more);
        await next();
      }
    }

    async function newTicket(signal) {
      await loadMeta();
      if (signal.aborted) return;
      view.replaceChildren();
      top([guest ? signOutButton() : button(t("back"), () => show(list))]);
      view.append(node("h2", t("new_ticket"), "h4 mb-4"));
      const form = node("form", undefined, "d-flex flex-column");
      const subject = input("text", "", 160);
      const category = select(categoryOptions());
      const message = node("textarea", undefined, textClass);
      message.rows = 6;
      message.maxLength = 10000;
      subject.required = message.required = category.required = true;
      form.append(field(t("subject"), subject), field(t("category"), category), field(t("message"), message));
      const images = attachmentInput(form);
      const requestKey = crypto.randomUUID?.();
      submit(
        form,
        t("create"),
        async () => {
          const attachments = await upload(images);
          const item = await api("/tickets", {
            method: "POST",
            data: { subject: subject.value, category: category.value, text: message.value, attachments, requestKey }
          });
          open(item.id);
        },
        failed
      );
      view.append(form);
    }

    function open(id) {
      locationTicket(id);
      show(signal => detail(id, signal));
    }
    function manage(ticket) {
      const form = node("form", undefined, "d-flex flex-wrap align-items-end gap-3 pt-4");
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
      view.append(form);
    }
    function merge(ticket) {
      const disclosure = document.createElement("details");
      disclosure.className = "my-4";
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
      view.append(disclosure);
    }
    function conversation(ticket) {
      const items = node("ol", undefined, "list-unstyled mt-5");
      for (const message of ticket.messages) {
        const article = node("li", undefined, "border rounded px-4 py-3 mb-3");
        if (message.kind === "note") article.classList.add("bg-light-warning");
        const date = node("time", fmt(message.at), "text-muted small");
        date.dateTime = message.at;
        const header = node("div", undefined, "d-flex justify-content-between align-items-center gap-3 mb-2");
        header.append(node("strong", t(`kind_${message.kind}`)), date);
        const text = paragraph(message.text, "text-break");
        text.style.whiteSpace = "pre-wrap";
        article.append(header, text);
        const images = node("div", undefined, "d-flex flex-wrap gap-3");
        for (const image of message.attachments) {
          const anchor = document.createElement("a");
          anchor.href = endpoint + "/tickets/" + ticket.id + "/attachments/" + image.id;
          anchor.target = "_blank";
          anchor.rel = "noopener noreferrer";
          anchor.title = image.name;
          const preview = node("img", undefined, "rounded w-100px h-100px object-fit-cover");
          preview.src = anchor.href;
          preview.alt = image.name;
          preview.loading = "lazy";
          anchor.append(preview);
          images.append(anchor);
        }
        article.append(images);
        items.append(article);
      }
      view.append(items);
    }
    function reply(ticket) {
      const form = node("form", undefined, "d-flex flex-column border-top pt-5");
      const message = node("textarea", undefined, textClass);
      message.rows = 5;
      message.maxLength = 10000;
      message.required = true;
      if (staff && meta.templates.length) {
        const options = select([
          ["", t("select_template")],
          ...meta.templates.map((item, i) => [i, item.label + " · " + item.language])
        ]);
        options.addEventListener("change", () => {
          if (options.value !== "") message.value = meta.templates[Number(options.value)].text;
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
      form.append(field(t("message"), message));
      const images = attachmentInput(form);
      const requestKey = crypto.randomUUID?.();
      submit(
        form,
        t("send"),
        async () => {
          const note = staff && type.value === "note";
          const mentions = note ? mentionPeople.selected() : [];
          if (mentions.length > 5) throw new Error(t("mention_limit"));
          const data = { text: message.value, attachments: await upload(images), note, requestKey, mentions };
          await api("/tickets/" + ticket.id + "/replies", { method: "POST", data });
          open(ticket.id);
        },
        failed
      );
      view.append(form);
    }
    function rate(ticket) {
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
      view.append(form);
    }
    async function detail(id, signal) {
      const [ticket] = await Promise.all([api("/tickets/" + id), loadMeta()]);
      if (signal.aborted) return;
      view.replaceChildren();
      top(guest ? [signOutButton()] : [button(t("back"), () => show(list))]);
      view.append(
        node("h2", ticket.subject, "h4 text-break"),
        paragraph(ticket.code + " · " + statusText(ticket.status) + " · " + fmt(ticket.createdAt))
      );
      if (staff && ticket.requester) {
        view.append(paragraph([ticket.requester.name, ticket.requester.email].filter(Boolean).join(" · ")));
      }
      if (ticket.rating) view.append(paragraph(t("satisfaction") + " · " + ticket.rating + " / 5"));
      if (ticket.mergedInto) {
        const related = String(ticket.mergedInto).toUpperCase();
        view.append(paragraph(t("merged_ticket") + " " + related));
        if (!guest) view.append(button(t("open_related"), () => open(ticket.mergedInto)));
      }
      if (staff && ticket.status !== "closed") {
        manage(ticket);
        if (ticket.status !== "resolved") merge(ticket);
      }
      conversation(ticket);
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
        view.append(historyBox);
      }
      if (!staff && ticket.status === "resolved" && !ticket.mergedInto) {
        view.append(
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
        rate(ticket);
      if (ticket.status !== "closed" && !ticket.mergedInto) reply(ticket);
    }

    async function guestEntry(signal) {
      const token = new URLSearchParams(location.hash.slice(1)).get("token");
      if (token) history.replaceState(history.state, "", location.pathname + location.search);
      if (token) {
        view.replaceChildren();
        const form = node("form");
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
      view.append(paragraph(t("guest_description")));
      const form = node("form", undefined, "d-flex flex-column");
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
          view.replaceChildren(node("p", t("guest_sent"), "alert alert-success"));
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

    const initialTicket = new URLSearchParams(location.search).get("ticket");
    if (guest) show(guestEntry);
    else if (idPattern.test(initialTicket || "")) open(initialTicket);
    else show(list);
    return releaseView;
  }

  window.SupportPage = { mount };
  function initialize() {
    const root = document.querySelector("[data-support-root]");
    if (!root || root.dataset.supportMounted) return;
    root.dataset.supportMounted = "1";
    const cleanup = mount(root.querySelector("[data-support-content]"), { mode: root.dataset.supportMode });
    App.onPageCleanup?.(cleanup);
  }
  if (window.App) initialize();
  else document.addEventListener("DOMContentLoaded", initialize, { once: true });
})();
