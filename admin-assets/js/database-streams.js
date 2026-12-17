"use strict";
window.renderDatabaseStreams = ({ host, scope, has, records, el, api, live }) => {
  const t = (key, vars) => App.t(["database_streams", key].join("."), vars);
  const button = (name, cls, click) => {
    const node = el("button", name, "btn btn-sm " + cls);
    node.type = "button";
    node.onclick = click;
    return node;
  };
  const write = has("database.import");
  const read = has("database.export") && has("database.query.read");
  const kinds = [...(write ? ["import"] : []), ...(read ? ["export"] : []), ...(write && read ? ["copy"] : [])];
  if (!kinds.length) return;
  const box = el("details", "", "card border border-gray-200 mt-5");
  box.dataset.dbStreams = "";
  const body = el("div", "", "px-5 pb-5");
  const heading = el("summary", t("title"), "p-5 fw-bold cursor-pointer text-primary");
  box.append(heading, body);
  host.append(box);
  const form = el("fieldset", "", "mw-100");
  const controls = el("div", "", "d-flex flex-wrap align-items-end gap-3 mb-3");
  const help = el("p", t("help"), "text-muted fs-8");
  const selection = el("p", "", "text-muted fs-8 text-break");
  const mapping = el("div", "", "my-3");
  const list = el("div");
  const global = el("div", "", "d-flex flex-wrap align-items-center gap-2");
  const progress = el("progress", "", "w-100 mt-2");
  progress.hidden = true;
  const message = el("div", "", "text-muted fs-8 my-2 text-break");
  message.setAttribute("role", "status");
  const field = (parent, key, values) => {
    const label = el("label", "", "d-flex flex-column gap-1 fs-7 fw-semibold mw-100");
    const input = el(
      values ? "select" : "input",
      "",
      values
        ? "form-select form-select-sm form-select-solid mw-100"
        : "form-control form-control-sm form-control-solid mw-100"
    );
    input.dataset.dbStream = key;
    if (values) {
      input.dataset.uiNative = "";
      for (const name of values) input.add(new Option(t(name), name));
    } else input.maxLength = 120;
    label.append(el("span", t(key)), input);
    parent.append(label);
    return input;
  };
  const op = field(controls, "action", kinds);
  const format = field(controls, "format", ["jsonl", "json", "csv", "xlsx"]);
  const gzipLabel = el("label", "", "form-check form-check-custom gap-2 mb-2");
  const gzip = el("input", "", "form-check-input");
  gzip.type = "checkbox";
  gzip.dataset.dbGzip = "";
  gzipLabel.append(gzip, el("span", "GZIP", "fs-7 fw-semibold"));
  controls.append(gzipLabel);
  const file = field(controls, "file");
  file.type = "file";
  file.accept = ".jsonl,.json,.csv,.xlsx,.gz";
  file.dataset.uiNative = "";
  const database = field(controls, "database");
  const collection = field(controls, "collection");
  const match = field(controls, "source", ["query", "all"]);
  const hints = [];
  let hintRequest;
  for (const input of [database, collection]) {
    const values = el("datalist");
    values.id = "db-stream-" + input.dataset.dbStream;
    input.setAttribute("list", values.id);
    input.dataset.uiNative = "";
    hints.push(values);
    form.append(values);
    input.onfocus = async () => {
      hintRequest?.abort();
      const { signal } = (hintRequest = new AbortController());
      const db = database.value.trim();
      if (input === collection && !db) return;
      try {
        const response = await api(
          input === database ? "databases" : "collections",
          { ...(input === database ? {} : { database: db }), q: input.value, limit: 50 },
          { signal }
        );
        if (!signal.aborted && live())
          values.replaceChildren(
            ...response.items
              .filter(item => input !== database || item.name !== scope.database)
              .map(item => new Option(item.name, item.name))
          );
      } catch (error) {
        if (!signal.aborted && live()) App.toast(error.message, true);
      }
    };
  }
  database.onchange = () => {
    collection.value = "";
    hints[1].replaceChildren();
  };
  function add() {
    if (list.childElementCount >= 128) return;
    const row = el("div", "", "d-flex flex-wrap gap-2 align-items-end border-bottom py-2");
    field(row, "from");
    field(row, "to");
    field(row, "type", ["keep", "string", "number", "int", "long", "decimal", "boolean", "objectId", "date", "json"]);
    row.append(button(t("remove"), "btn-light-danger", () => row.remove()));
    list.append(row);
  }
  const newMapping = button(t("map"), "btn-light-primary", add);
  newMapping.dataset.dbAddMapping = "";
  mapping.append(newMapping, el("div", t("columns"), "text-muted fs-8 mt-2"), list);
  const start = button(t("start"), "btn-primary", run);
  start.dataset.dbScan = "";
  const abort = button(t("stop"), "btn-light-danger", () => request?.abort());
  abort.hidden = true;
  global.append(start, abort);
  form.append(controls, selection, mapping);
  body.append(help, form, global, progress, message);
  const visible = (control, on) => control.parentElement.classList.toggle("d-none", !on);
  function refresh() {
    const copy = op.value === "copy",
      upload = op.value === "import";
    visible(database, copy);
    visible(collection, copy);
    visible(file, upload);
    visible(match, !upload);
    visible(format, !copy);
    mapping.hidden = !upload;
    visible(gzip, !copy && format.value !== "xlsx");
    selection.textContent = t(upload ? "import_help" : copy ? "copy_help" : "export_help", {
      name: scope.database + "." + scope.collection
    });
  }
  op.onchange = refresh;
  format.onchange = refresh;
  file.onchange = () => {
    const name = file.files[0]?.name.toLowerCase() || "";
    const ext = name.replace(/\.gz$/, "").split(".").pop();
    if (["json", "jsonl", "csv", "xlsx"].includes(ext)) format.value = ext;
    gzip.checked = name.endsWith(".gz");
    refresh();
  };
  refresh();
  const base = "/api/admin/core/database-explorer/streams/";
  const digest = async data =>
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");
  let request,
    busy = false,
    lastId = "",
    lastKey = "";
  async function upload(selected, options, signal) {
    if (!selected || !selected.size || selected.size > 128 * 1024 * 1024) throw Error(t("size"));
    const post = async (path, body) => (await App.request(base + path, { method: "POST", body, signal })).data;
    const partSize = 512 * 1024;
    const hashes = [];
    message.textContent = t("hashing");
    for (let offset = 0; offset < selected.size; offset += partSize) {
      signal.throwIfAborted();
      hashes.push(await digest(await selected.slice(offset, offset + partSize).arrayBuffer()));
    }
    const requestId = await digest(
      new TextEncoder().encode(JSON.stringify([scope, options, hashes, Math.floor(Date.now() / 86400000)]))
    );
    const opened = await post("open", { ...options, ...scope, bytes: selected.size, requestId });
    if (opened.partBytes !== partSize) throw Error(t("retry"));
    const known = new Map(opened.received.map(row => [row.seq, row.digest]));
    progress.max = selected.size;
    progress.value = 0;
    progress.hidden = false;
    for (let seq = 0; seq < opened.parts; seq++) {
      signal.throwIfAborted();
      message.textContent = t("sending", { part: seq + 1, count: opened.parts });
      if (known.get(seq) !== hashes[seq]) {
        const data = new Uint8Array(await selected.slice(seq * partSize, (seq + 1) * partSize).arrayBuffer());
        let binary = "";
        for (let offset = 0; offset < data.length; offset += 8192)
          binary += String.fromCharCode(...data.subarray(offset, offset + 8192));
        const receipt = await post("upload", { upload: opened.upload, seq, base64: btoa(binary) });
        if (receipt.digest !== hashes[seq]) throw Error(t("retry"));
      }
      progress.value = Math.min(selected.size, (seq + 1) * partSize);
    }
    return opened.upload;
  }
  async function run() {
    if (busy || !live()) return;
    busy = true;
    const { signal } = (request = new AbortController());
    start.disabled = true;
    form.disabled = true;
    try {
      const input = { ...scope, op: op.value };
      const options = { format: format.value, gzip: format.value !== "xlsx" && gzip.checked };
      if (input.op !== "import") {
        if (match.value === "query" && !records.querySpec) throw Error(t("run_query"));
        input.query = match.value === "query" ? structuredClone(records.querySpec) : {};
        if (input.op === "copy")
          input.target = { database: database.value.trim(), collection: collection.value.trim() };
        else Object.assign(input, options);
      }
      if (!(await App.ensureRecentAuth()) || !live()) return;
      const label = [
        t(input.op),
        scope.database + "." + scope.collection,
        input.op !== "import" ? t(match.value) : file.files[0]?.name,
        input.target && input.target.database + "." + input.target.collection
      ]
        .filter(Boolean)
        .join(" · ");
      if (!(await App.confirm(label)) || !live()) return;
      if (input.op === "import") {
        abort.hidden = false;
        input.mapping = Array.from(list.children, row =>
          Object.fromEntries(
            Array.from(row.querySelectorAll("[data-db-stream]"), node => [node.dataset.dbStream, node.value])
          )
        );
        input.upload = await upload(file.files[0], options, signal);
      }
      if (signal.aborted || !live()) return;
      abort.hidden = true;
      message.textContent = "";
      const identity = JSON.stringify(input);
      if (identity !== lastKey) {
        lastId = crypto.randomUUID();
        lastKey = identity;
      }
      input.requestId = lastId;
      if (await jobs.submit("streams/start", input)) lastKey = "";
    } catch (error) {
      if (live()) message.textContent = signal.aborted ? t("retry") : error.message;
    } finally {
      progress.hidden = true;
      abort.hidden = true;
      start.disabled = false;
      form.disabled = false;
      busy = false;
    }
  }
  async function download(job, report) {
    if (!(await App.ensureRecentAuth()) || !live()) return;
    const link = el("a");
    link.href = base + "download?" + new URLSearchParams({ id: job.id, ...(report ? { report: "1" } : {}) });
    link.download = "";
    body.append(link);
    link.click();
    link.remove();
  }
  function render(job, panel, actions) {
    if (job.target)
      panel.append(
        el(
          "p",
          t("destination") + " " + job.target.database + "." + job.target.collection,
          "fs-7 fw-semibold text-break"
        )
      );
    if (job.bytes) panel.append(el("p", t("bytes", { bytes: job.bytes, parts: job.parts }), "fs-8 text-muted"));
    for (const [label, checksum] of [
      ["file_checksum", job.sha256],
      ["source_checksum", job.sourceChecksum],
      ["content_checksum", job.contentChecksum]
    ])
      if (checksum) panel.append(el("p", t(label) + " " + checksum, "font-monospace fs-8 text-break mb-1"));
    if (job.canApply) {
      const apply = button(t("apply"), "btn-primary", async () => {
        const target = job.target.database + "." + job.target.collection;
        const entered = await App.prompt(t("confirm", { target, count: job.applied }));
        if (entered === null || !live()) return;
        if (entered !== target) {
          App.toast(t("mismatch"), true);
          return;
        }
        await jobs.submit(
          "streams/apply",
          { id: job.id, digest: job.digest, confirm: entered },
          t("confirm_write", { target, count: job.applied })
        );
      });
      apply.dataset.dbApply = "";
      actions.append(apply);
    }
    if (job.downloadable) {
      const save = button(t("download"), "btn-light-success", () => download(job, false));
      save.dataset.dbFileDownload = "";
      actions.append(save);
    }
    if (job.processed > 0 || job.phase === "apply") {
      const report = button(t("report"), "btn-light", () => download(job, true));
      report.dataset.dbReport = "";
      actions.append(report);
    }
    const errors = Object.entries(job.errors || {});
    if (errors.length)
      panel.append(el("p", errors.map(([key, n]) => t("error_" + key) + " × " + n).join(" · "), "text-warning fs-7"));
    if (!job.sample?.length) return;
    const sample = el("div", "", "mt-4");
    sample.dataset.dbTransferSample = "";
    sample.append(el("h6", t("sample"), "fw-semibold"));
    for (const item of job.sample) {
      const row = el("div", "", "border-bottom py-2 text-break fs-7");
      row.append(
        el("span", t("row", { line: item.line }) + " · ", "text-muted"),
        el("span", item.error ? t("error_" + item.error) : item.value, item.error ? "text-warning" : "font-monospace")
      );
      sample.append(row);
    }
    panel.append(sample);
  }
  const jobs = window.databaseJobControls({
    box,
    host: body,
    scope,
    kind: "database.transfer",
    el,
    button,
    has,
    live,
    render,
    summary: job => [t(job.op), t(job.phase), job.format?.toUpperCase() + (job.gzip ? ".GZ" : "")].join(" · ")
  });
  return () => {
    hintRequest?.abort();
    request?.abort();
    jobs.destroy();
  };
};
