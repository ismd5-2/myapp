/** Client-first developer utilities; only Code Formatter calls its addon-native API. */
(() => {
  function init(root, tool) {
    if (!root || root.dataset.developerToolReady) return;
    root.dataset.developerToolReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const node = (tag, value = "", classes = "") => {
      const item = document.createElement(tag);
      item.className = classes;
      item.textContent = value;
      return item;
    };
    const card = node("section", "", "card border");
    const header = node("div", "", "card-header");
    const title = node("div", "", "card-title flex-column align-items-start gap-1");
    const body = node("div", "", "card-body");
    const actions = node("div", "", "d-flex flex-wrap justify-content-end gap-2 mt-4");
    const outputWrap = node("div", "", "mt-5 d-none");
    const output = document.createElement("textarea");
    output.className = "form-control font-monospace";
    output.rows = 12;
    output.readOnly = true;
    outputWrap.append(node("label", t("Kết quả", "Result"), "form-label fw-semibold"), output);
    body.append(actions, outputWrap);
    card.append(header, body);
    mount.replaceChildren(card);

    const notice = (message, error = false) => App.toast(message, error);
    const clearNotice = () => {};
    const show = value => {
      output.value = value == null ? "" : String(value);
      outputWrap.classList.remove("d-none");
    };
    const copy = async () => {
      if (!output.value) return;
      await navigator.clipboard.writeText(output.value);
      notice(t("Đã sao chép.", "Copied."));
    };

    function setupTimestamp() {
      title.append(
        node("h2", "Timestamp / Timezone Converter", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Chuyển Unix timestamp, ISO date và hiển thị thời gian theo timezone.",
            "Convert Unix timestamps and ISO dates, and render time in selected timezones."
          ),
          "text-muted fs-7"
        )
      );
      const row = node("div", "", "row g-4");
      const inputGroup = node("div", "", "col-12 col-lg-7");
      const timezoneGroup = node("div", "", "col-12 col-lg-5");
      const input = document.createElement("input");
      input.className = "form-control form-control-sm";
      input.placeholder = "1696060800 / 1696060800000 / 2026-09-30T09:00:00+07:00";
      const timezone = document.createElement("select");
      timezone.className = "form-select form-select-sm";
      const zones = [
        "Asia/Ho_Chi_Minh",
        "UTC",
        "Asia/Bangkok",
        "Asia/Singapore",
        "Asia/Tokyo",
        "Europe/London",
        "Europe/Paris",
        "America/New_York",
        "America/Los_Angeles",
        "Australia/Sydney"
      ];
      for (const zone of zones) {
        const option = document.createElement("option");
        option.value = zone;
        option.textContent = zone;
        timezone.append(option);
      }
      inputGroup.append(node("label", t("Timestamp / Ngày giờ", "Timestamp / Date"), "form-label fw-semibold"), input);
      timezoneGroup.append(node("label", "Timezone", "form-label fw-semibold"), timezone);
      row.append(inputGroup, timezoneGroup);
      body.insertBefore(row, actions);

      const parse = value => {
        const clean = value.trim();
        if (!clean) return new Date();
        if (/^-?\d+(?:\.\d+)?$/.test(clean)) {
          const number = Number(clean);
          if (!Number.isFinite(number)) throw new Error(t("Timestamp không hợp lệ.", "Invalid timestamp."));
          return new Date(Math.abs(number) < 100000000000 ? number * 1000 : number);
        }
        const date = new Date(clean);
        if (Number.isNaN(date.getTime())) throw new Error(t("Ngày giờ không hợp lệ.", "Invalid date/time."));
        return date;
      };

      const run = () => {
        clearNotice();
        try {
          const date = parse(input.value);
          const formatter = new Intl.DateTimeFormat(vi ? "vi-VN" : "en-US", {
            timeZone: timezone.value,
            dateStyle: "full",
            timeStyle: "long"
          });
          show(
            JSON.stringify(
              {
                unixSeconds: Math.floor(date.getTime() / 1000),
                unixMilliseconds: date.getTime(),
                iso: date.toISOString(),
                utc: date.toUTCString(),
                timezone: timezone.value,
                local: formatter.format(date),
                browserTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone
              },
              null,
              2
            )
          );
          notice(t("Đã chuyển đổi thời gian.", "Time converted."));
        } catch (error) {
          notice(error.message, true);
        }
      };

      const now = node("button", t("Dùng thời gian hiện tại", "Use current time"), "btn btn-sm btn-light-primary");
      now.type = "button";
      now.addEventListener("click", () => {
        input.value = String(Date.now());
        run();
      });
      const convert = node("button", t("Chuyển đổi", "Convert"), "btn btn-sm btn-primary");
      convert.type = "button";
      convert.addEventListener("click", run);
      actions.append(
        now,
        convert,
        App.actionMenu([{ label: t("Sao chép kết quả", "Copy result"), action: copy }], {
          label: t("Thao tác", "Actions")
        })
      );
    }

    function cronField(value, min, max) {
      const allowed = new Set();
      const addRange = (start, end, step = 1) => {
        if (start < min || end > max || start > end || step < 1) throw new Error("cron");
        for (let number = start; number <= end; number += step) allowed.add(number);
      };
      for (const token of value.split(",")) {
        const part = token.trim();
        if (!part) throw new Error("cron");
        const pieces = part.split("/");
        if (pieces.length > 2) throw new Error("cron");
        const base = pieces[0];
        const step = pieces.length === 1 ? 1 : Number(pieces[1]);
        if (!Number.isInteger(step) || step < 1) throw new Error("cron");
        if (base === "*") addRange(min, max, step);
        else if (base.includes("-")) {
          const range = base.split("-").map(Number);
          if (range.length !== 2) throw new Error("cron");
          addRange(range[0], range[1], step);
        } else {
          const number = Number(base);
          if (!Number.isInteger(number) || number < min || number > max || pieces.length > 1)
            throw new Error("cron");
          allowed.add(number);
        }
      }
      return allowed;
    }

    function cronSchedule(expression) {
      const parts = expression.trim().split(/\s+/);
      if (parts.length !== 5) throw new Error("cron");
      return {
        minute: cronField(parts[0], 0, 59),
        hour: cronField(parts[1], 0, 23),
        day: cronField(parts[2], 1, 31),
        month: cronField(parts[3], 1, 12),
        weekday: cronField(parts[4], 0, 7),
        dayWildcard: parts[2] === "*",
        weekdayWildcard: parts[4] === "*"
      };
    }

    function cronMatches(schedule, date) {
      const weekday = date.getDay();
      const dayMatch = schedule.day.has(date.getDate());
      const weekdayMatch = schedule.weekday.has(weekday) || (weekday === 0 && schedule.weekday.has(7));
      const calendarMatch = schedule.dayWildcard
        ? weekdayMatch
        : schedule.weekdayWildcard
          ? dayMatch
          : dayMatch || weekdayMatch;
      return (
        schedule.minute.has(date.getMinutes()) &&
        schedule.hour.has(date.getHours()) &&
        schedule.month.has(date.getMonth() + 1) &&
        calendarMatch
      );
    }

    function nextCronRuns(expression, count = 10) {
      const schedule = cronSchedule(expression);
      const results = [];
      const date = new Date();
      date.setSeconds(0, 0);
      date.setMinutes(date.getMinutes() + 1);
      const maxMinutes = 366 * 24 * 60;
      for (let checked = 0; checked < maxMinutes && results.length < count; checked++) {
        if (cronMatches(schedule, date)) results.push(new Date(date));
        date.setMinutes(date.getMinutes() + 1);
      }
      return results;
    }

    function setupCron() {
      title.append(
        node("h2", "Cron Expression Tool", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Kiểm tra biểu thức Cron 5 trường và xem 10 lần chạy tiếp theo theo timezone trình duyệt.",
            "Validate 5-field Cron expressions and preview the next 10 runs in your browser timezone."
          ),
          "text-muted fs-7"
        )
      );
      const input = document.createElement("input");
      input.className = "form-control form-control-sm font-monospace";
      input.value = "*/5 * * * *";
      const help = node(
        "div",
        t(
          "Định dạng: phút giờ ngày-tháng tháng thứ. Hỗ trợ *, */n, danh sách và khoảng.",
          "Format: minute hour day-of-month month weekday. Supports *, */n, lists and ranges."
        ),
        "form-text"
      );
      body.insertBefore(input, actions);
      body.insertBefore(help, actions);

      const examples = {
        "*/5 * * * *": t("Mỗi 5 phút", "Every 5 minutes"),
        "0 * * * *": t("Mỗi giờ", "Hourly"),
        "0 8 * * *": t("Mỗi ngày lúc 08:00", "Daily at 08:00"),
        "0 8 * * 1-5": t("08:00 từ thứ 2–6", "08:00 Monday–Friday"),
        "0 0 1 * *": t("Ngày 1 mỗi tháng", "First day of each month")
      };

      const run = () => {
        clearNotice();
        try {
          const runs = nextCronRuns(input.value, 10);
          if (!runs.length)
            throw new Error(t("Không tìm thấy lịch chạy trong 1 năm tới.", "No run found in the next year."));
          show(
            runs
              .map((date, index) => String(index + 1) + ". " + date.toLocaleString() + " · " + date.toISOString())
              .join("\n")
          );
          notice(t("Biểu thức Cron hợp lệ.", "Cron expression is valid."));
        } catch {
          notice(t("Biểu thức Cron không hợp lệ.", "Invalid Cron expression."), true);
        }
      };

      const preview = node("button", t("Xem lịch chạy", "Preview runs"), "btn btn-sm btn-primary");
      preview.type = "button";
      preview.addEventListener("click", run);
      actions.append(
        preview,
        App.actionMenu(
          [
            ...Object.entries(examples).map(([expression, label]) => ({
              label: label + " · " + expression,
              action: () => {
                input.value = expression;
                run();
              }
            })),
            { divider: true },
            { label: t("Sao chép kết quả", "Copy result"), action: copy }
          ],
          { label: t("Mẫu Cron", "Cron examples") }
        )
      );
    }

    function setupRegex() {
      title.append(
        node("h2", "Regex Tester", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Kiểm tra regular expression, flags, groups và replace ngay trên trình duyệt.",
            "Test regular expressions, flags, groups and replacements entirely in-browser."
          ),
          "text-muted fs-7"
        )
      );
      const grid = node("div", "", "row g-4");
      const patternGroup = node("div", "", "col-12 col-lg-8");
      const flagsGroup = node("div", "", "col-12 col-lg-4");
      const pattern = document.createElement("input");
      pattern.className = "form-control form-control-sm font-monospace";
      pattern.placeholder = "(?<name>\\w+)@(?<domain>[\\w.-]+)";
      const flags = document.createElement("input");
      flags.className = "form-control form-control-sm font-monospace";
      flags.value = "g";
      flags.maxLength = 6;
      patternGroup.append(node("label", "Regex", "form-label fw-semibold"), pattern);
      flagsGroup.append(node("label", "Flags", "form-label fw-semibold"), flags);
      grid.append(patternGroup, flagsGroup);
      const textInput = document.createElement("textarea");
      textInput.className = "form-control font-monospace mt-4";
      textInput.rows = 9;
      textInput.placeholder = t("Text để kiểm tra...", "Text to test...");
      const replace = document.createElement("input");
      replace.className = "form-control form-control-sm font-monospace mt-4";
      replace.placeholder = t("Replacement, ví dụ: $1", "Replacement, e.g. $1");
      body.insertBefore(grid, actions);
      body.insertBefore(textInput, actions);
      body.insertBefore(replace, actions);

      const regex = () => {
        const cleanFlags = [...new Set(flags.value.trim())].join("");
        if (!/^[dgimsuvy]*$/.test(cleanFlags)) throw new Error("flags");
        return new RegExp(pattern.value, cleanFlags.includes("g") ? cleanFlags : cleanFlags + "g");
      };

      const test = () => {
        clearNotice();
        try {
          const re = regex();
          const matches = [];
          let match;
          let guard = 0;
          while ((match = re.exec(textInput.value)) && guard++ < 1000) {
            matches.push({
              index: match.index,
              match: match[0],
              groups: match.groups || {},
              captures: match.slice(1)
            });
            if (match[0] === "") re.lastIndex++;
          }
          show(JSON.stringify({ count: matches.length, matches }, null, 2));
          notice(
            t(
              "Tìm thấy " + matches.length + " kết quả.",
              "Found " + matches.length + " matches."
            )
          );
        } catch {
          notice(t("Regex hoặc flags không hợp lệ.", "Invalid regex or flags."), true);
        }
      };

      const replaceAll = () => {
        clearNotice();
        try {
          show(textInput.value.replace(regex(), replace.value));
          notice(t("Đã chạy replace.", "Replacement completed."));
        } catch {
          notice(t("Regex hoặc flags không hợp lệ.", "Invalid regex or flags."), true);
        }
      };

      const button = node("button", t("Kiểm tra Regex", "Test Regex"), "btn btn-sm btn-primary");
      button.type = "button";
      button.addEventListener("click", test);
      actions.append(
        button,
        App.actionMenu(
          [
            { label: t("Replace tất cả", "Replace all"), action: replaceAll },
            { label: t("Sao chép kết quả", "Copy result"), action: copy }
          ],
          { label: t("Thao tác", "Actions") }
        )
      );
    }

    function setupFormatter() {
      title.append(
        node("h2", "HTML / CSS / JS Formatter & Minifier", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Format bằng Prettier trên server; minify JavaScript dùng chế độ bảo thủ để tránh phá code.",
            "Format with server-side Prettier; JavaScript minification uses a conservative mode to avoid breaking code."
          ),
          "text-muted fs-7"
        )
      );
      const type = document.createElement("select");
      type.className = "form-select form-select-sm w-auto";
      for (const pair of [
        ["html", "HTML"],
        ["css", "CSS"],
        ["javascript", "JavaScript"]
      ]) {
        const option = document.createElement("option");
        option.value = pair[0];
        option.textContent = pair[1];
        type.append(option);
      }
      const input = document.createElement("textarea");
      input.className = "form-control font-monospace mt-4";
      input.rows = 14;
      input.placeholder = t("Dán code cần xử lý...", "Paste code to process...");
      body.insertBefore(type, actions);
      body.insertBefore(input, actions);

      const run = async action => {
        clearNotice();
        try {
          const response = await App.request("/api/addons/internet-tools/code-formatter", {
            method: "POST",
            body: { type: type.value, action, code: input.value }
          });
          show(response.data.code);
          notice(
            action === "minify"
              ? t("Đã minify code.", "Code minified.")
              : t("Đã format code.", "Code formatted.")
          );
        } catch (error) {
          notice(error.message, true);
        }
      };

      const format = node("button", t("Format code", "Format code"), "btn btn-sm btn-primary");
      format.type = "button";
      format.addEventListener("click", () => run("format"));
      actions.append(
        format,
        App.actionMenu(
          [
            { label: t("Minify code", "Minify code"), action: () => run("minify") },
            { label: t("Sao chép kết quả", "Copy result"), action: copy }
          ],
          { label: t("Thao tác", "Actions") }
        )
      );
    }

    if (tool === "timestamp-converter") setupTimestamp();
    else if (tool === "cron-expression") setupCron();
    else if (tool === "regex-tester") setupRegex();
    else if (tool === "code-formatter") setupFormatter();
  }

  window.DeveloperClientTools = { init };
})();
