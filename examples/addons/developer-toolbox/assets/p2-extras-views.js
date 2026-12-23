/* P2 interactive: offline OUI, stopwatch and safe bounded benchmark. */
(function (global) {
  "use strict";
  const el = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  function init(root, id) {
    if (!root || root.dataset.p2ExtraReady) return;
    root.dataset.p2ExtraReady = "1";
    const host = root.querySelector("[data-addon-mount]");
    if (!host) return;
    const vi = root.dataset.lang === "vi",
      t = (a, b) => (vi ? a : b);
    const card = el("section", undefined, "dt-form"),
      fields = el("div", undefined, "dt-fields"),
      body = el("div", undefined, "dt-source");
    const info = el(
      "p",
      t(
        "Dữ liệu được xử lý ngay trong trình duyệt, không gửi lên máy chủ.",
        "Local processing, no data is sent to a server."
      ),
      "small text-muted"
    );
    const input = el("input", undefined, "form-control mb-3");
    input.type = "text";
    const run = el("button", t("Chạy", "Run"), "btn btn-sm btn-primary");
    run.type = "button";
    const stop = el("button", t("Dừng", "Stop"), "btn btn-sm btn-light-danger");
    stop.type = "button";
    const reset = el("button", t("Đặt lại", "Reset"), "btn btn-sm btn-light");
    reset.type = "button";
    const actions = el("div", undefined, "d-flex gap-2 flex-wrap my-3");
    actions.append(run, stop, reset);
    const status = el("p", undefined, "small text-muted");
    status.setAttribute("role", "status");
    const output = el("textarea", undefined, "form-control font-monospace");
    output.rows = 9;
    output.readOnly = true;
    const inputLabel = el(
      "label",
      id === "mac-lookup" ? t("Địa chỉ MAC", "MAC address") : t("Số vòng lặp", "Iterations"),
      "form-label fw-semibold"
    );
    inputLabel.append(input);
    const result = el("label", t("Kết quả", "Result"), "form-label fw-semibold dt-result");
    output.placeholder = t("Kết quả sẽ hiện ở đây", "Results will appear here");
    result.append(output);
    body.append(inputLabel, actions, status);
    fields.append(body, result);
    card.append(info, fields);
    host.replaceChildren(card);
    let worker = null,
      timer = null,
      started = 0,
      accumulated = 0,
      running = false,
      sequence = 0;
    function show(value) {
      output.value = typeof value === "string" ? value : JSON.stringify(value, null, 2);
      status.className = "small text-muted";
      status.textContent = t("Đã xử lý.", "Completed.");
    }
    function fail(e) {
      status.className = "small text-danger";
      status.textContent = e?.message || String(e);
    }
    function dispose() {
      sequence++;
      if (worker) {
        worker.terminate();
        worker = null;
      }
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      running = false;
    }
    if (id === "mac-lookup") {
      input.value = "00:1B:63:84:45:E6";
      info.textContent = t(
        "Tra cứu IEEE OUI ngoại tuyến bằng snapshot 54.481 prefix. Không gửi địa chỉ MAC ra ngoài.",
        "Offline IEEE OUI lookup across 54,481 prefixes. MAC is not transmitted."
      );
      stop.hidden = true;
      reset.hidden = true;
      run.addEventListener("click", () => {
        if (worker) worker.terminate();
        output.value = "";
        status.textContent = t("Đang giải nén OUI…", "Decompressing OUI index…");
        try {
          worker = new Worker("/api/addons/developer-toolbox/assets/assets/p2-oui-worker.js");
          const current = ++sequence;
          const timeout = setTimeout(() => {
            if (current === sequence) {
              worker?.terminate();
              worker = null;
              fail(new Error("OUI lookup timed out."));
            }
          }, 10000);
          worker.onmessage = e => {
            if (current !== sequence) return;
            clearTimeout(timeout);
            worker.terminate();
            worker = null;
            if (e.data?.ok) show(e.data.result);
            else fail(new Error(e.data?.error || "OUI lookup failed."));
          };
          worker.onerror = () => {
            if (current === sequence) {
              clearTimeout(timeout);
              worker?.terminate();
              worker = null;
              fail(new Error("OUI worker failed."));
            }
          };
          worker.postMessage({ mac: input.value });
        } catch (e) {
          fail(e);
        }
      });
    } else if (id === "chronometer") {
      inputLabel.hidden = true;
      const screen = el("div", "00:00:00.000", "fs-2 fw-bold font-monospace mb-3");
      body.insertBefore(screen, actions);
      const format = ms => {
        const h = Math.floor(ms / 3600000)
            .toString()
            .padStart(2, "0"),
          m = Math.floor((ms % 3600000) / 60000)
            .toString()
            .padStart(2, "0"),
          s = Math.floor((ms % 60000) / 1000)
            .toString()
            .padStart(2, "0"),
          x = Math.floor(ms % 1000)
            .toString()
            .padStart(3, "0");
        return h + ":" + m + ":" + s + "." + x;
      };
      function update() {
        screen.textContent = format(Math.max(0, accumulated + (running ? performance.now() - started : 0)));
      }
      run.textContent = t("Bắt đầu / Tiếp tục", "Start / Resume");
      run.addEventListener("click", () => {
        if (running) return;
        started = performance.now();
        running = true;
        timer = setInterval(update, 47);
        update();
      });
      stop.addEventListener("click", () => {
        if (!running) return;
        accumulated += performance.now() - started;
        running = false;
        clearInterval(timer);
        timer = null;
        update();
        show({ elapsedMilliseconds: Math.round(accumulated) });
      });
      reset.addEventListener("click", () => {
        running = false;
        accumulated = 0;
        clearInterval(timer);
        timer = null;
        output.value = "";
        update();
      });
    } else if (id === "benchmark-builder") {
      input.value = "1000";
      stop.hidden = true;
      reset.hidden = true;
      info.textContent = t(
        "Benchmark minh họa JSON.parse, JSON.stringify và URI encode. Không chạy code tùy ý. Tối đa 5.000 vòng.",
        "Illustrative JSON.parse, JSON.stringify and URI encoding benchmark, without arbitrary code execution. Max 5,000 iterations."
      );
      const select = el("select", undefined, "form-select form-select-sm mb-3");
      for (const name of ["JSON.parse", "JSON.stringify", "encodeURIComponent"]) {
        const o = el("option", name);
        o.value = name;
        select.append(o);
      }
      const operation = el("label", t("Phép thử", "Operation"), "form-label fw-semibold");
      operation.append(select);
      body.insertBefore(operation, actions);
      run.addEventListener("click", async () => {
        const count = Number(input.value);
        if (!Number.isInteger(count) || count < 1 || count > 5000) {
          fail(new Error("Iterations 1–5000 required."));
          return;
        }
        const op = select.value,
          fixture = { name: "ISMD5", items: Array.from({ length: 30 }, (_, i) => ({ id: i, label: "item-" + i })) },
          serialized = JSON.stringify(fixture);
        run.disabled = true;
        const task = ++sequence;
        status.textContent = t("Đang đo...", "Measuring...");
        try {
          await new Promise(resolve => setTimeout(resolve, 0));
          const start = performance.now();
          for (let i = 0; i < count; i++) {
            if (op === "JSON.parse") JSON.parse(serialized);
            else if (op === "JSON.stringify") JSON.stringify(fixture);
            else encodeURIComponent(serialized);
          }
          const duration = performance.now() - start;
          if (task === sequence && root.isConnected)
            show({
              operation: op,
              iterations: count,
              totalMilliseconds: +duration.toFixed(4),
              averageMicroseconds: +((duration * 1000) / count).toFixed(4),
              note: "Local browser microbenchmark; numbers vary by device, load, JIT and throttling."
            });
        } catch (e) {
          fail(e);
        } finally {
          run.disabled = false;
        }
      });
    } else fail(new Error("Unknown P2 extra tool."));
    if (global.MutationObserver) {
      const observer = new MutationObserver(() => {
        if (!root.isConnected) {
          dispose();
          observer.disconnect();
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }
  global.DeveloperToolboxP2ExtrasViews = { init };
})(window);
